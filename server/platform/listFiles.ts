import { constants, promises as fs } from 'node:fs'
import path from 'node:path'

export interface FileEntry {
  filename: string
  path: string
  size: number
  modifiedAt: string
}

/** A listed file's text. A link put in its place since is not followed. */
export async function readListedFile(file: FileEntry): Promise<string | null> {
  // Windows has no such flag.
  const handle = await fs.open(file.path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0)).catch(() => null)
  try {
    return handle && (await handle.readFile('utf8'))
  } finally {
    await handle?.close()
  }
}

/**
 * The files in `dir` whose names pass `accept`, newest first. A missing or
 * unreadable directory is an empty list, and a file that vanishes between the
 * listing and the stat is left out, because the callers show a best-effort panel.
 * So is anything but a plain file: a link could lead out of the folder.
 */
export async function listFilesNewestFirst(dir: string, accept: (filename: string) => boolean): Promise<FileEntry[]> {
  let entries: string[]
  try {
    entries = await fs.readdir(dir)
  } catch {
    return []
  }
  const stats = await Promise.all(
    entries.filter(accept).map(async (filename) => {
      const fullPath = path.join(dir, filename)
      const stat = await fs.lstat(fullPath).catch(() => null)
      if (!stat?.isFile()) return null
      return {
        filename,
        path: fullPath,
        size: stat.size,
        modifiedAt: stat.mtime.toISOString(),
      }
    }),
  )
  return stats
    .filter((s): s is NonNullable<typeof s> => s !== null)
    .sort((a, b) => b.modifiedAt.localeCompare(a.modifiedAt))
}
