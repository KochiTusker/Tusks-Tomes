// The four backgrounds the cards take in turn.

/** What each colour is for: the ground, ink on it, an accent, a second colour
 *  for bars and pictures, and the faint drawings behind. */
export type Ground = { ground: string; ink: string; accent: string; second: string; faint: string }

export const GROUNDS: readonly Ground[] = [
  { ground: '#140f28', ink: '#f3eff9', accent: '#ffd38a', second: '#b794ff', faint: '#33285c' },
  { ground: '#b794ff', ink: '#1a0f38', accent: '#4a1fa0', second: '#1a0f38', faint: '#9a72ea' },
  { ground: '#ffd38a', ink: '#1a0f38', accent: '#6a2fd0', second: '#1a0f38', faint: '#eeb65c' },
  { ground: '#3b2478', ink: '#f7f3ff', accent: '#ffd38a', second: '#c9b0ff', faint: '#533a98' },
]
