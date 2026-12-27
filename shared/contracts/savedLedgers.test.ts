import { describe, expect, it } from 'vitest'
import {
  SAVED_LEDGER_MAX_LINES,
  STARTER_MAX_LINES,
  campaignKey,
  chooseLedgerSeed,
  cleanLedgerLines,
  parseStarterReply,
  seedLines,
  starterLedgerPrompt,
} from './savedLedgers'

describe('chooseLedgerSeed', () => {
  const brief = { narrative: 'They crossed the river.', bulletPoints: ['Crossed the river.'] }

  it('reads only the session just before: its ledger, else its condensed chronicle, else nothing', () => {
    const saved = [
      { sessionNumber: 2, lines: ['Two.'] },
      { sessionNumber: 3, lines: ['Three.'] },
    ]
    expect(chooseLedgerSeed({ sessionNumber: 4, saved, library: [] })).toEqual({ kind: 'saved', fromSession: 3, lines: ['Three.'] })
    // Session 3 has a chronicle but no ledger: its brief, not session 2's ledger.
    expect(chooseLedgerSeed({ sessionNumber: 4, saved: saved.slice(0, 1), library: [{ sessionNumber: 3, condensed: brief }] })).toEqual({
      kind: 'brief',
      fromSession: 3,
      ...brief,
    })
    // Session 3 has a chronicle without a condensed version: nothing.
    expect(chooseLedgerSeed({ sessionNumber: 4, saved: saved.slice(0, 1), library: [{ sessionNumber: 3, condensed: null }] })).toEqual({ kind: 'none' })
    expect(chooseLedgerSeed({ sessionNumber: 1, saved, library: [] })).toEqual({ kind: 'none' })
    // A gap: session 4 never ran in Tomes, so session 5 starts empty, not from session 3.
    expect(chooseLedgerSeed({ sessionNumber: 5, saved, library: [] })).toEqual({ kind: 'none' })
  })

  it('takes the points from the quick recap when the condensed version is prose', () => {
    const quickRecap = { narrative: 'In brief.', bulletPoints: ['Crossed the river.'] }
    const seed = chooseLedgerSeed({
      sessionNumber: 4,
      saved: [],
      library: [{ sessionNumber: 3, condensed: { narrative: 'They crossed.', bulletPoints: [], quickRecap } }],
    })
    expect(seed).toEqual({ kind: 'brief', fromSession: 3, narrative: 'They crossed.', bulletPoints: ['Crossed the river.'] })
  })

  it('never seeds a session from itself or a later one (a re-run starts from the one before)', () => {
    const saved = [{ sessionNumber: 4, lines: ['Four.'] }, { sessionNumber: 5, lines: ['Five.'] }]
    expect(chooseLedgerSeed({ sessionNumber: 4, saved, library: [] })).toEqual({ kind: 'none' })
  })

  it('takes the newest chronicle of a session first (the library is newest first)', () => {
    const seed = chooseLedgerSeed({
      sessionNumber: 4,
      saved: [],
      library: [
        { sessionNumber: 3, condensed: { narrative: 'New.', bulletPoints: [] } },
        { sessionNumber: 3, condensed: { narrative: 'Old.', bulletPoints: [] } },
      ],
    })
    expect(seed).toMatchObject({ kind: 'brief', narrative: 'New.' })
  })
})

describe('starter ledger', () => {
  it('asks for at most ten short lines from the condensed chronicle only', () => {
    const prompt = starterLedgerPrompt({ kind: 'brief', fromSession: 3, narrative: 'They crossed.', bulletPoints: ['Crossed.'] })
    expect(prompt).toContain('session 3')
    expect(prompt).toContain('They crossed.')
    expect(prompt).toContain('- Crossed.')
    expect(prompt).toContain('invent nothing')
  })

  it('keeps only the reply\'s list lines, capped', () => {
    const reply = ['Here is the ledger:', '- The party is at Place-Delta.', '* NPC-Gamma holds the gate.', '', ...Array.from({ length: 20 }, (_, i) => `- Fact ${i}.`)].join('\n')
    const lines = parseStarterReply(reply)
    expect(lines[0]).toBe('The party is at Place-Delta.')
    expect(lines[1]).toBe('NPC-Gamma holds the gate.')
    expect(lines).toHaveLength(STARTER_MAX_LINES)
    expect(parseStarterReply('No list here.')).toEqual([])
  })
})

describe('lines', () => {
  it('cleans what is saved and labels what is carried', () => {
    expect(cleanLedgerLines(['- a', 3, '  ', 'b\n c'])).toEqual(['a', 'b c'])
    expect(cleanLedgerLines(Array.from({ length: 99 }, () => 'x'))).toHaveLength(SAVED_LEDGER_MAX_LINES)
    expect(cleanLedgerLines(['y'.repeat(1000)])[0]).toHaveLength(400)
    expect(seedLines(3, ['- At the ford.'])).toEqual(['Last session (Session 3): At the ford.'])
    expect(campaignKey('  The   Golden  Campaign ')).toBe('the golden campaign')
  })
})
