/** Join relative path segments onto a display-only host folder label,
 *  preserving Windows backslashes when the host label uses them. */
export function joinHostPath(hostBase: string, ...segments: string[]): string {
  const sep = hostBase.includes('\\') ? '\\' : '/'
  const base = hostBase.replace(/[\\/]+$/, '')
  const clean = segments.map((s) => s.replace(/^[\\/]+|[\\/]+$/g, '')).filter(Boolean)
  if (!base) return clean.join(sep)
  return [base, ...clean].join(sep)
}
