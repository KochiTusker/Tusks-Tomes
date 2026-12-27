// The Wrappeds the user made. Each is worked out from the tally once and saved
// whole in {dataDir}/session-facts/made/, so it stays as it was when a session
// is corrected or deleted, or the campaign goes on. Deleting a chronicle leaves
// them alone: only the user deletes one.

import { randomUUID } from 'node:crypto'
import { promises as fs } from 'node:fs'
import path from 'node:path'
import type { JobBrowserSettings } from '../../../../shared/contracts/jobs.js'
import type { TallyRange } from '../../../../shared/contracts/campaignTally.js'
import { coerceHumourTaste, HUMOUR_LEVELS, type HumourLevel } from '../../../../shared/contracts/humourTaste.js'
import { CARD_KINDS, type CardBody, type MadeChange, type MadeSummary, type MadeWrapped, type OtherAi, type Worded, type WrappedCard } from '../../../../shared/contracts/madeWrapped.js'
import { campaignKey } from '../../../../shared/contracts/savedLedgers.js'
import { coverOf, heroesOn, wrappedCards } from '../../../../shared/wrapped/cards.js'
import { humourOf } from '../../../../shared/wrapped/humour.js'
import { asTemplate, neverOn, tell } from '../../../../shared/wrapped/tell.js'
import { sessionFactsDir } from '../../../platform/appData.js'
import { campaignIdOf, campaignIn, readCampaignList } from '../../../platform/campaigns.js'
import { parseJsonObject, readSavedFile } from '../../../platform/savedFile.js'
import { readSettings } from '../../maintenance/index.js'
import { haltFor, RunRefused, type ServerRuns } from '../../server-runs/index.js'
import { inTurn, isObject, readList, removeWithCopies, replace, tallyOf, wholeLibrary } from './campaignSessions.js'

const madeDir = () => path.join(sessionFactsDir(), 'made')
const madeFile = (id: string) => path.join(madeDir(), `${id}.json`)
const isTone = (v: unknown): v is HumourLevel => HUMOUR_LEVELS.some((l) => l.id === v)

const LIST_IN: Record<CardBody['is'], string> = { numbers: 'numbers', rows: 'rows', exchange: 'lines', said: 'lines', pegs: 'sessions', guess: 'choices', vote: 'nominees', heroes: 'heroes' }
const isCard = (c: Record<string, unknown>): boolean =>
  typeof c.id === 'string' && typeof c.source === 'string' && [c.heroes, c.behind].every(Array.isArray) && isObject(c.body) && Array.isArray(c.body[LIST_IN[c.body.is as CardBody['is']]])

function asMade(v: unknown): MadeWrapped | null {
  if (!isObject(v) || v.version !== 1 || typeof v.id !== 'string' || typeof v.campaign !== 'string' || typeof v.madeAt !== 'string' || !isTone(v.tone)) return null
  if (!isObject(v.humour) || !isTone(v.humour.level) || ![v.humour.ideas, v.humour.words].every((l) => Array.isArray(l) && l.every((one) => typeof one === 'string'))) return null
  if (![v.sessions, v.heroes, v.never, v.out, v.cards].every(Array.isArray) || !isObject(v.show) || !isObject(v.words)) return null
  if (![v.dropped, v.refused].every((by) => by === undefined || (isObject(by) && Object.values(by).every(Array.isArray)))) return null
  const made = v as MadeWrapped
  // A newer Tomes may have saved kinds of card this one doesn't know.
  const cards = made.cards.filter((c) => !isObject(c) || CARD_KINDS.includes(c.kind as WrappedCard['kind']))
  return cards.every((c) => isObject(c) && isCard(c)) ? { ...made, cards } : null
}

const read = (id: string) => readSavedFile(madeFile(id), (text) => asMade(parseJsonObject(text)))

/** Null when there is none by that id. */
export async function readMade(id: string): Promise<MadeWrapped | null> {
  const saved = await read(id)
  if (saved.state === 'ok') return saved.value
  if (saved.state === 'missing') return null
  throw new RunRefused(409, "This Wrapped's file can't be read. Its copy in the backups folder may still be good.")
}

