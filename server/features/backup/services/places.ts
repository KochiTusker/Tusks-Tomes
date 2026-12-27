// What Tusk's Tomes backs up, and where to. Every file Tomes stores is named
// here, either in a source or in NOT_BACKED_UP with the reason; places.test.ts
// fails when a new one is in neither.
//
// A campaign with a folder of its own adds its sources to the same place, so one
// backup holds every campaign.

import { promises as fs, readFileSync } from 'node:fs'
import path from 'node:path'
import {
  chronicleLibraryDir,
  configDir,
  dataDir,
  glossaryFile,
  personasFile,
  profilesFile,
  routingFile,
  runJobsDir,
  runsDir,
  sessionFactsDir,
  sessionLedgersDir,
  sessionRollsDir,
  sessionsRoot,
  settingsFile,
  speakersFile,
} from '../../../platform/appData.js'
import {
  LORE_APP_SUBDIR,
  LORE_SESSIONS_SUBDIR,
  LORE_NOTES_SUBDIR,
  LORE_TRANSCRIPTS_SUBDIR,
  readChosenLorePath,
  resolveLoreRoot,
} from '../../../platform/loreRoot.js'
import { campaignOfFolder, isCampaignFolder, ownFolderOf, readCampaignFolder } from '../../../platform/campaignFolders.js'
import { readCampaignList, readCampaigns } from '../../../platform/campaigns.js'
import { parseJsonObject, readSavedFile } from '../../../platform/savedFile.js'
import { keptInside } from '../../../platform/keptInside.js'
import { repoRoot } from '../../../platform/repoRoot.js'
import { sanitizeSegment } from '../../../platform/validators.js'
import type { Campaign } from '../../../../shared/contracts/campaigns.js'
import { CAMPAIGN_FOLDER_FILENAME } from '../../../../shared/contracts/campaignFolder.js'
import { VAULT_LAYOUT_FILENAME } from '../../../../shared/contracts/vaultLayout.js'
import { readAllChronicles, readChronicle, resolveLibraryDir, saysAllOf, type SavedChronicle } from '../../library/index.js'
import { browserCopyDirs, derivedDirFor, folderRecordFile, notesFolders } from '../../lore/index.js'
import { DEFAULT_SETTINGS, readSettings } from '../../maintenance/index.js'
import { buildSeedDocument } from '../../personas/index.js'
import { DEFAULT_PROFILES } from '../../providers/index.js'
import { DEFAULT_ROUTING } from '../../routing/index.js'
import { transcriptionEngineFile } from '../../transcription/index.js'
import { DEFAULT_TRANSCRIPTION_ENGINE } from '../../../../shared/contracts/transcriptionEngine.js'
import { workFolderGone } from './compare.js'
import { writeContents } from './contents.js'
import { bySession, eveningsIn, recordingsByName } from './evenings.js'
import { BackupStop, isInside, isOneFile, sameNameKey } from './files.js'
import { FULL_CHRONICLES, FULL_CHRONICLES_KEY, NOTES_COPY, RECORDINGS, WORD_COPIES_KEY, WORD_DOCUMENTS } from './layout.js'
import { mergeCampaigns, mergeFolderRecords, mergeGlossary, mergePersonas, mergeSession, mergeSpeakers, takeIfUntouched, takeUntouchedSettings } from './merge.js'
import { makeWordCopies, wordCopiesDir } from './wordCopies.js'
import { createBackupService, spareRoot, type AppPlaces } from './service.js'
import type { BackupPlace, BackupSource, MergeDocument } from './sources.js'

