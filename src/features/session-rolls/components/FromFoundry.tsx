// The page Foundry opens to hand sessions over by hand, for a Foundry whose
// address changes or whose browser won't let it reach Tomes directly.
//
// Any website could open this page and offer something, so nothing is stored
// until the user has seen where it comes from and pressed Add. It is only told
// what was added, never anything else.

import { useEffect, useState } from 'react'
import { Button } from '@/platform/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/platform/ui/card'
import { copiesIn } from '@shared/rolls/copies'
import { MAX_ROLL_FILE_CHARS, readRollFile } from '@shared/rolls/rollFile'
import type { SessionReceipt } from '@shared/contracts/foundryLink'
import { useSessionRollsOn } from '../hooks/useSessionRollsOn'
import { letIn } from '../lib/receivedClient'
import { eveningDate, plural } from '../lib/words'

const MAX_SESSIONS = 200

/** Long enough to see what is asked, so a click meant for a window that just
 *  went away in front of this one adds nothing. */
const LOOK_MS = 1_000

type Offer = {
  from: string
  source: MessageEventSource
  sessions: { csv: string; title: string }[]
  /** Offered, but nothing Tomes can read, such as an evening without a roll. */
  unreadable: number
}

/** What was offered, or null if none of it is the recorder's. */
function offered(event: MessageEvent): Offer | null {
  const files = (event.data as { sessions?: unknown } | null)?.sessions
  if (!event.source || !Array.isArray(files) || files.length > MAX_SESSIONS) return null
  const sessions = files.flatMap((csv: unknown) => {
    if (typeof csv !== 'string' || csv.length > MAX_ROLL_FILE_CHARS || copiesIn(csv)?.length !== 1) return []
    const check = readRollFile(csv)
    if (!check.ok) return []
    const rolls = check.sessions.reduce((n, s) => n + s.file.rolls.length, 0)
    return [{ csv, title: `${eveningDate(check.sessions[0].file.startedAt)}, ${plural(rolls, 'roll')}` }]
  })
  return sessions.length ? { from: event.origin, source: event.source, sessions, unreadable: files.length - sessions.length } : null
}

/** Whether this window has been in front, with this in it, for a moment. */
function useLookedAt(shown: unknown): boolean {
  const [lookedAt, setLookedAt] = useState(false)
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>
    const again = () => {
      clearTimeout(timer)
      setLookedAt(false)
      timer = setTimeout(() => setLookedAt(true), LOOK_MS)
    }
    again()
    window.addEventListener('focus', again)
    return () => {
      clearTimeout(timer)
      window.removeEventListener('focus', again)
    }
  }, [shown])
  return lookedAt
}

export function FromFoundry() {
  const on = useSessionRollsOn()
  const [offer, setOffer] = useState<Offer | null>(null)
  const [end, setEnd] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const lookedAt = useLookedAt(offer)
  // Inside another page, its buttons could be covered by something else.
  const alone = window.top === window.self

  useEffect(() => {
    if (!on || !alone || !window.opener) return
    const opener = window.opener as Window
    const listen = (event: MessageEvent) => {
      if (event.source !== opener || (event.data as { tusk?: unknown } | null)?.tusk !== 'sessions') return
      const next = offered(event)
      if (next) setOffer((now) => now ?? next)
      else setEnd('Foundry sent something Tomes could not read. Nothing was added. Save the file in Foundry instead.')
    }
    window.addEventListener('message', listen)
    opener.postMessage({ tusk: 'ready' }, '*')
    return () => window.removeEventListener('message', listen)
  }, [on, alone])

  const add = async ({ from, source, sessions }: Offer) => {
    setBusy(true)
    const receipts: SessionReceipt[] = []
    let problem = ''
    for (const { csv } of sessions) await letIn(csv, from).then((r) => receipts.push(r), (err: Error) => (problem = err.message))
    source.postMessage({ tusk: 'received', receipts }, { targetOrigin: from })
    setBusy(false)
    const added = `${plural(receipts.length, 'session')} added. Open Tomes to read the dice. You can close this window.`
    setEnd(problem ? `${receipts.length ? `${added} ` : ''}${plural(sessions.length - receipts.length, 'session')} could not be added: ${problem} Nothing is lost: it is still in Foundry.` : added)
  }

  const message = !alone
    ? 'Open Tomes in its own window.'
    : !on
      ? 'Switch on Dice from Foundry in the settings of Tomes first, then press the button in Foundry again.'
      : !window.opener
        ? 'Nothing came with this page. Press Send to Tomes in Foundry again.'
        : (end ?? (offer ? null : 'Waiting for Foundry…'))

  return (
    <main className="mx-auto max-w-xl p-6" data-from-foundry>
      <Card>
        <CardHeader>
          <CardTitle>Dice from Foundry</CardTitle>
        </CardHeader>
        <CardContent className="space-y-4 text-sm">
          {message ? (
            <p role="status">{message}</p>
          ) : (
            offer && (
              <>
                <p>
                  <strong className="break-all">{offer.from}</strong> wants to add {plural(offer.sessions.length, 'session')}. Is that your Foundry?
                </p>
                <ul className="list-disc pl-5">
                  {offer.sessions.map((s, i) => (
                    <li key={i}>{s.title}</li>
                  ))}
                </ul>
                {offer.unreadable > 0 && <p>{plural(offer.unreadable, 'more session')} can&apos;t be read, most likely without a dice roll, and will stay in Foundry.</p>}
                <div className="flex gap-2">
                  <Button disabled={busy || !lookedAt} onClick={() => void add(offer)}>
                    Add {offer.sessions.length === 1 ? 'it' : 'them'} to Tomes
                  </Button>
                  <Button variant="outline" disabled={busy} onClick={() => setEnd('Nothing was added. You can close this window.')}>
                    No
                  </Button>
                </div>
              </>
            )
          )}
        </CardContent>
      </Card>
    </main>
  )
}
