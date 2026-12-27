// The promises of a backup, each tried on real files: nothing is overwritten or
// deleted without a kept earlier version, an unfinished backup never counts,
// and what comes back is what went in.

import { createHash } from 'node:crypto'
import { promises as fs } from 'node:fs'
import { describe, expect, it, vi } from 'vitest'
import { walkFiles } from '../../lore/index.js'
import { previewRestore, restore } from './restore.js'
import { at, computer, exists, PC_A, PC_B, read, stopCode, tree, used, write } from '../../../testing/backupComputer.js'

describe('a backup', () => {
  it('comes back byte for byte on a new installation', async () => {
    const pc = await used()
    const result = await pc.backUp()
    expect(result).toMatchObject({ added: 5, replaced: 0, files: 5 })
    const before = await tree(at('a'))

    const fresh = computer('b', PC_B)
    const { preview, result: back } = await fresh.bringBack()
    expect(preview).toMatchObject({ new: 5, different: 0, damaged: [], newerApp: false })
    expect(back).toMatchObject({ added: 5, keptBoth: 0 })
    expect(await tree(at('b'))).toEqual(before)
  })

  it('is readable without the app: ordinary files under their own names', async () => {
    await (await used()).backUp()
    expect(await read(at('drive', 'Recordings', 's1', 'manifest.json'))).toBe('{"s":1}')
    expect(await exists(at('drive', '.tusks-unfinished'))).toBe(false)
  })

  it('leaves notes the person keeps in a folder of the same name to be read as lore', async () => {
    const pc = await used()
    const theirs = ['Records/Old kings.md', 'Records/Wars/Siege.md', 'Recordings/Songs/Ballad.md', 'Earlier versions/Draft/Gods.md', 'Lore/Places.md']
    for (const note of theirs) await write(at('drive', ...note.split('/')), 'a note')
    await pc.backUp()
    await write(pc.file('library', 'one.json'), '{"id":"one","v":2}')
    // Something the backup made, in every folder it writes to, that would read as a note.
    await write(pc.file('recordings', 's1', 'notes.md'), 'v1')
    await pc.backUp()
    await write(pc.file('recordings', 's1', 'notes.md'), 'v2')
    await pc.backUp()
    const [kept] = (await fs.readdir(at('drive', 'Earlier versions'))).filter((n) => n !== 'Draft').sort().reverse()
    expect(await exists(at('drive', 'Earlier versions', kept, 'Recordings', 's1', 'notes.md'))).toBe(true)

    const read: string[] = []
    for await (const { relPath } of walkFiles(at('drive'), at('drive'))) read.push(relPath)
    expect(read.filter((rel) => rel !== 'campaign-folder.json').sort()).toEqual([...theirs].sort())
  })

  it('copies and records nothing when nothing changed', async () => {
    const pc = await used()
    await pc.backUp()
    const before = await tree(at('drive'))
    expect(await pc.backUp()).toMatchObject({ added: 0, replaced: 0 })
    expect(await tree(at('drive'))).toEqual(before)
  })

  it('keeps the earlier version of a file it replaces, and the older backup still restores it', async () => {
    const pc = await used()
    await pc.backUp()
    await write(pc.file('library', 'one.json'), '{"id":"one","edited":true}')
    expect(await pc.backUp()).toMatchObject({ added: 0, replaced: 1 })
    expect(await read(at('drive', '.app', 'library', 'one.json'))).toContain('edited')

    const points = await pc.points()
    expect(points).toHaveLength(2)
    const fresh = computer('b', PC_B)
    await fresh.bringBack({ record: points[1].record })
    expect(await read(fresh.file('library', 'one.json'))).toBe('{"id":"one"}')
  })

  it('never removes what the app removed', async () => {
    const pc = await used()
    await pc.backUp()
    await fs.rm(pc.file('recordings', 's2'), { recursive: true })
    expect(await pc.backUp()).toMatchObject({ removedInApp: 1 })
    expect(await read(at('drive', 'Recordings', 's2', 'manifest.json'))).toBe('{"s":2}')

    const fresh = computer('b', PC_B)
    expect((await fresh.bringBack()).preview.removedInApp).toBe(1)
    expect(await exists(fresh.file('recordings', 's2'))).toBe(false)
    await fresh.bringBack({ includeRemoved: true })
    expect(await read(fresh.file('recordings', 's2', 'manifest.json'))).toBe('{"s":2}')
  })

  it('saves names Windows refuses under safe ones and restores the originals', async () => {
    const pc = await used()
    await write(pc.file('library', 'a:b?.json'), 'colon')
    await write(pc.file('library', 'a_b_.json'), 'underscore')
    await write(pc.file('library', 'Name.json'), 'upper')
    await write(pc.file('library', 'name.json'), 'lower')
    await write(pc.file('library', 'con.json'), 'device')
    await pc.backUp()
    const names = Object.keys(await tree(at('drive', '.app', 'library')))
    expect(names.some((n) => /[:?]/.test(n) || n === 'con.json')).toBe(false)
    expect(new Set(names.map((n) => n.toLowerCase())).size).toBe(names.length)
    const before = await tree(at('a'))
    await computer('b', PC_B).bringBack()
    expect(await tree(at('b'))).toEqual(before)
    // And the next backup finds them again.
    expect(await pc.backUp()).toMatchObject({ added: 0, replaced: 0 })
  })
})

