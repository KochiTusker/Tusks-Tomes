// When a backup starts by itself, and when the status calls it overdue.

import { promises as fs } from 'node:fs'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createBackupService, type BackupApp } from './service.js'
import type { BackupPlace } from './sources.js'
import { at, computer, PC_A, PC_B, PC_C, read, used, write } from '../../../testing/backupComputer.js'

const MINUTE = 60_000
const HOUR = 60 * MINUTE

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setInterval', 'setTimeout', 'clearInterval', 'clearTimeout', 'Date'] })
  vi.spyOn(console, 'log').mockImplementation(() => {})
})
afterEach(() => {
  vi.useRealTimers()
})

/** An install that keeps everything in its own storage, with the folder named for the copy. */
const insideWith = (copyFolder: string) => () => ({ copyFolder, notesFolder: '', outputFolder: '', savedFolder: '', startLine: '' })

function serviceOf(pc: ReturnType<typeof computer>, spare: BackupPlace | null = null, inside: BackupApp['inside'] = () => null) {
  return createBackupService({
    app: 'tomes',
    appName: 'Tomes',
    appVersion: () => '1.0.0',
    stateFile: () => at('backup.json'),
    earlierDir: () => at('earlier'),
    places: async () => ({ main: [pc.place], spare, sameFolder: false }),
    leftOut: [],
    inside,
  })
}

/** The file system answers in real time, whatever the made-up clock says. */
async function settle(service: ReturnType<typeof serviceOf>) {
  for (let quiet = 0; quiet < 20; ) {
    await new Promise((resolve) => setImmediate(resolve))
    quiet = (await service.status()).running ? 0 : quiet + 1
  }
  return service.status()
}
const wait = async (service: ReturnType<typeof serviceOf>, ms: number) => {
  vi.advanceTimersByTime(ms)
  return settle(service)
}
const state = async () => JSON.parse(await read(at('backup.json'))) as { lastFinishedAt: string }

/** Save a file, dated by the made-up clock. */
async function save(file: string, text: string) {
  await write(file, text)
  await fs.utimes(file, new Date(), new Date())
}

