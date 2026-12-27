// What "finished" has to mean: every file the record names lies in the folder,
// whatever a drive or a sync program did after it was copied.

import { createHash } from 'node:crypto'
import { promises as fs } from 'node:fs'
import path from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { unsavedWork } from './backUp.js'
import { FolderWriter } from './folderWriter.js'
import { settleFolders } from './files.js'
import { at, computer, exists, PC_A, PC_B, PC_C, read, stopCode, tree, used, write } from '../../../testing/backupComputer.js'

const code = (c: string) => Object.assign(new Error(c), { code: c })
const track = 'Recordings/s1/audio/u1/track.flac'
const saved = (rel: string) => at('drive', ...rel.split('/'))

/** Do something to the folder as soon as `rel` has been given its name. */
function afterPlacing(rel: string, harm: () => Promise<unknown>) {
  const real = FolderWriter.prototype.putInPlace
  let done = false
  vi.spyOn(FolderWriter.prototype, 'putInPlace').mockImplementation(async function (this: FolderWriter, ...args) {
    const placed = await real.apply(this, args)
    if (args[0] === rel && !done) {
      done = true
      await harm()
    }
    return placed
  })
}

async function newest(pc: ReturnType<typeof computer>) {
  return JSON.parse(await read(saved((await pc.points())[0].record))) as { files: Array<{ key: string }>; notCopied?: string[] }
}

