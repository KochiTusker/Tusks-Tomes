// What must not lose work: folders that go away, apps that are empty, two
// computers at once, files other programs hold, and edited backups.

import { promises as fs, mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { hasTwin } from './backUp.js'
import { FolderWriter } from './folderWriter.js'
import { hashFile, moveIfFree, readVersion } from './files.js'
import { takeLock } from './lock.js'
import { mergeSession } from './merge.js'
import { previewRestore, restore } from './restore.js'
import { at, computer, exists, PC_A, PC_B, read, stopCode, tree, used, write } from '../../../testing/backupComputer.js'

const heldOnce = (code: string) => Object.assign(new Error('held'), { code })

describe('work that seems to have gone', () => {
  it('stops for the only recording', async () => {
    const pc = await used()
    await fs.rm(pc.file('recordings', 's2'), { recursive: true })
    await pc.backUp()
    await fs.rm(pc.file('recordings', 's1'), { recursive: true })
    expect(await stopCode(pc.backUp())).toBe('many-gone')
  })

  it('counts the files of one campaign, not the campaign', async () => {
    const pc = await used()
    for (let i = 0; i < 6; i++) await write(pc.file('library', 'Campaign-Alpha', `${i}.docx`), `${i}`)
    await pc.backUp()
    for (let i = 0; i < 4; i++) await fs.rm(pc.file('library', 'Campaign-Alpha', `${i}.docx`))
    const stop = await pc.backUp().catch((e: Error) => e)
    expect(stop).toMatchObject({ code: 'many-gone', message: expect.stringContaining('4 of the 7 in your chronicles') })
  })

  it('counts a session whose audio has gone although its notes are there', async () => {
    const pc = await used()
    await pc.backUp()
    await fs.rm(pc.file('recordings', 's2'), { recursive: true })
    await fs.rm(pc.file('recordings', 's1', 'audio'), { recursive: true })
    expect(await stopCode(pc.backUp())).toBe('many-gone')
  })

  it('does not stop for paused runs, which the app itself removes', async () => {
    const pc = await used()
    pc.place.sources.push({ key: '.app/runs', name: 'your paused runs', kind: 'folder', live: pc.file('runs'), comesAndGoes: true })
    await write(pc.file('runs', '1.json'), '1')
    await write(pc.file('runs', '2.json'), '2')
    await pc.backUp()
    await fs.rm(pc.file('runs'), { recursive: true })
    // Nobody deleted those, so they aren't counted as kept for them.
    expect(await pc.backUp()).toMatchObject({ removedInApp: 0 })
  })

  it('does not count a file as kept when it went from the backup folder too', async () => {
    const pc = await used()
    const finished = at('drive', 'Sessions')
    pc.place.sources.push({ key: 'Sessions', name: 'your session documents', kind: 'folder', live: finished })
    for (const n of [1, 2, 3]) await write(path.join(finished, `${n}.docx`), `${n}`)
    await pc.backUp()
    await fs.rm(path.join(finished, '1.docx'))
    await fs.rm(pc.file('recordings', 's2', 'manifest.json'))
    await write(pc.file('recordings', 's2', 'other.json'), '{"more":true}')
    expect(await pc.backUp()).toMatchObject({ removedInApp: 1 })
  })

  it('stops when the folder it was in is not in use now', async () => {
    const pc = await used()
    await pc.backUp()
    pc.place.sources.splice(1, 1)
    expect(await stopCode(pc.backUp())).toBe('many-gone')
    expect(await pc.backUp({ consent: { manyGone: true } })).toMatchObject({ removedInApp: 1 })
  })

  it('stops when the drive with the work goes away part way, whatever was agreed', async () => {
    const pc = await used()
    pc.place.needs = [{ dir: pc.file('recordings'), holds: 'your recordings' }]
    await pc.backUp()
    const record = (await pc.points())[0].record
    await write(pc.file('library', 'new.json'), 'new')
    const unplug = () => void fs.rename(pc.file('recordings'), pc.file('unplugged'))
    expect(await stopCode(pc.backUp({ consent: { manyGone: true }, thorough: true, onProgress: once(unplug) }))).toBe('unreachable')
    expect((await pc.points()).map((p) => p.record)).toEqual([record])
    expect(await stopCode(pc.backUp())).toBe('unreachable')
  })

  it('stops when files come and go while they are copied', async () => {
    const pc = await used()
    await pc.backUp()
    const lost = pc.file('recordings', 's2', 'manifest.json')
    const real = fs.stat
    // Listed, gone when its turn came, and there again at the end.
    let looks = 0
    vi.spyOn(fs, 'stat').mockImplementation((async (file: string) => {
      if (file === lost && ++looks === 2) throw heldOnce('ENOENT')
      return real(file)
    }) as never)
    const realLstat = fs.lstat
    let lstats = 0
    vi.spyOn(fs, 'lstat').mockImplementation((async (file: string) => {
      if (file === lost && ++lstats === 1) throw heldOnce('ENOENT')
      return realLstat(file)
    }) as never)
    expect(await stopCode(pc.backUp({ thorough: true }))).toBe('incomplete')
    expect(await pc.points()).toHaveLength(1)
  })

  it('keeps a settings file that vanished as part of the newest backup', async () => {
    const pc = await used()
    await pc.backUp()
    await fs.rm(pc.file('settings.json'))
    await write(pc.file('library', 'two.json'), '2')
    await pc.backUp()
    await computer('b', PC_B).bringBack()
    expect(await read(at('b', 'settings.json'))).toBe('{"theme":"dark"}')
  })
})

/** Run `work` at the first call only. */
const once = (work: () => void) => {
  let done = false
  return () => {
    if (!done) work()
    done = true
  }
}

describe('a file that will not be copied', () => {
  it('does not keep the rest out, and its earlier version stays in the newest backup', async () => {
    const pc = await used()
    await write(pc.file('library', 'closed', 'in.json'), 'kept before')
    await pc.backUp()
    const real = fs.readdir
    vi.spyOn(fs, 'readdir').mockImplementation((async (dir: string, how: never) => {
      if (dir === pc.file('library', 'closed')) throw heldOnce('EACCES')
      return real(dir, how)
    }) as never)
    await write(pc.file('recordings', 's3', 'manifest.json'), '{"s":3}')
    expect(await pc.backUp()).toMatchObject({ added: 1, removedInApp: 0 })
    expect(pc.problem()).toMatchObject({ code: 'incomplete', files: ['.app/library/closed'] })
    vi.restoreAllMocks()
    const b = computer('b', PC_B)
    const { preview } = await b.bringBack()
    expect(preview.notInBackup).toEqual(['.app/library/closed'])
    expect(await read(b.file('library', 'closed', 'in.json'))).toBe('kept before')
    await pc.backUp()
    expect(pc.problem()).toBeNull()
  })

  it('finds a way round a file with the name a folder needs, and round a very long name', async () => {
    const pc = await used()
    await write(pc.file('library', 'Notes'), 'a file')
    const long = `${'n'.repeat(249)}.json`
    await write(pc.file('library', long), 'long')
    await pc.backUp()
    await fs.rm(pc.file('library', 'Notes'))
    await write(pc.file('library', 'Notes', 'n.md'), 'now a folder')
    await pc.backUp()
    expect(pc.problem()).toBeNull()
    expect(await read(at('drive', '.app', 'library', 'Notes'))).toBe('a file')
    await computer('b', PC_B).bringBack()
    expect(await tree(at('b'))).toEqual(await tree(at('a')))
    expect(await pc.backUp()).toMatchObject({ added: 0, replaced: 0 })
  })

  it('one that will not open here stays, and the backup version comes beside it', async () => {
    await (await used()).backUp()
    const b = computer('b', PC_B)
    await write(b.file('library', 'one.json'), 'closed')
    const real = fs.open
    vi.spyOn(fs, 'open').mockImplementation((async (file: string, ...how: never[]) => {
      if (file === b.file('library', 'one.json')) throw heldOnce('EACCES')
      return real(file, ...how)
    }) as never)
    const { preview, result } = await b.bringBack()
    expect([preview.closedHere, result.keptBoth]).toEqual([['.app/library/one.json'], 1])
  })
})

describe('work the newest backup would lack', () => {
  it('takes along what was saved while it was copying', async () => {
    const pc = await used()
    await write(pc.file('recordings', 's0', 'manifest.json'), '{}')
    let saved = false
    await pc.backUp({
      onProgress: () => {
        if (saved) return
        saved = true
        mkdirSync(pc.file('recordings', 's0', 'audio'))
        writeFileSync(pc.file('recordings', 's0', 'audio', 'part-two.flac'), 'late')
      },
    })
    expect(pc.problem()).toBeNull()
    expect(await read(at('drive', 'Recordings', 's0', 'audio', 'part-two.flac'))).toBe('late')
    const { preview } = await computer('b', PC_B).bringBack()
    expect(preview.new).toBe(7)
  })

  it('names a file that could not be brought back, in a folder that never had it: aloud once, in every record', async () => {
    const pc = await used()
    const key = 'Recordings/s1/audio/u1/track.flac'
    await fs.rm(pc.file('recordings', 's1', 'audio', 'u1', 'track.flac'))
    const memory = { folderId: 'another', record: null, owed: [key] }
    await pc.backUp({ memory, consent: { newFolder: true } })
    expect(pc.problem()).toMatchObject({ code: 'incomplete', files: [key] })
    expect(pc.memory()?.owed).toEqual([key])
    expect((await previewRestore(await pc.restoreRun())).notInBackup).toEqual([key])
    await pc.backUp()
    expect(pc.problem()).toBeNull()
    expect((await previewRestore(await pc.restoreRun())).notInBackup).toEqual([key])
    await write(pc.file('recordings', 's1', 'audio', 'u1', 'track.flac'), 'found')
    await pc.backUp()
    expect((await previewRestore(await pc.restoreRun())).notInBackup).toEqual([])
  })

  it('a part added on another computer belongs to its session here, and in the next backup', async () => {
    const withSessions = (name: string, id: string) => {
      const pc = computer(name, id)
      pc.place.sources[0] = { ...pc.place.sources[0], mergeFile: (rel) => (rel.endsWith('/manifest.json') ? mergeSession : undefined) }
      return pc
    }
    const session = (...ids: string[]) =>
      JSON.stringify({ sessionId: 's1', participants: ids.map((id, i) => ({ discordUserId: id, utterances: [{ utteranceId: id, startedAtMs: i, endedAtMs: i + 1 }] })) })
    await used()
    const [a, b] = [withSessions('a', PC_A), withSessions('b', PC_B)]
    await write(a.file('recordings', 's1', 'manifest.json'), session('one'))
    await a.backUp()
    await (await b.bringBack()).carryOn()
    await write(b.file('recordings', 's1', 'manifest.json'), session('one', 'two'))
    await write(b.file('recordings', 's1', 'audio', 'two', 'track.flac'), 'two')
    await b.backUp()
    const { preview, result, carryOn } = await a.bringBack()
    expect(preview.joined).toEqual(['your recordings'])
    expect(result).toMatchObject({ added: 2, keptBoth: 0, notBack: [] })
    await carryOn()
    await a.backUp()
    const c = withSessions('c', 'cccccccc-0000-4000-8000-000000000003')
    await c.bringBack()
    expect(JSON.parse(await read(c.file('recordings', 's1', 'manifest.json')))).toEqual(JSON.parse(session('one', 'two')))
  })
})

describe('whose backup is the newest', () => {
  it('a computer with a copied settings folder never puts an older version over a newer one', async () => {
    const a = await used()
    await a.backUp()
    const clone = computer('a2', PC_A)
    await fs.cp(at('a'), at('a2'), { recursive: true, preserveTimestamps: true })
    clone.remember(a.memory()!.record!)
    await write(clone.file('library', 'one.json'), 'edited on the clone')
    await clone.backUp()
    expect(await stopCode(a.backUp())).toBe('other-backup')
    expect(await read(at('drive', '.app', 'library', 'one.json'))).toBe('edited on the clone')
  })

  it('a computer with a copied settings folder is asked, also after bringing back a third computer\'s backup', async () => {
    const b = await used('b', PC_B)
    await b.backUp()
    const p = computer('p', PC_A)
    await (await p.bringBack()).carryOn()
    await write(p.file('library', 'new.json'), 'new work')
    await p.backUp()
    await write(b.file('library', 'two.json'), 'two')
    await b.backUp({ consent: { join: true } })
    const q = computer('q', PC_A)
    await (await q.bringBack()).carryOn()
    expect(await stopCode(q.backUp())).toBe('other-backup')
  })

  it('a computer with a copied settings folder is asked first', async () => {
    const a = await used()
    await a.backUp()
    const clone = computer('a2', PC_A)
    await fs.cp(at('a'), at('a2'), { recursive: true })
    clone.remember(a.memory()!.record!)
    await write(a.file('library', 'six.json'), '6')
    await a.backUp()
    expect(await stopCode(clone.backUp())).toBe('other-backup')
    expect(await hasTwin(clone.place, clone.as, clone.memory()!)).toBe(true)
    // The same installation, stopped before it could remember its last backup.
    a.remember((await a.points())[1].record)
    expect(await a.backUp()).toMatchObject({ added: 0, removedInApp: 0 })
  })

  it('an app that lacks one file, or has other settings, does not take the folder over', async () => {
    const pc = await used()
    await pc.backUp()
    const again = computer('b', PC_B)
    await fs.cp(at('a'), at('b'), { recursive: true })
    await write(again.file('settings.json'), '{"theme":"none"}')
    expect(await stopCode(again.backUp())).toBe('other-backup')
    await write(again.file('settings.json'), '{"theme":"dark"}')
    await fs.rm(again.file('library', 'one.json'))
    expect(await stopCode(again.backUp())).toBe('other-backup')
    // With all of it here, the app was only installed again.
    await write(again.file('library', 'one.json'), '{"id":"one"}')
    expect(await again.backUp()).toMatchObject({ replaced: 0, removedInApp: 0 })
  })

  it('bringing an older backup back does not make it the newest', async () => {
    const pc = await used()
    await pc.backUp()
    await write(pc.file('recordings', 's3', 'manifest.json'), '{"s":3}')
    await pc.backUp()
    const [, older] = await pc.points()
    const b = computer('b', PC_B)
    await b.bringBack({ record: older.record })
    b.remember(older.record)
    expect(await stopCode(b.backUp())).toBe('other-backup')
    await b.bringBack()
    expect(await b.backUp()).toMatchObject({ removedInApp: 0 })
    expect((await b.points())[0].files).toBe(6)
  })

  it('names the computer of each backup and the newest of each', async () => {
    const a = await used()
    const b = computer('b', PC_B)
    await a.backUp()
    await write(b.file('library', 'two.json'), 'b')
    await b.backUp({ consent: { join: true } })
    for (const n of ['x', 'y']) {
      await write(a.file('library', `${n}.json`), n)
      await a.backUp()
    }
    const points = (await a.points()).map((p) => [p.computer, p.newestOfItsComputer])
    expect(points).toEqual([['aaaaaaaa', true], ['aaaaaaaa', false], ['bbbbbbbb', true], ['aaaaaaaa', false]])
  })

  it('a record that will not open stops a backup instead of counting as none', async () => {
    const pc = await used()
    await pc.backUp()
    const real = fs.readFile
    vi.spyOn(fs, 'readFile').mockImplementation((async (file: string, how: never) => {
      if (file.includes('Records')) throw heldOnce('EIO')
      return real(file, how)
    }) as never)
    expect(await stopCode(pc.backUp())).toBe('unreachable')
  })

  it('goes on from the record there is when the last one was deleted', async () => {
    const pc = await used()
    await pc.backUp()
    const first = (await pc.points())[0].record
    await write(pc.file('library', 'two.json'), '2')
    await pc.backUp()
    await fs.rm(at('drive', pc.memory()!.record!))
    await fs.rm(pc.file('library', 'two.json'))
    await pc.backUp()
    expect(pc.memory()!.record).toBe(first)
  })
})

describe('two at once', () => {
  it('two computers adding the same new name both finish, and both files are kept', async () => {
    const a = await used()
    await a.backUp()
    const b = computer('b', PC_B)
    await write(b.file('library', 'b.json'), 'b')
    await b.backUp({ consent: { join: true } })
    for (let round = 0; round < 5; round++) {
      await write(a.file('library', `new-${round}.json`), `a ${round}`)
      await write(b.file('library', `new-${round}.json`), `b ${round}`)
      await Promise.all([a.backUp(), b.backUp()])
    }
    const texts = await Promise.all(Object.keys(await tree(at('drive', '.app', 'library'))).map((n) => read(at('drive', '.app', 'library', n))))
    for (let round = 0; round < 5; round++) expect(texts).toEqual(expect.arrayContaining([`a ${round}`, `b ${round}`]))
  })

  it('a second backup of the same installation waits for the first one', async () => {
    const pc = await used()
    const twin = computer('a', PC_A)
    const results = await Promise.all([stopCode(pc.backUp()), stopCode(twin.backUp())])
    expect(results).toEqual(['finished', 'finished'])
    expect(await pc.points()).toHaveLength(1)
    expect(await exists(at('drive', '.tusks-unfinished'))).toBe(false)
  })

  it('a lock left behind is taken over; one in use is not', async () => {
    await write(at('lock'), 'someone else')
    const unlock = await takeLock(at('lock'), 600)
    await expect(takeLock(at('lock'), 60_000)).rejects.toMatchObject({ code: 'busy' })
    await unlock()
    expect(await exists(at('lock'))).toBe(false)
  }, 10_000)

  it('a working copy that was cut short never gets a name', async () => {
    await write(at('live'), 'the whole file')
    const writer = await FolderWriter.open(at('.'), 'tomes-aaaaaaaa')
    const copy = await writer.stage(at('live'), true)
    await fs.writeFile(copy.staged, 'the wh')
    await expect(writer.putInPlace('kept', copy.staged, copy)).rejects.toThrow('working copy')
    expect(await exists(at('kept'))).toBe(false)
    await writer.close(true)
  })
})

describe('files other programs hold', () => {
  it('tries again after a moment', async () => {
    const pc = await used()
    vi.spyOn(fs, 'unlink').mockRejectedValueOnce(heldOnce('EBUSY')).mockRejectedValueOnce(heldOnce('EPERM'))
    vi.spyOn(fs, 'open').mockRejectedValueOnce(heldOnce('EACCES'))
    expect(await pc.backUp()).toMatchObject({ added: 5 })
  })

  it('gives up on a read that never answers, and stops at once when told to', async () => {
    // An online-only file on a computer without a connection.
    let answer = () => {}
    const read = () => new Promise((resolve) => (answer = () => resolve({ bytesRead: 0 })))
    vi.spyOn(fs, 'open').mockResolvedValue({ read, close: async () => {} } as never)
    const stop = new AbortController()
    setTimeout(() => stop.abort(), 100)
    const started = Date.now()
    expect(await stopCode(hashFile(at('silent'), stop.signal))).toBe('stopped')
    expect(Date.now() - started).toBeLessThan(5_000)
    // Let the read end, as a drive that comes back would.
    answer()
  })

  it('does not wait for every file of a drive that refuses them all', async () => {
    const pc = await used()
    for (let i = 0; i < 30; i++) await write(pc.file('library', `${i}.json`), `${i}`)
    vi.spyOn(fs, 'open').mockRejectedValue(heldOnce('EACCES'))
    const started = Date.now()
    expect(await pc.backUp().catch((e: Error) => e)).toMatchObject({ code: 'incomplete', fileCount: 35 })
    expect(Date.now() - started).toBeLessThan(15_000)
  }, 25_000)

  it('leaves one name behind, not two, when the old one cannot be removed', async () => {
    await write(at('one'), '1')
    const real = fs.unlink
    vi.spyOn(fs, 'unlink').mockImplementation((async (file: string) => (file === at('one') ? Promise.reject(heldOnce('EBUSY')) : real(file))) as never)
    await expect(moveIfFree(at('one'), at('two'))).rejects.toThrow('held')
    expect(await exists(at('two'))).toBe(false)
  })

  it('a working copy that cannot be removed is only litter; a file that must move is not', async () => {
    await write(at('one'), '1')
    vi.spyOn(fs, 'unlink').mockRejectedValue(heldOnce('EBUSY'))
    expect(await moveIfFree(at('one'), at('two'), { ourCopy: true })).toBe(true)
    await expect(moveIfFree(at('one'), at('three'))).rejects.toThrow('held')
  })

  it('gives the size and date that go with the checksum', async () => {
    await write(at('live'), 'before')
    const real = fs.stat
    let looks = 0
    vi.spyOn(fs, 'stat').mockImplementation((async (file: string) => {
      if (++looks === 2) await fs.writeFile(at('live'), 'saved meanwhile')
      return real(file)
    }) as never)
    await expect(readVersion(at('live'))).rejects.toMatchObject({ code: 'ECHANGED' })
  })
})

describe('bringing back from a folder someone may have edited', () => {
  it('never brings back what is never backed up', async () => {
    const pc = await used()
    pc.place.sources[1].skip = (rel) => rel === 'keys'
    await write(pc.file('library', 'keys', 'a.json'), 'planted')
    const { skip } = pc.place.sources[1]
    delete pc.place.sources[1].skip
    await pc.backUp()
    const b = computer('b', PC_B)
    b.place.sources[1].skip = skip
    const { preview } = await b.bringBack()
    expect(preview.new).toBe(5)
    expect(await exists(b.file('library', 'keys'))).toBe(false)
  })

  it('says which files have no folder here, and stops until one is picked', async () => {
    await (await used()).backUp()
    const b = computer('b', PC_B)
    const [recordings] = b.place.sources.splice(0, 1)
    const run = await b.restoreRun()
    const preview = await previewRestore(run)
    expect(preview.noPlace).toBe(3)
    expect(await stopCode(restore({ ...run, token: preview.token }))).toBe('no-folder')
    expect(await exists(at('b'))).toBe(false)
    b.place.sources.unshift(recordings)
    expect(await stopCode(restore({ ...run, token: preview.token }))).toBe('preview-changed')
    await b.bringBack()
    expect(await tree(at('b'))).toEqual(await tree(at('a')))
  })

  it('counts what it adds to among the files to bring back, as the result does', async () => {
    await (await used()).backUp()
    const b = computer('b', PC_B)
    await write(b.file('settings.json'), '{"theme":"default"}')
    const { preview, result } = await b.bringBack()
    expect(preview).toMatchObject({ new: 5, joined: ['your settings'] })
    expect(result.added).toBe(preview.new)
  })

  it('leaves settings that were changed here, and says so', async () => {
    await (await used()).backUp()
    const b = computer('b', PC_B)
    await write(b.file('settings.json'), '{"theme":"mine"}')
    const { preview, result } = await b.bringBack()
    expect([preview.keptOurs, preview.joined, result.keptOurs]).toEqual([['your settings'], [], ['your settings']])
    expect(await read(b.file('settings.json'))).toBe('{"theme":"mine"}')
  })
})

describe('what a restore could not do', () => {
  /** Two computers with a list both add to; the first one's is in the backup. */
  const withList = async (name: string, id: string, list: string) => {
    const pc = name === 'a' ? await used() : computer(name, id)
    pc.place.sources[2].merge = (here, backup) => ({ document: here ? { ...(backup as object), ...(here as object) } : backup, keptOurs: false })
    await write(pc.file('settings.json'), list)
    return pc
  }

  it('leaves the backup as it was when a list could not be joined', async () => {
    const a = await withList('a', PC_A, '{"one":1,"two":2}')
    a.place.sources[2].at = undefined
    await a.backUp()
    const b = await withList('b', PC_B, '{"one":1}')
    b.place.sources[2].at = undefined
    const rename = fs.rename
    vi.spyOn(fs, 'rename').mockImplementation(async (from, to) => {
      if (String(to) === b.file('settings.json')) throw Object.assign(new Error('held'), { code: 'EPERM' })
      return rename(from, to)
    })
    const { result, carryOn } = await b.bringBack()
    expect(result).toMatchObject({ notBack: ['.app/settings.json'], stillDifferent: ['.app/settings.json'] })
    vi.restoreAllMocks()
    await carryOn()
    expect(await stopCode(b.backUp())).toBe('other-backup')
    expect(await read(at('drive', '.app', 'settings.json'))).toBe('{"one":1,"two":2}')
  })

  it('leaves the backup as it was when the app saved a list meanwhile', async () => {
    const a = await withList('a', PC_A, '{"one":1,"two":2}')
    a.place.sources[2].at = undefined
    await a.backUp()
    const b = await withList('b', PC_B, '{}')
    b.place.sources[2].at = undefined
    await fs.rm(b.file('settings.json'))
    const run = await b.restoreRun()
    const { token } = await previewRestore(run)
    const result = await restore({ ...run, token, onProgress: () => writeFileSync(b.file('settings.json'), '{"three":3}') })
    expect(result).toMatchObject({ notBack: ['.app/settings.json'], stillDifferent: ['.app/settings.json'] })
    expect(await read(b.file('settings.json'))).toBe('{"three":3}')
  })

  it('brings nothing back into the place of a drive that is away', async () => {
    const pc = await used()
    pc.place.needs = [{ dir: pc.file('recordings'), holds: 'your recordings' }]
    await pc.backUp()
    const run = await pc.restoreRun()
    const { token } = await previewRestore(run)
    await fs.rename(pc.file('recordings'), at('away'))
    expect(await stopCode(previewRestore(run))).toBe('unreachable')
    expect(await stopCode(restore({ ...run, token }))).toBe('unreachable')
    expect(await exists(pc.file('recordings'))).toBe(false)
  })

  it('stops when a version it promised can no longer be read', async () => {
    const pc = await used()
    // The app works in the backup folder itself, and keeps second copies.
    pc.place.sources[1].live = at('drive', '.app', 'library')
    await write(at('drive', '.app', 'library', 'one.json'), 'v1')
    await pc.backUp()
    await write(at('spare', '.app', 'library', 'one.json'), 'v1')
    await write(at('drive', '.app', 'library', 'one.json'), 'v2')
    const run = await pc.restoreRun({ spareRoots: [at('spare')] })
    const preview = await previewRestore(run)
    expect(preview).toMatchObject({ different: 1, changedSince: 0 })
    await fs.rm(at('spare'), { recursive: true })
    expect(await stopCode(restore({ ...run, token: preview.token }))).toBe('preview-changed')
  })

  it('goes on past a document that will not open, and names it', async () => {
    const pc = await used()
    await pc.backUp()
    await fs.rm(pc.file('settings.json'))
    await fs.rm(pc.file('library', 'one.json'))
    await fs.symlink(at('nowhere'), pc.file('settings.json'))
    const { preview, result } = await pc.bringBack()
    expect(preview.closedHere).toEqual(['.app/settings.json'])
    expect(result).toMatchObject({ added: 1, keptBoth: 1, notBack: [] })
  })
})

describe('a name a record cannot hold', () => {
  it.skipIf(process.platform === 'win32')('is named, and the rest is backed up', async () => {
    const pc = await used()
    await write(pc.file('library', 'a\\b.json'), 'x')
    await write(pc.file('library', 'c\\d', 'e.json'), 'x')
    const unreadableName = Buffer.concat([Buffer.from(pc.file('library') + '/bad-'), Buffer.from([0xff]), Buffer.from('.json')])
    await fs.writeFile(unreadableName, 'x')
    expect(await pc.backUp()).toMatchObject({ files: 5 })
    expect(pc.problem()?.files?.sort()).toEqual(['.app/library/a\\b.json', '.app/library/bad-\uFFFD.json', '.app/library/c\\d'])
    // It stays named, and nothing new makes no new record.
    await pc.backUp()
    expect(pc.problem()?.code).toBe('incomplete')
    expect(await pc.points()).toHaveLength(1)
  })
})
