// Contents.html, at the top of the backup folder: every campaign and session
// with links to its recording, transcripts and chronicle.
//
// It is made afresh from the record of each finished backup, holds nothing that
// isn't in the folder, and is no part of the backup: losing it loses nothing.

import { promises as fs } from 'node:fs'
import path from 'node:path'
import { formatBytes } from '../../../../shared/lib/format.js'
import { writeFileAtomic } from '../../../platform/appData.js'
import { LORE_SESSIONS_SUBDIR, LORE_TRANSCRIPTS_SUBDIR } from '../../../platform/loreRoot.js'
import type { SavedChronicle } from '../../library/index.js'
import { eveningsIn, type Evening, type EveningFile, type Evenings, type Recording } from './evenings.js'
import { lstatOrNull } from './files.js'
import { FULL_CHRONICLES, NOTES_COPY, RECORDINGS } from './layout.js'
import type { BackupRecord, RecordEntry } from './record.js'

/** On the page's second line: a file without it is the person's own. */
const MADE_BY = "<!-- Made by Tusk's Tomes after every backup. Changes to it are lost. -->"
const NAMES = ['Contents.html', 'Contents (Tomes).html']

interface Link {
  text: string
  /** Path in the folder. */
  at: string
  size?: number
}

/** The files of a record that are in the folder now, by key. */
async function filesIn(root: string, record: BackupRecord): Promise<Map<string, RecordEntry>> {
  const there = new Map<string, RecordEntry>()
  for (const file of record.files) if ((!file.own || !file.removed) && (await lstatOrNull(path.join(root, ...file.path.split('/'))).catch(() => null))) there.set(file.key, file)
  return there
}

const ENTITIES: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }
const text = (raw: string): string => raw.replace(/[&<>"']/g, (c) => ENTITIES[c])
/** `./` keeps a name with a colon in it from being read as another address. */
const href = (at: string): string => text(`./${at.split('/').map(encodeURIComponent).join('/')}`)

const dayText = (day: string): string => new Date(`${day}T00:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' })
const list = (links: Link[]): string =>
  links.length ? `<ul>${links.map((l) => `<li><a href="${href(l.at)}">${text(l.text)}</a>${l.size ? ` <small>${formatBytes(l.size)}</small>` : ''}</li>`).join('')}</ul>` : '<p>Saved in Tomes. No readable file of it is in this folder.</p>'

const FOLDERS: Array<[string, string]> = [
  [FULL_CHRONICLES, 'Each finished chronicle as plain text, with its short version, quotes, jests and gore'],
  [LORE_SESSIONS_SUBDIR, 'Chronicles you saved as Word documents'],
  ['Obsidian notes', 'Each session as a note to copy into your vault'],
  [LORE_TRANSCRIPTS_SUBDIR, 'Transcripts with names corrected, and as they were heard in Raw'],
  [RECORDINGS, 'The recordings, as you uploaded them and as separate tracks'],
  [NOTES_COPY, 'Your notes folder, as it was at the last backup'],
]

function linksOf(files: ReadonlyMap<string, RecordEntry>, recordings: Recording[], own: EveningFile[] = []): Link[] {
  const link = ({ key, what }: EveningFile): Link[] => {
    const file = files.get(key)
    return what && file ? [{ text: what, at: file.path, ...(key.startsWith(`${RECORDINGS}/`) && !key.endsWith('.sbv') ? { size: file.size } : {}) }] : []
  }
  return [
    ...own.flatMap(link),
    ...recordings.flatMap((r) => {
      const tracks = r.files.filter((f) => f.at.startsWith('audio/')).map((f) => files.get(f.key)!)
      // Each file lies in audio/<speaker>/.
      return [...(tracks.length ? [{ text: 'Audio, a track for each speaker', at: tracks[0].path.split('/').slice(0, -2).join('/'), size: tracks.reduce((sum, f) => sum + f.size, 0) }] : []), ...r.files.flatMap(link)]
    }),
  ]
}

function contentsPage({ campaigns, others }: Evenings, files: ReadonlyMap<string, RecordEntry>, folders: ReadonlySet<string>): string {
  const session = (s: Evening) => {
    const when = s.day ? `played ${dayText(s.day)}` : s.saved ? `saved ${dayText(s.saved)}` : ''
    return `<section><h3>${s.number > 0 ? `Session ${s.number}` : 'Session without a number'}${when ? ` <small>${when}</small>` : ''}</h3>${list(linksOf(files, s.recordings, s.files))}</section>`
  }
  const recording = (r: Recording) => `<section><h3>${text(r.label || 'Recording')}${r.day ? ` <small>${dayText(r.day)}</small>` : ''}</h3>${list(linksOf(files, [r]))}</section>`
  return `<!DOCTYPE html>
${MADE_BY}
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Your sessions</title>
<style>
:root { color-scheme: light dark; }
body { font: 1rem/1.6 system-ui, sans-serif; max-width: 46rem; margin: 0 auto; padding: 1.5rem 1rem 4rem; }
h1, h2, h3 { line-height: 1.25; }
h2 { margin-top: 2.5rem; border-bottom: 1px solid; padding-bottom: .3rem; }
h3 { margin: 1.5rem 0 .25rem; }
small { font-weight: normal; opacity: .8; }
ul { margin: .25rem 0; padding-left: 1.25rem; }
a { overflow-wrap: anywhere; }
</style>
</head>
<body>
<h1>Your sessions</h1>
<p>These files are yours, and open without Tomes. Tomes makes this page again after every backup.</p>
${campaigns.map((c) => `<h2>${text(c.name)}</h2>\n${c.sessions.map(session).join('\n')}`).join('\n')}
${others.length ? `<h2>Recordings without a chronicle</h2>\n<p>Tomes found no saved chronicle with the same words.</p>\n${others.map(recording).join('\n')}` : ''}
<h2>What is in each folder</h2>
<ul>${FOLDERS.filter(([name]) => folders.has(name)).map(([name, what]) => `<li><a href="${href(name)}">${text(name)}</a>: ${text(what)}</li>`).join('')}</ul>
</body>
</html>
`
}

/** Write the page, never over a file of the person's own. */
export async function writeContents(root: string, record: BackupRecord, chronicles: readonly SavedChronicle[]): Promise<void> {
  const files = await filesIn(root, record)
  const read = async (key: string) => fs.readFile(path.join(root, ...files.get(key)!.path.split('/')), 'utf8').catch(() => null)
  const page = contentsPage(await eveningsIn({ keys: [...files.keys()], read }, chronicles), files, new Set([...files.values()].filter((f) => !path.posix.basename(f.path).startsWith('.')).map((f) => f.path.split('/')[0])))
  for (const name of NAMES) {
    const file = path.join(root, name)
    const there = await lstatOrNull(file)
    const now = there?.isFile() ? await fs.readFile(file, 'utf8') : null
    if (there && !now?.includes(MADE_BY)) continue
    if (now !== page) await writeFileAtomic(file, page)
    return
  }
}
