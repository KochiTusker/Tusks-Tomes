import { describe, expect, it } from 'vitest'
import { readQuestionCheck, saidAbout, sceneNote, type DraftQuestion } from './questionCheck'
import { questionCheckPrompt } from './prompts'

const draft = (n: number, more: Partial<DraftQuestion> = {}): DraftQuestion => ({
  id: `q-${n}`,
  question: `Question ${n}?`,
  context: `quote ${n}`,
  part: n - 1,
  ...more,
})
const DRAFTS = [draft(1), draft(2), draft(3)]
const NOTHING = DRAFTS.map(() => [])
const AS_THEY_WERE = DRAFTS.map(({ id, question, context }) => ({ id, question, context }))
const read = (items: unknown, shown: Array<Array<{ part: number; text: string }>> = NOTHING) =>
  readQuestionCheck(typeof items === 'string' ? items : JSON.stringify(items), DRAFTS, shown)

describe('the last reader', () => {
  it('joins drafts into one question that keeps the first one’s id and quote', () => {
    const { questions, joined } = read([
      { ask: ['D1', 'D3'], moment: 'At the gate.', question: 'Who is she?', why: 'The wrong name.' },
      { ask: ['D2'], moment: 'Later.', question: 'Which bell?', why: 'The wrong end.' },
    ])
    expect(questions).toEqual([
      { id: 'q-1', context: 'quote 1', question: 'Who is she?', moment: 'At the gate.', why: 'The wrong name.' },
      { id: 'q-2', context: 'quote 2', question: 'Which bell?', moment: 'Later.', why: 'The wrong end.' },
    ])
    expect(joined).toBe(1)
  })

  it.each([
    ['nothing', ''],
    ['no JSON', 'I would ask about the bell.'],
    ['an object', '{"ask":["D1"]}'],
    ['an empty list', '[]'],
    ['items of the wrong shape', [null, 3, 'D1', { ask: 'D1', question: 'Who?' }, { ask: ['D9', 'x', null], question: 'Who?' }, { ask: ['D1'], question: 7 }]],
  ])('asks every draft as it was when the reply is %s', (_, reply) => {
    expect(read(reply).questions).toEqual(AS_THEY_WERE)
  })

  it('still asks a draft the reply says nothing about, in story order', () => {
    expect(read([{ ask: ['D3'], question: 'Which bell?' }]).questions.map((q) => q.question)).toEqual(['Question 1?', 'Question 2?', 'Which bell?'])
  })

  it('never asks one draft twice', () => {
    const { questions } = read([
      { ask: ['D1', 'D1', 'D2'], question: 'Who is she?' },
      { ask: ['D2'], question: 'Who is she again?' },
    ])
    expect(questions.map((q) => q.question)).toEqual(['Who is she?', 'Question 3?'])
  })

  it('leaves a question out only for words it was shown for that very draft', () => {
    const shown = [[{ part: 1, text: '[PC-Beta] I take the key, and nobody sees.' }], [], []]
    const settled = (ids: string[], line: unknown) => read([{ settled: ids, answer: 'PC-Beta', line }], shown).questions.filter((q) => !q.settled).map((q) => q.id)
    expect(settled(['D1'], '[PC-Beta] I take the key, and nobody sees.')).toEqual(['q-2', 'q-3'])
    expect(settled(['D1'], '(part 2) “I take the key…”')).toEqual(['q-2', 'q-3'])
    expect(settled(['D1'], 'PC-Alpha takes the key')).toHaveLength(3)
    expect(settled(['D1'], 'the key')).toHaveLength(3)
    expect(settled(['D2'], 'I take the key, and nobody sees.')).toHaveLength(3)
    expect(settled(['D1'], '[The Old Miller Gale]')).toHaveLength(3)
    expect(settled(['D1'], undefined)).toHaveLength(3)
  })

  it('tells the DM what it left out: its answer and the line as the session has it, after the questions', () => {
    const shown = [[{ part: 1, text: '[PC-Beta] I take the key, and nobody sees.' }], [], []]
    const { questions } = read([{ settled: ['D1'], answer: ' PC-Beta ', line: 'take the key' }], shown)
    expect(questions.map((q) => q.id)).toEqual(['q-2', 'q-3', 'settled-1'])
    expect(questions[2]).toEqual({
      id: 'settled-1',
      question: 'Question 1?',
      context: 'quote 1',
      settled: { answer: 'PC-Beta', line: '[PC-Beta] I take the key, and nobody sees.' },
    })
  })

  it('shows one answer to several drafts once, with every question it answers', () => {
    const key = [{ part: 1, text: '[PC-Beta] I take the key.' }]
    const { questions, settled } = read([{ settled: ['D1', 'D2', 'D3'], answer: 'PC-Beta', line: 'I take the key' }], [key, [], key])
    expect(questions.map((q) => [q.id, q.question])).toEqual([['q-2', 'Question 2?'], ['settled-1', 'Question 1? Question 3?']])
    expect(settled).toBe(2)
  })

  it('asks a question it says is settled without giving the answer', () => {
    const shown = [[{ part: 1, text: '[PC-Beta] I take the key.' }], [], []]
    expect(read([{ settled: ['D1'], line: 'I take the key' }], shown).questions).toEqual(AS_THEY_WERE)
  })
})

describe('what the session says', () => {
  const lines = Array.from({ length: 400 }, (_, i) => ({ part: Math.floor(i / 100), text: i % 20 === 0 ? `line ${i} Élan speaks` : `line ${i}` }))

  it('shows places spread over the session, with the lines after each', () => {
    const shown = saidAbout(lines, draft(2, { about: 'élan' }))
    expect(shown.filter((l) => l.text.includes('Élan')).map((l) => l.text)).toEqual([0, 80, 160, 240, 320].map((i) => `line ${i} Élan speaks`))
    expect(shown.map((l) => l.text)).toContain('line 83')
    expect(shown).toHaveLength(24)
  })

  it('keeps the subject in view when its line is very long', () => {
    const [line] = saidAbout([{ part: 0, text: `${'and on '.repeat(200)}PC-Beta takes the brass key` }], draft(1, { about: 'brass key' }))
    expect(line.text).toContain('PC-Beta takes the brass key')
    expect(line.text.length).toBeLessThan(402)
  })

  it('finds whole names only, whatever is in them, and nothing without a name', () => {
    const at = (about: string, text: string) => saidAbout([{ part: 3, text }], draft(1, { about })).length
    expect(at('Ana', 'Banana bread')).toBe(0)
    expect(at('the (old) gate', 'by the (old)  gate')).toBe(1)
    expect(at('  ', 'anything')).toBe(0)
    expect(saidAbout(lines, draft(1))).toEqual([])
  })
})

it('reads the scene note and nothing else', () => {
  expect(sceneNote([{ question: 'Who?' }, null, { scene: 4 }, { scene: ' At the gate. ' }])).toBe('At the gate.')
  expect(sceneNote([])).toBe('')
})

it('says so in the request when a part left no note and nothing names the subject', () => {
  const prompt = questionCheckPrompt({ drafts: [draft(1, { about: 'the bell' })], shown: [[]], scenes: ['', 'They left.'], kbConcat: '' })
  expect(prompt).toContain('Part 1: (no note)\nPart 2: They left.')
  expect(prompt).toContain('## D1 (part 1)\nQuestion: Question 1?\nWhat prompted it: "quote 1"\nWhat the session says about "the bell":\n(no line found)')
})
