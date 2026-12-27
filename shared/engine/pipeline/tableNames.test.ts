import { describe, expect, it } from 'vitest'
import type { KnownNote } from './noteLinks.js'
import { withTableNames } from './tableNames.js'

const said = (...lines: string[]) => lines.map((line) => `[DM (Host)] ${line}`).join('\n')
const HABIT = said('Gamma opens the gate.', 'Gamma, wait.', 'Is that Gamma?', 'The Stone is cold. Captain, look.')
const label = (speaker: string, transcript: string, notes: KnownNote[] = []) =>
  withTableNames({ jests: [], gore: [], quotes: [{ speaker, line: 'Gamma Stone am I.', kind: 'funny' }] }, transcript, notes).quotes[0].speaker

describe('what the table calls a speaker', () => {
  it('shortens a whole name in every label, and leaves what was said', () => {
    const turns = [{ speaker: 'Gamma Stone', line: 'I am Gamma Stone.' }, { speaker: 'DM', line: 'Yes.' }]
    const out = withTableNames(
      { jests: ['A pause.'], gore: [], exchanges: { 'A pause.': turns }, quotes: [{ speaker: 'Gamma Stone & DM', line: 'x', kind: 'funny', exchange: turns }] },
      HABIT,
    )
    expect(out.quotes[0].speaker).toBe('Gamma & DM')
    expect(out.quotes[0].exchange).toEqual([{ speaker: 'Gamma', line: 'I am Gamma Stone.' }, turns[1]])
    expect(out.exchanges!['A pause.'][0].speaker).toBe('Gamma')
  })

  it('leaves a name the transcript does not settle', () => {
    expect(label('Gamma Stone', said('Gamma opens the gate.'))).toBe('Gamma Stone')
    expect(label('Gamma Stone', `${HABIT}\n${said('Gamma Stone.', 'Gamma Stone.', 'Gamma Stone.')}`)).toBe('Gamma Stone')
    expect(label('Gamma Stone', `${HABIT}\n[Gamma Hill (Guest)] Hello.`)).toBe('Gamma Stone')
    expect(label('Gamma Stone', HABIT, [{ note: 'Gamma Hill', type: 'location', forms: ['Gamma Hill'] }])).toBe('Gamma Stone')
    expect(label('Gamma Stone', '')).toBe('Gamma Stone')
  })

  it('never takes a rank for a name, nor who was speaking for what was said', () => {
    const ranks = said('Captain!', 'Captain?', 'Captain.', 'Ask the captain.')
    expect(label('Captain Stone', ranks)).toBe('Captain Stone')
    expect(label('Gamma Stone', '[Gamma Stone (Guest)] Yes.\n'.repeat(5))).toBe('Gamma Stone')
  })

  it.each([
    ['a rank always written with a capital', 'Captain Stone', said('Captain!', 'Captain?', 'Yes, Captain.')],
    ['a rank nobody writes small', 'Colonel Stone', said('Colonel!', 'Colonel?', 'Yes, Colonel.')],
    ['a family name', 'Gamma Stone', said('Lord Stone waits.', 'Lord Stone rises.', 'Is Lord Stone angry?')],
    ['a name joined to another', 'Gamma Stone', `${HABIT}\n${said('Gamma-Rho is here.')}`],
    ['somebody of a place', 'Gamma Stone', `${HABIT}\n${said('Gamma of Northgate.')}`],
    ['somebody with a byname', 'Gamma Stone', `${HABIT}\n${said('Gamma the Red.')}`],
    ['a place named after somebody', 'Gamma Stone', said("To Gamma's Rest.", "In Gamma's Rest.", "Gamma's Rest!", 'Gamma.')],
    ['somebody with a title', 'Gamma Stone', `${HABIT}\n${said('Lord Gamma waits.')}`],
    ['a surname in two parts', 'Gamma Stone', `${HABIT}\n${said("Find Gamma d'Arc.")}`],
    ['a name over two lines', 'Gamma Stone', `${HABIT}\n[DM (Host)] Find Gamma\nHill now.`],
    ['an ordinary word', 'River Stone', said('The River.', 'River!', 'Cross the River.', 'River.')],
    ['a place in a title', 'Mayor of Northgate', said('To Northgate.', 'Northgate is far.', 'In Northgate.')],
    ['somebody known by another', "Gamma's Mother", HABIT],
    ['somebody of the same name who is only talked about', 'Gamma Stone', `${HABIT}\n${said('Find Gamma Hill.')}`],
    ['another speaker, named with a colon', 'Gamma Stone', `${HABIT}\nGamma Hill: Hello.`],
    ['another speaker, after a time', 'Gamma Stone', `${HABIT}\n[00:01] Gamma Hill: Hello.`],
    ['another speaker, in bold', 'Gamma Stone', `${HABIT}\n**Gamma Hill:** Hello.`],
    ['another speaker, in the middle of a line', 'Gamma Stone', `${HABIT} [Gamma Hill (Guest)] Hello.`],
    ['a player with the same name', 'Player Stone', `${said('Player!', 'Player?', 'Yes, Player.')}\n[Delta Reed (Player 1)] Hello.`],
    ['tags in the middle of a line', 'Gamma Stone', '(DM) hi (Gamma Stone) one (DM) ok (Gamma Stone) two (Gamma Stone) three'],
  ])('leaves %s', (_why, name, transcript) => {
    expect(label(name, transcript)).toBe(name)
  })

  it('is not put off by ordinary talk', () => {
    expect(label('Gamma Stone', `${HABIT}\n${said("Gamma's Wisdom save.", 'Is that Gamma', 'Open it.', "Gamma Stone's turn.")}`)).toBe('Gamma')
  })

  it('keeps both people in a shared label', () => {
    expect(label('Gamma Stone & Delta Reed', HABIT)).toBe('Gamma & Delta Reed')
    expect(label('Gamma Stone and DM', HABIT)).toBe('Gamma and DM')
    expect(label('Gamma Stone (Guest)', HABIT)).toBe('Gamma (Guest)')
  })

  it('reads every way a transcript names its speakers', () => {
    const lines = ['Gamma, go.', 'Gamma!', 'Is that Gamma?']
    for (const tag of ['DM:', '(DM)', '**DM:**', '[00:01] DM:', '00:01 DM:'])
      expect(label('Gamma Stone', `${tag.replace('DM', 'Gamma Stone')} Hi.\n${lines.map((l) => `${tag} ${l}`).join('\n')}`), tag).toBe('Gamma')
  })
})
