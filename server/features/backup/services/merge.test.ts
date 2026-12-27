import { describe, expect, it } from 'vitest'
import { mergeCampaigns, mergeFolderRecords, mergeGlossary, mergePersonas, mergeSession, mergeSpeakers, takeIfUntouched, takeUntouchedSettings } from './merge.js'

const untouched = { document: null, keptOurs: false }

describe('documents that belong together', () => {
  const merge = takeIfUntouched(() => ({ a: 1 }))
  it("come back whole while nobody changed them here, else this computer's stay", () => {
    expect(merge(null, { a: 2 })).toEqual({ document: { a: 2 }, keptOurs: false })
    expect(merge({ a: 1 }, { a: 2 })).toEqual({ document: { a: 2 }, keptOurs: false })
    expect(merge({ a: 3 }, { a: 2 })).toEqual({ document: null, keptOurs: true })
    expect(merge({ a: 3 }, { a: 3 })).toEqual(untouched)
  })
})

describe('settings', () => {
  const merge = takeUntouchedSettings(() => ({ cap: 0, tidy: false, updates: 'usual' }), ['updates'])
  it('each come back where this computer still has the default', () => {
    expect(merge({ cap: 0, tidy: true }, { cap: 5, tidy: true })).toEqual({ document: { cap: 5, tidy: true }, keptOurs: false })
    expect(merge({ cap: 9, tidy: false }, { cap: 5, tidy: true })).toEqual({ document: { cap: 9, tidy: true }, keptOurs: true })
    expect(merge({ cap: 9 }, { cap: 0 })).toEqual(untouched)
  })
  it('leaves some behind, on an empty computer too', () => {
    expect(merge(null, { cap: 5, updates: 'elsewhere' }).document).toEqual({ cap: 5, updates: 'usual' })
    expect(merge({ updates: 'usual' }, { updates: 'elsewhere' })).toEqual(untouched)
  })
})

describe('the list of campaigns', () => {
  const made = (id: string, name: string, folder?: string) => ({ id, name, home: folder ? 'own' : 'shared', ...(folder ? { folder } : {}) })
  const doc = (...campaigns: object[]) => ({ version: 1, campaigns })
  it('takes in those made on another computer, and one made on both only once', () => {
    const [a, b] = [made('a', 'Campaign-Alpha', 'Campaign-Alpha'), made('b', 'Campaign-Beta')]
    expect(mergeCampaigns(doc(a), doc(a, b)).document).toEqual(doc(a, b))
    expect(mergeCampaigns(doc(a), doc(made('x', 'campaign-alpha '), made('y', 'Other', 'campaign-ALPHA'))).document).toEqual(doc({ ...a, earlierIds: ['x'] }))
    const shared = made('s', 'Campaign-Alpha')
    expect(mergeCampaigns(doc(shared), doc(made('x', 'Campaign-Alpha'))).document).toEqual(doc({ ...shared, earlierIds: ['x'] }))
    expect(mergeCampaigns(doc(made('s', 'Salt Crown')), doc(made('x', 'salt  Crown'))).document).toEqual(doc({ ...made('s', 'Salt Crown'), earlierIds: ['x'] }))
    expect(mergeCampaigns(doc(shared), doc(a))).toEqual(untouched)
    expect(mergeCampaigns(doc({ ...a, earlierIds: ['x'] }), doc(made('x', 'campaign-alpha')))).toEqual(untouched)
    expect(mergeCampaigns(doc(a), doc({ ...made('x', 'campaign-alpha'), earlierIds: ['w', (a as { id: string }).id] })).document).toEqual(doc({ ...a, earlierIds: ['x', 'w'] }))
    expect(mergeCampaigns(null, doc(a)).document).toEqual(doc(a))
  })
  it('keeps two apart that are two in the backup, whatever they are called here', () => {
    const [here, renamed, other] = [made('a', 'Campaign-Alpha'), made('a', 'Campaign-Old'), made('b-9876', 'Campaign-Alpha')]
    const both = doc(here, { ...other, name: 'Campaign-Alpha (9876)' })
    expect(mergeCampaigns(doc(here), doc(renamed, other)).document).toEqual(both)
    expect(mergeCampaigns(both, doc(renamed, other))).toEqual(untouched)
    const joinedHere = { ...made('c', 'Campaign-Alpha'), earlierIds: ['a'] }
    expect(mergeCampaigns(doc(joinedHere), doc(renamed, other)).document).toEqual(doc(joinedHere, { ...other, name: 'Campaign-Alpha (9876)' }))
  })
})

describe('names', () => {
  it('corrections are joined, and one that differs stays as it is here', () => {
    const here = { version: 1, safeReplacements: [{ from: 'Aa', to: 'PC-Alpha' }], contextualHints: [] }
    const backup = { version: 1, safeReplacements: [{ from: 'aa', to: 'PC-Beta' }, { from: 'bb', to: 'PC-Beta' }], contextualHints: [{ canonical: 'PC-Beta', notes: '' }] }
    const { document, keptOurs } = mergeGlossary(here, backup)
    expect(document).toMatchObject({ safeReplacements: [{ to: 'PC-Alpha' }, { from: 'bb' }], contextualHints: [{ canonical: 'PC-Beta' }] })
    expect(keptOurs).toBe(true)
    expect(mergeGlossary(document, { ...backup, safeReplacements: [] })).toEqual(untouched)
  })

  it('a speaker without names here takes them from the backup', () => {
    const speaker = (id: string, characterName: string) => ({ discordUserId: id, playerName: '', characterName })
    const { document, keptOurs } = mergeSpeakers(
      { version: 1, speakers: [speaker('1', ''), speaker('2', 'PC-Alpha')] },
      { version: 1, speakers: [speaker('1', 'PC-Beta'), speaker('2', 'PC-Gamma'), speaker('3', 'PC-Delta')] },
    )
    expect(document).toMatchObject({ speakers: [{ characterName: 'PC-Beta' }, { characterName: 'PC-Alpha' }, { characterName: 'PC-Delta' }] })
    expect(keptOurs).toBe(true)
  })
})

