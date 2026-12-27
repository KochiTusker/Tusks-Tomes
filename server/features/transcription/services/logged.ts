// What Tomes prints about a recording. The log is what people send when they ask
// for help, and a track's file name and folder carry a player's Discord name or
// account number. So the log says which track by its number.

const AUDIO = 'aac|flac|m4a|mp3|ogg|opus|wav'

/** The same clean-up as the Support launchers' (docker/tomes.sh, docker/tomes.ps1). */
const RULES: Array<[RegExp, string]> = [
  // "3-name.flac", spaces included, then any other audio file name.
  [new RegExp(`\\d+[-_][^\\][\\\\/"'():\\r\\n]*\\.(${AUDIO})\\b`, 'gi'), '<file>.$1'],
  [new RegExp(`[^\\][\\\\/"'()\\s]+\\.(${AUDIO})\\b`, 'gi'), '<file>.$1'],
  // A track's folder is named after its speaker.
  [/(?:\d{17,20}|u_[0-9a-f]+)([\\/])u_/g, '<track>$1u_'],
  [/\d{17,20}/g, '<account>'],
]

/** An error, or a message from one, as the log may hold it. An error written for
 *  the page can bring its own wording for the log in `logged`. */
export function forLog(err: unknown): string {
  const own = (err as { logged?: unknown } | null | undefined)?.logged
  if (typeof own === 'string') return own
  const text = err instanceof Error ? (err.stack ?? err.message) : String(err)
  return RULES.reduce((out, [found, instead]) => out.replace(found, instead), text)
}
