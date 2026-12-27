// The Input folder: what the AI reads for grounding (names, lore).
//
// It may be an Obsidian vault (a folder holding `.obsidian`) or any folder of
// files. A vault is read with the vault readers (wikilinks, aliases,
// frontmatter, the vault map and its layout file); any other folder with the
// lore-folder document reader. Tomes only ever reads it: anything Tomes
// derives from it (the alias index, the vault map) is kept in the app's own
// directories, and what Tomes makes is saved to the Output folder instead
// (server/platform/loreRoot.ts).
//
// The setting lives at {configDir}/input-folder.json:
//   { path, name, readAt, mountSeen? }
// Which of its folders are left out is kept apart (./folderRecord.ts).
// An unset Input folder means grounding reads the Output folder's documents,
// as it always did before the setting existed. Where the computer mounts a
// folder (TUSKS_INPUT_DIR) and no setting was ever saved, or the mount changed
// since the setting was written, the mounted folder is the Input folder.
//
// Reading the document migrates the setting an earlier version kept in
// obsidian-vault.json ({ enabled, vaultPath, ... }): a vault that was switched on becomes the Input folder; one that was off
// leaves the Input folder unset. The old file is left where it is and never
// read again, because this one now exists.

import { promises as fs } from 'node:fs'
import path from 'node:path'
import { configDir, readJson, writeJson } from '../../../../platform/appData.js'
import { slog } from '../../../../platform/slog.js'
import { beforeReplacing, parseJsonObject, readSavedFile, watchSavedFile } from '../../../../platform/savedFile.js'
import type { SavedFileProblem } from '../../../../../shared/contracts/savedFileProblem.js'
import { campaignIn, changeCampaigns, readCampaignList, type Campaigns } from '../../../../platform/campaigns.js'
import { foldersIn } from '../../../../platform/campaignFolders.js'
import { LORE_SESSIONS_SUBDIR } from '../../../../platform/loreRoot.js'
import { campaignOnDisk } from '../../../../platform/validators.js'
import type { Campaign } from '../../../../../shared/contracts/campaigns.js'
import { campaignKey } from '../../../../../shared/contracts/savedLedgers.js'
import type { VaultLayout } from '../../../../../shared/contracts/vaultLayout.js'
import { spelled, type FolderChoices, type NotesPlace } from '../../../../../shared/contracts/folderChoices.js'
import { browserCopyName, pruneBrowserCopies } from '../browserCopy.js'
import { choicesFor, leftOutOfOutput } from './folderRecord.js'
import { caseInsensitiveFolders, realFolderPath, sameOrInside } from './outputOverlap.js'
import { VAULT_ALWAYS_SKIP_DIRS, vaultExcludeDirs } from '../obsidian/vaultAdapter.js'
import { readVaultLayoutFor } from '../obsidian/vaultMapStore.js'

export const INPUT_FOLDER_FILENAME = 'input-folder.json'
/** Where earlier versions kept the vault setting. Read once, by the migration. */
export const LEGACY_VAULT_CONFIG_FILENAME = 'obsidian-vault.json'

export type InputFolderConfig = {
  /** Absolute path, or '' when no Input folder is chosen. */
  path: string
  /** What the card calls the folder. Kept when the folder itself goes missing,
   *  so the card can say which folder to read again. */
  name: string
  /** When the folder was last read (chosen or refreshed), ISO. */
  readAt: string
  /** Which mount was in place when this setting was written
   *  (TUSKS_INPUT_DIR_LABEL, falling back to TUSKS_INPUT_DIR). Omitted when
   *  nothing is mounted (every desktop install). */
  mountSeen?: string
}

const EMPTY: InputFolderConfig = { path: '', name: '', readAt: '' }

export function inputFolderFile(): string {
  return path.join(configDir(), INPUT_FOLDER_FILENAME)
}

/** The name a folder is shown under: the folder it was read from for a
 *  browser copy, otherwise the last part of its path. */
