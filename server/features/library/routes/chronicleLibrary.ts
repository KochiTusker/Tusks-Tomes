// Saved Chronicles library — server-side persistence for finished pipeline
// runs. The client auto-saves a completed run here the moment it finishes, so
// a chronicle survives page reloads, dev-server restarts, and browser-cache
// clears (the localStorage refinement_state is wiped on a new server boot).
//
// One {id}.json file per chronicle, under <lore>/.tomes/chronicle-library when a
// Tusk's Lore folder exists and {dataDir}/chronicle-library otherwise, or in the
// campaign's own folder (see ../services/savedChronicles.ts). Each save also writes the cleaned transcript
// as Markdown into <lore>/Transcripts/<campaign>/, and the session as an
// Obsidian note into <lore>/Obsidian notes/<campaign>/. The
// store is deliberately dumb: it holds opaque chronicle/extras/condensed
// payloads plus a little metadata for the library list. Separate from the
// grounding Knowledge Base (chronicles are outputs, not canonical lore inputs)
// AND from the singular /api/chronicle markdown export.

import express, { type Router } from 'express'
import {
  deleteChronicle,
  inTurn,
  makeId,
  readLibrary,
  readChronicle,
  saveTranscriptFile,
  sessionLengths,
  summarize,
  writeChronicle,
  type SavedChronicle,
} from '../services/savedChronicles.js'
import { saveSessionNote, sessionNoteOf } from '../services/sessionNotes.js'
import { findCampaign } from '../../../platform/campaigns.js'
import { isValidChronicleId } from '../../../platform/validators.js'
import { asyncRoute } from '../../../platform/asyncRoute.js'
import type { ChronicleSummary } from '../../../../shared/contracts/chronicleLibrary.js'
import { foundAround, readSearch } from '../services/findInChronicle.js'
import { readPlayed } from '../../../../shared/contracts/playedSession.js'
import { faultReply } from '../../../platform/diskFault.js'