describe('folders left out of the notes', () => {
  const kept = (campaign: string, path: string, ...skip: string[]) => ({ campaign, path, skip, read: [] })
  it('come back beside the ones left out here, and a lost record stays marked', () => {
    const here = { version: 1, choices: [kept('', '/notes', 'Secrets')] }
    expect(mergeFolderRecords(null, here)).toEqual({ document: here, keptOurs: false })
    expect(mergeFolderRecords(here, { version: 1, lost: true, choices: [kept('', '/notes', 'Other'), kept('a', '/notes', 'Hidden')] })).toEqual({
      document: { version: 1, lost: true, choices: [kept('', '/notes', 'Secrets', 'Other'), kept('a', '/notes', 'Hidden')] },
      keptOurs: true,
    })
  })
})

describe('voices', () => {
  const voice = (id: string, text: string) => ({ id, name: id, description: '', updatedAt: 'now', prompts: { phase3Cloud: text } })
  const merge = mergePersonas(() => ({ selectedId: null, personas: [voice('preset', 'usual'), voice('other', 'usual')] }) as never)
  const names = (document: unknown) => (document as { personas: Array<{ name: string; prompts: { phase3Cloud: string } }> }).personas.map((p) => `${p.name}: ${p.prompts.phase3Cloud}`)

  it('the list as installed gives way to the backup, with what was removed from it', () => {
    const backup = { selectedId: 'mine', personas: [voice('mine', 'by hand')] }
    expect(merge({ selectedId: null, personas: [voice('preset', 'usual'), voice('other', 'usual')] }, backup).document).toEqual(backup)
  })

  it('one edited on both sides is kept twice, once however often it is brought back', () => {
    const here = { selectedId: null, personas: [voice('mine', 'here'), voice('preset', 'usual')] }
    const backup = { selectedId: 'mine', personas: [voice('mine', 'there'), voice('preset', 'edited'), voice('other', 'usual')] }
    const { document } = merge(here, backup)
    expect(names(document)).toEqual(['mine: here', 'preset: edited', 'mine (from backup): there', 'other: usual'])
    expect(merge(document, backup)).toEqual(untouched)
  })
})

describe("a session's list of tracks", () => {
  const track = (utteranceId: string, startedAtMs: number, endedAtMs = startedAtMs + 100) => ({ utteranceId, startedAtMs, endedAtMs, filename: `${utteranceId}.flac`, durationMs: endedAtMs - startedAtMs })
  const session = (participants: Record<string, object[]>, more = {}) => ({
    sessionId: 's1',
    participants: Object.entries(participants).map(([discordUserId, utterances]) => ({ discordUserId, utterances })),
    processing: { transcribedAt: null, sbvPath: null },
    ...more,
  })

  it('takes in a part added on another computer, and keeps one added here', () => {
    const [one, two, three] = [track('one', 0), track('two', 100), track('three', 100)]
    const first = session({ a: [one] })
    expect(mergeSession(first, session({ a: [one, two], b: [three] })).document).toEqual(session({ a: [one, two], b: [three] }))
    expect(mergeSession(session({ a: [one, two] }), first)).toEqual(untouched)
    // Both added a part at the same place: they follow each other.
    const both = mergeSession(session({ a: [one, two] }), session({ a: [one], b: [three] })).document
    expect(both).toEqual(session({ a: [one, two], b: [track('three', 200)] }))
    expect(mergeSession(both, session({ a: [one], b: [three] }))).toEqual(untouched)
    // And the other computer takes over where they were placed.
    expect(mergeSession(session({ a: [one], b: [three] }), both).document).toEqual(session({ a: [one, two], b: [track('three', 200)] }))
  })

  it('knows when the added part was recorded', () => {
    const [one, two] = [track('one', 0), track('two', 100)]
    const here = session({ a: [one] }, { recorded: { from: '2026-01-01T19:00:00Z', to: '2026-01-01T20:00:00Z' } })
    const there = session({ a: [one, two] }, { recorded: { from: '2026-01-01T19:00:00Z', to: '2026-01-01T22:00:00Z' } })
    expect(mergeSession(here, there).document).toEqual(there)
    expect(mergeSession(there, here)).toEqual(untouched)
  })

  it('takes over that it was transcribed there', () => {
    const one = track('one', 0)
    const done = { endedAt: 'then', processing: { transcribedAt: 'then', sbvPath: 'session.sbv' } }
    expect(mergeSession(session({ a: [one] }), session({ a: [one] }, done)).document).toEqual(session({ a: [one] }, done))
    expect(mergeSession(session({ a: [one] }, done), session({ a: [one] }))).toEqual(untouched)
  })

  it('never calls a transcript whole that lacks a part, or was cut short here', () => {
    const [one, two] = [track('one', 0), track('two', 100)]
    const done = { endedAt: 'then', processing: { transcribedAt: 'then', sbvPath: 'session.sbv' } }
    expect(mergeSession(session({ a: [one] }, done), session({ a: [one, two] }, done)).document).toMatchObject({ processing: { transcribedAt: null, sbvPath: null } })
    const cutShort = { processing: { transcribedAt: null, sbvPath: null, progress: { runState: 'transcribing' } } }
    expect(mergeSession(session({ a: [one] }, cutShort), session({ a: [one] }, done))).toEqual(untouched)
  })
})