export function inputFolderName(folderPath: string): string {
  if (!folderPath) return ''
  return browserCopyName(folderPath) ?? (path.basename(folderPath) || folderPath)
}

/** Files an earlier version wrote may still hold `modeB` and
 *  `useClaudeMdContext`, which nothing reads any more: they are dropped here
 *  and the file loses them the next time it is written. */
export function sanitizeInputFolder(input: unknown): InputFolderConfig {
  const raw = (input && typeof input === 'object' ? input : {}) as Partial<InputFolderConfig>
  const folderPath = typeof raw.path === 'string' ? raw.path.trim() : ''
  const name = typeof raw.name === 'string' && raw.name.trim() ? raw.name.trim() : inputFolderName(folderPath)
  const mountSeen = typeof raw.mountSeen === 'string' && raw.mountSeen.trim() ? raw.mountSeen.trim() : undefined
  return {
    path: folderPath,
    name,
    readAt: typeof raw.readAt === 'string' ? raw.readAt : '',
    ...(mountSeen ? { mountSeen } : {}),
  }
}

/** The setting an earlier version kept in obsidian-vault.json, as an Input
 *  folder. Pure. A vault that was off leaves the Input folder unset: Tomes
 *  keeps reading the Output folder's documents, as it did. */
export function migrateLegacyVaultConfig(legacy: unknown): InputFolderConfig {
  const old = (legacy && typeof legacy === 'object' ? legacy : {}) as {
    enabled?: unknown
    vaultPath?: unknown
  }
  const vaultPath = typeof old.vaultPath === 'string' ? old.vaultPath.trim() : ''
  const carried = old.enabled === true && vaultPath !== ''
  return sanitizeInputFolder({
    path: carried ? vaultPath : '',
  })
}

/** The Input folder the computer mounts read-only into a container
 *  (TUSKS_INPUT_DIR; the Docker image names it), when it names a folder that
 *  holds something. Null anywhere else: nothing sets the variable. */
export async function mountedInputFolder(env: NodeJS.ProcessEnv = process.env): Promise<string | null> {
  const dir = (env.TUSKS_INPUT_DIR ?? '').trim()
  if (!dir || !(await dirReadable(dir))) return null
  try {
    const entries = (await fs.readdir(dir)).filter((name) => !name.startsWith('.tomes-write-test'))
    return entries.length > 0 ? dir : null
  } catch {
    return null
  }
}

/** The mount currently in place, as the launcher labels it
 *  (TUSKS_INPUT_DIR_LABEL, falling back to TUSKS_INPUT_DIR). Empty on every
 *  desktop install. */
export function currentMountLabel(env: NodeJS.ProcessEnv = process.env): string {
  return (env.TUSKS_INPUT_DIR_LABEL ?? '').trim() || (env.TUSKS_INPUT_DIR ?? '').trim()
}

/** The notes folder a choice of folders is kept for. */
export function placeOf(campaignId: string | null, notes: Pick<InputFolderConfig, 'path' | 'mountSeen'>): NotesPlace {
  const mounted = (process.env.TUSKS_INPUT_DIR ?? '').trim()
  return { campaign: campaignId ?? '', path: notes.path, ...(notes.path === mounted ? { mount: notes.mountSeen ?? currentMountLabel() } : {}) }
}

/** Move to the mounted folder when:
 *  - a launcher changed the mount since the saved setting was written,
 *  - a legacy setting (written before mountSeen existed) holds a browser copy, or
 *  - a saved browser copy is no longer on disk.
 *  When the mount label is unchanged, the user's choice stays as saved (a
 *  browser copy picked while this mount existed stays, and a saved empty path
 *  from Stop using this folder stays empty). */
