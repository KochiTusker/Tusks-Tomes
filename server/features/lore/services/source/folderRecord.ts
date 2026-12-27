// Which folders of the notes are left out: one record of every choice, kept
// apart from the setting that says which folder is in use, so nothing that
// changes the folder (another one, a campaign, a mount, a damaged setting, a new
// computer) can lose a choice. It lives at {configDir}/folder-choices.json and is
// in the backup.
//
// Whatever Tomes reads for an AI, an index or a vault map gets what to leave out
// from choicesFor, so there is one answer. A choice belongs to one notes folder
// in one campaign, but none is read alone: a folder that any other choice leaves
// out of the same notes (for another campaign, through a browser copy, from a
// folder above or inside) is kept out too, and the card asks, until the choice
// here has answered for it. Where there is no choice at all, a folder with the
// name of one left out of any notes is kept out. A folder is never read on a
// guess.

import { promises as fs } from 'node:fs'
import path from 'node:path'
import { configDir, writeJson } from '../../../../platform/appData.js'
import { LORE_SESSIONS_SUBDIR } from '../../../../platform/loreRoot.js'
import { beforeReplacing, parseJsonObject, readSavedFile, watchSavedFile } from '../../../../platform/savedFile.js'
import {
  EVERY,
  anywhere,
  isWithin,
  names,
  parseFolderRecord,
  sameNotesFolder,
  type FolderChoices,
  type FolderRecord,
  type FoldersToChoose,
  type KeptChoices,
  type NotesPlace,
} from '../../../../../shared/contracts/folderChoices.js'
import { browserCopyName } from '../browserCopy.js'
import { caseInsensitiveFolders, sameOrInside } from './outputOverlap.js'

export const folderRecordFile = (): string => path.join(configDir(), 'folder-choices.json')

const read = () => readSavedFile(folderRecordFile(), (text) => parseFolderRecord(parseJsonObject(text)))

async function problem() {
  const { state } = await read()
  return state === 'damaged' || state === 'unreadable' ? state : undefined
}
watchSavedFile('folderChoices', { file: folderRecordFile, check: problem })

/** What a notes folder is called, wherever Tomes reads it: a browser copy and a
 *  folder mounted into Tomes have a path of Tomes' own. */
const nameOf = ({ path: at, mount }: NotesPlace) => (browserCopyName(at) ?? (mount ?? at).split(/[\\/]/).filter(Boolean).at(-1) ?? '').toLowerCase()

/** Where Tomes reads it says nothing of where it is on the computer. */
const elsewhere = ({ path: at, mount }: NotesPlace) => mount !== undefined || browserCopyName(at) !== null

/** Where a folder really is; null when it isn't there now. */
const realPath = (folder: string) => fs.realpath(folder).catch(() => null)

const byName = (skip: readonly string[]) => skip.map(anywhere)

/** What a choice for other notes leaves out, as folders of `place` (EVERY: the
 *  whole of it). None only when they are certainly different notes: two folders
 *  on the computer, both there, neither in the other. By name when that can't be
 *  told. */
async function leftOutAs({ skip, ...kept }: KeptChoices, place: NotesPlace): Promise<string[]> {
  const unclear = elsewhere(kept) || elsewhere(place)
  if (unclear && nameOf(kept) === nameOf(place)) return skip
  const [its, here] = await Promise.all([realPath(kept.path), realPath(place.path)])
  if (its === null || here === null) return byName(skip)
  const ignoreCase = caseInsensitiveFolders()
  const relative = (inner: string, outer: string) => path.relative(outer, inner).split(path.sep).join('/')
  if (sameOrInside(its, here, ignoreCase)) {
    const within = relative(its, here)
    // Another folder is mounted in the same place now.
    if (within === '' && kept.mount !== place.mount && kept.mount !== undefined && place.mount !== undefined) return byName(skip)
    return skip.map((dir) => (within ? `${within}/${dir}` : dir))
  }
  if (!sameOrInside(here, its, ignoreCase)) return unclear ? byName(skip) : []
  const down = relative(here, its)
  return skip.flatMap((dir) =>
    isWithin(down, dir) ? [EVERY] : dir.startsWith(`${down}/`) ? [dir.slice(down.length + 1)] : dir.startsWith(anywhere('')) ? [dir] : [],
  )
}

async function leftOutByOthers(record: FolderRecord, place: NotesPlace): Promise<string[]> {
  const others = record.choices.filter((kept) => !sameNotesFolder(kept, place))
  return [...new Set((await Promise.all(others.map((kept) => leftOutAs(kept, place)))).flat())]
}

export type KeptOut = FolderChoices & {
  /** Why it isn't certain. */
  unsure?: NonNullable<FoldersToChoose['unsure']>['because']
  /** What the choice made here leaves out. The rest of `skip` waits for one. */
  own?: readonly string[]
}

const keptOut = (skip: string[], choices: Pick<KeptOut, 'read' | 'own'>): KeptOut => ({
  ...choices,
  skip,
  ...(skip.includes(EVERY) ? { unsure: 'left-out-itself' } : skip.length > (choices.own?.length ?? 0) ? { unsure: 'left-out-elsewhere' } : {}),
})