/** Stored files a backup leaves out on purpose, by name, with the reason. */
export const NOT_BACKED_UP: Record<string, string> = {
  'providers.enc': 'keys and sign-ins',
  '.salt': 'keys and sign-ins',
  'foundry-links.json': 'keys and sign-ins',
  'lore-location.json': 'a folder on this computer',
  'input-folder.json': 'a folder on this computer',
  'last-read': 'what was in a folder on this computer',
  'obsidian-vault.json': 'a folder on this computer (older versions)',
  'whisper-cpp.json': 'programs on this computer',
  'addons.json': 'what is installed on this computer',
  'capability.json': 'measured on this computer',
  'model-availability.json': 'fetched again when needed',
  'openrouter-models.json': 'fetched again when needed',
  'openrouter-providers.json': 'fetched again when needed',
  'chunk-replies': 'a cache of model answers',
  laughter: 'the laughter model, fetched again when needed',
  'diagnostics-config.json': 'logs',
  'diagnostics.log': 'logs',
  'backup.json': "the backup's own notes",
  'input-copies': "a copy of the person's notes, which their browser sends again",
  'folder-copy': "the backup's own second copy",
  'word-copies': 'made again from the saved chronicles; the Word documents in it are copied out',
  'earlier-versions': 'versions a restore replaced',
  '.backups': 'older versions of the names, kept beside them; each backup keeps its own',
}

const LEFT_OUT = [
  'Work that is only in an open page: a transcript you pasted, or a run the page itself is doing.',
  'Your keys and sign-ins. You add those again on a new computer.',
  'Your notes folder (Obsidian or another folder you picked), unless you tick the copy of it. Tomes only reads it, and never puts anything back into it.',
  'Anything else you put in the folder yourself.',
  'Speech models and other downloads. Tomes fetches them again.',
]

/** The mark a backup puts on a session; what is measured from the audio, and
 *  measured again when missing; and what an upload under way leaves: a mark that
 *  would have the next start clear the session away, and a zip that is only
 *  partly there. */
const NOT_OF_A_SESSION = /^[^/]+\/(\.tusks-not-lore|(speech-measure|loudness|laughter)\.json|(original\/)?importing-\d+)$/

/** What a session is made of: its tracks belong to it only when it lists them. */
const SESSION_MANIFEST = /^[^/]+\/manifest\.json$/

/** Never brought back from a backup: where updates come from, and a developer's
 *  switch that cuts transcripts short. Nor what a yes to reading each new session
 *  covered, which is asked again where it would cost something. */
const SETTINGS_LEFT_BEHIND = ['updaterRemote', 'devTestMode', 'wrappedReadsPaidBy', 'wrappedReadsUsd']

/** Records found by their file name (a chronicle, a paused run) can't sit beside
 *  their other version without an id of their own. It is the same one if the
 *  restore is run again. `idOf` finds the id in the path, `within` writes it. */
const withOwnId =
  (idOf: RegExp, within: (record: Record<string, unknown>, id: string) => Record<string, unknown>): BackupSource['asSecondVersion'] =>
  (rel, text, sha256) => {
    const [, id, rest] = idOf.exec(rel) ?? []
    if (!id) return null
    try {
      const second = `${id}-restored-${sha256.slice(0, 8)}`
      return { rel: `${second}${rest}`, text: JSON.stringify(within(JSON.parse(text) as Record<string, unknown>, second), null, 2) }
    } catch {
      return null
    }
  }

const ONE_FILE = /^([^/]+)(\.json)$/
const secondPausedRun = withOwnId(ONE_FILE, (run, runId) => ({ ...run, runId }))
const secondServerRun = withOwnId(/^([^/]+)(\/run\.json)$/, (saved, id) => ({ ...saved, id, run: { ...(saved.run as object), id } }))

/** A made Wrapped is opened by its file's name; the rest of what is kept beside
 *  it belongs to a session or a campaign. */
const secondWrapped = withOwnId(/^(made\/[^/]+)(\.json)$/, (made, id) => ({ ...made, id: id.slice('made/'.length) }))

/** The chronicle that is shown for the record here: a move leaves a copy behind,
 *  marked, that never is. Null when the one it went to is gone. */
const shown = async (here: unknown): Promise<Partial<SavedChronicle> | null> => {
  const record = here as Partial<SavedChronicle> | null
  // One that can't be read now can't stand for the backup's.
  return record?.movedTo && record.id ? readChronicle(record.id).catch(() => null) : record
}

