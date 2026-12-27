import { describe, expect, it, vi } from 'vitest'
import { pickInputFolder, type ChosenFolder } from './browserFolder'

const answer = (body: unknown) => vi.fn(async () => new Response(JSON.stringify(body))) as unknown as typeof fetch
const folder = { name: 'Campaign' } as unknown as ChosenFolder

describe('pickInputFolder', () => {
  it("uses the computer's folder window when Tomes can open one", async () => {
    const choose = vi.fn()
    const r = await pickInputFolder({ askTomesFirst: true, fetchImpl: answer({ ok: true, path: '/vault' }), choose })
    expect(r).toEqual({ ok: true, path: '/vault' })
    expect(choose).not.toHaveBeenCalled()
  })

  it("opens the browser's folder window when Tomes cannot (Docker, cloud)", async () => {
    const send = vi.fn(async () => ({ status: { path: '/copy/Campaign' } }))
    const r = await pickInputFolder({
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
    expect(await pickInputFolder({ askTomesFirst: true, fetchImpl: unavailable, choose: async () => null })).toEqual({
      ok: false,
      reason: 'cancelled',
    })
    expect(
      await pickInputFolder({ askTomesFirst: true, fetchImpl: answer({ ok: false, reason: 'error', detail: 'x' }) }),
    ).toEqual({ ok: false, reason: 'error', detail: 'x' })
  })

  it('after Tomes has said it has no window, goes straight to the browser window', async () => {
    await pickInputFolder({ askTomesFirst: true, fetchImpl: answer({ ok: false, reason: 'unavailable' }), choose: async () => null })
    const fetchImpl = answer({ ok: true, path: '/never' })
    const r = await pickInputFolder({ fetchImpl, choose: async () => folder, send: async () => ({ status: { path: '/copy' } }) })
    expect(r).toEqual({ ok: true, path: '/copy' })
    expect(fetchImpl).not.toHaveBeenCalled()
  })

  it('asks for a fresh click when the browser refuses a window that came late', async () => {
    const late = Object.assign(new Error('x'), { name: 'SecurityError' })
    const r = await pickInputFolder({
      askTomesFirst: false,
      choose: async () => {
        throw late
      },
    })
    expect(r).toMatchObject({ ok: false, reason: 'error' })
  })

  it('reports the unavailable detail and forwards progress and copy metadata when falling back to the browser', async () => {
    const onUnavailable = vi.fn()
    const onProgress = vi.fn()
    const send = vi.fn(async () => ({
      status: { path: '/data/input-copies/folders/Campaign', name: 'Campaign', browserCopy: true },
      skipped: 3,
    }))
    const r = await pickInputFolder({
      askTomesFirst: true,
      fetchImpl: answer({ ok: false, reason: 'unavailable', detail: 'Use Choose-Obsidian-Vault.bat' }),
      choose: async () => folder,
      send,
      onUnavailable,
      onProgress,
    })
    expect(onUnavailable).toHaveBeenCalledWith('Use Choose-Obsidian-Vault.bat')
    expect(send).toHaveBeenCalledWith(folder, onProgress)
    expect(r).toEqual({
      ok: true,
      path: '/data/input-copies/folders/Campaign',
      name: 'Campaign',
      browserCopy: true,
      skipped: 3,
    })
  })
})
