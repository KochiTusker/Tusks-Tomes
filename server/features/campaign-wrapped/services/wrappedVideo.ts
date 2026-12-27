// The video of a made Wrapped, while it is made and until it is saved. The page
// sends each card as pictures; the ffmpeg that Tomes comes with joins them with
// the user's song. All of it lives in the temporary folder that uploads use, so
// a start of Tomes clears what an earlier one left.

import { spawn, type ChildProcess } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { createWriteStream, promises as fs } from 'node:fs'
import path from 'node:path'
import type { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { SMALL_VIDEO_BYTES, VIDEO_FPS, type VideoShape, type WrappedVideo } from '../../../../shared/contracts/wrappedVideo.js'
import { startJob } from '../../../platform/statusLines.js'
import { RunRefused } from '../../server-runs/index.js'
import { UPLOAD_TMP_DIR, uploadFileName } from '../../transcription/index.js'
import { readMade } from './madeWrapped.js'

const MAX_CARD_BYTES = 100_000_000
/** All of its cards together, so that no video fills the disk. */
const MAX_VIDEO_BYTES = 2_000_000_000
const MAX_SONG_BYTES = 300_000_000
const SOUND_BITS = 160_000
const FADE_SECONDS = 3
/** A song is whatever the user picked, so only plain sound files are read: a
 *  playlist could send ffmpeg to other files, or to the internet. */
const SONG_FORMATS = 'mp3,wav,flac,ogg,aac,mov,aiff'
const PICTURE_FORMATS = 'mjpeg,jpeg_pipe'

type Making = WrappedVideo & {
  made: string
  /** The Wrapped as it was filmed. */
  filmed: string
  tmpDir: string
  /** Seconds each card is shown, once it is here. */
  cards: number[]
  received: number
  songFrom: number | null
  ffmpeg: ChildProcess | null
}
let videos: Making[] = []

const asSaid = ({ id, shape, state, joined, bytes, seconds }: Making): WrappedVideo => ({ id, shape, state, joined, bytes, seconds })
export const videoFile = ({ tmpDir }: { tmpDir: string }) => path.join(tmpDir, 'video.mp4')
const cardFile = (dir: string, n: number) => path.join(dir, `${n}.mjpeg`)
const listFile = (dir: string) => path.join(dir, 'cards.txt')
const songFile = (dir: string) => path.join(dir, 'song')

async function drop(gone: readonly Making[]): Promise<void> {
  videos = videos.filter((v) => !gone.includes(v))
  for (const v of gone) v.ffmpeg?.kill('SIGKILL')
  await Promise.all(gone.map((v) => fs.rm(v.tmpDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }).catch(() => {})))
}

/** Changed since it was filmed: a hero may have been left out, so a video of it
 *  as it was is not handed out any more. */
async function outdated(v: Making): Promise<boolean> {
  return JSON.stringify(await readMade(v.made)) !== v.filmed
}

/** The one by that id, as long as its Wrapped is what was filmed. */
export async function videoOf(id: string): Promise<Making> {
  const video = videos.find((v) => v.id === id)
  if (video && !(await outdated(video))) return video
  if (video) await drop([video])
  throw new RunRefused(404, 'This video is gone: another was started, or the cards were changed. Make it again.')
}

/** The videos there are of one Wrapped. */
export async function listVideos(made: string): Promise<WrappedVideo[]> {
  const old: Making[] = []
  for (const v of videos.filter((v) => v.made === made)) if (await outdated(v)) old.push(v)
  await drop(old)
  return videos.filter((v) => v.made === made).map(asSaid)
}

/** One at a time: it takes the place of one whose cards were still being drawn.
 *  Those that are ready stay until this one is. */