/** What to leave out of a notes folder. */
export async function choicesFor(place: NotesPlace): Promise<KeptOut> {
  const saved = await read()
  if (saved.state === 'missing') return { skip: [], read: [] }
  const record = saved.state === 'ok' ? saved.value : null
  const own = record?.choices.find((kept) => sameNotesFolder(kept, place))
  if (!record || (record.lost && !own)) return { skip: [EVERY], read: [], unsure: 'record-lost' }
  const others = await leftOutByOthers(record, place)
  if (own) {
    const held = others.filter((dir) => !own.answered?.includes(dir) && !own.skip.some((out) => isWithin(dir, out)))
    return keptOut([...own.skip, ...held], { read: own.read, own: own.skip })
  }
  const all = byName(record.choices.flatMap((kept) => kept.skip))
  const itself = others.includes(EVERY) || all.includes(anywhere(nameOf(place)))
  return keptOut([...new Set([...(itself ? [EVERY] : []), ...all])], { read: [] })
}

/** What to leave out of a folder that is read for want of notes: the Output
 *  folder, or a campaign's own. Nobody ticks its folders, and notes may be in it
 *  that Tomes knows under another path, so what is left out of any notes stays
 *  out of it. `notes` are the notes folders in use: when the record is lost, one
 *  inside it stays out whole. */
export async function leftOutOfOutput(folder: string, notes: readonly string[]): Promise<string[]> {
  const file = await read()
  if (file.state === 'missing') return []
  const record = file.state === 'ok' ? file.value : null
  const place = { campaign: OUTPUT, path: folder }
  const known = record ? [...byName(record.choices.flatMap((kept) => kept.skip)), ...(await leftOutByOthers(record, place))] : []
  const whole = !record || record.lost ? await leftOutByOthers({ version: 1, choices: notes.map((at) => ({ campaign: '', path: path.dirname(at), skip: [path.basename(at)], read: [] })) }, place) : []
  const out = [...new Set([...known, ...whole])].filter((dir) => dir !== EVERY)
  // The chronicles Tomes saves are in Sessions there, which is no notes folder.
  const saved = anywhere(LORE_SESSIONS_SUBDIR)
  if (!out.includes(saved)) return out
  const top = (await fs.readdir(folder, { withFileTypes: true }).catch(() => [])).filter((entry) => entry.isDirectory() && anywhere(entry.name) !== saved)
  return out.flatMap((dir) => (dir === saved ? top.map((entry) => `${entry.name}/${saved}`) : [dir]))
}
/** No campaign has this id: a folder read for want of notes has no choice. */
const OUTPUT = 'output'

let saving: Promise<unknown> = Promise.resolve()

/** One change at a time: two would each write back what the other had not seen. */
function change(edit: (record: FolderRecord) => boolean | Promise<boolean>): Promise<void> {
  const next = saving.then(async () => {
    const saved = await read()
    const record: FolderRecord = saved.state === 'ok' ? saved.value : { version: 1, choices: [], ...(saved.state === 'damaged' ? { lost: true } : {}) }
    if (!(await edit(record))) return
    await beforeReplacing('folderChoices', folderRecordFile(), saved.state === 'damaged' || saved.state === 'unreadable' ? saved.state : undefined)
    await writeJson(folderRecordFile(), record)
  })
  saving = next.catch(() => {})
  return next
}

/** Keep the user's choice for a notes folder. `seen`: the folders the card
 *  showed them as kept out. Only those are answered for: one left out for another
 *  campaign since the page was opened is still asked about. */
export async function keepChoices(place: NotesPlace, { skip, read: ticked }: FolderChoices, seen: readonly string[]): Promise<void> {
  await change(async (record) => {
    const before = record.choices.find((kept) => sameNotesFolder(kept, place))?.answered ?? []
    const now = (await leftOutByOthers(record, place)).filter((dir) => (dir === EVERY ? seen.includes(EVERY) : seen.some((there) => names([dir], there))))
    const answered = [...new Set([...before, ...now])]
    record.choices = [
      ...record.choices.filter((kept) => !sameNotesFolder(kept, place)),
      { ...place, skip, read: ticked, ...(answered.length > 0 ? { answered } : {}) },
    ]
    return true
  })
}

/** The same notes are read from another place, or for the campaign they turned
 *  out to belong to: the choice goes with them. A folder that isn't where it was
 *  among them stays out wherever it is now. A choice already made there is added
 *  to, never replaced. */
export async function carryChoices(from: NotesPlace, to: NotesPlace): Promise<void> {
  if (sameNotesFolder(from, to)) return
  const there = (dir: string) => fs.stat(path.join(to.path, dir)).then((s) => s.isDirectory(), () => false)
  await change(async (record) => {
    const its = record.choices.find((kept) => sameNotesFolder(kept, from))
    if (!its) return false
    const moved = (await Promise.all(its.skip.map(async (dir) => ((await there(dir)) ? [] : [anywhere(dir)])))).flat()
    const already = record.choices.find((kept) => sameNotesFolder(kept, to))
    const out = [...its.skip, ...moved].filter((dir) => !already?.answered?.includes(dir))
    const carried = { ...(already ?? { ...to, read: its.read, ...(its.answered ? { answered: its.answered } : {}) }), skip: [...new Set([...(already?.skip ?? []), ...out])] }
    record.choices = [...record.choices.filter((kept) => kept !== already), carried]
    return true
  })
}
