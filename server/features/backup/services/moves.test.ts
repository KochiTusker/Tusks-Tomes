// A backup folder laid out by session: a recording is copied before anybody
// knows which session it is, so its copy moves later. Whatever happens around
// that move, every backup made before and after still brings everything back.

import { createHash } from 'node:crypto'
import { promises as fs } from 'node:fs'
import path from 'node:path'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { FolderWriter } from './folderWriter.js'
import { goodCopyIn, moveLine, type RecordEntry } from './record.js'
import { walkFiles } from '../../lore/index.js'
import { at, computer, exists, PC_B, read, stopCode, tree, used, write } from '../../../testing/backupComputer.js'

const TRACK = ['audio', 'u1', 'track.flac']
const WAITS = (...parts: string[]) => at('drive', 'Recordings', 's1', ...parts)
const LIES = (...parts: string[]) => at('drive', 'Campaign Alpha', 'Session 07', ...parts)

/** What `arrange` answers for the first session's files. */
let session: string | null
const laidOut = (pc: Awaited<ReturnType<typeof used>>) => {
  pc.place.arrange = async (files) => new Map(files.filter((f) => session && f.key.startsWith('Recordings/s1/')).map((f) => [f.key, `${session}/${f.key.slice('Recordings/s1/'.length)}`]))
  return pc
}
const inode = async (file: string) => (await fs.stat(file)).ino

/** Every record in the folder brings back what the computer had then. */
async function everyBackupComesBack(expected: Record<string, string>, which = Infinity) {
  for (const [i, { record }] of (await computer('look', PC_B).points()).slice(0, which).entries()) {
    const fresh = computer(`fresh-${i}-${Math.random()}`, PC_B)
    const { preview, result } = await fresh.bringBack({ record })
    expect(preview.damaged).toEqual([])
    expect(result.notBack).toEqual([])
    expect(await tree(fresh.file())).toEqual(expected)
  }
}

beforeEach(() => {
  session = null
})