export async function startVideo(made: string, shape: VideoShape): Promise<WrappedVideo> {
  const wrapped = await readMade(made)
  if (!wrapped) throw new RunRefused(404, 'This Wrapped was deleted.')
  if (videos.some((v) => v.state === 'joining')) throw new RunRefused(409, 'another video is still being put together. Start this one when that is done.')
  const unfinished = videos.filter((v) => v.state !== 'ready')
  const id = randomUUID()
  const video: Making = {
    id, shape, made, state: 'drawing', joined: 0, bytes: 0, seconds: 0,
    filmed: JSON.stringify(wrapped), tmpDir: path.join(UPLOAD_TMP_DIR, uploadFileName('video')), cards: [], received: 0, songFrom: null, ffmpeg: null,
  }
  videos.push(video)
  await drop(unfinished)
  await fs.mkdir(video.tmpDir, { recursive: true })
  return asSaid(video)
}

export const deleteVideo = (id: string): Promise<void> => drop(videos.filter((v) => v.id === id))

async function receive(from: Readable, to: string, most: number): Promise<number> {
  let bytes = 0
  await pipeline(from, async function* (chunks: AsyncIterable<Buffer>) {
    for await (const chunk of chunks) {
      bytes += chunk.length
      if (bytes > most) throw new RunRefused(413, `That is larger than ${most / 1_000_000} MB.`)
      yield chunk
    }
  }, createWriteStream(to))
  return bytes
}

const stillDrawing = async (id: string): Promise<Making> => {
  const video = await videoOf(id)
  if (video.state !== 'drawing') throw new RunRefused(409, 'This video has all its cards already.')
  return video
}

export async function addCard(id: string, n: number, seconds: number, pictures: Readable): Promise<void> {
  const video = await stillDrawing(id)
  if (video.received > MAX_VIDEO_BYTES) throw new RunRefused(413, 'This video is too large. Untick some cards.')
  video.received += await receive(pictures, cardFile(video.tmpDir, n), MAX_CARD_BYTES)
  video.cards[n] = seconds
}

export async function addSong(id: string, from: number, song: Readable): Promise<void> {
  const video = await stillDrawing(id)
  await receive(song, songFile(video.tmpDir), MAX_SONG_BYTES)
  // A second of it, so that a song that can't be read is said before the work.
  let heard = 0
  await ffmpeg(video, [...songFrom(video.tmpDir, from), '-t', '1', '-map', '0:a:0', '-f', 's16le', '-'], (sound) => { heard += sound.length }).catch((err) => {
    if (err instanceof RunRefused) throw err
  })
  if (!heard) throw new RunRefused(400, "Tomes can't read that song, or it is over before the place you picked. An MP3 works best.")
  video.songFrom = from
}

const songFrom = (dir: string, from: number) => ['-ss', String(from), '-format_whitelist', SONG_FORMATS, '-protocol_whitelist', 'file,pipe', '-i', songFile(dir)]

function ffmpeg(video: Making, args: string[], heard: (out: Buffer) => void): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = spawn(process.env.FFMPEG_PATH || 'ffmpeg', ['-hide_banner', '-nostdin', '-v', 'error', '-y', ...args], { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true })
    video.ffmpeg = child
    // Nobody would hear of what it makes without this server.
    const end = () => void child.kill('SIGKILL')
    process.once('exit', end)
    let said = ''
    child.stdout.on('data', heard)
    child.stderr.on('data', (b: Buffer) => { said = (said + b).slice(-2000) })
    child.on('error', () => {
      process.off('exit', end)
      reject(new RunRefused(500, "Tomes can't start ffmpeg, which it makes videos with. Install Tomes again."))
    })
    child.on('close', (code) => {
      process.off('exit', end)
      video.ffmpeg = null
      if (code === 0) resolve()
      else reject(new Error(`ffmpeg stopped (${code}): ${said}`))
    })
  })
}

/** The cards one after the other, read one at a time, so that a long video needs
 *  no more memory than a short one. Pictures only, as with the song. */
const cardList = (cards: readonly number[]) =>
  ['ffconcat version 1.0', ...cards.flatMap((s, n) => [`file ${n}.mjpeg`, `option framerate ${VIDEO_FPS}`, `option format_whitelist ${PICTURE_FORMATS}`, `duration ${s}`])].join('\n')

/** Each card's last picture stands until its time is up; the song goes round as
 *  often as it is needed and fades at the end, without its tags, which can hold
 *  names. */
