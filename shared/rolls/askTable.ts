// What the AI is asked about one part of the transcript, and what code
// accepts back.
//
// The AI only reads: who attacked, how many times, how many hit, what damage
// was said, each with the words that prove it. It never sees the dice, so
// when its reading and the dice agree that means something, and it is never
// asked to add up. Every answer is one flat list in one strict form, the same
// for every model. Code then checks that the quoted words are on that line.

import { DM_OWNER, type TableFact, type TableTurn } from '../contracts/sessionRolls.js'
import { spokenNumbers } from './spokenNumbers.js'
import type { PartLine, TablePart } from './tableParts.js'

export const TABLE_READER_INSTRUCTIONS = `You read a transcript of a Dungeons & Dragons fight and list what was said about attacks. Copy only what was said. Do not add up, work out or guess any number.

Answer with one JSON array and nothing else. Each item is one statement:
{"turn": 1, "who": "NAME", "fact": "attacks", "number": 2, "line": 3, "said": "I attack twice"}

turn: 1 for the first go at attacking in these lines, 2 for the next, and so on. Everything about one go has the same turn number, up to its damage. The same person attacking again later is a new turn.
who: whose attack it is, spelled exactly as in the list of names.
fact: one of
  "attacks": how many attack rolls they make in this go.
  "hits": how many of all their attacks in this go hit, when it is said once for all of them. 0 when they all miss.
  "hit" or "miss": the result of one attack, when it is said attack by attack. One item for each attack. number is 1.
  "damage": an amount of damage said aloud. One item for each amount.
  "spell": a spell or effect that rolls damage without attack rolls. number is 1.
  "reaction": the one attacked uses or has something that can turn a hit into a miss or lower the damage, such as Shield, Parry, Uncanny Dodge, Evasion or a resistance. number is 1.
number: a whole number.
line: the number of the line that says it.
said: the words that say it, copied exactly from that line, 12 words at most.

Rules:
- If someone corrects a number, list both statements in the order they were said.
- To-hit rolls ("17 to hit", "does a 15 hit?") are not damage.
- Leave out anything you are not sure of, and attacks by anyone not in the list of names.
- What the one attacked answers ("that hits me", "I cast Shield") belongs to the attack, whoever says it: who is still the attacker.
- If nobody attacks, answer [].`

const nameOf = (line: PartLine, dm: string | null) =>
  line.speaker === null ? '' : line.speaker === dm ? 'DM: ' : `${line.speaker}: `

export function askAboutPart(part: TablePart, owners: ReadonlyMap<string, string>, dm: string | null): string {
  const names = part.rollers.map((who) => {
    const owner = owners.get(who)
    return owner === DM_OWNER ? `- ${who} (played by the DM)` : owner ? `- ${who} (played by ${owner})` : `- ${who}`
  })
  const before = part.before.map((l) => nameOf(l, dm) + l.text)
  return [
    'Names:',
    ...names,
    ...(before.length ? ['', 'Said just before, for sense only:', ...before] : []),
    '',
    'Lines:',
    ...part.lines.map((l, i) => `${i + 1}. ${nameOf(l, dm)}${l.text}`),
  ].join('\n')
}

/** Added when an answer could not be used, so it is a new question. */
export const ASK_AGAIN = '\n\nYour last answer was not a JSON array in the form asked for. Answer with the JSON array only.'

const plain = (s: string) => ` ${s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim()} `

const HIGHEST: Record<TableFact['fact'], number> = { attacks: 20, hits: 20, hit: 1, miss: 1, damage: 999, spell: 1, reaction: 1 }
const FACTS = Object.keys(HIGHEST) as TableFact['fact'][]

/** The claimed line if it holds the quote, else the only other line that does. */
function lineWith(lines: readonly PartLine[], line: unknown, said: string): PartLine | null {
  const quote = plain(said)
  if (quote.trim().length < 2) return null
  const claimed = typeof line === 'number' ? lines[line - 1] : undefined
  if (claimed && plain(claimed.text).includes(quote)) return claimed
  const holding = lines.filter((l) => plain(l.text).includes(quote))
  return holding.length === 1 ? holding[0] : null
}

