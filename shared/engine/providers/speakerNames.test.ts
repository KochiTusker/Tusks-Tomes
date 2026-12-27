import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { Speaker } from '../../contracts/speakers.js'
import { createRunContext, setRunContextResolver } from '../platform/runContext.js'
import { extrasEarlier, extrasMargins, findReactionHints, formatReactionHints } from '../pipeline/extrasContext.js'
import { meetSpeakers, withoutPeople } from './speakerNames.js'

const SPEAKERS: Partial<Speaker>[] = [
  { discordDisplayName: 'ember_moth', characterName: 'Kacper', playerName: 'Obinna' },
  { discordDisplayName: 'quill', characterName: '', playerName: 'Gaetan' },
  { discordDisplayName: 'rafter9', characterName: 'Dungeon Master', playerName: 'Tadeo' },
]

/** A run whose app answers with these lists; null for a route that fails. */
function startRun({ speakers = SPEAKERS, voices = [], notes = {} }: { speakers?: Partial<Speaker>[] | null; voices?: string[] | null; notes?: Record<string, string> } = {}) {
  const fetch = vi.fn(async (path: string) => {
    if (path === '/api/speakers' && speakers) return Response.json({ version: 1, speakers })
    if (path === '/api/sessions' && voices) return Response.json({ sessions: [{ participants: voices.map((discordDisplayName) => ({ discordDisplayName })) }] })
    if (path.startsWith('/api/lore/index')) return Response.json({ status: 'ok', index: { aliases: notes } })
    return new Response('', { status: 500 })
  })
  const context = createRunContext({ fetch, store: { get: (_: string, none: unknown) => none, getRaw: () => null } } as never)
  setRunContextResolver(() => context)
  return fetch
}

beforeEach(() => void startRun())
afterEach(() => setRunContextResolver(null))

const send = async (userPrompt: string, cacheablePrefix?: string) => withoutPeople({ systemPrompt: '', cacheablePrefix, userPrompt })

it('sends the character and puts the player back in the tag and the speaker', async () => {
  const { req, putBack } = await send('[Kacper (Obinna)] I open the door.')
  expect(req.userPrompt).toBe('[Kacper] I open the door.')
  expect(putBack('[Kacper] I open the door.')).toBe('[Kacper (Obinna)] I open the door.')
  expect(putBack('{"quotes":[{"speaker": "Kacper", "line": "Kacper opens it."}]}')).toBe('{"quotes":[{"speaker": "Kacper (Obinna)", "line": "Kacper opens it."}]}')
  expect(putBack('Kacper opened the door.')).toBe('Kacper opened the door.')
})

it('sends the DM as the DM, whichever way round the tag has it', async () => {
  const { req, putBack } = await send('[Dungeon Master (Tadeo)] Roll.\n[Tadeo (DM)] Again.\n[Dungeon Master (DM)] Done.')
  expect(req.userPrompt).toBe('[Dungeon Master] Roll.\n[DM] Again.\n[Dungeon Master (DM)] Done.')
  expect(putBack('[DM] Again.')).toBe('[Tadeo (DM)] Again.')
})

it('numbers a voice nobody has named, the same all run, everywhere it stands', async () => {
  startRun({ voices: ['shadowfox'] })
  const first = await send('[moss_knight7] Hello.\n[shadowfox] Hi.\n[Gaetan] Evening.', 'Notes: moss_knight7 is new, ember_moth is late.')
  expect(first.req).toMatchObject({
    cacheablePrefix: expect.not.stringMatching(/moss_knight7|ember_moth/),
    userPrompt: expect.not.stringMatching(/moss_knight7|shadowfox|Gaetan/),
  })
  const as = /^\[(Speaker \d+)\] Hello/.exec(first.req.userPrompt)![1]
  expect(first.putBack(`${as} says hello. [${as}] Hello.`)).toBe('moss_knight7 says hello. [moss_knight7] Hello.')
  expect((await send('Before: moss_knight7 laughed.')).req.userPrompt).toBe(`Before: ${as} laughed.`)
})

it('never takes a number the transcript already uses', async () => {
  const { req, putBack } = await send('[Speaker 1] Hello.\n[moss_knight7] Hi.')
  expect(req.userPrompt).toBe('[Speaker 1] Hello.\n[Speaker 2] Hi.')
  expect(putBack('Speaker 1 met Speaker 2, not Speaker 21.')).toBe('Speaker 1 met moss_knight7, not Speaker 21.')
})

it("keeps a character's own name, a sound and a time", async () => {
  startRun({ notes: { zuri: 'Zuri' } })
  const text = '[Kacper] Hi.\n[zuri] Hello.\n[Zuri] Hello.\n[laughs] Ha.\n[0:12] Yes.\n[Player 2] No.\n[Old Man Reed] Who?'
  expect((await send(text)).req.userPrompt).toBe(text)
})

