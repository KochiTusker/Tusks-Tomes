// The recording zips a person uploads stay with the session, byte for byte,
// and come back with one download.

import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import AdmZip from 'adm-zip'
import { promises as fs } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { withRouter } from '../../../../testing/httpFixture.js'
import { sessionsRouter } from '../../routes/sessions.js'
import { uploadRouter } from '../../routes/upload.js'
import { readManifest } from '../sessions/sessionManifest.js'
import { appendMultitrackUpload, deleteSessionAudio, extractMultitrackUpload } from './extractMultitrack.js'
import { deleteOriginals, listOriginals } from './originals.js'
import { sweepUnfinishedUploads } from './sweepUploads.js'

const hasFfmpeg = spawnSync(process.env.FFMPEG_PATH || 'ffmpeg', ['-version'], { stdio: 'ignore' }).status === 0

let root: string
let track: Buffer
let prior: string | undefined
let uploads = 0

beforeAll(async () => {
  prior = process.env.TUSKS_SESSIONS_DIR
})
beforeEach(async () => {
  root = await fs.mkdtemp(path.join(os.tmpdir(), 'tusks-originals-'))
  process.env.TUSKS_SESSIONS_DIR = path.join(root, 'sessions')
  const wav = path.join(root, 'track.wav')
  spawnSync(process.env.FFMPEG_PATH || 'ffmpeg', ['-y', '-f', 'lavfi', '-i', 'anullsrc=r=16000:cl=mono', '-t', '1', wav])
  track = await fs.readFile(wav).catch(() => Buffer.alloc(0))
})
afterEach(async () => {
  vi.restoreAllMocks()
  await fs.rm(root, { recursive: true, force: true })
})
afterAll(() => {
  if (prior === undefined) delete process.env.TUSKS_SESSIONS_DIR
  else process.env.TUSKS_SESSIONS_DIR = prior
})

/** An upload as multer leaves it: a temporary file and the name it came with. */
async function upload(originalName: string, speaker = '1-alpha'): Promise<{ path: string; originalName: string; body: Buffer }> {
  const zip = new AdmZip()
  zip.addFile(`${speaker}.wav`, track)
  zip.addFile('info.txt', Buffer.from(originalName))
  const body = zip.toBuffer()
  const file = path.join(root, `tmp-${++uploads}`)
  await fs.writeFile(file, body)
  return { path: file, originalName, body }
}

const originalDir = (id: string) => path.join(root, 'sessions', id, 'original')

/** Renames into `original/` behave as if the upload sat on another disk. */
function onAnotherDisk(): void {
  const rename = fs.rename.bind(fs)
  vi.spyOn(fs, 'rename').mockImplementation(async (from, to) => {
    const inOriginal = (file: unknown) => path.basename(path.dirname(String(file))) === 'original'
    if (inOriginal(to) && !inOriginal(from)) throw Object.assign(new Error('other disk'), { code: 'EXDEV' })
    return rename(from, to)
  })
}

