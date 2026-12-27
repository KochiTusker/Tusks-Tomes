// Add a Foundry file: choose it, check which evening is which, press Read.
//
// Works on chronicles that are already finished and never writes to one. One
// file may hold several evenings; each is matched to its chronicle by the
// numbers read aloud (lib/findTranscript.ts), the user can correct any, and
// one button reads them all. An evening that fails leaves the others saved.

import { useEffect, useMemo, useRef, useState } from 'react'
import { toast } from 'sonner'
import { Dices, Upload, X } from 'lucide-react'
import { Button } from '@/platform/ui/button'
import { useAskBeforeLeaving } from '@/platform/lib/leaveGuard'
import { ExperimentalChip } from '@/platform/ui/experimental-chip'
import { Progress } from '@/platform/ui/progress'
import { isSbv } from '@/features/caption-repair'
import { getSpeakers, type Speaker } from '@/features/corrections'
import { CHRONICLE_LIBRARY_EVENT, getChronicle, listChronicles, type ChronicleSummary } from '@/features/library'
import { chronicleRunning } from '@/features/pipeline'
import { listSessions, type SessionManifest } from '@/features/transcription'
import type { RollNames, SessionRollsSummary } from '@shared/contracts/sessionRolls'
import { sameCampaign, type CampaignRef } from '@shared/contracts/campaigns'
import { canJoin, losesASession, readRollFile, type RollFile } from '@shared/rolls/rollFile'
import { rollsDamageByItself } from '@shared/rolls/turns'
import { useReceived } from '../hooks/useReceived'
import { byChronicle, labelsIn, matchedNames, partsOf, recordOf, type Evening, type FileSession } from '../lib/evening'
import { againstCaptions, campaignsOf, findInCampaign, findTranscript, readCaptions } from '../lib/findTranscript'
import { captionsOf } from '../lib/redoDice'
import { readTable, startReading, tableReaders, type TableReader } from '../lib/readTable'
import { newlyReceived, settleReceived, type RollFileText } from '../lib/receivedClient'
import { getNames, listEvenings, saveEvening } from '../lib/sessionRollsClient'
import { inTurn, settleName, withName, type NameChange } from '../lib/changeEvening'
import { eveningDate, eveningTimes, plural } from '../lib/words'
import { NameTable } from './NameTable'
import { SELECT } from './selectStyle'

const titleOf = (c: ChronicleSummary) => `${c.campaign || 'No campaign'}, session ${c.sessionNumber} (saved ${eveningDate(c.createdAt)})`

const HOW = {
  numbers: 'Matched by the numbers read aloud.',
  date: 'Guessed from the date. Please check it.',
  chosen: null,
} as const

const TEST = {
  marked: 'Marked as a test in Foundry.',
  looks: 'Looks like a test: only the DM rolled.',
  user: 'Marked as a test by you.',
} as const

/** Foundry closes a session after four quiet hours; until then it can grow. */
const stillOpen = ({ received, session: { file } }: FileSession) =>
  !!received && !!file.startedAt && Date.parse(received.receivedAt) - Date.parse(file.startedAt) < (file.rolls.at(-1)!.seconds + 4 * 3600) * 1000

/** Reads once, however many evenings look at the same transcript. */
function remembered<T>(read: (id: string) => Promise<T>): (id: string) => Promise<T> {
  const seen = new Map<string, Promise<T>>()
  return (id) => {
    if (!seen.has(id)) seen.set(id, read(id))
    return seen.get(id)!
  }
}

