// A finished session as a note for Obsidian, or any app that reads Markdown
// notes with properties at the top. Written by the server beside every saved
// session (server/features/library/services/sessionNotes.ts), and handed to the
// page to save. Tomes never writes into the user's vault.

import { readPlayed, type Played } from '../../contracts/playedSession.js'
import { buildMarkdown, type MarkdownArgs } from './chronicleMarkdown.js'
import { linkNotes, type KnownNote } from './noteLinks.js'
import { charactersAt } from './readyToShare.js'
import { withTableNames } from './tableNames.js'

export type NoteSource = MarkdownArgs & Pick<Played, 'playedOn'> & { groundedTranscript?: string }

/** Text as a property's value, whatever is in it: YAML reads JSON's strings. */
const value = (text: string): string => JSON.stringify(text.replace(/\x7f/g, ''))

const hasNumber = (n: number): boolean => Number.isInteger(n) && n > 0

/** What the note of a session is called, which is how its neighbours link to it. */
export const noteName = (sessionNumber: number): string => `Session ${sessionNumber}`

const link = (note: string): string => value(`[[${note}]]`)

/** What is known about the session. What nobody has said (a session saved
 *  without a number has 0) stays as an empty field to fill in, never a guess. */
function properties({ campaign, sessionNumber, playedOn, groundedTranscript }: NoteSource, notes: readonly KnownNote[], mentioned: readonly KnownNote[]): string {
  const field = (name: string, text: string | number = '') => `${name}: ${text}`.trimEnd()
  const list = (name: string, items: string[]) => `${name}:${items.map((item) => `\n  - ${item}`).join('')}`
  const noteOf = (name: string) => {
    const named = notes.filter((n) => n.type === 'character' && n.forms.includes(name))
    return named.length === 1 ? named[0].note : null
  }
  const characters = charactersAt(groundedTranscript).map((name) => ({ name, note: noteOf(name) }))
  const others = (type: KnownNote['type']) =>
    mentioned.filter((n) => n.type === type && !characters.some((c) => c.note === n.note)).map((n) => link(n.note))
  const lists = ([['npcs', 'character'], ['locations', 'location'], ['factions', 'faction']] as const)
    .map(([name, type]) => [name, others(type)] as const)
    .filter(([, items]) => items.length)
  const numbered = hasNumber(sessionNumber)
  return [
    '---',
    'type: session',
    field('campaign', campaign && value(campaign)),
    field('session', numbered ? sessionNumber : ''),
    field('played', readPlayed({ playedOn }).playedOn),
    list('characters', characters.map(({ name, note }) => (note ? link(note) : value(name)))),
    ...lists.map(([name, items]) => list(name, items)),
    field('previous', numbered && sessionNumber > 1 ? link(noteName(sessionNumber - 1)) : ''),
    // Obsidian joins this up by itself once the next session's note is there.
    field('next', numbered ? link(noteName(sessionNumber + 1)) : ''),
    '---',
  ].join('\n')
}

/** `short` leaves the full chronicle out. `notes` are the ones the user has. */
export function sessionNote(source: NoteSource, length: 'full' | 'short', notes: readonly KnownNote[] = []): string {
  const { condensed } = source
  const story = length === 'full' ? source.chronicle : ''
  const { texts, mentioned } = linkNotes([story, condensed?.narrative ?? '', ...(condensed?.bulletPoints ?? [])], notes)
  const [chronicle, narrative, ...bulletPoints] = texts
  const extras = source.extras && withTableNames(source.extras, source.groundedTranscript, notes)
  const linked = { ...source, extras, chronicle, condensed: condensed && { ...condensed, narrative, bulletPoints } }
  return `${properties(source, notes, mentioned)}\n\n${buildMarkdown(linked, { note: length }).trim()}\n`
}
