// A video of a made Wrapped, joined by the real ffmpeg from small pictures it
// draws itself.
import { execFileSync, spawnSync } from 'node:child_process'
import { existsSync, promises as fs } from 'node:fs'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import path from 'node:path'
import express from 'express'
import ffmpegStatic from 'ffmpeg-static'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { WrappedVideo } from '../../../../shared/contracts/wrappedVideo'
import { inventedWrapped } from '../../../../shared/wrapped/invented.fixture'

const FFMPEG = String(ffmpegStatic)
const hasFfmpeg = existsSync(FFMPEG)

let WORK: string
let server: Server
let base: string
/** Where uploads wait, too: the next start clears it. */
const TMP = () => path.join(WORK, 'tusks-tomes-uploads')
const madeFile = (id: string) => path.join(WORK, 'session-facts', 'made', `${id}.json`)
const draw = (...args: string[]) => execFileSync(FFMPEG, ['-v', 'error', '-y', ...args], { maxBuffer: 1e8 })

beforeEach(async () => {
  WORK = await fs.mkdtemp(path.join(tmpdir(), 'wrapped-video-test-'))
  await fs.mkdir(path.dirname(madeFile('x')), { recursive: true })
  for (const id of ['made-1', 'made-2']) await fs.writeFile(madeFile(id), JSON.stringify(inventedWrapped(6, {}, { id })))
  vi.stubEnv('FFMPEG_PATH', FFMPEG)
  for (const name of ['TMPDIR', 'TEMP', 'TMP']) vi.stubEnv(name, WORK)
  vi.spyOn(console, 'error').mockImplementation(() => {})
  vi.resetModules()
  vi.doMock('../../../platform/appData.js', async () => ({ ...(await vi.importActual<object>('../../../platform/appData.js')), sessionFactsDir: () => path.join(WORK, 'session-facts') }))
  const { videosRouter } = await import('./videos.js')
  const app = express()
  app.use('/videos', videosRouter())
  server = createServer(app)
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/videos`
})
afterEach(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()))
  vi.doUnmock('../../../platform/appData.js')
  vi.unstubAllEnvs()
  vi.restoreAllMocks()
  vi.resetModules()
  await fs.rm(WORK, { recursive: true, force: true, maxRetries: 5 })
})

type Answer = WrappedVideo & { error?: string; videos: WrappedVideo[] }
async function call(method: string, url: string, body?: object | Buffer | string): Promise<{ status: number; body: Answer }> {
  const raw = Buffer.isBuffer(body) || typeof body === 'string'
  const res = await fetch(`${base}${url}`, { method, headers: { 'Content-Type': raw ? 'application/octet-stream' : 'application/json' }, body: raw ? (body as BodyInit) : body && JSON.stringify(body) })
  return { status: res.status, body: (await res.json()) as Answer }
}
const start = async (made = 'made-1', shape = 'wide') => (await call('POST', '', { made, shape })).body.id
const ended = async (id: string) => {
  await vi.waitFor(async () => expect((await call('GET', `/${id}`)).body.state).not.toBe('joining'), { timeout: 20_000, interval: 100 })
  return (await call('GET', `/${id}`)).body
}
const onDisk = () => fs.readdir(TMP()).catch(() => [])

describe.skipIf(!hasFfmpeg)('making one', () => {
  const card = (colour: string) => draw('-f', 'lavfi', '-i', `color=${colour}:s=192x108:r=30:d=0.2`, '-f', 'mjpeg', '-')
  const song = () => draw('-f', 'lavfi', '-i', 'sine=d=1.5', '-metadata', 'artist=Somebody Private', '-f', 'mp3', '-')

  it('joins the cards with the song, each for its time, without the tags of the song', async () => {
    const id = await start()
    expect((await call('PUT', `/${id}/song?from=1`, song())).status).toBe(200)
    // In any order.
    expect((await call('PUT', `/${id}/cards/1?seconds=1.5`, card('blue'))).status).toBe(200)
    expect((await call('PUT', `/${id}/cards/0?seconds=2`, card('red'))).status).toBe(200)
    expect((await call('POST', `/${id}/join`)).body.state).toBe('joining')
    expect((await call('PUT', `/${id}/cards/2?seconds=2`, card('red'))).status).toBe(409)
    const video = await ended(id)
    expect(video).toMatchObject({ state: 'ready', seconds: 3.5, shape: 'wide' })
    const res = await fetch(`${base}/${id}/file`, { headers: { Range: 'bytes=0-99' } })
    expect([res.status, res.headers.get('content-type')]).toEqual([206, 'video/mp4'])
    const file = path.join(WORK, 'saved.mp4')
    const whole = Buffer.from(await (await fetch(`${base}/${id}/file`)).arrayBuffer())
    expect(whole.length).toBe(video.bytes)
    await fs.writeFile(file, whole)
    const { stderr } = spawnSync(FFMPEG, ['-hide_banner', '-i', file], { encoding: 'utf8' })
    expect(stderr).toMatch(/Duration: 00:00:03\.5/)
    expect(stderr).toMatch(/h264 \(High\)/)
    expect(stderr).toMatch(/aac/)
    expect(stderr).not.toContain('Somebody Private')
    const at = (s: number) => [...draw('-ss', String(s), '-i', file, '-frames:v', '1', '-vf', 'scale=1:1', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-')]
    const [[r1, , b1], [r2, , b2]] = [at(1.8), at(2.2)]
    expect([r1 > 200, b1 < 60, r2 < 60, b2 > 200]).toEqual([true, true, true, true])
    // The pictures and the song are gone; the video stays until it is not wanted.
    const [dir] = await onDisk()
    expect(await fs.readdir(path.join(TMP(), dir))).toEqual(['video.mp4'])
    await call('DELETE', `/${id}`)
    expect(await onDisk()).toEqual([])
  }, 30_000)

  it('refuses a song it cannot read, also a list that points somewhere else', async () => {
    const id = await start()
    for (const bad of ['no song at all', '#EXTM3U\n#EXTINF:1,\nfile:///etc/hostname\n', "ffconcat version 1.0\nfile '/etc/hostname'\n"]) {
      const { status, body } = await call('PUT', `/${id}/song?from=0`, bad)
      expect([status, body.error]).toEqual([400, expect.stringContaining("can't read that song")])
    }
    expect((await call('PUT', `/${id}/song?from=60`, song())).status).toBe(400)
  })

  it('says so when the cards cannot be joined, and leaves no pictures behind', async () => {
    const id = await start()
    await call('PUT', `/${id}/cards/0?seconds=2`, 'no picture')
    await call('POST', `/${id}/join`)
    expect((await ended(id)).state).toBe('failed')
    expect((await fetch(`${base}/${id}/file`)).status).toBe(404)
    expect(await fs.readdir(path.join(TMP(), (await onDisk())[0]))).toEqual([])
  }, 30_000)

  it('says when it is not the song but ffmpeg that is missing', async () => {
    vi.stubEnv('FFMPEG_PATH', path.join(WORK, 'no-such-program'))
    const { status, body } = await call('PUT', `/${await start()}/song?from=0`, song())
    expect([status, body.error]).toEqual([500, expect.stringContaining("can't start ffmpeg")])
  })

  it('keeps the last one of a shape until the next is ready, and one of each shape', async () => {
    const make = async (shape: string, made?: string) => {
      const id = await start(made, shape)
      await call('PUT', `/${id}/cards/0?seconds=1`, card('red'))
      await call('POST', `/${id}/join`)
      await ended(id)
      return id
    }
    const [wide, tall] = [await make('wide'), await make('tall')]
    const all = async (made = 'made-1') => (await call('GET', `?made=${made}`)).body.videos.map((v) => v.id)
    expect(await all()).toEqual([wide, tall])
    const stopped = await start('made-1', 'wide')
    expect(await all()).toEqual([wide, tall, stopped])
    // Another start takes the place of the one that never got its cards.
    const next = await make('wide')
    expect(await all()).toEqual([tall, next])
    const other = await start('made-2')
    expect([await all(), await all('made-2')]).toEqual([[tall, next], [other]])
    const last = await make('wide', 'made-2')
    expect([await all(), await all('made-2')]).toEqual([[], [last]])
    expect(await onDisk()).toHaveLength(1)
  }, 30_000)

  it('leaves one alone that is being put together, and has one at a time', async () => {
    const id = await start()
    await call('PUT', `/${id}/cards/0?seconds=20`, card('red'))
    await call('POST', `/${id}/join`)
    const refused = await call('POST', '', { made: 'made-2', shape: 'wide' })
    expect([refused.status, refused.body.error]).toEqual([409, expect.stringContaining('still being put together')])
    expect((await ended(id)).state).toBe('ready')
    await Promise.all([start('made-1', 'tall'), start('made-1', 'tall')])
    expect((await call('GET', '?made=made-1')).body.videos.filter((v) => v.state === 'drawing')).toHaveLength(1)
  }, 30_000)

  it('reads pictures only, and no list of other files', async () => {
    const id = await start()
    await fs.writeFile(path.join(WORK, 'other.mjpeg'), card('blue'))
    await call('PUT', `/${id}/cards/0?seconds=1`, `ffconcat version 1.0\nfile ${path.join(WORK, 'other.mjpeg')}\n`)
    await call('POST', `/${id}/join`)
    expect((await ended(id)).state).toBe('failed')
  }, 30_000)

  it('is not handed out once the Wrapped was changed, or deleted', async () => {
    const id = await start()
    await call('PUT', `/${id}/cards/0?seconds=1`, card('red'))
    await call('POST', `/${id}/join`)
    await ended(id)
    await fs.writeFile(madeFile('made-1'), JSON.stringify(inventedWrapped(6, {}, { id: 'made-1', out: ['PC-Beta'] })))
    expect((await fetch(`${base}/${id}/file`)).status).toBe(404)
    expect(await onDisk()).toEqual([])
    await start()
    await fs.rm(madeFile('made-1'))
    expect((await call('GET', '?made=made-1')).body.videos).toEqual([])
    expect((await call('POST', '', { made: 'made-1', shape: 'wide' })).status).toBe(404)
  }, 30_000)
})

it('asks for all of its cards, and for what makes sense', async () => {
  const id = await start()
  expect((await call('POST', `/${id}/join`)).status).toBe(400)
  await call('PUT', `/${id}/cards/1?seconds=2`, 'x')
  expect((await call('POST', `/${id}/join`)).status).toBe(400)
  for (const url of ['cards/-1?seconds=2', 'cards/80?seconds=2', 'cards/1.5?seconds=2', 'cards/0?seconds=0', 'cards/0?seconds=21', 'cards/0', 'song?from=-1', 'song']) expect((await call('PUT', `/${id}/${url}`, 'x')).status, url).toBe(400)
  for (const body of [{ made: '../x', shape: 'wide' }, { made: 'made-1', shape: 'round' }, {}]) expect((await call('POST', '', body)).status).toBe(400)
  expect((await call('GET', '?made=../x')).status).toBe(400)
  expect((await call('GET', '/nobody')).status).toBe(404)
})
