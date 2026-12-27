// How a saved document comes back when this computer has one already.
//
// What nobody has touched here takes the backup's version; the rest is joined
// entry by entry. Where both computers have their own version of an entry, this
// one's stays and the answer says so (a voice, which is written by hand, is kept
// twice instead). Nothing here depends on whether the installation "looks new".

import { createHash } from 'node:crypto'
import { isDeepStrictEqual } from 'node:util'
import type { Campaign } from '../../../../shared/contracts/campaigns.js'
import { sameNotesFolder, type FolderRecord, type KeptChoices } from '../../../../shared/contracts/folderChoices.js'
import type { GlossaryDocument } from '../../../../shared/contracts/glossary.js'
import { campaignKey } from '../../../../shared/contracts/savedLedgers.js'
import type { Speaker, SpeakersDocument } from '../../../../shared/contracts/speakers.js'
import type { Persona, PersonasDocument } from '../../../../shared/personas/types.js'
import type { ParticipantEntry, SessionManifest, UtteranceEntry } from '../../transcription/index.js'
import type { MergeDocument, MergedDocument } from './sources.js'

type Fields = Record<string, unknown>

/** `ours` with the backup's additions, or "leave it" when there are none. */
const joined = (here: unknown, document: unknown, keptOurs: boolean): MergedDocument => ({ document: isDeepStrictEqual(document, here) ? null : document, keptOurs })

/** The choices in the document belong together: all the backup's while nobody
 *  has changed them here, else all this computer's. */
export const takeIfUntouched = (defaults: () => unknown): MergeDocument => (here, backup) => {
  if (here === null || isDeepStrictEqual(here, defaults())) return { document: backup, keptOurs: false }
  return { document: null, keptOurs: !isDeepStrictEqual(here, backup) }
}

/** Every setting by itself: the backup's where this computer still has the
 *  default. `never`: settings that stay behind, whatever the backup says. */
export const takeUntouchedSettings = (defaults: () => object, never: string[] = []): MergeDocument => (here, backup) => {
  const usual = defaults() as Fields
  const theirs = Object.fromEntries(Object.entries(backup as Fields).map(([key, value]) => [key, never.includes(key) ? usual[key] : value]))
  if (here === null) return { document: theirs, keptOurs: false }
  const ours = here as Fields
  const document = { ...ours }
  let keptOurs = false
  for (const [key, value] of Object.entries(theirs)) {
    if (isDeepStrictEqual(ours[key], value)) continue
    if (!(key in ours) || isDeepStrictEqual(ours[key], usual[key])) document[key] = value
    else if (!isDeepStrictEqual(value, usual[key])) keptOurs = true
  }
  return joined(here, document, keptOurs)
}

const list = <T>(raw: unknown): T[] => (Array.isArray(raw) ? (raw as T[]).filter(Boolean) : [])
const spelled = (text: unknown) => String(text ?? '').trim().toLowerCase()

/** Both lists by `key`; `ours` stays where both have an entry. */
function joinLists<T>(ours: unknown, theirs: unknown, key: (entry: T) => string): { all: T[]; clash: boolean } {
  const mine = list<T>(ours)
  const have = new Map(mine.map((entry) => [key(entry), entry]))
  const all = [...mine]
  let clash = false
  for (const entry of list<T>(theirs)) {
    const same = have.get(key(entry))
    if (!same) all.push(entry)
    else if (!isDeepStrictEqual(same, entry)) clash = true
  }
  return { all, clash }
}

/** The campaigns of both. One made under the same name on each computer is one
 *  campaign: this computer's stays, and keeps the other's id beside its own,
 *  because sessions and choices came back under that. Not when only the other
 *  has a folder of its own: with that folder it comes back as a second one. Nor when the backup has this
 *  computer's as well: they are two there, and the names tell them apart. */
