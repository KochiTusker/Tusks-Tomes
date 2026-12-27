// @vitest-environment jsdom
import { useState } from 'react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'

const now = vi.hoisted(() => ({ open: null as { id: string; name: string } | null }))
const api = vi.hoisted(() => ({ listCampaigns: vi.fn(), createCampaign: vi.fn(), pickCampaignFolder: vi.fn(), putCampaignFolder: vi.fn() }))
const openCampaign = vi.hoisted(() => vi.fn())
vi.mock('../lib/campaigns', () => api)
vi.mock('../lib/openCampaign', () => ({ useOpenCampaign: () => now.open, openCampaign, stopWhileBusy: () => false }))
vi.mock('@/features/lore', () => ({ useLoreDocuments: () => ({ status: 'ready' }) }))
vi.mock('@/features/library', () => ({ CHRONICLE_LIBRARY_EVENT: 'library' }))
vi.mock('./CampaignSessions', () => ({ CampaignSessions: () => null }))

import { CampaignSwitcher } from './CampaignChoice'
import { CampaignsCard } from './CampaignsCard'

const campaign = (id: string, name: string, lastNumber: number, lastSavedAt: string | null = null) => ({
  id, name, lastNumber, lastSavedAt, sessions: lastNumber, home: 'shared', saveFolder: null, reachable: true, notes: null,
})
const ALPHA = campaign('a', 'PC-Alpha Road', 3, '2026-12-01')
const BETA = campaign('b', 'PC-Beta Deep', 1, '2026-12-08')
const GAMMA = campaign('c', 'PC-Gamma', 0)
const reply = (campaigns: object[]) => ({ campaigns, outputFolder: '/out', unsorted: 0, canChooseFolder: true, inputFolderStays: true })
const list = (...campaigns: object[]) => api.listCampaigns.mockResolvedValue(reply(campaigns))
const onAdd = vi.fn()
const show = async () => {
  render(<CampaignSwitcher onAdd={onAdd} />)
  await act(async () => {})
}
const box = () => screen.getByRole<HTMLSelectElement>('combobox')
const names = () => [...box().options].map((o) => o.textContent)
const ADD = 'Add a campaign…'

/** The Campaigns card, on the page that remembers whether its form is open. */
function Card() {
  const [adding, setAdding] = useState(0)
  return <CampaignsCard adding={adding} onAdd={() => setAdding((n) => n + 1)} onClose={() => setAdding(0)} />
}
const showForm = async () => {
  render(<Card />)
  await act(async () => {})
  fireEvent.click(screen.getByRole('button', { name: 'Add a campaign' }))
}
const send = async (label: string, name: string) => {
  fireEvent.change(screen.getByLabelText(label), { target: { value: name } })
  await act(async () => void fireEvent.click(screen.getByRole('button', { name: 'Add campaign' })))
}

beforeEach(() => {
  now.open = BETA
  localStorage.clear()
  onAdd.mockReset()
  api.createCampaign.mockReset()
  openCampaign.mockReset().mockResolvedValue(true)
})
afterEach(cleanup)

it('opens the campaign last played when nothing was ever typed here, and leaves a cleared box alone', async () => {
  now.open = null
  api.listCampaigns.mockResolvedValue({ ...reply([ALPHA, BETA]), currentId: null })
  await show()
  expect(JSON.parse(localStorage.getItem('campaign')!)).toBe(BETA.name)
  expect(JSON.parse(localStorage.getItem('sessionNumber')!)).toBe(2)
  cleanup()
  localStorage.setItem('campaign', JSON.stringify(''))
  await show()
  expect(JSON.parse(localStorage.getItem('campaign')!)).toBe('')
  cleanup()
  // Nothing saved in any of them yet: nothing to guess from.
  localStorage.clear()
  api.listCampaigns.mockResolvedValue({ ...reply([GAMMA]), currentId: null })
  await show()
  expect(localStorage.getItem('campaign')).toBeNull()
})

it('names the campaign played now from the start, and leads to where one is added', async () => {
  now.open = null
  list(ALPHA, BETA)
  await show()
  // Nothing typed yet: the one last saved for.
  expect(box().selectedOptions[0]!.textContent).toBe(BETA.name)
  expect(names()).toEqual([ALPHA.name, BETA.name, ADD])
  cleanup()
  localStorage.setItem('campaign', JSON.stringify('Only typed'))
  await show()
  expect(box().selectedOptions[0]!.textContent).toBe('Only typed')
  fireEvent.change(box(), { target: { value: 'add' } })
  expect(onAdd).toHaveBeenCalledOnce()
  expect(openCampaign).not.toHaveBeenCalled()
  cleanup()
  localStorage.clear()
  list()
  await show()
  expect(names()).toEqual(['No campaign yet', ADD])
})

it('keeps the campaigns in one order, whichever is open', async () => {
  list(ALPHA, BETA, GAMMA)
  await show()
  expect(names()).toEqual([ALPHA.name, BETA.name, GAMMA.name, ADD])
  expect(box().value).toBe('b')
})

it('opening another for the first time tells the server which one is played now', async () => {
  now.open = null
  list(ALPHA, BETA)
  await show()
  await act(async () => void fireEvent.change(box(), { target: { value: 'a' } }))
  expect(openCampaign).toHaveBeenCalledWith('a', 3, { campaign: BETA.name, campaignId: 'b' })
})

it('a name only typed so far never takes the folders from a campaign with sessions', async () => {
  now.open = null
  localStorage.setItem('campaign', JSON.stringify('Half ty'))
  list(ALPHA, BETA)
  await show()
  await act(async () => void fireEvent.change(box(), { target: { value: 'a' } }))
  expect(openCampaign).toHaveBeenCalledWith('a', 3, { campaign: BETA.name, campaignId: 'b' })
})

