// The log says which track by number: a track's file name and folder carry a
// player's Discord name or account number.

import { afterEach, describe, expect, it, vi } from 'vitest'
import AdmZip from 'adm-zip'
import { promises as fs } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { withRouter } from '../../../testing/httpFixture.js'
import { uploadRouter } from '../routes/upload.js'
import { forLog } from './logged.js'

const ACCOUNT = '123456789012345678'

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllEnvs()
})

describe('forLog', () => {
  it.each([
    ["ENOENT: no such file, open '/tomes/uploads/p12-ab-3-pc_alpha.flac'", "ENOENT: no such file, open '/tomes/uploads/<file>.flac'"],
    ['could not read 3-pc alpha.aac: invalid data', 'could not read <file>.aac: invalid data'],
    [`C:\\Tomes\\audio\\${ACCOUNT}\\u_ab12cd34.OGG is empty`, 'C:\\Tomes\\audio\\<account>\\<file>.OGG is empty'],
    ['rmdir /tomes/audio/u_5e1f00aa/u_ab12cd34', 'rmdir /tomes/audio/<track>/u_ab12cd34'],
  ])('leaves the track out of %s', (said, logged) => {
    expect(forLog(said)).toBe(logged)
  })

  it('leaves everything else as it was', () => {
    const line = 'GPU job 2026-12-24: 12 pieces, 300 s of 900 s sent, CUDA error 4 at worker.ts:585'
    expect(forLog(line)).toBe(line)
    expect(forLog(new Error('disk full'))).toContain('disk full\n    at ')
  })
})

describe('an upload that fails', () => {
  async function upload(name: string, bytes: Buffer): Promise<{ page: string; log: string }> {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'tusks-tomes-test-logged-'))
    vi.stubEnv('TUSKS_SESSIONS_DIR', dir)
    const printed: unknown[] = []
    for (const kind of ['log', 'warn', 'error'] as const) vi.spyOn(console, kind).mockImplementation((...said) => void printed.push(...said))
    const form = new FormData()
    form.append('files', new Blob([new Uint8Array(bytes)]), name)
    try {
      const page = await withRouter('/api/sessions', uploadRouter(), async (base) => (await fetch(`${base}/upload-multitrack`, { method: 'POST', body: form })).text())
      return { page, log: printed.map(String).join('\n') }
    } finally {
      await fs.rm(dir, { recursive: true, force: true })
    }
  }

  it.each([
    ['3-pc-alpha.aac', 'Track 3 (.aac)'],
    [`${ACCOUNT}-pc-alpha.aac`, 'Track 1 (.aac)'],
  ])('names %s on the page and by its number in the log', async (track, logged) => {
    const zip = new AdmZip()
    zip.addFile(track, Buffer.from('not audio at all'))
    const { page, log } = await upload('session.zip', zip.toBuffer())
    expect(page).toContain(`${track} is not audio Tomes can read`)
    expect(log).toContain(`${logged} is not audio Tomes can read`)
    expect(log).not.toMatch(/pc-alpha|\d{17}/)
  })

  it('does the same when ffmpeg is missing', async () => {
    vi.stubEnv('FFMPEG_PATH', path.join(os.tmpdir(), 'no-ffmpeg-here'))
    const { page, log } = await upload('2-pc-alpha.flac', Buffer.from('x'))
    expect(page).toContain('Could not run ffmpeg to read 2-pc-alpha.flac')
    expect(log).toContain('Could not run ffmpeg to read Track 2 (.flac)')
    expect(log).not.toContain('pc-alpha')
  })

  it('and when a zip cannot be opened', async () => {
    const { page, log } = await upload('pc-alpha.zip', Buffer.from('not a zip'))
    expect(page).toContain('pc-alpha.zip could not be unzipped')
    expect(log).toContain('A zip could not be unzipped')
    expect(log).not.toContain('pc-alpha')
  })
})