describe('a recording whose session is known later', () => {
  it('moves there without being copied again, and older backups still find it', async () => {
    const pc = laidOut(await used())
    await pc.backUp()
    const before = await inode(WAITS(...TRACK))
    session = 'Campaign Alpha/Session 07'
    expect(await pc.backUp()).toMatchObject({ added: 0, replaced: 0 })
    expect(await inode(LIES(...TRACK))).toBe(before)
    expect(await exists(LIES('.tusks-not-lore'))).toBe(true)
    // Its old folder is gone, and the other recording's isn't.
    expect(await fs.readdir(at('drive', 'Recordings'))).toEqual(['s2'])
    expect(await pc.points()).toHaveLength(2)
    await everyBackupComesBack(await tree(at('a')))
    const now = await tree(at('drive'))
    expect(await pc.backUp()).toMatchObject({ added: 0, replaced: 0 })
    expect(await tree(at('drive'))).toEqual(now)
  })

  it('moves again when the session gets another number, and back', async () => {
    const pc = laidOut(await used())
    for (const next of ['Campaign Alpha/Session 38', 'Campaign Alpha/Session 07', null, 'Campaign Alpha/Session 38']) {
      session = next
      expect(await pc.backUp()).toMatchObject({ replaced: 0 })
      expect(await exists(next ? at('drive', ...next.split('/'), ...TRACK) : WAITS(...TRACK))).toBe(true)
      await everyBackupComesBack(await tree(at('a')))
    }
    expect(await fs.readdir(at('drive', 'Campaign Alpha'))).toEqual(['Session 38'])
  })

  it('takes a newer version along: the one before is kept', async () => {
    const pc = laidOut(await used())
    await pc.backUp()
    session = 'Campaign Alpha/Session 07'
    await write(pc.file('recordings', 's1', 'manifest.json'), '{"s":1,"more":true}')
    expect(await pc.backUp()).toMatchObject({ added: 0, replaced: 1 })
    expect(await read(LIES('manifest.json'))).toContain('more')
    const older = computer('older', PC_B)
    await older.bringBack({ record: (await pc.points())[1].record })
    expect(await read(older.file('recordings', 's1', 'manifest.json'))).toBe('{"s":1}')
  })

  it('leaves what the person changed, added or put in the way', async () => {
    const pc = laidOut(await used())
    await pc.backUp()
    await write(WAITS('manifest.json'), 'their own words')
    await write(WAITS('audio', 'my cut.mp3'), 'their own file')
    await write(LIES(...TRACK), 'their own track')
    session = 'Campaign Alpha/Session 07'
    await pc.backUp()
    expect(await read(WAITS('manifest.json'))).toBe('their own words')
    expect(await read(WAITS('audio', 'my cut.mp3'))).toBe('their own file')
    expect(await read(LIES(...TRACK))).toBe('their own track')
    expect(await read(LIES('manifest.json'))).toBe('{"s":1}')
    await everyBackupComesBack(await tree(at('a')), 1)
    expect(await pc.backUp()).toMatchObject({ added: 0, replaced: 0 })
  })

  it('leads an earlier backup to a file whose old place another one has now', async () => {
    const pc = laidOut(await used())
    await pc.backUp()
    session = 'Campaign Alpha/Session 07'
    await pc.backUp()
    await write(WAITS(...TRACK), 'something else has this name now')
    await everyBackupComesBack(await tree(at('a')))
  })

  it('settles beside a file that has its name, in the same folder, without copying it every time', async () => {
    const pc = laidOut(await used())
    session = 'Campaign Alpha/Session 07'
    await write(LIES(...TRACK), 'their own track')
    await pc.backUp()
    expect(await read(LIES('audio', 'u1', 'track (from aaaaaaaa).flac'))).toBe('x'.repeat(5000))
    await write(LIES('manifest.json'), 'changed by hand')
    await pc.backUp()
    expect(await read(LIES('manifest (from aaaaaaaa).json'))).toBe('{"s":1}')
    const stage = vi.spyOn(FolderWriter.prototype, 'stage')
    for (let i = 0; i < 3; i++) await pc.backUp()
    expect(stage).not.toHaveBeenCalled()
    expect(await exists(at('drive', 'Recordings', 's1'))).toBe(false)
    expect(await read(LIES(...TRACK))).toBe('their own track')
  })

  it('never takes the place of a file that turns up at the last moment', async () => {
    const pc = laidOut(await used())
    await pc.backUp()
    session = 'Campaign Alpha/Session 07'
    const append = fs.appendFile
    vi.spyOn(fs, 'appendFile').mockImplementation(async (file, data, how) => {
      if (String(data).includes('track.flac')) await write(LIES(...TRACK), 'synced from another computer')
      return append(file, data, how)
    })
    await pc.backUp()
    vi.restoreAllMocks()
    expect(await read(LIES(...TRACK))).toBe('synced from another computer')
    await everyBackupComesBack(await tree(at('a')))
  })

  it('never moves the file the app itself works with', async () => {
    const pc = laidOut(await used())
    // The recordings lie in the folder itself, and the app knows them by another address.
    await fs.mkdir(at('drive'), { recursive: true })
    await fs.rename(pc.file('recordings'), at('drive', 'Recordings'))
    await fs.symlink(at('drive', 'Recordings'), pc.file('recordings'))
    await pc.backUp()
    session = 'Campaign Alpha/Session 07'
    await pc.backUp()
    expect(await read(WAITS(...TRACK))).toBe('x'.repeat(5000))
    expect(await read(pc.file('recordings', 's1', 'manifest.json'))).toBe('{"s":1}')
  })

  it('leaves a list of its moves that nobody reads as notes', async () => {
    const pc = laidOut(await used())
    await pc.backUp()
    session = 'Campaign Alpha/Session 07'
    await pc.backUp()
    expect(await fs.readdir(at('drive', 'Records', 'moves'))).toContain('.tusks-not-lore')
    for await (const { relPath } of walkFiles(at('drive'), at('drive'))) expect(relPath).not.toContain('moves')
  })

  it('leaves the finished work of another installation, which was there first with the same contents', async () => {
    const pc = laidOut(await used())
    await write(WAITS(...TRACK), 'x'.repeat(5000))
    await pc.backUp()
    session = 'Campaign Alpha/Session 07'
    for (let i = 0; i < 3; i++) await pc.backUp()
    expect(await read(WAITS(...TRACK))).toBe('x'.repeat(5000))
    expect(await read(LIES(...TRACK))).toBe('x'.repeat(5000))
    expect(await pc.backUp()).toMatchObject({ added: 0, replaced: 0 })
    await everyBackupComesBack(await tree(at('a')))
  })

  it('is found again once a sync program lets go of the list of moves', async () => {
    const pc = laidOut(await used())
    await pc.backUp()
    session = 'Campaign Alpha/Session 07'
    await pc.backUp()
    const readFile = fs.readFile
    const held = vi.spyOn(fs, 'readFile').mockImplementation((async (file: string, ...how: []) => {
      if (String(file).includes(path.join('Records', 'moves'))) throw Object.assign(new Error('held'), { code: 'EBUSY' })
      return readFile(file, ...how)
    }) as typeof fs.readFile)
    const { files } = JSON.parse(await readFile(at('drive', ...(await pc.points())[1].record.split('/')), 'utf8'))
    const track = files.find((f: { path: string }) => f.path.endsWith('track.flac') && f.path.includes('s1'))
    expect(await goodCopyIn(at('drive'), track.path, track)).toBeNull()
    held.mockRestore()
    expect(await goodCopyIn(at('drive'), track.path, track)).toBe(LIES(...TRACK))
  })

  it('leaves a record that a version without moves refuses, and still reads the ones that version made', async () => {
    const pc = laidOut(await used())
    await pc.backUp()
    const [{ record }] = await pc.points()
    const file = at('drive', ...record.split('/'))
    const made = JSON.parse(await read(file))
    // Format 1 knows nothing of Records/moves and would call a moved file damaged.
    expect(made.format).toBe(2)
    const files = made.files.map(({ placed: _, ...e }: RecordEntry) => e)
    await write(file, JSON.stringify({ ...made, format: 1, files, filesSha256: createHash('sha256').update(JSON.stringify(files)).digest('hex') }))
    session = 'Campaign Alpha/Session 07'
    await pc.backUp()
    await everyBackupComesBack(await tree(at('a')))
  })

  it("leaves another installation's own file when this one's version changes", async () => {
    const pc = laidOut(await used())
    await pc.backUp()
    const other = laidOut(computer('b', PC_B))
    await other.bringBack()
    // For the other one the folder holds the work itself.
    const live = other.place.sources.find((s) => s.key === '.app/library')!
    live.live = at('drive', '.app', 'library')
    await other.backUp()
    const before = await tree(at('drive', '.app', 'library'))
    const [name] = await fs.readdir(pc.file('library'))
    await write(pc.file('library', name), '{"changed":"here"}')
    await pc.backUp()
    const now = await tree(at('drive', '.app', 'library'))
    for (const [rel, hash] of Object.entries(before)) expect(now[rel], rel).toBe(hash)
    expect(Object.keys(now)).toHaveLength(Object.keys(before).length + 1)
    expect(await pc.backUp()).toMatchObject({ added: 0, replaced: 0 })
  })

  it('leaves the work of an installation that only now made this folder its own', async () => {
    const pc = laidOut(await used())
    await pc.backUp()
    const other = laidOut(computer('b', PC_B))
    await other.bringBack()
    await other.backUp()
    // Nothing else changes for it, so its files are as its last record has them.
    Object.assign(other.place.sources.find((s) => s.key === 'Recordings')!, { live: at('drive', 'Recordings'), skip: (rel: string) => rel.endsWith('.tusks-not-lore') })
    await other.backUp()
    session = 'Campaign Alpha/Session 07'
    await pc.backUp()
    expect(await read(WAITS(...TRACK))).toBe('x'.repeat(5000))
    expect(await read(LIES(...TRACK))).toBe('x'.repeat(5000))
  })

  it('is found again when the folder of moves could not be listed, or another computer moved it just now', async () => {
    const pc = laidOut(await used())
    await pc.backUp()
    const entries = JSON.parse(await read(at('drive', ...(await pc.points())[0].record.split('/')))).files as Array<RecordEntry>
    const [track, other] = ['s1', 's2'].map((s) => entries.find((e) => e.key.startsWith(`Recordings/${s}/`))!)
    session = 'Campaign Alpha/Session 07'
    await pc.backUp()
    const readdir = fs.readdir
    const held = vi.spyOn(fs, 'readdir').mockImplementation((async (dir: string, ...how: []) => {
      if (String(dir).endsWith(path.join('Records', 'moves'))) throw Object.assign(new Error('mount'), { code: 'EIO' })
      return readdir(dir, ...how)
    }) as typeof fs.readdir)
    expect(await goodCopyIn(at('drive'), track.path, track)).toBeNull()
    held.mockRestore()
    expect(await goodCopyIn(at('drive'), track.path, track)).not.toBeNull()
    const to = `Elsewhere/${path.posix.basename(other.path)}`
    await write(at('drive', 'Records', 'moves', 'tomes-bbbbbbbb-1.txt'), moveLine(other.path, to))
    await fs.mkdir(at('drive', 'Elsewhere'))
    await fs.rename(at('drive', ...other.path.split('/')), at('drive', ...to.split('/')))
    expect(await goodCopyIn(at('drive'), other.path, other)).toBe(at('drive', ...to.split('/')))
  })

  it('stays where it is while another program has it open, and moves the next time', async () => {
    const pc = laidOut(await used())
    await pc.backUp()
    session = 'Campaign Alpha/Session 07'
    const rename = fs.rename
    vi.spyOn(fs, 'rename').mockImplementation(async (from, to) => {
      if (String(from) === WAITS(...TRACK)) throw Object.assign(new Error('held'), { code: 'EBUSY' })
      return rename(from, to)
    })
    expect(await pc.backUp()).toMatchObject({ added: 0 })
    expect(pc.problem()).toBeNull()
    expect(await exists(WAITS(...TRACK))).toBe(true)
    expect(await exists(LIES('manifest.json'))).toBe(true)
    await everyBackupComesBack(await tree(at('a')))
    vi.restoreAllMocks()
    await pc.backUp()
    expect(await exists(LIES(...TRACK))).toBe(true)
    await everyBackupComesBack(await tree(at('a')))
  })

  it('is found again wherever a backup was cut off', async () => {
    const pc = laidOut(await used())
    await pc.backUp()
    session = 'Campaign Alpha/Session 07'
    const rename = fs.rename
    for (const lost of ['before', 'after'] as const) {
      // The power goes at the move itself, or the moment after it.
      vi.spyOn(fs, 'rename').mockImplementation(async (from, to) => {
        if (lost === 'after') await rename(from, to)
        throw Object.assign(new Error('no space'), { code: 'ENOSPC' })
      })
      expect(await stopCode(pc.backUp())).toBe('disk-full')
      vi.restoreAllMocks()
      await everyBackupComesBack(await tree(at('a')))
    }
    expect(await pc.backUp()).toMatchObject({ replaced: 0 })
    await everyBackupComesBack(await tree(at('a')))
    expect(await exists(at('drive', 'Recordings', 's1'))).toBe(false)
  })

  it('asks for no room to move on a disk with none left', async () => {
    const pc = laidOut(await used())
    await pc.backUp()
    session = 'Campaign Alpha/Session 07'
    vi.spyOn(fs, 'statfs').mockResolvedValue({ bavail: 0, bsize: 100, blocks: 10 } as never)
    expect(await stopCode(pc.backUp())).toBe('finished')
    expect(await exists(LIES(...TRACK))).toBe(true)
  })

  it('stays put when its session can not be worked out now', async () => {
    const pc = laidOut(await used())
    session = 'Campaign Alpha/Session 07'
    await pc.backUp()
    pc.place.arrange = async () => Promise.reject(new Error('the library is busy'))
    const said = vi.spyOn(console, 'error').mockImplementation(() => {})
    expect(await pc.backUp()).toMatchObject({ added: 0, replaced: 0 })
    expect(said).toHaveBeenCalled()
    expect(await exists(LIES(...TRACK))).toBe(true)
  })

  it('is never taken from two computers that share the folder and place it differently', async () => {
    const a = laidOut(await used())
    await a.backUp()
    const b = computer('b', PC_B)
    const stage = vi.spyOn(FolderWriter.prototype, 'stage')
    const back = await b.bringBack()
    await back.carryOn()
    b.place.arrange = async () => new Map()
    session = 'Campaign Alpha/Session 07'
    for (let round = 0; round < 3; round++) {
      await a.backUp({ consent: { join: true } })
      await b.backUp({ consent: { join: true } })
      await everyBackupComesBack(await tree(at('a')))
    }
    const settled = await tree(at('drive'))
    stage.mockClear()
    await a.backUp({ consent: { join: true } })
    await b.backUp({ consent: { join: true } })
    expect(stage).not.toHaveBeenCalled()
    const paths = (t: Record<string, string>) => Object.keys(t).filter((f) => !f.startsWith('Records'))
    expect(paths(await tree(at('drive')))).toEqual(paths(settled))
  })

  it('is copied, and what lies outside stays, where a link leads out of the folder now', async () => {
    const pc = laidOut(await used())
    await pc.backUp()
    await fs.rename(WAITS('audio'), at('outside'))
    await fs.symlink(at('outside'), WAITS('audio'))
    await write(at('outside', 'emptied', '.tusks-not-lore'), await read(at('drive', 'Recordings', 's1', '.tusks-not-lore')))
    const before = await tree(at('outside'))
    session = 'Campaign Alpha/Session 07'
    await pc.backUp()
    expect(pc.problem()).toBeNull()
    expect(await tree(at('outside'))).toEqual(before)
    expect(await read(LIES(...TRACK))).toBe(await read(pc.file('recordings', 's1', ...TRACK)))
    await (await FolderWriter.open(at('drive'), 'x')).clearAway('Recordings/s1/audio/emptied')
    expect(await tree(at('outside'))).toEqual(before)
  })

  it('is not taken to be there because another file has its size and date', async () => {
    const pc = laidOut(await used())
    await pc.backUp()
    const { mtime } = await fs.stat(pc.file('recordings', 's1', ...TRACK))
    await write(LIES(...TRACK), 'y'.repeat(5000))
    await fs.utimes(LIES(...TRACK), mtime, mtime)
    session = 'Campaign Alpha/Session 07'
    await pc.backUp()
    expect(await read(LIES(...TRACK))).toBe('y'.repeat(5000))
    await everyBackupComesBack(await tree(at('a')))
  })

  it("leaves the person's own copy at the new place when there is a newer version", async () => {
    const pc = laidOut(await used())
    await pc.backUp()
    await write(LIES('manifest.json'), '{"s":1}')
    await write(pc.file('recordings', 's1', 'manifest.json'), '{"s":1,"more":true}')
    session = 'Campaign Alpha/Session 07'
    expect(await pc.backUp()).toMatchObject({ replaced: 0 })
    expect(await read(LIES('manifest.json'))).toBe('{"s":1}')
    await everyBackupComesBack(await tree(at('a')), 1)
  })

  it('is read again before it moves when every file is to be checked', async () => {
    const pc = laidOut(await used())
    await pc.backUp()
    const { mtime } = await fs.stat(WAITS(...TRACK))
    await fs.writeFile(WAITS(...TRACK), 'z'.repeat(5000))
    await fs.utimes(WAITS(...TRACK), mtime, mtime)
    session = 'Campaign Alpha/Session 07'
    await pc.backUp({ thorough: true })
    expect(await read(WAITS(...TRACK))).toBe('z'.repeat(5000))
    expect(await read(LIES(...TRACK))).toBe('x'.repeat(5000))
    await everyBackupComesBack(await tree(at('a')), 1)
  })

  it('is not led out of the folder by an edited list of moves', async () => {
    const pc = laidOut(await used())
    await pc.backUp()
    await write(at('outside.flac'), await read(WAITS(...TRACK)))
    await fs.rm(WAITS(...TRACK))
    await write(at('drive', 'Records', 'moves', 'x.txt'), `not json\n${JSON.stringify([`Recordings/s1/${TRACK.join('/')}`, '../outside.flac'])}\n`)
    const { preview } = await computer('b', PC_B).bringBack()
    expect(preview.damaged).toEqual([`Recordings/s1/${TRACK.join('/')}`])
  })
})

