// Who is speaking, as a tally may name them: heroes by their character's name,
// never by their player's.

import type { Voice } from '../contracts/campaignTally.js'
import { withoutCueTimes } from '../contracts/captions.js'
import type { Speaker } from '../contracts/speakers.js'
import { dmLabel, plainName, speakersAtTable } from '../rolls/names.js'
import { removedTurns } from '../engine/pipeline/removedEntries.js'
import { transcriptLines } from '../rolls/transcriptLines.js'
import type { PlayedSession } from './sessions.js'

/** What one voice said before another spoke. `laughs`: how far into it the
 *  table laughed together, each time it did. */
export type Turn = { speaker: string | null; text: string; laughs?: number[] }

/** Stands for the mark while a transcript is taken apart, which strips marks:
 *  from Unicode's private use area, so no text has it. */
const LAUGH = '\uE000'

export function turnsIn(transcript: string): Turn[] {
  const turns: Turn[] = []
  for (const { speaker, text } of transcriptLines(withoutCueTimes(transcript.replace(/\[table laughed\]/gi, LAUGH)))) {
    text.split(LAUGH).forEach((piece, i) => {
      const last = turns.at(-1)
      // The mark comes after what was laughed at.
      if (i > 0 && last) (last.laughs ??= []).push(last.text.length)
      const words = i > 0 || text.includes(LAUGH) ? piece.trim() : piece
      if (!words) return
      if (last && last.speaker === speaker && (speaker !== null || i > 0)) last.text += ` ${words}`
      else turns.push({ speaker, text: words })
    })
  }
  return turns
}

const read = new WeakMap<PlayedSession, Turn[]>()
/** A session's turns, read once however often it is asked for. */
export function turnsOf(session: PlayedSession): Turn[] {
  const turns = read.get(session) ?? turnsIn(session.transcript)
  read.set(session, turns)
  return turns
}

const left = new WeakMap<PlayedSession, Turn[]>()
/** The same turns, with nothing said in those the user removed as a quote, jest
 *  or gore entry: what is told of a session goes by these. Each keeps its place,
 *  as what an AI found points at it. */
export function turnsLeft(session: PlayedSession): Turn[] {
  const known = left.get(session)
  if (known) return known
  const turns = turnsOf(session)
  const gone = removedTurns(turns, session.decided)
  const rest = gone.size ? turns.map((t, i) => (gone.has(i) ? { speaker: t.speaker, text: '' } : t)) : turns
  left.set(session, rest)
  return rest
}

export type Table = {
  voiceOf: (speaker: string | null) => Voice
  /** Real and Discord names of the people at the table, with their hero.
   *  `real`: a player's own, whose parts are said alone too. */
  people: { name: string; hero: string; real?: boolean }[]
}

/** Everyone in a campaign: `labels` from all its transcripts, the Speakers
 *  list, the GM's label if the user chose one, and the voices the user said
 *  belong to a hero. One hero has one name, however each session spelt it. */
export function tableOf(labels: readonly string[], listed: readonly Speaker[], gm: string | undefined, called: Readonly<Record<string, string>>): Table {
  const speakers = speakersAtTable(labels.map((speaker) => ({ speaker })), listed)
  const gmLabel = dmLabel(speakers, gm)
  const names = new Map<string, string>()
  // The Speakers list's own spelling comes first.
  for (const s of listed) if (s.characterName.trim()) names.set(plainName(s.characterName), s.characterName.trim())
  // A label with both names came from the Speakers list, unless it only looks
  // like one: a Discord name can have brackets in it too.
  const listedPeople = new Set(listed.flatMap((s) => [s.playerName, s.discordDisplayName ?? '']).filter(Boolean).map(plainName))
  for (const s of speakers) if (s.player && listedPeople.has(plainName(s.player)) && !names.has(plainName(s.character))) names.set(plainName(s.character), s.character)
  for (const hero of Object.values(called)) if (!names.has(plainName(hero))) names.set(plainName(hero), hero)
  // A track recorded before the list knew its player carries their own name.
  const heroOfPerson = (name: string) => {
    const theirs = new Set(listed.flatMap((s) => ([s.playerName, s.discordDisplayName ?? ''].some((n) => n && plainName(n) === plainName(name)) ? [s.characterName.trim()] : [])))
    return theirs.size === 1 ? [...theirs][0] : ''
  }

  const byLabel = new Map(speakers.map((s) => [s.label, s]))
  const known = new Map<string, Voice>()
  const voiceOf = (speaker: string | null): Voice => {
    const voice = known.get(speaker ?? '') ?? findVoice(speaker)
    known.set(speaker ?? '', voice)
    return voice
  }
  const findVoice = (speaker: string | null): Voice => {
    if (speaker === null) return { kind: 'unknown', name: '' }
    const at = byLabel.get(speaker) ?? { label: speaker, character: speaker, player: '' }
    const character = (Object.hasOwn(called, speaker) && called[speaker]) || (names.has(plainName(at.character)) ? at.character : heroOfPerson(at.character)) || at.character
    if (speaker === gmLabel || dmLabel([{ ...at, character }], undefined)) return { kind: 'gm', name: 'GM' }
    const hero = names.get(plainName(character))
    return hero ? { kind: 'hero', name: hero } : { kind: 'unlisted', name: speaker }
  }
  const people = [
    ...listed.flatMap((s) => [s.playerName, s.discordDisplayName ?? ''].map((name, i) => ({ name: name.trim(), hero: s.characterName.trim(), real: i === 0 }))),
    ...speakers.flatMap((s) => (voiceOf(s.label).kind === 'unlisted' ? [] : [{ name: s.player, hero: voiceOf(s.label).name, real: false }])),
  ].filter((p) => p.name && plainName(p.name) !== plainName(p.hero))
  return { voiceOf, people }
}
