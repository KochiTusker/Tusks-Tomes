// Has an AI read saved sessions for the things that happen in them, when the
// user asks for it: one session after another, each saved as soon as it is
// read, so that stopping, a spent limit or a restart loses at most the one it
// was in, and what was read is never paid for twice.

import type { JobBrowserSettings } from '../../../../shared/contracts/jobs.js'
import type { SessionFacts } from '../../../../shared/contracts/campaignTally.js'
import { MOMENT_KINDS, type FoundMoment, type FoundMoments, type MomentKind, type ReadingState, type SessionReading, type WhyUnread } from '../../../../shared/contracts/foundMoments.js'
import type { OtherAi } from '../../../../shared/contracts/madeWrapped.js'
import { foundIn, leftToFind, lookedFor, wantedOf } from '../../../../shared/wrapped/happened.js'
import { heroesOnly } from '../../../../shared/wrapped/heroesOnly.js'
import type { PlayedSession } from '../../../../shared/wrapped/sessions.js'
import { factsOf, tableFor, type TallyInput } from '../../../../shared/wrapped/tally.js'
import { turnsOf } from '../../../../shared/wrapped/voices.js'
import { textId } from '../../../../shared/wrapped/words.js'
import { startJob } from '../../../platform/statusLines.js'
import { readSettings } from '../../maintenance/index.js'
import { yesIn } from '../../../../shared/wrapped/readingYes.js'
import { haltFor, RunRefused, type Aside, type FinishedChronicle, type ServerRuns } from '../../server-runs/index.js'
import { factsFile, foundFile, inTurn, type Library, nameOf, readCampaign, readFacts, readFactsFile, readFound, readFoundFile, replace, sessionsOf, wholeLibrary } from './campaignSessions.js'

type Wanted = { kinds: MomentKind[]; counters: { id: string; name: string }[] }
type Read = Omit<TallyInput, 'range' | 'outOfReach'>

/** What to look for in a session: what nobody has yet, and with `again` also
 *  what the AI declined before. */
function wantedIn(session: PlayedSession, { list, found }: Read, anyHeroes: boolean, again: boolean): Wanted {
  const { open, declined } = leftToFind(wantedOf(list, anyHeroes), foundIn(session, found))
  const wanted = again ? [...open, ...declined] : open
  return {
    kinds: MOMENT_KINDS.filter((k) => wanted.includes(k)),
    counters: list.counters.filter((c) => wanted.includes(c.id)).map(({ id, name }) => ({ id, name })),
  }
}
const isNothing = ({ kinds, counters }: Wanted) => kinds.length + counters.length === 0

type NotRead = { why: 'asks' | 'stopped' | 'failed'; message?: string; usd?: number; yes?: string }
const yesNow = async () => JSON.stringify(yesIn({ ...(await readSettings()) }))

const HOW_MUCH = { none: 0, some: 1, all: 2 }

/** The answer, with what an earlier reading of the same words found. Only one
 *  that read all of a session replaces what is there: another adds to it. A
 *  hero going down stays, as the user may have answered for it. */
function together(before: FoundMoments | null, now: Pick<FoundMoments, 'looked' | 'moments' | 'phrases'>, usd: number, words: string, withoutRepeats: (m: readonly FoundMoment[]) => FoundMoment[]): FoundMoments {
  const kept = before?.moments.filter((m) => m.what === 'down' || now.looked[m.what] !== 'all') ?? []
  const was = Object.entries(before?.looked ?? {}).filter(([what, much]) => !now.looked[what] || HOW_MUCH[much] > HOW_MUCH[now.looked[what]])
  return {
    version: 1,
    savedAt: new Date().toISOString(),
    words,
    looked: { ...now.looked, ...Object.fromEntries(was) },
    moments: withoutRepeats([...kept, ...now.moments]).sort((a, b) => a.at - b.at || a.from - b.from),
    phrases: [...new Set([...(before?.phrases ?? []), ...now.phrases])],
    usd: (before?.usd ?? 0) + usd,
  }
}

