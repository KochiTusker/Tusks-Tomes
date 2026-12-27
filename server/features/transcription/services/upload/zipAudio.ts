// Unpacks the audio out of an uploaded zip, one file at a time. The zip is
// read in small blocks through its index, so its size is not held in memory
// and a long session's recording (several GB) unpacks like a short one.

import { createWriteStream, promises as fs } from 'node:fs'
import path from 'node:path'
import { Transform, type Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import zlib from 'node:zlib'
import yauzl, { type Entry, type ZipFile } from 'yauzl'
import { ensureDir } from '../../../../platform/appData.js'
import { forLog } from '../logged.js'
import { NO_ROOM_MESSAGE, UploadError } from './uploadError.js'

export const AUDIO_EXTS = new Set(['.wav', '.flac', '.ogg', '.opus', '.mp3', '.m4a', '.aac'])

/** Left free on the disk after unpacking, so the rest of Tomes can still save. */
export const SPARE_BYTES = 200 * 1024 * 1024

/**
 * Zip Slip predicate: true iff `entryName` resolves to a path inside
 * `workdir`. A zip with an entry like `../../escape.flac` would otherwise
 * write outside the temporary folder made for it.
 */
export function isEntrySafe(workdir: string, entryName: string): boolean {
  const resolvedWorkdir = path.resolve(workdir)
  const target = path.resolve(workdir, entryName)
  return target === resolvedWorkdir || target.startsWith(resolvedWorkdir + path.sep)
}

/** What Craig writes beside the tracks: when the recording began. */
const isCraigInfo = (e: Entry) => path.posix.basename(e.fileName).toLowerCase() === 'info.txt' && e.uncompressedSize < 64 * 1024

/** A zip made on a Mac carries hidden companions (__MACOSX/._track.flac)
 *  that have an audio extension but hold no audio. */
function isAudioEntry(name: string): boolean {
  if (name.endsWith('/')) return false
  if (name.split('/').some((part) => part === '__MACOSX' || part.startsWith('.'))) return false
  return AUDIO_EXTS.has(path.extname(name).toLowerCase())
}

function unreadable(fileName: string, err: unknown): UploadError {
  console.warn('[upload] could not read a zip:', forLog((err as Error).message))
  return new UploadError(
    `${fileName} could not be unzipped. The file looks damaged, unfinished or password-protected: download it again, or unzip it on your computer and drop the audio files in.`,
    400,
    'A zip could not be unzipped.',
  )
}

function openZip(zipPath: string): Promise<ZipFile> {
  return new Promise((resolve, reject) => {
    // Names are decoded here (entryName), not by the library.
    yauzl.open(zipPath, { lazyEntries: true, autoClose: false, decodeStrings: false }, (err, zip) => (err ? reject(err) : resolve(zip)))
  })
}

const utf8 = new TextDecoder('utf-8', { fatal: true })

/**
 * The entry's name. Some tools write UTF-8 names without flagging them as
 * such, so a name that reads as UTF-8 is taken as UTF-8; anything else is the
 * old DOS code page. Characters Windows cannot put in a file name become "_".
 */
function entryName(entry: Entry): string {
  const raw = entry.fileName as unknown as Buffer
  let flags = entry.generalPurposeBitFlag
  try {
    utf8.decode(raw)
    flags |= 0x800
  } catch {
    /* not UTF-8 */
  }
  const name = yauzl.getFileNameLowLevel(flags, raw, entry.extraFields, false)
  const refused = yauzl.validateFileName(name)
  // yauzl puts the name after its reason.
  if (refused) throw new Error(refused.split(':')[0])
  return name.replace(/[<>:"|?*\x00-\x1f]/g, '_')
}

/** The zip's index. Refuses the whole zip if any name in it leaves `workdir`. */
function listEntries(zip: ZipFile, workdir: string): Promise<Entry[]> {
  return new Promise((resolve, reject) => {
    const entries: Entry[] = []
    zip.on('error', reject)
    zip.on('end', () => resolve(entries))
    zip.on('entry', (entry: Entry) => {
      try {
        entry.fileName = entryName(entry)
      } catch (err) {
        reject(err)
        return
      }
      if (!isEntrySafe(workdir, entry.fileName)) {
        reject(new Error('Zip entry escapes workdir'))
        return
      }
      entries.push(entry)
      zip.readEntry()
    })
    zip.readEntry()
  })
}

function openEntry(zip: ZipFile, entry: Entry): Promise<Readable> {
  return new Promise((resolve, reject) => {
    zip.openReadStream(entry, (err, stream) => (err ? reject(err) : resolve(stream)))
  })
}

export async function freeBytes(dir: string): Promise<number> {
  const stats = await fs.statfs(dir)
  return stats.bavail * stats.bsize
}

/** Unpack one entry, checking it arrives as the zip says it was packed. */
async function unpack(zip: ZipFile, entry: Entry, target: string, fileName: string): Promise<void> {
  const source = await openEntry(zip, entry).catch((err) => {
    throw unreadable(fileName, err)
  })
  // zlib.crc32 arrived in Node 22.2; on an older 22 the length check yauzl
  // makes is the only one.
  const crc32 = (zlib as { crc32?: typeof zlib.crc32 }).crc32
  let crc = 0
  let sourceError: unknown
  source.once('error', (err) => (sourceError = err))
  const check = new Transform({
    transform(chunk: Buffer, _encoding, done) {
      if (crc32) crc = crc32(chunk, crc)
      done(null, chunk)
    },
  })
  try {
    await pipeline(source, check, createWriteStream(target))
  } catch (err) {
    // A fault reading the zip is the file's; one writing the copy (a full
    // disk, say) is not, though it tears down the reading side as well.
    const writing = ['open', 'write', 'writev'].includes((err as NodeJS.ErrnoException).syscall ?? '')
    throw sourceError && !writing ? unreadable(fileName, sourceError) : err
  }
  if (crc32 && crc !== entry.crc32) throw unreadable(fileName, new Error('checksum mismatch'))
}

/**
 * Unpack the audio files in `zipPath` into `workdir`, with the recording's
 * `info.txt`; anything else in the zip is left where it is. `destination` is where the files end up, which may be
 * another disk, so both need the room.
 */
export async function extractAudioFromZip(
  zipPath: string,
  workdir: string,
  fileName: string,
  destination: string,
): Promise<void> {
  const zip = await openZip(zipPath).catch((err) => {
    throw unreadable(fileName, err)
  })
  try {
    const entries = await listEntries(zip, workdir).catch((err) => {
      throw unreadable(fileName, err)
    })
    const wanted = entries.filter((e) => isAudioEntry(e.fileName) || isCraigInfo(e))
    const needed = wanted.reduce((sum, e) => sum + e.uncompressedSize, 0) + SPARE_BYTES
    await ensureDir(destination)
    await ensureDir(workdir)
    if (Math.min(await freeBytes(workdir), await freeBytes(destination)) < needed) {
      throw new UploadError(NO_ROOM_MESSAGE, 507)
    }
    for (const entry of wanted) {
      const target = path.resolve(workdir, entry.fileName)
      await ensureDir(path.dirname(target))
      await unpack(zip, entry, target, fileName)
    }
  } finally {
    zip.close()
  }
}
