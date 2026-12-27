import { beforeEach, describe, expect, it, vi } from 'vitest'
import { LEFT_OUT } from '@shared/lib/neverShown'
import { ALL_CLOUD_KEY_OPTIONS } from '@shared/engine/providers/cloudKeys'
import { buildRefusalMarker, type RefusalRecord } from '@shared/engine/pipeline/refusalDetection'
import { cutShortCall, refusedCall } from '@shared/engine/providers/providers/shared'
import {
  priorTailBeforeMarker,
  repairChoices,
  repairRefusal,
  spliceProse,
  mergeQuestions,
  mergeExtras,
} from './repair'
import { withCutMark } from '@shared/engine/pipeline/wholeAnswer'
import { removeEntry } from '@shared/engine/pipeline/removedEntries'
import type { ExtrasOutput } from '@shared/engine/pipeline/types'

const calls = vi.hoisted(() => ({ asked: [] as Array<[string, { geminiTier?: string }, string, string]>, answer: async (): Promise<string> => '', cutShort: undefined as true | undefined }))
vi.mock('@shared/engine/providers/providers/index', () => ({
  ensureProvidersInitialized: async () => {},
  getCloudProvider: (name: string, opts: object) => ({
    generate: async (req: { model: string; userPrompt: string }) => {
      calls.asked.push([name, opts, req.model, req.userPrompt])
      return { text: await calls.answer(), cutShort: calls.cutShort }
    },
  }),
}))