/** A session as it is saved now, by any of the chronicles it had, in whichever
 *  campaign it is by now. Null when all of them are gone. */
function sessionNow(library: Library, copies: readonly string[]): { campaign: string; session: PlayedSession } | null {
  const chronicle = library.chronicles.find((c) => copies.includes(c.id))
  if (!chronicle) return null
  const campaign = nameOf(chronicle, library)
  return { campaign, session: sessionsOf(library, campaign).find((s) => s.copies.includes(chronicle.id))! }
}

/** Keeps that the user wanted no AI to read this one. */
async function leaveOut(chronicleId: string): Promise<void> {
  if (!(await readSettings()).campaignWrapped) return
  await inTurn(async () => {
    const { state } = await readFactsFile(chronicleId)
    const facts: SessionFacts = { version: 1, savedAt: new Date().toISOString(), ...factsOf([chronicleId], await readFacts([chronicleId])), leftOut: true }
    await replace(factsFile(chronicleId), state, facts)
  })
}

/** The campaign of a new session that is to be read by itself, or why it isn't.
 *  One that was read before is offered again on the page, where its cost is.
 *  Without a hero no crime could be found, and it would be paid for twice. */
async function toReadIn(chronicleId: string): Promise<{ campaign: string } | 'no-heroes' | null> {
  const { campaignWrapped, wrappedReads } = await readSettings()
  if (!campaignWrapped || wrappedReads !== true) return null
  const library = await wholeLibrary()
  const now = sessionNow(library, [chronicleId])
  if (!now) return null
  const read = await readCampaign(library, now.campaign)
  if (now.session.copies.some((id) => read.found.has(id)) || !turnsOf(now.session).length) return null
  return tableFor(read).heroes.length ? { campaign: now.campaign } : 'no-heroes'
}

export class MomentReader {
  private state: ReadingState | null = null
  private stopping: AbortController | null = null
  /** New sessions still to be read by themselves. */
  private newOnes: FinishedChronicle[] = []
  private choosing = false
  /** The one of those that is under way or next. */
  private newOne: string | null = null
  /** Those that waited for a hero to be known. */
  private noHeroes: FinishedChronicle[] = []
  /** What the one under way has cost, a part that isn't done included. */
  private spent = () => 0
  /** Every copy of the sessions that are read now or next, and why others were
   *  not read. `yes`: the one that no longer covered the cost. */
  private underWay: string[] = []
  private readonly unread = new Map<string, NotRead>()
  /** New sessions that were looked up while they waited: they are read. */
  private readonly sure = new Set<string>()
  /** How often it was stopped. */
  private stops = 0

  constructor(private readonly runs: ServerRuns) {}

  /** Reads a session once its chronicle is saved, if the user said yes to that.
   *  Whatever becomes of it, the chronicle is done: a failure is said on the
   *  page, which offers the session again. */
  async after(chronicle: FinishedChronicle): Promise<void> {
    if (chronicle.leftOut) {
      await leaveOut(chronicle.chronicleId).catch((err: Error) => console.warn('[campaign-wrapped] a session that was left out could not be noted:', err.name))
      return
    }
    this.newOnes.push(chronicle)
    await this.nextNew()
  }

  /** The user said who the heroes are: what waited for that is next. */
  async heroesKnown(): Promise<void> {
    this.newOnes.push(...this.noHeroes.splice(0))
    await this.nextNew()
  }

