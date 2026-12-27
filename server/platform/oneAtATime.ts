// Work that reads a file, changes it and writes it back must not overlap with
// more of the same, or the second write loses the first. Each feature makes its
// own queue; a piece of work that fails does not stop the next.

export function oneAtATime(): <T>(work: () => Promise<T>) => Promise<T> {
  let last: Promise<unknown> = Promise.resolve()
  return (work) => {
    const mine = last.then(work, work)
    last = mine.catch(() => {})
    return mine
  }
}
