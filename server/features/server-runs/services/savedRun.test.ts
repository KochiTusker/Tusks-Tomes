import { promises as fs, mkdtempSync, rmSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { RunWriter, SAVED_RUN_VERSION, readSavedRuns, type SavedRun } from './savedRun.js'

let dir: string
beforeEach(() => (dir = mkdtempSync(path.join(os.tmpdir(), 'tomes-saved-run-'))))
afterEach(() => rmSync(dir, { recursive: true, force: true }))

const aRun = (partialOutput = '') =>
  ({
    version: SAVED_RUN_VERSION,
    id: 'job-1',
    state: 'running',
    limitUsd: 1,
    progress: { partialOutput },
    run: {},
    settings: {},
    store: {},
  }) as unknown as SavedRun
const onDisk = async () => (await readSavedRuns(dir))[0]?.progress.partialOutput

describe('RunWriter', () => {
  it('has everything on disk once it says so, however many changes came at once', async () => {
    const run = aRun()
    const writer = new RunWriter(dir, run)
    for (let i = 1; i <= 50; i++) {
      run.progress.partialOutput = `part ${i}`
      writer.changed()
    }
    await writer.onDisk()
    expect(await onDisk()).toBe('part 50')

    // One that comes while a write is under way is waited for too.
    writer.changed()
    await Promise.resolve()
    run.progress.partialOutput = 'part 51'
    writer.changed()
    await writer.onDisk()
    expect(await onDisk()).toBe('part 51')
  })

  it('fails until the write goes through, then has it all', async () => {
    const run = aRun('kept')
    await fs.writeFile(path.join(dir, 'job-1'), 'in the way of the folder')
    const writer = new RunWriter(dir, run)
    writer.changed()
    await expect(writer.onDisk()).rejects.toThrow()
    await expect(writer.onDisk()).rejects.toThrow()
    await fs.rm(path.join(dir, 'job-1'))
    await writer.onDisk()
    expect(await onDisk()).toBe('kept')
  })
})

describe('readSavedRuns', () => {
  it('is empty before the first run, and passes over files that are not runs', async () => {
    expect(await readSavedRuns(path.join(dir, 'none'))).toEqual([])
    await fs.mkdir(path.join(dir, 'job-empty'))
    await fs.writeFile(path.join(dir, 'notes.txt'), 'x')
    expect(await readSavedRuns(dir)).toEqual([])
  })
})
