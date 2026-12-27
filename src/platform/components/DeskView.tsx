// The app in the Desk look: which cards sit in which place. App.tsx owns the
// cards and their state; both looks draw the same ones.
import { useLayoutEffect, useRef, type ReactNode } from 'react'
import { ArrowLeft, Coffee, MessageSquare } from 'lucide-react'
import { Frame, type Place } from '@/platform/desk'
import { CampaignSwitcher } from '@/features/campaigns'
import { Backdrop } from './Backdrop'
import { BMAC_URL } from './BuyMeACoffeeButton'
import { CampaignFields } from './CampaignFields'
import { FEEDBACK_URL } from './FeedbackButton'
import type { DeskPlace } from '@/platform/lib/tabs'

const PLACES: ReadonlyArray<Place<DeskPlace>> = [
  { id: 'home', label: 'Home', icon: 'home' },
  { id: 'library', label: 'Library', icon: 'library' },
  { id: 'wrapped', label: 'Wrapped', icon: 'good' },
  { id: 'folders', label: 'Campaign', icon: 'folders' },
  { id: 'settings', label: 'Settings', icon: 'settings' },
  { id: 'help', label: 'Help', icon: 'help' },
]

interface Props {
  place: DeskPlace
  /** Campaign Wrapped is on, so it has a place. */
  wrapped: boolean
  onGo: (place: DeskPlace) => void
  /** To where another campaign is added. */
  onAddCampaign: () => void
  onSecretTap: () => void
  alerts: ReactNode
  pages: Record<DeskPlace, ReactNode>
  /** The page behind Home, where a session is added and written. */
  session: { title: ReactNode; open: boolean; onClose: () => void; page: ReactNode }
}

export function DeskView({ place, wrapped, onGo, onAddCampaign, onSecretTap, alerts, pages, session }: Props) {
  const home = useRef<HTMLDivElement>(null)
  const wasOpen = useRef(session.open)
  // To the heading of what opened, or back to Home's main button when the
  // link that was pressed has gone. Before it is drawn: any later, and it would
  // pull somebody out of a box they had begun to type in.
  useLayoutEffect(() => {
    if (wasOpen.current === session.open) return
    wasOpen.current = session.open
    if (session.open) home.current?.querySelector('h2')?.focus({ preventScroll: true })
    else if (home.current?.contains(document.activeElement) || document.activeElement === document.body)
      home.current?.querySelector<HTMLElement>('[data-go]')?.focus({ preventScroll: true })
  }, [session.open])
  return (
    <Frame
      name="Tusk's Tomes"
      mark={
        <img src="/logo.png" alt="" className="h-9 w-9 cursor-pointer select-none object-contain" onClick={onSecretTap} />
      }
      places={PLACES.filter((p) => p.id !== 'wrapped' || wrapped || place === 'wrapped')}
      current={place}
      onGo={onGo}
      about={<CampaignSwitcher onAdd={onAddCampaign} />}
      backdrop={<Backdrop />}
      alerts={alerts}
      extra={
        <div className="flex gap-4 min-[761px]:block">
          <a href={FEEDBACK_URL} target="_blank" rel="noreferrer noopener" className="desk-link" aria-label="Share feedback">
            <MessageSquare size={18} aria-hidden />
            <span className="max-[760px]:hidden">Share feedback</span>
          </a>
          <a href={BMAC_URL} target="_blank" rel="noreferrer noopener" className="desk-link" aria-label="Buy me a coffee">
            <Coffee size={18} aria-hidden />
            <span className="max-[760px]:hidden">Buy me a coffee</span>
          </a>
        </div>
      }
    >
      {/* These stay on the page while another is shown: a run, a reforge, an
          upload and the making of a video each live in a card here, and stop if
          it goes. */}
      <div hidden={place !== 'home'} ref={home}>
        <div hidden={!session.open} className="desk-groups" data-desk-session>
          <button type="button" className="desk-link" onClick={session.onClose}>
            <ArrowLeft size={18} aria-hidden />
            Back to Home
          </button>
          <h2 tabIndex={-1}>{session.title}</h2>
          <div className="flex flex-wrap items-end gap-3" data-session-name>
            <CampaignFields />
          </div>
          {session.page}
        </div>
        {place === 'home' && !session.open && pages.home}
      </div>
      <div hidden={place !== 'library'} className="space-y-5">
        {pages.library}
      </div>
      <div hidden={place !== 'wrapped'} className="space-y-5">
        {pages.wrapped}
      </div>
      {place !== 'home' && place !== 'library' && place !== 'wrapped' && <div className="space-y-5">{pages[place]}</div>}
    </Frame>
  )
}
