// What a stopped Reforge kept, in words, and one that stopped in the page.
//
// Reforge ran in the page before it ran on the server, and one that stopped
// left its finished parts in browser storage. They were paid for, so the panel
// still offers to carry them on; nothing writes them any more.

import type { ReforgeJob } from '@shared/contracts/jobs'
import { midPhaseResume, reforgePhases, type ReforgeConfig, type ReforgeProgress } from '@shared/engine/pipeline/reforge'
import type { PhaseId } from '@shared/engine/pipeline/types'
import { safeGet, safeRemove } from '@/platform/lib/storage'

const LS_REFORGE_RESUME = 'reforge_resume'

/** A Reforge that stopped before it finished, wherever its work is kept. */
export type StoppedReforge = Pick<ReforgeJob, 'sourceId' | 'config' | 'modelLabel' | 'work'> & {
  campaign: string
  sessionNumber: number
  /** Why it stopped, as shown to the user. */
  reason: string
  /** All of it is written, and only the saving is left. */
  written: boolean
}

export function stoppedInThePage(): StoppedReforge | null {
  const kept = safeGet<Record<string, unknown> | null>(LS_REFORGE_RESUME, null)
  if (!kept || kept.version !== 1 || !kept.sourceId || !kept.progress || !kept.config) return null
  return {
    sourceId: kept.sourceId as string,
    config: kept.config as ReforgeConfig,
    modelLabel: String(kept.modelLabel ?? ''),
    work: kept.progress as ReforgeProgress,
    campaign: String(kept.campaign ?? ''),
    sessionNumber: Number(kept.sessionNumber) || 0,
    reason: String(kept.stopReason ?? ''),
    written: false,
  }
}

export const forgetStoppedInThePage = (): void => safeRemove(LS_REFORGE_RESUME)

const PHASE_NAME: Partial<Record<PhaseId, string>> = {
  phase3_chronicle: 'Chronicle rewrite',
  phase4_extras: 'Extras',
  phase6_condense: 'Condense',
}

/** One line on what a resume keeps and what it will still run. */
export function describeKeptWork(config: ReforgeConfig, progress: ReforgeProgress): string {
  const kept: string[] = []
  const todo: string[] = []
  for (const phase of reforgePhases(config)) {
    if (phase === 'phase6_condense' && progress.condensed) {
      kept.push('the condensed version')
      if (config.doQuickRecap) todo.push('the quick recap')
      continue
    }
    const name = PHASE_NAME[phase]
    const done = phase === 'phase3_chronicle' ? progress.chronicle !== undefined : phase === 'phase4_extras' && !!progress.extras
    if (done) {
      kept.push(phase === 'phase3_chronicle' ? 'the rewritten chronicle' : 'the extras')
      continue
    }
    const at = phase === 'phase6_condense' ? null : midPhaseResume(progress, phase === 'phase3_chronicle' ? 'phase3' : 'phase4')
    if (at) {
      kept.push(`${name} chunks 1–${at.startChunkIndex} of ${progress.inFlight?.totalChunks}`)
      todo.push(`${name} from chunk ${at.startChunkIndex + 1}`)
    } else {
      todo.push(name!)
    }
  }
  const keptText = kept.length ? `Kept: ${joinList(kept)}.` : 'Nothing finished yet.'
  return todo.length ? `${keptText} Resume runs ${joinList(todo)}.` : keptText
}

function joinList(items: string[]): string {
  if (items.length <= 1) return items.join('')
  return `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}`
}
