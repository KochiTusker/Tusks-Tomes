/** @vitest-environment jsdom */
//
// The quick recap: Condense's second output, written from the finished
// chronicle alone. The answers are recorded ones, so what is checked is what
// the app asks for and what it does with a reply that names the wrong person.

import { beforeEach, describe, expect, it, vi } from 'vitest'

type Req = { userPrompt: string; cacheablePrefix?: string; model: string }
const fake = vi.hoisted(() => ({
  asked: [] as Req[],
  answers: [] as string[],
}))

vi.mock('../providers/providers/index.js', async () => {
  const actual = await vi.importActual<typeof import('../providers/providers/index.js')>('../providers/providers/index.js')
  const recorded = (name: string) => ({
    name,
    generate: async (req: Req) => {
      fake.asked.push(req)
      const text = fake.answers[Math.min(fake.asked.length, fake.answers.length) - 1]
      return { text, usage: { inputTokens: 1, cachedInputTokens: 0, outputTokens: 1 } }
    },
  })
  return {
    ...actual,
    ensureProvidersInitialized: async () => undefined,
    getCloudProvider: () => recorded('gemini'),
    localInstanceProvider: () => recorded('local'),
  }
})

import { RECAP_CHRONICLE, RECORDED_RECAP } from '../../../test/fixtures/quick-recap.js'
import { runPhase6, unknownNamesInRecap } from './pipeline.js'
import { phase6CondenseLocal, phase6CondenseParts } from './prompts.js'

const CLOUD = { model: 'gemini-2.5-pro', cloudProvider: 'gemini' as const, geminiTier: 'paid' as const }
const LOCAL = { phaseTarget: { target: 'local' as const, modelId: 'mistral:latest' }, model: 'mistral:latest' }

const recap = (over: Partial<Parameters<typeof runPhase6>[0]> = {}) =>
  runPhase6({
    chronicle: RECAP_CHRONICLE,
    format: 'quickRecap',
    kb: [],
    dmAnswers: {},
    campaign: 'Campaign-Alpha',
    sessionNumber: 4,
    callbacks: { onEvent: () => {} },
    ...CLOUD,
    ...over,
  })
const misnamed = {
  ...RECORDED_RECAP,
  bulletPoints: ['Captain Vexmoor sold PC-Alpha the boat.', ...RECORDED_RECAP.bulletPoints],
}

beforeEach(() => {
  localStorage.clear()
  fake.asked.length = 0
  fake.answers = [JSON.stringify(RECORDED_RECAP)]
})

