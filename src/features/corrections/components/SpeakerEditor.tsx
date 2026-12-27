import { useEffect, useRef, useState } from 'react'
import { toast } from 'sonner'
import { LoadFailed } from './LoadFailed'
import { Plus, Save, Trash2 } from 'lucide-react'
import { Button } from '@/platform/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/platform/ui/card'
import { Input } from '@/platform/ui/input'
import { Label } from '@/platform/ui/label'
import {
  getSpeakers,
  putSpeakers,
  latestSpeakers,
  subscribeSpeakers,
  type Speaker,
  type SpeakersDocument,
} from '@/features/corrections/lib/speakers'
import { CHANGED_ELSEWHERE, rowsAfterSave, unsavedEdits, withChangesElsewhere } from '@/features/corrections/lib/unsavedEdits'
import { placeName } from '@/platform/lib/look'

const EMPTY: SpeakersDocument = { version: 1, speakers: [] }

const unsavedSpeakers = unsavedEdits<SpeakersDocument>()

/** A row the user has typed in that cannot be saved until it has a Speaker ID. */
function needsId(s: Speaker): boolean {
  return (
    !s.discordUserId.trim() &&
    !!(s.discordDisplayName?.trim() || s.playerName.trim() || s.characterName.trim())
  )
}

export function SpeakerEditor() {
  const [doc, setDoc] = useState<SpeakersDocument>(EMPTY)
  const [loading, setLoading] = useState(true)
  // A list that never loaded looks empty. Saving that would replace the real
  // one, so there is nothing to edit or save until it has loaded.
  const [failed, setFailed] = useState(false)
  const [attempt, setAttempt] = useState(0)
  const [saving, setSaving] = useState(false)
  const [dirty, setDirty] = useState(false)
  // The saved list this editor started from.
  const base = useRef(EMPTY)

  useEffect(() => {
    let cancelled = false
    getSpeakers()
      .then((d) => {
        if (cancelled) return
        base.current = d
        const back = unsavedSpeakers.bringBack(d)
        if (back === 'changed elsewhere') toast.warning(`The speaker list ${CHANGED_ELSEWHERE}`)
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
    const unsubscribe = subscribeSpeakers((next) => {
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

  function update(next: SpeakersDocument) {
    setDoc(next)
    setDirty(true)
    unsavedSpeakers.keep(base.current, next)
  }

  function updateRow(index: number, patch: Partial<Speaker>) {
    const speakers = doc.speakers.map((s, i) =>
      i === index ? { ...s, ...patch } : s
    )
    update({ ...doc, speakers })
  }

  function addRow() {
    update({
      ...doc,
      speakers: [
        ...doc.speakers,
        { discordUserId: '', discordDisplayName: '', playerName: '', characterName: '' },
      ],
    })
  }

  function removeRow(index: number) {
    update({
      ...doc,
      speakers: doc.speakers.filter((_, i) => i !== index),
    })
  }

  async function save() {
    setSaving(true)
    try {
      const now = await latestSpeakers()
      const elsewhere = JSON.stringify(now.speakers) !== JSON.stringify(base.current.speakers)
      const all = elsewhere
        ? withChangesElsewhere(base.current.speakers, doc.speakers, now.speakers, (s) => s.discordUserId, (s) => !!s.discordUserId.trim())
        : doc.speakers
      const cleaned: SpeakersDocument = {
        version: 1,
        speakers: all
          .map((s) => ({
            discordUserId: s.discordUserId.trim(),
            discordDisplayName: s.discordDisplayName?.trim() || undefined,
            playerName: s.playerName.trim(),
            characterName: s.characterName.trim(),
          }))
          .filter((s) => s.discordUserId),
      }
      const saved = await putSpeakers(cleaned)
      // Rows without an ID stay on screen, in place, so nothing typed is lost.
      const speakers = rowsAfterSave(all, saved.speakers, {
        ready: (s) => !!s.discordUserId.trim(),
        begun: needsId,
      })
      const unsaved = speakers.filter(needsId).length
      base.current = saved
      setDoc({ ...saved, speakers })
      setDirty(unsaved > 0)
      if (unsaved > 0) unsavedSpeakers.keep(saved, { ...saved, speakers })
      else unsavedSpeakers.drop()
      if (unsaved === 0) {
        toast.success(elsewhere ? 'Speakers saved, with the changes from your other window.' : 'Speakers saved.')
      } else {
        toast.warning(
          unsaved === 1
            ? '1 speaker is not saved: it has no Speaker ID. Add one, then Save.'
            : `${unsaved} speakers are not saved: they have no Speaker ID. Add one to each, then Save.`
        )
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
          <CardTitle>Speakers</CardTitle>
          <CardDescription>
            Who plays whom, so the transcript says who spoke. Names
            you save beside a recording&apos;s transcript are kept here, and
            used again next time. One list for every campaign for now.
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
      <CardContent className="space-y-4">
        {loading ? (
          <p className="text-sm text-muted-foreground">Loading speakers…</p>
        ) : failed ? (
          <LoadFailed
            what="speaker list"
            onRetry={() => {
              setLoading(true)
              setAttempt((n) => n + 1)
            }}
          />
        ) : (
          <>
            <div className="flex items-center justify-end">
              <Button variant="secondary" size="sm" onClick={addRow}>
                <Plus className="mr-2 h-4 w-4" />
                Add speaker
              </Button>
            </div>
            {doc.speakers.length === 0 ? (
              <p className="text-sm text-muted-foreground">
                No speakers yet. Add a recording on the {placeName('upload')} and
                save its names there, or add them here.
              </p>
            ) : (
              <ul className="space-y-3">
                {doc.speakers.map((speaker, i) => {
                  const autoDiscovered =
                    !!speaker.discordDisplayName &&
                    !speaker.playerName &&
                    !speaker.characterName
                  return (
                    <li
                      key={i}
                      className="space-y-2 rounded-md border border-border p-3"
                    >
                      <div className="flex items-center justify-between">
                        <div className="text-xs text-muted-foreground">
                          {speaker.discordDisplayName ? (
                            <span>
                              Track: <strong>{speaker.discordDisplayName}</strong>
                            </span>
                          ) : (
                            <span>Display name will populate from Craig track filename on upload</span>
                          )}
                          {autoDiscovered && (
                            <span className="ml-2 rounded bg-amber-500/20 px-2 py-0.5 text-amber-700 dark:text-amber-300">
                              Auto-discovered
                            </span>
                          )}
                        </div>
                        <Button
                          variant="ghost"
                          size="icon"
                          aria-label="Remove speaker"
                          onClick={() => removeRow(i)}
                        >
                          <Trash2 className="h-4 w-4" />
                        </Button>
                      </div>
                      <div className="grid grid-cols-1 gap-2 md:grid-cols-2">
                        <div className="space-y-1">
                          <Label htmlFor={`uid-${i}`}>Speaker ID</Label>
                          <Input
                            id={`uid-${i}`}
                            placeholder="Craig speaker ID or any unique handle"
                            value={speaker.discordUserId}
                            onChange={(e) =>
                              updateRow(i, { discordUserId: e.target.value })
                            }
                          />
                        </div>
                        <div className="space-y-1">
                          <Label htmlFor={`display-${i}`}>Track display name</Label>
                          <Input
                            id={`display-${i}`}
                            placeholder="tidelament_dm"
                            value={speaker.discordDisplayName ?? ''}
                            onChange={(e) =>
                              updateRow(i, { discordDisplayName: e.target.value })
                            }
                          />
                        </div>
                        <div className="space-y-1">
                          <Label htmlFor={`player-${i}`}>Player name</Label>
                          <Input
                            id={`player-${i}`}
                            placeholder="Tidelament"
                            value={speaker.playerName}
                            onChange={(e) =>
                              updateRow(i, { playerName: e.target.value })
                            }
                          />
                        </div>
                        <div className="space-y-1">
                          <Label htmlFor={`character-${i}`}>Character name</Label>
                          <Input
                            id={`character-${i}`}
                            placeholder="Kacper"
                            value={speaker.characterName}
                            onChange={(e) =>
                              updateRow(i, { characterName: e.target.value })
                            }
                          />
                        </div>
                      </div>
                    </li>
                  )
                })}
              </ul>
            )}
          </>
        )}
      </CardContent>
    </Card>
  )
}
