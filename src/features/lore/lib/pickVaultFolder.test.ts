import { describe, expect, it, vi } from 'vitest'
import { pickVaultFolder, type ChosenFolder } from './browserFolder'

const answer = (body: unknown) => vi.fn(async () => new Response(JSON.stringify(body))) as unknown as typeof fetch
const folder = { name: 'Campaign' } as unknown as ChosenFolder

describe('pickVaultFolder', () => {
  it("uses the computer's folder window when Tomes can open one", async () => {
    const choose = vi.fn()
    const r = await pickVaultFolder({ askTomesFirst: true, fetchImpl: answer({ ok: true, path: '/vault' }), choose })
    expect(r).toEqual({ ok: true, path: '/vault' })
    expect(choose).not.toHaveBeenCalled()
  })

  it("opens the browser's folder window when Tomes cannot (Docker, cloud)", async () => {
    const send = vi.fn(async () => ({ path: '/copy/Campaign' }))
    const r = await pickVaultFolder({
      askTomesFirst: true,
      fetchImpl: answer({ ok: false, reason: 'unavailable', detail: 'no window' }),
      choose: async () => folder,
      send,
    })
    expect(r).toEqual({ ok: true, path: '/copy/Campaign' })
    expect(send).toHaveBeenCalledWith(folder)
  })

  it('reports a cancelled browser window and other failures', async () => {
    const unavailable = answer({ ok: false, reason: 'unavailable' })
    expect(await pickVaultFolder({ askTomesFirst: true, fetchImpl: unavailable, choose: async () => null })).toEqual({
      ok: false,
      reason: 'cancelled',
    })
    expect(
      await pickVaultFolder({ askTomesFirst: true, fetchImpl: answer({ ok: false, reason: 'error', detail: 'x' }) }),
    ).toEqual({ ok: false, reason: 'error', detail: 'x' })
  })

  it('after Tomes has said it has no window, goes straight to the browser window', async () => {
    await pickVaultFolder({ askTomesFirst: true, fetchImpl: answer({ ok: false, reason: 'unavailable' }), choose: async () => null })
    const fetchImpl = answer({ ok: true, path: '/never' })
    const r = await pickVaultFolder({ fetchImpl, choose: async () => folder, send: async () => ({ path: '/copy' }) })
    expect(r).toEqual({ ok: true, path: '/copy' })
    expect(fetchImpl).not.toHaveBeenCalled()
  })

  it('asks for a fresh click when the browser refuses a window that came late', async () => {
    const late = Object.assign(new Error('x'), { name: 'SecurityError' })
    const r = await pickVaultFolder({
      askTomesFirst: false,
      choose: async () => {
        throw late
      },
    })
    expect(r).toMatchObject({ ok: false, reason: 'error' })
  })
})