const LIBRARY_RECORDS: Partial<BackupSource> = {
  // Its Obsidian note belongs to the version that is here.
  asSecondVersion: withOwnId(ONE_FILE, ({ movedTo: _left, noteFile: _file, noteMark: _mark, ...record }, id) => ({ ...record, id })),
  isFurther: async (here, backup) => {
    const mine = await shown(here)
    return mine !== null && typeof backup === 'object' && backup !== null && ('movedTo' in backup || saysAllOf(mine, backup))
  },
  hasNewer: async (here) => (await shown(here)) !== null,
  elsewhere: async (rel, backup) => {
    const id = ONE_FILE.exec(rel)?.[1]
    const mine = id ? await readChronicle(id).catch(() => null) : null
    const theirs = backup as Partial<SavedChronicle> | null
    if (!mine || !theirs || theirs.movedTo) return null
    // The one filed last is shown, so it may take this one's place only with
    // everything this one says.
    if (saysAllOf(theirs, mine) && (theirs.movedAt ?? '') > (mine.movedAt ?? '')) return 'new'
    return saysAllOf(mine, theirs) ? 'same' : 'different'
  },
}

/** Tomes writes a session's note again as the session changes, so its older
 *  version stays in the backup with the session's own. */
const SESSION_NOTES: Partial<BackupSource> = { hasNewer: async () => true }

/** Whether a chronicle was saved from this transcript after the run on it began.
 *  A Reforge carries the transcript too, and is not what the run was for. */
const isWritten = async (transcript: unknown, begunAt: unknown): Promise<boolean> =>
  typeof transcript === 'string' && transcript !== '' && typeof begunAt === 'string' &&
  (await readAllChronicles()).some((c) => c.originalTranscript === transcript && c.createdAt > begunAt && !c.provider?.endsWith('-reforge'))

type RunFile = { kind?: string; createdAt?: string; progress?: { rawTranscript?: string } } | null
type PausedRunFile = { createdAt?: string; refinementState?: { rawTranscript?: string } } | null

/** A run that went on after the backup: its older version would only offer to
 *  write, and pay for, the same parts again. */
const runWentOn: BackupSource['isFurther'] = (here, backup) => {
  const savedAt = (run: unknown) => (run as { progress?: { updatedAt?: string } } | null)?.progress?.updatedAt ?? ''
  return savedAt(backup) !== '' && savedAt(here) >= savedAt(backup)
}

const CAMPAIGN_LIST = `${LORE_APP_SUBDIR}/campaigns.json`

/** Finished work, in the folder the person picked. */
async function pickedFolderSources(root: string): Promise<BackupSource[]> {
  const folder = (key: string, name: string): BackupSource => ({ key, name, kind: 'folder', live: path.join(root, key) })
  return [
    folder(LORE_SESSIONS_SUBDIR, 'your session documents'),
    folder(LORE_TRANSCRIPTS_SUBDIR, 'your transcripts'),
    { ...folder(LORE_NOTES_SUBDIR, 'your Obsidian notes of sessions'), ...SESSION_NOTES },
    { key: CAMPAIGN_LIST, name: 'the list of campaigns', kind: 'file', live: path.join(root, ...CAMPAIGN_LIST.split('/')), merge: mergeCampaigns },
    { key: VAULT_LAYOUT_FILENAME, name: 'how your notes are laid out', kind: 'file', live: path.join(root, VAULT_LAYOUT_FILENAME), merge: takeIfUntouched(() => null) },
  ]
}

/** The campaigns a backup in `root` knows: from its lists (one a second computer
 *  saved beside the first one's has a name of its own), and from the file in
 *  each campaign's folder, should a list be damaged. */
async function campaignsInBackup(root: string): Promise<Campaign[]> {
  const dir = path.join(root, LORE_APP_SUBDIR)
  const names = (await fs.readdir(dir).catch(() => [])).filter((name) => /^campaigns( \(from [^/]+\))?\.json$/.test(name)).sort()
  const saved = await Promise.all(names.map((name) => readSavedFile(path.join(dir, name), parseJsonObject)))
  const marked = await markedFolders(root)
  return [
    ...saved.flatMap((s) => (s.state === 'ok' ? readCampaigns(s.value.campaigns) : [])),
    ...marked.flatMap(({ dir, found }) => (found ? [{ ...found, createdAt: '', home: 'own' as const, folder: path.basename(dir) }] : [])),
  ]
}

