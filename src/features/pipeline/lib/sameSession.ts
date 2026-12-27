// The text box gives back single line breaks, whatever the file had.
const lines = (text: string) => text.replace(/\r\n?/g, '\n')

/** Whether text changed by hand is still the session it was: a correction
 *  leaves most of it standing before and after itself. Another session's text
 *  does not, though it may open or close with the same words. */
export function isSameSession(before: string, after: string): boolean {
  const [a, b] = [lines(before), lines(after)]
  const shorter = Math.min(a.length, b.length)
  if (shorter === 0) return false
  let start = 0
  while (start < shorter && a[start] === b[start]) start++
  let end = 0
  while (end < shorter - start && a[a.length - 1 - end] === b[b.length - 1 - end]) end++
  return start + end >= shorter / 2
}
