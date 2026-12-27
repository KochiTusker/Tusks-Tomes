// Made-up computers for the backup's tests: each has its own storage under one
// temporary folder, and they back up to the same `drive`.

import { createHash } from 'node:crypto'
import { promises as fs, readFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, vi } from 'vitest'
import { backUp, type BackupDone, type BackupRun, type PlaceMemory } from '../features/backup/services/backUp.js'
import { BackupStop } from '../features/backup/services/files.js'
import { takeIfUntouched } from '../features/backup/services/merge.js'
import { carryOnFrom, listPoints, previewRestore, restore, type RestoreRun } from '../features/backup/services/restore.js'
import type { BackupPlace, BackupSource } from '../features/backup/services/sources.js'

let work: string
export const PC_A = 'aaaaaaaa-0000-4000-8000-000000000001'
export const PC_C = 'cccccccc-0000-4000-8000-000000000003'
export const PC_B = 'bbbbbbbb-0000-4000-8000-000000000002'

beforeEach(async () => {
  work = await fs.mkdtemp(path.join(os.tmpdir(), 'backup-test-'))
})
afterEach(async () => {
  vi.restoreAllMocks()
  await fs.rm(work, { recursive: true, force: true })
})

export const at = (...parts: string[]) => path.join(work, ...parts)

export async function write(file: string, text: string): Promise<void> {
  await fs.mkdir(path.dirname(file), { recursive: true })
  await fs.writeFile(file, text)
}

export const read = (file: string) => fs.readFile(file, 'utf8')
export const exists = (file: string) => fs.access(file).then(() => true, () => false)

/** Every file below a folder with its checksum. */
export async function tree(dir: string): Promise<Record<string, string>> {
  const out: Record<string, string> = {}
  for (const e of await fs.readdir(dir, { recursive: true, withFileTypes: true }).catch(() => [])) {
    if (!e.isFile()) continue
    const file = path.join(e.parentPath, e.name)
    out[path.relative(dir, file)] = createHash('sha256').update(await fs.readFile(file)).digest('hex')
  }
  return out
}

/** One computer: its own storage in `<work>/<name>`, backing up to `drive`. */
export function computer(name: string, installId: string) {
  const place: BackupPlace = {
    id: 'main',
    name: 'Test',
    kind: 'main',
    root: at('drive'),
    sources: [
      { key: 'Recordings', name: 'your recordings', kind: 'folder', live: at(name, 'recordings'), item: (rel) => rel.split('/')[0] },
      { key: '.app/library', name: 'your chronicles', kind: 'folder', live: at(name, 'library') },
      {
        key: '.app/settings.json',
        name: 'your settings',
        at: `.app/computers/${installId}/settings.json`,
        kind: 'file',
        live: at(name, 'settings.json'),
        merge: takeIfUntouched(() => ({ theme: 'default' })),
      },
    ] satisfies BackupSource[],
  }
  const as = { app: 'tomes', appName: 'Tomes', appVersion: '2.10.0', installId }
  let memory: PlaceMemory | null = null
  let problem: BackupStop | null = null
  return {
    place,
    as,
    file: (...parts: string[]) => at(name, ...parts),
    async backUp(more: Partial<BackupRun> = {}): Promise<BackupDone['result']> {
      const done = await backUp({ place, as, memory, ...more })
      memory = done.memory
      problem = done.problem ?? null
      return done.result
    },
    memory: () => memory,
    /** What the last backup finished without. */
    problem: () => problem,
    /** Its notes say this was its last backup. */
    remember: (record: string) =>
      void (memory = { folderId: JSON.parse(readFileSync(at('drive', 'campaign-folder.json'), 'utf8')).id, record }),
    points: () => listPoints(place, as),
    async restoreRun(more: Partial<RestoreRun> = {}): Promise<RestoreRun> {
      return { place, as, record: (await listPoints(place, as))[0].record, earlierDir: at(name, 'earlier'), ...more }
    },
    async bringBack(more: Partial<RestoreRun> = {}) {
      const run = await this.restoreRun(more)
      const preview = await previewRestore(run)
      const result = await restore({ ...run, token: preview.token })
      return { preview, result, carryOn: async () => void (memory = await carryOnFrom(run, memory, result)) }
    },
  }
}

export async function used(name = 'a', id = PC_A) {
  const pc = computer(name, id)
  await fs.mkdir(at('drive'), { recursive: true })
  await write(pc.file('recordings', 's1', 'manifest.json'), '{"s":1}')
  await write(pc.file('recordings', 's1', 'audio', 'u1', 'track.flac'), 'x'.repeat(5000))
  await write(pc.file('recordings', 's2', 'manifest.json'), '{"s":2}')
  await write(pc.file('library', 'one.json'), '{"id":"one"}')
  await write(pc.file('settings.json'), '{"theme":"dark"}')
  return pc
}

export const stopCode = async (p: Promise<unknown>) =>
  p.then(
    () => 'finished',
    (err) => (err instanceof BackupStop ? err.code : `threw ${(err as Error).message}`),
  )