/** The folders in `root` that say they are a campaign's. `found` is null where
 *  the file that says so is damaged. */
async function markedFolders(root: string): Promise<Array<{ dir: string; found: { id: string; name: string } | null }>> {
  const marked = []
  for (const entry of await fs.readdir(root, { withFileTypes: true }).catch(() => [])) {
    const dir = path.join(root, entry.name)
    // One that won't open, such as a drive's own `lost+found`, says nothing.
    const opens = entry.isDirectory() && (await fs.readdir(dir).then(() => true, () => false))
    if (opens && (await isCampaignFolder(dir))) marked.push({ dir, found: await readCampaignFolder(dir) })
  }
  return marked
}

/** The same for each campaign with a folder of its own, wherever that is now.
 *  They go by the campaign's id, so a renamed folder is still the same one. */
async function campaignSources(picked: string | null, root: string): Promise<Required<Pick<BackupPlace, 'sources' | 'away'>>> {
  const list = { ...(await readCampaignList()), outputFolder: picked }
  const away: NonNullable<BackupPlace['away']> = []
  const known: Array<ReturnType<typeof folderOf>> = []
  const at = async (dir: string) => {
    for (const k of known) if (await isOneFile(k.dir, dir)) return k
    return undefined
  }
  const add = async (campaign: Campaign, dir: string): Promise<string> => {
    const there = await at(dir)
    if (there) return there.key
    const usual = campaignKeyOf(campaign)
    // A copy of a campaign's folder says it is that campaign too, and may be older
    // than the one that is away.
    const key = [...known, ...away].some((k) => k.key === usual) ? `${usual} (${path.basename(dir)})` : usual
    known.push(folderOf(campaign, dir, key))
    return key
  }

  const marked = picked ? await markedFolders(picked) : []
  for (const campaign of list.campaigns) {
    if (campaign.home === 'shared') continue
    const dir = ownFolderOf(list, campaign)
    if (!dir) {
      away.push({ key: campaignKeyOf(campaign), why: `Tomes doesn't know where the folder of ${campaign.name} is on this computer: ${campaign.home === 'own' ? 'choose the Output folder it is in' : 'show Tomes where it is in the list of campaigns'}.` })
      continue
    }
    const holder = await campaignOfFolder(dir)
    const holdsFiles = (await fs.readdir(dir).catch(() => [])).length > 0
    if (holder === campaign.id) await add(campaign, dir)
    else if (holder === null && holdsFiles) away.push({ key: await add(campaign, dir), why: damagedMark(campaign.name) })
    else if (campaign.home === 'elsewhere' || !marked.some((f) => f.found?.id === campaign.id)) {
      // An empty folder in its place is what a missing drive leaves.
      away.push({ key: campaignKeyOf(campaign), why: `Tomes can't find the folder of ${campaign.name}. If it is on another drive or a synced folder, check that it is connected.`, ...(campaign.home === 'own' && !(await fs.stat(dir).catch(() => null)) ? { maybeDeleted: true } : {}) })
      if (campaign.home === 'own' && holder === null) known.push(folderOf(campaign, dir, campaignKeyOf(campaign)))
    }
  }
  // Renamed, copied, or lost from the list.
  for (const { dir, found } of marked) {
    const name = path.basename(dir)
    if (found) await add({ ...found, createdAt: '', home: 'own' }, dir)
    else if (!(await at(dir))) away.push({ key: await add({ id: name, name, createdAt: '', home: 'own' }, dir), why: damagedMark(name) })
  }
  const sources = known.flatMap((k) => k.sources)

  // On a new computer they may be only in the backup yet.
  if (picked && root !== picked) {
    for (const campaign of await campaignsInBackup(root)) {
      const key = campaignKeyOf(campaign)
      const dir = campaign.home === 'own' ? ownFolderOf(list, campaign) : null
      if (!dir || known.some((k) => k.key === key)) continue
      // Made under one name on two computers, it is one campaign: what comes back
      // goes to the folder it has here.
      const same = known.find((k) => sameNameKey(k.campaign.name) === sameNameKey(campaign.name)) ?? (await at(dir))
      if (same) sources.push(...sourcesIn(same.dir, campaign, key, key).map((source) => ({ ...source, onlyBack: true })))
      else {
        await add(campaign, dir)
        sources.push(...known[known.length - 1].sources)
      }
    }
  }
  return { sources, away }
}

