// The saved chronicles, with the dice of the sessions that have them, in each
// look. Off, this is the plain list: no tab, no button, no request about dice.

import { useEffect, useState } from 'react'
import { toast } from 'sonner'
import { Dices } from 'lucide-react'
import { Button } from '@/platform/ui/button'
import {
  CHRONICLE_LIBRARY_EVENT,
  DeskLibrary,
  listEveryChronicle,
  SavedChroniclesPanel,
  type DeskLibraryProps,
  type LibraryJob,
  type OpenAt,
} from '@/features/library'
import type { SessionRollsSummary } from '@shared/contracts/sessionRolls'
import { useEvenings } from '../hooks/useEvenings'
import { useSessionRollsOn } from '../hooks/useSessionRollsOn'
import { deleteEvening } from '../lib/sessionRollsClient'
import { eveningDate, plural } from '../lib/words'
import { AddDice } from './AddDice'
import { DiceTab } from './DiceTab'

export const DICE_TAB = 'dice'

const diceOf = (evenings: readonly SessionRollsSummary[], chronicleId: string) =>
  evenings.filter((e) => e.chronicleIds.includes(chronicleId))

function diceTab(evenings: readonly SessionRollsSummary[], chronicleId: string) {
  const own = diceOf(evenings, chronicleId)
  if (!own.length) return null
  // More than one when the halves of an evening were added on two days.
  const content = own.map((e) => (
    <section key={e.id} className="mb-6">
      {own.length > 1 && <h4 className="mb-2 font-semibold">Dice of {eveningDate(e.startedAt)}, {plural(e.counted + e.review, 'turn')}</h4>}
      <DiceTab evening={e} />
    </section>
  ))
  return { value: DICE_TAB, label: 'Dice', content }
}

/** Its place among the Library's jobs. */
export const DICE_JOB = 'dice'

/** The Library of the Desk look, where adding a file is a job of its own: it
 *  goes on being read while another page is open. */
export function DeskLibraryWithDice(props: Omit<DeskLibraryProps, 'extraTab' | 'extraAction' | 'children'>) {
  const on = useSessionRollsOn()
  const evenings = useEvenings(on)
  const [adding, setAdding] = useState<{ to: string | null } | null>(null)
  const [busy, setBusy] = useState(false)
  /** What was chosen for one session is never carried over to another; what
   *  is being read is finished first. */
  const addTo = (to: string | null) => {
    if (!busy) setAdding((now) => (now?.to === to ? now : { to }))
  }
  const job: LibraryJob = {
    id: DICE_JOB,
    title: 'Add dice from Foundry',
    about: 'Works out which rolls counted, from the file Foundry saved.',
    now: busy && 'Under way',
    onOpen: () => addTo(null),
    page: (leave) =>
      adding && (
        <AddDice
          key={adding.to}
          saved={evenings}
          forChronicle={adding.to}
          onBusy={setBusy}
          onClose={() => {
            setAdding(null)
            leave(adding.to ? { chronicleId: adding.to, tab: DICE_TAB } : undefined)
          }}
          onRead={(ids) => {
            setAdding(null)
            return leave(ids.length === 1 ? { chronicleId: ids[0], tab: DICE_TAB } : undefined)
          }}
        />
      ),
  }
  return (
    <DeskLibrary
      {...props}
      jobs={on ? [...props.jobs, job] : props.jobs}
      extraTab={(id) => diceTab(evenings, id)}
      extraAction={(id, sendTo) =>
        on
          ? {
              label: diceOf(evenings, id).length ? 'Change the Foundry file' : 'Add a Foundry file',
              onPress: () => {
                if (sendTo(DICE_JOB)) addTo(id)
              },
            }
          : null
      }
    >
      {on && <LeftBehind evenings={evenings} />}
    </DeskLibrary>
  )
}

export function SessionsWithDice({ openAt }: {
  /** A session, or at the Dice tab of none, the ones that came over from Foundry. */
  openAt: OpenAt
}) {
  const on = useSessionRollsOn()
  const evenings = useEvenings(on)
  const [adding, setAdding] = useState<{ to: string | null } | null>(null)
  useEffect(() => {
    if (openAt?.chronicleId === null && openAt.tab === DICE_TAB) setAdding((now) => now ?? { to: null })
  }, [openAt])

  return (
    <>
      <SavedChroniclesPanel
        openAt={openAt}
        extraTab={(id) => diceTab(evenings, id)}
        extraAction={(id) =>
          on && !diceOf(evenings, id).length ? (
            <Button variant="outline" size="sm" disabled={!!adding} onClick={() => setAdding({ to: id })}>
              <Dices className="mr-1 h-3.5 w-3.5" /> Add a Foundry file
            </Button>
          ) : null
        }
      />
      {on && !adding && (
        <Button variant="ghost" size="sm" onClick={() => setAdding({ to: null })}>
          <Dices className="mr-1 h-3.5 w-3.5" /> Add a Foundry file
        </Button>
      )}
      {on && adding && <AddDice saved={evenings} forChronicle={adding.to} onClose={() => setAdding(null)} />}
      {on && <LeftBehind evenings={evenings} />}
    </>
  )
}

/** Dice whose chronicle was deleted have no session to be shown in. Nothing is
 *  said while a chronicle may only be out of reach. */
function LeftBehind({ evenings }: { evenings: readonly SessionRollsSummary[] }) {
  const [known, setKnown] = useState<ReadonlySet<string> | null>(null)
  useEffect(() => {
    let asked = 0
    const load = () => {
      const mine = ++asked
      void listEveryChronicle()
        .catch(() => null)
        .then((all) => mine === asked && setKnown(all && new Set(all.map((c) => c.id))))
    }
    load()
    window.addEventListener(CHRONICLE_LIBRARY_EVENT, load)
    return () => {
      asked = -1
      window.removeEventListener(CHRONICLE_LIBRARY_EVENT, load)
    }
  }, [evenings])
  const left = known ? evenings.filter((e) => !e.chronicleIds.some((id) => known.has(id))) : []
  if (!left.length) return null
  return (
    <ul className="space-y-1 text-sm" data-dice-left-behind>
      {left.map((e) => (
        <li key={e.id} className="flex flex-wrap items-center gap-2">
          The chronicle of {eveningDate(e.startedAt)} is no longer among your saved chronicles, but its dice are still saved. Add the file again to put them with
          another chronicle.
          <Button
            variant="outline"
            size="sm"
            onClick={() => void deleteEvening(e.id).catch((err: Error) => toast.error(`Couldn't remove these dice: ${err.message}`))}
          >
            Remove these dice
          </Button>
        </li>
      ))}
    </ul>
  )
}
