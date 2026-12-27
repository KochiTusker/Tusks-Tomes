// Static guard that resume-from-checkpoint is wired up to actually
// continue execution. Before this guard, shared/engine/pipeline/resumeFlow.ts:planResumeAction
// existed and was fully unit-tested but was never imported in production
// code — the Chronicle tab's resumeFromCheckpoint hydrated state and then
// did nothing, so the user clicked Resume and saw the partial output
// loaded but no chunks fired. This caught us once; the static check
// here makes the regression cheap to detect.
//
// The check is intentionally cheap-and-coarse — grep for the import and
// the call. A future refactor that legitimately renames the helper or
// moves the dispatcher should update this test to match.

import { describe, expect, it } from 'vitest'
import { promises as fs } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const REPO_ROOT = path.resolve(__dirname, '..')

describe('audit: resume-from-checkpoint dispatcher is wired', () => {
  it('useChronicleRun.ts imports planResumeAction', async () => {
    const body = await fs.readFile(
      path.join(REPO_ROOT, 'src', 'features', 'pipeline', 'hooks', 'useChronicleRun.ts'),
      'utf8',
    )
    expect(body).toMatch(/import\s*\{[^}]*\bplanResumeAction\b[^}]*\}\s*from\s*['"]@shared\/engine\/pipeline\/resumeFlow['"]/)
  })

  it('useChronicleRun.ts calls planResumeAction inside resumeFromCheckpoint', async () => {
    const body = await fs.readFile(
      path.join(REPO_ROOT, 'src', 'features', 'pipeline', 'hooks', 'useChronicleRun.ts'),
      'utf8',
    )
    // Locate the resumeFromCheckpoint callback by its declaration, then
    // look forward for a planResumeAction( call before any other top-level
    // useCallback definition. This is loose but it asserts the planner is
    // actually invoked when Resume fires, not just imported.
    const startIdx = body.indexOf('const resumeFromCheckpoint = useCallback(')
    expect(startIdx).toBeGreaterThan(-1)
    const nextCallbackIdx = body.indexOf('const ', startIdx + 1)
    const region = body.slice(startIdx, nextCallbackIdx === -1 ? undefined : nextCallbackIdx + 5000)
    expect(region).toMatch(/\bplanResumeAction\s*\(/)
  })

  it('the planned action is dispatched, and the sequence picks up at its chunk', async () => {
    const hook = await fs.readFile(
      path.join(REPO_ROOT, 'src', 'features', 'pipeline', 'hooks', 'useChronicleRun.ts'),
      'utf8',
    )
    // Planned, then handed to the run sequence: otherwise the planner output
    // goes nowhere.
    expect(hook).toMatch(/\bdispatchResume\(checkpoint, action\)/)
    expect(hook).toMatch(/\bresumeRun\(host, checkpoint, action,/)
    const sequence = await fs.readFile(
      path.join(REPO_ROOT, 'shared', 'engine', 'pipeline', 'runSequence.ts'),
      'utf8',
    )
    const startIdx = sequence.indexOf('export async function resumeRun(')
    expect(startIdx).toBeGreaterThan(-1)
    const region = sequence.slice(startIdx)
    expect(region).toMatch(/\bground\s*\(/)
    expect(region).toMatch(/\bstartChunkIndex\s*:/)
    expect(region).toMatch(/\bpriorPartial\s*:/)
  })
})