/** Ways of saying an attack hit, and ways of saying it did not. */
const HIT = /\b(hits?|yes|yeah|yep|yup|lands?|landed|connects?|connected|gets?|got|goes|through|beats?|meets?|makes?|does|do|both|all|crit\w*|struck)\b/i
const MISS = /\b(miss\w*|no|nope|not|none|nothing|neither|nor|zero|0|whiff\w*|short|wide|fails?|cannot)\b|n['’]t\b/i
const DENIED = /\b(does|do|did|is|will|would|could|can)( not|n['’]t)( quite)?( hit| land| connect| get| make)?|\b(none|neither|nothing|no)\b[^,.;]{0,20}\bhits?\b/gi

/** A statement its own words contradict, or do not even mention, is a
 *  misreading, however sure the model is. */
function quoteAllows(fact: TableFact['fact'], number: number, said: string): boolean {
  // "2d6" is what is rolled, not what came up.
  const spoken = spokenNumbers(said.replace(/\b\d*d\d+\b/gi, ' '))
  if (fact === 'spell' || fact === 'reaction') return true
  if (fact === 'damage') return spoken.includes(number)
  if (fact === 'miss' || (fact === 'hits' && number === 0)) return MISS.test(said)
  const saysHit = HIT.test(said.replace(DENIED, ' '))
  if (fact === 'hit') return saysHit
  const counts = [...spoken.filter((n) => n <= 6), ...(/\b(twice|both)\b/i.test(said) ? [2] : [])]
  return counts.length ? counts.includes(number) : fact === 'attacks' || saysHit
}

export function readAnswer(answer: unknown, part: TablePart): { turns: TableTurn[]; rejected: number } | null {
  if (!Array.isArray(answer)) return null
  const turns = new Map<string, TableTurn>()
  let rejected = 0
  for (const item of answer) {
    const { turn, who, fact, number, line, said } = (item ?? {}) as Record<string, unknown>
    const name = part.rollers.find((r) => plain(r) === plain(String(who)))
    const kind = FACTS.find((f) => f === fact)
    const n = Number(number)
    const quote = typeof said === 'string' ? said : ''
    const at = lineWith(part.lines, line, quote)
    if (!name || !kind || !at || !Number.isInteger(n) || n < 0 || n > HIGHEST[kind] || !quoteAllows(kind, n, quote)) {
      rejected += 1
      continue
    }
    const key = `${String(turn)}|${name}`
    const heard = turns.get(key) ?? { who: name, at: at.at, facts: [] }
    heard.facts.push({ fact: kind, number: n, said: quote, by: at.speaker, at: at.at })
    heard.at = Math.min(heard.at, at.at)
    turns.set(key, heard)
  }
  for (const t of turns.values()) t.facts.sort((a, b) => a.at - b.at)
  return { turns: [...turns.values()].sort((a, b) => a.at - b.at), rejected }
}

/** The DM's last word if the DM spoke on it, else the last thing said. */
function lastWord(said: readonly TableFact[], dm: string | null): TableFact | undefined {
  return (dm === null ? undefined : said.filter((f) => f.by === dm).at(-1)) ?? said.at(-1)
}

/** What stands in the end about one go: how many attacks, and how many hit. */
export function settled(turn: TableTurn, dm: string | null): { attacks: number | null; hits: number | null } {
  const of = (...kinds: TableFact['fact'][]) => turn.facts.filter((f) => kinds.includes(f.fact))
  const attacks = lastWord(of('attacks'), dm)?.number ?? null
  const whole = lastWord(of('hits'), dm)
  const singles = of('hit', 'miss')
  // Said attack by attack, it only counts when every attack has its answer.
  const complete = singles.length > 0 && (attacks === null || singles.length === attacks)
  const oneByOne = complete ? singles.filter((f) => f.fact === 'hit').length : null
  if (!whole) return { attacks: attacks ?? (complete ? singles.length : null), hits: oneByOne }
  // The DM ruling attack by attack outranks a player's own count.
  const dmSingles = dm !== null && whole.by !== dm && singles.some((f) => f.by === dm)
  return { attacks, hits: dmSingles ? oneByOne : whole.number }
}
