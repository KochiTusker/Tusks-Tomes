// @vitest-environment jsdom
import { act, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const api = vi.hoisted(() => ({ readOpen: vi.fn(), putOpen: vi.fn(), readBeingWritten: vi.fn(async () => (_name: string): number => 0) }))
const lore = vi.hoisted(() => ({ readLoreAfresh: vi.fn(async () => {}) }))
const said = vi.hoisted(() => ({ error: vi.fn() }))
vi.mock('./campaigns', () => api)
vi.mock('@/features/lore', () => lore)
vi.mock('sonner', () => ({ toast: said }))

const ALPHA = { id: 'campaign-alpha', name: 'PC-Alpha Road' }
const BETA = { id: 'campaign-beta', name: 'PC-Beta Deep' }

let m: typeof import('./openCampaign')
let loreUrl: (path: string) => string

const stored = (key: string) => localStorage.getItem(key)

beforeEach(async () => {
  localStorage.clear()
  vi.resetModules()
  vi.clearAllMocks()
  await import('@/platform/lib/pageRunPorts')
  api.putOpen.mockImplementation(async (id: string | null) => [ALPHA, BETA].find((c) => c.id === id) ?? null)
  m = await import('./openCampaign')
  loreUrl = (await import('@shared/engine/lore/loreCampaign')).loreUrl
})
afterEach(() => localStorage.clear())

const begin = async (open: typeof ALPHA | null) => {
  api.readOpen.mockResolvedValue(open)
  const view = renderHook(() => m.useOpenCampaign())
  await act(async () => {})
  return view
}

describe('while campaigns are not kept apart', () => {
  it('leaves the typed campaign, the lore and every action as they are', async () => {
    localStorage.setItem('campaign_name', JSON.stringify('PC-Alpha Road'))
    const before = JSON.stringify(localStorage)
    const { result } = await begin(null)
    expect(result.current).toBeNull()
    expect(JSON.stringify(localStorage)).toBe(before)
    expect(lore.readLoreAfresh).not.toHaveBeenCalled()
    expect(loreUrl('/api/lore/index')).toBe('/api/lore/index')
    expect(m.otherCampaignOpen('PC-Beta Deep')).toBeNull()
  })
})

describe('opening a campaign', () => {
  it('offers a number after the chronicle still being written, or the last saved when that is not known', async () => {
    await begin(ALPHA)
    api.readBeingWritten.mockResolvedValueOnce((name) => (name === BETA.name ? 8 : 0))
    await act(async () => void (await m.openCampaign(BETA.id, 7)))
    expect(Object.values(localStorage)).toContain('9')
    api.readBeingWritten.mockRejectedValueOnce(new Error('away'))
    await act(async () => void (await m.openCampaign(ALPHA.id, 3)))
    expect(Object.values(localStorage)).toContain('4')
  })

  it('changes the name, the lore and the next session number together', async () => {
    const { result } = await begin(ALPHA)
    lore.readLoreAfresh.mockClear()
    await act(async () => void (await m.openCampaign(BETA.id, 6)))
    expect(result.current).toEqual(BETA)
    expect(loreUrl('/api/lore/index')).toBe('/api/lore/index?campaign=campaign-beta')
    expect(lore.readLoreAfresh).toHaveBeenCalledTimes(1)
    expect(Object.values(localStorage)).toEqual(expect.arrayContaining([JSON.stringify('PC-Beta Deep'), '7']))
  })

  it('names the one played now in the same request, so neither happens without the other', async () => {
    await begin(null)
    await act(async () => void (await m.openCampaign(BETA.id, 0, { campaign: ALPHA.name })))
    expect(api.putOpen.mock.calls).toEqual([[BETA.id, { campaign: ALPHA.name }]])
  })

  it('stays where it is, and says why, when the server says no', async () => {
    const { result } = await begin(ALPHA)
    api.putOpen.mockRejectedValue(new Error('That campaign is not in the list.'))
    await act(async () => expect(await m.openCampaign(BETA.id)).toBe(false))
    expect(result.current).toEqual(ALPHA)
    expect(said.error).toHaveBeenCalledWith('That campaign is not in the list.')
  })

  it('waits for work that began with the open campaign', async () => {
    await begin(ALPHA)
    const work = renderHook(({ on }) => m.useHoldCampaign(on, 'The chronicle'), { initialProps: { on: true } })
    expect(await m.openCampaign(BETA.id)).toBe(false)
    expect(api.putOpen).not.toHaveBeenCalled()
    work.rerender({ on: false })
    await act(async () => expect(await m.openCampaign(BETA.id)).toBe(true))
  })

  it('stops work on a session of another campaign, whatever its case and spacing', async () => {
    await begin(ALPHA)
    expect(m.stopForOtherCampaign(' pc-alpha  road')).toBe(false)
    expect(m.stopForOtherCampaign('')).toBe(false)
    expect(m.stopForOtherCampaign('PC-Beta Deep')).toBe(true)
    expect(said.error.mock.calls[0][0]).toMatch(/Open PC-Beta Deep first/)
  })
})

describe('a campaign opened in another tab', () => {
  const elsewhere = async (campaign: typeof ALPHA) => {
    api.readOpen.mockResolvedValue(campaign)
    localStorage.setItem('lore_campaign', campaign.id)
    await act(async () => void window.dispatchEvent(new StorageEvent('storage', { key: 'lore_campaign' })))
  }

  it('is followed', async () => {
    const { result } = await begin(ALPHA)
    await elsewhere(BETA)
    expect(result.current).toEqual(BETA)
  })

  it('is followed only once this tab has finished its work', async () => {
    const { result } = await begin(ALPHA)
    const work = renderHook(({ on }) => m.useHoldCampaign(on, 'The chronicle'), { initialProps: { on: true } })
    await elsewhere(BETA)
    expect(result.current).toEqual(ALPHA)
    expect(loreUrl('/api/lore/index')).toBe('/api/lore/index?campaign=campaign-alpha')
    await act(async () => work.rerender({ on: false }))
    expect(result.current).toEqual(BETA)
  })
})