function joinArgs({ tmpDir, songFrom: from, seconds }: Making, quality: string[]): string[] {
  const joined = `[0:v]fps=${VIDEO_FPS},tpad=stop_mode=clone:stop=-1,scale=in_range=pc:out_range=tv:out_color_matrix=bt709,format=yuv420p,setsar=1[v]`
  const fades = `[1:a:0]afade=t=in:d=0.5,afade=t=out:st=${Math.max(0, seconds - FADE_SECONDS)}:d=${FADE_SECONDS}[a]`
  return [
    '-f', 'concat', '-safe', '0', '-format_whitelist', `concat,${PICTURE_FORMATS}`, '-i', listFile(tmpDir),
    ...(from === null ? [] : ['-stream_loop', '-1', ...songFrom(tmpDir, from)]),
    '-filter_complex', [joined, ...(from === null ? [] : [fades])].join(';'),
    '-map', '[v]', ...(from === null ? [] : ['-map', '[a]', '-c:a', 'aac', '-b:a', String(SOUND_BITS), '-ar', '48000', '-ac', '2']),
    '-map_metadata', '-1', '-map_chapters', '-1', '-t', String(seconds),
    // What phones, Windows and Discord all play.
    '-c:v', 'libx264', '-profile:v', 'high', '-level', '4.0', '-preset', 'medium', '-tune', 'stillimage', ...quality, '-r', String(VIDEO_FPS), '-g', String(2 * VIDEO_FPS),
    '-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709', '-movflags', '+faststart',
    '-progress', 'pipe:1', '-nostats', videoFile({ tmpDir }),
  ]
}

async function join(video: Making): Promise<void> {
  const job = startJob('Joining your Campaign Wrapped video', { unit: 'seconds of it' })
  const pass = (quality: string[]) => ffmpeg(video, joinArgs(video, quality), (out) => {
    const at = [...String(out).matchAll(/out_time_us=(\d+)/g)].at(-1)
    if (!at) return
    const done = Math.min(video.seconds, Number(at[1]) / 1e6)
    video.joined = done / video.seconds
    job.progress(Math.round(done), Math.round(video.seconds))
  })
  try {
    await fs.writeFile(listFile(video.tmpDir), cardList(video.cards))
    await pass(['-crf', '21'])
    const size = async () => (await fs.stat(videoFile(video))).size
    if ((await size()) > SMALL_VIDEO_BYTES) {
      // Once more, with as many bits as a small one has room for.
      const bits = Math.floor((SMALL_VIDEO_BYTES * 0.95 * 8) / video.seconds) - (video.songFrom === null ? 0 : SOUND_BITS)
      video.joined = 0
      await pass(['-b:v', String(Math.max(300_000, bits)), '-maxrate', String(Math.max(600_000, 2 * bits)), '-bufsize', String(Math.max(1_200_000, 4 * bits))])
    }
    video.bytes = await size()
    video.state = 'ready'
    job.finish()
    // Now it takes the place of the last one in that shape, and of other Wrappeds'.
    if (videos.includes(video)) await drop(videos.filter((v) => v !== video && (v.made !== video.made || v.shape === video.shape) && v.state === 'ready'))
  } catch (err) {
    video.state = 'failed'
    job.fail()
    // One that was stopped is no failure to look into.
    if (videos.includes(video)) console.error('[campaign-wrapped] the video could not be joined:', err)
  }
  const spent = [...video.cards.map((_, n) => cardFile(video.tmpDir, n)), songFile(video.tmpDir), listFile(video.tmpDir), ...(video.state === 'failed' ? [videoFile(video)] : [])]
  await Promise.all(spent.map((f) => fs.rm(f, { force: true }).catch(() => {})))
}

/** Joins what has arrived. It goes on with the page closed. */
export async function joinVideo(id: string): Promise<WrappedVideo> {
  const video = await stillDrawing(id)
  if (!video.cards.length || [...video.cards].some((s) => s === undefined)) throw new RunRefused(400, 'A card is missing from this video.')
  video.seconds = video.cards.reduce((n, s) => n + s, 0)
  video.state = 'joining'
  void join(video)
  return asSaid(video)
}

export const toShow = asSaid
