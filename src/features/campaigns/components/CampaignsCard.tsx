// The Campaigns card, above the folders: the campaign played now, the others,
// adding one, and moving a session.
//
// Until a campaign is added, or another opened, the list is all there is to it:
// every session shares the folders below, as it always did.

import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { Users } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/platform/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/platform/ui/card'
import { Input } from '@/platform/ui/input'
import { Label } from '@/platform/ui/label'
import { UNSORTED, pickCampaignFolder, putCampaignFolder, type CampaignsReply, type CampaignView, type NewCampaign } from '../lib/campaigns'
import { openCampaign } from '../lib/openCampaign'
import { useCampaigns, type CurrentCampaign } from '../lib/useCampaigns'
import { CampaignSessions } from './CampaignSessions'

function savesTo(c: CampaignView): string {
  if (c.home === 'own') return `“${c.folder}” in your Output folder`
  if (c.home === 'elsewhere') return c.saveFolder ?? 'a folder on another computer'
  return 'your Output folder, in Sessions and Transcripts'
}

function readsFrom({ notes, home }: CampaignView): string {
  if (!notes) return `no notes folder chosen, so Tomes reads ${home === 'shared' ? 'its Output folder' : "this campaign's own chronicles"}`
  return notes.reachable ? notes.name || notes.path : `${notes.name || notes.path}, which Tomes can't reach right now`
}

/** Open the computer's folder window; null when nothing was chosen. */
async function pickFolder(): Promise<string | null> {
  const picked = await pickCampaignFolder()
  if (picked.ok) return picked.path
  if (picked.reason !== 'cancelled') toast.error(picked.detail || "Tomes can't open a folder window here.")
  return null
}

/** Run one thing the user asked for, saying what went wrong if it did. */
function useDoing(): [boolean, (work: () => Promise<void>) => Promise<void>] {
  const [busy, setBusy] = useState(false)
  const run = useCallback(async (work: () => Promise<void>) => {
    setBusy(true)
    try {
      await work()
    } catch (err) {
      toast.error((err as Error).message)
    } finally {
      setBusy(false)
    }
  }, [])
  return [busy, run]
}

type FormProps = {
  /** No campaign has a name yet, so this is the one played now. */
  first: boolean
  hasOutput: boolean
  canChooseFolder: boolean
  busy: boolean
  /** Goes up each time somebody asks for the form, open already or not. */
  asked: number
  onAdd: (campaign: NewCampaign) => Promise<boolean>
  onClose: () => void
}

function AddCampaign({ first, hasOutput, canChooseFolder, busy, asked, onAdd, onClose }: FormProps) {
  const [name, setName] = useState('')
  const [chosen, setChosen] = useState<'own' | 'elsewhere'>('own')
  const elsewhere = !first && canChooseFolder && (chosen === 'elsewhere' || !hasOutput)
  const box = useRef<HTMLInputElement>(null)
  useEffect(() => {
    box.current?.scrollIntoView?.({ block: 'center' })
    box.current?.focus()
  }, [asked])
  const [picking, run] = useDoing()
  // Cancelled while the folder window was open: what is picked there is dropped.
  const gone = useRef(false)
  useEffect(() => {
    gone.current = false
    return () => {
      gone.current = true
    }
  }, [])
  const make = async () => {
    const folder = elsewhere ? await pickFolder() : undefined
    if (folder === null || gone.current) return
    if (!(await onAdd({ name, home: first ? 'shared' : elsewhere ? 'elsewhere' : 'own', folder }))) return
    onClose()
  }
  return (
    <form
      className="space-y-3 rounded-md border p-3"
      onSubmit={(e) => {
        e.preventDefault()
        if (!picking) void run(make)
      }}
    >
      <div className="space-y-2">
        <Label htmlFor="new-campaign">{first ? 'Name of the campaign you play now' : 'Name of the new campaign'}</Label>
        <Input id="new-campaign" ref={box} value={name} maxLength={200} onChange={(e) => setName(e.target.value)} />
      </div>
      {first ? (
        <p className="text-xs text-muted-foreground">It keeps the folders below. You can add your other campaigns after it.</p>
      ) : canChooseFolder ? (
        <fieldset className="space-y-1 text-sm">
          <legend className="text-xs text-muted-foreground">Save its chronicles and transcripts in</legend>
          <label className="flex items-center gap-2">
            <input type="radio" name="campaign-home" checked={!elsewhere} disabled={!hasOutput} onChange={() => setChosen('own')} />
            its own folder inside my Output folder
          </label>
          <label className="flex items-center gap-2">
            <input type="radio" name="campaign-home" checked={elsewhere} onChange={() => setChosen('elsewhere')} />
            another folder I choose
          </label>
        </fieldset>
      ) : (
        <p className="text-xs text-muted-foreground">Its chronicles and transcripts get their own folder inside your Output folder.</p>
      )}
      <div className="flex flex-wrap gap-2">
        <Button size="sm" type="submit" disabled={busy || picking || !name.trim()}>
          {elsewhere ? 'Choose the folder and add it' : 'Add campaign'}
        </Button>
        <Button size="sm" type="button" variant="ghost" onClick={onClose}>
          Cancel
        </Button>
      </div>
    </form>
  )
}