/** A campaign's, the newest first. */
export async function listMade(campaign: string): Promise<MadeSummary[]> {
  const names = await fs.readdir(madeDir()).catch(() => [])
  const ids = names.filter((n) => n.endsWith('.json')).map((n) => n.slice(0, -'.json'.length))
  const [files, { campaigns }] = await Promise.all([Promise.all(ids.map(read)), readCampaignList()])
  return files
    .flatMap((f, i) => (f.state === 'ok' && f.value.id === ids[i] ? [f.value] : []))
    .filter((m) => campaignKey(campaignIn(campaigns, m)?.name ?? m.campaign) === campaignKey(campaign))
    .sort((a, b) => b.madeAt.localeCompare(a.madeAt))
    .map(({ id, covers, madeAt }) => ({ id, covers, madeAt }))
}

export async function makeWrapped(campaign: string, range: TallyRange): Promise<MadeWrapped> {
  const { whole } = await tallyOf(await wholeLibrary(), campaign, range)
  if (!whole || campaignKey(whole.tally.campaign) !== campaignKey(campaign)) throw new RunRefused(404, 'That campaign has no saved sessions any more.')
  const { tally } = whole
  if (!tally.sessions.length) throw new RunRefused(400, 'There is no session in that range.')
  // The topics never to joke about are on it.
  const { state } = (await readList(campaign)).saved
  if (state === 'damaged' || state === 'unreadable') throw new RunRefused(409, "Your list for this campaign can't be read, so Tomes doesn't know what never to joke about. Its copy in the backups folder may still be good.")
  const { humour: taste } = await readSettings()
  const humour = humourOf(whole, coerceHumourTaste(taste))
  const cards = wrappedCards(whole, humour)
  // The big numbers alone are what the page has already.
  if (cards.length < 2) throw new RunRefused(400, 'There is too little in these sessions to make cards of yet: no quotes, no jokes on your list and nothing an AI found.')
  const campaignId = await campaignIdOf({ campaign })
  const made: MadeWrapped = {
    version: 1,
    id: randomUUID(),
    campaign: tally.campaign,
    ...(campaignId && { campaignId }),
    madeAt: new Date().toISOString(),
    covers: coverOf(tally.sessions),
    sessions: tally.sessions.map((s) => s.id),
    tone: humour.level,
    humour,
    heroes: heroesOn(cards, tally),
    // As a player's name would go to an AI, it is their hero's here too.
    never: (tally.list.never ?? []).map(whole.names.text),
    out: [],
    cards,
    show: {},
    words: {},
  }
  await replace(madeFile(made.id), 'missing', made)
  return made
}

function withChange(made: MadeWrapped, change: MadeChange): MadeWrapped {
  switch (change.kind) {
    case 'show':
      return { ...made, show: { ...made.show, [change.card]: change.on } }
    case 'piece': {
      const { [change.card]: before = [], ...others } = made.dropped ?? {}
      const piece = tell(made).find((t) => t.card.id === change.card)!.pieces.find((p) => p.at === change.piece)
      if (!piece) throw new RunRefused(404, 'That is not on this card.')
      if (!change.on && piece.last) throw new RunRefused(400, 'Nothing would be left on this card. Take the whole card out instead.')
      const now = [...before.filter((at) => at !== change.piece), ...(change.on ? [] : [change.piece])]
      // An AI's joke may be about the line that goes.
      const words = Object.fromEntries(Object.entries(made.words).map(([tone, cards]) => [tone, Object.fromEntries(Object.entries(cards).filter(([id, w]) => id !== change.card || w.by !== 'ai'))]))
      return { ...made, words, dropped: { ...others, ...(now.length && { [change.card]: now }) } }
    }
    case 'tone':
      return { ...made, tone: change.tone }
    case 'out':
      return { ...made, out: [...made.out.filter((h) => h !== change.hero), ...(change.out ? [change.hero] : [])] }
    case 'words': {
      const { [change.card]: _, ...others } = made.words[made.tone] ?? {}
      const told = tell(made).find((t) => t.card.id === change.card)!
      const typed = change.words && { headline: asTemplate(change.words.headline.trim(), told.filler), under: asTemplate(change.words.under.trim(), told.filler) }
      if (typed && neverOn(told.card, `${typed.headline}\n${typed.under}`)) throw new RunRefused(400, 'Tomes puts nothing sexual about a child or a teenager on a card. Choose other words.')
      const { own } = told
      const same = !typed || (typed.headline === own.headline && typed.under === own.under)
      return { ...made, words: { ...made.words, [made.tone]: same ? others : { ...others, [change.card]: { ...typed, by: 'you' as const } } } }
    }
  }
}

