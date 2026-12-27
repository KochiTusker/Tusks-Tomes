import { describe, expect, it } from 'vitest'
import { buildLoreCards } from './loreCards'
import {
  LEDGER_MAX_CHARS,
  MAX_LISTENER_PER_CHUNK,
  WHERE_WE_ARE_MARKER,
  createSessionLedger,
  mergeListenerQuestions,
  parseListenerQuestions,
  splitWhereWeAre,
} from './sessionLedger'

const CARDS = buildLoreCards({
  notes: [
    { relPath: 'NPC-Gamma.md', text: '---\ntype: npc\npronouns: they/them\n---\nGatekeeper of Place-Delta.' },
    { relPath: 'Place-Delta.md', text: '---\ntype: location\n---\nA walled hold above a drowned crypt.' },
  ],
  index: null,
  cardPerNote: true,
})

describe('listener questions from the audit', () => {
  it('keeps only listener items, trimmed, and ignores questions and fixes', () => {
    const parsed = parseListenerQuestions([
      { id: 'q-1-1', question: 'Which blade?' },
      { fix: { original: 'a', corrected: 'b' } },
      { listener: '  Who is NPC-Gamma? ', about: ' NPC-Gamma ' },
      { listener: '', about: 'x' },
      'nonsense',
    ])
    expect(parsed).toEqual([{ question: 'Who is NPC-Gamma?', about: 'NPC-Gamma' }])
    expect(parseListenerQuestions([{ listener: 'Who?', about: 'X' }], 0.5)).toEqual([{ question: 'Who?', about: 'X', at: 0.5 }])
  })

  it('merges parts without repeats', () => {
    const q = { question: 'Who is NPC-Gamma?', about: 'NPC-Gamma' }
    expect(mergeListenerQuestions([[q], [{ ...q }], [{ question: 'Where?', about: 'Place-Delta' }]])).toHaveLength(2)
  })
})

describe('the "where we are" note', () => {
  it('is split off the prose, at most two lines', () => {
    const r = splitWhereWeAre(`They went on.\n${WHERE_WE_ARE_MARKER}\nAt the gate.\nGamma waits.\nextra`)
    expect(r).toEqual({ prose: 'They went on.', note: 'At the gate. Gamma waits.' })
  })
  it('strips markup round the marker and the note, and keeps blank-separated note lines out of the prose', () => {
    expect(splitWhereWeAre(`A.\n**${WHERE_WE_ARE_MARKER}**\nAt the gate.`)).toEqual({ prose: 'A.', note: 'At the gate.' })
    expect(splitWhereWeAre(`A.\n## ${WHERE_WE_ARE_MARKER}\n- At the gate.`)).toEqual({ prose: 'A.', note: 'At the gate.' })
    expect(splitWhereWeAre(`A.\n${WHERE_WE_ARE_MARKER}: At the gate.`)).toEqual({ prose: 'A.', note: 'At the gate.' })
    expect(splitWhereWeAre(`A.\n${WHERE_WE_ARE_MARKER}\n\nOne.\n\nTwo.`)).toEqual({ prose: 'A.', note: 'One. Two.' })
  })
  it('drops an earlier marker line and keeps prose written after a long note', () => {
    const more = 'They went on into the night. '.repeat(30)
    const r = splitWhereWeAre(`A.\n${WHERE_WE_ARE_MARKER}\nB.\n${WHERE_WE_ARE_MARKER}\nAt the gate.\nWaiting.\n${more}`)
    expect(r.note).toBe('At the gate. Waiting.')
    expect(r.prose).toBe(`A.\n\nB.\n\n${more.trim()}`)
  })
  it('skips a blank line straight after the marker', () => {
    expect(splitWhereWeAre(`A.\n${WHERE_WE_ARE_MARKER}\n\nAt the gate.`)).toEqual({ prose: 'A.', note: 'At the gate.' })
  })
  it('leaves a reply without one untouched', () => {
    expect(splitWhereWeAre('They went on.')).toEqual({ prose: 'They went on.', note: '' })
  })
})

