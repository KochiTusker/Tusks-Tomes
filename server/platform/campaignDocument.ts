// A small document a feature keeps for each campaign, in a file named after the
// campaign's id. One saved before the campaign had an id is under its name.
//
// A campaign begun on this computer and then brought back from a backup of
// another goes on under one id, and the other one's document is still under the
// other id (`earlierIds`). It is read along until the next save writes both as
// one, which `joined` notes: what the user removes after that stays removed.

import type { Campaign } from '../../shared/contracts/campaigns.js'
import type { SavedFile } from './savedFile.js'

export type JoinedFrom = {
  /** Earlier ids of the campaign whose document is in this one. */
  joined?: string[]
}

export async function readCampaignDocument<T extends JoinedFrom>(
  { campaign, byId, byName, read, join }: {
    /** Null for a campaign that is not in the list. */
    campaign: Pick<Campaign, 'id' | 'earlierIds'> | null
    byId: (id: string) => string
    byName: string
    read: (file: string) => Promise<SavedFile<T>>
    /** `ours` stays where both say something. */
    join: (ours: T, earlier: T) => T
  },
): Promise<{
  /** The file `saved` was read from, and the one the next save goes in. */
  from: string
  file: string
  saved: SavedFile<T>
}> {
  const file = campaign ? byId(campaign.id) : byName
  const earlier = campaign?.earlierIds ?? []
  let from = file
  let saved: SavedFile<T> = await read(file)
  for (const older of [byName, ...earlier.map(byId)]) {
    if (saved.state !== 'missing') break
    from = older
    saved = await read(older)
  }
  // One that can't be read is not passed over.
  if (saved.state === 'missing') return { from: file, file, saved }
  if (saved.state !== 'ok') return { from, file, saved }
  const others: Array<{ id: string; value: T | null }> = []
  for (const id of earlier) {
    const other: SavedFile<T> = byId(id) === from ? { state: 'missing' } : await read(byId(id))
    if (other.state === 'ok' || other.state === 'missing') others.push({ id, value: other.state === 'ok' ? other.value : null })
  }
  let value = saved.value
  // Also what another computer had joined into its own: what was removed there
  // since is not in it. So the ones no other has joined come first.
  const isIn = (id: string) => others.some((o) => o.id !== id && o.value?.joined?.includes(id))
  const joined = new Set(value.joined)
  for (const other of [...others.filter((o) => !isIn(o.id)), ...others.filter((o) => isIn(o.id))]) {
    if (other.value && !joined.has(other.id)) {
      value = join(value, other.value)
      for (const id of other.value.joined ?? []) joined.add(id)
    }
    joined.add(other.id)
  }
  if (joined.size) value = { ...value, joined: [...joined] }
  return { from, file, saved: { state: 'ok', value } }
}