const campaignKeyOf = ({ id }: Campaign) => `Campaigns/${id}`

const folderOf = (campaign: Campaign, dir: string, key: string) => ({
  key,
  dir,
  campaign,
  sources: sourcesIn(dir, campaign, key, campaign.home === 'own' ? path.basename(dir) : key),
})

const damagedMark = (name: string) => `What is in the folder of ${name} is backed up, but its ${CAMPAIGN_FOLDER_FILENAME} is missing or damaged, so Tomes doesn't use that folder. Bringing back an older backup puts it right.`

function sourcesIn(dir: string, { name }: Campaign, key: string, at: string): BackupSource[] {
  const folder = (sub: string, what: string, more: Partial<BackupSource> = {}): BackupSource => ({ key: `${key}/${sub}`, at: `${at}/${sub}`, name: `${what} (${name})`, kind: 'folder', live: path.join(dir, ...sub.split('/')), ...more })
  return [
    folder(LORE_SESSIONS_SUBDIR, 'your session documents'),
    folder(LORE_TRANSCRIPTS_SUBDIR, 'your transcripts'),
    folder(LORE_NOTES_SUBDIR, 'your Obsidian notes of sessions', SESSION_NOTES),
    folder(`${LORE_APP_SUBDIR}/chronicle-library`, 'your saved chronicles', LIBRARY_RECORDS),
    folder(CAMPAIGN_FOLDER_FILENAME, 'whose folder it is', { kind: 'file', merge: takeIfUntouched(() => null) }),
  ]
}

async function librarySource(): Promise<BackupSource> {
  return {
    key: `${LORE_APP_SUBDIR}/chronicle-library`,
    name: 'your saved chronicles',
    kind: 'folder',
    live: await resolveLibraryDir(),
    ...LIBRARY_RECORDS,
  }
}

/** Work and settings in Tomes' own storage. Settings differ per computer, so
 *  each keeps its own copy of them in the backup. */
