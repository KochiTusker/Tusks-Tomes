// The campaign and session number a finished chronicle is kept under, changed
// on its own page. Nothing changes until it is saved.
import { useState } from 'react'
import { useOpenCampaign } from '@/features/campaigns'
import { Button } from '@/platform/desk'
import { Input } from '@/platform/ui/input'
import { Label } from '@/platform/ui/label'
import { listChronicles } from '../lib/chronicleLibrary'

interface Named {
  campaign: string
  sessionNumber: number
}

export function NameForm({ campaign, sessionNumber, onSave, onClose }: Named & { onSave: (to: Named) => void; onClose: () => void }) {
  const open = useOpenCampaign()
  const [name, setName] = useState(campaign || (open?.name ?? ''))
  const [number, setNumber] = useState(String(sessionNumber))
  /** The name asked for, while another session has it. */
  const [taken, setTaken] = useState<Named | null>(null)
  const n = Math.floor(Number(number))
  const named = name.trim() !== '' && n >= 1 && n <= 9999
  // Kept apart, a campaign is one of those there are: its own, or the open one.
  const campaigns = open && [...new Set([campaign, open.name].filter(Boolean))]
  const save = (to: Named) => {
    onSave(to)
    onClose()
  }
  /** Two sessions may share a number, but only on purpose. */
  const ask = async () => {
    const to = { campaign: name.trim(), sessionNumber: n }
    if (to.campaign === campaign && n === sessionNumber) return onClose()
    // Moving it to another campaign's folder asks this by itself.
    if (campaigns && to.campaign !== campaign) return save(to)
    // Without the library there is nothing to compare with, and nothing is lost.
    const saved = await listChronicles().catch(() => [])
    if (saved.some((s) => s.sessionNumber === n && s.campaign.trim() === to.campaign)) setTaken(to)
    else save(to)
  }
  return (
    <form
      aria-label="Change its name"
      className="w-full space-y-4 rounded-lg border border-border p-4"
      onSubmit={(e) => {
        e.preventDefault()
        if (named && !taken) void ask()
      }}
    >
      <p>Its place in the Library follows, and its text file is saved again under the new name.</p>
      <div className="flex flex-wrap items-end gap-3">
        <div className="space-y-1.5">
          <Label htmlFor="its-campaign">Its campaign</Label>
          {campaigns ? (
            <select
              id="its-campaign"
              autoFocus
              className="block min-h-11 w-64 rounded-md border border-input bg-background px-3"
              value={name}
              onChange={(e) => (setName(e.target.value), setTaken(null))}
            >
              {campaigns.map((c) => (
                <option key={c}>{c}</option>
              ))}
            </select>
          ) : (
            <Input id="its-campaign" autoFocus className="w-64" value={name} onChange={(e) => (setName(e.target.value), setTaken(null))} />
          )}
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="its-number">Its session number</Label>
          <Input id="its-number" type="number" min={1} max={9999} step={1} className="w-24" value={number} onChange={(e) => (setNumber(e.target.value), setTaken(null))} />
        </div>
      </div>
      {taken && (
        <p role="alert">
          {taken.campaign} already has a session {taken.sessionNumber}. Both are kept if you go on.
        </p>
      )}
      <div className="flex flex-wrap gap-3">
        {taken ? (
          <Button go onClick={() => save(taken)}>
            Save it and keep both
          </Button>
        ) : (
          <Button go type="submit" disabled={!named}>
            Save the name
          </Button>
        )}
        <Button onClick={onClose}>Cancel</Button>
      </div>
    </form>
  )
}
