// The six-phase Chronicle pipeline. Each phase lives in ./phases/ and runs its
// chunks through chunkedGenerate (./chunkedGenerate.ts); phaseModel.ts picks
// the provider, model and chunk size, and pipelineEvents.ts defines what a run
// reports to the UI. This file is the stable entry point the rest of the app
// (and the tests that mock the pipeline) import.
export { buildKbConcat } from './buildKbConcat.js'
export { runPhase1 } from './phases/phase1Ground.js'
export { runPhase2 } from './phases/phase2Audit.js'
export { runPhase3 } from './phases/phase3Chronicle.js'
export { runPhase4 } from './phases/phase4Extras.js'
export { runPhase5Polish } from './phases/phase5Polish.js'
export { runPhase6, unknownNamesInRecap } from './phases/phase6Condense.js'
export type { PipelineCallbacks, PipelineEvent } from './pipelineEvents.js'
export { resolveThinkingBudget } from './thinkingBudget.js'
