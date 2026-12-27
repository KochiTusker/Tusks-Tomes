import { describe, expect, it } from 'vitest'
import { sharedJobs } from './sharedJob.js'

function gate() {
  let open = () => {}
  const opened = new Promise<void>((resolve) => { open = resolve })
  return { open, opened }
}

describe('sharedJobs', () => {
  it('runs one job per key while it runs, and a fresh one after it ends', async () => {
    const shared = sharedJobs<number>()
    let runs = 0
    const g = gate()
    const run = async () => { runs++; await g.opened; return runs }
    const a = shared('vault-alpha', run)
    const b = shared('vault-alpha', run)
    expect(runs).toBe(1)
    g.open()
    expect(await a).toBe(1)
    expect(await b).toBe(1)
    expect(await shared('vault-alpha', async () => { runs++; return runs })).toBe(2)
  })

  it('keeps keys apart, and lets a failed run be tried again', async () => {
    const shared = sharedJobs<string>()
    await expect(shared('k', async () => { throw new Error('boom') })).rejects.toThrow('boom')
    expect(await shared('k', async () => 'again')).toBe('again')
    const [x, y] = await Promise.all([shared('x', async () => 'x'), shared('y', async () => 'y')])
    expect([x, y]).toEqual(['x', 'y'])
  })
})
