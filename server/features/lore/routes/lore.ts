// API surface for the shared lore folder the user picks.
//
//   GET    /api/lore/status         — where it is + sessions count
//   POST   /api/lore/location/pick    — native folder dialog + what choosing it would do
//   POST   /api/lore/location/preview — what choosing a typed path would do
//   PUT    /api/lore/location         — make a folder the lore folder (set it up if needed)
//   POST   /api/lore/save-chronicle — render a chronicle as .docx and
//                                     drop it under <loreRoot>/Sessions/
//   GET    /api/lore/documents      — what grounding reads: the Input folder's
//                                     documents (an Obsidian vault's notes, or
//                                     any folder's .md/.txt/.pdf/.docx), or
//                                     the Output folder's when no Input folder
//                                     is chosen or it cannot be read now
//   GET    /api/lore/index          — the alias index of the same
//   GET    /api/lore/cards          — the lore cards of the same (pipeline G4)
//
// The Output folder is the lore folder: where Tomes saves. Tomes never writes
// into the Input folder (routes/inputFolder.ts).

import express, { type Router } from 'express'
import path from 'node:path'
import {
  chooseLoreFolder,
  countDocxFiles,
  detectLore,
  previewLoreChoice,
  type LoreStatus,
} from '../services/detection.js'
import {
  renderChronicleDocx,
  writeBeside,
  type ChronicleDocxArgs,
} from '../../library/index.js'
import { readLoreFolder } from '../services/documents.js'
import { campaignOnDisk, isValidId, sessionOnDisk } from '../../../platform/validators.js'
import { findCampaign, readCampaignList } from '../../../platform/campaigns.js'
import { foldersIn, foldersOf } from '../../../platform/campaignFolders.js'
import {
  getCachedAliasIndex,
  getCurrentLoreRoot,
} from '../services/aliasIndexManager.js'
import { resolveInputSource } from '../services/source/inputFolder.js'
import { buildObsidianAliasIndex } from '../services/obsidian/vaultAdapter.js'
import { readAndBuildAliasIndex } from '../services/aliasIndex.js'
import { listObsidianDocuments } from '../services/obsidian/vaultKb.js'
import { readStoredVaultMap } from '../services/obsidian/vaultMapStore.js'
import { isWithin } from '../../../../shared/contracts/folderChoices.js'
import { renderVaultMap, VAULT_MAP_DOC_ID } from '../../../../shared/contracts/vaultMap.js'
import { asyncRoute } from '../../../platform/asyncRoute.js'
import { loopbackOnly } from '../../../platform/loopbackGate.js'
import { pickFolder } from '../services/folderDialog.js'
import { initAliasIndexManager } from '../services/aliasIndexManager.js'
import { activeLoreCards } from '../services/loreCards.js'
import { faultReply } from '../../../platform/diskFault.js'


type DetectedLore = LoreStatus & { loreRoot: string }

/** A folder's documents for the client. The files that could not be read are
 *  named only when there are some. */
async function folderDocuments(root: string, excludeDirs?: readonly string[]) {
  const { documents, problems } = await readLoreFolder(root, excludeDirs)
  return { documents, ...(problems.length ? { problems } : {}) }
}

/** The campaign a request asks the lore of. While campaigns are kept apart the
 *  page always names one; '' is the one lore of all (resolveInputSource). */
const campaignAsked = (req: express.Request): string => (isValidId(req.query.campaign) ? req.query.campaign : '')

/** Detect the lore folder for a write/delete route; send a 404 and return
 *  null if it's missing. GET /documents skips this — it answers 200 with
 *  `found: false` so the UI can surface the detection notes. The returned
 *  status is narrowed to guarantee `loreRoot` is defined for callers. */
async function requireLoreStatus(res: express.Response): Promise<DetectedLore | null> {
  const status = await detectLore()
  if (!status.found || !status.loreRoot) {
    res.status(404).json({
      error:
        'Tusk\'s Lore folder not detected. Create one from Settings or set TUSKS_LORE_DIR in .env.',
    })
    return null
  }
  return status as DetectedLore
}

/** Where the open campaign saves, when that is a folder of its own. */
async function openCampaignFolder() {
  const list = await readCampaignList()
  const campaign = list.campaigns.find((c) => c.id === list.currentId)
  if (!campaign || campaign.home === 'shared') return null
  const { saveRoot, sessionsDir } = await foldersIn(list, campaign)
  if (!saveRoot) return null
  const within = campaign.home === 'own' ? path.basename(saveRoot) : null
  return { path: saveRoot, within, sessionsCount: sessionsDir ? await countDocxFiles(sessionsDir) : 0 }
}