describe('the session ledger', () => {
  const chunks = [
    '[DM (DM)] NPC-Gamma, the gatekeeper, bars the way.\n[PC-Alpha (Player)] We wait.',
    '[DM (DM)] You reach Place-Delta at dusk.\n[PC-Beta (Player)] Is NPC-Gamma still here?',
    '[DM (DM)] NPC-Ferryman waves from the ferry.',
  ]

  it('answers each question from the cheapest source and never looks the same thing up twice', () => {
    const ledger = createSessionLedger({
      chunks,
      cards: CARDS,
      questions: [
        { question: 'Who is NPC-Gamma?', about: 'NPC-Gamma' }, // part 1 defines it: the chunk
        { question: 'What is Place-Delta?', about: 'Place-Delta' }, // part 2: the lore card
        { question: 'Who is NPC-Ferryman?', about: 'NPC-Ferryman' }, // part 3: nothing knows
      ],
    })
    expect(ledger.blockFor(0, '')).toContain('(nothing yet')
    ledger.recordReply(0, `NPC-Gamma barred the way.\n${WHERE_WE_ARE_MARKER}\nOutside the gate.\nThey wait.`)
    const second = ledger.blockFor(1, 'NPC-Gamma barred the way.')
    expect(second).toContain('- Part 1, where we are: Outside the gate. They wait.')
    expect(second).toContain('- Place-Delta: A walled hold above a drowned crypt.')
    const third = ledger.blockFor(2, '')
    expect(third).toContain("# LISTENER'S QUESTIONS NOBODY HAS ANSWERED\n- Who is NPC-Ferryman? Nothing earlier in the session or in the lore answers this")
    // Asking twice for one part gives the same block, and counts once.
    expect(ledger.blockFor(2, '')).toBe(third)
    expect(ledger.stats().bySource).toEqual({ ledger: 0, chunk: 1, previous: 0, session: 0, cards: 1, unanswered: 1 })
  })

  it('reads "the innkeeper, Maro Dunsk, freezes" as the part saying who he is', () => {
    const ledger = createSessionLedger({ chunks: ['(DM) The innkeeper, Maro Dunsk, freezes.'], questions: [{ question: 'Who is Maro Dunsk?', about: 'Maro Dunsk' }] })
    ledger.blockFor(0, '')
    expect(ledger.stats().bySource.chunk).toBe(1)
  })

  it('takes an answer from the ledger, then the part before, then earlier in the session', () => {
    const ledger = createSessionLedger({
      chunks: ['NPC-Gamma waits.', 'The hall is cold.', 'NPC-Gamma and Place-Delta again. And NPC-Ferryman.'],
      // Raised by the audit part that starts two thirds of the way in.
      questions: [
        { question: 'Who is NPC-Ferryman?', about: 'NPC-Ferryman', at: 0.7 },
        { question: 'Where is Place-Delta?', about: 'Place-Delta', at: 0.7 },
        { question: 'Who is NPC-Gamma?', about: 'NPC-Gamma', at: 0.7 },
      ],
    })
    ledger.blockFor(0, '')
    ledger.recordReply(0, `x\n${WHERE_WE_ARE_MARKER}\nAt Place-Delta.`)
    ledger.blockFor(1, '')
    ledger.recordReply(1, 'y')
    const block = ledger.blockFor(2, 'NPC-Ferryman rowed them over the black water.')
    expect(block).toContain('- NPC-Ferryman: NPC-Ferryman rowed them over the black water.')
    expect(block).toContain('- NPC-Gamma first came up earlier in the session: "NPC-Gamma waits."')
    expect(ledger.stats().bySource).toMatchObject({ ledger: 1, previous: 1, session: 1 })
  })

  it('drops a planted misheard name, so the error is not carried into the next part', () => {
    const isUnsafe = (line: string) => /Gama\b/.test(line)
    const ledger = createSessionLedger({ chunks: ['a', 'b'], questions: [], cards: CARDS, isUnsafe })
    ledger.blockFor(0, '')
    const prose = ledger.recordReply(0, `They argued with Gama.\n${WHERE_WE_ARE_MARKER}\nAt the gate with Gama.\nTense.`)
    expect(prose).toBe('They argued with Gama.')
    const next = ledger.blockFor(1, prose)
    expect(next).not.toContain('Gama.')
    expect(ledger.lines()).toEqual([])
    expect(ledger.stats().unsafeDropped).toBe(1)
  })

  it('caps questions per part and the ledger size, and skips parts before a resume', () => {
    const many = Array.from({ length: MAX_LISTENER_PER_CHUNK + 2 }, (_, i) => ({ question: `Who is X${i}?`, about: `X${i}` }))
    const text = many.map((q) => `${q.about} is here.`).join('\n')
    const ledger = createSessionLedger({ chunks: [text], questions: many })
    ledger.blockFor(0, '')
    expect(ledger.stats().skipped).toBe(2)

    const resumed = createSessionLedger({ chunks: ['NPC-Gamma is here.', 'b'], questions: [{ question: 'Who?', about: 'NPC-Gamma' }], startChunkIndex: 1 })
    expect(resumed.stats().skipped).toBe(1)

    // Answers stop at the cap; a dropped answer falls through to "unanswered".
    const subjects = Array.from({ length: 60 }, (_, i) => `Npc${String.fromCharCode(65 + (i % 26))}${String.fromCharCode(65 + Math.floor(i / 26))}x`)
    const chunks = subjects.map((n) => `${n} waits.`)
    const later = chunks.map((c, i) => `${c} ${'w'.repeat(200)} ${subjects[i]} again.`)
    const full = createSessionLedger({
      chunks: [...chunks, later.join(' ')],
      questions: subjects.map((n) => ({ question: `Who is ${n}?`, about: n, at: 0.99 })),
    })
    full.blockFor(chunks.length, '')
    const st = full.stats()
    expect(st.ledgerChars).toBeLessThanOrEqual(LEDGER_MAX_CHARS)
    expect(st.bySource.session + st.bySource.unanswered + st.skipped).toBe(60)
    expect(st.skipped).toBe(60 - MAX_LISTENER_PER_CHUNK)

    // Notes never freeze: only the latest two ride along.
    const notes = createSessionLedger({ chunks: Array.from({ length: 80 }, () => 'x'), questions: [] })
    for (let i = 0; i < 80; i++) notes.recordReply(i, `p\n${WHERE_WE_ARE_MARKER}\nAt stop ${i}.`)
    expect(notes.lines()).toEqual(['- Part 79, where we are: At stop 78.', '- Part 80, where we are: At stop 79.'])
  })
})

