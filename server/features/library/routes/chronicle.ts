// Persist a finished chronicle (plus extras / condensed) as a markdown
// file inside the repo, so each session's output lives alongside the
// project tree and can be browsed / committed like any other file.
//
// Layout (relative to repo root):
//   Sessions/<campaign>/<campaign> - Session <n>.md
//
// The file is named after the user's own campaign and nothing else, so two
// campaigns never share a label. A file that is already there is written over
// only by the run that wrote it, and only while it still holds what that run
// wrote. Another run's chronicle, or one the user has edited, is kept and the
// new text goes beside it, as
//   Sessions/<campaign>/<campaign> - Session <n> (2).md

import express, { type Router } from 'express'
import path from 'node:path'
import { repoRoot } from '../../../platform/repoRoot.js'
import { campaignOnDisk, sanitizeSegment } from '../../../platform/validators.js'
import {
  renderChronicleDocx,
  type ChronicleDocxArgs,
  type CondenseOutput,
  type ExtrasOutput,
} from '../services/docxRenderer.js'
import { writeBeside } from '../services/writeBeside.js'
import { asyncRoute } from '../../../platform/asyncRoute.js'

const REPO_ROOT = repoRoot()

/** The file name a saved chronicle is written under. A variant (reforge / iteration copy) gets its own
 *  name so it never overwrites the canonical Session N export or a prior
 *  variant. */
export function sessionFileName(campaign: string, sessionNumber: number, variant = ''): string {
  const safeVariant = sanitizeSegment(variant)
  const rest = ` - Session ${sessionNumber}${safeVariant && ` - ${safeVariant}`}.md`
  return campaignOnDisk(campaign, rest) + rest
}

const relativeToRepo = (absPath: string) => path.relative(REPO_ROOT, absPath).split(path.sep).join('/')

export function chronicleRouter(): Router {
  const router = express.Router()

  router.post('/save', asyncRoute('chronicle/save', async (req, res) => {
    const { campaign, sessionNumber, content, variant, ownPath, ownMark } = req.body as {
      campaign?: string
      sessionNumber?: number
      content?: string
      /** Optional filename discriminator. When set (e.g. a reforge / iteration
       *  copy), it's appended to the filename so the new version lands as its
       *  OWN file instead of overwriting the canonical session export — every
       *  copy is then kept on disk until the user deletes it. */
      variant?: string
      /** The `path` this run's last save answered. */
      ownPath?: string
      /** The `mark` that same save answered. */
      ownMark?: string
    }

    const safeCampaign = campaignOnDisk(campaign ?? '')
    if (!campaign || !safeCampaign) {
      return res
        .status(400)
        .json({ error: 'campaign is required to save a chronicle' })
    }
    const sn = Number(sessionNumber)
    if (!Number.isFinite(sn) || sn <= 0) {
      return res
        .status(400)
        .json({ error: 'sessionNumber must be a positive number' })
    }
    if (typeof content !== 'string' || !content.trim()) {
      return res.status(400).json({ error: 'content is required' })
    }

    const dir = path.join(REPO_ROOT, 'Sessions', safeCampaign)

    const { absPath, keptOther, mark, unchanged } = await writeBeside(
      path.join(dir, sessionFileName(campaign, sn, typeof variant === 'string' ? variant : '')),
      content,
      typeof ownPath === 'string' && ownPath
        ? { path: ownPath, mark: typeof ownMark === 'string' ? ownMark : undefined, relative: relativeToRepo }
        : undefined,
    )

    res.json({
      ok: true,
      path: relativeToRepo(absPath),
      absPath,
      // Another run's file, or an edited one, had the name and was left as it is.
      keptOther,
      mark,
      // This run had already saved this very text, so nothing was written.
      unchanged,
    })
  }))

  // Render a chronicle (full or condensed) as a formatted .docx and stream it
  // straight back as a download. Unlike /save and the Lore export, this needs
  // no Lore folder — it's the "Download .docx" button's backend, available on
  // any run. Reuses the same renderer the Lore export uses so the formatting
  // is identical.
  router.post('/docx', asyncRoute('chronicle/docx', async (req, res) => {
    const { campaign, sessionNumber, chronicle, extras, condensed, mode } =
      req.body as {
        campaign?: string
        sessionNumber?: number
        chronicle?: string
        extras?: ExtrasOutput | null
        condensed?: CondenseOutput | null
        mode?: 'full' | 'condensed'
      }

    if (typeof chronicle !== 'string' || !chronicle.trim()) {
      return res.status(400).json({ error: 'chronicle is required' })
    }
    const sn = Number(sessionNumber)
    const safeSession = Number.isFinite(sn) && sn > 0 ? sn : 0
    const safeMode: ChronicleDocxArgs['mode'] = mode === 'condensed' ? 'condensed' : 'full'

    const buffer = await renderChronicleDocx({
      campaign: typeof campaign === 'string' ? campaign : '',
      sessionNumber: safeSession,
      chronicle,
      extras: extras ?? null,
      condensed: condensed ?? null,
      mode: safeMode,
    })

    const rest = `-session-${safeSession}${safeMode === 'condensed' ? '-condensed' : ''}.docx`
    // Express writes a name in any alphabet as a header can carry it.
    res.attachment((campaignOnDisk(campaign ?? '', rest) || 'campaign') + rest)
    res.send(buffer)
  }))

  return router
}
