// Compact "Provider & models" link rendered in the app header (top-right)
// and at the bottom of the refinement pipeline. Replaces the ModelDiagnostics
// dialog trigger so there's exactly one source of truth for provider /
// tier / model selection: the Settings tab.
//
// Before this component existed, the same button opened a full picker modal
// whose state could drift from what Settings showed (different stale-cache
// behaviour, different filter logic). Users reported "the Provider & models
// menu shows different model availability to Settings" — this link is the
// fix: clicking it now navigates to Settings, where ProviderSettings /
// ActiveProviderCard / ModelProfileEditor are the canonical UI.

import { Cog } from 'lucide-react'
import { Button } from '@/platform/ui/button'
import { openSettings } from '@/platform/components/PageSection'
import { useActiveConnection } from '../hooks/useActiveConnection'

export function ProviderModelsLink() {
  const { active, notConnected } = useActiveConnection()

  function open() {
    openSettings('providers')
  }

  const label = active ? `Provider & models · ${active.label}${notConnected ? ', not connected yet' : ''}` : 'Provider & models'

  return (
    <Button
      variant="ghost"
      size="sm"
      onClick={open}
      className="max-w-full text-xs"
      title="Open Settings to change provider, tier, and per-phase models."
    >
      <Cog className="mr-1 h-3.5 w-3.5 shrink-0" />
      {/* The provider label runs long ("Claude Code (your subscription)")
          and the button did not shrink, so on a phone it pushed the page
          12px wider than the viewport. Truncate instead — the full text
          stays in the title attribute. */}
      <span className="truncate">{label}</span>
    </Button>
  )
}