async function ownSources(installId: string): Promise<BackupSource[]> {
  const document = (file: string, name: string, live: string, merge: MergeDocument, more: Partial<BackupSource> = {}): BackupSource => ({
    key: `${LORE_APP_SUBDIR}/${file}`,
    name,
    at: `${LORE_APP_SUBDIR}/computers/${installId}/${file}`,
    kind: 'file',
    perComputer: true,
    live,
    merge,
    ...more,
  })
  const folder = (key: string, name: string, live: string, more: Partial<BackupSource> = {}): BackupSource => ({ key, name, kind: 'folder', live, ...more })
  const app = (name: string) => `${LORE_APP_SUBDIR}/${name}`
  // Where the Save button on a chronicle puts it. TUSKS_SESSIONS_DIR=./sessions
  // is the same folder on a disk that ignores case, and is backed up already.
  const saved = path.join(repoRoot(), 'Sessions')
  const savedMarkdown = (await isOneFile(saved, sessionsRoot())) ? [] : [folder(FULL_CHRONICLES_KEY, 'your full chronicles as text', saved, { at: FULL_CHRONICLES })]
  return [
    folder(RECORDINGS, 'your recordings', sessionsRoot(), { skip: (rel) => NOT_OF_A_SESSION.test(rel), item: (rel) => rel.split('/')[0], spareable: (rel) => rel.split('/')[1] === 'original', mergeFile: (rel) => (SESSION_MANIFEST.test(rel) ? mergeSession : undefined) }),
    folder(app('runs'), 'your paused runs', runsDir(), { comesAndGoes: true, asSecondVersion: secondPausedRun, isOver: async (run) => isWritten((run as PausedRunFile)?.refinementState?.rawTranscript, (run as PausedRunFile)?.createdAt) }),
    folder(app('run-jobs'), 'your runs', runJobsDir(), { comesAndGoes: true, asSecondVersion: secondServerRun, isFurther: runWentOn, isOver: async (run) => ((run as RunFile)?.kind ?? 'chronicle') === 'chronicle' && isWritten((run as RunFile)?.progress?.rawTranscript, (run as RunFile)?.createdAt) }),
    folder(app('session-ledgers'), 'your session ledgers', sessionLedgersDir()),
    folder(app('session-rolls'), 'your dice from Foundry', sessionRollsDir()),
    folder(app('session-facts'), 'what you track and corrected in Campaign Wrapped', sessionFactsDir(), { skip: (rel) => rel.split('/').includes('.backups'), asSecondVersion: secondWrapped }),
    ...savedMarkdown,
    folder(app('vault-maps/copies'), 'the maps of your notes', browserCopyDirs().derived, { comesAndGoes: true }),
    folder(app('vault-maps/folders'), 'the maps of your notes', derivedDirFor(''), { comesAndGoes: true }),
    document('folder-choices.json', 'the folders of your notes you left out', folderRecordFile(), mergeFolderRecords, { staysIfDamaged: true }),
    document('glossary.json', 'your corrections', glossaryFile(), mergeGlossary),
    document('speakers.json', 'your player names', speakersFile(), mergeSpeakers),
    document('personas.json', 'your voices', personasFile(), mergePersonas(buildSeedDocument)),
    document('settings.json', 'your settings', settingsFile(), takeUntouchedSettings(() => DEFAULT_SETTINGS, SETTINGS_LEFT_BEHIND), { staysIfDamaged: true }),
    document('routing.json', 'which AI does which step', routingFile(), takeIfUntouched(() => DEFAULT_ROUTING)),
    document('profiles.json', 'the models you chose', profilesFile(), takeIfUntouched(() => DEFAULT_PROFILES)),
    document('transcription-engine.json', 'your transcription settings', transcriptionEngineFile(), takeUntouchedSettings(() => DEFAULT_TRANSCRIPTION_ENGINE)),
  ]
}

/** Every file of a session goes together, except where the folder holds the
 *  finished work itself: that stays where the app looks for it. */
const arrangeWith =
  (sameFolder: boolean): BackupPlace['arrange'] =>
  async (files, placeOf) => {
    const live = new Map(files.map((f) => [f.key, f.live]))
    const read = async (key: string) => fs.readFile(live.get(key)!, 'utf8').catch(() => null)
    const evenings = await eveningsIn({ keys: [...live.keys()], read }, await readAllChronicles())
    return sameFolder ? recordingsByName(evenings, placeOf) : bySession(evenings)
  }

/** The person's notes, where they asked for a copy of them in the backup folder. */
async function notesSources(root: string): Promise<BackupSource[]> {
  // What an earlier backup copied goes by this one, and stays as it is.
  const before: BackupSource = { key: NOTES_COPY, name: 'your notes', kind: 'folder', live: path.join(dataDir(), 'no-notes'), outOnly: true, comesAndGoes: true }
  if (!(await readSettings()).copyNotes) return [before]
  const real = async (dir: string) => fs.realpath(dir).catch(() => dir)
  const home = await real(root)
  const found: Array<{ live: string; folder: string; campaign: string }> = []
  for (const notes of await notesFolders()) {
    const live = await real(notes.path)
    // One in the other is there already, or would copy itself.
    if (!isInside(live, home) && !isInside(home, live)) found.push({ campaign: notes.campaign, live, folder: sanitizeSegment(notes.name) || 'Notes' })
  }
  const alike = (folder: string) => found.filter((f) => sameNameKey(f.folder) === sameNameKey(folder)).length > 1
  return [
    ...found.map(({ live, folder, campaign }) => ({ ...before, key: `${NOTES_COPY}/${alike(folder) ? `${folder} (${sanitizeSegment(campaign)})` : folder}`, live })),
    before,
  ]
}

