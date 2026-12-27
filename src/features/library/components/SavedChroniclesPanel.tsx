// Saved Chronicles library — browse / view / download / delete finished runs.
//
// Finished runs are auto-saved to the server disk store on completion (see
// RefinementTool), so this list is the durable home for chronicles: it
// survives reloads, dev-server restarts, and browser-cache clears. Lives in
// the Tome of Lore tab as its own section, separate from the grounding KB.

import { transcriptToRead } from '@shared/contracts/transcriptMarkers'
import { useCallback, useEffect, useState, type ReactNode, useRef } from 'react'
import { toast } from 'sonner'
import { BookOpen, ChevronDown, ChevronRight, Download, Pencil, RefreshCw, Trash2, Wand2 } from 'lucide-react'
import { Button } from '@/platform/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/platform/ui/card'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/platform/ui/tabs'
import { playedWords } from '@/features/library/lib/playedWords'
import { hasCondensedVersion } from '@/features/pipeline'
import { useRecordToShare } from '../hooks/useReadyToShare'
import { useOpenSession, useSavedSessions } from '../hooks/useSavedSessions'
import type { OpenAt } from '../lib/summary'
import { launchReforge, reforgeHint } from '../lib/reforgeLaunch'
import { copyText as copy, saveData, saveMarkdown, saveWord } from '../lib/saveAs'
import { ChronicleEditor } from './ChronicleEditor'
import { ExtrasList, QuotesView } from './ExtrasViews'
import { PlayedLine } from './PlayedLine'

/** Text of a session, read in place. */
const PAGE = 'max-h-96 overflow-auto whitespace-pre-wrap rounded bg-muted/40 p-3 text-sm'

type Props = {
  /** A tab another feature adds to a session, after the ones of its own. */
  extraTab?: (chronicleId: string) => { value: string; label: string; content: ReactNode } | null
  /** A button another feature adds beside a session's own. */
  extraAction?: (chronicleId: string) => ReactNode
  openAt?: OpenAt
}

function StoryAndPoints({ narrative, bulletPoints }: { narrative: string; bulletPoints: readonly string[] }) {
  return (
    <>
      <div className={PAGE}>{narrative}</div>
      <ul className="mt-2 list-disc space-y-1 pl-6 text-sm">
        {bulletPoints.map((b, i) => (
          <li key={i}>{b}</li>
        ))}
      </ul>
    </>
  )
}

const scrollTo = (id: string) =>
  document.querySelector(`[data-saved-session="${CSS.escape(id)}"]`)?.scrollIntoView({ behavior: 'smooth', block: 'start' })

