// Linking Foundry, shown under the Dice from Foundry switch: make a code, type
// it in Foundry once, and sessions come over by themselves from then on. What
// came over stays until it is cleared here.

import { useCallback, useEffect, useState } from 'react'
import { toast } from 'sonner'
import { Button } from '@/platform/ui/button'
import type { FoundryLinkState, ReceivedSession } from '@shared/contracts/foundryLink'
import { useReceived } from '../hooks/useReceived'
import { clearReceived, getLinks, removeLink, startLinking, stopLinking } from '../lib/receivedClient'
import { plural } from '../lib/words'

const LOOK_EVERY_MS = 2_000
const day = (iso: string) => new Date(iso).toLocaleString(undefined, { day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' })
const failed = (err: Error) => toast.error(`That didn't work: ${err.message}`)

/** The code with this Tomes' own port in front, so Foundry knows where to go. */
const typed = (code: string) => `${location.port || 80}-${code.slice(0, 4)}-${code.slice(4)}`

export function FoundryLink() {
  const [state, setState] = useState<FoundryLinkState | null>(null)
  const code = state?.code ?? null

  const refresh = useCallback(() => getLinks().then(setState).catch(() => {}), [])
  useEffect(() => void refresh(), [refresh])
  // Until the first sessions are over too: they come a moment after the link.
  const expecting = !!code || !!state?.links.some((l) => !l.lastReceivedAt)
  useEffect(() => {
    if (!expecting) return
    const timer = setInterval(() => {
      if (!code && document.visibilityState !== 'visible') return
      void getLinks().then((next) => {
        if (next.links.some((l) => !state?.links.some((old) => old.id === l.id))) toast.success('Foundry is linked. Your sessions come over by themselves from now on.')
        setState(next)
      }).catch(() => {})
    }, LOOK_EVERY_MS)
    return () => clearInterval(timer)
  }, [code, expecting, state])

  if (!state) return null
  const act = (work: () => Promise<unknown>) => () => void work().then(refresh, failed)

  return (
    <div className="space-y-3 text-sm" data-foundry-link>
      {state.links.map((link) => (
        <div key={link.id} className="flex flex-wrap items-center justify-between gap-2">
          <p>
            Linked with <strong className="break-all">{link.origin}</strong>
            <span className="block text-xs text-muted-foreground">
              {link.lastReceivedAt ? `Last session came over ${day(link.lastReceivedAt)}.` : `Linked ${day(link.linkedAt)}. No session has come over yet.`}
            </span>
          </p>
          <Button variant="outline" size="sm" onClick={act(() => removeLink(link.id))}>
            Remove link
          </Button>
        </div>
      ))}
      {code ? (
        <div className="space-y-2 rounded-md border border-border p-3">
          <p>
            In Foundry, open the settings of the Tusk&apos;s Tomes recorder, press <strong>Link to Tomes</strong> and type this code. Only
            type it there.
          </p>
          <p className="font-mono text-xl tracking-widest" data-link-code>
            {typed(code.code)}
          </p>
          <p className="text-xs text-muted-foreground">
            Works once, until {new Date(code.until).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })}. Your browser may ask
            whether Foundry may reach apps on this device: choose Allow.
          </p>
          <div className="flex gap-2">
            <Button variant="outline" size="sm" onClick={() => void navigator.clipboard.writeText(typed(code.code)).then(() => toast.success('Copied.'), failed)}>
              Copy
            </Button>
            <Button variant="outline" size="sm" onClick={act(stopLinking)}>
              Cancel
            </Button>
          </div>
        </div>
      ) : (
        <div className="space-y-1">
          <Button variant="outline" size="sm" onClick={act(startLinking)}>
            {state.links.length ? 'Link another Foundry' : 'Link Foundry'}
          </Button>
          {!state.links.length && (
            <p className="text-xs text-muted-foreground">
              Optional. Link once, and your sessions come over by themselves whenever Foundry and Tomes are open on this computer at the
              same time. Without it, you choose the file yourself.
            </p>
          )}
        </div>
      )}
      <CameOver />
    </div>
  )
}

/** Tomes' own copies of what came over, and a way to be rid of them. */
function CameOver() {
  const received = useReceived(true)
  const [busy, setBusy] = useState(false)
  if (!received.length) return null
  const waiting = received.filter((s) => s.state === 'waiting')
  const settled = received.filter((s) => s.state !== 'waiting')
  const read = settled.filter((s) => s.state === 'done').length
  const counts = [read && `${read} read`, settled.length - read && `${settled.length - read} left out`, waiting.length && `${waiting.length} waiting`]

  const clear = async (these: ReceivedSession[], what: string) => {
    if (!window.confirm(`Clear ${plural(these.length, 'session')} from Tomes? ${what} This can't be undone.`)) return
    setBusy(true)
    try {
      const cleared = await clearReceived(these)
      const stayed = these.length - cleared
      toast.success(`Cleared ${plural(cleared, 'session')}.${stayed ? ` ${plural(stayed, 'session')} changed in the meantime and stayed.` : ''}`)
    } catch (err) {
      failed(err as Error)
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="space-y-2" data-came-over>
      <p>
        Kept from Foundry: {plural(received.length, 'session')} ({counts.filter(Boolean).join(', ')}).
      </p>
      <div className="flex flex-wrap gap-2">
        {settled.length > 0 && (
          <Button
            variant="outline"
            size="sm"
            disabled={busy}
            onClick={() => void clear(settled, 'Dice you have read stay with their sessions. Any you left out are then only in Foundry, and in your backups if you make them.')}
          >
            Clear those read or left out
          </Button>
        )}
        {waiting.length > 0 && (
          <Button
            variant="outline"
            size="sm"
            disabled={busy}
            onClick={() => void clear(waiting, "You haven't read their dice yet, and Foundry won't send them again by itself.")}
          >
            Clear those waiting
          </Button>
        )}
      </div>
    </div>
  )
}
