// One evening's dice, open on screen: its turns as they stand, and the two
// things the user can change in it. No AI is asked for either.

import { useEffect, useMemo, useState } from 'react'
import { toast } from 'sonner'
import type { RollNames, SessionRollsRecord, TurnDecision } from '@shared/contracts/sessionRolls'
import { readKeptRows, type Roll } from '@shared/rolls/rollFile'
import { settledTurns, type SettledTurn } from '@shared/rolls/settledTurns'
import { settleName, settleTurn, withName, type NameChange } from '../lib/changeEvening'
import { matchedNames, renamed, type Matched } from '../lib/evening'
import { getEvening, getNames } from '../lib/sessionRollsClient'

export type TurnAnswer = Omit<TurnDecision, 'of'> | null

export type OpenEvening = {
  record: SessionRollsRecord
  turns: SettledTurn[]
  rollOf: ReadonlyMap<string, Roll>
  matched: Matched
  rename: (change: NameChange) => void
  /** The user's answer for a turn, or null to go by Tomes again. False when
   *  it could not be saved. */
  settle: (turn: SettledTurn, answer: TurnAnswer) => Promise<boolean>
}

/** @param savedAt changes when the dice were read again elsewhere. */
export function useEvening(id: string, savedAt: string): OpenEvening | { failed: string } | null {
  const [record, setRecord] = useState<SessionRollsRecord | null>(null)
  const [names, setNames] = useState<RollNames>({ links: {} })
  const [failed, setFailed] = useState('')

  useEffect(() => {
    let gone = false
    void (async () => {
      try {
        const found = await getEvening(id)
        const saved = await getNames(found)
        if (gone) return
        setNames(saved)
        setFailed('')
        // By the names as they are now, also when the page was left while a
        // change was still being worked into the saved evenings.
        setRecord(renamed(found, saved))
      } catch (err) {
        if (!gone) setFailed(`Couldn't open these dice: ${(err as Error).message}`)
      }
    })()
    return () => {
      gone = true
    }
  }, [id, savedAt])

  const parts = useMemo(() => {
    if (!record) return null
    const { rolls } = readKeptRows(record.csv)
    return { rolls, turns: settledTurns(record), rollOf: new Map(rolls.map((r) => [r.id, r])) }
  }, [record])

  if (failed) return { failed }
  if (!record || !parts) return null
  return {
    record,
    turns: parts.turns,
    rollOf: parts.rollOf,
    matched: matchedNames(parts.rolls, record.speakers, [], names),
    rename: (change) => {
      const next = withName(names, change)
      setNames(next)
      setRecord(renamed(record, next))
      void settleName(record, change).catch((err: Error) => toast.error(`Couldn't save that name: ${err.message}`))
    },
    settle: async (turn, answer) => {
      try {
        setRecord(renamed(await settleTurn(id, turn, answer), names))
        return true
      } catch (err) {
        toast.error(`Couldn't save your answer: ${(err as Error).message}`)
        return false
      }
    },
  }
}