describe('a ledger carried from the session before (G7)', () => {
  const seed = [
    'Last session (Session 3): The party ended at Place-Delta.',
    'Last session (Session 3): NPC-Gamma is the gatekeeper of Place-Delta.',
    'Last session (Session 3): NPC-Gamna owes them a favour.',
  ]
  const guard = (line: string) => /NPC-Gamna/.test(line)

  it('opens the ledger, answers a question already settled, and drops a misheard name', () => {
    const ledger = createSessionLedger({
      chunks: ['NPC-Gamma opens the gate.'],
      questions: [{ question: 'Who is NPC-Gamma?', about: 'NPC-Gamma' }],
      cards: CARDS,
      isUnsafe: guard,
      seed,
    })
    const block = ledger.blockFor(0, '')
    expect(block).toContain('- Last session (Session 3): The party ended at Place-Delta.')
    expect(block).not.toContain('NPC-Gamna')
    expect(block).not.toContain('(nothing yet')
    const st = ledger.stats()
    expect(st.seeded).toBe(2)
    expect(st.seedDropped).toBe(1)
    // Answered by the carried line: no card is looked up.
    expect(st.bySource.ledger).toBe(1)
    expect(st.bySource.cards).toBe(0)
  })

  it('saves only what this run settled, never the lines it started from', () => {
    const ledger = createSessionLedger({
      chunks: ['Place-Delta lies ahead.', 'They reach the Ferry.'],
      questions: [{ question: 'Where is Place-Delta?', about: 'Place-Delta', at: 0.9 }],
      cards: CARDS,
      seed: seed.slice(0, 1),
    })
    ledger.blockFor(0, '')
    ledger.recordReply(0, `Prose.\n${WHERE_WE_ARE_MARKER}\nAt the ferry.\nNobody trusts the ferryman.`)
    expect(ledger.lines()[0]).toContain('Last session')
    expect(ledger.carryLines()).toEqual(['Part 1, where we are: At the ferry. Nobody trusts the ferryman.'])
  })

  it('keeps the carried lines within their own share', () => {
    const many = Array.from({ length: 40 }, (_, i) => `Last session (Session 3): fact ${i} ${'x'.repeat(100)}`)
    const ledger = createSessionLedger({ chunks: ['x'], questions: [], seed: many })
    const st = ledger.stats()
    expect(st.seeded).toBeGreaterThan(5)
    expect(st.seeded + st.seedDropped).toBe(40)
    expect(st.ledgerChars).toBeLessThanOrEqual(1_600)
  })
})
