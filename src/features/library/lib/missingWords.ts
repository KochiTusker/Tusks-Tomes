/** What a finished chronicle says about lines that seem to be missing from its
 *  corrected transcript; null when there are none. */
export function missingWords(count = 0): string | null {
  if (!count) return null
  const [lines, them] = count === 1 ? ['1 line seems', 'it'] : [`${count.toLocaleString('en-GB')} lines seem`, 'them']
  return `About ${lines} to be missing from the corrected transcript. The transcript you gave Tomes still has ${them}.`
}