export async function tomesPlaces(installId: string): Promise<AppPlaces> {
  const { root: picked } = await resolveLoreRoot()
  // Finished work is in there: without it a backup would look complete and
  // hold none.
  if (!picked && (process.env.TUSKS_LORE_DIR?.trim() || (await readChosenLorePath()))) throw workFolderGone('your finished work')
  // A folder an install names for its backups alone, such as a second mount in
  // Docker. Without one, the backup shares the picked folder.
  const separate = process.env.TUSKS_BACKUP_DIR?.trim()
  const inside = keptInside()
  // The app's own storage is no place for the only other copy of it.
  if (inside && !separate) throw new BackupStop('no-folder', 'Choose a folder on your computer for the copy first.')
  const apart = separate && !(picked && (await isOneFile(separate, picked)))
  const root = apart ? path.resolve(separate) : picked
  if (!root) throw new BackupStop('no-folder', 'Pick the folder Tomes saves into first. The backup goes there too.')

  const library = await librarySource()
  const campaigns = await campaignSources(picked, root)
  const finished = [...(picked ? [...(await pickedFolderSources(picked)), library] : []), ...campaigns.sources]
  const own = await ownSources(installId)
  if (!picked) own.push(library)
  // Records that differed when the library moved into the picked folder.
  else own.push({ key: `${LORE_APP_SUBDIR}/chronicle-library-older`, name: 'chronicles from before you picked a folder', comesAndGoes: true, ...LIBRARY_RECORDS, elsewhere: undefined, kind: 'folder', live: chronicleLibraryDir() })

  // Beside finished work itself, the Word documents a person saves are enough;
  // a second copy that became the work folder still has the others.
  own.push({ key: WORD_COPIES_KEY, at: WORD_DOCUMENTS, name: 'your chronicles as Word documents', kind: 'folder', live: wordCopiesDir(), outOnly: true, comesAndGoes: true, onlyBack: root === picked })
  const sources = [...finished, ...own, ...(await notesSources(root))]
  // Work that lies in the backup folder itself is one copy, however it got
  // there, so the app keeps a second one.
  const alreadyThere: BackupSource[] = []
  for (const source of sources) {
    const there = path.join(root, ...(source.at ?? source.key).split('/'))
    if (source.onlyBack || !(await isOneFile(source.live, there))) continue
    // By the folder's own address, so that no file of it is taken for a copy.
    source.live = there
    alreadyThere.push(source)
  }
  const needs = [
    ...(picked ? [{ dir: picked, holds: 'your finished work' }] : []),
    ...(process.env.TUSKS_SESSIONS_DIR?.trim() ? [{ dir: sessionsRoot(), holds: 'your recordings (TUSKS_SESSIONS_DIR)' }] : []),
  ]
  return {
    main: [{ id: 'main', name: "Tusk's Tomes", kind: 'main', root, sources, needs, away: campaigns.away, arrange: arrangeWith(root === picked), ...(root === picked ? {} : { prepare: makeWordCopies }) }],
    spare: alreadyThere.length ? { id: 'spare', name: "Tomes' own copy", kind: 'main', root: spareRoot(dataDir()), sources: alreadyThere.map((s) => ({ ...s, at: undefined })), needs, away: campaigns.away } : null,
    sameFolder: root === picked,
  }
}

function appVersion(): string {
  return (JSON.parse(readFileSync(path.join(repoRoot(), 'package.json'), 'utf8')) as { version: string }).version
}

export const backups = createBackupService({
  app: 'tomes',
  appName: "Tusk's Tomes",
  appVersion,
  stateFile: () => path.join(configDir(), 'backup.json'),
  earlierDir: () => path.join(dataDir(), 'earlier-versions'),
  places: tomesPlaces,
  inside: keptInside,
  leftOut: LEFT_OUT,
  afterBackup: async ({ root }, record) => writeContents(root, record, await readAllChronicles()),
})

/** Told after a restore, also one that stopped part way: files are back that
 *  were not there when the app started. */
export const whenRestored = (tell: () => Promise<void>): void => backups.whenRestored(tell)

/** Back up by itself from now on, once the person has done so once. */
export const watchForUnsavedWork = (): void => backups.watch()