export function chronicleLibraryRouter(): Router {
  const router = express.Router()

  // List — summaries only, newest first. `partial` while some can't be read now.
  router.get('/', asyncRoute('api/chronicles GET', async (req, res) => {
    const search = readSearch(req.query.find)
    const out: ChronicleSummary[] = []
    const { chronicles, whole } = await readLibrary()
    for (const c of chronicles) {
      const found = search && foundAround(c, search)
      if (search) {
        // Long transcripts take a while: let others be answered in between,
        // and stop once nobody is waiting for this any more.
        await new Promise((next) => setImmediate(next))
        if (res.destroyed) return
      }
      if (!search || found !== null) out.push({ ...summarize(c), ...(found && { found }) })
    }
    out.sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1))
    res.json({ chronicles: out, ...(whole ? {} : { partial: true }) })
  }))

  // How long the newest chronicles came out, for estimating the next one.
  router.get('/lengths', asyncRoute('api/chronicles GET lengths', async (_req, res) => {
    res.json({ lengths: await sessionLengths() })
  }))

  // Full record.
  router.get('/:id', async (req, res) => {
    const id = req.params.id
    if (!isValidChronicleId(id)) return res.status(400).json({ error: 'invalid id' })
    try {
      const rec = await readChronicle(id)
      if (!rec) return res.status(404).json({ error: 'not found' })
      res.json(rec)
    } catch (err) {
      console.error('[api/chronicles GET :id] failed:', err)
      res.status(500).json(faultReply(err))
    }
  })

  // The session as an Obsidian note, the same as the one kept beside it.
  // `whole=1` puts the full chronicle in place of its short version.
  router.get('/:id/note', asyncRoute('api/chronicles GET note', async (req, res) => {
    const id = String(req.params.id)
    if (!isValidChronicleId(id)) return void res.status(400).json({ error: 'invalid id' })
    const rec = await readChronicle(id)
    if (!rec) return void res.status(404).json({ error: 'not found' })
    res.json(await sessionNoteOf(rec, req.query.whole === '1'))
  }))

  // Save a finished run. Returns the persisted record (with id + createdAt).
  router.post('/', async (req, res) => {
    const body = (req.body ?? {}) as Partial<SavedChronicle>
    if (typeof body.chronicle !== 'string' || !body.chronicle.trim()) {
      return res.status(400).json({ error: 'chronicle (non-empty string) is required' })
    }
    const given: SavedChronicle = {
      id: makeId(),
      createdAt: new Date().toISOString(),
      campaign: typeof body.campaign === 'string' ? body.campaign : '',
      campaignId: typeof body.campaignId === 'string' ? body.campaignId : undefined,
      sessionNumber: typeof body.sessionNumber === 'number' ? body.sessionNumber : 0,
      provider: typeof body.provider === 'string' ? body.provider : undefined,
      chronicle: body.chronicle,
      extras: body.extras ?? undefined,
      condensed: body.condensed ?? undefined,
      groundedTranscript:
        typeof body.groundedTranscript === 'string' ? body.groundedTranscript : undefined,
      originalTranscript:
        typeof body.originalTranscript === 'string' ? body.originalTranscript : undefined,
      refusals: body.refusals ?? undefined,
      dmQuestions: body.dmQuestions ?? undefined,
      dmAnswers: body.dmAnswers ?? undefined,
      ...readPlayed(body),
      savedFile: typeof body.savedFile === 'string' ? body.savedFile : undefined,
      savedFileMark: typeof body.savedFileMark === 'string' ? body.savedFileMark : undefined,
    }
    try {
      const rec = await writeChronicle(given)
      await saveTranscriptFile(rec)
      // Reading a large vault for the links takes a while, and somebody is waiting.
      void saveSessionNote(rec)
      res.status(201).json(rec)
    } catch (err) {
      console.error('[api/chronicles POST] failed:', err)
      res.status(500).json(faultReply(err))
    }
  })

  // Update an existing record — used when extras / condensed are generated
  // after the initial save, or the run is filed under another name. Merges
  // provided fields; missing fields untouched.
  router.put('/:id', async (req, res) => {
    const id = req.params.id
    if (!isValidChronicleId(id)) return res.status(400).json({ error: 'invalid id' })
    try {
      const body = (req.body ?? {}) as Partial<SavedChronicle>
      const saved = await inTurn(async () => {
        const existing = await readChronicle(id)
        if (!existing) return null
        const refiled = typeof body.campaign === 'string' && body.campaign.trim() !== ''
        const [from, to] = refiled ? [await findCampaign(existing), await findCampaign({ campaign: body.campaign })] : [null, null]
        const changed: SavedChronicle = {
          ...existing,
          campaign: refiled ? body.campaign! : existing.campaign,
          // A new name is looked up by that name, not by the old id.
          campaignId: refiled ? undefined : existing.campaignId,
          // As after a move: a transcript there may be another session's. A name
          // no campaign has yet makes one when the chronicle is saved.
          movedFrom:
            refiled && from && to?.id !== from.id
              ? [...(existing.movedFrom ?? []), { campaign: existing.campaign, sessionNumber: existing.sessionNumber }]
              : existing.movedFrom,
          sessionNumber: typeof body.sessionNumber === 'number' ? body.sessionNumber : existing.sessionNumber,
          chronicle: typeof body.chronicle === 'string' && body.chronicle.trim() ? body.chronicle : existing.chronicle,
          extras: body.extras !== undefined ? body.extras : existing.extras,
          condensed: body.condensed !== undefined ? body.condensed : existing.condensed,
          groundedTranscript:
            typeof body.groundedTranscript === 'string' ? body.groundedTranscript : existing.groundedTranscript,
          originalTranscript:
            typeof body.originalTranscript === 'string' ? body.originalTranscript : existing.originalTranscript,
          refusals: body.refusals !== undefined ? body.refusals : existing.refusals,
          dmQuestions: body.dmQuestions !== undefined ? body.dmQuestions : existing.dmQuestions,
          dmAnswers: body.dmAnswers !== undefined ? body.dmAnswers : existing.dmAnswers,
          ...readPlayed(body),
          savedFile: typeof body.savedFile === 'string' ? body.savedFile : existing.savedFile,
          savedFileMark: typeof body.savedFileMark === 'string' ? body.savedFileMark : existing.savedFileMark,
        }
        return { before: existing, merged: await writeChronicle(changed) }
      })
      if (!saved) return res.status(404).json({ error: 'not found' })
      const { before, merged } = saved
      if (typeof body.groundedTranscript === 'string' || before.transcriptOwed) await saveTranscriptFile(merged, before)
      void saveSessionNote(merged, before)
      res.json(merged)
    } catch (err) {
      console.error('[api/chronicles PUT] failed:', err)
      res.status(500).json(faultReply(err))
    }
  })

  router.delete('/:id', async (req, res) => {
    const id = req.params.id
    if (!isValidChronicleId(id)) return res.status(400).json({ error: 'invalid id' })
    try {
      await deleteChronicle(id)
      res.json({ ok: true })
    } catch (err) {
      console.error('[api/chronicles DELETE] failed:', err)
      res.status(500).json(faultReply(err))
    }
  })

  return router
}