async function adoptMountedFolder(cfg: InputFolderConfig): Promise<InputFolderConfig> {
  const mounted = await mountedInputFolder()
  if (!mounted) return cfg
  const mount = currentMountLabel()
  const copy = Boolean(cfg.path && browserCopyName(cfg.path) !== null)
  const legacyCopy = cfg.mountSeen === undefined && copy
  const mountChanged = cfg.mountSeen !== undefined && cfg.mountSeen !== mount
  const goneCopy = copy && !(await dirReadable(cfg.path))
  if (!legacyCopy && !mountChanged && !goneCopy) return cfg
  const adopted = sanitizeInputFolder({ path: mounted, readAt: new Date().toISOString(), mountSeen: mount })
  await writeJson(inputFolderFile(), adopted)
  slog('input-folder', { event: 'adopted_mounted_folder' })
  return adopted
}

export async function readSharedInputFolder(): Promise<InputFolderConfig> {
  try {
    const existing = await readJson<unknown | null>(inputFolderFile(), null)
    if (existing) return await adoptMountedFolder(sanitizeInputFolder(existing))
    const legacy = await readJson<unknown | null>(path.join(configDir(), LEGACY_VAULT_CONFIG_FILENAME), null)
    if (!legacy) {
      // No setting was ever saved: a folder the computer mounts is the Input
      // folder. (A saved setting that holds no path is a choice to use none.)
      const mounted = await mountedInputFolder()
      if (!mounted) return { ...EMPTY }
      const adopted = sanitizeInputFolder({ path: mounted, readAt: new Date().toISOString(), mountSeen: currentMountLabel() })
      await writeJson(inputFolderFile(), adopted)
      slog('input-folder', { event: 'adopted_mounted_folder', fresh: true })
      return adopted
    }
    const migrated = migrateLegacyVaultConfig(legacy)
    const adopted = await adoptMountedFolder(migrated)
    if (adopted !== migrated) return adopted
    const clean = await writeSetting(migrated)
    slog('input-folder', { event: 'migrated_vault_setting', carriedFolder: clean.path !== '' })
    return clean
  } catch (err) {
    // A malformed file must never take down grounding: fall back to no
    // Input folder, which reads the Output folder's documents. The screen's
    // saved-file notice says so.
    console.warn('[input-folder] setting unreadable, reading the Output folder:', (err as Error).message)
    return { ...EMPTY }
  }
}

/** Why the setting cannot be read; undefined when it can. */
export async function inputFolderProblem(): Promise<SavedFileProblem | undefined> {
  const saved = await readSavedFile(inputFolderFile(), parseJsonObject)
  return saved.state === 'ok' || saved.state === 'missing' ? undefined : saved.state
}

watchSavedFile('inputFolder', { file: inputFolderFile, check: inputFolderProblem })

async function writeSetting(cfg: InputFolderConfig): Promise<InputFolderConfig> {
  await beforeReplacing('inputFolder', inputFolderFile(), await inputFolderProblem())
  const clean = sanitizeInputFolder({ ...cfg, mountSeen: currentMountLabel() })
  await writeJson(inputFolderFile(), clean)
  return clean
}

/** Tomes was started by the pasted line, which names every folder it uses, and
 *  it names no notes: the folder that was there is not in use, so none is
 *  missing. The saved setting stays for a line that names one again. */
function namedByTheLine(notes: InputFolderConfig): InputFolderConfig {
  const { TUSKS_START_LINE: line, TUSKS_INPUT_DIR: mounted, TUSKS_INPUT_DIR_LABEL: named } = process.env
  return line && !named?.trim() && notes.path === mounted?.trim() ? { ...EMPTY } : notes
}

/** The folder the computer mounts, while it could be read and isn't: another was
 *  chosen, or none. */
export async function mountNotInUse(notes: InputFolderConfig): Promise<string | null> {
  const mounted = await mountedInputFolder()
  if (!mounted || (process.env.TUSKS_START_LINE && !process.env.TUSKS_INPUT_DIR_LABEL?.trim())) return null
  return notes.path === mounted && (await notesReadable(notes)) ? null : mounted
}

/** The notes folder of a campaign. Each keeps its own, open or not, so opening
 *  one changes nobody's. */
