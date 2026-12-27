// Every finished chronicle as Word documents, the full one and the short one,
// kept in Tomes' own storage for the backup folder. They are made from the
// saved chronicle, so a restore leaves them out, and one is made again only when
// the chronicle, or what may be in it, has changed.

import { createHash } from 'node:crypto'
import { promises as fs } from 'node:fs'
import path from 'node:path'
import { readable, readyToShare } from '../../../../shared/engine/pipeline/readyToShare.js'
import { hasCondensedVersion, type CondenseOutput, type ExtrasOutput } from '../../../../shared/engine/pipeline/types.js'
import { dataDir, writeFileAtomic } from '../../../platform/appData.js'
import { readAllChronicles, renderChronicleDocx, type SavedChronicle } from '../../library/index.js'
import { readSettings } from '../../maintenance/index.js'
import { throwIfDiskFull } from './files.js'

/** Raise it when the documents come to look different. */
const LOOK = 1
/** Which version of the chronicle they were made from. Hidden, so not copied. */
const MADE_FROM = '.made-from'
const NAMES = { full: 'Full chronicle.docx', condensed: 'Short chronicle.docx' } as const

export const wordCopiesDir = (): string => path.join(dataDir(), 'word-copies')

async function makeOne(c: SavedChronicle, playerNames: boolean): Promise<void> {
  const dir = path.join(wordCopiesDir(), c.id)
  const { extras, condensed } = readable(c as { extras?: ExtrasOutput; condensed?: CondenseOutput })
  const { campaign, sessionNumber, createdAt } = c
  const session = { campaign: campaign ?? '', sessionNumber: Number(sessionNumber) || 0, savedOn: createdAt?.slice(0, 10), ...readyToShare({ chronicle: c.chronicle, extras, condensed }, { playerNames, transcript: c.groundedTranscript }) }
  const from = createHash('sha256').update(JSON.stringify([LOOK, session])).digest('hex')
  if ((await fs.readFile(path.join(dir, MADE_FROM), 'utf8').catch(() => '')) === from) return
  await fs.mkdir(dir, { recursive: true })
  for (const mode of ['full', 'condensed'] as const) {
    const file = path.join(dir, NAMES[mode])
    if (mode === 'full' || hasCondensedVersion(session.condensed)) await writeFileAtomic(file, await renderChronicleDocx({ ...session, mode }))
    else await fs.rm(file, { force: true })
  }
  await writeFileAtomic(path.join(dir, MADE_FROM), from)
}

export async function makeWordCopies(): Promise<void> {
  const [chronicles, { sharePlayerNames }] = await Promise.all([readAllChronicles(), readSettings()])
  for (const c of chronicles) {
    if (typeof c.chronicle !== 'string' || !c.chronicle.trim() || !/^[\w-]+$/.test(c.id)) continue
    await makeOne(c, sharePlayerNames).catch((err: Error) => {
      throwIfDiskFull(err)
      console.error(`[backup] could not make a chronicle's Word documents: ${err.message}`)
    })
  }
  const kept = new Set(chronicles.map((c) => c.id))
  for (const name of await fs.readdir(wordCopiesDir()).catch(() => [])) if (!kept.has(name)) await fs.rm(path.join(wordCopiesDir(), name), { recursive: true, force: true })
}
