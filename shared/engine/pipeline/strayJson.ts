// Takes the leftovers of a Condense reply out of text meant for reading.
//
// Condense answers in JSON. When a reply is malformed, the part that can be
// read is kept, and a piece of its wrapping (`"bulletPoints": [`, a lone `},`)
// can be kept along with it. This removes the wrapping and leaves every
// sentence. Only the names of the reply's own fields give wrapping away: a
// story can hold quotes, brackets and colons of any other kind.

const FIELD = '"(?:narrative|bulletPoints|quickRecap|title|wordCount)"\\s*:'
const FIELD_RE = new RegExp(FIELD)
const FIELD_LINE_RE = new RegExp(`^[\\s{[]*${FIELD}\\s*`)
/** Where one field ends and the next begins, in the middle of a line. */
const NEXT_FIELD_RE = new RegExp(`"\\s*[\\]}]*\\s*,\\s*(?=${FIELD})`, 'g')
const WRAPPING_RE = /^(?=.*[{}[\]])[\s"{}[\],:]+$|^"\s*,?$|^```(?:json)?$/
/** What closes a value: `"`, `",`, `"}` or `"],`. */
const CLOSING_RE = /"[\s\]},]*$/
/** `250,` or `true}`: a value that says nothing to a reader. */
const BARE_VALUE_RE = /^(?:[\d.]+|true|false|null)?[\s\]},]*$/

const unescaped = (s: string) => s.replace(/\\n/g, '\n').replace(/\\(["\\/])/g, '$1')
const unquoted = (s: string) => unescaped(s.replace(/^"/, '').replace(CLOSING_RE, ''))
const bareLine = (line: string) => line.trim().replace(/^[-*•]\s+/, '')

/** The items of a list written on one line: `"One.", "Two."]`. */
const itemsOf = (s: string) => s.split(/(?<!\\)"\s*,\s*"/).map((item) => unquoted(item).trim()).filter(Boolean)

/** `text` with any wrapping removed, and the points of a list caught up in it.
 *  Text without any comes back as it was, to the letter. */
export function readStrayJson(text: string): { text: string; points: string[] } {
  if (!FIELD_RE.test(text)) return { text, points: [] }
  const points: string[] = []
  const kept: string[] = []
  const lines = text.replace(NEXT_FIELD_RE, '\n').split('\n')
  // What follows each line, blank ones aside: a value's closing marks stand
  // right before more wrapping, or at the end.
  let after: 'wrapping' | 'story' | 'nothing' = 'nothing'
  const followedBy = lines.map(() => after)
  for (let i = lines.length - 1; i >= 0; i--) {
    followedBy[i] = after
    const bare = bareLine(lines[i])
    if (bare) after = WRAPPING_RE.test(bare) || FIELD_LINE_RE.test(bare) ? 'wrapping' : 'story'
  }
  let inList = false
  lines.forEach((line, i) => {
    const bare = bareLine(line)
    const closes = followedBy[i] !== 'story' && (followedBy[i] === 'wrapping' ? /"\s*,?$/ : /"\s*[\]}][\s\]},]*$/).test(bare)
    if (FIELD_LINE_RE.test(bare)) {
      const value = bare.replace(FIELD_LINE_RE, '')
      inList = value.startsWith('[') && !/\]\s*[},]*$/.test(value)
      if (value.startsWith('[')) points.push(...itemsOf(value.slice(1).trim()))
      else if (!BARE_VALUE_RE.test(value)) kept.push(closes || (followedBy[i] === 'nothing' && /^".*"\s*,?$/.test(value)) ? unquoted(value) : unescaped(value.replace(/^"/, '')))
    } else if (WRAPPING_RE.test(bare)) {
      if (bare.includes(']')) inList = false
    } else if (inList && bare.startsWith('"')) {
      points.push(...itemsOf(bare))
      if (/"\s*\]/.test(bare)) inList = false
    } else {
      kept.push(closes ? line.replace(CLOSING_RE, '') : line)
    }
  })
  return { text: kept.join('\n').replace(/\n{3,}/g, '\n\n').trim(), points }
}

/** A narrative and its points, each without wrapping. A list caught up in the
 *  narrative joins the points; a point that was only wrapping goes. */
export function toldWithoutStrayJson<T extends { narrative: string; bulletPoints: string[] }>(told: T): T {
  const narrative = readStrayJson(told.narrative)
  const points = told.bulletPoints.filter((point) => !WRAPPING_RE.test(point.trim())).flatMap((point) => {
    const read = readStrayJson(point)
    return [read.text, ...read.points]
  })
  const all = [...narrative.points, ...points].filter((point) => point.trim())
  return { ...told, narrative: narrative.text, bulletPoints: narrative.points.length ? [...new Set(all)] : all }
}
