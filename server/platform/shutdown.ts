/** Longest a stop waits for work to be put away. Under Docker's ten seconds,
 *  so the process ends by itself rather than being killed half-way. */
const STOP_CAP_MS = 8_000

/**
 * End the process when it is asked to stop: put the work away first, then
 * exit. A signal handler replaces Node's own, which would have ended the
 * process, so whoever registers one must also exit. `once` on purpose: a
 * second Ctrl+C meets Node's own handling and ends the process at once.
 */
export function stopOnSignal(
  putAway: () => Promise<unknown>,
  { capMs = STOP_CAP_MS, exit = () => process.exit(0) }: { capMs?: number; exit?: () => void } = {},
): void {
  let stopping = false
  const stop = async () => {
    if (stopping) return
    stopping = true
    const cap = new Promise((resolve) => setTimeout(resolve, capMs))
    await Promise.race([putAway().catch((err) => console.error('[shutdown]', err)), cap])
    exit()
  }
  for (const signal of ['SIGINT', 'SIGTERM'] as const) process.once(signal, () => void stop())
}