export const mergeCampaigns: MergeDocument = (here, backup) => {
  if (here === null) return { document: backup, keptOurs: false }
  const ours = here as { campaigns?: unknown }
  const mine = list<Campaign>(ours.campaigns)
  const idsOf = (c: Campaign) => [c.id, ...list<string>(c.earlierIds)]
  const taken = new Set(mine.flatMap(idsOf))
  const folders = new Set(mine.map((c) => spelled(c.folder ?? c.id)))
  const earlier = new Map<Campaign, string[]>()
  const added: Campaign[] = []
  const backedUp = list<Campaign>((backup as { campaigns?: unknown }).campaigns)
  for (const theirs of backedUp) {
    const same = mine.find((c) => c.id === theirs.id) ?? mine.find((c) => campaignKey(c.name) === campaignKey(theirs.name)) ?? mine.find((c) => idsOf(c).includes(theirs.id))
    if (!same) {
      if (!folders.has(spelled(theirs.folder ?? theirs.id))) added.push(theirs)
    } else if (same.id !== theirs.id && !idsOf(same).includes(theirs.id) && backedUp.some((c) => c !== theirs && idsOf(same).includes(c.id))) {
      added.push({ ...theirs, name: `${theirs.name} (${theirs.id.slice(-4)})` })
    } else if (same.id === theirs.id || same.home !== 'shared' || theirs.home !== 'own') {
      const more = idsOf(theirs).filter((id) => !taken.has(id))
      for (const id of more) taken.add(id)
      earlier.set(same, [...(earlier.get(same) ?? []), ...more])
    }
  }
  const all = mine.map((c) => (earlier.get(c)?.length ? { ...c, earlierIds: [...list<string>(c.earlierIds), ...earlier.get(c)!] } : c))
  return joined(here, { ...ours, campaigns: [...all, ...added] }, false)
}

export const mergeGlossary: MergeDocument = (here, backup) => {
  if (here === null) return { document: backup, keptOurs: false }
  const [ours, theirs] = [here as GlossaryDocument, backup as GlossaryDocument]
  const replacements = joinLists<GlossaryDocument['safeReplacements'][number]>(ours.safeReplacements, theirs.safeReplacements, (r) => spelled(r.from))
  const hints = joinLists<GlossaryDocument['contextualHints'][number]>(ours.contextualHints, theirs.contextualHints, (h) => spelled(h.canonical))
  return joined(here, { ...ours, safeReplacements: replacements.all, contextualHints: hints.all }, replacements.clash || hints.clash)
}

/** What is left out of each notes folder. */
export const mergeFolderRecords: MergeDocument = (here, backup) => {
  if (here === null) return { document: backup, keptOurs: false }
  const [ours, theirs] = [here as FolderRecord, backup as FolderRecord]
  const { all, clash } = joinLists<KeptChoices>(ours.choices, theirs.choices, (kept) => JSON.stringify([kept.campaign, kept.path, kept.mount ?? null]))
  // Left out on either computer is left out: the card shows it, to tick again.
  const choices = all.map((kept) => {
    const backedUp = theirs.choices.find((other) => sameNotesFolder(other, kept))
    return backedUp && backedUp !== kept ? { ...kept, skip: [...new Set([...kept.skip, ...backedUp.skip])] } : kept
  })
  return joined(here, { ...ours, choices, ...(theirs.lost ? { lost: true } : {}) }, clash)
}

export const mergeSpeakers: MergeDocument = (here, backup) => {
  if (here === null) return { document: backup, keptOurs: false }
  const [ours, theirs] = [here as SpeakersDocument, backup as SpeakersDocument]
  const inBackup = new Map(list<Speaker>(theirs.speakers).map((s) => [s.discordUserId, s]))
  // A speaker seen here but not named yet takes the names from the backup.
  const named = list<Speaker>(ours.speakers).map((s) => (s.playerName || s.characterName ? s : { ...s, ...inBackup.get(s.discordUserId) }))
  const { all, clash } = joinLists<Speaker>(named, theirs.speakers, (s) => s.discordUserId)
  return joined(here, { ...ours, speakers: all }, clash)
}

/** `presets`: the voices as installed. One nobody has edited here takes the
 *  backup's; one edited on both sides is kept twice. */