describe('a backup is finished only when every file is there', () => {
  const harms: Array<[string, () => Promise<unknown>]> = [
    ['went from the folder again', () => fs.rm(saved(track))],
    ['was cut short', () => fs.truncate(saved(track), 100)],
    ['has the right size and other contents', () => fs.writeFile(saved(track), 'y'.repeat(5000))],
    ['became a folder', async () => (await fs.rm(saved(track)), fs.mkdir(saved(track)))],
  ]
  it.each(harms)('not when a new file %s', async (_, harm) => {
    const pc = await used()
    afterPlacing(track, harm)
    await pc.backUp()
    expect(pc.problem()).toMatchObject({ code: 'incomplete', files: [track] })
    expect(await newest(pc)).toMatchObject({ notCopied: [track] })
    expect((await newest(pc)).files.map((f) => f.key)).not.toContain(track)
    // The next one puts it right, and it can be brought back.
    await pc.backUp()
    expect(pc.problem()).toBeNull()
    const b = computer('b', PC_B)
    await b.bringBack()
    expect(await tree(at('b'))).toEqual(await tree(at('a')))
  })

  it('not when a file from an earlier backup goes meanwhile', async () => {
    const pc = await used()
    await pc.backUp()
    await write(pc.file('recordings', 's3', 'manifest.json'), '{"s":3}')
    afterPlacing('Recordings/s3/manifest.json', () => fs.rm(saved(track)))
    await pc.backUp()
    expect(pc.problem()).toMatchObject({ code: 'incomplete', files: [track] })
    await pc.backUp()
    expect(pc.problem()).toBeNull()
    expect(await read(saved(track))).toBe('x'.repeat(5000))
  })

  it('not when a newer version did not stay, and the older one is kept', async () => {
    const pc = await used()
    await pc.backUp()
    await write(pc.file('library', 'one.json'), '{"id":"one","more":true}')
    afterPlacing('.app/library/one.json', () => fs.writeFile(saved('.app/library/one.json'), ''))
    await pc.backUp()
    expect(pc.problem()).toMatchObject({ code: 'incomplete', files: ['.app/library/one.json'] })
    await computer('b', PC_B).bringBack()
    expect(await read(at('b', 'library', 'one.json'))).toBe('{"id":"one"}')
    await pc.backUp()
    expect(pc.problem()).toBeNull()
    await computer('c', PC_C).bringBack()
    expect(await read(at('c', 'library', 'one.json'))).toBe('{"id":"one","more":true}')
  })

  it('backs up the rest, every time, when one file never stays', async () => {
    const pc = await used()
    const real = FolderWriter.prototype.putInPlace
    vi.spyOn(FolderWriter.prototype, 'putInPlace').mockImplementation(async function (this: FolderWriter, ...args) {
      const placed = await real.apply(this, args)
      if (args[0] === track) await fs.rm(saved(track))
      return placed
    })
    for (const n of [3, 4]) {
      await write(pc.file('recordings', `s${n}`, 'manifest.json'), `${n}`)
      await pc.backUp()
      expect(pc.problem()).toMatchObject({ files: [track] })
      expect((await newest(pc)).files.map((f) => f.key)).toContain(`Recordings/s${n}/manifest.json`)
    }
  })

  it('stops when nothing stays and the folder takes no more files', async () => {
    const pc = await used()
    afterPlacing(track, async () => {
      await fs.rm(saved(track))
      vi.spyOn(FolderWriter.prototype, 'takesFiles').mockResolvedValue(false)
    })
    expect(await stopCode(pc.backUp())).toBe('incomplete')
    expect(await pc.points()).toEqual([])
  })

  it('names one that refuses to be read at the end', async () => {
    const pc = await used()
    const real = fs.open
    let placed = false
    afterPlacing(track, async () => void (placed = true))
    vi.spyOn(fs, 'open').mockImplementation((async (file: string, ...rest: []) => {
      if (placed && file === saved(track)) throw code('EIO')
      return real(file, ...rest)
    }) as never)
    await pc.backUp()
    expect(pc.problem()).toMatchObject({ files: [track] })
  })

  it('not when the drive cannot write the names down', async () => {
    const pc = await used()
    const real = fs.open
    vi.spyOn(fs, 'open').mockImplementation((async (file: string, ...rest: []) => {
      const handle = await real(file, ...rest)
      if (file === path.dirname(saved(track))) handle.sync = () => Promise.reject(code('EIO'))
      return handle
    }) as never)
    expect(await stopCode(pc.backUp())).toBe('incomplete')
    expect(await pc.points()).toEqual([])
  })

  it('finishes although the folder of a file from a stopped backup has gone since', async () => {
    const pc = await used()
    const stop = new AbortController()
    afterPlacing(track, async () => stop.abort())
    expect(await stopCode(pc.backUp({ signal: stop.signal }))).toBe('stopped')
    await fs.rm(pc.file('recordings', 's1'), { recursive: true })
    await fs.rm(saved('Recordings'), { recursive: true })
    await pc.backUp()
    expect(pc.problem()).toBeNull()
  })

  it('waits for a program that holds a new file for a moment', async () => {
    const pc = await used()
    const real = fs.open
    let placed = false
    let held = 0
    afterPlacing(track, async () => void (placed = true))
    vi.spyOn(fs, 'open').mockImplementation((async (file: string, ...rest: []) => {
      if (placed && file === saved(track) && ++held === 1) throw code('EBUSY')
      return real(file, ...rest)
    }) as never)
    await pc.backUp()
    expect([held, pc.problem(), (await pc.points()).length]).toEqual([2, null, 1])
  })

  it('names a lost settings file that has gone from the folder too, once, and gives it back when it is there again', async () => {
    const pc = await used()
    await pc.backUp()
    const copy = saved(`.app/computers/${PC_A}/settings.json`)
    await fs.rm(pc.file('settings.json'))
    await fs.rename(copy, at('aside'))
    await pc.backUp()
    expect(pc.problem()).toMatchObject({ code: 'incomplete', files: ['.app/settings.json'] })
    expect((await newest(pc)).notCopied).toEqual(['.app/settings.json'])
    await pc.backUp()
    expect(pc.problem()).toBeNull()
    await fs.rename(at('aside'), copy)
    await pc.backUp()
    expect((await newest(pc)).notCopied).toBeUndefined()
    await computer('b', PC_B).bringBack()
    expect(await read(at('b', 'settings.json'))).toBe('{"theme":"dark"}')
  })

  it('reads the copy of a file it no longer has in a thorough backup', async () => {
    const pc = await used()
    await pc.backUp()
    await fs.rm(pc.file('settings.json'))
    await fs.writeFile(saved(`.app/computers/${PC_A}/settings.json`), '{"theme":"dirk"}')
    await pc.backUp({ thorough: true })
    expect(pc.problem()).toMatchObject({ files: ['.app/settings.json'] })
  })

  it('still lists a lost settings file whose copy only moved to the earlier versions', async () => {
    const pc = await used()
    await pc.backUp()
    await fs.rm(pc.file('settings.json'))
    const copy = `.app/computers/${PC_A}/settings.json`
    await fs.mkdir(path.dirname(saved(`Earlier versions/2026-12-01/${copy}`)), { recursive: true })
    await fs.rename(saved(copy), saved(`Earlier versions/2026-12-01/${copy}`))
    await pc.backUp()
    expect(pc.problem()).toBeNull()
    await computer('b', PC_B).bringBack()
    expect(await read(at('b', 'settings.json'))).toBe('{"theme":"dark"}')
  })

  it('says it again of a file still owed when another folder is picked', async () => {
    const pc = await used()
    await pc.backUp()
    const memory = { ...pc.memory()!, owed: ['Recordings/s7/a.flac'], told: ['Recordings/s7/a.flac'] }
    await pc.backUp({ memory })
    expect(pc.problem()).toBeNull()
    await pc.backUp({ memory, consent: { newFolder: true } })
    expect(pc.problem()).toMatchObject({ files: ['Recordings/s7/a.flac'] })
  })

  it('names a recording deleted in the app whose copy, the only one left, went from the folder', async () => {
    const pc = await used()
    await pc.backUp()
    const list = pc.file('recordings', 's2', 'manifest.json')
    await write(pc.file('recordings', 's3', 'manifest.json'), '3')
    await fs.rm(list)
    await pc.backUp()
    expect([pc.problem(), await pc.backUp().then((r) => r.removedInApp)]).toEqual([null, 1])
    await fs.rm(saved('Recordings/s2/manifest.json'))
    await pc.backUp()
    expect(pc.problem()).toMatchObject({ code: 'incomplete', files: ['Recordings/s2/manifest.json'] })
    await pc.backUp()
    expect(pc.problem()).toBeNull()
  })

  it('does not say an earlier copy is kept of a file that will not open when there is none', async () => {
    const pc = await used()
    await pc.backUp()
    const library = pc.file('library')
    const real = fs.readdir
    vi.spyOn(fs, 'readdir').mockImplementation((async (dir: string, ...rest: []) => {
      if (dir === library) throw code('EIO')
      return real(dir, ...rest)
    }) as never)
    await pc.backUp()
    expect(pc.problem()?.message).toContain('An earlier copy of it is kept')
    await fs.rm(saved('.app/library'), { recursive: true })
    await pc.backUp()
    expect(pc.problem()?.message).toContain('no good copy of one file')
    // Gone from the app as well: that is news.
    vi.mocked(fs.readdir).mockRestore()
    await fs.rm(library, { recursive: true })
    await pc.backUp({ consent: { manyGone: true } })
    expect(pc.problem()).toMatchObject({ files: ['.app/library/one.json'] })
  })

  it('backs up the rest when an older version is held and cannot be moved aside', async () => {
    const pc = await used()
    await pc.backUp()
    const chronicle = '.app/library/one.json'
    const real = FolderWriter.prototype.replace
    const spy = vi.spyOn(FolderWriter.prototype, 'replace').mockRejectedValue(code('EBUSY'))
    await write(pc.file('library', 'one.json'), '{"id":"one","more":true}')
    for (const n of [3, 4]) {
      await write(pc.file('recordings', `s${n}`, 'manifest.json'), `${n}`)
      expect(await pc.backUp()).toMatchObject({ replaced: 0 })
      expect(pc.problem()).toMatchObject({ code: 'incomplete', files: [chronicle] })
      expect((await newest(pc)).files.map((f) => f.key)).toEqual(expect.arrayContaining([chronicle, `Recordings/s${n}/manifest.json`]))
    }
    spy.mockImplementation(real)
    expect(await pc.backUp()).toMatchObject({ replaced: 1 })
    expect([pc.problem(), await read(saved(chronicle))]).toEqual([null, '{"id":"one","more":true}'])
  })

  it('names a folder made meanwhile that does not open, and does not take it for nothing', async () => {
    const pc = await used()
    const late = pc.file('recordings', 's9')
    const real = fs.readdir
    let closed = false
    afterPlacing(track, async () => (await write(path.join(late, 'manifest.json'), '9'), (closed = true)))
    vi.spyOn(fs, 'readdir').mockImplementation((async (dir: string, ...rest: []) => {
      if (closed && dir === late) throw code('EIO')
      return real(dir, ...rest)
    }) as never)
    await pc.backUp()
    expect(pc.problem()).toMatchObject({ code: 'incomplete', files: ['Recordings/s9'] })
    expect(await unsavedWork(pc.place, 'tomes', pc.memory()!, 0)).toBe('none')
    const [point] = await pc.points()
    const other = pc.file('library', 'more')
    await fs.mkdir(other)
    vi.mocked(fs.readdir).mockImplementation((async (dir: string, ...rest: []) => {
      if (dir === late || dir === other) throw code('EIO')
      return real(dir, ...rest)
    }) as never)
    expect(await unsavedWork(pc.place, 'tomes', { ...pc.memory()!, record: point.record }, 0)).toBe('ready')
  })

  it('not when another folder takes the place of this one as the record is written', async () => {
    const pc = await used()
    const real = fs.link
    vi.spyOn(fs, 'link').mockImplementation(async (from, to) => {
      await real(from, to)
      if (String(to).endsWith('.json') && String(to).includes('Records')) await fs.rm(saved('campaign-folder.json'))
    })
    expect(await stopCode(pc.backUp())).toBe('unmarked-folder')
  })

  describe('with finished work in the folder itself', () => {
    const document = () => at('drive', 'Sessions', '1.docx')
    async function withSessions() {
      const pc = await used()
      pc.place.sources.unshift({ key: 'Sessions', name: 'your session documents', kind: 'folder', live: at('drive', 'Sessions') })
      for (const n of [1, 2, 3]) await write(at('drive', 'Sessions', `${n}.docx`), `${n}`)
      const listed = async () => (JSON.parse(await read(saved((await pc.points())[0].record))) as { files: Array<{ key: string; sha256: string; removed?: true }> }).files
      return { pc, listed }
    }

    it('names the version that lies there when it is saved again meanwhile', async () => {
      const { pc, listed } = await withSessions()
      const seen: Array<[number, number]> = []
      afterPlacing(track, () => fs.writeFile(document(), 'saved again'.repeat(1000)))
      await pc.backUp({ onProgress: (done, total) => void seen.push([done, total]) })
      expect((await listed()).find((f) => f.key === 'Sessions/1.docx')?.sha256).toBe((await tree(at('drive', 'Sessions')))['1.docx'])
      expect(seen.every(([done, total]) => done <= total)).toBe(true)
    })

    it('finishes when one is deleted meanwhile, and says it is gone', async () => {
      const { pc, listed } = await withSessions()
      afterPlacing(track, () => fs.rm(document()))
      await pc.backUp()
      expect(pc.problem()).toBeNull()
      expect((await listed()).map((f) => f.key)).not.toContain('Sessions/1.docx')
    })

    it('marks one of an earlier backup as removed', async () => {
      const { pc, listed } = await withSessions()
      await pc.backUp()
      await write(pc.file('recordings', 's3', 'manifest.json'), '{"s":3}')
      afterPlacing('Recordings/s3/manifest.json', () => fs.rm(document()))
      await pc.backUp()
      expect((await listed()).find((f) => f.key === 'Sessions/1.docx')?.removed).toBe(true)
    })

    it('names a list of its own that went, and not one whose whole folder was deleted', async () => {
      const { pc, listed } = await withSessions()
      for (const name of ['kept', 'deleted']) {
        pc.place.sources.push({ key: `${name}/list.json`, name: 'a list', kind: 'file', live: at('drive', name, 'list.json') })
        await write(at('drive', name, 'list.json'), name)
      }
      await pc.backUp()
      await fs.rm(at('drive', 'kept', 'list.json'))
      await fs.rm(at('drive', 'deleted'), { recursive: true })
      await pc.backUp()
      expect(pc.problem()).toMatchObject({ files: ['kept/list.json'] })
      expect((await listed()).filter((f) => f.key.endsWith('list.json')).map((f) => [f.key, f.removed])).toEqual([['deleted/list.json', true], ['kept/list.json', undefined]])
    })

    it('says nothing of one the person deleted, also when an older record does not mark it as their own', async () => {
      const { pc, listed } = await withSessions()
      await pc.backUp()
      const { record } = (await pc.points())[0]
      const old = JSON.parse(await read(saved(record)))
      for (const f of old.files) delete f.own
      old.filesSha256 = createHash('sha256').update(JSON.stringify(old.files)).digest('hex')
      await fs.writeFile(saved(record), JSON.stringify(old))
      await fs.rm(document())
      await pc.backUp()
      expect(pc.problem()).toBeNull()
      expect((await listed()).find((f) => f.key === 'Sessions/1.docx')?.removed).toBe(true)
    })

    it('asks when much of it goes meanwhile, as it does before a backup', async () => {
      const { pc } = await withSessions()
      await pc.backUp()
      await write(pc.file('recordings', 's3', 'manifest.json'), '{"s":3}')
      afterPlacing('Recordings/s3/manifest.json', async () => {
        for (const n of [1, 2, 3]) await fs.rm(at('drive', 'Sessions', `${n}.docx`))
      })
      expect(await stopCode(pc.backUp())).toBe('many-gone')
      expect(await pc.points()).toHaveLength(1)
      await pc.backUp({ consent: { manyGone: true } })
      expect(await pc.points()).toHaveLength(2)
    })

    it('finishes with the rest and names one that is held open', async () => {
      const { pc } = await withSessions()
      const real = fs.open
      let held = false
      afterPlacing(track, async () => (await fs.writeFile(document(), 'being saved'), (held = true)))
      vi.spyOn(fs, 'open').mockImplementation((async (file: string, ...rest: []) => {
        if (held && file === document()) throw code('EBUSY')
        return real(file, ...rest)
      }) as never)
      await pc.backUp()
      expect(pc.problem()).toMatchObject({ code: 'incomplete', files: ['Sessions/1.docx'] })
      expect(await pc.points()).toHaveLength(1)
    })
  })

  it('counts up to the end, over copying and checking', async () => {
    const pc = await used()
    const seen: Array<[number, number]> = []
    await pc.backUp({ onProgress: (done, total) => void seen.push([done, total]) })
    expect(seen.at(-1)![0]).toBe(seen.at(-1)![1])
    expect(seen.every(([done, total], i) => done <= total && (i === 0 || done >= seen[i - 1][0]))).toBe(true)
  })

  it('writes down every folder down to a new file, also after a stop, and where the older version went', async () => {
    const pc = await used()
    const real = fs.open
    let refuse = true
    let written: string[] = []
    vi.spyOn(fs, 'open').mockImplementation((async (file: string, ...rest: []) => {
      const handle = await real(file, ...rest)
      if ((await handle.stat()).isDirectory()) {
        written.push(path.relative(at('drive'), file).split(path.sep).join('/'))
        if (refuse) handle.sync = () => Promise.reject(code('EIO'))
      }
      return handle
    }) as never)
    expect(await stopCode(pc.backUp())).toBe('incomplete')
    // The files have their names already; the drive must still write them down.
    expect(await stopCode(pc.backUp())).toBe('incomplete')
    refuse = false
    written = []
    await pc.backUp()
    expect(written).toEqual(expect.arrayContaining(['', 'Recordings', 'Recordings/s1', 'Recordings/s1/audio', 'Recordings/s1/audio/u1']))
    written = []
    await write(pc.file('library', 'one.json'), '{"id":"one","more":true}')
    await pc.backUp()
    expect(written.some((dir) => /^Earlier versions\/.+\/library$/.test(dir))).toBe(true)
  })

  it('goes on with a drive that has no way to write names down', async () => {
    await write(at('drive', 'a'), 'a')
    vi.spyOn(fs, 'open').mockRejectedValue(code('EPERM'))
    await expect(settleFolders([at('drive')])).resolves.toBeUndefined()
    expect(await exists(at('drive', 'a'))).toBe(true)
  })
})
