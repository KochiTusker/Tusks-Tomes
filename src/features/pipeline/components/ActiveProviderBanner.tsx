// Compact pill above the Chronicle controls that surfaces which Active
// Provider the next run will use. Clicking "change" switches to the
// Settings tab and fires sbts:open-doc so the user lands on the right
// card. Replaces the run-start ProviderSelectModal.

import { openSettings } from '@/platform/components/PageSection'
import type { ActiveConnection } from '@/features/providers'

export function ActiveProviderBanner({ hasLoaded, options, active, notConnected }: ActiveConnection) {
  function jumpToSettings() {
    openSettings('providers')
  }

  // First render: providers fetch hasn't resolved. Render nothing rather
  // than flashing the "no key configured" warning at users who have keys.
  if (!hasLoaded) return null

  if (options.length === 0) {
    return (
      <div className="flex items-center justify-between gap-2 rounded-md border border-destructive/40 bg-destructive/5 px-3 py-2 text-xs">
        <span>
          <strong className="text-destructive">No cloud API key configured.</strong>{' '}
          Add one in Settings to start running the pipeline.
        </span>
        <button
          type="button"
          onClick={jumpToSettings}
          className="font-medium text-destructive underline-offset-2 hover:underline"
        >
          Open Settings →
        </button>
      </div>
    )
  }

  if (!active) return null

  return (
    <div className="flex items-center justify-between gap-2 rounded-md border border-border bg-card/60 px-3 py-2 text-xs">
      <span>
        {notConnected ? <><strong>{active.label}</strong> is not connected yet</> : <>Running with <strong>{active.label}</strong></>}
        {!notConnected && options.length > 1 && (
          <span className="ml-2 text-muted-foreground">
            ({options.length} keys configured)
          </span>
        )}
      </span>
      <button
        type="button"
        onClick={jumpToSettings}
        className="font-medium text-primary underline-offset-2 hover:underline"
      >
        Change in Settings →
      </button>
    </div>
  )
}