export function SavedChroniclesPanel({ extraTab, extraAction, openAt }: Props) {
  const { items: saved, loading, refresh } = useSavedSessions()
  const items = saved ?? []
  const { openId, record: savedRecord, open, close, savePlayed, saveText, remove } = useOpenSession()
  const openRecord = useRecordToShare(savedRecord)
  const [confirmId, setConfirmId] = useState<string | null>(null)
  const [editing, setEditing] = useState(false)
  const [tab, setTab] = useState('chronicle')

  const openSession = useCallback(
    (id: string, at = 'chronicle') => {
      setEditing(false)
      setTab(at)
      return open(id)
    },
    [open],
  )

  // The session with an edit that is not saved: opening another would drop it.
  const editedId = useRef<string | null>(null)
  editedId.current = editing ? openId : null
  const holdsAnEdit = useCallback(() => {
    if (!editedId.current) return false
    toast.info('Save or cancel the edit you have open first.')
    scrollTo(editedId.current)
    return true
  }, [])

  const toggleOpen = (id: string) => {
    if (holdsAnEdit()) return
    if (openId !== id) return void openSession(id)
    close()
  }

  useEffect(() => {
    const id = openAt?.chronicleId
    if (!id || holdsAnEdit()) return
    void openSession(id, openAt.tab).then(() => scrollTo(id))
  }, [openAt, openSession, holdsAnEdit])

  const added = openRecord && extraTab ? extraTab(openRecord.id) : null
  // The tab asked for, unless this session has none such (any more).
  const there = [hasCondensedVersion(openRecord?.condensed) && 'short', openRecord?.condensed?.quickRecap && 'recap', openRecord?.extras && 'quotes', openRecord?.groundedTranscript?.trim() && 'transcript', added?.value]
  const shownTab = there.includes(tab) ? tab : 'chronicle'

  return (
    <Card>
      <CardHeader>
        <div className="flex items-center justify-between gap-2">
          <div>
            <CardTitle className="flex items-center gap-2">
              <BookOpen className="h-4 w-4" />
              Saved Chronicles
            </CardTitle>
            <CardDescription>
              Every finished run is auto-saved here and kept until you delete it — safe across
              reloads and restarts. Download what you need, then bin the rest.
            </CardDescription>
          </div>
          <Button variant="outline" size="sm" onClick={() => void refresh()} disabled={loading}>
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
            <span className="ml-1">Refresh</span>
          </Button>
        </div>
      </CardHeader>
      <CardContent className="space-y-2">
        {items.length === 0 && !loading && (
          <p className="text-sm text-muted-foreground">
            No saved chronicles yet. When a pipeline run finishes, its chronicle and extras land
            here automatically.
          </p>
        )}

        {items.map((it) => {
          const isOpen = openId === it.id
          return (
            <div key={it.id} className="rounded-md border border-border" data-saved-session={it.id}>
              <div className="flex items-center justify-between gap-2 p-2">
                <button
                  type="button"
                  className="flex min-w-0 flex-1 items-center gap-2 text-left"
                  onClick={() => toggleOpen(it.id)}
                >
                  {isOpen ? (
                    <ChevronDown className="h-4 w-4 shrink-0" />
                  ) : (
                    <ChevronRight className="h-4 w-4 shrink-0" />
                  )}
                  <span className="min-w-0">
                    <span className="block truncate font-medium">
                      {it.campaign || 'Untitled campaign'} — Session {it.sessionNumber}
                    </span>
                    <span className="block truncate text-xs text-muted-foreground">
                      {playedWords(it) ? `Played ${playedWords(it)} · saved ` : ''}
                      {new Date(it.createdAt).toLocaleString()} · {it.wordCount.toLocaleString()} words
                      {it.provider ? ` · ${it.provider}` : ''}
                      {it.hasExtras ? ' · extras' : ''}
                      {it.hasCondensed ? ' · condensed' : ''}
                    </span>
                    {/* What a later reforge has to work from. Shown on the
                        collapsed row because it decides whether reforging is
                        worth opening at all. */}
                    <span className="mt-1 flex flex-wrap items-center gap-1">
                      <SourceChip ok={it.hasGroundedTranscript} label="grounded transcript" />
                      <SourceChip ok={it.hasChronicle} label="chronicle" />
                    </span>
                  </span>
                </button>
                {confirmId !== it.id && (
                  <Button
                    variant="ghost"
                    size="sm"
                    className="shrink-0"
                    onClick={() => launchReforge(it.id)}
                    title={reforgeHint(it)}
                  >
                    <Wand2 className="mr-1 h-3.5 w-3.5" /> Reforge
                  </Button>
                )}
                {confirmId === it.id ? (
                  <span className="flex shrink-0 items-center gap-1">
                    <Button variant="destructive" size="sm" onClick={() => void remove(it.id).then((gone) => gone && setConfirmId(null))}>
                      Confirm
                    </Button>
                    <Button variant="ghost" size="sm" onClick={() => setConfirmId(null)}>
                      Cancel
                    </Button>
                  </span>
                ) : (
                  <Button
                    variant="ghost"
                    size="sm"
                    className="shrink-0 text-destructive"
                    onClick={() => setConfirmId(it.id)}
                    aria-label="Delete chronicle"
                  >
                    <Trash2 className="h-4 w-4" />
                  </Button>
                )}
              </div>

              {isOpen && (
                <div className="space-y-2 border-t border-border p-3">
                  {!openRecord && <p className="text-sm text-muted-foreground">Loading…</p>}
                  {openRecord && (
                    <>
                      {/* Stated before the buttons, not after the run: a reforge
                          that quietly falls back to the lossier source produces
                          weaker extras with nothing on screen to explain why. */}
                      {(!openRecord.groundedTranscript?.trim() ||
                        !openRecord.chronicle?.trim()) && (
                        <p className="rounded border border-amber-500/40 bg-amber-50 p-2 text-xs text-amber-900 dark:bg-amber-950/30 dark:text-amber-100">
                          {reforgeHint({
                            hasGroundedTranscript: !!openRecord.groundedTranscript?.trim(),
                            hasChronicle: !!openRecord.chronicle?.trim(),
                          })}
                        </p>
                      )}
                      <PlayedLine
                        key={openRecord.id}
                        played={openRecord}
                        onSave={(change) => savePlayed(openRecord.id, change)}
                      />
                      <div className="flex flex-wrap gap-2">
                        <Button
                          variant="outline"
                          size="sm"
                          onClick={() => saveMarkdown(openRecord)}
                        >
                          <Download className="mr-1 h-3.5 w-3.5" /> Chronicle (.md)
                        </Button>
                        <Button
                          variant="outline"
                          size="sm"
                          title="Formatted Word document: chronicle, condensed version, quick recap, jests, gore, and quotes (whatever was generated)."
                          onClick={() => saveWord(openRecord, 'full')}
                        >
                          <Download className="mr-1 h-3.5 w-3.5" /> Full (.docx)
                        </Button>
                        <Button
                          variant="outline"
                          size="sm"
                          onClick={() => launchReforge(openRecord.id)}
                          title={reforgeHint({
                            hasGroundedTranscript: !!openRecord.groundedTranscript?.trim(),
                            hasChronicle: !!openRecord.chronicle?.trim(),
                          })}
                        >
                          <Wand2 className="mr-1 h-3.5 w-3.5" /> Reforge
                        </Button>
                        {extraAction?.(openRecord.id)}
                        {openRecord.extras != null && (
                          <Button
                            variant="outline"
                            size="sm"
                            onClick={() => saveData(openRecord, 'extras')}
                          >
                            <Download className="mr-1 h-3.5 w-3.5" /> Extras (.json)
                          </Button>
                        )}
                        {hasCondensedVersion(openRecord.condensed) && (
                          <>
                            <Button
                              variant="outline"
                              size="sm"
                              title="Formatted Word document: condensed narrative + quick recap + extras."
                              onClick={() => saveWord(openRecord, 'condensed')}
                            >
                              <Download className="mr-1 h-3.5 w-3.5" /> Condensed (.docx)
                            </Button>
                            <Button
                              variant="outline"
                              size="sm"
                              onClick={() => saveData(openRecord, 'condensed')}
                            >
                              <Download className="mr-1 h-3.5 w-3.5" /> Condensed (.json)
                            </Button>
                          </>
                        )}
                      </div>
                      <Tabs value={shownTab} onValueChange={setTab}>
                        <TabsList>
                          <TabsTrigger value="chronicle">Chronicle</TabsTrigger>
                          {hasCondensedVersion(openRecord.condensed) && <TabsTrigger value="short">Short version</TabsTrigger>}
                          {openRecord.condensed?.quickRecap && <TabsTrigger value="recap">Quick recap</TabsTrigger>}
                          {openRecord.extras && <TabsTrigger value="quotes">Quotes</TabsTrigger>}
                          {openRecord.groundedTranscript?.trim() && <TabsTrigger value="transcript">Transcript</TabsTrigger>}
                          {added && <TabsTrigger value={added.value}>{added.label}</TabsTrigger>}
                        </TabsList>
                        <TabsContent
                          value="chronicle"
                          // Half an edit is kept while another tab is looked at.
                          forceMount={editing}
                        >
                          {editing && savedRecord ? (
                            <ChronicleEditor
                              value={savedRecord.chronicle}
                              onCancel={() => setEditing(false)}
                              onSave={(text) => saveText(openRecord.id, text).then(() => setEditing(false))}
                            />
                          ) : (
                            <div className="space-y-2">
                              <Button variant="outline" size="sm" onClick={() => setEditing(true)} disabled={!openRecord.chronicle?.trim()}>
                                <Pencil className="mr-1 h-3.5 w-3.5" /> Edit
                              </Button>
                              <div className={PAGE}>{openRecord.chronicle}</div>
                            </div>
                          )}
                        </TabsContent>
                        {openRecord.condensed && hasCondensedVersion(openRecord.condensed) && (
                          <TabsContent value="short">
                            <StoryAndPoints {...openRecord.condensed} />
                          </TabsContent>
                        )}
                        {openRecord.condensed?.quickRecap && (
                          <TabsContent value="recap">
                            <StoryAndPoints {...openRecord.condensed.quickRecap} />
                          </TabsContent>
                        )}
                        {openRecord.extras && (
                          <TabsContent value="quotes">
                            <div className="space-y-4">
                              <QuotesView extras={openRecord.extras} onCopy={copy} />
                              {openRecord.extras.jests.length > 0 && (
                                <section>
                                  <h4 className="font-semibold">Jests</h4>
                                  <ExtrasList items={openRecord.extras.jests} extras={openRecord.extras} emptyLabel="" onCopy={copy} />
                                </section>
                              )}
                              {openRecord.extras.gore.length > 0 && (
                                <section>
                                  <h4 className="font-semibold">Gore</h4>
                                  <ExtrasList items={openRecord.extras.gore} extras={openRecord.extras} emptyLabel="" onCopy={copy} />
                                </section>
                              )}
                            </div>
                          </TabsContent>
                        )}
                        {openRecord.groundedTranscript?.trim() && (
                          <TabsContent value="transcript">
                            <div className={PAGE}>{transcriptToRead(openRecord.groundedTranscript)}</div>
                          </TabsContent>
                        )}
                        {added && <TabsContent value={added.value}>{added.content}</TabsContent>}
                      </Tabs>
                    </>
                  )}
                </div>
              )}
            </div>
          )
        })}
      </CardContent>
    </Card>
  )
}

/** Presence marker for one of the two artefacts a reforge can run from.
 *  Absence is stated rather than omitted — a missing chip would be read as a
 *  layout quirk, whereas a struck-through one is read as a fact. */
function SourceChip(props: { ok: boolean; label: string }) {
  return (
    <span
      className={`rounded px-1 py-0.5 text-[10px] ${
        props.ok
          ? 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-400'
          : 'bg-muted text-muted-foreground line-through'
      }`}
      title={props.ok ? `${props.label} saved with this run` : `no ${props.label} saved with this run`}
      aria-label={props.ok ? `${props.label} saved with this run` : `no ${props.label} saved with this run`}
    >
      {props.label}
    </span>
  )
}