export function AddDice({ saved, forChronicle, onClose, onRead, onBusy }: {
  saved: readonly SessionRollsSummary[]
  /** The session it was asked from: where a file goes that fits no other. */
  forChronicle: string | null
  onClose: () => void
  /** Everything chosen is read and saved, for these chronicles. Says whether
   *  their dice are now on the page. */
  onRead?: (chronicleIds: string[]) => boolean
  onBusy?: (busy: boolean) => void
}) {
  const [chronicles, setChronicles] = useState<ChronicleSummary[]>([])
  const [speakers, setSpeakers] = useState<Speaker[]>([])
  const [readers, setReaders] = useState<TableReader[]>([])
  const [readerKey, setReaderKey] = useState('')

  const [sessions, setSessions] = useState<FileSession[]>([])
  const [evenings, setEvenings] = useState<Evening[]>([])
  const [names, setNames] = useState<Record<string, RollNames>>({})
  /** What is being worked on; nothing else can be changed meanwhile. */
  const [busy, setBusy] = useState<{ label: string; percent: number | null } | null>(null)
  // Only the reading by an AI counts its parts: the page asks it, so it stops here.
  useAskBeforeLeaving(busy != null && busy.percent !== null)
  const stop = useRef<AbortController | null>(null)
  const fileInput = useRef<HTMLInputElement>(null)
  const received = useReceived(true)
  /** The copies already fetched, by digest. */
  const fetched = useRef(new Set<string>())

  const transcriptOf = useMemo(() => remembered(async (id) => (await getChronicle(id)).groundedTranscript ?? ''), [])
  const captions = useMemo(() => remembered(captionsOf), [])

  useEffect(() => {
    const load = () => void listChronicles().then(setChronicles).catch(() => {})
    load()
    // Without a Speakers list the transcript's own labels still work.
    void getSpeakers().then((d) => setSpeakers(d.speakers)).catch(() => {})
    void tableReaders().then(setReaders).catch(() => {})
    window.addEventListener(CHRONICLE_LIBRARY_EVENT, load)
    return () => window.removeEventListener(CHRONICLE_LIBRARY_EVENT, load)
  }, [])
  useEffect(() => () => stop.current?.abort(), [])
  useEffect(() => {
    onBusy?.(busy !== null)
    return () => onBusy?.(false)
  }, [busy, onBusy])

  /** Put each session with its chronicle, and find the transcript to read. */
  const place = async (next: FileSession[], library = chronicles) => {
    const groups = byChronicle(next)
    setSessions(next)
    // Without recordings the saved transcript still works.
    const recordings = (await listSessions().catch((): SessionManifest[] => [])).filter((s) => s.processing.transcribedAt)
    const placed: Evening[] = []
    for (const group of groups) {
      const chronicle = library.find((c) => c.id === group.chronicleId)
      if (!chronicle) continue
      const before = evenings.find((e) => e.chronicle.id === chronicle.id && e.session.csv === group.session.csv)
      const transcript = before?.transcript ?? (await findTranscript(group.session.file, await transcriptOf(chronicle.id), recordings, captions))
      placed.push({ chronicle, fileName: group.fileName, session: group.session, transcript })
    }
    const campaigns = new Map(placed.map((e) => [e.chronicle.campaign, e.chronicle]))
    const known = await Promise.all([...campaigns].map(async ([name, c]) => [name, names[name] ?? (await getNames(c))] as const))
    setNames((n) => ({ ...n, ...Object.fromEntries(known) }))
    setEvenings(placed)
  }

  const working = async (label: string, work: () => Promise<void>) => {
    setBusy({ label, percent: null })
    try {
      await work()
    } catch (err) {
      if ((err as Error).name === 'AbortError') toast.info('Stopped. Evenings that were finished are saved.')
      else toast.error((err as Error).message, { duration: Infinity })
    } finally {
      setBusy(null)
    }
  }

  const addFiles = (files: (library: ChronicleSummary[]) => Promise<RollFileText[]>) =>
    working('Looking for the evening of each session…', async () => {
      const found: FileSession[] = []
      const library = await listChronicles()
      setChronicles(library)
      for (const { name, text, received } of await files(library)) {
        const check = readRollFile(text)
        if (!check.ok) {
          toast.error(`${name}: ${check.reason}`, { duration: Infinity })
          continue
        }
        for (const session of check.sessions) {
          const key = session.file.sessionIds.join()
          // It grew in Foundry: what the user chose for it still stands.
          const before = received && sessions.find((s) => s.key === key && (s.how === 'chosen' || s.test === 'user'))
          if (before) {
            found.push({ ...before, received, session })
            continue
          }
          // Marked in Foundry, it is a test. One that only looks like it is a
          // game after all when its numbers were read aloud at a table.
          const candidate = session.test === 'marked' ? null : await findInCampaign(session.file, library, saved, transcriptOf)
          const match = session.test === 'looks' && candidate?.how !== 'numbers' ? null : candidate
          const together = [...sessions, ...found].filter((s) => s.key !== key && s.chronicleId === match?.id).map((s) => s.session)
          const fits = match && canJoin([...together, session])
          found.push({ key, received, fileName: name, session, chronicleId: fits ? match.id : '', how: fits ? match.how : null, test: match ? null : session.test })
        }
      }
      // Asked from one session, a file with one evening in it is that one's.
      const games = found.filter((f) => !f.test)
      if (forChronicle && games.length === 1 && !games[0].received && !games[0].chronicleId) Object.assign(games[0], { chronicleId: forChronicle, how: 'chosen' })
      // The same session added twice is there once, as in its latest file.
      if (found.length) await place([...new Map([...sessions, ...found].map((s) => [s.key, s])).values()], library)
    })

  const waiting = received.filter((s) => s.state === 'waiting')
  const leftOut = received.filter((s) => s.state === 'left-out')
  const arrived = waiting.some((s) => !fetched.current.has(s.digest))
  // Sessions that came over by themselves go the same way as a chosen file,
  // each copy once, whatever becomes of it.
  useEffect(() => {
    if (!arrived || busy) return
    const before = new Set(fetched.current)
    for (const s of waiting) fetched.current.add(s.digest)
    void addFiles((library) => newlyReceived(before, library))
  })

  /** Tell Tomes these copies are dealt with, so they are not shown again. */
  const settle = async (done: readonly FileSession[], state: 'done' | 'left-out') => {
    const copies = new Map(done.flatMap((s) => (s.received ? [[s.received.id, s.received]] : [])))
    for (const copy of copies.values()) await settleReceived(copy, state)
  }

  const leaveOut = (s: FileSession) =>
    working('…', async () => {
      const rest = sessions.filter((o) => o.key !== s.key)
      if (!rest.some((o) => o.received?.id === s.received?.id)) await settle([s], 'left-out')
      await place(rest)
    })

  const bringBack = () =>
    working('…', async () => {
      for (const s of leftOut) {
        fetched.current.delete(s.digest)
        await settleReceived(s, 'waiting')
      }
    })

  const move = (key: string, chronicleId: string) =>
    working('Finding the transcript…', () => place(sessions.map((s) => (s.key === key ? { ...s, chronicleId, how: 'chosen', test: null } : s))))

  const markTest = (s: FileSession) =>
    working('…', () => place(sessions.map((o) => (o.key === s.key ? { ...o, chronicleId: '', how: null, test: 'user' } : o))))

  /** Not a test after all: back to where it would have gone. */
  const unmarkTest = (s: FileSession) =>
    working('Looking for its chronicle…', async () => {
      const beside = sessions.find((o) => o.key !== s.key && o.chronicleId && o.session.file.startedAt && o.session.file.startedAt === s.session.file.startedAt)
      const match = beside ? { id: beside.chronicleId, how: 'chosen' as const } : await findInCampaign(s.session.file, chronicles, saved, transcriptOf)
      await place(sessions.map((o) => (o.key === s.key ? { ...o, chronicleId: match?.id ?? '', how: match?.how ?? null, test: null } : o)))
    })

  const useCaptionFile = (evening: Evening, file: File) =>
    working('Reading the caption file…', async () => {
      const text = await file.text()
      if (!isSbv(text)) throw new Error(`${file.name} has no times in it. Choose the .sbv file of this evening.`)
      const transcript = againstCaptions(evening.session.file, readCaptions(text), 'file')
      if (!transcript.sure) throw new Error(`The dice of this evening don't fit ${file.name}. Is it another evening?`)
      setEvenings((all) => all.map((e) => (e.chronicle.id === evening.chronicle.id ? { ...e, transcript } : e)))
    })

  const matchedIn = (campaign: string, chosen: RollNames) => {
    const own = evenings.filter((e) => e.chronicle.campaign === campaign)
    return matchedNames(own.flatMap((e) => e.session.file.rolls), own.flatMap((e) => labelsIn(e.transcript)), speakers, chosen)
  }
  const campaigns = [...new Set(evenings.map((e) => e.chronicle.campaign))].map((campaign) => ({ campaign, matched: matchedIn(campaign, names[campaign] ?? { links: {} }) }))
  const matchedFor = (e: Evening) => campaigns.find((c) => c.campaign === e.chronicle.campaign)!.matched
  const plan = evenings.map((evening) => ({ evening, parts: partsOf(evening, matchedFor(evening).owners) }))
  const questions = plan.reduce((n, p) => n + p.parts.length, 0)
  const reader = readers.find((r) => r.key === readerKey) ?? readers[0]

  const changeName = async (campaign: string, change: NameChange) => {
    const its: CampaignRef = evenings.find((e) => e.chronicle.campaign === campaign)?.chronicle ?? { campaign }
    setNames((n) => ({ ...n, [campaign]: withName(n[campaign] ?? { links: {} }, change) }))
    await settleName(its, change).catch((err: Error) => toast.error(`Couldn't save that name: ${err.message}`))
  }

  const read = () =>
    working('Starting…', async () => {
      if (await chronicleRunning()) throw new Error('A chronicle is being written. Read the dice when it is finished.')
      const signal = (stop.current = new AbortController()).signal
      const allowance = await startReading()
      const earlier = await listEvenings()
      let asked = 0
      const left: string[] = []
      for (const [i, { evening, parts }] of plan.entries()) {
        const matched = matchedFor(evening)
        const { sessionIds, startedAt } = evening.session.file
        // Saved in one evening with a session that is not here: replacing it
        // would drop the other. Said before the AI is paid to read it.
        if (earlier.some((e) => e.foundrySessions.some((f) => sessionIds.includes(f)) && losesASession(e.foundrySessions, sessionIds))) {
          left.push(eveningDate(startedAt))
          continue
        }
        const onPart = (done: number) =>
          setBusy({ label: `Evening ${i + 1} of ${plan.length}, part ${Math.min(done + 1, parts.length)} of ${parts.length}`, percent: (100 * (asked + done)) / Math.max(1, questions) })
        onPart(0)
        const reading = await readTable({ parts, owners: matched.owners, dm: matched.dm, reader, allowance, signal, onPart })
        asked += parts.length
        // A name may have been changed while the AI was reading.
        const { campaign } = evening.chronicle
        await inTurn(async () => saveEvening(recordOf(evening, reading, matchedIn(campaign, await getNames(evening.chronicle)))))
        await settle(sessions.filter((s) => s.chronicleId === evening.chronicle.id), 'done')
        // Finished evenings leave the list, so a second press reads the rest.
        setEvenings((all) => all.filter((e) => e.chronicle.id !== evening.chronicle.id))
        setSessions((all) => all.filter((s) => s.chronicleId !== evening.chronicle.id))
      }
      const games = new Set(plan.flatMap(({ evening }) => sessions.filter((s) => s.chronicleId === evening.chronicle.id).map((s) => s.received?.id)))
      await settle(sessions.filter((s) => s.test && !games.has(s.received?.id)), 'left-out')
      if (left.length) {
        toast.error(`Not read: ${left.join(', ')}. These dice are already saved together with another session. Remove that one first: open its session and choose Dice.`, { duration: Infinity })
      }
      const done = plan.length - left.length
      const opened = done > 0 && !left.length && onRead?.(plan.map((p) => p.evening.chronicle.id))
      if (done) toast.success(`The dice of ${plural(done, 'evening')} are read and saved. ${opened ? '' : 'Open the session and choose Dice. '}No chronicle was changed.`)
    })

  return (
    <section className="space-y-4 rounded-md border border-border p-3" data-session-rolls>
      <div className="flex items-start justify-between gap-2">
        <div>
          <h4 className="flex items-center gap-2 font-semibold">
            <Dices className="h-4 w-4 desk:hidden" /> <span className="desk:sr-only">Dice from Foundry</span> <ExperimentalChip />
          </h4>
          <p className="text-sm text-muted-foreground">
            Works out which rolls really counted, for one session or several, from the file Foundry saved and what was said at
            the table. Your chronicles are never changed.
          </p>
        </div>
        <Button variant="ghost" size="sm" disabled={!!busy} onClick={onClose}>
          Close
        </Button>
      </div>
          <div>
            <input
              ref={fileInput}
              type="file"
              accept=".csv,text/csv"
              multiple
              className="hidden"
              aria-label="Dice file from Foundry"
              onChange={(e) => {
                const files = [...(e.target.files ?? [])]
                e.target.value = ''
                void addFiles(() => Promise.all(files.map(async (f) => ({ name: f.name, text: await f.text() }))))
              }}
            />
            <Button variant="outline" disabled={!!busy} onClick={() => fileInput.current?.click()}>
              <Upload className="mr-2 h-4 w-4" /> Choose the file
            </Button>
            <p className="mt-1 text-xs text-muted-foreground">
              A .csv file. It can hold several evenings, and you can go back to sessions you already have a chronicle for.
            </p>
          </div>

          {sessions.length > 0 && (
            <ul className="space-y-2">
              {sessions.map((s) => {
                const { file, warnings } = s.session
                const who = [...new Set(file.rolls.map((r) => r.who).filter(Boolean))]
                const evening = evenings.find((e) => e.chronicle.id === s.chronicleId)
                const shared = sessions.filter((o) => o.chronicleId && o.chronicleId === s.chronicleId).length > 1
                return (
                  <li key={s.key} className="space-y-2 rounded-md border border-border p-3" data-roll-session>
                    <div className="flex items-start justify-between gap-2">
                      <p className="text-sm">
                        <strong>{eveningDate(file.startedAt)}</strong>, {file.startedAt && `${eveningTimes(file)}, `}{plural(file.rolls.length, 'roll')}
                        <span className="block text-xs text-muted-foreground">
                          {who.slice(0, 8).join(', ')}
                          {who.length > 8 && ` and ${who.length - 8} more`}
                        </span>
                      </p>
                      <button
                        type="button"
                        aria-label={`Leave out ${eveningDate(file.startedAt)}`}
                        disabled={!!busy}
                        onClick={() => void leaveOut(s)}
                      >
                        <X className="h-4 w-4" />
                      </button>
                    </div>
                    {warnings.map((w) => (
                      <p key={w} className="text-sm text-amber-700 dark:text-amber-400">
                        {w}
                      </p>
                    ))}
                    {file.campaign && !s.test && <CampaignInFoundry file={file} chosen={chronicles.find((c) => c.id === s.chronicleId)} saved={saved} chronicles={chronicles} />}
                    {s.received && stillOpen(s) && (
                      <p className="text-xs text-muted-foreground">Came over while this session was still open in Foundry. If you play on, the rest follows by itself.</p>
                    )}
                    {rollsDamageByItself(file.rolls) && (
                      <p className="text-sm text-amber-700 dark:text-amber-400">
                        Damage was rolled with every attack, hit or not, so more turns will need your review. Turning off
                        &quot;automatically roll damage&quot; in Beyond20 helps next time.
                      </p>
                    )}
                    {s.test ? (
                      <div className="flex flex-wrap items-center gap-2 text-sm" data-roll-test={s.test}>
                        <span>{TEST[s.test]} Left out of every total.</span>
                        <Button variant="outline" size="sm" disabled={!!busy} onClick={() => void unmarkTest(s)}>
                          This was a real game
                        </Button>
                      </div>
                    ) : (
                      <>
                        <label className="flex flex-wrap items-center gap-2 text-sm">
                          Belongs to
                          <select className={SELECT} value={s.chronicleId} disabled={!!busy} onChange={(e) => void move(s.key, e.target.value)}>
                            <option value="">No chronicle: leave this one out</option>
                            {chronicles.map((c) => (
                              <option key={c.id} value={c.id}>
                                {titleOf(c)}
                              </option>
                            ))}
                          </select>
                        </label>
                        <p className="text-xs text-muted-foreground">
                          {s.how ? HOW[s.how] : 'No chronicle fits by itself. Choose one if you have it.'}
                          {shared && ' Read as one evening with the other session of this chronicle.'}
                          {saved.some((e) => e.chronicleIds.includes(s.chronicleId)) && ' This chronicle already has dice; the same evening is replaced.'}{' '}
                          <button type="button" className="underline" disabled={!!busy} onClick={() => void markTest(s)}>
                            This was only a test
                          </button>
                        </p>
                      </>
                    )}
                    {evening && (
                      <p className="text-xs text-muted-foreground" data-roll-times={evening.transcript.sure ? evening.transcript.times : 'unsure'}>
                        {!evening.transcript.sure
                          ? "The dice couldn't be placed in the transcript: too few numbers were read aloud, or it is another evening. Only what Foundry's hit points prove will count, and no AI is asked."
                          : evening.transcript.times === 'order'
                            ? 'The saved transcript has no times, so the dice are matched by their order only. A caption file of the recording is more exact.'
                            : "Uses the recording's own times."}{' '}
                        {evening.transcript.times === 'order' && (
                          <label className="cursor-pointer underline">
                            Add a caption file (.sbv)
                            <input
                              type="file"
                              accept=".sbv"
                              className="sr-only"
                              disabled={!!busy}
                              onChange={(e) => {
                                const file = e.target.files?.[0]
                                e.target.value = ''
                                if (file) void useCaptionFile(evening, file)
                              }}
                            />
                          </label>
                        )}
                      </p>
                    )}
                  </li>
                )
              })}
            </ul>
          )}

          {leftOut.length > 0 && (
            <p className="text-xs text-muted-foreground">
              {plural(leftOut.length, 'session')} from Foundry left out.{' '}
              <button type="button" className="underline" disabled={!!busy} onClick={() => void bringBack()}>
                Bring back
              </button>
            </p>
          )}

          {campaigns.map(({ campaign, matched }) => (
            <NameTable
              key={campaign}
              campaign={campaign}
              matched={matched}
              disabled={!!busy}
              onChange={(change) => void changeName(campaign, change)}
            />
          ))}

          {evenings.length > 0 && (
            <div className="flex flex-wrap items-center gap-3">
              {questions > 0 && (
                <label className="flex items-center gap-2 text-sm">
                  Read by
                  <select className={SELECT} value={reader?.key ?? ''} disabled={!!busy} onChange={(e) => setReaderKey(e.target.value)}>
                    {!reader && <option value="">No AI connected</option>}
                    {readers.map((r) => (
                      <option key={r.key} value={r.key}>
                        {r.label}
                      </option>
                    ))}
                  </select>
                </label>
              )}
              <Button disabled={!!busy || (questions > 0 && !reader)} onClick={() => void read()}>
                Read the dice of {plural(evenings.length, 'evening')}
              </Button>
              <span className="text-xs text-muted-foreground">
                {questions > 0 ? `${plural(questions, 'short question')} to the AI; only the fights are sent.` : 'No AI is needed.'}
              </span>
            </div>
          )}

          {busy && (
            <div className="space-y-2" role="status">
              <div className="flex items-center justify-between gap-2 text-sm">
                {busy.label}
                {busy.percent !== null && (
                  <Button variant="outline" size="sm" onClick={() => stop.current?.abort()}>
                    Stop
                  </Button>
                )}
              </div>
              {busy.percent !== null && <Progress value={busy.percent} />}
            </div>
          )}
    </section>
  )
}

/** Shown only for a Foundry game that holds several campaigns. */
function CampaignInFoundry({ file, chosen, saved, chronicles }: {
  file: RollFile
  chosen: ChronicleSummary | undefined
  saved: readonly SessionRollsSummary[]
  chronicles: readonly ChronicleSummary[]
}) {
  const known = campaignsOf(file, saved, chronicles)
  const other = known && chosen && !known.some((c) => sameCampaign(c, chosen))
  return (
    <p className={other ? 'text-sm text-amber-700 dark:text-amber-400' : 'text-xs text-muted-foreground'} data-foundry-campaign>
      Campaign in Foundry: <strong>{file.campaign!.name}</strong>.
      {other && ' This chronicle is of another campaign. Is that right?'}
      {!known && " Tomes doesn't know this one yet. It remembers the campaign of the chronicle you choose."}
    </p>
  )
}