/** Reads it, changes it and saves it, one at a time. */
function change(id: string, to: (made: MadeWrapped) => MadeWrapped): Promise<MadeWrapped> {
  return inTurn(async () => {
    const made = await readMade(id)
    if (!made) throw new RunRefused(404, 'This Wrapped was deleted.')
    const next = to(made)
    await replace(madeFile(id), 'ok', next)
    return next
  })
}

export const changeMade = (id: string, one: MadeChange): Promise<MadeWrapped> =>
  change(id, (made) => {
    if ('card' in one && !made.cards.some((c) => c.id === one.card)) throw new RunRefused(404, 'That card is not in this Wrapped.')
    return withChange(made, one)
  })

export const deleteMade = (id: string): Promise<void> => inTurn(() => removeWithCopies(madeFile(id)))

/** The ones an AI is writing words for just now. */
const wording = new Set<string>()

/** Has the user's AI word the cards, in the tone it is set to, and saves them
 *  also when the page was closed meanwhile. `other`: another of their AIs, for
 *  the cards the last one would not word. */
export async function wordMade(id: string, runs: ServerRuns, browser: JobBrowserSettings | undefined, other?: OtherAi): Promise<Worded> {
  if (wording.has(id)) throw new RunRefused(409, 'Your AI is already writing words for this Wrapped.')
  wording.add(id)
  try {
    const settings = await readSettings()
    if (!settings.campaignWrapped) throw new RunRefused(409, 'Campaign Wrapped is switched off in Settings.')
    const made = await readMade(id)
    if (!made) throw new RunRefused(404, 'This Wrapped was deleted.')
    const { cardsToWord, lettersToWord, refusedCards, wordCards } = await import('../../../../shared/engine/pipeline/wordCards.js')
    const cards = other ? refusedCards(made) : cardsToWord(made)
    const letters = lettersToWord(made, cards)
    if (!letters) throw new RunRefused(400, 'There is no card left for your AI to word.')
    const aside = await runs.aside(browser, letters, other)
    let answer: Awaited<ReturnType<typeof wordCards>>
    try {
      answer = await aside.ask(() => wordCards({ made, cards, taste: coerceHumourTaste(settings.humour), session: aside.session, signal: new AbortController().signal }))
    } catch (err) {
      const { reason, message } = haltFor(err)
      throw new RunRefused(502, reason === 'spending-limit' ? `It reached the limit of $${aside.limitUsd?.toFixed(2)}.` : message)
    }
    const theirs = Object.entries(answer.words).map(([card, words]) => [card, { ...words, by: 'ai' as const }] as const)
    const next = await change(id, (now) => {
      const before = now.words[made.tone] ?? {}
      const typed = Object.fromEntries(Object.entries(before).filter(([, w]) => w.by === 'you'))
      return { ...now, words: { ...now.words, [made.tone]: { ...before, ...Object.fromEntries(theirs), ...typed } }, refused: { ...now.refused, [made.tone]: answer.refused } }
    })
    return { made: next, worded: theirs.length, asked: answer.cards, spentUsd: aside.spentUsd() }
  } finally {
    wording.delete(id)
  }
}
