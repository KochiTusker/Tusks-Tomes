// One line under a finished chronicle, while Campaign Wrapped is on: that its
// session is being read, then what was found, or why it was not read. One that
// waits for nothing but a yes can be read there, for the price beside the button.

import { useState } from 'react'
import { toast } from 'sonner'
import { CHRONICLE_LIBRARY_EVENT } from '@/features/library'
import { Button, Card } from '@/platform/desk'
import type { MomentKind, SessionReading, WhyUnread } from '@shared/contracts/foundMoments'
import { useSessionReading } from '../hooks/useSessionReading'
import { startReading } from '../lib/campaignWrappedClient'
import { inWords, plural } from '../lib/words'
import { NotReadYet, useNotRead } from './NotReadYet'
import { PaidButton } from './PaidButton'
import { WhichAi } from './WhichAi'

export const NOW_ON = 'Campaign Wrapped is on'
export const WHERE_IT_IS = (
  <>
    It is in the menu, under <strong>Wrapped</strong>, and counts every session you have saved.
  </>
)

const ONE: Record<MomentKind, [one: string, many?: string]> = {
  crime: ['crime'],
  promise: ['promise'],
  romance: ['romance'],
  scene: ['funny scene'],
  argument: ['argument'],
  adopted: ['stray taken in', 'strays taken in'],
  last_words: ['time last words were said', 'times last words were said'],
  misname: ['name got wrong', 'names got wrong'],
  odd_line: ['line from another world', 'lines from another world'],
  down: ['time a hero may have gone down', 'times a hero may have gone down'],
}
const isKind = (what: string): what is MomentKind => Object.hasOwn(ONE, what)

const UNREAD: Record<Exclude<WhyUnread, 'stopped' | 'failed'>, string> = {
  'left-out': 'No AI read this session for Wrapped, as you asked. The free counts still include it.',
  free: 'This session is in the free counts of Wrapped. No AI reads your sessions, as you chose.',
  asks: 'Not read for Wrapped yet: your AI now costs more than you said yes to. The question is in Wrapped.',
  'no-heroes': 'Not read for Wrapped yet.',
  'no-words': 'This session has no transcript, so there is nothing to read for Wrapped.',
  declined: 'Your AI declined to read this session for Wrapped, or gave no answer Tomes could use. The free counts still include it.',
}

/** Without the step it was in, which the one line is about already. */
const asSentence = (message: string) => message.replace(/^\[[^\]]*\]\s*/, '').trim().replace(/([^.!?])$/, '$1.')

function inOneLine(reading: SessionReading): string {
  if (reading.state === 'waiting') return 'This session is read for Wrapped next.'
  if (reading.state === 'reading') return 'Being read for Wrapped. You can close this page.'
  if (reading.state === 'read') {
    const found = reading.found.map(({ what, count }) => (isKind(what) ? plural(count, ...ONE[what]) : `${what} ${plural(count, 'time')}`))
    return `Read for Wrapped: ${found.length ? inWords(found) : 'nothing for the tally this time'}.${reading.whole ? '' : ' For a part of it, your AI declined or gave no answer Tomes could use.'}`
  }
  if (reading.why === 'stopped') return 'You stopped the reading for Wrapped.'
  if (reading.why === 'failed') return `Couldn’t read this session for Wrapped: ${asSentence(reading.message ?? '')}`
  if (reading.why) return UNREAD[reading.why]
  return reading.again ? 'This session was read for Wrapped before, but its words have changed since.' : 'This session has not been read for Wrapped yet.'
}

function ReadThisOne({ chronicleId, campaign, letters }: { chronicleId: string; campaign: string; letters: number }) {
  const [starting, setStarting] = useState(false)
  const start = async () => {
    setStarting(true)
    try {
      await startReading(campaign, [chronicleId])
    } catch (err) {
      toast.error(`Couldn't start reading: ${(err as Error).message}`)
    }
    setStarting(false)
    // Every line about this session looks again, also when it was begun elsewhere.
    window.dispatchEvent(new Event(CHRONICLE_LIBRARY_EVENT))
  }
  return (
    <>
      <WhichAi looks={0} />
      <PaidButton letters={letters} work="reading" said="Read this one now" starting={starting} looks={0} start={start} />
    </>
  )
}

/** `justOn`: switched on beside this chronicle a moment ago. */
export function SessionRead({ chronicleId, saved, justOn = false, onOpen }: { chronicleId: string; saved: Record<string, unknown>; justOn?: boolean; onOpen: (question: boolean) => void }) {
  const now = useSessionReading(chronicleId, true)
  const unread = now?.reading.state === 'unread' ? now.reading : null
  const noHeroes = unread?.why === 'no-heroes'
  const notRead = useNotRead(saved, noHeroes ? unread.campaign : undefined)
  // Nothing begins by itself for a session that was finished before the yes.
  if (!justOn && !now?.settled) return null
  const asksHeroes = noHeroes && notRead.heard !== null
  const missing = asksHeroes || (justOn && notRead.runsOff)
  const first = missing && <NotReadYet {...notRead} />
  const atAPress = unread && (unread.why === null || unread.why === 'stopped' || unread.why === 'failed')
  return (
    <Card title={justOn ? NOW_ON : 'Campaign Wrapped'}>
      <div className="space-y-3" data-wrapped-session>
        {justOn && (
          <p>
            {WHERE_IT_IS} {missing ? 'One thing first:' : 'Your next sessions are read automatically, and older ones can be read there at a press.'}
          </p>
        )}
        {justOn && first}
        {now && !(justOn && asksHeroes) && <p role="status">{inOneLine(now.reading)}</p>}
        {!justOn && first}
        {atAPress && <ReadThisOne chronicleId={chronicleId} campaign={unread.campaign} letters={unread.letters} />}
        <Button onClick={() => onOpen(noHeroes || unread?.why === 'asks')}>Open Wrapped</Button>
      </div>
    </Card>
  )
}