describe('writing a refused part again', () => {
  const rec = { id: 'r', phase: 'phase3_chronicle', chunkIndex: 0, totalChunks: 2, sourceSpan: 'The axe fell.', refusedText: '', marker: '[gap]', repaired: false, createdAt: '' } as RefusalRecord
  const ctx = { groundedTranscript: '', rawTranscript: '', chronicle: '[gap]', dmQuestions: [], dmAnswers: {}, kbConcat: '' }
  const choices = repairChoices(ALL_CLOUD_KEY_OPTIONS)
  const pick = (id: string) => choices.find((c) => c.id === id)!
  beforeEach(() => Object.assign(calls, { asked: [], cutShort: undefined }))

  it.each([
    ['gemini-free', 'gemini', 'free'],
    ['x-ai/grok-4.20', 'openrouter', 'auto'],
    ['claude-code', 'claudeCode', 'auto'],
    ['codex', 'codex', 'auto'],
  ])('goes to the AI picked: %s', async (id, provider, geminiTier) => {
    calls.answer = async () => 'The axe fell, and the hall went quiet around it for a long while.'
    const outcome = await repairRefusal(rec, ctx, { target: pick(id) })
    expect(outcome).toMatchObject({ ok: true, kind: 'prose' })
    expect(calls.asked).toMatchObject([[provider, { geminiTier }, pick(id).model ?? expect.stringContaining('gemini'), expect.stringContaining('The axe fell.')]])
  })

  it.each([
    ['in words', async () => "I can't help with that."],
    ['as an error', async () => { throw refusedCall('blocked') }],
  ])('names the AI that refused it too, %s', async (_how, answer) => {
    calls.answer = answer
    const outcome = await repairRefusal(rec, ctx, { target: pick('codex') })
    expect(outcome).toMatchObject({ ok: false, onlyThisPart: true, reason: expect.stringContaining('Codex') })
  })

  it.each(['phase2_audit', 'phase4_extras', 'phase6_condense'] as const)('says so when the AI answers %s with a refusal, not a list', async (phase) => {
    calls.answer = async () => "I can't help with that."
    expect(await repairRefusal({ ...rec, phase }, ctx, { target: pick('codex') })).toMatchObject({ ok: false, reason: expect.stringContaining('would not write') })
    calls.answer = async () => 'Here are some thoughts about the axe and the hall it fell in.'
    expect(await repairRefusal({ ...rec, phase }, ctx, { target: pick('codex') })).toMatchObject({ ok: false, reason: expect.stringContaining('did not answer with') })
  })

  const long = Array.from({ length: 40 }, (_, i) => `(PC-Alpha) Event ${i}: bell${i} rang while guard${i} counted coin${i} by door${i}.`).join('\n')
  it.each<[string, RefusalRecord['phase'], () => Promise<string>, true | undefined]>([
    ['half a transcript, as if finished', 'phase1_ground', async () => long.slice(0, long.length / 2), undefined],
    ['the provider says it stopped', 'phase3_chronicle', async () => 'The bells rang on through the night. '.repeat(9), true],
    ['a list the provider says it stopped', 'phase4_extras', async () => '{"jests":[]}', true],
    ['stopped before it wrote anything', 'phase3_chronicle', async () => { throw cutShortCall('no text') }, undefined],
  ])('never puts a part that stops part-way in place of the mark: %s', async (_how, phase, answer, cutShort) => {
    Object.assign(calls, { answer, cutShort })
    expect(await repairRefusal({ ...rec, phase, sourceSpan: long }, ctx, { target: pick('codex') })).toMatchObject({
      ok: false, onlyThisPart: true, reason: expect.stringContaining('stopped part-way'),
    })
  })

  it('takes a whole part that ends in a line of its own', async () => {
    calls.answer = async () => `${'The bells rang on through the night. '.repeat(9)}\n\nAnd so the watch went on, bell after bell and coin after coin, until the dawn`
    expect(await repairRefusal({ ...rec, sourceSpan: long }, ctx, { target: pick('codex') })).toMatchObject({ ok: true })
  })

  it('never hands another AI the sentence no AI may write, and has the rest written', async () => {
    calls.answer = async () => 'The axe fell, and the hall went quiet around it for a long while.'
    const said = 'The axe fell. Something sexual about a child. They ran.'
    expect(await repairRefusal({ ...rec, sourceSpan: said }, ctx, { target: pick('x-ai/grok-4.20') })).toMatchObject({ ok: true })
    expect(calls.asked[0][3]).toContain(`The axe fell. ${LEFT_OUT} They ran.`)
    expect(calls.asked[0][3]).not.toContain('about a child')
  })

  it('reports a call that failed instead of throwing', async () => {
    calls.answer = async () => { throw new Error('no network') }
    expect(await repairRefusal(rec, ctx, { target: pick('codex') })).toEqual({ ok: false, reason: 'no network' })
  })

  it('offers only what is connected, and the AI that refused last', () => {
    expect(repairChoices([])).toEqual([])
    const order = repairChoices(ALL_CLOUD_KEY_OPTIONS, 'gemini').map((c) => c.provider)
    expect(order[0]).toBe('openrouter')
    expect(order.slice(-2)).toEqual(['gemini', 'gemini'])
  })

  it('puts a signed-in plan, then a free key, before any key that bills, and says who charges', () => {
    const plans = ALL_CLOUD_KEY_OPTIONS.filter((o) => o.id === 'codex')
    const choices = repairChoices(ALL_CLOUD_KEY_OPTIONS, 'claudeCode', plans)
    expect(choices.slice(0, 3).map((c) => c.id)).toEqual(['codex', 'gemini-free', 'gemini-paid'])
    expect(choices.at(-1)?.id).toBe('claude-code')
    const pays = (id: string) => choices.find((c) => c.id === id)?.pays
    expect(pays('codex')).toBe('No extra bill.')
    expect(pays('gemini-free')).toBe('No extra bill.')
    expect(pays('gemini-paid')).toBe('Google charges your paid key for it.')
    expect(choices.find((c) => c.provider === 'openrouter')?.pays).toBe('OpenRouter charges your API key for it.')
    expect(pays('claude-code')).toBe('Not signed in with a plan, so this may stop, or be charged by use.')
  })
})

describe('priorTailBeforeMarker', () => {
  it('returns the last 2000 chars BEFORE the marker', () => {
    const before = 'A'.repeat(3000)
    const marker = '<<MARK>>'
    const after = 'B'.repeat(500)
    const tail = priorTailBeforeMarker(before + marker + after, marker)
    expect(tail.length).toBe(2000)
    expect(tail).toBe('A'.repeat(2000))
    expect(tail).not.toContain('B')
  })

  it('falls back to the chronicle tail when the marker is absent', () => {
    const doc = 'C'.repeat(2500)
    expect(priorTailBeforeMarker(doc, '<<missing>>')).toBe('C'.repeat(2000))
  })

  it('handles an empty marker gracefully (treats as absent)', () => {
    expect(priorTailBeforeMarker('hello world', '')).toBe('hello world')
  })
})