it('an arrow key or a letter opens the list and chooses nothing', async () => {
  list(ALPHA, BETA)
  await show()
  const showPicker = vi.fn()
  Object.assign(box(), { showPicker })
  for (const key of ['ArrowDown', 'End', 'p']) expect(fireEvent.keyDown(box(), { key })).toBe(false)
  expect(showPicker).toHaveBeenCalledTimes(3)
  for (const key of ['Tab', 'Escape']) expect(fireEvent.keyDown(box(), { key })).toBe(true)
  expect(showPicker).toHaveBeenCalledTimes(3)
  expect(openCampaign).not.toHaveBeenCalled()
  // Where a browser can't open it for us, a letter still chooses nothing.
  Object.assign(box(), { showPicker: undefined })
  expect(fireEvent.keyDown(box(), { key: 'p' })).toBe(false)
  expect(fireEvent.keyDown(box(), { key: 'ArrowDown' })).toBe(true)
})

it('says which notes folder the one played now goes back to', async () => {
  now.open = null
  list(ALPHA, { ...BETA, notes: { path: '/notes/beta', name: 'Beta notes', reachable: true } })
  render(<Card />)
  await act(async () => {})
  expect(screen.getByText(/PC-Beta Deep goes back to the notes folder it had, Beta notes/)).toBeTruthy()
  expect(screen.queryByText(/keeps the folders below/)).toBeNull()
  cleanup()
  // The folders below are those of another by now.
  api.listCampaigns.mockResolvedValue({ ...reply([ALPHA, BETA]), inputFolderStays: false })
  render(<Card />)
  await act(async () => {})
  expect(screen.getByText(/PC-Beta Deep has no notes folder of its own yet/)).toBeTruthy()
})

it('a folder picked after Cancel adds nothing', async () => {
  list(BETA)
  await showForm()
  fireEvent.click(screen.getByLabelText('another folder I choose'))
  fireEvent.change(screen.getByLabelText('Name of the new campaign'), { target: { value: 'Second' } })
  let picked = (_: object) => {}
  api.pickCampaignFolder.mockReturnValue(new Promise((done) => (picked = done)))
  fireEvent.click(screen.getByRole('button', { name: 'Choose the folder and add it' }))
  fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
  await act(async () => picked({ ok: true, path: '/elsewhere' }))
  expect(api.createCampaign).not.toHaveBeenCalled()
  expect(openCampaign).not.toHaveBeenCalled()
})

it('adds a second campaign as a new one, also while none is played', async () => {
  now.open = null
  list(GAMMA)
  await showForm()
  api.createCampaign.mockResolvedValue({ id: 'n', name: 'Second' })
  await send('Name of the new campaign', 'Second')
  expect(openCampaign).toHaveBeenCalledWith('n', 0, undefined)
})

it('will not add the name of the campaign played now a second time', async () => {
  now.open = null
  localStorage.setItem('campaign', JSON.stringify('Only typed'))
  list()
  await showForm()
  await send('Name of the new campaign', 'only  TYPED')
  expect(api.createCampaign).not.toHaveBeenCalled()
  expect(screen.getByLabelText('Name of the new campaign')).toBeTruthy()
})

it('adding the first new campaign keeps the one played now, and cancelling changes nothing', async () => {
  now.open = null
  localStorage.setItem('campaign', JSON.stringify('Only typed'))
  list()
  await showForm()
  fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
  expect(api.createCampaign).not.toHaveBeenCalled()
  fireEvent.click(screen.getByRole('button', { name: 'Add a campaign' }))
  api.createCampaign.mockImplementation(async ({ name }) => ({ id: `id of ${name}`, name }))
  await send('Name of the new campaign', 'Second')
  expect(api.createCampaign.mock.calls.map(([c]) => c)).toEqual([
    { name: 'Second', home: 'own', folder: undefined },
  ])
  expect(openCampaign).toHaveBeenCalledWith('id of Second', 0, { campaign: 'Only typed', campaignId: undefined })
  expect(screen.queryByLabelText('Name of the new campaign')).toBeNull()
})

it('with no campaign named yet, asks for the one played now, which keeps the folders in use', async () => {
  now.open = null
  list()
  await showForm()
  api.createCampaign.mockResolvedValue({ id: 'n', name: 'Mine' })
  await send('Name of the campaign you play now', 'Mine')
  expect(api.createCampaign.mock.calls).toEqual([[{ name: 'Mine', home: 'shared', folder: undefined }]])
  expect(openCampaign).toHaveBeenCalledWith('n', undefined, undefined)
})

it('offers another folder only where Tomes can open a folder window', async () => {
  list(BETA)
  await showForm()
  expect(screen.getByLabelText('another folder I choose')).toBeTruthy()
  cleanup()
  api.listCampaigns.mockResolvedValue({ ...reply([BETA]), canChooseFolder: false })
  await showForm()
  expect(screen.getByLabelText('Name of the new campaign')).toBeTruthy()
  expect(screen.queryByLabelText('another folder I choose')).toBeNull()
})

it('goes on from the last session there is now, and takes one choice at a time', async () => {
  list(ALPHA, BETA)
  await show()
  // Its fourth was finished since this page read the list.
  list({ ...ALPHA, lastNumber: 4 }, BETA)
  let opened = () => {}
  openCampaign.mockReturnValue(new Promise<void>((done) => (opened = done)))
  box().focus()
  fireEvent.change(box(), { target: { value: 'a' } })
  await waitFor(() => expect(openCampaign).toHaveBeenCalledWith('a', 4, undefined))
  expect(document.activeElement).toBe(box())
  fireEvent.change(box(), { target: { value: 'a' } })
  await act(async () => opened())
  expect(openCampaign).toHaveBeenCalledTimes(1)
})