it('leaves an ordinary word of the notes alone, but not as a speaker', async () => {
  const { req, putBack } = await send('A secret door.\n[secret] Psst.\n{"speaker": "secret"}')
  expect(req.userPrompt).toBe('A secret door.\n[Speaker 1] Psst.\n{"speaker": "Speaker 1"}')
  expect(putBack('{"speaker": "Speaker 1"}')).toBe('{"speaker": "secret"}')
})

it('never changes a field of the JSON a prompt asks for', async () => {
  startRun({ voices: ['line'] })
  expect((await send('[line] Hi.\n{"line": "<quote>"}')).req.userPrompt).toBe('[Speaker 1] Hi.\n{"line": "<quote>"}')
})

it('leaves a character two people played as the AI wrote it', async () => {
  const { req, putBack } = await send('[Zuri (Obinna)] One.\n[Zuri (Gaetan)] Two.')
  expect(req.userPrompt).toBe('[Zuri] One.\n[Zuri] Two.')
  expect(putBack('[Zuri] One.')).toBe('[Zuri] One.')
})

it('writes a name with a quote mark in it as JSON does', async () => {
  startRun({ speakers: [{ characterName: 'Zuri', playerName: 'J "7"' }] })
  const { req, putBack } = await send('[Zuri (J "7")] Hi.')
  expect(req.userPrompt).toBe('[Zuri] Hi.')
  expect(JSON.parse(putBack('{"speaker": "Zuri"}'))).toEqual({ speaker: 'Zuri (J "7")' })
})

it('leaves out players and voices when neither list can be read', async () => {
  startRun({ speakers: null, voices: null })
  const { req } = await send('[Kacper (Obinna)] Hi.\n[Gaetan] Hi.')
  expect(req.userPrompt).toBe('[Kacper] Hi.\n[Speaker 1] Hi.')
})

it('leaves the labels a prompt explains, and a request with nobody in it', async () => {
  const text = 'Lines start with [CharacterName (PlayerName)] or [DM (Name)].'
  const { req, putBack } = await send(text)
  expect(req.userPrompt).toBe(text)
  expect(putBack('Anything.')).toBe('Anything.')
})

it.each(['D4rkKnight', 'd20dave', 'Whisperwind', 'Guest Bob', '🦊', 'Q', 'moss (2)', '[TAG] moss', 'moss [he/him]'])(
  'never sends "%s", the name of a recorded voice',
  async (voice) => {
    startRun({ voices: [voice] })
    const text = `[${voice}] Hello.`
    await meetSpeakers(text)
    const { req, putBack } = await send(text)
    expect(req.userPrompt).toBe('[Speaker 1] Hello.')
    expect(putBack('[Speaker 1] Hello.')).toBe(text)
  },
)

it('tells who the DM is and not what they are called', async () => {
  startRun({ voices: ['Steve the DM'] })
  const { req, putBack } = await send('[Steve the DM] Roll.')
  expect(req.userPrompt).toBe('[DM] Roll.')
  expect(putBack('[DM] Roll.')).toBe('[Steve the DM] Roll.')
})

it('reads a tag with more brackets in it', async () => {
  const { req, putBack } = await send('[Zuri (Jo (they))] One.\n[Reed (3) (Gaetan)] Two.')
  expect(req.userPrompt).toBe('[Zuri] One.\n[Reed (3)] Two.')
  expect(putBack('[Zuri] One.\n[Reed (3)] Two.')).toBe('[Zuri (Jo (they))] One.\n[Reed (3) (Gaetan)] Two.')
})

it.each(['[1] ', '[0:12] ', '(0:12) ', '0:13 ', '- ', '**', '3. '])('finds a label after "%s"', async (lead) => {
  const { req } = await send(`${lead}[Gaetan] Hi.\n${lead}[Zuri (Obinna)] Hi.`)
  expect(req.userPrompt).toBe(`${lead}[Speaker 1] Hi.\n${lead}[Zuri] Hi.`)
})

it("does not touch brackets in the user's notes", async () => {
  const text = '[[Greyhold (3)]] is empty. Greyhold (3) was a fort.\n[Sun Blade (cursed)](sun.md) is lost. See [Sun Blade (cursed)](sun.md).'
  expect((await send(text)).req.userPrompt).toBe(text)
})

it('changes a name that is also a word only where it is who speaks', async () => {
  startRun({ speakers: [{ characterName: '', playerName: 'Will' }], voices: ['raven', 'storm', 'character'] })
  await meetSpeakers('[Will] Hi.\n[raven] Hi.\n[storm] Hi.\n[character] Hi.')
  const words = 'The raven flew. Will you open it? The storm giant. Name each character.'
  const { req } = await send(`${words}\n[Will] Hi.\n[raven] Hi.\n[storm] Hi.\n[character] Hi.\n1. Will: Hi.\n- Fighty (played by raven)`)
  expect(req.userPrompt).toContain(words)
  expect(req.userPrompt.slice(words.length)).not.toMatch(/Will|raven|storm|character/)
})