  /** Where a saved session stands, or null when it isn't there. The page asks
   *  again and again while it waits, so that is answered from memory. */
  async about(chronicleId: string): Promise<SessionReading | null> {
    if (this.underWay.includes(chronicleId)) return { state: this.state?.state === 'reading' ? 'reading' : 'waiting' }
    const next = this.newOne === chronicleId || this.newOnes.some((n) => n.chronicleId === chronicleId)
    const settings = await readSettings()
    if (next && settings.wrappedReads === true && this.sure.has(chronicleId)) return { state: 'waiting' }
    this.sure.delete(chronicleId)
    const library = await wholeLibrary()
    const now = sessionNow(library, [chronicleId])
    if (!now) return null
    const { campaign, session } = now
    const read = await readCampaign(library, campaign)
    const found = foundIn(session, read.found)
    const unread = (why: WhyUnread | null, { message = null, usd }: { message?: string | null; usd?: number } = {}): SessionReading => ({ campaign, letters: session.transcript.length, again: !found && session.copies.some((id) => read.found.has(id)), state: 'unread', why, message, ...(usd !== undefined && { usd }) })
    if (found) {
      const wanted = [...MOMENT_KINDS, ...read.list.counters.filter((c) => c.happens).map((c) => c.id)]
      if (!wanted.some((w) => lookedFor(w, found))) return unread('declined', found)
      const counts = wanted.map((what) => ({
        what: read.list.counters.find((c) => c.id === what)?.name ?? what,
        count: found.moments.filter((m) => m.what === what).length,
      }))
      return { state: 'read', found: counts.filter((c) => c.count > 0), whole: Object.values(found.looked).every((much) => much === 'all'), ...(found.usd !== undefined && { usd: found.usd }) }
    }
    if (!turnsOf(session).length) return unread('no-words')
    if (factsOf(session.copies, read.facts).leftOut) return unread('left-out')
    if (settings.wrappedReads !== true) return unread('free')
    if (!tableFor(read).heroes.length) return unread('no-heroes')
    if (next) {
      this.sure.add(chronicleId)
      return { state: 'waiting' }
    }
    const left = session.copies.flatMap((id) => this.unread.get(id) ?? [])[0]
    // The user has said yes to the price since.
    if (!left || (left.why === 'asks' && left.yes !== (await yesNow()))) return unread(null)
    return unread(left.why, left)
  }

  private leave(ids: readonly string[], left: NotRead): void {
    for (const id of ids) this.unread.set(id, left)
  }

  private async nextNew(): Promise<void> {
    if (this.choosing) return
    this.choosing = true
    try {
      while (!this.stopping && this.newOnes.length) await this.readNew(this.newOnes.shift()!)
    } finally {
      this.choosing = false
      this.newOne = null
    }
  }

  private async readNew(chronicle: FinishedChronicle): Promise<void> {
    const { chronicleId, browser } = chronicle
    const { stops } = this
    this.newOne = chronicleId
    let campaign: string | null = null
    try {
      const first = await toReadIn(chronicleId)
      if (first === 'no-heroes') this.noHeroes.push(chronicle)
      if (first === 'no-heroes' || first === null || this.stops !== stops) return
      campaign = first.campaign
      let mine: ReadingState = { campaign, state: this.runs.isWorking() ? 'waiting' : 'starting', sessions: { done: 0, total: 1 }, parts: null, message: null, spentUsd: 0 }
      const before = this.state
      if (!this.stopping) this.state = mine
      await this.runs.whenFree()
      if (this.stops !== stops) return
      if (this.state === mine) this.state = mine = { ...mine, state: 'starting' }
      // It goes by Settings and the library as they are once its turn comes.
      const then = await toReadIn(chronicleId)
      if (this.stops !== stops) return
      if (then && then !== 'no-heroes') await this.start({ campaign: then.campaign, sessions: [chronicleId], browser, after: chronicle })
      else if (this.state === mine) this.state = before
    } catch (err) {
      if (this.stops !== stops) return
      // The user began one meanwhile: this one is next.
      if (this.stopping) this.newOnes.unshift(chronicle)
      else if (err instanceof RunRefused && err.asksFirst) {
        this.state = null
        this.leave([chronicleId], { why: 'asks', yes: await yesNow() })
        console.warn(`[campaign-wrapped] ${err.message}`)
      }
      else {
        const { message } = haltFor(err)
        this.leave([chronicleId], { why: 'failed', message })
        this.state = { campaign: campaign ?? '', state: 'failed', sessions: { done: 0, total: 1 }, parts: null, message, spentUsd: 0 }
      }
    }
  }

