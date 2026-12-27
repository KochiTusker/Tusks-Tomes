import { useEffect, useRef, useState, type ComponentProps } from 'react'
import { toast } from 'sonner'
import { LoadFailed } from './LoadFailed'
import { Plus, Save, Trash2 } from 'lucide-react'
import { Button } from '@/platform/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/platform/ui/card'
import { Input } from '@/platform/ui/input'
import { Textarea } from '@/platform/ui/textarea'
import { Label } from '@/platform/ui/label'
import {
  getGlossary,
  putGlossary,
  latestGlossary,
  subscribeGlossary,
  type GlossaryDocument,
} from '@shared/engine/corrections/glossary'
import type { ContextualHint, SafeReplacement } from '@shared/engine/corrections/data/corrections'
import { CHANGED_ELSEWHERE, rowsAfterSave, unsavedEdits, withChangesElsewhere } from '@/features/corrections/lib/unsavedEdits'

const EMPTY: GlossaryDocument = {
  version: 1,
  safeReplacements: [],
  contextualHints: [],
}

const unsaved = unsavedEdits<GlossaryDocument>()

const RULE = {
  ready: (r: SafeReplacement) => !!(r.from.trim() && r.to),
  begun: (r: SafeReplacement) => !!(r.from.trim() || r.to.trim()),
}
const HINT = {
  ready: (h: ContextualHint) => !!(h.canonical.trim() && h.notes.trim()),
  begun: (h: ContextualHint) => !!(h.canonical.trim() || h.notes.trim() || h.commonMishears?.length),
}

function commaList(values: string[] | undefined): string {
  return (values ?? []).join(', ')
}

function parseCommaList(raw: string): string[] {
  return raw
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean)
}

/**
 * A comma-separated field. It keeps the text as typed, because rebuilding it
 * from the parsed list on each key press would swallow a trailing comma.
 */
function CommaListInput({
  values,
  onValues,
  ...props
}: Omit<ComponentProps<typeof Input>, 'value' | 'onChange' | 'onBlur'> & {
  values: string[] | undefined
  onValues: (values: string[]) => void
}) {
  const [draft, setDraft] = useState(() => commaList(values))
  // The draft stands only while it still means what the list holds, so a
  // reload or a removed row above shows the new list.
  const current = commaList(parseCommaList(draft)) === commaList(values)
  return (
    <Input
      {...props}
      value={current ? draft : commaList(values)}
      onChange={(e) => {
        setDraft(e.target.value)
        onValues(parseCommaList(e.target.value))
      }}
      onBlur={() => setDraft(commaList(values))}
    />
  )
}

function hasRows(doc: GlossaryDocument): boolean {
  return doc.safeReplacements.length > 0 || doc.contextualHints.length > 0
}

/** True while any row has something typed in it. */
function hasText(doc: GlossaryDocument): boolean {
  return doc.safeReplacements.some(RULE.begun) || doc.contextualHints.some(HINT.begun)
}