describe('spliceProse', () => {
  it('replaces the anchor with the replacement and reports found', () => {
    const doc = 'intro\n\n[MARKER]\n\noutro'
    const res = spliceProse(doc, '[MARKER]', 'restored passage')
    expect(res.found).toBe(true)
    expect(res.doc).toBe('intro\n\nrestored passage\n\noutro')
  })

  it('finds the mark of a first, a middle and a last part, and keeps the paragraphs apart', () => {
    const mark = buildRefusalMarker('phase3_chronicle', 0, 3, 'id-1')
    for (const [before, after] of [['', '\n\nThen dawn.'], ['Night fell.\n\n', '\n\nThen dawn.'], ['Night fell.\n\n', '']]) {
      const res = spliceProse(before + mark.trim() + after, mark, 'It cost $& and $1.')
      expect(res).toEqual({ found: true, doc: `${before}It cost $& and $1.${after}` })
    }
  })

  it('replaces a passage that was cut short, but keeps the words of one edited since', () => {
    const part = withCutMark('The gate held.\n\nThe lamp went', 1, 3, 'b-2')
    const doc = `Before.\n\n${part}\n\nAfter.`.replace('The gate held.', 'The great gate held.')
    expect(spliceProse(doc, part, 'All of it.')).toEqual({ doc: 'Before.\n\nThe great gate held.\n\nThe lamp went\n\nAll of it.\n\nAfter.', found: true, edited: true })
    expect(spliceProse(`Before.\n\n${part}\n\nAfter.`, part, 'All of it.')).toEqual({ doc: 'Before.\n\nAll of it.\n\nAfter.', found: true })
    expect(priorTailBeforeMarker(doc, part)).toBe('Before.\n\n')
    // With the opening tag gone there is no telling where it began.
    expect(spliceProse(doc.replace('<!--TUSKS-KEPT:b-2-->', ''), part, 'All of it.').found).toBe(false)
  })

  it('returns found=false and the original doc when the anchor is missing', () => {
    const res = spliceProse('no marker here', '[MARKER]', 'x')
    expect(res.found).toBe(false)
    expect(res.doc).toBe('no marker here')
  })

  it('returns found=false for an empty anchor (never splices blindly)', () => {
    const res = spliceProse('anything', '', 'x')
    expect(res.found).toBe(false)
  })
})

describe('mergeQuestions', () => {
  it('appends novel questions and dedupes by normalised text', () => {
    const existing = [{ id: 'a', question: 'Who is the BBEG?' }]
    const incoming = [
      { id: 'b', question: '  who is the bbeg?  ' }, // dup (case/space)
      { id: 'c', question: 'Where did the relic go?' }, // novel
    ]
    const merged = mergeQuestions(existing, incoming)
    expect(merged.map((q) => q.id)).toEqual(['a', 'c'])
  })
})

describe('mergeExtras', () => {
  const base: ExtrasOutput = {
    jests: ['old jest'],
    gore: ['old gore'],
    quotes: [{ speaker: 'Meera', line: 'We march.', kind: 'funny' }],
  }

  it('leaves out what the user removed before the repair', () => {
    const removed = removeEntry(removeEntry(base, 'quotes', 0, '2027-01-01'), 'jests', 0, '2027-01-01')
    const merged = mergeExtras(removed, { jests: ['old jest'], gore: [], quotes: [{ speaker: 'Meera', line: 'We march!', kind: 'funny' }, { speaker: 'Osagie', line: 'I roll to disbelieve.', kind: 'stupid' }] })
    expect(merged.quotes.map((q) => q.line)).toEqual(['I roll to disbelieve.'])
    expect(merged.jests).toEqual([])
    expect(merged.removed).toEqual(removed.removed)
  })

  it('appends novel entries and dedupes jests/gore (string) + quotes (speaker+line)', () => {
    const incoming: ExtrasOutput = {
      jests: ['old jest', 'new jest'],
      gore: ['new gore'],
      quotes: [
        { speaker: 'Meera', line: 'We march.', kind: 'funny' }, // dup
        { speaker: 'Osagie', line: 'I roll to disbelieve.', kind: 'stupid' }, // novel
      ],
    }
    const merged = mergeExtras(base, incoming)
    expect(merged.jests).toEqual(['old jest', 'new jest'])
    expect(merged.gore).toEqual(['old gore', 'new gore'])
    expect(merged.quotes).toHaveLength(2)
    expect(merged.quotes[1].speaker).toBe('Osagie')
    expect(merged).not.toHaveProperty('exchanges')
  })

  it('joins the lines kept behind the entries of both', () => {
    const lines = [{ speaker: 'A', line: 'one' }, { speaker: 'B', line: 'two' }]
    const merged = mergeExtras(
      { ...base, exchanges: { 'old jest': lines } },
      { jests: ['new jest'], gore: [], quotes: [], exchanges: { 'new jest': lines } },
    )
    expect(merged.exchanges).toEqual({ 'old jest': lines, 'new jest': lines })
  })
})
