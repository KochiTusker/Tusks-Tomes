import { afterEach, describe, expect, it, vi } from 'vitest'
import { stopOnSignal } from './shutdown.js'

const SIGNALS = ['SIGINT', 'SIGTERM'] as const
const before = new Map(SIGNALS.map((s) => [s, process.listeners(s)]))

/** Calls the handlers under test, not the test runner's own. */
function send(signal: (typeof SIGNALS)[number]) {
  for (const listener of process.listeners(signal)) {
    if (!before.get(signal)!.includes(listener)) listener(signal)
  }
}

describe('stopping the server', () => {
  afterEach(() => {
    vi.useRealTimers()
    for (const signal of SIGNALS) {
      for (const listener of process.listeners(signal)) {
        if (!before.get(signal)!.includes(listener)) process.off(signal, listener)
      }
    }
  })

  it.each(SIGNALS)('exits on one %s, once the work is put away', async (signal) => {
    const order: string[] = []
    const exit = vi.fn(() => void order.push('exit'))
    stopOnSignal(async () => void order.push('put away'), { exit })
    send(signal)
    await vi.waitFor(() => expect(exit).toHaveBeenCalled())
    expect(order).toEqual(['put away', 'exit'])
  })

  it('exits when putting the work away fails', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const exit = vi.fn()
    stopOnSignal(async () => { throw new Error('disk full') }, { exit })
    send('SIGTERM')
    await vi.waitFor(() => expect(exit).toHaveBeenCalledOnce())
  })

  it('does not wait for ever', async () => {
    vi.useFakeTimers()
    const exit = vi.fn()
    stopOnSignal(() => new Promise(() => {}), { exit, capMs: 1_000 })
    send('SIGTERM')
    await vi.advanceTimersByTimeAsync(999)
    expect(exit).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(1)
    expect(exit).toHaveBeenCalledOnce()
  })
})
