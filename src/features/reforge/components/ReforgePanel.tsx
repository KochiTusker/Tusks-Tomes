// Chronicle Reforge — re-run the downstream pipeline (optionally the chronicle,
// then extras + condense) on another AI for an existing/re-uploaded chronicle.
//
// Why it exists: Claude Code often writes a solid chronicle but refuses or
// underperforms on the later phases (extras: dark/explicit extraction; condense).
// Reforge lets you keep the good chronicle (or regenerate it to fix the
// player-action-vs-dialogue problem) and redo the downstream work on any
// connected AI, without re-running the whole pipeline.
//
// UX: a collapsible card in the Tome of Lore tab with a guided three-step flow
// (1 pick a chronicle · 2 choose what to produce · 3 review + run). Options that
// need inputs you don't have are disabled with a plain reason. The server does
// the work (../hooks/useReforgeJob.ts), so the page may be closed meanwhile, and
// saves the result as a NEW library entry — the original is never overwritten.
// Results render in the shared ChronicleView. Launchable per-row from Saved
// Chronicles.

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { toast } from 'sonner'
import { Wand2, Upload, X, ChevronDown, ChevronRight, Check, FileText, ListChecks, ScrollText, MessageSquareQuote, Loader2, AlertTriangle, RotateCcw } from 'lucide-react'
import { useHoldCampaign, useOpenCampaign } from '@/features/campaigns'
import { Button } from '@/platform/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/platform/ui/card'
import { Label } from '@/platform/ui/label'
import { Input } from '@/platform/ui/input'
import { Textarea } from '@/platform/ui/textarea'
import { Progress } from '@/platform/ui/progress'
import { useAskBeforeLeaving } from '@/platform/lib/leaveGuard'
import {
  ChronicleView,
  getChronicle,
  listChronicles,
  emitChronicleLibraryChanged,
  CHRONICLE_LIBRARY_EVENT,
  type ChronicleSummary,
  type SavedChronicle,
  sessionDay,
} from '@/features/library'
import { isSbv, sbvToText } from '@/features/caption-repair'
import { getPersonas } from '@/features/personas'
import { RedoDiceBox, useRedoDice, useSessionRollsOn } from '@/features/session-rolls'
import {
  reforgedCategories,
  reforgePhases,
  validateReforge,
  type ReforgeConfig,
  type ReforgeInput,
} from '@shared/engine/pipeline/reforge'
import type { JobDetail, ReforgeJob } from '@shared/contracts/jobs'
import { describeKeptWork } from '../lib/keptWork'
import { useReforgeJob } from '../hooks/useReforgeJob'
import { sayModelReplaced } from '@/platform/hooks/useModelReplacedToast'
import { chronicleRunning, CondenseSlider, EXTRAS_CATEGORIES, FunnyMomentsField, HumourTasteLine, useReforgeLock, warnAboutQuickRecap } from '@/features/pipeline'
import { ReforgeModelPicker, type ReforgeModelSelection } from './ReforgeModelPicker'
import { ReforgeComparison } from './ReforgeComparison'
import { countWords } from '@shared/engine/platform/wordCount'
import { emitReforgeComplete, emitReforgeRunning } from '@/platform/lib/appEvents'
import type { DMAnswers, DMQuestion, ExtrasCategory, RefinementState } from '@/features/pipeline'
import { DESK, placeName } from '@/platform/lib/look'
import type { Persona, PersonasDocument } from '@/features/personas'

/** Per-row launch from SavedChroniclesPanel: `detail = { id }`. */
export const REFORGE_EVENT = 'sbts:reforge-chronicle'

type SourceMode = 'library' | 'upload'

/** A Saved Chronicle as reforge input, to say here what can be done with it.
 *  The server reads its own copy when it starts. */
function inputFromRecord(record: SavedChronicle): ReforgeInput {
  return {
    chronicle: record.chronicle,
    groundedTranscript: record.groundedTranscript || undefined,
    dmQuestions: (record.dmQuestions ?? []) as DMQuestion[],
    dmAnswers: (record.dmAnswers ?? {}) as DMAnswers,
    kb: [],
    campaign: record.campaign,
    sessionNumber: record.sessionNumber,
  }
}

/** A finished Reforge: what it made, and what it was made from. */
type Result = { run: RefinementState; reforge: ReforgeJob }

/** What the server had to say while it wrote. */
function tell({ toTell }: JobDetail): void {
  for (const word of toTell ?? []) {
    if (!('notice' in word)) continue
    const { notice } = word
    if (notice.type === 'quick_recap') warnAboutQuickRecap(notice)
    if (notice.type === 'model_replaced') sayModelReplaced(notice)
    if (notice.type === 'dice_stayed') toast.warning(`The dice stayed with the original only: ${notice.why}`)
  }
}

