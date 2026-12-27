// Runs on the server: the feature's front door.
// Other features import from here, never from a file inside this folder
// (rule d in engineering/tests/boundaries.test.ts).
import type { RequestListener } from 'node:http'
import { runJobsDir } from '../../platform/appData.js'
import { generateWithClaudeCode, generateWithCodex } from '../providers/index.js'
import { inProcessFetch } from './services/inProcessFetch.js'
import { haltFor, RunRefused, ServerRuns } from './services/serverRuns.js'

export { jobsRouter } from './routes/jobs.js'
export { haltFor, RunRefused }
export type { FinishedChronicle } from './services/serverRuns.js'
export type { ServerRuns }
export type { Aside } from './services/engineHost.js'

/** The runs of one app, which they reach through its own routes. */
export function createServerRuns(app: RequestListener, port: number): ServerRuns {
  return new ServerRuns(runJobsDir(), {
    api: inProcessFetch(app, port),
    claudeCode: generateWithClaudeCode,
    codex: generateWithCodex,
  })
}