describe('a backup that goes wrong', () => {
  it('stopped part way leaves the last finished backup whole, and the next one carries on', async () => {
    const pc = await used()
    await pc.backUp()
    const finished = (await pc.points())[0].record
    for (let i = 0; i < 6; i++) await write(pc.file('library', `new-${i}.json`), `new ${i}`)
    await write(pc.file('library', 'one.json'), 'changed')

    const stop = new AbortController()
    let steps = 0
    expect(await stopCode(pc.backUp({ signal: stop.signal, onProgress: () => ++steps === 4 && stop.abort() }))).toBe('stopped')
    expect((await pc.points())[0].record).toBe(finished)
    expect(await read(at('drive', '.app', 'library', 'one.json'))).toBe('{"id":"one"}')

    const result = await pc.backUp()
    expect(result.added).toBeLessThan(6)
    expect(result.files).toBe(11)
    await computer('b', PC_B).bringBack()
    expect(await tree(at('b'))).toEqual(await tree(at('a')))
  })

  it('a first backup that stopped takes its own older copy of a changed file as its own', async () => {
    const pc = await used()
    const stop = new AbortController()
    expect(await stopCode(pc.backUp({ signal: stop.signal, onProgress: () => stop.abort() }))).toBe('stopped')
    const [copied] = Object.keys(await tree(at('drive', 'Recordings'))).filter((n) => !n.endsWith('.tusks-not-lore'))
    await write(pc.file('recordings', copied), 'changed since')
    await pc.backUp()
    expect(await read(at('drive', 'Recordings', copied))).toBe('changed since')
    expect(Object.keys(await tree(at('drive', 'Recordings'))).some((n) => n.includes('(from'))).toBe(false)
  })

  it('names every file it cannot read, and backs up the rest', async () => {
    const pc = await used()
    await pc.backUp()
    await fs.symlink(at('nowhere'), pc.file('library', 'broken'))
    await fs.mkdir(at('elsewhere'))
    await fs.symlink(at('elsewhere'), pc.file('library', 'linked-folder'))
    await write(pc.file('library', 'two.json'), '2')
    expect(await pc.backUp()).toMatchObject({ added: 1 })
    expect(pc.problem()).toMatchObject({ code: 'incomplete', files: ['.app/library/broken', '.app/library/linked-folder'] })
    // The same ones the next time make no new record.
    await pc.backUp()
    expect(await pc.points()).toHaveLength(2)
  })

  it('stops before the first byte when the disk is too full', async () => {
    const pc = await used()
    vi.spyOn(fs, 'statfs').mockResolvedValue({ bavail: 1, bsize: 100, blocks: 10 } as never)
    expect(await stopCode(pc.backUp())).toBe('disk-full')
    expect(await exists(at('drive', 'Recordings'))).toBe(false)
  })

  it('refuses the empty folder a missing drive leaves, and a different folder', async () => {
    const pc = await used()
    await pc.backUp()
    await fs.rename(at('drive'), at('unplugged'))
    expect(await stopCode(pc.backUp())).toBe('unreachable')
    await fs.mkdir(at('drive'))
    expect(await stopCode(pc.backUp())).toBe('unmarked-folder')
    expect(await fs.readdir(at('drive'))).toEqual([])
    await write(at('drive', 'campaign-folder.json'), JSON.stringify({ id: 'other', name: '', kind: 'main', layoutVersion: 1 }))
    expect(await stopCode(pc.backUp())).toBe('other-folder')
    await fs.rm(at('drive'), { recursive: true })
    await fs.rename(at('unplugged'), at('drive'))
    expect(await pc.backUp()).toMatchObject({ added: 0 })
  })

  it('stops when most of the work has gone from the app, until told it was on purpose', async () => {
    const pc = await used()
    await pc.backUp()
    await fs.rm(pc.file('recordings'), { recursive: true })
    expect(await stopCode(pc.backUp())).toBe('many-gone')
    expect(await pc.backUp({ consent: { manyGone: true } })).toMatchObject({ removedInApp: 3 })
    expect(await exists(at('drive', 'Recordings', 's1', 'manifest.json'))).toBe(true)
  })

  it('finds a damaged copy when asked to read everything, and saves a good one beside it', async () => {
    const pc = await used()
    await pc.backUp()
    const copy = at('drive', 'Recordings', 's1', 'audio', 'u1', 'track.flac')
    const { atime, mtime } = await fs.stat(copy)
    await fs.writeFile(copy, 'y'.repeat(5000))
    await fs.utimes(copy, atime, mtime)
    expect((await previewRestore(await computer('b', PC_B).restoreRun())).damaged).toEqual(['Recordings/s1/audio/u1/track.flac'])
    await pc.backUp({ thorough: true })
    await computer('b', PC_B).bringBack()
    expect(await tree(at('b'))).toEqual(await tree(at('a')))
    expect(await read(copy)).toBe('y'.repeat(5000))
  })
})

