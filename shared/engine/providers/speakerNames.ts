// Who is speaking, as an AI is told it.
//
// A transcript tags each line "[Character (Player)]", or with the voice's
// Discord name where nobody has said who it is. An AI needs to know which
// character spoke, never which person, so every request leaves with
// "[Character]" or "[Speaker 2]" and the answer comes back with the names as
// the transcript has them. Everything after the answer (the checks against the
// transcript, the saved session, the "Keep players' real names" choice) works
// on the same labels as before.
//
// What people say is not changed: a name said out loud is part of the words.

import type { Speaker } from '../../contracts/speakers.js'
import { ALSO_WORDS, isDm, seatOf } from '../../speakers/label.js'
import { getSpeakers } from '../corrections/speakers.js'
import { getAliasIndex } from '../lore/aliasIndexClient.js'
import { appFetch, perRun } from '../platform/runContext.js'
import type { GenerateRequest } from './providers/llm.js'

type Told = Pick<GenerateRequest, 'systemPrompt' | 'cacheablePrefix' | 'userPrompt'>

/** Where a line's label stands: first, or after a number, a time or a list mark. */
const LEAD = String.raw`^[ \t]*(?:(?:[-*>•]|\d+(?:[:.]\d+)*[.)]?|[[(]\d+(?:[:.]\d+)*[\])]|«\d+»)[ \t]+|\*\*)*`
/** A transcript pasted as one line has its labels after a sentence's end too. */
const ANYONE_NEXT = String.raw`(?:${LEAD}|(?<=[.!?…]["”’']?[ \t]))`
/** "Character (Player)" as a line's label, or as a speaker in JSON. Brackets
 *  anywhere else are the user's notes: "Greyhold (ruined)". */
const pairAt = (start: string) =>
  new RegExp(String.raw`${start}\[(([^\][\n]{1,80}?)[ \t]*\(((?:[^()\][\n]|\([^()\][\n]{0,40}\)|\[[^()\][\n]{0,40}\]){1,80})\)[ \t]*)\](?!\()`, 'gmu')