type Props = {
  /** Above 0 while it asks for a new campaign's name, which other pages can have
   *  it do: one more each time it is asked for. */
  adding: number
  onAdd: () => void
  onClose: () => void
}

export function CampaignsCard({ adding, onAdd, onClose }: Props) {
  const { open, current, kept, campaigns, reply, error, load, switching, choose, add } = useCampaigns()
  const [showing, setShowing] = useState<string | null>(null)
  const [moving, run] = useDoing()
  const busy = switching || moving
  const others = campaigns.filter((c) => c.id !== current?.id)

  const move = (id: string) =>
    run(async () => {
      const folder = await pickFolder()
      if (!folder) return
      await putCampaignFolder(id, folder)
      await load()
    })

  const heading = (name: string, id: string | undefined) => (
    <div className="flex flex-wrap items-center justify-between gap-2">
      <span className="min-w-0 break-words font-medium">{name}</span>
      {id === current?.id ? (
        <span className="rounded bg-emerald-500/15 px-2 py-0.5 text-xs text-emerald-700 dark:text-emerald-400">Open now</span>
      ) : (
        <Button size="sm" variant="outline" aria-label={`Open ${name}`} disabled={busy} onClick={() => void choose(id!)}>
          Open
        </Button>
      )}
    </div>
  )

  return (
    <Card className="desk:border-0 desk:bg-transparent desk:shadow-none">
      <CardHeader className="desk:p-0 desk:pb-5">
        <CardTitle className="flex items-center gap-2">
          <Users className="h-5 w-5 text-amber-500 desk:hidden" />
          Campaigns
        </CardTitle>
        <CardDescription>
          {open
            ? 'Opening a campaign changes both what Tomes reads and where it saves. Nothing is moved or deleted.'
            : `Playing more than one? Each can have its own notes folder and its own place for saved chronicles. ${kept && reply ? keeps(kept, reply) : ''}`}
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-3 text-sm desk:p-0">
        {error && <p className="text-xs text-destructive">Couldn't read your campaigns: {error}</p>}
        {(current || campaigns.length > 0 || (open && reply)) && (
          <ul className="space-y-2">
            {current && !current.id && (
              <li className="space-y-1 rounded-md border p-3" aria-label={current.name}>
                {heading(current.name, undefined)}
              </li>
            )}
            {campaigns.map((c) => (
              <li key={c.id} className="space-y-1 rounded-md border p-3" aria-label={c.name}>
                {heading(c.name, c.id)}
                {open ? (
                  <Kept of={c} busy={busy} onFind={() => void move(c.id)}>
                    <SessionsToggle count={c.sessions} shown={showing === c.id} onToggle={() => setShowing(showing === c.id ? null : c.id)} />
                    {showing === c.id && <CampaignSessions of={c.id} campaigns={campaigns} />}
                  </Kept>
                ) : (
                  <p className="text-xs text-muted-foreground">{sessionsText(c.sessions)}</p>
                )}
              </li>
            ))}
            {open && reply && reply.unsorted > 0 && (
              <li className="space-y-1 rounded-md border p-3" aria-label="No campaign">
                <span className="block font-medium">No campaign</span>
                <SessionsToggle count={reply.unsorted} shown={showing === UNSORTED} onToggle={() => setShowing(showing === UNSORTED ? null : UNSORTED)} />
                {showing === UNSORTED && <CampaignSessions of={UNSORTED} campaigns={campaigns} />}
              </li>
            )}
          </ul>
        )}
        {!open && others.length > 0 && (
          <p className="text-xs text-muted-foreground">These share the folders below until you open another one. From then on, each has its own notes folder.</p>
        )}
        {adding > 0 && reply ? (
          <AddCampaign
            asked={adding}
            first={!current && campaigns.length === 0}
            hasOutput={reply.outputFolder !== null}
            canChooseFolder={reply.canChooseFolder}
            busy={busy}
            onAdd={add}
            onClose={onClose}
          />
        ) : (
          <Button
            size="sm"
            variant="outline"
            onClick={() => {
              onAdd()
              if (!reply) void load()
            }}
          >
            Add a campaign
          </Button>
        )}
        {open && (
          <div>
            <Button size="sm" variant="ghost" className="-ml-2" disabled={busy} onClick={() => void run(async () => void (await openCampaign(null)))}>
              Stop keeping campaigns apart
            </Button>
            <p className="text-xs text-muted-foreground">Goes back to one Input folder for all of them. Nothing is deleted.</p>
          </div>
        )}
      </CardContent>
    </Card>
  )
}

/** What becomes of the campaign played now once another is opened. The folders
 *  in use stay with it only the first time: after that they may be another's. */
function keeps({ id, name, notes }: CurrentCampaign, { campaigns, inputFolderStays }: CampaignsReply): string {
  if (notes) return `${name} goes back to the notes folder it had, ${notes.name || notes.path}.`
  const shares = (campaigns.find((c) => c.id === id)?.home ?? 'shared') === 'shared'
  return inputFolderStays && shares ? `${name} keeps the folders below.` : `${name} has no notes folder of its own yet.`
}

/** Where a campaign reads and saves, while they are kept apart. */
function Kept({ of, busy, onFind, children }: { of: CampaignView; busy: boolean; onFind: () => void; children: ReactNode }) {
  return (
    <>
      <p className="break-words text-xs text-muted-foreground">Reads: {readsFrom(of)}</p>
      <p className="break-words text-xs text-muted-foreground">Saves to: {savesTo(of)}</p>
      {!of.reachable && (
        <p className="text-xs text-amber-700 dark:text-amber-300">
          Tomes can't reach that folder right now, so its sessions there aren't shown. Connect its drive
          {of.home === 'elsewhere' && (
            <>
              , or{' '}
              <button type="button" className="underline" disabled={busy} onClick={onFind}>
                show Tomes where it is
              </button>
            </>
          )}
          .
        </p>
      )}
      {children}
    </>
  )
}

const sessionsText = (count: number) => (count === 0 ? 'No sessions yet' : `${count} ${count === 1 ? 'session' : 'sessions'}`)

function SessionsToggle({ count, shown, onToggle }: { count: number; shown: boolean; onToggle: () => void }) {
  if (count === 0) return <p className="text-xs text-muted-foreground">{sessionsText(0)}</p>
  return (
    <button type="button" className="text-xs underline-offset-2 hover:underline" aria-expanded={shown} onClick={onToggle}>
      {shown ? 'Hide' : 'Show'} {sessionsText(count)}
    </button>
  )
}