export function readCampaignNotes(list: Campaigns, campaignId: string): InputFolderConfig {
  return namedByTheLine(sanitizeInputFolder(list.places[campaignId]?.notes))
}

/** The Input folder in use: the open campaign's, or the one setting every
 *  session shares while campaigns are not kept apart. */
export async function readInputFolder(): Promise<InputFolderConfig> {
  const list = await readCampaignList()
  return list.currentId ? readCampaignNotes(list, list.currentId) : namedByTheLine(await readSharedInputFolder())
}

/** Another campaign was opened while a folder was being read for this one. */
export class CampaignChangedError extends Error {
  constructor() {
    super('Another campaign was opened while that folder was being read. Open the first one and choose the folder again.')
  }
}

/** The notes the first campaign opened starts with: the folder every session
 *  used. It carries the mount it was read from, so that another folder mounted
 *  there later is not taken for it. */
export async function notesOfEverySession(): Promise<InputFolderConfig> {
  const shared = await readSharedInputFolder()
  return { ...shared, mountSeen: shared.mountSeen ?? currentMountLabel() }
}

/** Change the Input folder in use. With `openThen`, only while that campaign is
 *  still the open one. */
export async function writeInputFolder(cfg: InputFolderConfig, openThen?: string | null): Promise<InputFolderConfig> {
  const notes = sanitizeInputFolder({ ...cfg, mountSeen: currentMountLabel() })
  const kept = await changeCampaigns((list) => {
    if (list.placesUnreadable) throw new Error("Tomes can't read which campaign is open. Close anything that has its settings open, then try again.")
    if (openThen !== undefined && list.currentId !== openThen) throw new CampaignChangedError()
    if (!list.currentId) return false
    list.places[list.currentId] = { ...list.places[list.currentId], notes }
    return true
  })
  return kept ? notes : writeSetting(cfg)
}

export async function dirReadable(p: string): Promise<boolean> {
  try {
    return (await fs.stat(p)).isDirectory()
  } catch {
    return false
  }
}

/** Whether the folder is an Obsidian vault: it holds an `.obsidian` folder. */
export async function isObsidianVault(folderPath: string): Promise<boolean> {
  return dirReadable(path.join(folderPath, '.obsidian'))
}

export type ActiveInputSource = {
  kind: 'obsidian-vault' | 'folder'
  path: string
  /** The Output folder's vault layout file, or null when it has none or it was
   *  written for another vault (see readVaultLayoutFor). Vaults only. */
  layout: VaultLayout | null
  /** The folders the walk skips for this source: a vault's (see
   *  vaultExcludeDirs), the ones the user leaves out, and the ones other
   *  campaigns save to. */
  excludeDirs: readonly string[]
  /** Of those, the ones the user left out. */
  leftOut?: readonly string[]
  /** It is a campaign's part of the Output folder, read for want of notes. */
  isOutput?: true
}

/** Whether a campaign's notes can be read now. A folder mounted from the
 *  computer has the same path whichever folder it is, so its label must be
 *  the one it had when it was chosen. */
export async function notesReadable(notes: InputFolderConfig): Promise<boolean> {
  if (!notes.path) return false
  const mounted = (process.env.TUSKS_INPUT_DIR ?? '').trim()
  if (notes.path === mounted && notes.mountSeen !== undefined && notes.mountSeen !== currentMountLabel()) return false
  return dirReadable(notes.path)
}

/** Every notes folder that can be read now, by the name the person knows it
 *  under, with the campaign it is for ('' while they share one). */
