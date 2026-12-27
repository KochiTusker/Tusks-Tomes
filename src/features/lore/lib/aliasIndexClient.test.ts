import { afterEach, describe, expect, it, vi } from 'vitest'

// The alias index and the vault layout's folder roles arrive in one answer
// from /api/lore/index, are fetched once and cached together.

async function freshClient() {
  vi.resetModules()
  await import('../../../platform/lib/pageRunPorts')
  return import('@shared/engine/lore/aliasIndexClient')
}

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('aliasIndexClient', () => {
  it('hands retrieval the layout roles that come with the index, from one request', async () => {
    const fetchMock = vi.fn(async () =>
      new Response(
        JSON.stringify({
          status: 'ok',
          index: { byEntity: {} },
          layout: { version: 1, writtenBy: 'tusks-tomes', builtAt: 'now', roles: { Sessions: 'session-log', X: 'bogus' } },
        }),
      ),
    )
    vi.stubGlobal('fetch', fetchMock)
    const client = await freshClient()
    expect(await client.getAliasIndex()).toEqual({ byEntity: {} })
    expect(await client.getRetrievalProfile()).toEqual({ roles: { Sessions: 'session-log' }, coreNotes: undefined })
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('gives no profile without a layout, or when the request fails', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ status: 'ok', index: null }))))
    expect(await (await freshClient()).getRetrievalProfile()).toBeNull()
    vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('offline') }))
    expect(await (await freshClient()).getRetrievalProfile()).toBeNull()
  })
})