describe('two computers and one folder', () => {
  it('an empty app does not become the newest backup of a full one', async () => {
    await (await used()).backUp()
    const before = await tree(at('drive'))
    const empty = computer('b', PC_B)
    await write(empty.file('settings.json'), '{}')
    expect(await stopCode(empty.backUp())).toBe('other-backup')
    expect(await tree(at('drive'))).toEqual(before)
  })

  it('sharing it adds up, and the same session changed on both keeps both', async () => {
    const a = await used()
    await a.backUp()
    const b = computer('b', PC_B)
    await write(b.file('library', 'one.json'), 'b version')
    await write(b.file('library', 'two.json'), 'only on b')
    await write(b.file('settings.json'), '{"theme":"light"}')
    await b.backUp({ consent: { join: true } })
    await write(a.file('library', 'one.json'), 'a second version')
    await a.backUp()

    const files = await tree(at('drive', '.app'))
    expect(Object.keys(files).filter((n) => n.startsWith('library')).sort()).toEqual(['library/one (from bbbbbbbb).json', 'library/one.json', 'library/two.json'])
    for (const [name, id, pc] of [['c', PC_A, a], ['d', PC_B, b]] as const) {
      const record = (await pc.points()).find((p) => p.thisComputer)!.record
      const fresh = computer(name, id)
      await fresh.bringBack({ record })
      expect(await tree(at(name))).toEqual(await tree(pc.file()))
    }
  })

  it('a file someone changed in the backup folder is left as they made it', async () => {
    const pc = await used()
    await pc.backUp()
    await write(at('drive', '.app', 'library', 'one.json'), 'edited in the folder')
    await write(pc.file('library', 'one.json'), 'changed in the app')
    await pc.backUp()
    expect(await read(at('drive', '.app', 'library', 'one.json'))).toBe('edited in the folder')
    expect(await read(at('drive', '.app', 'library', 'one (from aaaaaaaa).json'))).toBe('changed in the app')
  })
})

describe('older and newer versions', () => {
  it('neither writes to nor reads a folder a newer version made', async () => {
    const pc = await used()
    await pc.backUp()
    const file = at('drive', 'campaign-folder.json')
    const original = await read(file)
    await write(file, JSON.stringify({ ...JSON.parse(original), layoutVersion: 2 }))
    expect(await stopCode(pc.backUp())).toBe('newer-version')
    expect(await stopCode(pc.points())).toBe('newer-version')
    await write(file, original)

    const at1 = (await pc.points())[0].record
    await write(at('drive', 'Records', 'tomes', '000009 2027-01-01 10-00-00-000 cccccccc.json'), JSON.stringify({ ...JSON.parse(await read(at('drive', at1))), format: 3 }))
    expect(await stopCode(pc.backUp())).toBe('newer-version')
    expect(await pc.points()).toHaveLength(1)
  })

  it('keeps fields it does not know in the folder file, and says when the backup is from a newer app', async () => {
    const pc = await used()
    await write(at('drive', 'campaign-folder.json'), '{"id":"x","name":"N","kind":"main","layoutVersion":1,"later":true}')
    await pc.backUp()
    expect(await read(at('drive', 'campaign-folder.json'))).toContain('"later":true')
    const older = computer('b', PC_B)
    older.as.appVersion = '2.9.4'
    expect((await previewRestore(await older.restoreRun())).newerApp).toBe(true)
  })

  it('passes over a record that is half written or was edited', async () => {
    const pc = await used()
    await pc.backUp()
    const good = (await pc.points())[0].record
    await write(at('drive', 'Records', 'tomes', '002999 2027-01-01 10-00-00-000 aaaaaaaa.json'), (await read(at('drive', good))).slice(0, 300))
    const edited = JSON.parse(await read(at('drive', good)))
    edited.sequence = 99
    edited.files[0].key = '../../outside'
    await write(at('drive', 'Records', 'tomes', '002998 2027-01-01 10-00-00-000 aaaaaaaa.json'), JSON.stringify(edited))
    expect((await pc.points()).map((p) => p.record)).toEqual([good])
  })
})