describe('backing up by itself', () => {
  it('never starts before the first "Back up now"', async () => {
    const service = serviceOf(await used())
    service.watch()
    expect(await wait(service, 30 * HOUR)).toMatchObject({ on: false, overdue: false })
    expect(await fs.readdir(at('drive'))).toEqual([])
  })

  it('starts once a folder is named for the copy, and remembers which when it is gone', async () => {
    const pc = await used()
    const none = serviceOf(pc, null, insideWith(''))
    none.watch()
    expect(await wait(none, 30 * HOUR)).toMatchObject({ on: false, inside: { copyFolder: '', copyFolderBefore: '' } })

    const named = serviceOf(pc, null, insideWith('D:\\Drive\\Tomes'))
    named.watch()
    const done = await wait(named, 2 * MINUTE)
    expect(done).toMatchObject({ on: true, overdue: false, problem: null })
    expect(done.lastFinishedAt).not.toBeNull()

    expect((await serviceOf(pc, null, insideWith('')).status()).inside).toMatchObject({ copyFolder: '', copyFolderBefore: 'D:\\Drive\\Tomes' })
  })

  it('waits until finished work has been left alone, and no longer than a day and two hours', async () => {
    const pc = await used()
    const service = serviceOf(pc)
    service.startBackup({}, false)
    const first = (await settle(service)).lastFinishedAt!
    service.watch()

    vi.advanceTimersByTime(8 * MINUTE)
    await settle(service)
    await save(pc.file('library', 'two.json'), '2')
    expect((await wait(service, 2 * MINUTE)).lastFinishedAt).toBe(first)
    const second = (await wait(service, 10 * MINUTE)).lastFinishedAt!
    expect(second > first).toBe(true)

    // Someone who never stops working still gets one.
    const busy = async (ms: number) => {
      vi.setSystemTime(Date.now() + ms)
      await save(pc.file('library', 'busy.json'), 'being written')
      vi.advanceTimersByTime(8 * MINUTE)
      await save(pc.file('library', 'busy.json'), `${ms}`)
      return (await wait(service, 2 * MINUTE)).lastFinishedAt!
    }
    expect(await busy(25 * HOUR)).toBe(second)
    expect((await busy(HOUR)) > second).toBe(true)
  })

  it('is overdue only once it was looked at, and a date ahead of the clock counts as none', async () => {
    const pc = await used()
    const service = serviceOf(pc)
    service.startBackup({}, false)
    await settle(service)

    vi.setSystemTime(Date.now() + 100 * HOUR)
    const restarted = serviceOf(pc)
    expect(await restarted.status()).toMatchObject({ overdue: false })
    restarted.watch()
    // The first look backs up, a minute after the start.
    expect(await wait(restarted, MINUTE)).toMatchObject({ overdue: false, problem: null })

    await write(at('backup.json'), JSON.stringify({ ...(await state()), lastFinishedAt: new Date(Date.now() + 100 * HOUR).toISOString() }))
    await wait(restarted, 10 * MINUTE)
    expect(Date.parse((await state()).lastFinishedAt)).toBeLessThanOrEqual(Date.now())
  })

  it('a first backup that stopped part way remembers which folder it was', async () => {
    const pc = await used()
    const service = serviceOf(pc)
    const full = vi.spyOn(fs, 'statfs').mockResolvedValue({ bavail: 1, bsize: 100, blocks: 10 } as never)
    service.startBackup({}, false)
    expect(await settle(service)).toMatchObject({ on: true, problem: { code: 'disk-full' } })
    full.mockRestore()
    // The empty folder Docker shows when the drive is missing.
    await fs.rename(at('drive'), at('unplugged'))
    await fs.mkdir(at('drive'))
    service.startBackup({}, false)
    expect(await settle(service)).toMatchObject({ lastFinishedAt: null, problem: { code: 'unmarked-folder' } })
    expect(await fs.readdir(at('drive'))).toEqual([])
    // Another folder that is somebody's.
    await write(at('drive', 'campaign-folder.json'), JSON.stringify({ id: 'other', name: '', kind: 'main', layoutVersion: 1 }))
    service.startBackup({}, false)
    expect((await settle(service)).problem?.code).toBe('other-folder')
  })

  it('what an earlier press ended in never hides what has happened since', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'setTimeout', 'Date'] })
    const service = serviceOf(await used())
    service.watch()
    service.startBackup({}, false)
    expect((await settle(service)).outcome).toMatchObject({ backup: { added: 5 } })
    await fs.rename(at('drive'), at('unplugged'))
    expect(await wait(service, 27 * HOUR)).toMatchObject({ outcome: null, overdue: true, problem: { code: 'unreachable' } })
  })

  it('goes on from the newest of two backups brought back one after the other', async () => {
    const pc = await used()
    await pc.backUp()
    await write(pc.file('library', 'later.json'), 'later')
    await pc.backUp()
    const service = serviceOf(computer('b', PC_B))
    for (const { record } of (await service.points()).reverse()) {
      service.startPreview({ place: 'main', record })
      const { token } = (await settle(service)).outcome!.preview!
      service.startRestore({ place: 'main', record, token })
      expect((await settle(service)).outcome!.problem).toBeUndefined()
    }
    service.startBackup({}, false)
    expect((await settle(service)).outcome).toMatchObject({ backup: { removedInApp: 0 } })
  })

  /** Bring back one backup through the service, as the card does. */
  async function bringBack(service: ReturnType<typeof serviceOf>, record: string) {
    service.startPreview({ place: 'main', record })
    const { token } = (await settle(service)).outcome!.preview!
    service.startRestore({ place: 'main', record, token })
    return (await settle(service)).outcome!.restore!
  }

  it('goes on without asking after joining what another computer changed', async () => {
    const joining = (pc: ReturnType<typeof computer>) => {
      const merge = () => (here: unknown, backup: unknown) => ({ document: { ...(here as object), ...(backup as object) }, keptOurs: false })
      pc.place.sources[0] = { ...pc.place.sources[0], mergeFile: merge }
      return pc
    }
    const [a, b] = [serviceOf(joining(await used())), joining(computer('b', PC_B))]
    a.startBackup({}, false)
    await settle(a)
    await b.bringBack()
    b.remember((await b.points())[0].record)
    await write(b.file('recordings', 's1', 'manifest.json'), '{"s":1,"more":"tracks"}')
    await b.backUp()
    await bringBack(a, (await a.points())[0].record)
    a.startBackup({}, false)
    expect((await settle(a)).outcome?.problem).toBeUndefined()
  })

  it('asks before it puts its own version over one that could not be saved beside it', async () => {
    const b = await used('b', PC_B)
    await write(b.file('recordings', 's2', 'manifest.json'), '{"s":"theirs"}')
    await b.backUp()
    const theirs = at('drive', 'Recordings', 's2', 'manifest.json')
    await fs.rename(theirs, at('still-syncing'))
    const service = serviceOf(await used())
    const result = await bringBack(service, (await service.points())[0].record)
    expect(result.stillDifferent).toEqual(['Recordings/s2/manifest.json'])
    await fs.rename(at('still-syncing'), theirs)
    service.startBackup({}, false)
    expect((await settle(service)).outcome?.problem?.code).toBe('other-backup')
    expect(await read(theirs)).toBe('{"s":"theirs"}')
  })

  it('keeps a file owed from one backup after bringing back a later one without it', async () => {
    const b = await used('b', PC_B)
    await b.backUp()
    const c = computer('c', PC_C)
    await write(c.file('library', 'theirs.json'), 'theirs')
    await c.backUp({ consent: { join: true } })
    const s2 = at('drive', 'Recordings', 's2')
    await fs.rename(s2, at('still-syncing'))
    const service = serviceOf(computer('new', PC_A))
    const [newest, older] = await service.points()
    expect((await bringBack(service, older.record)).notBack).toEqual(['Recordings/s2/manifest.json'])
    await bringBack(service, newest.record)
    await fs.rename(at('still-syncing'), s2)
    service.startBackup({}, false)
    expect((await settle(service)).outcome?.problem).toBeUndefined()
    const { preview } = await computer('later', 'dddddddd-0000-4000-8000-000000000004').bringBack()
    expect(preview).toMatchObject({ new: 6, damaged: [], removedInApp: 0 })
  })

  it('carries on from what was brought back when the backup it remembers has gone', async () => {
    const pc = await used()
    const service = serviceOf(pc)
    await (await used('b', PC_B)).backUp()
    service.startBackup({}, false)
    await settle(service)
    const [mine, theirs] = await service.points()
    await fs.rm(at('drive', ...mine.record.split('/')))
    await write(at('drive', '.app', 'library', 'x.json'), 'x')
    await bringBack(service, theirs.record)
    service.startBackup({}, false)
    expect((await settle(service)).outcome?.problem).toBeUndefined()
  })

  it('stays on when only the second copy was stopped', async () => {
    const pc = await used()
    const service = serviceOf(pc, { ...pc.place, id: 'spare', root: at('spare'), sources: pc.place.sources.slice(0, 1) })
    const real = fs.mkdir
    vi.spyOn(fs, 'mkdir').mockImplementation((async (dir: string, o: never) => {
      if (dir === at('spare')) service.stop()
      return real(dir, o)
    }) as never)
    service.startBackup({}, false)
    expect(await settle(service)).toMatchObject({ on: true, lastFinishedAt: expect.any(String), outcome: { problem: { code: 'stopped' } } })
  })

  it('goes on with the second copy after it was cut off', async () => {
    const pc = await used()
    const spare = { ...pc.place, id: 'spare', root: at('spare'), sources: pc.place.sources.slice(0, 1) }
    const real = fs.mkdir
    const cutOff = vi.spyOn(fs, 'mkdir').mockImplementation((async (dir: string, o: never) => {
      // The power goes: nothing after this is written.
      if (dir === at('spare')) return new Promise(() => {})
      return real(dir, o)
    }) as never)
    const before = serviceOf(pc, spare)
    before.startBackup({}, false)
    while (!cutOff.mock.calls.some(([dir]) => dir === at('spare'))) await new Promise((resolve) => setImmediate(resolve))
    expect((await state()).lastFinishedAt).not.toBeNull()
    cutOff.mockRestore()
    // As its next start finds it, once nobody holds it.
    await fs.rm(at('backup.json.lock'))
    const service = serviceOf(pc, spare)
    service.watch()
    await wait(service, 2 * MINUTE)
    expect(await fs.readdir(at('spare', 'Recordings'))).toContain('s1')
    const { lastFinishedAt } = await service.status()
    expect((await wait(service, 2 * HOUR)).lastFinishedAt).toBe(lastFinishedAt)
  })

  it('names a lost file also when the second copy has no room', async () => {
    const pc = await used()
    const service = serviceOf(pc, { ...pc.place, id: 'spare', root: at('spare'), sources: pc.place.sources.slice(0, 1) })
    service.startBackup({}, false)
    await settle(service)
    await fs.rm(pc.file('settings.json'))
    await fs.rm(at('drive', '.app', 'computers', PC_A, 'settings.json'))
    await write(pc.file('recordings', 's3', 'manifest.json'), '3')
    const real = fs.statfs
    vi.spyOn(fs, 'statfs').mockImplementation((async (dir: string) => (dir === at('spare') ? { bavail: 0, bsize: 1, blocks: 10 } : real(dir))) as never)
    service.startBackup({}, false)
    const { problem, outcome } = await settle(service)
    expect(problem).toMatchObject({ code: 'disk-full', files: ['.app/settings.json'], message: expect.stringMatching(/second copy.*no good copy/) })
    expect(outcome?.problem).toEqual(problem)
  })

  it('after only a part was brought back, nothing counts as deleted', async () => {
    await (await used()).backUp()
    const late = at('drive', 'Recordings', 's2')
    await fs.rename(late, at('still-syncing'))
    const b = computer('b', PC_B)
    const service = serviceOf(b)
    const [{ record }] = await service.points()
    service.startPreview({ place: 'main', record })
    const { token, damaged } = (await settle(service)).outcome!.preview!
    expect(damaged).toHaveLength(1)
    service.startRestore({ place: 'main', record, token })
    expect((await settle(service)).outcome!.restore).toMatchObject({ added: 4, notBack: ['Recordings/s2/manifest.json'] })
    await fs.rename(at('still-syncing'), late)
    service.startBackup({}, false)
    expect((await settle(service)).outcome).toMatchObject({ backup: { removedInApp: 0 } })
    const c = computer('c', PC_C)
    const { preview } = await c.bringBack()
    expect(preview).toMatchObject({ new: 5, damaged: [], removedInApp: 0 })
    // Once it is back, deleting it is deleting it.
    await write(b.file('recordings', 's2', 'manifest.json'), '{"s":2}')
    service.startBackup({}, false)
    await settle(service)
    await fs.rm(b.file('recordings', 's2'), { recursive: true })
    service.startBackup({}, false)
    expect((await settle(service)).outcome).toMatchObject({ backup: { removedInApp: 1 } })
  })

  it("reports a gap in the app's own second copy, and makes a new one when it was deleted", async () => {
    const pc = await used()
    const own: BackupPlace = { ...pc.place, id: 'spare', root: at('spare'), sources: pc.place.sources.slice(0, 1) }
    const service = serviceOf(pc, own)
    const back = async () => {
      service.startBackup({}, false)
      return settle(service)
    }
    expect((await back()).problem).toBeNull()
    await fs.symlink(at('nowhere'), pc.file('recordings', 'broken'))
    vi.spyOn(console, 'error').mockImplementation(() => {})
    expect((await back()).problem?.code).toBe('incomplete')
    await fs.rm(pc.file('recordings', 'broken'))

    await fs.rm(at('spare'), { recursive: true })
    const real = fs.statfs
    const full = vi.spyOn(fs, 'statfs').mockImplementation((async (dir: string) => (dir === at('spare') ? { bavail: 1, bsize: 1, blocks: 10 } : real(dir))) as never)
    expect((await back()).problem?.code).toBe('disk-full')
    full.mockRestore()
    expect((await back()).problem).toBeNull()
    expect(await fs.readdir(at('spare', 'Recordings'))).toContain('s1')
  })

  it('goes on from what was brought back after a first backup that was refused room', async () => {
    await (await used()).backUp()
    const b = computer('b', PC_B)
    await write(b.file('library', 'mine.json'), 'mine')
    const service = serviceOf(b)
    const full = vi.spyOn(fs, 'statfs').mockResolvedValue({ bavail: 1, bsize: 1, blocks: 10 } as never)
    service.startBackup({ join: true }, false)
    expect((await settle(service)).problem?.code).toBe('disk-full')
    full.mockRestore()
    const [{ record }] = await service.points()
    service.startPreview({ place: 'main', record })
    const { token } = (await settle(service)).outcome!.preview!
    service.startRestore({ place: 'main', record, token })
    await settle(service)
    service.startBackup({}, false)
    expect((await settle(service)).outcome).toMatchObject({ backup: { removedInApp: 0 } })
  })

  it('stays on, and says what is missing, when all but one file was copied', async () => {
    const pc = await used()
    await fs.symlink(at('nowhere'), pc.file('library', 'broken'))
    const service = serviceOf(pc)
    service.startBackup({}, false)
    const status = await settle(service)
    expect(status).toMatchObject({ on: true, overdue: true, lastFinishedAt: null, problem: { code: 'incomplete', files: ['.app/library/broken'] } })
    expect(status.outcome).toMatchObject({ backup: { added: 5 }, problem: { code: 'incomplete' } })
  })

  it('tries again an hour after a problem, which the status shows until then', async () => {
    const pc = await used()
    const service = serviceOf(pc)
    service.startBackup({}, false)
    await settle(service)
    service.watch()
    await fs.rename(at('drive'), at('unplugged'))
    expect(await wait(service, 27 * HOUR)).toMatchObject({ overdue: true, problem: { code: 'unreachable' } })
    await fs.rename(at('unplugged'), at('drive'))
    expect(await wait(service, 30 * MINUTE)).toMatchObject({ problem: { code: 'unreachable' } })
    expect(await wait(service, 40 * MINUTE)).toMatchObject({ overdue: false, problem: null })
  })
})
