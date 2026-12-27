// The Desk look's colours, checked as numbers: writing is at least 4.5 to 1
// against what it sits on, and the outline of anything to press or fill in at
// least 3 to 1 (WCAG 2.2 AA), on the page and on both reading pages.
import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'

const css = fs.readFileSync(path.join(__dirname, '..', '..', 'palette.css'), 'utf8')
const block = (selector: string): Record<string, string> => {
  const at = css.indexOf(`${selector} {`)
  if (at < 0) throw new Error(`no ${selector} in palette.css`)
  return Object.fromEntries([...css.slice(at, css.indexOf('}', at)).matchAll(/--desk-([\w-]+):\s*(#[0-9a-f]{6})/g)].map(m => [m[1], m[2]]))
}
const page = block(':root[data-look="desk"]')
const PLACES = {
  'the page': page,
  'the dark reading page': { ...page, ...block('.desk-paper[data-shade="dark"]') },
  'the light reading page': { ...page, ...block('.desk-paper[data-shade="light"]') },
}

const light = (hex: string) =>
  [1, 3, 5]
    .map(i => parseInt(hex.slice(i, i + 2), 16) / 255)
    .map(c => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4))
    .reduce((sum, c, i) => sum + c * [0.2126, 0.7152, 0.0722][i], 0)
const contrast = (a: string, b: string) => {
  const [hi, lo] = [light(a), light(b)].sort((x, y) => y - x)
  return (hi + 0.05) / (lo + 0.05)
}

const GROUNDS = ['bg', 'panel', 'raise']
const PAIRS: Array<[front: string, back: string, least: number]> = [
  ...GROUNDS.flatMap((g): Array<[string, string, number]> => [
    ['ink', g, 4.5],
    ['mute', g, 4.5],
    ['accent', g, 4.5],
    ['edge', g, 3],
    ['focus', g, 3],
    ['bad', g, 4.5],
    ['good', g, 4.5],
    ['warn', g, 4.5],
  ]),
  ['on-accent', 'accent', 4.5],
  ['bg', 'bad', 4.5],
]

describe('the Desk colours can be read', () => {
  it('measures contrast the way the standard does', () => {
    expect(contrast('#000000', '#ffffff')).toBeCloseTo(21)
  })
  for (const [name, colours] of Object.entries(PLACES)) {
    it(`on ${name}`, () => {
      const low = PAIRS.map(([f, b, least]) => ({ pair: `${f} on ${b}`, ratio: contrast(colours[f], colours[b]), least }))
      expect(low.filter(p => !(p.ratio >= p.least))).toEqual([])
    })
  }
})
