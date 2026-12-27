import { AlertTriangle } from 'lucide-react'
import { Button } from '@/platform/ui/button'
import { Card, CardDescription, CardHeader, CardTitle } from '@/platform/ui/card'
import { emitSwitchTab } from '@/platform/lib/appEvents'

/** Shown in place of a tool that needs an AI connection when none is set up.
 *  The advice is the same on every install: the connections live in Settings. */
export function ApiKeyMissingCard() {
  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-destructive">
          <AlertTriangle className="h-5 w-5" />
          No AI connection yet
        </CardTitle>
        <CardDescription>
          Add an OpenRouter or Gemini key in Settings, or sign in to Claude Code or Codex there. A local
          model on a strong graphics card can take some steps, but the chronicle needs one of these.
        </CardDescription>
        <div>
          <Button variant="outline" size="sm" onClick={() => emitSwitchTab('settings')}>
            Open Settings
          </Button>
        </div>
      </CardHeader>
    </Card>
  )
}
