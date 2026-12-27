// The unknown-name guard (pipeline goal G4): a near-miss name that survived
// grounding is flagged as a question for the DM. Placeholder names only.

import { describe, expect, it } from 'vitest'
import { buildLoreCards } from '../../contracts/loreCards.js'
import { MAX_NAME_GUARD_QUESTIONS, nameGuardQuestions, namesNotIn } from './nameGuard.js'

const map = buildLoreCards({
  notes: [
    { relPath: 'Morvan Vayne.md', text: '---\naliases: [The Tidewater Clerk]\n---\nA moneylender.' },
    { relPath: 'Silverbrook.md', text: 'A river town.' },
  ],
  index: null,
  cardPerNote: true,
})

describe('nameGuardQuestions', () => {
  it('asks about a name the lore lacks that sounds like one it has', () => {
    const qs = nameGuardQuestions('[DM (DM)] You meet Morvin Vane at the docks.\n[PC (Player)] I wave.', map)
    expect(qs).toEqual([
      {
        id: 'name-guard-1',
        question:
          'The transcript names "Morvin Vane", which is not in your lore. Did they mean Morvan Vayne? If so, answer with the right name; if "Morvin Vane" is someone new, say who they are.',
        context: '[DM (DM)] You meet Morvin Vane at the docks.',
      },
    ])
  })

  it('leaves known names, aliases, ordinary words and already-asked names alone', () => {
    const text = 'Morvan Vayne, the Tidewater Clerk, rides to Silverbrook. Silverbrook is quiet. Then silverbrook again.'
    expect(nameGuardQuestions(text, map)).toEqual([])
    expect(nameGuardQuestions('Silverbrooke burns.', map).map((q) => q.question)).toHaveLength(1)
    expect(nameGuardQuestions('Silverbrooke burns. the silverbrooke fog', map)).toEqual([])
    expect(nameGuardQuestions('Silverbrooke burns.', map, ['Is Silverbrooke the town?'])).toEqual([])
    // Already asked means asked about that word, not a longer one holding it.
    expect(nameGuardQuestions('Silverbrooke burns.', map, ['Is Silverbrookeshire the town?'])).toHaveLength(1)
  })

  it('asks at most MAX_NAME_GUARD_QUESTIONS, once per name', () => {
    const many = buildLoreCards({
      notes: ['Aldermoor', 'Brackenridge', 'Corvallis', 'Elderglen', 'Silverbrook', 'Morvan Vayne'].map((n) => ({
        relPath: `${n}.md`,
        text: 'A place.',
      })),
      index: null,
      cardPerNote: true,
    })
    const text = 'Aldermor. Brakenridge. Corvalis. Elderglenn. Silverbrooke. Morvin Vane. Aldermor again.'
    const qs = nameGuardQuestions(text, many)
    expect(qs).toHaveLength(MAX_NAME_GUARD_QUESTIONS)
    expect(new Set(qs.map((q) => q.question)).size).toBe(MAX_NAME_GUARD_QUESTIONS)
  })

  it('shows the words around the name, even on a very long line', () => {
    const long = `${'The caravan rolled on. '.repeat(20)}Then Morvin Vane stepped out.${' The rain fell.'.repeat(20)}`
    const [q] = nameGuardQuestions(long, map)
    expect(q.context).toContain('Then Morvin Vane stepped out.')
    expect(q.context.startsWith('…')).toBe(true)
    expect(q.context.endsWith('…')).toBe(true)
    expect(q.context.length).toBeLessThan(220)
  })

  it('reads a long session against a large vault quickly', () => {
    const big = buildLoreCards({
      notes: Array.from({ length: 700 }, (_, i) => ({ relPath: `Place-${i.toString(36)}hollow.md`, text: `---\naliases: [Keep ${i}]\n---\nA place.` })),
      index: null,
      cardPerNote: true,
    })
    const line = '[DM (DM)] Captain Orrel Vashti leads the Grey Wardens past Morvin Vane toward the Saltmarket. '
    const session = line.repeat(Math.ceil(400_000 / line.length))
    const t0 = performance.now()
    nameGuardQuestions(session, big)
    expect(performance.now() - t0).toBeLessThan(3_000)
  })

  it('asks nothing without lore', () => {
    expect(nameGuardQuestions('Morvin Vane', { schema: 1, cards: [], relations: [] })).toEqual([])
  })
})

describe('namesNotIn', () => {
  const source = "Morvan Vayne left Silverbrook. The Tidewater Clerk took Morvan's coin and half-heard PC-Alpha swear."

  it.each([
    ['the same names, possessives and capitals', "Silverbrook's guard saw Vayne. At SILVERBROOK, the clerk paid PC-Alpha.", []],
    ['a name that is not there', 'Vayne met Oswin at the docks.', ['Oswin']],
    ['ordinary words that open a sentence, a bullet or a line of speech', 'Nobody spoke. "Run," said Vayne.\n- Later they left.', []],
    ['a misspelt name that opens a sentence', 'Silverbrok burned.', ['Silverbrok']],
    ['each name once', 'Then Oswin fled, and Oswin fell.', ['Oswin']],
  ])('%s', (_, text, unknown) => {
    expect(namesNotIn(source, text)).toEqual(unknown)
  })
})
