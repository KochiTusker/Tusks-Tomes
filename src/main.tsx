import React from 'react'
import ReactDOM from 'react-dom/client'
import App from './App'
import { FromFoundry } from '@/features/session-rolls'
import { FROM_FOUNDRY_PAGE } from '@shared/contracts/foundryLink'
import { AppErrorBoundary } from './platform/components/AppErrorBoundary'
import { AddonProvider } from './platform/contexts/AddonContext'
import './index.css'
import { takeUpContentChoices } from '@/features/guardrails'
import { keptAfterRestart } from '@/features/pipeline'
import { LS_REFINEMENT, LS_SBV_REPAIR, ensureProvidersInitialized } from '@/features/providers'

const BOOT_ID_KEY = 'server_boot_id'

function clearTransientState(): void {
  for (const key of [LS_REFINEMENT, LS_SBV_REPAIR]) {
    const raw = localStorage.getItem(key)
    const kept = keptAfterRestart(raw)
    if (kept === null) localStorage.removeItem(key)
    else if (kept !== raw) localStorage.setItem(key, kept)
  }
}

async function ensureFreshSessionOnNewBoot(): Promise<void> {
  try {
    const res = await fetch('/api/boot', { cache: 'no-store' })
    if (!res.ok) return
    const { bootId } = (await res.json()) as { bootId?: string }
    if (!bootId) return
    const stored = localStorage.getItem(BOOT_ID_KEY)
    if (stored === bootId) return
    clearTransientState()
    localStorage.setItem(BOOT_ID_KEY, bootId)
  } catch (err) {
    // If the boot endpoint isn't reachable, fall back to fresh-on-every-load
    // so a confused server can never resurrect stale workflow state.
    clearTransientState()
    console.warn('[boot] Could not verify server boot ID; cleared transient state:', err)
  }
}

document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible') void takeUpContentChoices()
})

Promise.all([ensureFreshSessionOnNewBoot(), takeUpContentChoices()]).finally(() => {
  // Kick off provider initialization eagerly so the in-browser SDKs and
  // hasApiKey() sees the keystore-decrypted keys
  // immediately on first render. We don't await — UI components will
  // re-render when subscribers emit, and the pipeline awaits it anyway
  // before its first call.
  void ensureProvidersInitialized()
  ReactDOM.createRoot(document.getElementById('root')!).render(
    <React.StrictMode>
      <AppErrorBoundary>
        <AddonProvider>
          {location.pathname === FROM_FOUNDRY_PAGE ? <FromFoundry /> : <App />}
        </AddonProvider>
      </AppErrorBoundary>
    </React.StrictMode>
  )
})
