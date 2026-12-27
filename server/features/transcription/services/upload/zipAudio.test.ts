// Unpacking a zip's audio, and what a stopped or failed import leaves behind.

import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import AdmZip from 'adm-zip'
import { promises as fs } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { extractAudioFromZip } from './zipAudio.js'
import { markImporting, sweepUnfinishedUploads, uploadFileName, unzipDirName } from './sweepUploads.js'
import { appendMultitrackUpload, extractMultitrackUpload } from './extractMultitrack.js'
import { listSessions, readManifest } from '../sessions/sessionManifest.js'

const hasFfmpeg = spawnSync(process.env.FFMPEG_PATH || 'ffmpeg', ['-version'], { stdio: 'ignore' }).status === 0

let root: string
let prior: string | undefined
beforeAll(() => {
  prior = process.env.TUSKS_SESSIONS_DIR
})
beforeEach(async () => {
  root = await fs.mkdtemp(path.join(os.tmpdir(), 'tusks-zip-'))
  process.env.TUSKS_SESSIONS_DIR = path.join(root, 'sessions')
})
afterEach(async () => {
  vi.restoreAllMocks()
  await fs.rm(root, { recursive: true, force: true })
})
afterAll(() => {
  if (prior === undefined) delete process.env.TUSKS_SESSIONS_DIR
  else process.env.TUSKS_SESSIONS_DIR = prior
})

async function writeZip(files: Record<string, string | Buffer>, name = 'a.zip'): Promise<string> {
  const zip = new AdmZip()
  for (const [entry, body] of Object.entries(files)) zip.addFile(entry, Buffer.from(body))
  const target = path.join(root, name)
  zip.writeZip(target)
  return target
}

const unpack = (zip: string) =>
  extractAudioFromZip(zip, path.join(root, 'work'), 'a.zip', path.join(root, 'dest'))

describe('extractAudioFromZip', () => {
  it("unpacks the audio, in folders too, with the recorder's own note of when it was made, and nothing else", async () => {
    const zip = await writeZip({
      '1-alpha.flac': 'one',
      'inner/2-beta.WAV': 'two',
      'info.txt': 'notes',
      'raw.dat': 'x',
      '__MACOSX/._1-alpha.flac': 'x',
      '._1-alpha.flac': 'x',
    })
    await unpack(zip)
    const found = await fs.readdir(path.join(root, 'work'), { recursive: true })
    expect(found.map((f) => f.replaceAll('\\', '/')).sort()).toEqual(['1-alpha.flac', 'info.txt', 'inner', 'inner/2-beta.WAV'])
    expect(await fs.readFile(path.join(root, 'work', 'inner', '2-beta.WAV'), 'utf8')).toBe('two')
  })

  it('reads UTF-8 names a zip did not flag, and the old DOS ones', async () => {
    const zip = new AdmZip()
    zip.addFile('1-José.flac', Buffer.from('one'))
    zip.addFile('2-QQQ.flac', Buffer.from('two'))
    const target = path.join(root, 'a.zip')
    zip.writeZip(target)
    // 0x82 is "é" in the DOS code page and is not UTF-8.
    const bytes = await fs.readFile(target)
    // Unflag every name, in each file's own header and in the index.
    for (const [signature, at] of [['PK\u0003\u0004', 6], ['PK\u0001\u0002', 8]] as const) {
      for (let h = bytes.indexOf(signature); h >= 0; h = bytes.indexOf(signature, h + 4)) {
        bytes.writeUInt16LE(bytes.readUInt16LE(h + at) & ~0x800, h + at)
      }
    }
    for (let at = bytes.indexOf('QQQ'); at >= 0; at = bytes.indexOf('QQQ')) bytes.set([0x52, 0x82, 0x6e], at)
    await fs.writeFile(target, bytes)
    await unpack(target)
    expect((await fs.readdir(path.join(root, 'work'))).sort()).toEqual(['1-José.flac', '2-Rén.flac'])
  })

  it.skipIf(process.platform !== 'linux')('calls a full disk a full disk, not a damaged zip', async () => {
    const zip = await writeZip({ '1-alpha.flac': Buffer.alloc(1 << 20, 1) })
    await fs.mkdir(path.join(root, 'work'), { recursive: true })
    await fs.symlink('/dev/full', path.join(root, 'work', '1-alpha.flac'))
    await expect(unpack(zip)).rejects.toMatchObject({ code: 'ENOSPC' })
  })

  it('says so when the file is not a zip', async () => {
    const bad = path.join(root, 'a.zip')
    await fs.writeFile(bad, 'not a zip at all')
    await expect(unpack(bad)).rejects.toMatchObject({ status: 400, message: expect.stringContaining('could not be unzipped') })
  })

  it('says so when a file inside arrives damaged', async () => {
    const zip = new AdmZip()
    zip.addFile('1-alpha.flac', Buffer.from('AAAAAAAAAAAAAAAA'))
    zip.getEntries()[0].header.method = 0
    const target = path.join(root, 'a.zip')
    zip.writeZip(target)
    const bytes = await fs.readFile(target)
    bytes[bytes.indexOf('AAAA')] = 0x42
    await fs.writeFile(target, bytes)
    await expect(unpack(target)).rejects.toMatchObject({ status: 400 })
  })

  it('refuses before writing anything when the disk has no room', async () => {
    const zip = await writeZip({ '1-alpha.flac': 'one' })
    vi.spyOn(fs, 'statfs').mockResolvedValue({ bavail: 10, bsize: 4096 } as never)
    await expect(unpack(zip)).rejects.toMatchObject({ status: 507 })
    expect(await fs.readdir(path.join(root, 'work'))).toEqual([])
  })
})

