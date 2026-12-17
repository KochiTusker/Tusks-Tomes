import { describe, expect, it } from 'vitest'
import { MAX_FIXES_PER_CHUNK, applyAuditFixes, parseProposedFixes, rejectFix } from './auditFixes'

// Invented dialogue on the synthetic cast. Never paste real session lines
// into a fixture: they are private player dialogue and this tree ships publicly.
const TEXT = [
  '[PC-Alpha (Player)] We take the fairy across the river tonight.',
  '[PC-Beta (Player)] Fine. I will row the ferry, but you owe me.',
  '[DM (DM)] The ferryman spits into the water.',
].join('\n')

describe('parseProposedFixes', () => {
  it('keeps fix items and ignores questions and junk', () => {
    expect(
      parseProposedFixes([
        { id: 'q-1-1', question: 'Who?' },
        { fix: { original: 'a b', corrected: 'a c', reason: ' r ' } },
        { fix: { original: 3, corrected: 'x' } },
        { fix: null },
        'nonsense',
      ]),
    ).toEqual([{ original: 'a b', corrected: 'a c', reason: 'r' }])
  })
})

describe('rejectFix', () => {
  const ok = { original: 'take the fairy across', corrected: 'take the ferry across' }

  it('accepts a small, unique, single-line correction', () => {
    expect(rejectFix(ok, TEXT, TEXT)).toBeNull()
  })

  it.each([
    [{ original: 'fairy', corrected: 'ferry' }, 'too short to place'],
    [{ original: 'take the fairy across', corrected: '  ' }, 'would delete text'],
    [{ original: 'take the fairy across', corrected: 'take the fairy across' }, 'no change'],
    [{ original: 'river tonight.\n[PC-Beta', corrected: 'River tonight.\n[PC-Beta' }, 'spans lines'],
    [{ original: '[PC-Alpha (Player)] We take', corrected: '[PC-Beta (Player)] We take' }, 'touches a speaker tag'],
    [{ original: 'Fine. I will row the ferry, but you owe me.', corrected: 'No. I refuse to touch any boat, ever, at all.' }, 'changes too many words'],
    [{ original: 'row the ferry', corrected: 'sink a raft' }, 'rewrites most of the text'],
    [{ original: 'nowhere in here', corrected: 'nowhere in there' }, 'not in the chunk the audit read'],
  ])('refuses %j (%s)', (fix, reason) => {
    expect(rejectFix(fix, TEXT, TEXT)).toBe(reason)
  })

  it('refuses text that occurs more than once in the transcript', () => {
    const twice = `${TEXT}\n${TEXT}`
    expect(rejectFix(ok, TEXT, twice)).toBe('not unique in the transcript')
  })

  it('refuses text outside the chunk the audit read, even if it is in the transcript', () => {
    expect(rejectFix(ok, 'some other chunk', TEXT)).toBe('not in the chunk the audit read')
  })
})

describe('applyAuditFixes', () => {
  it('applies the passing fixes, counts the rest, and returns the text unchanged when none pass', () => {
    const out = applyAuditFixes(TEXT, [
      { chunkIndex: 0, chunk: TEXT, fixes: [{ original: 'take the fairy across', corrected: 'take the ferry across' }] },
      { chunkIndex: 1, chunk: TEXT, fixes: [{ original: 'row the ferry', corrected: 'sink a raft' }] },
    ])
    expect(out.text).toBe(TEXT.replace('the fairy', 'the ferry'))
    expect(out.applied).toEqual([{ original: 'take the fairy across', corrected: 'take the ferry across', chunkIndex: 0 }])
    expect(out.rejected).toBe(1)

    expect(applyAuditFixes(TEXT, []).text).toBe(TEXT)
  })

  it('checks each fix against the text after the ones before it, so fixes never compound', () => {
    const out = applyAuditFixes(TEXT, [
      {
        chunkIndex: 0,
        chunk: TEXT,
        fixes: [
          { original: 'take the fairy across', corrected: 'take the ferry across' },
          // Re-emitted by a fused retry: its original is gone now.
          { original: 'take the fairy across', corrected: 'take the ferry across' },
        ],
      },
    ])
    expect(out.applied).toHaveLength(1)
    expect(out.rejected).toBe(1)
  })

  it('takes at most MAX_FIXES_PER_CHUNK fixes from one chunk', () => {
    const lines = Array.from({ length: MAX_FIXES_PER_CHUNK + 2 }, (_, i) => `[PC-Alpha (Player)] line number ${i} is wrogn`)
    const text = lines.join('\n')
    const fixes = lines.map((_, i) => ({ original: `line number ${i} is wrogn`, corrected: `line number ${i} is wrong` }))
    const out = applyAuditFixes(text, [{ chunkIndex: 0, chunk: text, fixes }])
    expect(out.applied).toHaveLength(MAX_FIXES_PER_CHUNK)
    expect(out.rejected).toBe(2)
  })

  it('does not treat $ in a correction as a replacement pattern', () => {
    const text = '[PC-Alpha (Player)] it costs ten gold coins'
    const out = applyAuditFixes(text, [{ chunkIndex: 0, chunk: text, fixes: [{ original: 'costs ten gold', corrected: "costs $& gold" }] }])
    expect(out.text).toBe('[PC-Alpha (Player)] it costs $& gold coins')
  })
})