  now(): ReadingState | null {
    return this.state
  }

  busy(): boolean {
    return this.stopping !== null
  }

  stop(): ReadingState | null {
    this.stops += 1
    this.leave([...this.newOnes.map((n) => n.chronicleId), ...(this.newOne ? [this.newOne] : [])], { why: 'stopped' })
    // What a request that is cut off comes to is not known.
    this.leave(this.underWay, { why: 'stopped', ...(this.spent() > 0 && this.itsCost()) })
    this.newOnes = []
    this.newOne = null
    this.stopping?.abort()
    this.end({ state: 'stopped' })
    return this.state
  }

  /** `sessions`: chronicle ids, as the page shows them. One that was read is
   *  not read twice; `again` asks once more for what the AI declined. `after`:
   *  by itself, once that chronicle was saved. `other`: by this AI, once. */
  async start({ campaign, sessions, browser, again = false, other, after }: { campaign: string; sessions: readonly string[]; browser?: JobBrowserSettings; again?: boolean; other?: OtherAi; after?: FinishedChronicle }): Promise<ReadingState> {
    if (this.stopping) throw new RunRefused(409, 'Tomes is already reading sessions. Wait until it is done, or stop it first.')
    const stopping = (this.stopping = new AbortController())
    // One that follows a chronicle is on the page as waiting till it begins.
    if (!after) this.state = null
    try {
      const settings = await readSettings()
      if (!settings.campaignWrapped) throw new RunRefused(409, 'Campaign Wrapped is switched off in Settings.')
      const read = await readCampaign(await wholeLibrary(), campaign)
      const withWords = read.sessions.filter((s) => s.copies.some((id) => sessions.includes(id)) && turnsOf(s).length > 0)
      if (!withWords.length) throw new RunRefused(400, 'None of these sessions has a transcript to read.')
      const anyHeroes = tableFor(read).heroes.length > 0
      const chosen = withWords.filter((s) => !isNothing(wantedIn(s, read, anyHeroes, again)))
      if (!chosen.length) throw new RunRefused(409, 'These sessions have been read already.')
      const aside = await this.runs.aside(browser, chosen.reduce((n, s) => n + s.transcript.length, 0), other, after && { spentUsd: after.spentUsd, yes: yesIn({ ...settings }) })
      stopping.signal.throwIfAborted()
      this.underWay = chosen.flatMap((s) => s.copies)
      for (const id of this.underWay) this.unread.delete(id)
      this.state = { campaign, state: 'reading', sessions: { done: 0, total: chosen.length }, parts: null, message: null, spentUsd: 0 }
      void this.readAll(chosen, again, aside, stopping, !!after).finally(() => {
        after?.charge(aside.spentUsd())
        void this.nextNew()
      })
      return this.state
    } catch (err) {
      if (this.stopping === stopping) this.stopping = null
      void this.nextNew()
      throw stopping.signal.aborted ? new RunRefused(409, 'The reading was stopped.') : err
    }
  }

  /** What was spent, where that was all for one session. */
  private itsCost(): Pick<NotRead, 'usd'> {
    return this.state?.sessions.total === 1 ? { usd: this.spent() } : {}
  }

  private change(change: Partial<ReadingState>): void {
    if (this.state) this.state = { ...this.state, ...change }
  }

  private end(change: Partial<ReadingState>): void {
    if (!this.stopping && this.state?.state !== 'waiting' && this.state?.state !== 'starting') return
    this.stopping = null
    this.change({ ...change, parts: null })
    if (change.state === 'failed') this.leave(this.underWay, { why: 'failed', message: change.message ?? undefined, ...this.itsCost() })
    this.underWay = []
  }

