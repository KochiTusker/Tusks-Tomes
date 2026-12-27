/** A chronicle's own title, when its first line is a heading, and the text
 *  below it. A hidden tag can come before that line. */
export function splitTitle(chronicle: string): { title?: string; body: string } {
  const first = /^(?:\s*<!--.*?-->)*\s*#[ \t]+(\S.*)/.exec(chronicle)
  if (!first) return { body: chronicle }
  return { title: first[1].replace(/[*_]+/g, '').trim(), body: chronicle.slice(first[0].length).trimStart() }
}
