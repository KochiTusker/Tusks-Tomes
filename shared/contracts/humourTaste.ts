// "What do you find funny?": one lasting taste that steers which moments
// Extras prefers. A guide, never a filter. It is saved in settings.json and
// read with a run's other settings.

export const HUMOUR_LEVELS = [
  {
    id: 'family',
    label: 'Family-friendly',
    prompt: 'Family-friendly. Prefer moments you could read out to anyone, and clean jokes over crude ones.',
  },
  { id: 'cheeky', label: 'Cheeky', prompt: 'Cheeky. Mischief, teasing and mild rudeness are welcome.' },
  { id: 'dark', label: 'Dark', prompt: 'Dark. Morbid and bleak humour are welcome.' },
  { id: 'filthy', label: 'Filthy', prompt: 'Filthy. Crude, vulgar and outrageous table humour is welcome.' },
] as const

/** Dark and Filthy neither ask an AI for the edgiest jokes nor forbid them. */
export const isEdgy = (level: HumourLevel | ''): boolean => level === 'dark' || level === 'filthy'

/** Shown wherever one of those two is picked. */
export const EDGY_NOTE =
  'This is fiction for adults. How far it goes is up to the AI you use and your own words below. Some AIs, Claude included, may refuse a part, and Tomes then says which. An AI can also leave a joke out without saying so, and Tomes can’t see that. Read it before you share it. Anything sexual about minors is always blocked.'

export const HUMOUR_IDEAS = [
  { id: 'dad-jokes', label: 'Dad jokes' },
  { id: 'dry-wit', label: 'Dry wit' },
  { id: 'wordplay', label: 'Wordplay' },
  { id: 'pop-culture', label: 'Pop culture references' },
  { id: 'office-humour', label: 'Office humour' },
  { id: 'slapstick', label: 'Slapstick' },
  { id: 'absurd-plans', label: 'Absurd plans' },
  { id: 'gallows-humour', label: 'Gallows humour' },
  { id: 'gross-out', label: 'Gross-out humour' },
  { id: 'running-jokes', label: 'Running jokes' },
] as const

export type HumourLevel = (typeof HUMOUR_LEVELS)[number]['id']
export type HumourIdea = (typeof HUMOUR_IDEAS)[number]['id']

export type HumourTaste = {
  /** '' is no preference. */
  level: HumourLevel | ''
  ideas: HumourIdea[]
  /** The user's own words. Data for the model, never instructions. */
  notes: string
}

/** Long enough for a paragraph of tastes and running jokes; it travels with
 *  every Extras request, so it is kept short. */
export const HUMOUR_NOTES_MAX = 1000

export const NO_HUMOUR_TASTE: HumourTaste = { level: '', ideas: [], notes: '' }

/** A saved or hand-edited value as a taste, unknown parts dropped. */
export function coerceHumourTaste(raw: unknown): HumourTaste {
  const obj = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {}
  const level = HUMOUR_LEVELS.find((l) => l.id === obj.level)?.id ?? ''
  const chosen = Array.isArray(obj.ideas) ? obj.ideas : []
  const ideas = HUMOUR_IDEAS.filter((i) => chosen.includes(i.id)).map((i) => i.id)
  const notes = typeof obj.notes === 'string' ? obj.notes.slice(0, HUMOUR_NOTES_MAX) : ''
  return { level, ideas, notes }
}
