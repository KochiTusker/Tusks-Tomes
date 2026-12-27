// The one step of this feature that asks an AI: the parts of the transcript
// where dice were rolled, each a small question with one strict answer
// (shared/rolls/askTable.ts). It goes through the pipeline's own request path,
// so connections, pacing, retries and saved answers work as they do there.

import { apiJson } from '@shared/engine/platform/apiClient'
import { chunkedGenerate, fetchRunSettings, tryParseJson, type ChunkedGenerateArgs } from '@/features/pipeline'
import { clearRunSpendCap, getRunSpend, meteredDollars } from '@/features/providers'
import { autoResolveSession, type ResolvedPhaseConfig } from '@/features/routing'
import { meetSpeakers } from '@shared/engine/providers/speakerNames'
import { DM_OWNER, type TableReading } from '@shared/contracts/sessionRolls'
import { ASK_AGAIN, askAboutPart, readAnswer, TABLE_READER_INSTRUCTIONS } from '@shared/rolls/askTable'
import type { TablePart } from '@shared/rolls/tableParts'

export type TableReader = { key: string; label: string; route: Pick<ChunkedGenerateArgs, 'modelOverride' | 'cloudProvider' | 'geminiTier' | 'geminiPaidOnlyModels' | 'phaseTarget'> }

const STEPS = [
  ['phase2', 'Audit'],
  ['phase1', 'Grounding'],
  ['phase3', 'Chronicle'],
  ['phase4', 'Extras'],
  ['phase6', 'Condense'],
] as const

const modelOf = (p: ResolvedPhaseConfig) => (p.phaseTarget.target === 'local' ? p.phaseTarget.modelId : p.model)

/** The models already chosen for a chronicle's steps, the audit's first: it
 *  also reads closely and answers in a form. */
export async function tableReaders(): Promise<TableReader[]> {
  const session = await autoResolveSession({ dryRun: true })
  if (!session) return []
  const readers = new Map<string, TableReader>()
  for (const [phase, step] of STEPS) {
    const p = session.phases[phase]
    const key = [p.phaseTarget.target, p.cloudProvider, p.geminiTier, modelOf(p)].join('|')
    if (readers.has(key)) continue
    readers.set(key, {
      key,
      label: `${modelOf(p)} (same as ${step})`,
      route: {
        modelOverride: p.model,
        cloudProvider: p.cloudProvider,
        geminiTier: p.geminiTier,
        geminiPaidOnlyModels: session.geminiPaidOnlyModels,
        phaseTarget: p.phaseTarget,
      },
    })
  }
  return [...readers.values()]
}

/** Room for about forty statements, far more than one part holds. */
const MAX_ANSWER_TOKENS = 4_096

/** One limit for everything read at one press of the button, however many
 *  evenings. The user's per-run limit; a chronicle's own spending is not
 *  counted against it. */
export type Allowance = { check: () => void }

/** `again`: a second reading is meant to be a new one, so replies kept from
 *  the first are not used. */
export async function startReading({ again = false } = {}): Promise<Allowance> {
  // Not reading a limit is not the same as having none.
  const settings = await apiJson<{ runSpendCapUsd?: number; settingsProblem?: unknown }>('/api/settings', { errorMode: 'status' }).catch(() => null)
  if (!settings || settings.settingsProblem) throw new Error("Your settings can't be read right now, so your spending limit isn't known. Nothing was sent.")
  const limit = settings.runSpendCapUsd ?? 0
  await fetchRunSettings({ enforceRunCap: !again })
  // That also puts the limit in force for a chronicle run, counted from that
  // run's start. This is not one, so it keeps its own count.
  clearRunSpendCap()
  let last = meteredDollars(getRunSpend())
  let spent = 0
  return {
    check: () => {
      // The meter starts again at zero when a chronicle run starts.
      const now = meteredDollars(getRunSpend())
      spent += now >= last ? now - last : now
      last = now
      if (limit > 0 && spent >= limit) {
        throw new Error(`Spending limit reached: this has cost $${spent.toFixed(2)} of your $${limit.toFixed(2)} limit.`)
      }
    },
  }
}

export async function readTable(args: {
  parts: readonly TablePart[]
  owners: ReadonlyMap<string, string>
  dm: string | null
  reader: TableReader
  allowance: Allowance
  signal: AbortSignal
  onPart: (done: number) => void
}): Promise<TableReading> {
  const { parts, owners, dm, reader } = args
  const answers: (ReturnType<typeof readAnswer>)[] = parts.map(() => null)
  // These requests name who speaks without a transcript's brackets.
  const heard = parts.flatMap((p) => [...p.before, ...p.lines]).map((l) => l.speaker)
  await meetSpeakers([...new Set([...heard, ...owners.values()])].flatMap((who) => (who && who !== DM_OWNER ? [`[${who}] ...`] : [])).join('\n'))
  const ask = async (which: readonly number[], suffix: string) => {
    if (!which.length) return
    args.allowance.check()
    await chunkedGenerate({
      ...reader.route,
      tier: 'flash',
      chunks: which.map((i) => `${TABLE_READER_INSTRUCTIONS}\n\n${askAboutPart(parts[i], owners, dm)}${suffix}`),
      buildRequest: (prompt) => ({ systemPrompt: '', userPrompt: prompt, maxOutputTokens: MAX_ANSWER_TOKENS, temperature: 0 }),
      expectJson: '[',
      // A refusal leaves nothing to parse, so the part is asked again, then
      // left for review.
      refusalMarker: () => '',
      parallelPrep: true,
      signal: args.signal,
      contextLabel: (i, total) => `Dice from Foundry, part ${i + 1} of ${total}`,
      onChunkDone: (n, text) => {
        answers[which[n]] = readAnswer(tryParseJson(text, '['), parts[which[n]])
        args.onPart(answers.filter(Boolean).length)
        args.allowance.check()
      },
    })
  }
  await ask(parts.map((_, i) => i), '')
  await ask(parts.flatMap((_, i) => (answers[i] ? [] : [i])), ASK_AGAIN)
  if (parts.length && !answers.some(Boolean)) throw new Error('The AI gave no answer Tomes could use. Try another one.')
  return {
    turns: answers.flatMap((a) => a?.turns ?? []),
    parts: parts.length,
    unread: answers.filter((a) => !a).length,
    rejected: answers.reduce((n, a) => n + (a?.rejected ?? 0), 0),
    model: reader.label,
  }
}