export async function notesFolders(): Promise<Array<{ path: string; name: string; campaign: string }>> {
  const list = await readCampaignList()
  const all = list.currentId ? list.campaigns.map((c) => ({ notes: readCampaignNotes(list, c.id), campaign: c.name })) : [{ notes: await readInputFolder(), campaign: '' }]
  const found: Array<{ path: string; name: string; campaign: string }> = []
  for (const { notes, campaign } of all) {
    if (found.some((f) => f.path === notes.path) || !(await notesReadable(notes))) continue
    // The label is the folder's address on a computer of any kind.
    const label = notes.path === (process.env.TUSKS_INPUT_DIR ?? '').trim() ? currentMountLabel().split(/[\\/]/).filter(Boolean).pop() : undefined
    found.push({ path: notes.path, name: label ?? notes.name, campaign })
  }
  return found
}

/** The browser copies campaigns read that are not the one in use now. */
export async function campaignCopies(): Promise<Array<string | null>> {
  const inUse = browserCopyName((await readInputFolder()).path)
  return (await copiesToKeep()).filter((name) => name !== inUse)
}

/** Forget the browser copies nobody reads any more: they are only disk. Left
 *  alone while the campaigns' own record can't tell which those are. */
export async function dropUnusedCopies(): Promise<void> {
  const { placesKnown } = await readCampaignList()
  if (placesKnown) pruneBrowserCopies(...(await copiesToKeep()))
}

/** The browser copies in use: each campaign's, and the one every session shares
 *  while campaigns are not kept apart. */
async function copiesToKeep(): Promise<Array<string | null>> {
  const { places } = await readCampaignList()
  const notes = [...Object.values(places).map((place) => place.notes), await readSharedInputFolder()]
  return notes.map((folder) => (folder ? browserCopyName(folder.path) : null))
}

/** The campaign's own folder is what it is grounded on, and it is away. */
export class LoreAwayError extends Error {
  constructor(what: string) {
    super(`Tomes can't reach ${what}. Connect its drive, or choose a notes folder for it.`)
  }
}

/** The folders of `source` that hold chronicles saved for other campaigns. Every
 *  folder in the Output folder's Sessions is one campaign's, whether or not the
 *  list knows it. Fails when they can't be listed: reading them all instead
 *  would mix the campaigns. */
async function othersIn(source: string, { outputFolder }: Campaigns, campaign: Campaign): Promise<string[]> {
  if (!outputFolder) return []
  const [top, output] = await Promise.all([realFolderPath(source), realFolderPath(outputFolder)])
  const sessions = path.join(output, LORE_SESSIONS_SUBDIR)
  if (!sameOrInside(sessions, top, caseInsensitiveFolders())) return []
  const saved = await fs.readdir(sessions, { withFileTypes: true }).catch((err: NodeJS.ErrnoException) => {
    if (err.code === 'ENOENT') return []
    throw err
  })
  const its = campaign.home === 'shared' ? campaignKey(campaignOnDisk(campaign.name)) : null
  return saved
    .filter((entry) => entry.isDirectory() && campaignKey(entry.name) !== its)
    .map((entry) => path.relative(top, path.join(sessions, entry.name)).split(path.sep).join('/'))
}

/** What is read when there are no notes to read: a campaign's own folder, or the
 *  Output folder without what other campaigns saved there and what is left out
 *  of any notes. Null when that
 *  is simply the whole Output folder. */
async function outputSourceFor(list: Campaigns, campaign: Campaign | null): Promise<ActiveInputSource | null> {
  const folder = { kind: 'folder', layout: null, isOutput: true } as const
  const notes = [await readSharedInputFolder(), ...Object.values(list.places).map((place) => place.notes)].flatMap((its) => (its?.path ? [its.path] : []))
  if (campaign && campaign.home !== 'shared') {
    const { saveRoot, reachable } = await foldersIn(list, campaign)
    // Out of reach, it has no lore. Never another campaign's in its place.
    if (!saveRoot || !reachable) throw new LoreAwayError(`the folder of ${campaign.name}`)
    return { ...folder, path: saveRoot, excludeDirs: await leftOutOfOutput(saveRoot, notes) }
  }
  if (!list.outputFolder) return null
  const others = campaign ? await othersIn(list.outputFolder, list, campaign) : []
  const excludeDirs = [...others, ...(await leftOutOfOutput(list.outputFolder, notes))]
  return excludeDirs.length ? { ...folder, path: list.outputFolder, excludeDirs } : null
}