it('leaves a name said out loud among the words', async () => {
  const text = '[Gaetan] Hi.\n[Kacper (Obinna)] Gaetan, your turn.'
  await meetSpeakers(text)
  expect((await send(text)).req.userPrompt).toBe('[Speaker 1] Hi.\n[Kacper] Gaetan, your turn.')
})

it('keeps a character without a player when no list can be read', async () => {
  startRun({ speakers: null, voices: null })
  expect((await send('[Zuri (Obinna)] One.\n[Zuri] Two.')).req.userPrompt).toBe('[Zuri] One.\n[Zuri] Two.')
})

it('asks for the recordings once a request', async () => {
  const fetch = startRun({ voices: null })
  await send(Array.from({ length: 30 }, (_, i) => `[Reed ${String.fromCharCode(65 + i)}] Hi.`).join('\n'))
  expect(fetch.mock.calls.filter(([path]) => path === '/api/sessions')).toHaveLength(1)
})

it('puts a player back in a tag and not in a link', async () => {
  const { putBack } = await send('[Kacper (Obinna)] Hi.')
  expect(putBack('[[Kacper]] and [Kacper](o.md)')).toBe('[[Kacper]] and [Kacper](o.md)')
})

it('keeps JSON whole when words stand before it', async () => {
  startRun({ speakers: [{ characterName: 'Zuri', playerName: 'J "7"' }] })
  const { putBack } = await send('[Zuri (J "7")] Hi.')
  const answer = putBack('Here is the JSON:\n```json\n{"speaker": "Zuri"}\n```')
  expect(JSON.parse(/\{.*\}/.exec(answer)![0])).toEqual({ speaker: 'Zuri (J "7")' })
})

it("sends a voice's name once it is a character's", async () => {
  startRun({ voices: ['shadowfox'] })
  expect((await send('[shadowfox] Hi.')).req.userPrompt).toBe('[Speaker 1] Hi.')
  const { req, putBack } = await send('[shadowfox (Obinna)] Hi.\nshadowfox leaps.')
  expect(req.userPrompt).toBe('[shadowfox] Hi.\nshadowfox leaps.')
  expect(putBack('[shadowfox] Hi.')).toBe('[shadowfox (Obinna)] Hi.')
})

it('names nobody in the list of who laughed', async () => {
  startRun({ speakers: [{ characterName: '', playerName: 'Will' }], voices: ['raven', 'shadowfox'] })
  const laughers = ['Will', 'raven', 'shadowfox', 'Zuri (Jo)']
  const text = laughers.map((who) => `[${who}] shadowfox, ha!`).join('\n')
  await meetSpeakers(text)
  const { req } = await send(`${formatReactionHints([{ anchor: { speaker: 'Will', text: 'Oops.' }, laughers, loud: ['raven'] }])}\n${text}`)
  expect(req.userPrompt.replaceAll('shadowfox, ha!', '')).not.toMatch(/Will|raven|shadowfox|Jo/)
})

it('reads a tag however its spaces fall', async () => {
  const text = '[Kael(Bo)] One.\n[Reed (Ty) ] Two.\n[Zuri (J [2])] Three.'
  const { req, putBack } = await send(text)
  expect(req.userPrompt).toBe('[Kael] One.\n[Reed] Two.\n[Zuri] Three.')
  expect(putBack(req.userPrompt)).toBe(text)
})

it('knows a voice as soon as the recordings can be read again', async () => {
  const fetch = startRun({ voices: null })
  await send('[moss (2)] Hi.')
  fetch.mockImplementation(async (path: string) =>
    path === '/api/sessions' ? Response.json({ sessions: [{ participants: [{ discordDisplayName: 'moss (2)' }] }] }) : new Response('', { status: 500 }))
  expect((await send('[moss (2)] Hi.')).req.userPrompt).toBe('[Speaker 1] Hi.')
})

it('keeps a surname and a direction in the story', async () => {
  const text = '[McCoy] I shoot.\n[elvish] Runes glow.\nCaptain McCoy speaks elvish.'
  await meetSpeakers(text)
  expect((await send(text)).req.userPrompt).toBe('[McCoy] I shoot.\n[Speaker 1] Runes glow.\nCaptain McCoy speaks elvish.')
})

it('finds every label of a transcript pasted as one line', async () => {
  startRun({ voices: ['shadowfox'] })
  const text = '[Kacper (Obinna)] Hi. [Kael (Tadeo)] Yes. [shadowfox] No! [Gaetan] Fine.'
  await meetSpeakers(text)
  expect((await send(text)).req.userPrompt).not.toMatch(/Obinna|Tadeo|shadowfox|Gaetan/)
})

