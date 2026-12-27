import { RefreshCw } from 'lucide-react'
import { Button } from '@/platform/ui/button'

/** In place of an editor whose list did not load. */
export function LoadFailed({ what, onRetry }: { what: string; onRetry: () => void }) {
  return (
    <div className="space-y-2">
      <p className="text-sm text-muted-foreground">
        Your {what} did not load, so it can&apos;t be changed or saved here yet. Nothing in it has been touched.
      </p>
      <Button variant="secondary" size="sm" onClick={onRetry}>
        <RefreshCw className="mr-2 h-4 w-4" />
        Try again
      </Button>
    </div>
  )
}
