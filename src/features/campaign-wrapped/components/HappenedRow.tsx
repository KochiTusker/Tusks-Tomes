// Something an AI looked for in the sessions it read.

import type { CampaignTally, Moment } from '@shared/contracts/campaignTally'
import type { HappenedRow as Kind } from '@shared/contracts/foundMoments'
import { GRADE_NAMES, isGrade, KIND_NAMES } from '@shared/wrapped/kinds'
import type { TallyActions } from '../hooks/useCampaignTally'
import { inWords, plural, sessionName, voiceName } from '../lib/words'
import { MomentList } from './MomentList'
import { TallyRow } from './TallyRow'

const RESULTS: Record<string, string> = { worked: 'worked', failed: "didn't work", draw: 'a draw' }
/** A hero's name is what won a contest. */
const resultInWords = (result: string) => (isGrade(result) ? GRADE_NAMES[result] : RESULTS[result] ?? `${result} won`)
/** "2 petty and 3 war crimes". */
const counted = ({ result, count }: { result: string; count: number }) => (result === 'hanging' || result === 'war' ? plural(count, GRADE_NAMES[result]) : `${count} ${resultInWords(result)}`)

export function happenedInShort(id: string, { happened, sessions }: CampaignTally): { total: string; detail: string } {
  const found = happened.find((h) => h.id === id)
  if (!found?.known) return { total: '–', detail: 'No session has been read for this yet' }
  const where = found.known < sessions.length ? `in the ${plural(found.known, 'session')} read for it` : 'in these sessions'
  if (!found.total) return { total: '0 times', detail: `None found ${where}` }
  const latest = sessionName(sessions.find((s) => s.id === found.moments[0].session)).toLowerCase()
  const top = found.byVoice[0]
  return { total: plural(found.total, 'time'), detail: [top && `Mostly ${voiceName(top.voice)}`, `Latest: ${latest}`, found.known < sessions.length && `Found ${where}`].filter(Boolean).join('. ') }
}

const aboutMoment = ({ who, result }: Moment) => {
  const said = [who?.length ? inWords(who) : '', result ? resultInWords(result) : ''].filter(Boolean).join(': ')
  return said && <strong>{said}</strong>
}

/** What stands behind the number, whoever thought of the row. */
export function Happened({ id, tally, actions }: { id: string; tally: CampaignTally; actions: TallyActions }) {
  const found = tally.happened.find((h) => h.id === id)
  if (!found) return null
  return (
    <>
      {found.byVoice.length > 0 && <p className="text-sm">{inWords(found.byVoice.map((b) => `${voiceName(b.voice)} ${b.count}`))}</p>}
      {found.results.length > 0 && <p className="text-sm">{inWords(found.results.map(counted))}</p>}
      <MomentList found={found} sessions={tally.sessions} actions={actions} about={aboutMoment} />
    </>
  )
}

export function KindRow({ kind, tally, actions }: { kind: Kind; tally: CampaignTally; actions: TallyActions }) {
  return (
    <TallyRow id={kind} title={KIND_NAMES[kind]} {...happenedInShort(kind, tally)} on={!tally.list.off.includes(kind)} onSwitch={(on) => void actions.changeList({ kind: 'track', id: kind, on })}>
      <Happened id={kind} tally={tally} actions={actions} />
    </TallyRow>
  )
}