it.each(['[quill_9 (laughing)]', '[moss_7 (muted)]', '[ember_moth (AFK)]'])("does not take %s for a character", async (label) => {
  startRun({ speakers: [...SPEAKERS, { characterName: '', playerName: 'quill_9' }], voices: ['moss_7'] })
  const text = `${label} Oh no.\n[quill_9] Hello.\n[moss_7] Hi.\n[ember_moth] Yes.`
  await meetSpeakers(text)
  const { req, putBack } = await send(text)
  expect(req.userPrompt).not.toMatch(/quill_9|moss_7|ember_moth/)
  expect(putBack(req.userPrompt)).toBe(text)
})

it('reads a line of many numbers at once', async () => {
  const text = `${Array.from({ length: 60 }, (_, i) => `${i})`).join(' ')} x`
  const began = Date.now()
  await meetSpeakers(text)
  expect((await send(text)).req.userPrompt).toBe(text)
  expect(Date.now() - began).toBeLessThan(1000)
})

it.each([
  ['[Reed (B [2])] I fell in.\n[Zuri (Y [2])] hahaha', '- after [Reed] "I fell in." — [Zuri] laughed'],
  ['[Reed (Gaetan) ] I fell in.\n[Zuri (Tadeo) ] hahaha', '- after [Reed] "I fell in." — [Zuri] laughed'],
  ['[Reed (Gaetan)] I fell in.\n[[TAG] moss] hahaha', '- after [Reed] "I fell in." — [Speaker 1] laughed'],
])('names the characters in the hints about %j', async (text, hint) => {
  startRun({ voices: ['[TAG] moss'] })
  await meetSpeakers(text)
  expect((await send(`${formatReactionHints(findReactionHints(text))}\n${text}`)).req.userPrompt.split('\n')[0]).toBe(hint)
})

it('keeps every label whole at the edges of what surrounds a part', async () => {
  const chunks = [0, 1, 2].map((n) => Array.from({ length: 60 + n }, (_, i) => `[Kacper (Obinna)] I go${'.'.repeat((i % 7) + 1)} [Kael (Y [2])] No.`).join(' '))
  const cut = [0, 1, 2].flatMap((i) => [...Object.values(extrasMargins(chunks, i)), extrasEarlier(chunks, i)])
  const hints = Array.from({ length: 60 }, (_, n) => formatReactionHints(findReactionHints(`[Reed (Obinna)] ${'x'.repeat(90 + n)}. [Kael (Y [2])] No. ${'y'.repeat(60)}\n[Zuri (Gaetan)] hahaha`)))
  await meetSpeakers(`${chunks.join('\n')}\n[Reed (Obinna)] Hi. [Zuri (Gaetan)] Hi.`)
  for (const part of [...cut, ...hints]) {
    const { req } = await send(part)
    expect(req.userPrompt.match(/.{0,40}(?:Joh|hanna|\(Y|\[2|2\]|Bapt|tiste).{0,20}/)?.[0]).toBeUndefined()
  }
})

it("leaves somebody of the notes alone who shares a player's name", async () => {
  const notes = 'Gaetan Keep is ruled by [[Gaetan]], brother of [Gaetan](b.md).'
  expect((await send(notes)).req.userPrompt).toBe(notes)
})

it('puts the player back when a label is written two ways', async () => {
  const { req, putBack } = await send('[Kacper(Obinna)] One.\n[Kacper (Obinna)] Two.\n[Kacper (Obinna) ] Three.')
  expect(req.userPrompt).toBe('[Kacper] One.\n[Kacper] Two.\n[Kacper] Three.')
  expect(putBack('[Kacper] One.')).toBe('[Kacper (Obinna)] One.')
})

it('keeps a list of sentences whole as JSON', async () => {
  startRun({ voices: ['J "7" x_1'] })
  const { putBack } = await send('[J "7" x_1] Hi.')
  expect(JSON.parse(putBack('["He said \\"hi\\".", "Speaker 1 left."]'))).toEqual(['He said "hi".', 'J "7" x_1 left.'])
})

it('finds a label after any word of a one-line transcript', async () => {
  startRun({ voices: ['shadowfox', '[TAG] moss'] })
  const text = '  [[TAG] moss] hahaha [DM (Tadeo)] I [quietly] open it [shadowfox] me too [Tadeo (DM)] no'
  await meetSpeakers(text)
  const { req, putBack } = await send(text)
  expect(req.userPrompt).toBe('  [Speaker 1] hahaha [DM] I [quietly] open it [Speaker 2] me too [DM] no')
  expect(putBack('[Speaker 2] me too')).toBe('[shadowfox] me too')
})
