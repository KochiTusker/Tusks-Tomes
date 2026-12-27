// A campaign's list with one change made to it: on screen at once, and in the
// saved file.

import type { ListChange, TallyList, WordCounter } from '../contracts/campaignTally.js'

const withCounter = (list: TallyList, id: string, to: (c: WordCounter) => WordCounter): TallyList => ({
  ...list,
  counters: list.counters.map((c) => (c.id === id ? to(c) : c)),
})

function withHeroes({ notHeroes = [], ...list }: TallyList, said: Record<string, string | null>): TallyList {
  const heroes = Object.fromEntries(Object.entries({ ...list.heroes, ...said }).filter((h): h is [string, string] => h[1] !== null))
  const takenBack = Object.entries(said).flatMap(([voice, hero]) => (hero === null && Object.hasOwn(list.heroes, voice) ? [list.heroes[voice]] : []))
  const now = new Set(Object.values(heroes))
  const gone = [...new Set([...notHeroes, ...takenBack])].filter((name) => !now.has(name))
  return { ...list, heroes, ...(gone.length > 0 && { notHeroes: gone }) }
}

export function withListChange(list: TallyList, change: ListChange): TallyList {
  const off = (id: string) => list.off.filter((x) => x !== id)
  switch (change.kind) {
    case 'sources':
      return { ...list, sources: change.sources }
    case 'track':
      return { ...list, off: change.on ? off(change.id) : [...off(change.id), change.id] }
    case 'counter': {
      const { counter } = change
      return list.counters.some((c) => c.id === counter.id) ? list : { ...list, counters: [counter, ...list.counters] }
    }
    case 'wording':
      return withCounter(list, change.id, (c) => {
        const others = c.wordings.filter((w) => w !== change.wording)
        if (change.on) return { ...c, wordings: others.length < c.wordings.length ? c.wordings : [...others, change.wording] }
        // One without words would count nothing.
        return others.length ? { ...c, wordings: others } : c
      })
    case 'saidBy':
      return withCounter(list, change.id, (c) => ({ ...c, hero: change.hero }))
    case 'happens':
      return withCounter(list, change.id, ({ happens: _, ...c }) => (change.on ? { ...c, happens: true } : c))
    case 'notJoke':
      return { ...list, notJokes: [...(list.notJokes ?? []).filter((p) => p !== change.phrase), change.phrase] }
    case 'never':
      return { ...list, never: change.topics }
    case 'remove':
      return { ...list, off: off(change.id), counters: list.counters.filter((c) => c.id !== change.id) }
    case 'heroes':
      return withHeroes(list, change.heroes)
  }
}
