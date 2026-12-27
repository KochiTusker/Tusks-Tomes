// What the things an AI finds are called, on the page and in the spreadsheet.

import type { CrimeGrade, HappenedRow } from '../contracts/foundMoments.js'

export const KIND_NAMES: Record<HappenedRow, string> = {
  scene: 'Funniest scenes',
  crime: 'Crimes',
  romance: 'Romances',
  argument: 'Arguments between heroes',
  adopted: 'Strays taken in',
  promise: 'Promises made',
  last_words: 'Last words',
  misname: 'Names got wrong for fun',
  odd_line: "Lines that don't belong in this world",
}

export const GRADE_NAMES: Record<CrimeGrade, string> = {
  petty: 'petty',
  serious: 'serious',
  hanging: 'hanging offence',
  war: 'war crime',
}

/** The same four, for a family. */
export const FAMILY_GRADES: Record<CrimeGrade, string> = {
  petty: 'a bit naughty',
  serious: 'naughty',
  hanging: 'very naughty',
  war: 'grounded forever',
}

export const isGrade = (result: string | undefined): result is CrimeGrade => result !== undefined && Object.hasOwn(GRADE_NAMES, result)
