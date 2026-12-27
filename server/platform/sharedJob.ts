// One run of a slow job per key at a time. Reading a whole vault, decoding a
// session's audio or measuring it can take a minute on a big folder or a
// slow mount (a container reading the computer's folders). A second ask
// while one runs (another click, another tab, a warm-up) waits for that run
// instead of starting the same work again. Nothing is kept once the run
// ends: what to keep is each caller's own cache.

/** A keyed group of shared runs. Each caller makes its own group. */
export function sharedJobs<T>(): (key: string, run: () => Promise<T>) => Promise<T> {
  const running = new Map<string, Promise<T>>()
  return (key, run) => {
    const current = running.get(key)
    if (current) return current
    const job = run().finally(() => running.delete(key))
    running.set(key, job)
    return job
  }
}
