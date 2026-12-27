import { useLocalStorage } from '@/platform/hooks/useLocalStorage'
import { LS_CAMPAIGN, LS_SESSION } from '@/features/providers'
import { CampaignChoice, useOpenCampaign } from '@/features/campaigns'
import { Input } from '@/platform/ui/input'
import { Label } from '@/platform/ui/label'

/** The campaign's name and this session's number, which name what is saved. */
export function CampaignFields() {
  const [campaign, setCampaign] = useLocalStorage<string>(LS_CAMPAIGN, '')
  const [sessionNumber, setSessionNumber] = useLocalStorage<number>(LS_SESSION, 1)
  const open = useOpenCampaign()
  return (
    <>
      <div className="flex flex-col gap-1.5">
        <Label htmlFor="campaign" className="text-xs uppercase tracking-wider text-muted-foreground">
          Campaign
        </Label>
        {open ? (
          <CampaignChoice id="campaign" />
        ) : (
          <Input
            id="campaign"
            placeholder="e.g. The Underdark Crusade"
            value={campaign}
            onChange={(e) => setCampaign(e.target.value)}
            className="w-64"
          />
        )}
      </div>
      <div className="flex flex-col gap-1.5">
        <Label htmlFor="session" className="text-xs uppercase tracking-wider text-muted-foreground">
          Session №
        </Label>
        <Input
          id="session"
          type="number"
          min={1}
          value={sessionNumber}
          step={1}
          max={9999}
          onChange={(e) => {
            // Math.max(1, …) already rejected zero and negatives, but
            // 3.7 and 999999999 both survived — and the session number
            // lands in the chronicle text and in export filenames.
            const n = Math.floor(Number(e.target.value))
            if (!Number.isFinite(n)) return
            setSessionNumber(Math.min(9999, Math.max(1, n)))
          }}
          className="w-24"
        />
      </div>
    </>
  )
}
