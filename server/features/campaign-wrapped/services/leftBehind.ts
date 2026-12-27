// What Campaign Wrapped keeps about a session when one of its saved chronicles
// is deleted: another chronicle of the same session takes it over, and nothing
// is left for one that is gone.

import { promises as fs } from 'node:fs'
import { factsOf } from '../../../../shared/wrapped/tally.js'
import { factsFile, foundFile, inTurn, nameOf, readFactsFile, readFound, readFacts, readFoundFile, removeWithCopies, replace, sessionsOf, wholeLibrary } from './campaignSessions.js'

const isThere = (file: string) => fs.access(file).then(() => true, () => false)

export async function handOver(id: string): Promise<() => Promise<void>> {
  // Most sessions have neither, and their delete waits for nothing here.
  if (!(await Promise.all([factsFile(id), foundFile(id)].map(isThere))).includes(true)) return async () => {}
  await inTurn(async () => {
    const library = await wholeLibrary()
    const chronicle = library.chronicles.find((c) => c.id === id)
    const copies = (chronicle && sessionsOf(library, nameOf(chronicle, library)).find((s) => s.copies.includes(id))?.copies) ?? []
    const facts = await readFacts(copies)
    const found = (await readFound([id])).get(id)
    // All of them: another may be on its way out too.
    for (const heir of copies.filter((copy) => copy !== id)) {
      if (facts.has(id)) await replace(factsFile(heir), (await readFactsFile(heir)).state, { version: 1, savedAt: new Date().toISOString(), ...factsOf(copies, facts) })
      // The newest reading may be the one that is going.
      const theirs = await readFoundFile(heir)
      if (found && !(theirs.state === 'ok' && theirs.value.savedAt >= found.savedAt)) await replace(foundFile(heir), theirs.state, found)
    }
  })
  return () => inTurn(async () => {
    for (const file of [factsFile(id), foundFile(id)]) await removeWithCopies(file)
  })
}
