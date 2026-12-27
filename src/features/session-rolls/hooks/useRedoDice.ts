// The "Dice and damage" choice in Reforge: whether this chronicle has dice to
// read again, by which AI, and the reading itself.

import { useEffect, useState } from 'react'
import type { SessionRollsSummary } from '@shared/contracts/sessionRolls'
import { tableReaders, type TableReader } from '../lib/readTable'
import { redoDice } from '../lib/redoDice'
import { DICE_CHANGED_EVENT, listEvenings } from '../lib/sessionRollsClient'

export type RedoDice = {
  readers: readonly TableReader[]
  reader: TableReader | undefined
  choose: (key: string) => void
  ticked: boolean
  tick: (on: boolean) => void
  /** Why it can't be done, in words for the user. */
  problem: string | null
  run: (signal: AbortSignal, onLabel: (label: string, share: number) => void) => Promise<void>
}

/** Null when there is nothing to show: the feature is off, or this chronicle
 *  has no dice. */
export function useRedoDice(on: boolean, chronicleId: string | undefined): RedoDice | null {
  const [evenings, setEvenings] = useState<SessionRollsSummary[]>([])
  const [readers, setReaders] = useState<TableReader[]>([])
  const [readerKey, setReaderKey] = useState('')
  const [ticked, setTicked] = useState(false)

  useEffect(() => {
    setEvenings([])
    setTicked(false)
    if (!on || !chronicleId) return
    let gone = false
    const load = () =>
      void listEvenings()
        .then((all) => !gone && setEvenings(all.filter((e) => e.chronicleIds.includes(chronicleId))))
        .catch(() => {})
    load()
    void tableReaders().then((found) => !gone && setReaders(found)).catch(() => {})
    window.addEventListener(DICE_CHANGED_EVENT, load)
    return () => {
      gone = true
      window.removeEventListener(DICE_CHANGED_EVENT, load)
    }
  }, [on, chronicleId])

  if (!evenings.length || !chronicleId) return null
  const reader = readers.find((r) => r.key === readerKey) ?? readers[0]
  const problem =
    evenings.some((e) => e.times === 'file')
      ? "These dice were read with a caption file you added, and Tomes doesn't keep that file. To read them again, add the Foundry file and the caption file under Dice from Foundry."
      : reader
        ? null
        : 'No AI is connected to read them.'
  return {
    readers,
    reader,
    choose: setReaderKey,
    ticked: ticked && !problem,
    tick: setTicked,
    problem,
    run: (signal, onLabel) =>
      redoDice({
        eveningIds: evenings.map((e) => e.id), chronicleId, reader, signal,
        onPart: (done, of) => onLabel(`Dice and damage, part ${Math.min(done + 1, of)} of ${of}`, done / of),
      }),
  }
}
