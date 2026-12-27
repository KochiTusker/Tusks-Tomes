// API surface for the Input folder: what the AI reads for grounding.
//
//   GET  /api/input-folder              — the folder, its kind, size, map and what changed
//   PUT  /api/input-folder              — read a folder in place: { path };
//                                         { path: '' } stops using the Input folder
//   POST /api/input-folder/pick         — the computer's own folder window
//   POST /api/input-folder/refresh      — read it again; the card then refreshes the map
//                                         Both of these answer 409 with { different }
//                                         when the folder looks like another one, and
//                                         go ahead when sent { replace: true }
//   GET  /api/input-folder/last-read    — names, sizes and dates of the notes last read
//   GET  /api/input-folder/folders      — its folders, and which of them are read
//   POST /api/input-folder/folders      — change which: { skip, read, campaign? }
//   GET  /api/input-folder/vault-map    — the vault's structure, its stored map, and
//                                         whether the map is stale
//   PUT  /api/input-folder/vault-map    — store a map the client generated
//   POST /api/input-folder/copy/{plan,files,finish}
//                                       — a folder read in the browser, kept as a copy
//                                         and brought up to date with only what changed
//                                         (services/browserCopy.ts)
//
// Tomes only ever READS the Input folder. What it derives from one (the vault
// map, the alias index) is written to the app's own directories, never into
// the folder; what it makes (chronicles, cleaned transcripts) goes to the
// Output folder (routes/lore.ts). The folder may be an Obsidian vault or any
// folder of files (services/source/inputFolder.ts). Mounted for every install
// from server/addons/featureRoutes.ts, behind loopbackOnly().

import express, { type Express, type Router } from 'express'
import path from 'node:path'
import {
  addBrowserCopyFiles,
  browserCopyListing,
  browserCopyName,
  finishBrowserCopy,
  planBrowserCopy,
  uploadCampaign,
  cancelBrowserCopy,
} from '../services/browserCopy.js'
import {
  CampaignChangedError,
  campaignCopies,
  choosableFolders,
  currentMountLabel,
  placeOf,
  dropUnusedCopies,
  dirReadable,
  inputFolderName,
  isObsidianVault,
  readInputFolder,
  writeInputFolder,
} from '../services/source/inputFolder.js'
import { changesSince, describeInputFolder, forgetInputStatusCache, listFolderNow } from '../services/source/inputStatus.js'
import { forgetLastRead, keepLastRead, readLastRead } from '../services/source/lastRead.js'
import { chooseFolders, foldersToChoose } from '../services/source/folderTree.js'
import { carryChoices } from '../services/source/folderRecord.js'
import { cardShown, parseCardShown, parseFolderChoices, spelled } from '../../../../shared/contracts/folderChoices.js'
import { VAULT_ALWAYS_SKIP_DIRS } from '../services/obsidian/vaultAdapter.js'
import { scanVaultStructure, vaultStructureFingerprint } from '../services/obsidian/vaultStructure.js'
import { readStoredVaultMap, restoreVaultLayout, writeStoredVaultMap } from '../services/obsidian/vaultMapStore.js'
import { sanitizeVaultMap, type VaultMapStatus } from '../../../../shared/contracts/vaultMap.js'
import { compareNotes, differentFolderText, type NotesChanges } from '../../../../shared/contracts/notesChanges.js'
import { copyFolderName } from '../../../../shared/contracts/browserFolder.js'
import { pickFolder } from '../services/folderDialog.js'
import { isValidId } from '../../../platform/validators.js'
import { asyncRoute } from '../../../platform/asyncRoute.js'
import { readCampaignList } from '../../../platform/campaigns.js'
import { loopbackOnly } from '../../../platform/loopbackGate.js'

/** Note the folder was read now, keeping the settings that go with it. The
 *  folders left out go with the notes when they are the same ones elsewhere. */
async function recordRead(folderPath: string, changes: NotesChanges | undefined, openThen?: string | null): Promise<void> {
  const cfg = await readInputFolder()
  const campaign = openThen === undefined ? (await readCampaignList()).currentId : openThen
  if (changes && !changes.different && changes.kept * 2 >= Math.max(1, changes.before)) {
    await carryChoices(placeOf(campaign, cfg), placeOf(campaign, { path: folderPath, mountSeen: currentMountLabel() }))
  }
  await writeInputFolder({
    ...cfg,
    path: folderPath,
    name: inputFolderName(folderPath),
    readAt: new Date().toISOString(),
  }, openThen)
}