describe.skipIf(!hasFfmpeg)('keeping the original zip', () => {
  it('keeps it unchanged, lists it, and leaves the temporary copy gone', async () => {
    const zip = await upload('Session 1.zip')
    const { sessionId, originalsNotKept } = await extractMultitrackUpload({ inputs: [zip] })
    expect(originalsNotKept).toBeUndefined()
    expect(await listOriginals(sessionId)).toEqual([{ filename: 'Session 1.zip', bytes: zip.body.length }])
    expect((await fs.readFile(path.join(originalDir(sessionId), 'Session 1.zip'))).equals(zip.body)).toBe(true)
    await expect(fs.stat(zip.path)).rejects.toMatchObject({ code: 'ENOENT' })
  })

  it('never lets a second zip of the same name replace the first', async () => {
    const one = await upload('craig.zip')
    const { sessionId } = await extractMultitrackUpload({ inputs: [one] })
    const two = await upload('CRAIG.zip', '2-beta')
    await appendMultitrackUpload({ sessionId, inputs: [two] })
    expect((await listOriginals(sessionId)).map((o) => o.filename).sort()).toEqual(['CRAIG (2).zip', 'craig.zip'])
    expect((await fs.readFile(path.join(originalDir(sessionId), 'craig.zip'))).equals(one.body)).toBe(true)
    expect((await fs.readFile(path.join(originalDir(sessionId), 'CRAIG (2).zip'))).equals(two.body)).toBe(true)
  })

  it.each([
    ['../../escape.zip', '....escape.zip'],
    ['CON.zip', 'recording.zip'],
    [`${'a'.repeat(300)}.zip`, `${'a'.repeat(60)}.zip`],
    [`${'😀'.repeat(70)}.zip`, `${'😀'.repeat(60)}.zip`],
    ['.craig.zip', '.craig.zip'],
    ['Tisch: Zürich?.ZIP', 'Tisch Zürich.zip'],
  ])('keeps %s inside the session under a usable name', async (name, kept) => {
    const { sessionId } = await extractMultitrackUpload({ inputs: [await upload(name)] })
    expect(await fs.readdir(originalDir(sessionId))).toEqual([kept])
  })

  it('copies it from another disk', async () => {
    onAnotherDisk()
    const zip = await upload('craig.zip')
    const { sessionId } = await extractMultitrackUpload({ inputs: [zip] })
    expect((await fs.readFile(path.join(originalDir(sessionId), 'craig.zip'))).equals(zip.body)).toBe(true)
  })

  it('still imports the tracks when the zip cannot be kept, and says which', async () => {
    onAnotherDisk()
    vi.spyOn(fs, 'copyFile').mockImplementation(async (_from, to) => {
      await fs.writeFile(to as string, 'part')
      throw Object.assign(new Error('full'), { code: 'ENOSPC' })
    })
    vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    const result = await extractMultitrackUpload({ inputs: [await upload('craig.zip')] })
    expect(result.originalsNotKept).toEqual(['craig.zip'])
    expect(result.tracks).toHaveLength(1)
    const manifest = await readManifest(result.sessionId)
    expect(manifest?.participants).toHaveLength(1)
    expect(await fs.readdir(originalDir(result.sessionId))).toEqual([])
  })

  it('takes back only its own zip when adding a part fails', async () => {
    const { sessionId } = await extractMultitrackUpload({ inputs: [await upload('one.zip')] })
    const before = await readManifest(sessionId)
    const rename = fs.rename.bind(fs)
    vi.spyOn(fs, 'rename').mockImplementation(async (from, to) => {
      if (path.basename(String(to)) === 'manifest.json') throw new Error('disk gone')
      return rename(from, to)
    })
    await expect(appendMultitrackUpload({ sessionId, inputs: [await upload('two.zip', '2-beta')] })).rejects.toThrow('disk gone')
    expect(await readManifest(sessionId)).toEqual(before)
    expect(await fs.readdir(originalDir(sessionId))).toEqual(['one.zip'])
  })

  it('stays when the tracks are deleted to free space', async () => {
    const { sessionId } = await extractMultitrackUpload({ inputs: [await upload('one.zip')] })
    await deleteSessionAudio(sessionId)
    expect(await fs.readdir(originalDir(sessionId))).toEqual(['one.zip'])
  })

  it('downloads whole or from where a download stopped, and nothing outside the kept zips', async () => {
    const zip = await upload('Sesja Łódź.zip')
    const { sessionId } = await extractMultitrackUpload({ inputs: [zip] })
    const hidden = await upload('.craig.zip')
    await appendMultitrackUpload({ sessionId, inputs: [hidden] })
    await withRouter('/api/sessions', sessionsRouter(), async (base) => {
      const at = (name: string) => `${base}/${sessionId}/original/${encodeURIComponent(name)}`
      const whole = await fetch(at('Sesja Łódź.zip'))
      expect(whole.headers.get('content-disposition')).toContain("filename*=UTF-8''Sesja%20%C5%81%C3%B3d%C5%BA.zip")
      expect(Buffer.from(await whole.arrayBuffer()).equals(zip.body)).toBe(true)
      const rest = await fetch(at('Sesja Łódź.zip'), { headers: { Range: 'bytes=100-' } })
      expect(rest.status).toBe(206)
      expect(Buffer.from(await rest.arrayBuffer()).equals(zip.body.subarray(100))).toBe(true)
      expect(Buffer.from(await (await fetch(at('.craig.zip'))).arrayBuffer()).equals(hidden.body)).toBe(true)
      const beyond = await fetch(at('Sesja Łódź.zip'), { headers: { Range: 'bytes=99999999-' } })
      expect(beyond.status).toBe(416)
      for (const name of ['other.zip', '../manifest.json', '../../x', '']) {
        const res = await fetch(at(name))
        expect(res.status, name).toBe(404)
        await res.arrayBuffer()
      }
    })
  })

  it('downloads one audio file of the session, and nothing the session does not list', async () => {
    const { sessionId } = await extractMultitrackUpload({ inputs: [await upload('one.zip')] })
    const owner = (await readManifest(sessionId))!.participants[0]
    const name = owner.utterances[0].filename
    await withRouter('/api/sessions', sessionsRouter(), async (base) => {
      const at = (who: string, file: string) => fetch(`${base}/${sessionId}/audio/${encodeURIComponent(who)}/${encodeURIComponent(file)}`)
      const saved = await at(owner.discordUserId, name)
      expect(saved.headers.get('content-disposition')).toContain(name)
      expect(Buffer.from(await saved.arrayBuffer()).equals(track)).toBe(true)
      for (const [who, file] of [[owner.discordUserId, 'other.wav'], [owner.discordUserId, '../../manifest.json'], ['..', 'manifest.json'], ['nobody', name]]) {
        const res = await at(who, file)
        expect(res.status, `${who}/${file}`).toBe(404)
        await res.arrayBuffer()
      }
    })
    await deleteSessionAudio(sessionId)
    await withRouter('/api/sessions', sessionsRouter(), async (base) => {
      const res = await fetch(`${base}/${sessionId}/audio/${encodeURIComponent(owner.discordUserId)}/${encodeURIComponent(name)}`)
      expect(res.status).toBe(404)
      await res.arrayBuffer()
    })
  })

  it('takes two files with the same name in one upload, in the order given', async () => {
    const [one, two] = [await upload('craig.zip'), await upload('craig.zip', '2-beta')]
    const result = await extractMultitrackUpload({ inputs: [one, two], fileOrder: ['craig.zip', 'craig.zip'] })
    expect(result.tracks.map((t) => t.displayName)).toEqual(['alpha', 'beta'])
    expect((await listOriginals(result.sessionId)).map((o) => o.bytes).sort()).toEqual([one.body.length, two.body.length].sort())
  })

  it('names what is on disk: a zip a backup brought back, and none that was half copied', async () => {
    const { sessionId } = await extractMultitrackUpload({ inputs: [await upload('one.zip')] })
    expect(await deleteOriginals(sessionId)).toBeGreaterThan(0)
    expect(await listOriginals(sessionId)).toEqual([])
    await fs.mkdir(originalDir(sessionId))
    await fs.writeFile(path.join(originalDir(sessionId), 'one.zip'), 'back')
    await fs.writeFile(path.join(originalDir(sessionId), 'importing-999999999'), 'half')
    expect(await listOriginals(sessionId)).toEqual([{ filename: 'one.zip', bytes: 4 }])
    await sweepUnfinishedUploads(path.join(root, 'tmp'), path.join(root, 'sessions'))
    expect(await fs.readdir(originalDir(sessionId))).toEqual(['one.zip'])
  })

  it('never takes a name it could not check', async () => {
    const one = await upload('craig.zip')
    const { sessionId } = await extractMultitrackUpload({ inputs: [one] })
    const readdir = fs.readdir.bind(fs)
    vi.spyOn(fs, 'readdir').mockImplementation((async (dir: string, o: never) => {
      if (dir === originalDir(sessionId)) throw Object.assign(new Error('busy'), { code: 'EMFILE' })
      return readdir(dir, o)
    }) as never)
    vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    const added = await appendMultitrackUpload({ sessionId, inputs: [await upload('craig.zip', '2-beta')] })
    expect(added.originalsNotKept).toEqual(['craig.zip'])
    expect((await fs.readFile(path.join(originalDir(sessionId), 'craig.zip'))).equals(one.body)).toBe(true)
  })

  it('is deleted on its own when asked, leaving tracks and transcript', async () => {
    const zip = await upload('one.zip')
    const { sessionId } = await extractMultitrackUpload({ inputs: [zip] })
    await fs.writeFile(path.join(root, 'sessions', sessionId, 'session.sbv'), 'words')
    const before = await readManifest(sessionId)
    const added = upload('two.zip', '2-beta')
    await withRouter('/api/sessions', uploadRouter(), async (base) => {
      const res = await fetch(`${base}/${sessionId}/original`, { method: 'DELETE' })
      expect(await res.json()).toEqual({ ok: true, bytesFreed: zip.body.length })
    })
    expect(await readManifest(sessionId)).toEqual(before)
    // A part that arrives while the zips are being deleted keeps its own.
    await withRouter('/api/sessions', uploadRouter(), async (base) => {
      const rm = fs.rm.bind(fs)
      let adding: Promise<unknown> = Promise.resolve()
      vi.spyOn(fs, 'rm').mockImplementationOnce(async (dir, o) => {
        adding = appendMultitrackUpload({ sessionId, inputs: [await added] })
        await new Promise((done) => setTimeout(done, 300))
        return rm(dir, o)
      })
      await (await fetch(`${base}/${sessionId}/original`, { method: 'DELETE' })).json()
      await adding
    })
    expect((await listOriginals(sessionId)).map((o) => o.filename)).toEqual(['two.zip'])
    expect((await readManifest(sessionId))?.participants).toHaveLength(2)
    expect((await fs.readdir(path.join(root, 'sessions', sessionId))).sort()).toEqual(['audio', 'manifest.json', 'original', 'session.sbv'])
  })
})