/** Small segmented (pill) control for binary/short choices. */
function Segmented<T extends string>({
  value,
  onChange,
  options,
  disabled,
}: {
  value: T
  onChange: (v: T) => void
  options: { value: T; label: string; disabled?: boolean; title?: string }[]
  disabled?: boolean
}) {
  return (
    <div className="inline-flex rounded-md border border-border p-0.5">
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          disabled={disabled || o.disabled}
          title={o.title}
          onClick={() => onChange(o.value)}
          className={`rounded px-3 py-1 text-sm transition-colors disabled:cursor-not-allowed disabled:opacity-40 ${
            value === o.value ? 'bg-primary text-primary-foreground' : 'hover:bg-muted'
          }`}
        >
          {o.label}
        </button>
      ))}
    </div>
  )
}

/** A "what this source carries" availability chip. */
function AvailChip({ ok, label }: { ok: boolean; label: string }) {
  return (
    <span
      className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-xs ${
        ok
          ? 'border-emerald-500/40 text-emerald-700 dark:text-emerald-300'
          : 'border-border text-muted-foreground'
      }`}
    >
      {ok ? <Check className="h-3 w-3" /> : <X className="h-3 w-3" />}
      {label}
    </span>
  )
}

export function ReforgePanel() {
  const diceOn = useSessionRollsOn()

  // In Desk it has a page to itself.
  const [open, setOpen] = useState(DESK)

  // Source.
  const [mode, setMode] = useState<SourceMode>('library')
  const [items, setItems] = useState<ChronicleSummary[]>([])
  const [selectedId, setSelectedId] = useState('')
  const [record, setRecord] = useState<SavedChronicle | null>(null)
  const [loadingRecord, setLoadingRecord] = useState(false)
  const [pastedChronicle, setPastedChronicle] = useState('')
  const [pastedTranscript, setPastedTranscript] = useState('')
  const [campaign, setCampaign] = useState('')
  const openCampaign = useOpenCampaign()
  const pastedCampaign = campaign || openCampaign?.name || 'Reforged chronicle'
  const [sessionNumber, setSessionNumber] = useState(0)

  // Config.
  const [regenerateChronicle, setRegenerateChronicle] = useState(false)
  const [doExtras, setDoExtras] = useState(true)
  const [doCondense, setDoCondense] = useState(true)
  const [doQuickRecap, setDoQuickRecap] = useState(false)
  const [extrasSource, setExtrasSource] = useState<'transcript' | 'chronicle'>('transcript')
  // Which extras lists to redo. All three by default; untick some to keep
  // those from the source (e.g. redo the quotes, keep the jests and gore).
  const [extrasCategories, setExtrasCategories] = useState<ExtrasCategory[]>([...EXTRAS_CATEGORIES])
  const [funnyMoments, setFunnyMoments] = useState('')
  const [condensePercentage, setCondensePercentage] = useState(20)
  const [personas, setPersonas] = useState<PersonasDocument | null>(null)
  const [personaId, setPersonaId] = useState('')

  // Run state.
  const [pickerOpen, setPickerOpen] = useState(false)
  const [result, setResult] = useState<Result | null>(null)
  const show = (done: JobDetail, watched: boolean) => {
    const { run, reforge } = done
    if (!reforge) return
    setOpen(true)
    setResult({ run, reforge })
    emitChronicleLibraryChanged()
    tell(done)
    toast.success(`Reforged — saved as a new entry in ${placeName('saved')} (original kept).`)
    // One that finished with nobody there must not take the place of what the
    // Chronicle page holds now.
    if (!watched) return
    // Promote the result to the main Chronicle view. Without this the screen
    // keeps showing the superseded extras.
    emitReforgeComplete({
      campaign: run.campaign,
      sessionNumber: run.sessionNumber,
      chronicle: run.chronicle,
      extras: run.extras,
      condensed: run.condensed,
      groundedTranscript: run.groundedTranscript,
      dmQuestions: run.dmQuestions,
      dmAnswers: run.dmAnswers,
      refusals: run.refusals,
      fallbacks: run.fallbacks,
      savedChronicleId: run.savedChronicleId,
      savedFile: run.savedFile,
      savedFileMark: run.savedFileMark,
      savedFileVariant: run.savedFileVariant,
    })
  }
  const { going, progress, stopped, start, cancel, resume, discard } = useReforgeJob(show)
  /** Between a press and the server's answer. */
  const [asking, setAsking] = useState(false)
  /** Reading the dice again is this page's own work: how far it is. */
  const [reading, setReading] = useState<{ percent: number; label: string } | null>(null)
  const abortRef = useRef<AbortController | null>(null)
  useReforgeLock(reading !== null)
  useAskBeforeLeaving(reading !== null)
  useHoldCampaign(reading !== null, 'Reading the dice')
  const running = going || asking || reading !== null
  const { percent: progressPct, label: progressLabel } = reading ?? progress ?? { percent: 2, label: 'Starting…' }
  // Whatever the panel was left as, a run belongs on screen; and the
  // collapsibles above it need to know one is in flight so they can say so
  // rather than render their idle selves over it.
  useEffect(() => {
    if (running) {
      setOpen(true)
      setResult(null)
    }
    emitReforgeRunning(running)
  }, [running])

  const refreshList = useCallback(async () => {
    try {
      setItems(await listChronicles())
    } catch (err) {
      toast.error(`Couldn't load saved chronicles: ${(err as Error).message}`)
    }
  }, [])

  useEffect(() => {
    void refreshList()
    void getPersonas().then(setPersonas).catch(() => {})
    const handler = () => void refreshList()
    window.addEventListener(CHRONICLE_LIBRARY_EVENT, handler)
    return () => window.removeEventListener(CHRONICLE_LIBRARY_EVENT, handler)
  }, [refreshList])

  const loadRecord = useCallback(async (id: string) => {
    setSelectedId(id)
    setRecord(null)
    setResult(null)
    if (!id) return
    setLoadingRecord(true)
    try {
      const rec = await getChronicle(id)
      setRecord(rec)
      setCampaign(rec.campaign)
      setSessionNumber(rec.sessionNumber)
      const hasTx = !!rec.groundedTranscript?.trim()
      setExtrasSource(hasTx ? 'transcript' : 'chronicle')
      if (!hasTx) setRegenerateChronicle(false)
      // Seed the condense slider from the original's ratio so it defaults to
      // "what was chosen originally"; fall back to 20% when there's no prior
      // condensed narrative to measure.
      const origWords = countWords(rec.chronicle)
      const condWords = countWords(rec.condensed?.narrative ?? '')
      if (origWords > 0 && condWords > 0) {
        const pct = Math.round((condWords / origWords) * 100 / 5) * 5
        setCondensePercentage(Math.max(5, Math.min(100, pct)))
      } else {
        setCondensePercentage(20)
      }
    } catch (err) {
      toast.error(`Couldn't open chronicle: ${(err as Error).message}`)
    } finally {
      setLoadingRecord(false)
    }
  }, [])

  // Per-row launch from Saved Chronicles → expand, switch to library, load.
  useEffect(() => {
    const handler = (e: Event) => {
      const id = (e as CustomEvent<{ id?: string }>).detail?.id
      if (!id) return
      setOpen(true)
      // What is being written is filed under the session picked here.
      if (running) {
        toast.info('Another session is being written again. Wait for it or cancel it, then choose this one.')
        return
      }
      setMode('library')
      void loadRecord(id)
    }
    window.addEventListener(REFORGE_EVENT, handler)
    return () => window.removeEventListener(REFORGE_EVENT, handler)
  }, [loadRecord, running])

  // Assemble the reforge input from the active source.
  const input: ReforgeInput | null = useMemo(() => {
    if (mode === 'library') {
      if (!record) return null
      return inputFromRecord(record)
    }
    if (!pastedChronicle.trim()) return null
    return {
      chronicle: pastedChronicle,
      groundedTranscript: pastedTranscript.trim() || undefined,
      dmQuestions: [],
      dmAnswers: {},
      kb: [],
      campaign: pastedCampaign,
      sessionNumber,
    }
  }, [mode, record, pastedChronicle, pastedTranscript, pastedCampaign, sessionNumber])

  const hasTranscript = !!input?.groundedTranscript?.trim()
  const hasDmQa = !!(input && (input.dmQuestions.length || Object.keys(input.dmAnswers).length))

  // Keep config coherent with availability.
  useEffect(() => {
    if (!hasTranscript) {
      if (regenerateChronicle) setRegenerateChronicle(false)
      if (extrasSource === 'transcript') setExtrasSource('chronicle')
    }
  }, [hasTranscript, regenerateChronicle, extrasSource])

  const personaTemplates = useMemo(() => {
    if (!personaId || !personas) return undefined
    const p = personas.personas.find((x: Persona) => x.id === personaId)
    if (!p) return undefined
    return { phase3: { cloud: p.prompts.phase3Cloud }, phase6: { cloud: p.prompts.phase6Cloud } }
  }, [personaId, personas])

  // Base config minus the provider/model — those come from the picker at run
  // time. geminiTier is a placeholder here (overridden by the chosen option).
  const config: ReforgeConfig = {
    regenerateChronicle: regenerateChronicle && hasTranscript,
    doExtras,
    // The slider at 0% means no condensed version, as its note says.
    doCondense: doCondense && condensePercentage > 0,
    doQuickRecap,
    extrasSource: hasTranscript ? extrasSource : 'chronicle',
    // All three ticked is the historical config, so it carries no selector.
    extrasCategories: extrasCategories.length === EXTRAS_CATEGORIES.length ? undefined : extrasCategories,
    funnyMoments,
    geminiTier: 'auto',
    condensePercentage,
    personaTemplates,
  }

  // The saved entry the source came from, whose dice can be read again.
  const savedAs = mode === 'library' ? record?.id : undefined
  const dice = useRedoDice(diceOn, savedAs)
  const redoesText = config.regenerateChronicle || config.doExtras || config.doCondense || config.doQuickRecap
  const diceOnly = !!dice?.ticked && !redoesText

  const validationReason = !input ? 'Pick a chronicle to reforge first.' : diceOnly ? null : validateReforge(input, config)

  // Plain-English plan summary.
  const planSummary = useMemo(() => {
    if (!input) return ''
    if (diceOnly) return 'It will read again which rolls counted. The chronicle and everything with it stay as they are, and no new entry is made.'
    const personaName = personaId ? personas?.personas.find((p) => p.id === personaId)?.name : null
    const voice = personaName ? `voiced as ${personaName}` : 'in the default Bard voice'
    const steps: string[] = []
    if (config.regenerateChronicle) steps.push(`rewrite the chronicle ${voice}`)
    if (config.doExtras) {
      const redone = reforgedCategories(config)
      const kept = EXTRAS_CATEGORIES.filter((c) => !redone.includes(c))
      steps.push(
        `extract ${redone.join(' / ')} from the ${config.extrasSource === 'transcript' ? 'grounded transcript' : 'chronicle prose'}` +
          (kept.length ? ` (keeping the existing ${kept.join(' and ')})` : ''),
      )
    }
    if (config.doCondense) steps.push(`write a condensed version ${voice} (~${condensePercentage}% length)`)
    if (config.doQuickRecap) steps.push('write a quick recap')
    if (!steps.length) return ''
    const list = steps.length === 1 ? steps[0] : steps.slice(0, -1).join(', ') + ', and ' + steps[steps.length - 1]
    return `You'll pick the model next, then it will ${list}. Saved as a new entry — your original is kept.${dice?.ticked ? ' The dice are read again first, by the AI you chose for them.' : ''}`
  }, [input, config, personaId, personas, condensePercentage, dice?.ticked, diceOnly])

  const onFile = (setter: (s: string) => void, convertSbv = false) => async (file: File) => {
    try {
      const raw = await file.text()
      setter(convertSbv && isSbv(raw) ? sbvToText(raw) : raw)
      toast.success(`Loaded ${file.name} (${raw.length.toLocaleString()} chars)`)
    } catch (err) {
      toast.error(`Couldn't read file: ${(err as Error).message}`)
    }
  }

  const run = async (selection: ReforgeModelSelection) => {
    const choice = selection.primary
    if (!input || running) return
    if (validationReason) {
      toast.error(validationReason)
      return
    }
    const runConfig: ReforgeConfig = {
      ...config,
      provider: choice.provider,
      model: choice.model,
      geminiTier: choice.geminiTier,
      // Per-phase routing. The top-level fields above stay as the fallback for
      // any phase the dialog did not ask about.
      phaseModels: Object.fromEntries(
        Object.entries(selection.perPhase).map(([phase, c]) => [
          phase,
          { provider: c.provider, geminiTier: c.geminiTier, model: c.model },
        ]),
      ),
    }
    setAsking(true)
    try {
      if (dice?.ticked) {
        // They go first: they are quick, and nothing is lost if a later step
        // stops.
        if (await chronicleRunning()) toast.warning('A chronicle is being written, so the dice are left as they are. Redo them when it is finished.')
        else await readDiceAgain()
      }
      await start({
        kind: 'reforge',
        config: runConfig,
        modelLabel: choice.label,
        ...(savedAs
          ? { chronicleId: savedAs }
          : {
              pasted: {
                chronicle: input.chronicle,
                groundedTranscript: input.groundedTranscript,
                campaign: input.campaign,
                sessionNumber: input.sessionNumber,
              },
            }),
      })
    } catch (err) {
      if ((err as Error).name === 'AbortError') toast.info('Reforge cancelled.')
      else toast.error(`Reforge not started: ${(err as Error).message}`, { duration: Infinity })
    } finally {
      setAsking(false)
    }
  }

  const steer = (what: () => Promise<void>) => {
    setAsking(true)
    void what()
      .catch((err: Error) => toast.error(err.message))
      .finally(() => setAsking(false))
  }

  /** The dice of the evening, read again. A fault is said and the rest goes on;
   *  only Cancel stops everything. */
  const readDiceAgain = async (): Promise<boolean> => {
    const { signal } = (abortRef.current = new AbortController())
    setReading({ percent: 2, label: 'Starting…' })
    try {
      await dice?.run(signal, (label, share) => setReading({ percent: diceOnly ? Math.max(2, Math.round(share * 100)) : 2, label }))
      return true
    } catch (err) {
      if ((err as Error)?.name === 'AbortError' || signal.aborted) throw new DOMException('Cancelled', 'AbortError')
      toast.error(`The dice were not read again, and stay as they were: ${(err as Error).message}`, { duration: Infinity })
      return false
    } finally {
      setReading(null)
      abortRef.current = null
    }
  }

  /** Nothing but the dice: the evening is updated where it is. */
  const runDiceOnly = async () => {
    if (await chronicleRunning()) {
      toast.error('A chronicle is being written. Redo the dice when it is finished.')
      return
    }
    try {
      if (await readDiceAgain()) toast.success('The dice are read again. The chronicle was not changed.')
    } catch {
      toast.info('Cancelled. The dice stay as they were.')
    }
  }

  // Take the just-reforged entry as the source and reopen the model picker, so
  // the user can iterate ("if they don't like it, reforge again").
  const reforgeAgain = async () => {
    const id = result?.run.savedChronicleId
    if (!id) return
    try {
      setRecord(await getChronicle(id))
      setSelectedId(id)
      setMode('library')
      setResult(null)
      setPickerOpen(true)
    } catch (err) {
      toast.error(`Couldn't open chronicle: ${(err as Error).message}`)
    }
  }

  const reforgeAnother = () => setResult(null)

  // ── Results view ──────────────────────────────────────────────────────────
  if (result) {
    const { run, reforge } = result
    const { before, modelLabel, config: ran } = reforge
    const hasComparison = before.condensed != null || before.extras != null || before.chronicle !== run.chronicle
    return (
      <div className="space-y-3" data-reforge-panel>
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-emerald-500/40 bg-emerald-500/10 p-3">
          <p className="text-sm text-emerald-800 dark:text-emerald-200">
            <Check className="mr-1 inline h-4 w-4" />
            Reforged{modelLabel ? ` on ${modelLabel}` : ''}{' '}
            {ran.regenerateChronicle ? '(chronicle regenerated)' : '(chronicle kept)'} and saved as a new entry in{' '}
            {placeName('saved')}. Your original is untouched.
          </p>
          <div className="flex items-center gap-2">
            <Button variant="outline" size="sm" onClick={() => void reforgeAgain()} title="Reforge this result again on a model of your choice">
              <Wand2 className="mr-1 h-3.5 w-3.5" /> Reforge again
            </Button>
            <Button variant="outline" size="sm" onClick={reforgeAnother}>
              Reforge another
            </Button>
          </div>
        </div>
        {hasComparison && (
          <ReforgeComparison
            original={before}
            reforged={{ chronicle: run.chronicle, extras: run.extras, condensed: run.condensed }}
          />
        )}
        <ChronicleView
          campaign={run.campaign || 'Reforged'}
          sessionNumber={run.sessionNumber}
          chronicle={run.chronicle}
          extras={run.extras}
          condensed={run.condensed}
          onReset={reforgeAnother}
          savedFile={run.savedFile}
          savedFileMark={run.savedFileMark}
          autoSaveVariant={run.savedFileVariant}
        />
      </div>
    )
  }

  // ── Main (collapsible) ──────────────────────────────────────────────────────
  return (
    <Card data-reforge-panel>
      {/* The whole header toggles the body, which is a large and easily-hit
          target. A run lives for minutes inside that body, so collapsing must
          never be the same as losing it: while one is in flight the header
          carries the state, the step and the bar itself. */}
      <CardHeader hidden={DESK} className="cursor-pointer" onClick={() => setOpen((o) => !o)}>
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            {open ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}
            <div>
              <CardTitle className="flex items-center gap-2">
                <Wand2 className="h-4 w-4" />
                Reforge a Chronicle
                {running && (
                  <span className="inline-flex items-center gap-1 rounded bg-amber-500/15 px-1.5 py-0.5 text-xs font-normal text-amber-700 dark:text-amber-400">
                    <Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" />
                    Running
                  </span>
                )}
              </CardTitle>
              {!open && (
                <CardDescription>
                  {running
                    ? `${progressLabel || 'Working…'} · ${progressPct}% — open this panel to watch it or cancel.`
                    : 'Redo extras / condense — or rewrite the chronicle — on a model of your choice. Keeps your original.'}
                </CardDescription>
              )}
            </div>
          </div>
        </div>
      </CardHeader>

      {!open && running && (
        <div className="px-6 pb-4">
          <Progress value={progressPct} />
        </div>
      )}

      {/* A stopped run with finished work. Shown open or collapsed, and kept
          until resumed, discarded or superseded — never on a timer. */}
      {stopped && !running && (
        <div
          role="status"
          data-reforge-stopped
          className="mx-6 mb-4 space-y-2 rounded-md border border-amber-500/40 bg-amber-500/10 p-3 text-sm"
        >
          <p className="flex items-center gap-1.5 font-medium text-amber-800 dark:text-amber-200">
            <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden="true" />
            A Reforge of {stopped.campaign || 'Untitled'} — Session {stopped.sessionNumber}{' '}
            {stopped.written ? 'is finished, but not saved yet.' : 'stopped before it finished.'}
          </p>
          <p className="whitespace-pre-wrap break-words text-xs text-muted-foreground">{stopped.reason}</p>
          {stopped.written ? (
            <p>
              Tomes keeps it here, and this is the only copy. Save it once Tomes can write to your folder again.
              Nothing is written or paid for twice.
            </p>
          ) : (
            <>
              <p>
                {describeKeptWork(stopped.config, stopped.work)} It carries on with the same models
                {stopped.modelLabel ? ` (${stopped.modelLabel})` : ''} and is saved as a new entry, as usual.
              </p>
              <p className="text-xs text-muted-foreground">Starting a different Reforge discards this.</p>
            </>
          )}
          <div className="flex flex-wrap gap-2">
            <Button size="sm" onClick={() => steer(resume)}>
              <RotateCcw className="mr-1 h-3.5 w-3.5" /> {stopped.written ? 'Save it now' : 'Resume Reforge'}
            </Button>
            <Button size="sm" variant="outline" onClick={() => steer(discard)}>
              Discard
            </Button>
          </div>
        </div>
      )}

      {open && (
        <CardContent className="space-y-6 desk:pt-6">
          <CardDescription className="desk:hidden">
            Take a finished chronicle and redo the later phases on a model you pick — stronger quotes / jests / gore and a better condense, optionally rewriting the chronicle itself
            in a persona voice. The result is saved as a new library entry; your original is kept. Don't like it?
            Reforge it again.
          </CardDescription>

          {/* STEP 1 — source */}
          <section className="space-y-3">
            <h3 className="text-sm font-semibold">1 · Choose a chronicle</h3>
            <Segmented<SourceMode>
              value={mode}
              onChange={setMode}
              options={[
                { value: 'library', label: 'From library' },
                { value: 'upload', label: 'Paste / upload' },
              ]}
            />

            {mode === 'library' ? (
              <div className="space-y-2">
                <select
                  className="w-full rounded border border-border bg-background px-2 py-1.5 text-sm"
                  value={selectedId}
                  onChange={(e) => void loadRecord(e.target.value)}
                >
                  <option value="">— pick a saved chronicle —</option>
                  {items.map((it) => (
                    <option key={it.id} value={it.id}>
                      {(it.campaign || 'Untitled')} — Session {it.sessionNumber} ({sessionDay(it)}
                      {it.provider ? `, ${it.provider}` : ''})
                    </option>
                  ))}
                </select>
                {items.length === 0 && (
                  <p className="text-xs text-muted-foreground">
                    No saved chronicles yet — finish a run, or switch to “Paste / upload”.
                  </p>
                )}
                {loadingRecord && <p className="text-xs text-muted-foreground">Loading…</p>}
              </div>
            ) : (
              <div className="space-y-3">
                <div className="flex flex-wrap items-center gap-2">
                  <Input
                    className="w-48"
                    placeholder={openCampaign?.name ?? 'Campaign name'}
                    aria-label="Campaign name"
                    value={campaign}
                    onChange={(e) => setCampaign(e.target.value)}
                  />
                  <Input
                    type="number"
                    className="w-28"
                    placeholder="Session #"
                    value={sessionNumber || ''}
                    onChange={(e) => setSessionNumber(Number(e.target.value) || 0)}
                  />
                </div>
                <div>
                  <div className="mb-1 flex items-center justify-between">
                    <Label>Chronicle</Label>
                    <FileButton accept=".md,.txt" label="Load .md / .txt" onFile={onFile(setPastedChronicle)} />
                  </div>
                  <Textarea
                    className="min-h-28"
                    placeholder="Paste the chronicle prose here, or load a file…"
                    value={pastedChronicle}
                    onChange={(e) => setPastedChronicle(e.target.value)}
                  />
                </div>
                <div>
                  <div className="mb-1 flex items-center justify-between">
                    <Label className="text-muted-foreground">
                      Grounded transcript (optional — unlocks transcript-source extras + chronicle rewrite)
                    </Label>
                    <FileButton accept=".txt,.sbv,.md" label="Load .txt / .sbv" onFile={onFile(setPastedTranscript, true)} />
                  </div>
                  <Textarea
                    className="min-h-20"
                    placeholder="Optional — paste the grounded transcript for richer extras…"
                    value={pastedTranscript}
                    onChange={(e) => setPastedTranscript(e.target.value)}
                  />
                </div>
              </div>
            )}

            {input && (
              <div className="flex flex-wrap items-center gap-2 pt-1">
                <span className="text-xs text-muted-foreground">This source has:</span>
                <AvailChip ok label={`Chronicle (${input.chronicle.length.toLocaleString()} chars)`} />
                <AvailChip ok={hasTranscript} label="Grounded transcript" />
                <AvailChip ok={hasDmQa} label="DM Q&A" />
              </div>
            )}
          </section>

          {/* STEP 2 — outputs (only once a source is ready) */}
          {input && (
            <section className="space-y-4 border-t border-border pt-4">
              <h3 className="text-sm font-semibold">2 · What to produce</h3>

              {/* Chronicle decision */}
              <div className="space-y-1.5">
                <Label className="flex items-center gap-1.5">
                  <ScrollText className="h-3.5 w-3.5" /> Chronicle
                </Label>
                <Segmented
                  value={config.regenerateChronicle ? 'regen' : 'keep'}
                  onChange={(v) => setRegenerateChronicle(v === 'regen')}
                  options={[
                    { value: 'keep', label: 'Keep existing' },
                    {
                      value: 'regen',
                      label: 'Rewrite it',
                      disabled: !hasTranscript,
                      title: hasTranscript ? '' : 'Needs a grounded transcript',
                    },
                  ]}
                />
                <p className="text-xs text-muted-foreground">
                  {config.regenerateChronicle
                    ? 'Rewrites the chronicle from the grounded transcript — fixes player action-vs-dialogue and applies the persona voice.'
                    : hasTranscript
                      ? 'Uses your existing chronicle unchanged. Only the outputs below are regenerated.'
                      : 'Rewrite needs a grounded transcript — this source doesn’t have one, so the existing chronicle is kept.'}
                </p>
              </div>

              {/* Outputs */}
              <div className="grid gap-3 sm:grid-cols-2">
                <div className="rounded-md border border-border p-3">
                  <label className="flex items-center gap-2 text-sm font-medium">
                    <input type="checkbox" checked={doExtras} onChange={(e) => setDoExtras(e.target.checked)} />
                    <MessageSquareQuote className="h-3.5 w-3.5" /> Extras (quotes / jests / gore)
                  </label>
                  {doExtras && (
                    <div className="mt-2 space-y-1.5 pl-6">
                      <div className="flex flex-wrap gap-3" role="group" aria-label="Extras to redo">
                        {EXTRAS_CATEGORIES.map((c) => (
                          <label key={c} className="flex items-center gap-1.5 text-xs capitalize">
                            <input
                              type="checkbox"
                              checked={extrasCategories.includes(c)}
                              onChange={(e) =>
                                setExtrasCategories((cur) =>
                                  e.target.checked
                                    ? EXTRAS_CATEGORIES.filter((x) => x === c || cur.includes(x))
                                    : cur.filter((x) => x !== c),
                                )
                              }
                            />
                            {c}
                          </label>
                        ))}
                      </div>
                      {extrasCategories.length > 0 && extrasCategories.length < EXTRAS_CATEGORIES.length && (
                        <p className="text-xs text-muted-foreground">
                          Unticked lists are kept from the source as they are.
                        </p>
                      )}
                      <Segmented
                        value={config.extrasSource}
                        onChange={(v) => setExtrasSource(v)}
                        disabled={!hasTranscript}
                        options={[
                          { value: 'transcript', label: 'From transcript', disabled: !hasTranscript, title: hasTranscript ? '' : 'Needs a grounded transcript' },
                          { value: 'chronicle', label: 'From chronicle' },
                        ]}
                      />
                      <p className="text-xs text-muted-foreground">
                        {config.extrasSource === 'transcript'
                          ? 'Most thorough — reads the full grounded transcript (verbatim dialogue). Higher token cost.'
                          : 'Cheaper — reads only the chronicle prose. May miss verbatim lines the narrative paraphrased.'}
                      </p>
                      <HumourTasteLine />
                      <FunnyMomentsField value={funnyMoments} onChange={setFunnyMoments} />
                    </div>
                  )}
                </div>

                <div className="rounded-md border border-border p-3">
                  <label className="flex items-center gap-2 text-sm font-medium">
                    <input type="checkbox" checked={doCondense} onChange={(e) => setDoCondense(e.target.checked)} />
                    <FileText className="h-3.5 w-3.5" /> Condensed chronicle
                  </label>
                  <p className="mt-2 pl-6 text-xs text-muted-foreground">
                    The key parts of the story, retold to the length you pick, from the {config.regenerateChronicle ? 'rewritten' : 'existing'} chronicle.
                  </p>
                  {doCondense && (
                    <div className="mt-1 pl-6">
                      <CondenseSlider
                        value={condensePercentage}
                        onChange={setCondensePercentage}
                        estimatedChronicleWords={countWords(input.chronicle)}
                        // Exact unless Phase 3 is about to rewrite the
                        // chronicle first, in which case the count on hand
                        // is the old one's — same ballpark, not a promise.
                        basis={config.regenerateChronicle ? 'estimate' : 'actual'}
                      />
                    </div>
                  )}
                </div>

                <div className="rounded-md border border-border p-3">
                  <label className="flex items-center gap-2 text-sm font-medium">
                    <input type="checkbox" checked={doQuickRecap} onChange={(e) => setDoQuickRecap(e.target.checked)} />
                    <ListChecks className="h-3.5 w-3.5" /> Quick recap
                  </label>
                  <p className="mt-2 pl-6 text-xs text-muted-foreground">
                    One short paragraph and about five bullets, from the{' '}
                    {config.regenerateChronicle ? 'rewritten' : 'existing'} chronicle. Always plain, whatever the voice.
                  </p>
                </div>
                {dice && <RedoDiceBox dice={dice} disabled={running} />}
              </div>

              {/* Voice */}
              <div className="flex flex-wrap items-center gap-4">
                <div className="flex items-center gap-2">
                  <Label htmlFor="reforge-persona">Voice</Label>
                  <select
                    id="reforge-persona"
                    className="rounded border border-border bg-background px-2 py-1 text-sm"
                    value={personaId}
                    onChange={(e) => setPersonaId(e.target.value)}
                  >
                    <option value="">Bard (default)</option>
                    {personas?.personas.map((p: Persona) => (
                      <option key={p.id} value={p.id}>{p.name}</option>
                    ))}
                  </select>
                </div>
                <p className="text-xs text-muted-foreground">
                  You'll choose the provider &amp; model in the next step.
                </p>
              </div>

              {config.regenerateChronicle && (
                <p className="rounded-md border border-amber-500/30 bg-amber-50/60 p-2 text-xs text-amber-900 dark:bg-amber-950/20 dark:text-amber-100">
                  Rewriting the chronicle reads your Tome of Lore for context (canonical names, lore), so it costs more
                  tokens than redoing extras / condense alone. A bare grounded transcript carries less story context than
                  an existing chronicle — if your chronicle is already solid, “Keep existing” usually gives better results.
                </p>
              )}
            </section>
          )}

          {/* STEP 3 — review + run.
              `input` is derived from the chosen record, and choosing a
              different one clears it for as long as the fetch takes. That must
              not take a running reforge off the screen with it, so the section
              stands while a run is in flight whatever the source says. */}
          {(input || running) && (
            <section className="space-y-3 border-t border-border pt-4">
              <h3 className="text-sm font-semibold">3 · Review &amp; run</h3>
              {input && planSummary && !validationReason && (
                <p className="rounded-md bg-muted/50 p-3 text-sm">{planSummary}</p>
              )}
              {input && validationReason && (
                <p className="text-sm text-amber-700 dark:text-amber-300">{validationReason}</p>
              )}

              {running ? (
                <div className="space-y-2">
                  <Progress value={progressPct} />
                  <div className="flex items-center justify-between">
                    <span className="text-xs text-muted-foreground">{progressLabel}</span>
                    <Button variant="outline" size="sm" onClick={() => (reading ? abortRef.current?.abort() : steer(cancel))} disabled={asking && !reading}>
                      <X className="mr-1 h-4 w-4" /> Cancel
                    </Button>
                  </div>
                  {going && (
                    <p className="text-xs text-muted-foreground">
                      You can close this page. It carries on for as long as Tusk's Tomes is open.
                    </p>
                  )}
                </div>
              ) : (
                <Button onClick={() => (diceOnly ? void runDiceOnly() : setPickerOpen(true))} disabled={!!validationReason}>
                  <Wand2 className="mr-1 h-4 w-4" /> {diceOnly ? 'Read the dice again' : 'Choose model & reforge'}
                </Button>
              )}
            </section>
          )}
        </CardContent>
      )}

      <ReforgeModelPicker
        open={pickerOpen}
        // Grade the candidates against the work actually selected. A model that
        // wins Chronicle is not the one that wins Extras, so grading against
        // anything other than the chosen phases recommends the wrong model.
        phases={[
          ...(config.regenerateChronicle ? (['phase3'] as const) : []),
          ...(config.doExtras ? (['phase4'] as const) : []),
          ...(config.doCondense || config.doQuickRecap ? (['phase6'] as const) : []),
        ]}
        onCancel={() => setPickerOpen(false)}
        onConfirm={(selection) => {
          setPickerOpen(false)
          void run(selection)
        }}
      />
    </Card>
  )
}

function FileButton({ accept, label, onFile }: { accept: string; label: string; onFile: (f: File) => void }) {
  const ref = useRef<HTMLInputElement>(null)
  return (
    <>
      <Button variant="outline" size="sm" onClick={() => ref.current?.click()}>
        <Upload className="mr-1 h-3.5 w-3.5" /> {label}
      </Button>
      <input
        ref={ref}
        type="file"
        accept={accept}
        className="hidden"
        onChange={(e) => {
          const f = e.target.files?.[0]
          if (f) onFile(f)
          e.target.value = ''
        }}
      />
    </>
  )
}
