// Backup and restore over HTTP. Slow work is started here and followed through
// GET /status, so it survives the page that asked for it. Loopback only: it
// reads and writes the person's folders (mounted in server/index.ts).

import express, { type Response, type Router } from 'express'
import type { BackupProblemCode } from '../../../../shared/contracts/backup.js'
import { asyncRoute } from '../../../platform/asyncRoute.js'
import { BackupStop } from '../services/files.js'
import { backups } from '../services/places.js'
import type { BackupService, RestoreAsk } from '../services/service.js'

const HTTP_STATUS: Partial<Record<BackupProblemCode, number>> = { 'no-backup': 404, failed: 500 }

/** Answer a stop with its sentence; anything else is asyncRoute's. */
async function answer(res: Response, work: () => unknown): Promise<void> {
  try {
    res.json(await work())
  } catch (err) {
    if (!(err instanceof BackupStop)) throw err
    res.status(HTTP_STATUS[err.code] ?? 409).json({ error: err.message, problem: err.toProblem() })
  }
}

function askOf(body: unknown): RestoreAsk {
  const { place, record, includeRemoved, includeOlder } = (body ?? {}) as Partial<Record<keyof RestoreAsk, unknown>>
  if (typeof place !== 'string' || typeof record !== 'string') throw new BackupStop('no-backup', 'Choose a backup from the list first.')
  return { place, record, includeRemoved: includeRemoved === true, includeOlder: includeOlder === true }
}

export function backupRouter(service: BackupService = backups): Router {
  const router = express.Router()
  router.use(express.json({ limit: '64kb' }))

  router.get('/status', asyncRoute('api/backup/status', (_req, res) => answer(res, () => service.status())))
  router.get('/points', asyncRoute('api/backup/points', (_req, res) => answer(res, async () => ({ points: await service.points() }))))

  /** Start something, then answer with the status it is followed through. */
  const starts = (tag: string, start: (body: Record<string, unknown>) => void) =>
    asyncRoute(tag, (req, res) =>
      answer(res, () => {
        start((req.body ?? {}) as Record<string, unknown>)
        res.status(202)
        return service.status()
      }),
    )

  router.post('/run', starts('api/backup/run', ({ join, manyGone, newFolder, thorough }) =>
    service.startBackup({ join: join === true, manyGone: manyGone === true, newFolder: newFolder === true }, thorough === true)))
  router.post('/preview', starts('api/backup/preview', (body) => service.startPreview(askOf(body))))
  router.post('/restore', starts('api/backup/restore', (body) =>
    service.startRestore({ ...askOf(body), token: String(body.token ?? ''), acceptMissing: body.acceptMissing === true })))
  router.post('/stop', starts('api/backup/stop', () => service.stop()))

  return router
}
