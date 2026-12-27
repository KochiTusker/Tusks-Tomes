// Changes the user makes to evenings that were already read: who is who, and
// what counted in a turn. No AI is asked, and no chronicle is touched.

import { sameCampaign, type CampaignRef } from '@shared/contracts/campaigns'
import type { RollNames, SessionRollsRecord, SessionRollsSummary, TurnDecision } from '@shared/contracts/sessionRolls'
import type { SettledTurn } from '@shared/rolls/settledTurns'
import { renamed } from './evening'
import { getEvening, getNames, listEvenings, saveEvening, saveNames } from './sessionRollsClient'

let last: Promise<unknown> = Promise.resolve()

/** One change after another: each reads what the one before it saved, and the
 *  last one made is the one that stays. */
export function inTurn<T>(work: () => Promise<T>): Promise<T> {
  const mine = last.then(work)
  last = mine.catch(() => {})
  return mine
}

/** Who one Foundry name is ('' to match it by itself), or who the DM is. */
export type NameChange = { name: string; owner: string } | { dm: string | undefined }

export function withName(names: RollNames, change: NameChange): RollNames {
  if ('dm' in change) return { ...names, dm: change.dm }
  const { [change.name]: _before, ...rest } = names.links
  return { ...names, links: change.owner ? { ...rest, [change.name]: change.owner } : rest }
}

/** Remember who is who in a campaign, and work out again every evening of it
 *  that was already read, so no saved total is left under an old name. Only
 *  the one name is changed, whatever another screen has set meanwhile. */
export const settleName = (campaign: CampaignRef, change: NameChange): Promise<void> =>
  inTurn(async () => {
    const names = withName(await getNames(campaign), change)
    await saveNames(campaign, names)
    for (const e of await listEvenings()) {
      if (sameCampaign(e, campaign)) await saveEvening(renamed(await getEvening(e.id), names))
    }
  })

/** Foundry's tag for the campaign of an evening, named or corrected after its
 *  dice were read. */
export async function retag(evening: SessionRollsSummary, foundryCampaign: string | undefined): Promise<void> {
  if (evening.foundryCampaign === foundryCampaign) return
  await inTurn(async () => saveEvening({ ...(await getEvening(evening.id)), foundryCampaign }))
}

/** Settle one turn, or with null open it again. */
export const settleTurn = (
  eveningId: string,
  turn: Pick<SettledTurn, 'id' | 'rolls' | 'answeredAs'>,
  answer: Omit<TurnDecision, 'of'> | null,
): Promise<SessionRollsRecord> =>
  inTurn(async () => {
    const record = await getEvening(eveningId)
    const { [turn.id]: _before, [turn.answeredAs ?? turn.id]: _moved, ...others } = record.decisions ?? {}
    const changed = { ...record, decisions: answer ? { ...others, [turn.id]: { ...answer, of: turn.rolls } } : others }
    await saveEvening(changed)
    return changed
  })