const PAIR_IN_JSON_RE = /"speaker"\s*:\s*"(([^"\\\n]{1,80}?)[ \t]*\(([^()"\\\n]{1,80})\))"/g
/** A label with one name in it. */
const aloneAt = (start: string) => new RegExp(String.raw`${start}\[([^\][()\n]{1,80})\](?=[:*]*[ \t]+\S)`, 'gmu')
const LABELS = { line: { pair: pairAt(LEAD), alone: aloneAt(LEAD) }, transcript: { pair: pairAt(String.raw`(?:${LEAD}|(?<=[ \t]))`), alone: aloneAt(ANYONE_NEXT) } }
/** A label with a bracket in its name, which only a known name can explain. */
const NESTED_RE = /\[[^\]\n]*\[/
/** One name in brackets, anywhere: a label, a direction or a link. */
const ANYWHERE_RE = /(?<!\[)\[([^\][()\n]{1,80})\](?![\](])/g
const LABEL_AT_START_RE = new RegExp(String.raw`${LEAD}\[[^\]\n]*\]+[:*]*`, 'gmu')
/** The labels the prompts themselves explain: "[CharacterName (PlayerName)]". */
const EXPLAINED_RE = /^(?:Name|PlayerName)$/
const DM_RE = /\b(?:dm|gm|dungeon master|game master)\b/i
/** A label that names nobody: a number, a time, a dice roll or a sound. */
const NOBODY_RE =
  /^(?:(?:speaker|player|voice|track|guest|unknown|narrator)[\s\d]*|[\d\W_]+|\d*d\d+\b.*|.|(?:loud|quiet|silence|pause|music|applause|inaudible|unclear|unintelligible|crosstalk|noise|table laughed|(?:laugh|chuckl|giggl|cackl|sigh|gasp|cough|sing|whisper|shout)(?:e?s|ed?|ing|ter)?))$/iu
/** Written as an account name is, and not as a character's: "moss_knight7". */
const ACCOUNT_RE = /^\S*(?:[\d_.]|\p{Ll}\p{Lu})\S*$/u
/** "McCoy" and "DeVille" are names in any story. */
const SURNAME_RE = /^(?:Mc|Mac|De|Di|Du|La|Le|Van|Von|Fitz)\p{Lu}\p{Ll}+$/u
const PLAIN_WORD_RE = /^\p{Ll}+$/u
/** "Name (Jo)", and not "Name (laughing)", "Name (AFK)" or "Name (Laughs)". */
const isSomebody = (inBrackets: string) => /^\p{Lu}.*\p{Ll}/u.test(inBrackets) && !NOBODY_RE.test(inBrackets)
/** Fewer lines than this under a plain word may be directions: "[softly]". */
const A_VOICE_SPEAKS = 3

const literal = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
const fold = (s: string) => s.trim().toLowerCase()
/** `name` as a label, and not as a link in the user's notes. */
const asLabel = (name: string) => new RegExp(String.raw`(?<!\[)\[${literal(name)}\](?![\](])`, 'u')
/** One label, however its spaces fall. */
const tight = (label: string) => label.replace(/\s*([()])\s*/g, '$1')
const asWord = (s: string) => `(?<![\\p{L}\\p{N}_])${s}(?![\\p{L}\\p{N}_])`
const inJson = (s: string) => JSON.stringify(s).slice(1, -1)
const longestFirst = (names: Iterable<string>) => [...new Set(names)].sort((a, b) => b.length - a.length)

/** How sure we are that a name is a person's own: `person` is swapped wherever
 *  it stands, `label` only where it stands as a speaker, because it may be an
 *  ordinary word of the notes. */
type Kind = 'person' | 'label'

const run = perRun(() => ({
  /** Every "Character (Player)" met so far, and what is sent for it. */
  pairs: new Map<string, string>(),
  people: new Map<string, Kind>(),
  numbers: new Map<string, number>(),
  /** Whether a name is a recording's own name for a voice. */
  recorded: new Map<string, boolean>(),
  /** Names somebody also says out loud, so they are among the words sent. */
  said: new Set<string>(),
}))

/** The voices of the saved recordings, as Discord names them; null when they
 *  can't be read. */
async function recordedVoices(): Promise<Set<string> | null> {
  try {
    const res = await appFetch('/api/sessions')
    if (!res.ok) return null
    const { sessions } = (await res.json()) as { sessions?: { participants?: { discordDisplayName?: string }[] }[] }
    return new Set((sessions ?? []).flatMap((s) => s.participants ?? []).flatMap((p) => (p.discordDisplayName ? [fold(p.discordDisplayName)] : [])))
  } catch {
    return null
  }
}

async function speakersList(): Promise<Speaker[]> {
  try {
    return (await getSpeakers()).speakers
  } catch {
    // Without the list every label is judged by how it is written.
    return []
  }
}

async function meet(text: string, ofTranscript = false): Promise<void> {
  const { pairs, people, recorded, said } = run.get()
  const speakers = await speakersList()
  let reading: Promise<Set<string> | null> | undefined
  const voices = () => (reading ??= recordedVoices())
  /** Whether a recording calls a voice this; null when nobody can tell. */
  const isRecorded = async (name: string) => {
    if (!recorded.has(name)) {
      const all = await voices()
      if (!all) return null
      recorded.set(name, all.has(fold(name)))
    }
    return recorded.get(name)!
  }

  const saved = new Set<string>()
  const pair = (character: string, player: string, label = `${character} (${player})`) => {
    if (!EXPLAINED_RE.test(player) && !(isDm(character) && isDm(player))) pairs.set(label, seatOf(character, player).shown)
  }
  const labels = ofTranscript ? LABELS.transcript : LABELS.line
  for (const s of speakers) {
    const [character, player, account] = [s.characterName, s.playerName, s.discordDisplayName ?? ''].map((n) => n.trim())
    if (character && player) {
      pair(character, player)
      saved.add(`${character} (${player})`)
    }
    if (account.length > 2 && ACCOUNT_RE.test(account) && fold(account) !== fold(character)) people.set(account, 'person')
    // Only a name we know can say where a label with brackets in it ends.
    // And one we know is found wherever a line has it.
    for (const name of [player, account]) if (name && !isDm(name) && asLabel(name).test(text)) people.set(name, 'person')
  }
  if (ofTranscript && NESTED_RE.test(text)) {
    for (const name of (await voices()) ?? []) {
      const at = name.includes('[') ? text.toLowerCase().indexOf(`[${name}]`) : -1
      if (at >= 0) people.set(text.slice(at + 1, at + 1 + name.length), 'person')
    }
  }
  const isHeld = (name: string) => speakers.some((s) => [s.playerName, s.discordDisplayName ?? ''].some((n) => n && fold(n) === fold(name)))
  const isCharacter = (name: string) => speakers.some((s) => fold(s.characterName) === fold(name))
  for (const [, label, character, player] of [...text.matchAll(labels.pair), ...text.matchAll(PAIR_IN_JSON_RE)]) {
    if (saved.has(label) || people.has(label)) continue
    // "moss (away)" is one voice, and so is a person's name with what they did
    // in brackets: neither is a character called by the first part.
    const isPerson = !isDm(player) && !isSomebody(player.trim()) && !isCharacter(character) && (isHeld(character) || (await isRecorded(character)))
    if (isPerson || (await isRecorded(label))) {
      people.set(label, 'person')
      pairs.delete(label)
    } else for (const written of [label, label.trim()]) pair(character, player, written)
  }

  const characters = new Set([...speakers.map((s) => fold(s.characterName)), ...[...pairs.values()].map(fold)])
  // Whoever gives a voice's name to its character, it is the character's now.
  for (const name of people.keys()) if (characters.has(fold(name))) people.delete(name)
  // On a line of many voices nothing else says that this one is a label.
  if (ofTranscript) for (const [, name] of text.matchAll(ANYWHERE_RE)) if (!isDm(name) && !characters.has(fold(name)) && (await isRecorded(name))) people.set(name, 'person')
  /** Whether a label's one name is a person's own. Null when it is a
   *  character's, or nobody's. */
  const kindOf = async (name: string, lines: number): Promise<Kind | null> => {
    if (isDm(name) || characters.has(fold(name))) return null
    if (isHeld(name)) return 'person'
    const isVoice = await isRecorded(name)
    if (isVoice) return 'person'
    if (NOBODY_RE.test(name)) return null
    // Not known to be anybody's, so not sent.
    if (isVoice === null) return 'label'
    if ((await getAliasIndex())?.aliases[fold(name)]) return null
    // Its recording may be gone, or it came from another computer.
    if (ACCOUNT_RE.test(name)) return SURNAME_RE.test(name) ? null : 'person'
    return !PLAIN_WORD_RE.test(name) ? null : ofTranscript && lines >= A_VOICE_SPEAKS ? 'person' : 'label'
  }
  const alone = new Map<string, number>()
  for (const [, label] of text.matchAll(labels.alone)) if (label.trim()) alone.set(label.trim(), (alone.get(label.trim()) ?? 0) + 1)
  for (const [name, lines] of alone) {
    const kind = await kindOf(name, lines)
    if (kind && DM_RE.test(name)) pairs.set(name, 'DM')
    else if (kind) people.set(name, people.get(name) === 'person' ? 'person' : kind)
    // Named since, on the page, which is one run for as long as it is open.
    else people.delete(name)
  }
  if (ofTranscript && people.size) {
    const words = text.replace(LABEL_AT_START_RE, '')
    for (const name of people.keys()) if (new RegExp(asWord(literal(name)), 'u').test(words)) said.add(name)
  }
}

/** Whether a name may be an ordinary word in this text: "the raven", "Will you". */
const mayBeAWord = (name: string, text: string) =>
  !ACCOUNT_RE.test(name) &&
  (ALSO_WORDS.has(fold(name)) || run.get().said.has(name) || new RegExp(`\\b(?:an?|the|each|every|this|that|no|any) ${literal(name)}(?![\\p{L}\\p{N}_])`, 'iu').test(text))

/** Learn who speaks in a session before any of it is sent, from its transcript
 *  as it was and as it was corrected. A later step may send only the story,
 *  which has the names and not the labels they came from. */
export async function meetSpeakers(...transcripts: (string | null | undefined)[]): Promise<void> {
  for (const transcript of transcripts) if (transcript) await meet(transcript, true)
}

/** "Speaker 2", the same one for as long as the run lasts, and never one the
 *  text already uses for somebody else. */
function standIn(name: string, text: string): string {
  const { numbers } = run.get()
  const free = (n: number) => !new RegExp(`\\bSpeaker ${n}\\b`).test(text)
  const had = numbers.get(name)
  if (had && free(had)) return `Speaker ${had}`
  const taken = new Set(numbers.values())
  let n = 1
  while (taken.has(n) || !free(n)) n++
  numbers.set(name, n)
  return `Speaker ${n}`
}

/** `req` with characters for people, and how to put the people back. */
export async function withoutPeople<T extends Told>(req: T): Promise<{ req: T; putBack: (answer: string) => string }> {
  const told = [req.systemPrompt, req.cacheablePrefix ?? '', req.userPrompt].join('\n')
  await meet(told)
  const { pairs, people } = run.get()

  const here = longestFirst([...pairs.keys()].flatMap((label) => [label, inJson(label)])).filter((label) => told.includes(label))
  const sent = new Map([...pairs].flatMap(([label, as]) => [[label, as], [inJson(label), inJson(as)]] as const))
  const hidden = longestFirst(people.keys()).filter((name) => told.includes(name))
  const numbered = new Map(hidden.map((name) => [name, standIn(name, told)]))
  if (!here.length && !hidden.length) return { req, putBack: (answer) => answer }

  const labels = here.length ? new RegExp(here.map((label) => (label.includes('(') ? literal(label) : asWord(literal(label)))).join('|'), 'gu') : null
  const names = hidden.length
    ? new RegExp(
        hidden
          .map((name) =>
            people.get(name) === 'person' && !mayBeAWord(name, told)
              ? // Never a field of the JSON a prompt asks for.
                `${asWord(literal(name))}(?!"\\s*:)`
              : `(?<=\\[|"speaker"\\s*:\\s*")${literal(name)}(?=[\\]"])|(?<=^(?:\\d+\\. )?)${literal(name)}(?=: )|(?<=\\(played by )${literal(name)}(?=\\))`,
          )
          .join('|'),
        'gmu',
      )
    : null
  const clean = (text: string) => {
    const characters = labels ? text.replace(labels, (label) => sent.get(label) ?? label) : text
    return names ? characters.replace(names, (name) => numbered.get(name) ?? name) : characters
  }

  return {
    req: {
      ...req,
      systemPrompt: clean(req.systemPrompt),
      ...(req.cacheablePrefix === undefined ? {} : { cacheablePrefix: clean(req.cacheablePrefix) }),
      userPrompt: clean(req.userPrompt),
    },
    putBack: backInto(told, pairs, numbered),
  }
}

function backInto(told: string, pairs: ReadonlyMap<string, string>, numbered: ReadonlyMap<string, string>): (answer: string) => string {
  // A character two people played, or who is also tagged without a player,
  // stays as the AI wrote it: nobody knows which was meant.
  const tagged = new Map<string, Set<string>>()
  const add = (as: string, label: string) => tagged.set(as, (tagged.get(as) ?? new Set()).add(label))
  for (const [label, as] of pairs) if (told.includes(`[${label}]`)) add(as, label)
  for (const [, name] of told.matchAll(LABELS.line.alone)) if (tagged.has(name) && !pairs.has(name)) add(name, name)
  const whole = new Map([...tagged].flatMap(([as, labels]) => {
    const [first, ...others] = labels
    if (others.some((label) => tight(label) !== tight(first))) return []
    return [[as, [...labels].find((label) => / \([^ ].*\)$/.test(label)) ?? first] as const]
  }))
  const named = new Map([...numbered].map(([name, as]) => [as, name]))

  const oneOf = (names: Iterable<string>) => longestFirst(names).map(literal).join('|')
  const inTag = whole.size ? new RegExp(`((?<!\\[)\\[|"speaker"\\s*:\\s*")(${oneOf(whole.keys())})(?=\\](?![\\](])|")`, 'g') : null
  const standIns = named.size ? new RegExp(`\\b(?:${oneOf(named.keys())})\\b`, 'g') : null
  return (answer) => {
    // In a JSON answer a name with a quote mark in it has to be written as JSON writes it.
    const write = /^\s*(?:```\w*\s*)?\[\s*(?:\{|"(?:[^"\\\n]|\\.)*"\s*[,\]])|"\w+"\s*:\s*["[{\d]/.test(answer) ? inJson : (name: string) => name
    const tags = inTag ? answer.replace(inTag, (all, before: string, as: string) => (whole.has(as) ? before + write(whole.get(as)!) : all)) : answer
    return standIns ? tags.replace(standIns, (as) => write(named.get(as) ?? as)) : tags
  }
}
