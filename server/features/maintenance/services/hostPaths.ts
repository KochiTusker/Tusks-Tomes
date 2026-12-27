// Display-only host path labels for the `.diagnose` folder when Tomes runs
// behind mounted folders (such as Docker compose + launchers). Never used for
// filesystem I/O — display and copy-path responses only.

import { folderByLine, keptInside } from '../../../platform/keptInside.js'
import { joinHostPath } from '../../../../shared/lib/hostPath.js'

/** Where the `.diagnose` folder sits on the owner's computer, when passed as
 *  `TUSKS_DIAGNOSE_DIR_LABEL` (see docker/compose.yaml). Falls back to
 *  `data/diagnose` when `TUSKS_LORE_DIR_LABEL` is set without it (an older
 *  compose file that still mounts `.diagnose` to `data/diagnose`). */
export function diagnoseHostLabel(env: NodeJS.ProcessEnv = process.env): string {
  const explicit = (env.TUSKS_DIAGNOSE_DIR_LABEL ?? '').trim().slice(0, 1024)
  if (explicit) return explicit
  if (diagnosesInStorage(env)) return ''
  if ((env.TUSKS_LORE_DIR_LABEL ?? '').trim()) return 'data/diagnose'
  return ''
}

/** Kept in Docker's own storage, where no address on this computer leads to
 *  them: the page saves them out instead. */
export const diagnosesInStorage = (env: NodeJS.ProcessEnv = process.env): boolean =>
  keptInside(env) !== null || folderByLine(env) !== null

/** Display/copy path for a file directly inside `.diagnose/`. */
export function hostDiagnoseFilePath(
  filename: string,
  fallbackPath: string,
  env: NodeJS.ProcessEnv = process.env,
): string {
  const hostDir = diagnoseHostLabel(env)
  return hostDir ? joinHostPath(hostDir, filename) : fallbackPath
}

/** Display/copy path for a file inside `.diagnose/blocked-chunks/`. */
export function hostBlockedChunkPath(
  filename: string,
  fallbackPath: string,
  env: NodeJS.ProcessEnv = process.env,
): string {
  const hostDir = diagnoseHostLabel(env)
  return hostDir ? joinHostPath(hostDir, 'blocked-chunks', filename) : fallbackPath
}