describe('bringing a backup back', () => {
  it('adds, and keeps both versions of what differs', async () => {
    await (await used()).backUp()
    const b = computer('b', PC_B)
    await write(b.file('library', 'one.json'), 'my own')
    await write(b.file('settings.json'), '{"theme":"mine"}')
    const { result } = await b.bringBack()
    expect(result.keptBoth).toBe(1)
    expect(await read(b.file('library', 'one.json'))).toBe('my own')
    const beside = Object.keys(await tree(b.file('library'))).find((n) => n.includes('from backup'))!
    expect(await read(b.file('library', beside))).toBe('{"id":"one"}')
    expect(await read(b.file('settings.json'))).toBe('{"theme":"mine"}')
    // Again: nothing piles up.
    const before = await tree(at('b'))
    await b.bringBack()
    expect(await tree(at('b'))).toEqual(before)
  })

  it('settings nobody has changed here come back, and the defaults are kept', async () => {
    await (await used()).backUp()
    const b = computer('b', PC_B)
    await write(b.file('settings.json'), '{"theme":"default"}')
    await b.bringBack()
    expect(await read(b.file('settings.json'))).toBe('{"theme":"dark"}')
    expect(Object.values(await tree(b.file('earlier')))).toHaveLength(1)
  })

  it('stopped part way carries on the next time', async () => {
    await (await used()).backUp()
    const b = computer('b', PC_B)
    const run = await b.restoreRun()
    const { token } = await previewRestore(run)
    const stop = new AbortController()
    expect(await stopCode(restore({ ...run, token, signal: stop.signal, onProgress: (n) => n === 2 && stop.abort() }))).toBe('stopped')
    const name = createHash('sha256').update('manifest.json').digest('hex').slice(0, 16)
    await write(b.file('recordings', 's2', `${name}.restoring`), 'half')
    await b.bringBack()
    expect(await tree(at('b'))).toEqual(await tree(at('a')))
  })

  it('refuses when something changed since the preview', async () => {
    await (await used()).backUp()
    const b = computer('b', PC_B)
    const run = await b.restoreRun()
    const { token } = await previewRestore(run)
    await write(b.file('library', 'one.json'), 'just saved')
    expect(await stopCode(restore({ ...run, token }))).toBe('preview-changed')
    expect(Object.keys(await tree(at('b')))).toEqual(['library/one.json'])
  })

  it('says which files have no good copy, brings back the rest', async () => {
    await (await used()).backUp()
    await fs.rm(at('drive', 'Recordings', 's2', 'manifest.json'))
    const b = computer('b', PC_B)
    const run = await b.restoreRun()
    const preview = await previewRestore(run)
    expect(preview.damaged).toEqual(['Recordings/s2/manifest.json'])
    expect(await restore({ ...run, token: preview.token })).toMatchObject({ notBack: ['Recordings/s2/manifest.json'] })
    expect(await read(b.file('library', 'one.json'))).toBe('{"id":"one"}')
  })

  it('stops before the first byte when this computer is too full', async () => {
    await (await used()).backUp()
    const b = computer('b', PC_B)
    const run = await b.restoreRun()
    const { token } = await previewRestore(run)
    vi.spyOn(fs, 'statfs').mockResolvedValue({ bavail: 1, bsize: 100, blocks: 10 } as never)
    expect(await stopCode(restore({ ...run, token }))).toBe('disk-full')
    expect(await exists(at('b'))).toBe(false)
  })

  it('never follows a link out of the backup folder', async () => {
    const pc = await used()
    await pc.backUp()
    await fs.rename(at('drive', '.app', 'library'), at('outside'))
    await fs.symlink(at('outside'), at('drive', '.app', 'library'))
    await write(pc.file('library', 'three.json'), 'three')
    await pc.backUp()
    expect(pc.problem()).toMatchObject({ code: 'incomplete', files: ['.app/library/one.json', '.app/library/three.json'] })
    expect(await exists(at('outside', 'three.json'))).toBe(false)
  })
})