/** Read a folder in place and make it the Input folder, saying what changed
 *  since the last read. One that looks like a different folder changes nothing
 *  until the user has said so. `campaign` is the open one as the request came:
 *  if another is opened meanwhile, nothing is changed. Finding no notes where there were some is not
 *  reading it: what was last read stays known. */
async function readInPlace(res: express.Response, folder: string, replace: boolean, campaign: string | null): Promise<void> {
  // A copy was compared in the browser, which sees the folder it came from.
  const last = browserCopyName(folder) === null ? await readLastRead() : null
  let changes: NotesChanges | undefined
  let listing: Awaited<ReturnType<typeof listFolderNow>> | undefined
  if (last) {
    const same = last.sameFolder && (await readInputFolder()).path === folder
    listing = await listFolderNow(folder)
    changes = changesSince(last, listing.notes, listing.source.excludeDirs, same)
    if (same && changes.now === 0 && changes.before > 0) return void res.json({ ok: true, ...(await describeInputFolder()) })
    if (changes.different && !replace) return void res.status(409).json({ ok: false, error: differentFolderText(changes), different: changes })
  } else forgetInputStatusCache()
  await recordRead(folder, changes, campaign)
  // Nothing in it says nothing about the folder: a drive that isn't there yet
  // still shows its empty place.
  if (listing && Object.keys(listing.notes).length > 0) await keepLastRead(campaign, folder, listing.source.excludeDirs, listing.notes)
  else await forgetLastRead(campaign)
  // A copy nobody reads any more is only disk.
  await dropUnusedCopies()
  res.json({ ok: true, ...(await describeInputFolder({ justRead: true })), ...(changes ? { read: changes } : {}) })
}

/** The campaign the page had open when the user began choosing: null for none
 *  (sent as ''), undefined when the request doesn't say. */
const campaignChosenFor = (req: express.Request): string | null | undefined =>
  req.body?.campaign === '' ? null : isValidId(req.body?.campaign) ? req.body.campaign : undefined

/** Whether another campaign is open now than when the user began choosing. */
const campaignChanged = (req: express.Request, currentId: string | null): boolean => {
  const chosenFor = campaignChosenFor(req)
  return chosenFor !== undefined && chosenFor !== currentId
}

const refuseChanged = (res: express.Response) => res.status(400).json({ ok: false, error: new CampaignChangedError().message })

/** The shape of a vault, as the map pass may see it: every folder but the ones
 *  always skipped, so it can give each a role, including folders the layout
 *  file now excludes, and none the user left out. */
async function mappedStructure(vaultPath: string) {
  const leftOut = [...((await choosableFolders())?.choices.skip ?? [])].sort()
  const structure = await scanVaultStructure(vaultPath, [...VAULT_ALWAYS_SKIP_DIRS, ...leftOut])
  return { structure, leftOut, fingerprint: vaultStructureFingerprint(structure, leftOut) }
}

/** The vault the Input folder names, or a 400 answer. The map only exists for
 *  an Obsidian vault: it describes the vault's folders. */
async function requireVault(res: express.Response): Promise<string | null> {
  const cfg = await readInputFolder()
  if (!cfg.path || !(await dirReadable(cfg.path))) {
    res.status(400).json({ error: 'No readable Input folder chosen.' })
    return null
  }
  if (!(await isObsidianVault(cfg.path))) {
    res.status(400).json({ error: 'The Input folder is not an Obsidian vault, so it has no vault map.' })
    return null
  }
  return cfg.path
}