/** The Input folder to read, or null when none is set or the one set cannot be
 *  read right now (a folder that has gone, a browser copy that has not been
 *  read again): the caller then reads the Output folder's documents.
 *
 *  `campaignId` names the campaign the lore is for. A run keeps to its own to
 *  the end, whichever is open by then and also when campaigns are not kept
 *  apart any more. '' is the one lore every session shares while they are not,
 *  which a run begun then keeps to as well. Without it, the open campaign's. */
export async function resolveInputSource(campaignId?: string): Promise<ActiveInputSource | null> {
  const list = await readCampaignList()
  const wanted = campaignId ?? list.currentId
  const campaign = campaignIn(list.campaigns, { campaignId: wanted ?? undefined })
  // Not in the list of the Output folder chosen now: whose lore it is can't be told.
  if (wanted && !campaign) throw new LoreAwayError('that campaign')
  const cfg = campaign ? readCampaignNotes(list, campaign.id) : await readSharedInputFolder()
  if (!(await notesReadable(cfg))) return outputSourceFor(list, campaign)
  return sourceIn(cfg.path, await choicesFor(placeOf(campaign?.id ?? null, cfg)), list, campaign)
}

/** How a folder is read for a campaign: as a vault or not, and what of it is
 *  left out. */
async function sourceIn(folder: string, choices: FolderChoices, list: Campaigns, campaign: Campaign | null): Promise<ActiveInputSource> {
  const vault = await isObsidianVault(folder)
  const layout = vault ? await readVaultLayoutFor(folder) : null
  const byDefault = vault ? vaultExcludeDirs(layout) : []
  const others = campaign ? await othersIn(folder, list, campaign) : []
  const read = new Set(choices.read.filter((dir) => !VAULT_ALWAYS_SKIP_DIRS.includes(dir)))
  return {
    kind: vault ? 'obsidian-vault' : 'folder',
    path: folder,
    layout: layout && read.size > 0 ? { ...layout, roles: Object.fromEntries(Object.entries(layout.roles).filter(([dir, role]) => role !== 'exclude' || !read.has(spelled(dir)))) } : layout,
    excludeDirs: [...byDefault.filter((dir) => !read.has(spelled(dir))), ...choices.skip, ...others],
    ...(choices.skip.length ? { leftOut: choices.skip } : {}),
  }
}

/** How a folder would be read if the open campaign used it. */
export async function sourceForOpenCampaign(folder: string): Promise<ActiveInputSource> {
  const list = await readCampaignList()
  const campaign = list.campaigns.find((c) => c.id === list.currentId) ?? null
  return sourceIn(folder, await choicesFor(placeOf(list.currentId, { path: folder, mountSeen: currentMountLabel() })), list, campaign)
}

/** The folders of the Input folder in use that can be ticked: what is read
 *  before the user says otherwise, and what never is. */
export async function choosableFolders(): Promise<{
  vault: boolean
  path: string
  choices: Awaited<ReturnType<typeof choicesFor>>
  byDefault: readonly string[]
  never: readonly string[]
} | null> {
  const list = await readCampaignList()
  const cfg = await readInputFolder()
  if (!(await notesReadable(cfg))) return null
  const campaign = list.campaigns.find((c) => c.id === list.currentId) ?? null
  const { kind, excludeDirs } = await sourceIn(cfg.path, { skip: [], read: [] }, list, null)
  return {
    vault: kind === 'obsidian-vault',
    path: cfg.path,
    choices: await choicesFor(placeOf(list.currentId, cfg)),
    byDefault: excludeDirs,
    never: [...(kind === 'obsidian-vault' ? VAULT_ALWAYS_SKIP_DIRS : []), ...(campaign ? await othersIn(cfg.path, list, campaign) : [])],
  }
}
