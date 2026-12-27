import { EventEmitter } from 'node:events'
import type { Response } from 'express'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { announceReady, duration, jobForResponse, startJob } from './statusLines.js'

let lines: string[]

beforeEach(() => {
  vi.useFakeTimers()
  lines = []
  vi.spyOn(console, 'log').mockImplementation((line: string) => void lines.push(line))
})
afterEach(() => {
  vi.runOnlyPendingTimers()
  vi.useRealTimers()
  vi.restoreAllMocks()
  vi.unstubAllEnvs()
})

describe('status lines', () => {
  it('says what is running, how far along it is, and when it is over', () => {
    const job = startJob('Transcribing session audio', { unit: 'clips' })
    for (let done = 1; done <= 40; done++) job.progress(done, 40)
    vi.advanceTimersByTime(3_000)
    job.finish()
    expect(lines[0]).toBe("[status] Transcribing session audio: started. Keep Tusk's Tomes running.")
    expect(lines[1]).toBe("[status] Transcribing session audio: 4 of 40 clips (10%), 0 s so far. Keep Tusk's Tomes running.")
    expect(lines).toHaveLength(11) // start, nine tenths, finish
    expect(lines.at(-1)).toBe('[status] Transcribing session audio: finished after 3 s.')
  })

  it('repeats itself during a long silent step', () => {
    const job = startJob('AI request')
    vi.advanceTimersByTime(125_000)
    expect(lines.filter((l) => l.includes('still working'))).toHaveLength(2)
    job.fail()
    expect(lines.at(-1)).toContain('did not finish (2 min)')
  })

  it('says nothing is running only once all work is over, and never that a chronicle is not', () => {
    vi.stubEnv('TUSKS_STOP_HINT', 'Press Stop.')
    const first = startJob('One')
    const second = startJob('Two')
    first.finish()
    vi.advanceTimersByTime(60_000 - 1)
    expect(lines.join('\n')).not.toContain('Nothing is running')
    second.finish()
    second.finish()
    vi.advanceTimersByTime(10_000)
    expect(lines.filter((l) => l.includes('Nothing is running on the server'))).toHaveLength(1)
    expect(lines.at(-1)).toMatch(/look at the page before you stop.*Press Stop\.$/)
    expect(lines.join('\n')).not.toMatch(/safe to/i)
  })

  it('stays silent about quick work when asked to', () => {
    startJob('Indexing the lore folder', { quietUnderMs: 2_000 }).finish()
    vi.advanceTimersByTime(60_000)
    expect(lines).toEqual([])
  })

  it('still says it is idle when quick silent work follows or overlaps a job', () => {
    startJob('One').finish()
    startJob('Indexing the lore folder', { quietUnderMs: 2_000 }).finish()
    vi.advanceTimersByTime(10_000)
    expect(lines.at(-1)).toContain('Nothing is running')
  })

  it('does not start a job for a caller who has already gone', () => {
    jobForResponse(Object.assign(new EventEmitter(), { destroyed: true }) as unknown as Response, 'AI request')
    expect(lines).toEqual([])
  })

  it('announces that start-up is over', () => {
    announceReady()
    expect(lines[0]).toMatch(/^\[status\] Ready\. Nothing is running on the server\./)
  })

  it.each([
    [200, true, 'finished'],
    [502, true, 'did not finish'],
    [200, false, 'did not finish'],
  ])('ends with the request (status %i, sent %s)', (statusCode, writableFinished, outcome) => {
    const res = Object.assign(new EventEmitter(), { statusCode, writableFinished }) as unknown as Response
    jobForResponse(res, 'AI request')
    res.emit('close')
    expect(lines.at(-1)).toContain(outcome)
  })

  it('writes durations a person can read', () => {
    expect([duration(900), duration(90_000), duration(3_900_000)]).toEqual(['1 s', '2 min', '1 h 5 min'])
  })
})