describe('notes that lie with the backup folder under another address', () => {
  const notesAt = async (pc: Awaited<ReturnType<typeof used>>, real: string, key: string) => {
    await fs.symlink(real, at('alias'))
    pc.place.sources.push({ key, name: 'your notes', kind: 'folder', live: at('alias'), outOnly: true, comesAndGoes: true })
  }

  it('do not copy the backup folder, from the first backup on', async () => {
    const pc = await used()
    pc.place.root = at('vault', 'Tomes')
    await write(at('vault', 'Harbour.md'), 'a harbour')
    await write(at('vault', 'Tomes', 'Sessions', 'one.docx'), 'finished work')
    await notesAt(pc, at('vault'), 'Notes copy/vault')
    for (let round = 0; round < 2; round++) {
      await pc.backUp()
      expect(Object.keys(await tree(at('vault', 'Tomes', 'Notes copy'))).sort()).toEqual(['vault/.tusks-not-lore', 'vault/Harbour.md'])
    }
  })

  it('do not copy their own copy into itself', async () => {
    const pc = await used()
    await write(at('drive', 'Notes copy', 'Harbour.md'), 'a harbour')
    await notesAt(pc, at('drive', 'Notes copy'), 'Notes copy/Notes copy')
    for (let round = 0; round < 3; round++) {
      await pc.backUp()
      expect(Object.keys(await tree(at('drive', 'Notes copy'))).sort()).toEqual(['Harbour.md', 'Notes copy/.tusks-not-lore', 'Notes copy/Harbour.md'])
    }
  })
})