export function GlossaryEditor() {
  const [doc, setDoc] = useState<GlossaryDocument>(EMPTY)
  const [loading, setLoading] = useState(true)
  // A list that never loaded looks empty. Saving that would replace the real
  // one, so there is nothing to edit or save until it has loaded.
  const [failed, setFailed] = useState(false)
  const [attempt, setAttempt] = useState(0)
  const [saving, setSaving] = useState(false)
  const [dirty, setDirty] = useState(false)
  // The saved glossary this editor started from.
  const base = useRef(EMPTY)

  useEffect(() => {
    let cancelled = false
    getGlossary()
      .then((d) => {
        if (cancelled) return
        base.current = d
        const back = unsaved.bringBack(d)
        if (back === 'changed elsewhere') toast.warning(`The glossary ${CHANGED_ELSEWHERE}`)
        const edits = back && back !== 'changed elsewhere' ? back.doc : null
        setDoc(edits ?? d)
        setDirty(edits !== null)
        setFailed(false)
        setLoading(false)
      })
      .catch(() => {
        // The card says so, in place of the list.
        if (cancelled) return
        setFailed(true)
        setLoading(false)
      })
    const unsubscribe = subscribeGlossary((next) => {
      // External updates (e.g. another tab saving) flow in here. Only adopt
      // if we don't have unsaved local edits.
      setFailed(false)
      setDirty((isDirty) => {
        if (!isDirty) {
          base.current = next
          setDoc(next)
        }
        return isDirty
      })
    })
    return () => {
      cancelled = true
      unsubscribe()
    }
  }, [attempt])

  function update(next: GlossaryDocument) {
    setDoc(next)
    setDirty(true)
    unsaved.keep(base.current, next)
  }

  function updateSafe(index: number, patch: Partial<SafeReplacement>) {
    const safeReplacements = doc.safeReplacements.map((r, i) =>
      i === index ? { ...r, ...patch } : r
    )
    update({ ...doc, safeReplacements })
  }

  function addSafe() {
    update({
      ...doc,
      safeReplacements: [...doc.safeReplacements, { from: '', to: '' }],
    })
  }

  function removeSafe(index: number) {
    update({
      ...doc,
      safeReplacements: doc.safeReplacements.filter((_, i) => i !== index),
    })
  }

  function updateHint(index: number, patch: Partial<ContextualHint>) {
    const contextualHints = doc.contextualHints.map((h, i) =>
      i === index ? { ...h, ...patch } : h
    )
    update({ ...doc, contextualHints })
  }

  function addHint() {
    update({
      ...doc,
      contextualHints: [
        ...doc.contextualHints,
        { canonical: '', commonMishears: [], notes: '' },
      ],
    })
  }

  function removeHint(index: number) {
    update({
      ...doc,
      contextualHints: doc.contextualHints.filter((_, i) => i !== index),
    })
  }

  async function save() {
    setSaving(true)
    try {
      const now = await latestGlossary()
      const rows = (d: GlossaryDocument) => JSON.stringify([d.safeReplacements, d.contextualHints])
      const elsewhere = rows(now) !== rows(base.current)
      const all: GlossaryDocument = elsewhere
        ? {
            ...now,
            safeReplacements: withChangesElsewhere(base.current.safeReplacements, doc.safeReplacements, now.safeReplacements, (r) => r.from, RULE.ready),
            contextualHints: withChangesElsewhere(base.current.contextualHints, doc.contextualHints, now.contextualHints, (h) => h.canonical, HINT.ready),
          }
        : doc
      const cleaned: GlossaryDocument = {
        version: 1,
        safeReplacements: all.safeReplacements
          .filter(RULE.ready)
          .map((r) => ({ from: r.from.trim(), to: r.to })),
        contextualHints: all.contextualHints
          .filter(HINT.ready)
          .map((h) => ({
            canonical: h.canonical.trim(),
            commonMishears: h.commonMishears,
            notes: h.notes,
          })),
      }
      // The server refuses to empty a glossary unless told the user meant it.
      // Only removing every entry of a glossary that loaded counts as that (a
      // blank row left over is not an entry): a failed load also shows none.
      const saved = await putGlossary(
        cleaned,
        hasRows(base.current) && !hasText(all) ? '?allowEmpty=1' : undefined
      )
      base.current = saved
      // Half-filled rows stay on screen, in place, so nothing typed is lost.
      const next: GlossaryDocument = {
        ...saved,
        safeReplacements: rowsAfterSave(all.safeReplacements, saved.safeReplacements, RULE),
        contextualHints: rowsAfterSave(all.contextualHints, saved.contextualHints, HINT),
      }
      const rules = next.safeReplacements.length - saved.safeReplacements.length
      const hints = next.contextualHints.length - saved.contextualHints.length
      setDoc(next)
      setDirty(rules + hints > 0)
      if (rules + hints === 0) {
        unsaved.drop()
        toast.success(elsewhere ? 'Glossary saved, with the changes from your other window.' : 'Glossary saved.')
      } else {
        unsaved.keep(saved, next)
        const missing = [
          rules > 0 && `${rules} rule${rules === 1 ? '' : 's'} without both words`,
          hints > 0 && `${hints} hint${hints === 1 ? '' : 's'} without a name or a note`,
        ].filter(Boolean)
        toast.warning(`Saved, except ${missing.join(' and ')}. Fill in what is missing, then Save.`)
      }
    } catch (err) {
      toast.error(`Save failed: ${(err as Error).message}`)
    } finally {
      setSaving(false)
    }
  }

  return (
    <Card>
      <CardHeader className="flex flex-row items-start justify-between gap-4">
        <div>
          <CardTitle>Glossary</CardTitle>
          <CardDescription>
            Names and words for Tomes to put right before it writes.
            One glossary for every campaign for now.
          </CardDescription>
        </div>
        <Button
          variant="default"
          size="sm"
          disabled={!dirty || saving || loading || failed}
          onClick={save}
        >
          <Save className="mr-2 h-4 w-4" />
          {saving ? 'Saving…' : 'Save'}
        </Button>
      </CardHeader>
      <CardContent className="space-y-8">
        {loading ? (
          <p className="text-sm text-muted-foreground">Loading glossary…</p>
        ) : failed ? (
          <LoadFailed
            what="glossary"
            onRetry={() => {
              setLoading(true)
              setAttempt((n) => n + 1)
            }}
          />
        ) : (
          <>
            <section className="space-y-3">
              <div className="flex items-center justify-between">
                <div>
                  <h3 className="font-display tracking-wider uppercase">
                    Safe Replacements
                  </h3>
                  <p className="text-xs text-muted-foreground">
                    Always put right. For a wrong form that is
                    never a real word; capitals don&apos;t
                    matter.
                  </p>
                </div>
                <Button variant="secondary" size="sm" onClick={addSafe}>
                  <Plus className="mr-2 h-4 w-4" />
                  Add rule
                </Button>
              </div>
              {doc.safeReplacements.length === 0 ? (
                <p className="text-sm text-muted-foreground">
                  None yet. For example: “thorbin” should always be “Thorbyn”.
                </p>
              ) : (
                <ul className="space-y-2">
                  {doc.safeReplacements.map((rule, i) => (
                    <li
                      key={i}
                      className="grid grid-cols-[1fr_auto_1fr_auto] items-center gap-2"
                    >
                      <Input
                        placeholder="from (mistranscription)"
                        value={rule.from}
                        onChange={(e) => updateSafe(i, { from: e.target.value })}
                      />
                      <span className="text-muted-foreground">→</span>
                      <Input
                        placeholder="to (canonical)"
                        value={rule.to}
                        onChange={(e) => updateSafe(i, { to: e.target.value })}
                      />
                      <Button
                        variant="ghost"
                        size="icon"
                        aria-label="Remove rule"
                        onClick={() => removeSafe(i)}
                      >
                        <Trash2 className="h-4 w-4" />
                      </Button>
                    </li>
                  ))}
                </ul>
              )}
            </section>

            <section className="space-y-3">
              <div className="flex items-center justify-between">
                <div>
                  <h3 className="font-display tracking-wider uppercase">
                    Contextual Hints
                  </h3>
                  <p className="text-xs text-muted-foreground">
                    For a wrong form that is also a real word.
                    The AI decides each time, from your note.
                  </p>
                </div>
                <Button variant="secondary" size="sm" onClick={addHint}>
                  <Plus className="mr-2 h-4 w-4" />
                  Add hint
                </Button>
              </div>
              {doc.contextualHints.length === 0 ? (
                <p className="text-sm text-muted-foreground">
                  None yet. For example: “Iz” is a character, often heard as the
                  word “is”. Replace it only where a person is meant.
                </p>
              ) : (
                <ul className="space-y-4">
                  {doc.contextualHints.map((hint, i) => (
                    <li
                      key={i}
                      className="space-y-2 rounded-md border border-border p-3"
                    >
                      <div className="grid grid-cols-[1fr_1fr_auto] items-end gap-2">
                        <div className="space-y-1">
                          <Label htmlFor={`canon-${i}`}>Canonical</Label>
                          <Input
                            id={`canon-${i}`}
                            placeholder="e.g. Iz"
                            value={hint.canonical}
                            onChange={(e) =>
                              updateHint(i, { canonical: e.target.value })
                            }
                          />
                        </div>
                        <div className="space-y-1">
                          <Label htmlFor={`mish-${i}`}>
                            Common mishears (comma separated)
                          </Label>
                          <CommaListInput
                            id={`mish-${i}`}
                            placeholder="is, Izz, Iza"
                            values={hint.commonMishears}
                            onValues={(commonMishears) =>
                              updateHint(i, { commonMishears })
                            }
                          />
                        </div>
                        <Button
                          variant="ghost"
                          size="icon"
                          aria-label="Remove hint"
                          onClick={() => removeHint(i)}
                        >
                          <Trash2 className="h-4 w-4" />
                        </Button>
                      </div>
                      <div className="space-y-1">
                        <Label htmlFor={`notes-${i}`}>
                          Notes (when to apply)
                        </Label>
                        <Textarea
                          id={`notes-${i}`}
                          placeholder="REPLACE only when …; DO NOT REPLACE when …"
                          value={hint.notes}
                          rows={4}
                          onChange={(e) =>
                            updateHint(i, { notes: e.target.value })
                          }
                        />
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          </>
        )}
      </CardContent>
    </Card>
  )
}