describe('quick recap', () => {
  it('names nobody and nowhere the full chronicle does not', async () => {
    const written = await recap()
    expect(written).toEqual(RECORDED_RECAP)
    expect(unknownNamesInRecap(RECAP_CHRONICLE, written)).toEqual([])
    // The check does not pass by reading nothing: the recap does use names.
    expect(unknownNamesInRecap('A chronicle with no names in it.', written)).toEqual(
      expect.arrayContaining(['Place-Beta', 'Place-Alpha', 'Boat-Alpha']),
    )
  })

  it('is left out, not cut short, when the AI refuses it', async () => {
    fake.answers = ["I can't help with that, it violates my content policy."]
    const heard: string[] = []
    const written = await recap({ callbacks: { onEvent: (e) => heard.push(e.type) } })
    expect(written.narrative).toBe('')
    expect(heard).not.toContain('auto_fallback')
  })

  it('sends the whole chronicle once, with a length and no lore', async () => {
    await recap()
    expect(fake.asked).toHaveLength(1)
    const [{ cacheablePrefix, userPrompt }] = fake.asked
    expect(userPrompt).toContain(RECAP_CHRONICLE)
    expect(userPrompt).toContain('Paragraph: at most 90 words. Bullets: 5.')
    expect(userPrompt).not.toContain('NAMES TO CORRECT')
    expect(cacheablePrefix).not.toMatch(/KNOWLEDGE BASE|WORLD LORE/i)
  })

  it('keeps a long session in one request, where Condense would cut it', async () => {
    await recap({ chronicle: Array.from({ length: 16 }, () => RECAP_CHRONICLE).join('\n\n') })
    expect(fake.asked).toHaveLength(1)
  })

  it('shares the length out when a local model has to read it in portions', async () => {
    const written = await recap({ ...LOCAL, chronicle: Array.from({ length: 4 }, () => RECAP_CHRONICLE).join('\n\n') })
    expect(fake.asked.length).toBeGreaterThan(1)
    const words = fake.asked.map((r) => Number(/at most (\d+) words/.exec(r.userPrompt)![1]))
    expect(words.reduce((a, b) => a + b)).toBeLessThanOrEqual(15 * words.length + 90)
    expect(Math.max(...words)).toBeLessThan(90)
    expect(fake.asked[0].userPrompt).toContain('one portion of a longer chronicle')
    expect(written.narrative).not.toContain('\n')
  })

  it('asks once more when a name is wrong, and says which', async () => {
    fake.answers = [JSON.stringify(misnamed), JSON.stringify(RECORDED_RECAP)]
    expect(await recap()).toEqual(RECORDED_RECAP)
    expect(fake.asked).toHaveLength(2)
    expect(fake.asked[1].userPrompt).toContain('names that are not in the chronicle: Vexmoor.')
  })

  it('stops at two, and leaves the wrong name to be reported', async () => {
    fake.answers = [JSON.stringify(misnamed)]
    const written = await recap()
    expect(fake.asked).toHaveLength(2)
    expect(unknownNamesInRecap(RECAP_CHRONICLE, written)).toEqual(['Vexmoor'])
  })

  it.each([
    ['empty', '{"narrative":"","bulletPoints":[]}'],
    ['unreadable', 'I would rather not.'],
  ])('keeps the first answer when the second is %s', async (_, second) => {
    fake.answers = [JSON.stringify(misnamed), second]
    expect(await recap()).toEqual(misnamed)
  })

  it('leaves the condensed version as it was: lore sent, names not checked', async () => {
    fake.answers = [JSON.stringify(misnamed)]
    await recap({ format: undefined, kb: [{ id: 'k', name: 'Place-Alpha.md', text: 'A port.' }] as never })
    expect(fake.asked).toHaveLength(1)
    expect(fake.asked[0].cacheablePrefix).toContain('A port.')
  })
})

describe('the condensed version is prose, at the length on the slider', () => {
  const args = { chronicle: 'C', campaign: 'Campaign-Alpha', sessionNumber: 4, kbConcat: '', dmAnswers: {} }
  const whole = (parts: { cacheablePrefix: string; userPrompt: string }) => `${parts.cacheablePrefix}\n${parts.userPrompt}`

  it.each([
    ['cloud', whole(phase6CondenseParts({ ...args, targetWordCount: 250 }))],
    ['local', phase6CondenseLocal({ ...args, targetWordCount: 250 })],
  ])('%s: asks for no bullets', (_, prompt) => {
    expect(prompt).toContain('approximately 250 words')
    expect(prompt).not.toMatch(/bulletPoints|catch-up/)
  })

  // A persona saved before this still asks for bullets and a length of its own.
  const personaTemplate = 'Shorten to 30-50%. Return "narrative" and "bulletPoints". {chronicle}'
  it.each([
    ['cloud', (targetWordCount?: number) => phase6CondenseParts({ ...args, targetWordCount, personaTemplate }).userPrompt],
    ['local', (targetWordCount?: number) => phase6CondenseLocal({ ...args, targetWordCount, personaTemplate })],
  ])("%s: a persona's own length and bullets give way", (_, prompt) => {
    expect(prompt(250)).toMatch(/# LENGTH AND FORMAT \(replaces any given above\)[^#]*approximately 250 words[^#]*No "bulletPoints" and no lists\.$/)
    expect(prompt()).not.toContain('approximately')
  })

  it('leaves out bullets the model sent anyway', async () => {
    expect(await recap({ format: undefined })).toEqual({ narrative: RECORDED_RECAP.narrative, bulletPoints: [] })
  })

  it('asks again when the reply is bullets alone', async () => {
    fake.answers = ['{"bulletPoints":["One thing."]}', '{"narrative":"The story."}']
    expect(await recap({ format: undefined })).toEqual({ narrative: 'The story.', bulletPoints: [] })
  })
})