export function inputFolderRouter(): Router {
  const router = express.Router()
  // A batch of notes from a folder read in the browser. The app-wide parser
  // (server/index.ts) has already read the body by the time it gets here, so
  // what bounds a copy is browserCopy.ts: the per-note, note-count and total
  // limits of shared/contracts/browserFolder.ts. Registered ahead of the
  // router's own parser all the same, so a batch never meets its 256kb limit
  // should the app-wide one change.
  router.post('/copy/files', express.json({ limit: '4mb' }), asyncRoute('api/input-folder/copy/files', async (req, res) => {
    const result = addBrowserCopyFiles(req.body?.uploadId, req.body?.files)
    res.status(result.ok ? 200 : 400).json(result)
  }))
  // The browser's list of every note (path, size, date) is larger than the
  // router's default; it carries no text.
  router.post('/copy/plan', express.json({ limit: '2mb' }), asyncRoute('api/input-folder/copy/plan', async (req, res) => {
    // One copy is kept per folder name, so another campaign's would be replaced.
    if (typeof req.body?.name === 'string' && (await campaignCopies()).includes(copyFolderName(req.body.name))) {
      const error = 'Another campaign reads a folder of that name. Rename one of the two folders, then choose it again.'
      return void res.status(400).json({ ok: false, error })
    }
    const { currentId } = await readCampaignList()
    if (campaignChanged(req, currentId)) return void refuseChanged(res)
    const result = planBrowserCopy(req.body?.name, req.body?.isObsidianVault, req.body?.files, req.body?.leftOut, currentId)
    res.status(result.ok ? 200 : 400).json(result)
  }))
  router.use(express.json({ limit: '256kb' }))

  router.get('/', asyncRoute('api/input-folder GET', async (req, res) => {
    res.json(await describeInputFolder({ anyListing: req.query.counting === '1' }))
  }))

  // For a folder read in the browser: only it can compare the two.
  router.get('/last-read', asyncRoute('api/input-folder/last-read', async (_req, res) => {
    const { path: folder } = await readInputFolder()
    res.json({ notes: (await readLastRead())?.notes ?? null, copy: browserCopyName(folder) })
  }))

  // Choose a folder the server can read in place. Read-only: no write-probe,
  // since nothing is ever written into it.
  router.put('/', asyncRoute('api/input-folder PUT', async (req, res) => {
    const { currentId } = await readCampaignList()
    if (campaignChanged(req, currentId)) return void refuseChanged(res)
    const body = (req.body ?? {}) as { path?: unknown }
    if (typeof body.path === 'string' && body.path.trim() === '') {
      // Stop using the Input folder: grounding reads the Output folder again.
      // Nothing in the folder itself is touched; only the copies Tomes kept.
      forgetInputStatusCache()
      await writeInputFolder({ path: '', name: '', readAt: '' }, currentId)
      await forgetLastRead(currentId)
      await dropUnusedCopies()
      return res.json({ ok: true, ...(await describeInputFolder()) })
    }
    const folderPath = typeof body.path === 'string' ? body.path.trim() : ''
    if (!folderPath || !path.isAbsolute(folderPath)) {
      return res.status(400).json({ error: 'path must be an absolute path.' })
    }
    if (!(await dirReadable(folderPath))) {
      return res.status(400).json({ error: `Not a readable directory: ${folderPath}` })
    }
    await readInPlace(res, folderPath, req.body?.replace === true, currentId)
  }))

  // On the computer the server runs on, its own folder window answers a real
  // path. Anywhere else (a cloud host, a container with no folder mounted,
  // whose gate answers this route) it answers reason 'unavailable', and the
  // card opens the browser's folder window instead, sending the notes to the
  // copy routes below.
  router.post('/pick', async (_req, res) => {
    try {
      res.json(await pickFolder({ prompt: 'Choose the Input folder Tusk\'s Tomes reads for grounding' }))
    } catch (err) {
      console.error('[api/input-folder/pick] failed:', err)
      res.status(500).json({ ok: false, reason: 'error', detail: (err as Error).message })
    }
  })

  // Read the folder again. A folder read in place is simply read afresh (a
  // note's text is parsed again when its date moved); a browser copy is
  // refreshed by the card through the copy routes, which then record the
  // read. A folder that cannot be read answers its status as it is, 'missing'.
  router.post('/refresh', asyncRoute('api/input-folder/refresh', async (req, res) => {
    const { currentId } = await readCampaignList()
    if (campaignChanged(req, currentId)) return void refuseChanged(res)
    const cfg = await readInputFolder()
    if (cfg.path && (await dirReadable(cfg.path))) return void (await readInPlace(res, cfg.path, req.body?.replace === true, currentId))
    res.json({ ok: true, ...(await describeInputFolder()) })
  }))

  // Which folders of it are read. Listed by name; no note is opened.
  router.get('/folders', asyncRoute('api/input-folder/folders GET', async (_req, res) => {
    res.json((await foldersToChoose()) ?? { folders: [], loose: 0 })
  }))

  router.post('/folders', asyncRoute('api/input-folder/folders POST', async (req, res) => {
    const { currentId } = await readCampaignList()
    if (campaignChanged(req, currentId)) return void refuseChanged(res)
    const choices = parseFolderChoices(req.body)
    if (!choices) return void res.status(400).json({ error: 'skip and read must each be a list of folders inside the Input folder.' })
    const now = await foldersToChoose()
    if (!now) return void res.status(400).json({ error: "Tomes can't find your notes folder right now, so nothing was changed." })
    // A page from before an update doesn't say what it showed.
    await chooseFolders(choices, parseCardShown(req.body) ?? cardShown(now), currentId)
    res.json(await foldersToChoose())
  }))

  // --- Vault map --------------------------------------------------------
  //
  // The map is written by the active AI provider, which only the client can
  // reach, so the work splits in two: the server reports the vault's shape
  // and whether the stored map still matches it, and the client generates a
  // map when it does not and stores it here. Both reads are structure-only;
  // the map is stored in the app's own directories, never the vault.

  router.get('/vault-map', asyncRoute('api/input-folder/vault-map GET', async (_req, res) => {
    const vaultPath = await requireVault(res)
    if (!vaultPath) return
    const { structure, fingerprint } = await mappedStructure(vaultPath)
    const map = await readStoredVaultMap(vaultPath)
    const stale = !map || map.fingerprint !== fingerprint
    // A current map whose layout file was replaced (another vault's map was
    // written since) gets its roles back here, without an AI call.
    if (map && !stale) await restoreVaultLayout(vaultPath, map, structure)
    const body: VaultMapStatus = { structure, fingerprint, map, stale }
    res.json(body)
  }))

  router.put('/vault-map', asyncRoute('api/input-folder/vault-map PUT', async (req, res) => {
    const vaultPath = await requireVault(res)
    if (!vaultPath) return
    const raw = (req.body ?? {}) as { fingerprint?: unknown; map?: unknown }
    const map = sanitizeVaultMap(raw.map)
    if (!map) return res.status(400).json({ error: 'Body must be { fingerprint, map } with a usable map.' })
    // A map is only stored against the shape it describes. If the vault
    // changed while the model was writing, the client is told to try again
    // rather than saving a map that is already out of date.
    const { structure, leftOut, fingerprint } = await mappedStructure(vaultPath)
    if (raw.fingerprint !== fingerprint) {
      return res.status(409).json({ error: 'The vault changed while the map was being written.', fingerprint })
    }
    // Unticked by themselves, not only by the user: the layout still says so,
    // for Tusk's Vault too.
    const byDefault = new Set((await choosableFolders())?.byDefault.map(spelled))
    const excluded = leftOut.filter((dir) => byDefault.has(dir))
    res.json({ ok: true, map: await writeStoredVaultMap(vaultPath, { fingerprint, leftOut, excluded, map }, structure) })
  }))

  // Finishing a copy makes it the Input folder: the browser has just read the
  // folder, which is what choosing or refreshing one means.
  router.post('/copy/finish', asyncRoute('api/input-folder/copy/finish', async (req, res) => {
    if (req.body?.cancel === true) {
      res.json({ ok: cancelBrowserCopy(req.body?.uploadId) })
      return
    }
    const inUse = browserCopyName((await readInputFolder()).path)
    const { currentId } = await readCampaignList()
    const uploadFor = uploadCampaign(req.body?.uploadId)
    if (uploadFor !== undefined && uploadFor !== currentId) {
      cancelBrowserCopy(req.body?.uploadId)
      return void refuseChanged(res)
    }
    const last = await readLastRead()
    const result = finishBrowserCopy(req.body?.uploadId, req.body?.dropMissing === true, inUse)
    if (result.ok) {
      forgetInputStatusCache()
      const copied = browserCopyName(result.path)
      const same = copied === inUse
      const changes = last && copied !== null ? compareNotes(last.notes, browserCopyListing(copied), same) : undefined
      await recordRead(result.path, changes, uploadFor)
      // The folder read before is no longer the one in use.
      await dropUnusedCopies()
    }
    // 409: files would be lost, and the upload waits for a yes.
    res.status(result.ok ? 200 : 'lost' in result ? 409 : 400).json(result.ok ? { ...result, ...(await describeInputFolder()) } : result)
  }))

  return router
}

/** Mounts the Input folder routes.
 *
 *  loopbackOnly is load-bearing here, not decorative: every route on this
 *  router names a folder on the host or opens a native dialog, and the copy
 *  routes write into the app's data directory. That is only ever safe for a
 *  request that came from this machine. TUSKS_HOST=0.0.0.0 is a documented
 *  option, and the router mounts unconditionally, so this gate is the only
 *  thing scoping it. Do not remove it, and do not add a route here that
 *  assumes one. */
export function registerInputFolderRoutes(app: Express): void {
  app.use('/api/input-folder', loopbackOnly(), inputFolderRouter())
}