export const mergePersonas = (presets: () => PersonasDocument): MergeDocument => (here, backup) => {
  if (here === null) return { document: backup, keptOurs: false }
  const written = (p: Persona | undefined) => p && [p.name, p.description, p.prompts]
  const usual = new Map(presets().personas.map((p) => [p.id, p]))
  const untouched = (p: Persona) => usual.has(p.id) && isDeepStrictEqual(written(p), written(usual.get(p.id)))
  const [ours, theirs] = [here as PersonasDocument, backup as PersonasDocument]
  const personas = [...list<Persona>(ours.personas)]
  // Nothing of the user's own yet: the backup's list, with what was removed from it.
  if (!ours.selectedId && personas.every(untouched)) return joined(here, backup, false)
  for (const persona of list<Persona>(theirs.personas)) {
    const at = personas.findIndex((p) => p.id === persona.id)
    if (at < 0) personas.push(persona)
    else if (isDeepStrictEqual(written(personas[at]), written(persona)) || untouched(persona)) continue
    else if (untouched(personas[at])) personas[at] = persona
    else {
      const id = `${persona.id}-from-backup-${createHash('sha256').update(JSON.stringify(written(persona))).digest('hex').slice(0, 8)}`
      if (!personas.some((p) => p.id === id)) personas.push({ ...persona, id, name: `${persona.name} (from backup)` })
    }
  }
  const selectedId = ours.selectedId ?? theirs.selectedId
  return joined(here, { ...ours, selectedId, personas }, false)
}

const endOf = (tracks: UtteranceEntry[]): number => Math.max(0, ...tracks.map((t) => t.endedAtMs || 0))

const timesOf = (t: UtteranceEntry | undefined) => (t ? { startedAtMs: t.startedAtMs, endedAtMs: t.endedAtMs } : {})

/** A session's list of tracks. A part added on another computer joins the ones
 *  here, after them when both computers added a part at the same place. */
export const mergeSession: MergeDocument = (here, backup) => {
  if (here === null) return { document: backup, keptOurs: false }
  const [ours, theirs] = [here as SessionManifest, backup as SessionManifest]
  const tracksOf = (s: SessionManifest) => list<ParticipantEntry>(s.participants).flatMap((p) => list<UtteranceEntry>(p.utterances))
  const [mine, others] = [tracksOf(ours), tracksOf(theirs)]
  const have = new Set(mine.map((t) => t.utteranceId))
  const inBackup = new Set(others.map((t) => t.utteranceId))
  const extra = others.filter((t) => !have.has(t.utteranceId))
  const onlyHere = mine.filter((t) => !inBackup.has(t.utteranceId))
  const from = Math.min(...extra.map((t) => t.startedAtMs || 0))
  const shift = extra.length && onlyHere.length ? Math.max(0, endOf(mine) - from) : 0

  // The other computer placed its part after the ones here already: its times are
  // the ones where none lie on top of each other.
  const placed = new Map(extra.length && !onlyHere.length ? others.map((t) => [t.utteranceId, t]) : [])
  const participants = list<ParticipantEntry>(ours.participants).map((p) => ({ ...p, utterances: list<UtteranceEntry>(p.utterances).map((t) => ({ ...t, ...timesOf(placed.get(t.utteranceId)) })) }))
  for (const speaker of list<ParticipantEntry>(theirs.participants)) {
    const added = list<UtteranceEntry>(speaker.utterances)
      .filter((t) => !have.has(t.utteranceId))
      .map((t) => (shift ? { ...t, startedAtMs: t.startedAtMs + shift, endedAtMs: t.endedAtMs + shift } : t))
    const same = participants.find((p) => p.discordUserId === speaker.discordUserId)
    if (same) same.utterances.push(...added)
    else if (added.length) participants.push({ ...speaker, utterances: added })
  }
  // Transcribed there and never begun here: its transcript comes back with it.
  // One begun here is of the tracks that were here, so with more of them the
  // session is to be transcribed again.
  const begun = Boolean(ours.processing?.transcribedAt || ours.processing?.sbvPath || ours.processing?.progress)
  const done = !begun && !onlyHere.length && theirs.processing?.transcribedAt
  const again = begun && extra.length > 0
  const [r, other] = [ours.recorded, extra.length ? theirs.recorded : undefined]
  // Both in ISO form, so the earlier one also sorts first.
  const to = [r?.to, other?.to].filter((t) => t !== undefined).sort().at(-1)
  const recorded = r && other ? { from: [r.from, other.from].sort()[0], ...(to ? { to } : {}) } : (r ?? other)
  const document = { ...ours, ...(recorded ? { recorded } : {}), participants, ...(done ? { endedAt: theirs.endedAt, processing: theirs.processing } : {}), ...(again ? { processing: { transcribedAt: null, sbvPath: null } } : {}) }
  return joined(here, document, false)
}