export function loreRouter(): Router {
  const router = express.Router()

  // Detection status + diagnostics. The UI reads this on Settings load and
  // after a choice, so it always reflects the current folder state.
  router.get('/status', asyncRoute('api/lore/status', async (_req, res) => {
    const campaign = await openCampaignFolder()
    res.json({ ...(await detectLore()), ...(campaign ? { campaign } : {}) })
  }))

  // Choosing where the lore folder lives. Every one of these is loopback
  // only: they pick the directory Tomes writes the user's files into, and a
  // LAN visitor choosing that would decide where this machine writes.
  router.post('/location/pick', loopbackOnly(), asyncRoute('api/lore/location/pick', async (_req, res) => {
    const picked = await pickFolder({
      prompt: "Choose the lore folder Tusk's Tomes saves into and Tusk's Vault reads",
      allowNewFolder: true,
    })
    if (!picked.ok) return res.json(picked)
    res.json({ ok: true, path: picked.path, preview: await previewLoreChoice(picked.path) })
  }))

  router.post('/location/preview', loopbackOnly(), asyncRoute('api/lore/location/preview', async (req, res) => {
    const body = (req.body ?? {}) as { path?: unknown }
    res.json(await previewLoreChoice(body.path))
  }))

  router.put('/location', loopbackOnly(), asyncRoute('api/lore/location PUT', async (req, res) => {
    const body = (req.body ?? {}) as { path?: unknown }
    const result = await chooseLoreFolder(body.path)
    if (!result.ok) return res.status(400).json({ error: result.error })
    // Report the folder Tomes will actually use: TUSKS_LORE_DIR, when set,
    // still wins over a choice made here. Grounding reads its alias index
    // from that folder; point it there now rather than at the next restart.
    const effective = await detectLore()
    await initAliasIndexManager(effective.found ? effective.loreRoot ?? null : null)
    res.json({ ok: true, action: result.action, chosen: result.status.loreRoot, ...effective })
  }))

  // Render + save a chronicle .docx into <loreRoot>/Sessions/<campaign>/.
  router.post('/save-chronicle', asyncRoute('api/lore/save-chronicle', async (req, res) => {
    const body = req.body as Partial<ChronicleDocxArgs> & { campaign?: string }
    if (!campaignOnDisk(body.campaign ?? '')) {
      return res.status(400).json({ error: 'campaign is required' })
    }
    const sessionNumber = Number(body.sessionNumber)
    if (!Number.isFinite(sessionNumber) || sessionNumber <= 0) {
      return res.status(400).json({ error: 'sessionNumber must be a positive number' })
    }
    if (typeof body.chronicle !== 'string') {
      return res.status(400).json({ error: 'chronicle is required (string)' })
    }
    const mode: 'full' | 'condensed' = body.mode === 'condensed' ? 'condensed' : 'full'

    const of = await findCampaign({ campaign: body.campaign })
    const folders = await foldersOf(of, body.campaign)
    if (!folders.reachable) {
      return res.status(409).json({
        error: `Nothing was saved: Tomes can't reach the folder of ${of?.name}. Connect its drive, then save again.`,
      })
    }
    if (!folders.sessionsDir && !(await requireLoreStatus(res))) return
    if (!folders.sessionsDir || !folders.saveRoot) return res.status(409).json({ error: 'There is no folder to save this in.' })

    const buf = await renderChronicleDocx({
      campaign: body.campaign ?? '',
      sessionNumber,
      chronicle: body.chronicle,
      extras: body.extras ?? null,
      condensed: body.condensed ?? null,
      mode,
    })

    const dateStr = new Date().toISOString().slice(0, 10) // YYYY-MM-DD
    const fileName = `Session-${sessionOnDisk(sessionNumber)}-${dateStr}-${mode}.docx`
    // Beside any other file of that name: someone may have edited it in Word.
    const { absPath } = await writeBeside(path.join(folders.sessionsDir, fileName), buf)

    const relative = path
      .relative(folders.saveRoot, absPath)
      .split(path.sep)
      .join('/')
    res.json({ ok: true, written: absPath, relativeToLore: relative, mode })
  }))

  // What grounding reads. The client's useLoreDocuments hook calls this on app
  // start (auto-load) and when the user presses Refresh on the Folders card.
  // With an Input folder chosen and readable, that is it: an Obsidian vault's
  // notes (read through the vault readers) or any other folder's documents.
  // Otherwise, and whenever the Input folder cannot be read right now (it
  // moved, a drive is away, a browser copy has not been read again), the
  // Output folder's documents, as before the setting existed. Parse output is
  // mtime-cached so repeated refreshes are cheap unless files changed.
  router.get('/documents', asyncRoute('api/lore/documents GET', async (req, res) => {
    const input = await resolveInputSource(campaignAsked(req))
    if (input?.kind === 'folder') {
      return res.json({
        found: true,
        loreRoot: input.path,
        ...(await folderDocuments(input.path, input.excludeDirs)),
        ...(input.isOutput ? {} : { source: 'input-folder' }),
      })
    }
    const obsidian = input
    if (obsidian) {
      const documents = await listObsidianDocuments(obsidian.path, {
        excludeDirs: obsidian.excludeDirs,
      })
      // The vault map, when one has been written, goes first. It carries only
      // what the map pass saw (folder names, titles, headings) plus the
      // model's reading of them. The audit and chronicle phases lift it out
      // by id and put it ahead of the lore in every chunk prompt. One written
      // before a folder was left out may tell of it, so it waits for a new one.
      const stored = await readStoredVaultMap(obsidian.path)
      if (stored && (obsidian.leftOut ?? []).every((dir) => stored.leftOut?.some((known) => isWithin(dir, known)))) {
        const text = renderVaultMap(stored.map, obsidian.excludeDirs)
        documents.unshift({
          id: VAULT_MAP_DOC_ID,
          name: 'Vault map',
          relPath: '(vault map)',
          type: 'md',
          text,
          sizeBytes: Buffer.byteLength(text, 'utf8'),
          modifiedAt: stored.builtAt,
        })
      }
      return res.json({
        found: true,
        loreRoot: obsidian.path,
        documents,
        source: 'obsidian-vault',
      })
    }
    const status = await detectLore()
    if (!status.found || !status.loreRoot) {
      return res.json({
        found: false,
        documents: [],
        notes: status.notes ?? [],
      })
    }
    res.json({ found: true, loreRoot: status.loreRoot, ...(await folderDocuments(status.loreRoot)) })
  }))

  // GET /api/lore/index — the alias index of what grounding reads. For the
  // Input folder it is built fresh from the folder, in memory (nothing is ever
  // written into it); for the Output folder it is the cached snapshot. Returns
  // 200 with a small `{ status: 'no-lore' }` body when there is neither, so
  // the client doesn't have to special-case a 404.
  router.get('/index', asyncRoute('api/lore/index', async (req, res) => {
    const input = await resolveInputSource(campaignAsked(req))
    if (input?.kind === 'folder') {
      try {
        return res.json({
          status: 'ok',
          loreRoot: input.path,
          index: await readAndBuildAliasIndex(input.path, input.excludeDirs),
          ...(input.isOutput ? {} : { source: 'input-folder' }),
        })
      } catch (err) {
        console.error('[api/lore/index input-folder] failed:', err)
        return res.status(500).json(faultReply(err))
      }
    }
    const obsidian = input
    if (obsidian) {
      try {
        const built = await buildObsidianAliasIndex(obsidian.path, obsidian.excludeDirs)
        return res.json({
          status: 'ok',
          loreRoot: obsidian.path,
          index: built.index,
          source: 'obsidian-vault',
          // The folder roles retrieval weighs notes by. Only present when the
          // lore folder has a layout file, so the answer is unchanged without one.
          ...(obsidian.layout ? { layout: obsidian.layout } : {}),
        })
      } catch (err) {
        console.error('[api/lore/index obsidian] failed:', err)
        return res.status(500).json(faultReply(err))
      }
    }
    const loreRoot = getCurrentLoreRoot()
    if (!loreRoot) {
      return res.json({ status: 'no-lore', index: null })
    }
    const index = getCachedAliasIndex()
    res.json({ status: 'ok', loreRoot, index })
  }))

  // GET /api/lore/cards — one short card per character, place or thing in the
  // same lore, and the relationships it states ("Lore cards", pipeline goal
  // G4). Code only, built from the files as they are now; read-only.
  router.get('/cards', asyncRoute('api/lore/cards', async (req, res) => {
    const cards = await activeLoreCards(campaignAsked(req))
    res.json(cards ? { status: 'ok', cards } : { status: 'no-lore', cards: null })
  }))

  return router
}
