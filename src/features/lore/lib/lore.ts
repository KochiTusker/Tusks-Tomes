// React-side client for /api/lore — the Output folder (Tusk's Lore folder)
// detection, choosing where it lives, and chronicle .docx export.

import { apiJson } from '@shared/engine/platform/apiClient'
import type { StartedWith } from '@shared/contracts/keptInside'
import type { ExtrasOutput, CondenseOutput } from '@/features/pipeline'

export type LoreStatus = {
  found: boolean
  loreRoot?: string
  sessionsDir?: string
  /** Where cleaned transcripts are written (<lore>/Transcripts). */
  transcriptsDir?: string
  sessionsCount?: number
  writable?: boolean
  /** env: TUSKS_LORE_DIR (an install's own folder, Docker's mount). chosen: picked in the app. */
  source: 'env' | 'chosen' | 'none'
  /** The folder is storage of Tomes' own, not one on this computer. */
  inside?: StartedWith
  /** A folder on this computer, given in the pasted line that started Tomes. */
  byLine?: StartedWith
  notes?: string[]
  /** The open campaign's own folder, when it has one. `within`: its place inside
   *  the Output folder, when it is there. */
  campaign?: { path: string; within: string | null; sessionsCount: number }
}

export async function getLoreStatus(): Promise<LoreStatus> {
  return apiJson<LoreStatus>('/api/lore/status', { errorMode: 'text', bodySlice: 200 })
}

export type LoreChoicePreview =
  | { ok: true; action: 'use' | 'create'; target: string }
  | { ok: false; error: string }

export type LorePickResult =
  | { ok: true; path: string; preview: LoreChoicePreview }
  | { ok: false; reason: 'cancelled' | 'unavailable' | 'error'; detail?: string }

/** Open the native folder dialog on this computer. */
export async function pickLoreLocation(): Promise<LorePickResult> {
  return apiJson<LorePickResult>('/api/lore/location/pick', { method: 'POST', errorMode: 'json' })
}

/** Make a folder the lore folder, setting it up when needed. */
export async function chooseLoreLocation(
  path: string,
): Promise<LoreStatus & { ok: true; action: 'use' | 'create' }> {
  return apiJson<LoreStatus & { ok: true; action: 'use' | 'create' }>('/api/lore/location', {
    method: 'PUT',
    body: { path },
    errorMode: 'json',
  })
}

export type LoreSaveResult = {
  ok: true
  written: string
  relativeToLore: string
  mode: 'full' | 'condensed'
}

export async function saveChronicleToLore(args: {
  campaign: string
  sessionNumber: number
  chronicle: string
  extras: ExtrasOutput | null
  condensed: CondenseOutput | null
  mode: 'full' | 'condensed'
}): Promise<LoreSaveResult> {
  return apiJson<LoreSaveResult>('/api/lore/save-chronicle', {
    method: 'POST',
    body: args,
    errorMode: 'json',
  })
}
