// Chronicle pipeline: the feature's front door.
// Other features import from here, never from a file inside this folder
// (rule d in engineering/tests/boundaries.test.ts). It re-exports only what
// they use; an import that would loop back through here stays deep and is
// listed, with its reason, in engineering/tests/boundaries.allowlist.json.
export { ApiKeyMissingCard } from './components/ApiKeyMissingCard'
export { CondenseSlider } from './components/CondenseSlider'
export { DMQuestionFields } from './components/DMQuestionFields'
export { FunnyMomentsField } from './components/FunnyMomentsField'
export { HumourTasteCard, HumourTasteLine } from './components/HumourTaste'
export { OutputChoices } from './components/OutputChoices'
export { PhaseThinking } from './components/PhaseThinking'
export type { ServerSide } from './components/RefinementTool'
export { PipelineTuningCard } from './components/PipelineTuningCard'
export { RunInFull } from './components/RunInFull'
export { RunUsed } from './components/RunSpendCard'
export { SpendingCard } from './components/RunSpendLimit'
export { useNoCloudKeys } from './components/FirstRunPanel'
export { useCloudKeyStatus } from './hooks/useCloudKeyStatus'
export { useCurrentRun } from './hooks/useCurrentRun'
export type { CurrentRun } from './hooks/useCurrentRun'
export { usePausedRuns } from './hooks/usePausedRuns'
export { chronicleRunning, useReforgeLock } from './hooks/useRunLock'
export { chunkedGenerate } from '@shared/engine/pipeline/chunkedGenerate'
export type { ChunkedGenerateArgs } from '@shared/engine/pipeline/chunkedGenerate'
export { chunkSizeFor } from '@shared/engine/providers/chunking'
export { sleepWithCountdown } from '@shared/engine/pipeline/countdown'
export { tryParseJson } from '@shared/engine/pipeline/jsonExtract'
export { buildKbConcat, unknownNamesInRecap } from '@shared/engine/pipeline/pipeline'
export { warnAboutQuickRecap } from './lib/condenseWarnings'
export { pageHeld } from './lib/pageHold'
export { STEP_NAMES, stepsOf } from './lib/steps'
export { showCleanupToast, showPreGroundToast } from './lib/pipelineToasts'
export { repairChoices } from './lib/repair'
export type { RepairTarget } from './lib/repair'
export { sbvRepair, sbvRepairParts } from '@shared/engine/pipeline/prompts'
export { entryToPlainText, linesBehind } from '@shared/engine/pipeline/momentLines'
export { LEFT_OUT, quoteToPlainText, shownQuote, shownTurns, withGaps, type ShownLine } from '@shared/engine/pipeline/quotes'
export type { FallbackRecord, RefusalRecord } from '@shared/engine/pipeline/refusalDetection'
export { geminiAvailableForRestore, restoreBy, runChronicleRestore, runExtrasRestore } from './lib/restorePass'
export { fetchRunSettings } from '@shared/engine/pipeline/runSettings'
export { cleanupTranscript } from '@shared/engine/pipeline/transcriptCleanup'
export type { CleanupReport } from '@shared/engine/pipeline/transcriptCleanup'
export { EXTRAS_CATEGORIES, hasCondensedVersion, initialRefinementState, initialSbvRepairState } from '@shared/engine/pipeline/types'
export { keptAfterRestart } from './lib/keptAfterRestart'
export { takeTranscript, waitsBeside } from './lib/refinementRun'
export type {
  CondenseOutput,
  DMAnswers,
  DMQuestion,
  ExtrasCategory,
  ExtrasOutput,
  Quote,
  QuoteTurn,
  RefinementState,
  SbvCue,
  SbvRepairState,
} from '@shared/engine/pipeline/types'
export { openRoutingRow } from './components/PhaseRail'