  private async readAll(chosen: readonly PlayedSession[], again: boolean, aside: Aside, stopping: AbortController, byItself: boolean): Promise<void> {
    const { signal } = stopping
    this.spent = aside.spentUsd
    // Once it is stopped another may have begun, whose state this must not touch.
    const change = (to: Partial<ReadingState>) => !signal.aborted && this.change(to)
    // Switched off while it reads: its Stop button is gone too.
    const stopIfOff = async () => {
      const { campaignWrapped, wrappedReads } = await readSettings()
      if ((!campaignWrapped || (byItself && wrappedReads !== true)) && !signal.aborted) this.stop()
    }
    const soFar = () => {
      const replaced = aside.replaced()
      return { spentUsd: aside.spentUsd(), ...(replaced && { replaced }) }
    }
    const line = startJob('Reading saved sessions for Campaign Wrapped', { unit: 'sessions' })
    signal.addEventListener('abort', () => line.fail(), { once: true })
    try {
      for (const [i, session] of chosen.entries()) {
        if (this.runs.isWorking()) change({ state: 'waiting' })
        await this.runs.whenFree()
        await stopIfOff()
        signal.throwIfAborted()
        change({ state: 'reading' })
        await readOne(session.copies, again, aside, signal, (done, total) => {
          change({ parts: { done, total }, ...soFar() })
          void stopIfOff().catch(() => {})
        })
        change({ sessions: { done: i + 1, total: chosen.length }, parts: null, ...soFar() })
        if (!signal.aborted) this.underWay = this.underWay.filter((id) => !session.copies.includes(id))
        line.progress(i + 1, chosen.length)
      }
      if (signal.aborted) return
      line.finish()
      this.end({ state: 'done' })
    } catch (err) {
      if (signal.aborted) return
      line.fail()
      const { reason, message } = haltFor(err)
      this.end({ state: 'failed', message: reason === 'spending-limit' ? byItself && aside.limitInSettings ? 'With its chronicle, the session reached your spending limit.' : `It reached the limit of $${aside.limitUsd?.toFixed(2)} for one reading.` : message, ...soFar() })
    }
  }
}

/** Goes by what is saved as its turn comes: years of sessions take hours, and
 *  meanwhile one may be deleted, or its words changed. */
async function readOne(copies: readonly string[], again: boolean, aside: Aside, signal: AbortSignal, onPart: (done: number, total: number) => void): Promise<void> {
  const library = await wholeLibrary()
  const now = sessionNow(library, copies)
  if (!now && !library.reachable) throw new Error("Some of your saved sessions are in a folder Tomes can't reach now.")
  if (!now) return
  const { campaign, session } = now
  const read = await readCampaign(library, campaign)
  const { findMoments, withoutRepeats } = await import('../../../../shared/engine/pipeline/findMoments.js')
  const { table, labels, heroes } = tableFor(read)
  const { kinds, counters } = wantedIn(session, read, heroes.length > 0, again)
  if (isNothing({ kinds, counters })) return
  // As the page names them, so that no player's name comes back as a hero's.
  const only = heroesOnly(table, labels.filter((label) => table.voiceOf(label).kind === 'unlisted').sort())
  const lines = turnsOf(session).map(({ speaker, text }) => {
    const { kind, name } = only.voice(table.voiceOf(speaker))
    return { speaker: kind === 'unknown' ? 'Someone' : name, text: only.text(text) }
  })
  const wanted = { kinds, counters: counters.map(({ id, name }) => ({ id, name: only.text(name) })) }
  signal.throwIfAborted()
  const before = aside.spentUsd()
  const answer = await aside.ask(() => findMoments({ lines, heroes, wanted, session: aside.session, signal, onPart }))
  signal.throwIfAborted()
  const usd = aside.spentUsd() - before
  await inTurn(async () => {
    const library = await wholeLibrary()
    // One in a folder that is out of reach is not gone: what was paid for is kept.
    const saved = sessionNow(library, copies)?.session.copies ?? (library.reachable ? [] : session.copies)
    const earlier = foundIn({ ...session, copies: [...saved] }, await readFound(saved))
    const found = together(earlier, answer, usd, textId(session.transcript), withoutRepeats)
    // In every copy, so that deleting one of them loses nothing.
    for (const copy of saved) await replace(foundFile(copy), (await readFoundFile(copy)).state, found)
  })
}