describe('sweepUnfinishedUploads', () => {
  const gone = 999_999_999

  it('removes what a stopped run left and nothing else', async () => {
    const tmp = path.join(root, 'tmp')
    const sessions = path.join(root, 'sessions')
    expect(uploadFileName('same.zip')).not.toBe(uploadFileName('same.zip'))
    const leftovers = [`p${gone}-abc-a.zip`, `unzip-p${gone}-xyz`, uploadFileName('mine.zip'), unzipDirName()]
    const kept = ['abc-old-style.zip', `p${process.ppid}-abc-busy.zip`]
    await fs.mkdir(tmp, { recursive: true })
    for (const name of [...leftovers, ...kept]) await fs.writeFile(path.join(tmp, name), 'x')

    const make = async (id: string, files: string[]) => {
      await fs.mkdir(path.join(sessions, id, 'audio'), { recursive: true })
      for (const f of files) await fs.writeFile(path.join(sessions, id, f), '{}')
    }
    await make('half', [`importing-${gone}`])
    await make('finished', [`importing-${gone}`, 'manifest.json'])
    await make('busy', [`importing-${process.ppid}`])
    await make('unmarked', [])

    await sweepUnfinishedUploads(tmp, sessions)

    expect((await fs.readdir(tmp)).sort()).toEqual(kept.sort())
    expect((await fs.readdir(sessions)).sort()).toEqual(['busy', 'finished', 'unmarked'])
    expect((await fs.readdir(path.join(sessions, 'finished'))).sort()).toEqual(['audio', 'manifest.json'])
  })

  it('clears its own marker once an import has saved', async () => {
    const folder = path.join(root, 'sessions', 's1')
    const done = await markImporting(folder)
    expect(await fs.readdir(folder)).toEqual([`importing-${process.pid}`])
    await done()
    expect(await fs.readdir(folder)).toEqual([])
  })
})

describe.skipIf(!hasFfmpeg)('an import that stops part way', () => {
  async function wav(name: string): Promise<string> {
    const target = path.join(root, name)
    spawnSync(process.env.FFMPEG_PATH || 'ffmpeg', ['-y', '-f', 'lavfi', '-i', 'anullsrc=r=16000:cl=mono', '-t', '1', target])
    return target
  }

  /** The second file fails to move, after the first is already in place. */
  function failSecondMove(): void {
    const rename = fs.rename.bind(fs)
    let calls = 0
    vi.spyOn(fs, 'rename').mockImplementation(async (from, to) => {
      if (String(from).endsWith('.wav') && ++calls === 2) throw new Error('disk gone')
      return rename(from, to)
    })
  }

  it('leaves no session behind for a new upload', async () => {
    const inputs = [
      { path: await wav('1-alpha.wav'), originalName: '1-alpha.wav' },
      { path: await wav('2-beta.wav'), originalName: '2-beta.wav' },
    ]
    failSecondMove()
    await expect(extractMultitrackUpload({ inputs })).rejects.toThrow('disk gone')
    expect(await listSessions()).toEqual([])
    expect(await fs.readdir(path.join(root, 'sessions'))).toEqual([])
  })

  it('keeps every part when two are added at once', async () => {
    const first = await extractMultitrackUpload({
      inputs: [{ path: await wav('1-alpha.wav'), originalName: '1-alpha.wav' }],
    })
    const add = async (name: string) =>
      appendMultitrackUpload({ sessionId: first.sessionId, inputs: [{ path: await wav(name), originalName: name }] })
    const [beta, gamma] = await Promise.all([add('2-beta.wav'), add('3-gamma.wav')])
    const manifest = await readManifest(first.sessionId)
    expect(manifest?.participants).toHaveLength(3)
    expect(gamma.chunks[0].startedAtMs).toBeGreaterThan(beta.chunks[0].startedAtMs)
  })

  it('leaves an existing session exactly as it was', async () => {
    const first = await extractMultitrackUpload({
      inputs: [{ path: await wav('1-alpha.wav'), originalName: '1-alpha.wav' }],
    })
    const before = await readManifest(first.sessionId)
    const inputs = [
      { path: await wav('2-beta.wav'), originalName: '2-beta.wav' },
      { path: await wav('3-gamma.wav'), originalName: '3-gamma.wav' },
    ]
    failSecondMove()
    await expect(appendMultitrackUpload({ sessionId: first.sessionId, inputs })).rejects.toThrow('disk gone')
    expect(await readManifest(first.sessionId)).toEqual(before)
    const audio = await fs.readdir(path.join(root, 'sessions', first.sessionId, 'audio'), { recursive: true })
    expect(audio.filter((f) => String(f).endsWith('.wav'))).toHaveLength(1)
  })
})
