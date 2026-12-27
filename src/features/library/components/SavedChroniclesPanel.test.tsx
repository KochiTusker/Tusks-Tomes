/** @vitest-environment jsdom */
// SavedChroniclesPanel contract (reading a saved chronicle):
//   - "Chronicle (.md)" downloads the same markdown as the result view,
//     extras included.
//   - Edit swaps the prose for a textarea; Save PUTs only the chronicle and
//     shows the edited text; Cancel restores the original without a PUT.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { buildMarkdown } from '@shared/engine/pipeline/chronicleMarkdown'

const record = {
  id: 'r1',
  createdAt: '2026-01-01T00:00:00.000Z',
  campaign: 'Acme',
  sessionNumber: 3,
  chronicle: 'PC-Alpha strode in.',
  extras: { jests: ['a jest'], gore: [], quotes: [{ speaker: 'X', line: 'Y', kind: 'funny' as const }] },
  condensed: { narrative: 'short', bulletPoints: ['b'] },
}

const lib = vi.hoisted(() => ({
  listChronicles: vi.fn(),
  getChronicle: vi.fn(),
  updateChronicle: vi.fn(),
  deleteChronicle: vi.fn(),
}))
vi.mock('@/features/library/lib/chronicleLibrary', () => ({
  ...lib,
  CHRONICLE_LIBRARY_EVENT: 'sbts:chronicle-library-changed',
}))
vi.mock('sonner', () => ({ toast: { info: vi.fn(), success: vi.fn(), error: vi.fn(), warning: vi.fn() } }))

import { SavedChroniclesPanel } from './SavedChroniclesPanel'

beforeEach(() => {
  // jsdom has none.
  Element.prototype.scrollIntoView = vi.fn()
  lib.listChronicles.mockResolvedValue([
    {
      id: 'r1',
      createdAt: record.createdAt,
      campaign: 'Acme',
      sessionNumber: 3,
      wordCount: 3,
      hasExtras: true,
      hasCondensed: true,
      hasGroundedTranscript: false,
      hasChronicle: true,
    },
  ])
  lib.getChronicle.mockResolvedValue(record)
  lib.updateChronicle.mockImplementation(async (_id: string, patch: { chronicle: string }) => ({
    ...record,
    ...patch,
  }))
})
afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})

async function openRow() {
  render(<SavedChroniclesPanel />)
  fireEvent.click(await screen.findByText(/Acme — Session 3/))
  await screen.findByRole('button', { name: /Chronicle \(\.md\)/ })
}

describe('SavedChroniclesPanel — opened from another page', () => {
  it('opens the session asked for, but not over an edit that is not saved', async () => {
    Element.prototype.scrollIntoView = vi.fn()
    const { rerender } = render(<SavedChroniclesPanel openAt={{ chronicleId: 'r1' }} />)
    fireEvent.click(await screen.findByRole('button', { name: /^Edit/ }))
    fireEvent.change(document.querySelector('textarea')!, { target: { value: 'Unsaved words' } })
    rerender(<SavedChroniclesPanel openAt={{ chronicleId: 'r2' }} />)
    expect(document.querySelector('textarea')!.value).toBe('Unsaved words')
    fireEvent.click(screen.getByRole('button', { name: /^Cancel/ }))
    expect(lib.getChronicle.mock.calls).toEqual([['r1']])
    rerender(<SavedChroniclesPanel openAt={{ chronicleId: 'r2' }} />)
    await waitFor(() => expect(lib.getChronicle).toHaveBeenLastCalledWith('r2'))
  })
})

describe('SavedChroniclesPanel — Markdown download', () => {
  it('writes the same file as the result view, extras included', async () => {
    let blob: Blob | null = null
    URL.createObjectURL = vi.fn((b: Blob | MediaSource) => {
      blob = b as Blob
      return 'blob:x'
    })
    URL.revokeObjectURL = vi.fn()
    await openRow()
    fireEvent.click(screen.getByRole('button', { name: /Chronicle \(\.md\)/ }))
    const text = await (blob as unknown as Blob).text()
    expect(text).toBe(
      buildMarkdown({
        campaign: 'Acme',
        sessionNumber: 3,
        chronicle: record.chronicle,
        extras: record.extras,
        condensed: record.condensed,
      }),
    )
    expect(text).toContain('## Jests')
    expect(text).toContain('## Quotes')
  })
})

describe('SavedChroniclesPanel — editing', () => {
  it('Save PUTs the edited chronicle and shows it', async () => {
    await openRow()
    fireEvent.click(screen.getByRole('button', { name: /Edit/ }))
    fireEvent.change(screen.getByLabelText('Chronicle text'), { target: { value: 'PC-Beta strode in.' } })
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))
    await waitFor(() =>
      expect(lib.updateChronicle).toHaveBeenCalledWith('r1', { chronicle: 'PC-Beta strode in.' }),
    )
    expect(await screen.findByText('PC-Beta strode in.')).toBeTruthy()
    expect(screen.queryByLabelText('Chronicle text')).toBeNull()
  })

  it('Cancel restores the original without saving', async () => {
    await openRow()
    fireEvent.click(screen.getByRole('button', { name: /Edit/ }))
    fireEvent.change(screen.getByLabelText('Chronicle text'), { target: { value: 'changed' } })
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(lib.updateChronicle).not.toHaveBeenCalled()
    expect(screen.getByText('PC-Alpha strode in.')).toBeTruthy()
  })

  it('Save with no change does not PUT', async () => {
    await openRow()
    fireEvent.click(screen.getByRole('button', { name: /Edit/ }))
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))
    expect(lib.updateChronicle).not.toHaveBeenCalled()
    expect(screen.queryByLabelText('Chronicle text')).toBeNull()
  })
})

describe('SavedChroniclesPanel — a session, tab by tab', () => {
  const open = async () => fireEvent.click(await screen.findByRole('button', { name: /Acme — Session 3/ }))

  it('has a tab for each part the session has, and one another feature adds', async () => {
    render(<SavedChroniclesPanel extraTab={(id) => ({ value: 'more', label: 'More', content: `more of ${id}` })} />)
    await open()
    await screen.findByRole('tab', { name: 'Chronicle' })
    // No transcript was saved with it.
    expect(screen.getAllByRole('tab').map((t) => t.textContent)).toEqual(['Chronicle', 'Short version', 'Quotes', 'More'])
    fireEvent.click(screen.getByRole('tab', { name: 'Short version' }))
    expect(screen.getByText('short')).toBeTruthy()
    fireEvent.click(screen.getByRole('tab', { name: 'Quotes' }))
    expect(screen.getByText('a jest')).toBeTruthy()
    fireEvent.click(screen.getByRole('tab', { name: 'More' }))
    expect(screen.getByText('more of r1')).toBeTruthy()
  })

  it('opens at the tab it is asked for, or at the chronicle when there is none such', async () => {
    const { rerender } = render(<SavedChroniclesPanel openAt={{ chronicleId: 'r1', tab: 'short' }} />)
    expect(await screen.findByText('short')).toBeTruthy()
    rerender(<SavedChroniclesPanel openAt={{ chronicleId: 'r1', tab: 'more' }} />)
    expect(await screen.findByText('PC-Alpha strode in.')).toBeTruthy()
  })
})

describe('when it was played', () => {
  async function openIt() {
    render(<SavedChroniclesPanel />)
    fireEvent.click(await screen.findByText(/Session 3/))
  }

  it('is blank for a session that does not know, and can be added', async () => {
    await openIt()
    fireEvent.click(await screen.findByRole('button', { name: 'Add when this was played' }))
    fireEvent.change(screen.getByLabelText('Played on'), { target: { value: '2026-11-13' } })
    fireEvent.change(screen.getByLabelText('Hours'), { target: { value: '3' } })
    fireEvent.change(screen.getByLabelText('Minutes'), { target: { value: '40' } })
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))
    await waitFor(() => expect(lib.updateChronicle).toHaveBeenCalledWith('r1', { playedOn: '2026-11-13', playedFrom: null, playedMinutes: 220 }))
    expect(await screen.findByText(/^Played .*2026.*, for 3 h 40 min$/)).toBeTruthy()
  })

  it('is not taken for a day still to come', async () => {
    await openIt()
    fireEvent.click(await screen.findByRole('button', { name: 'Add when this was played' }))
    fireEvent.change(screen.getByLabelText('Played on'), { target: { value: '2999-11-13' } })
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))
    expect(screen.getByLabelText('Played on')).toHaveProperty('validity.rangeOverflow', true)
    expect(lib.updateChronicle).not.toHaveBeenCalled()
  })

  it('says when it was transcribed only while the day it was played is missing', async () => {
    lib.getChronicle.mockResolvedValue({ ...record, transcribedOn: '2026-11-15' })
    render(<SavedChroniclesPanel />)
    fireEvent.click(await screen.findByText(/Session 3/))
    expect(await screen.findByText(/^Transcribed .*2026/)).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Add when this was played' }))
    expect(screen.getByLabelText('Played on')).toHaveProperty('value', '')
  })

  it('shows what is known, and can be emptied again', async () => {
    lib.getChronicle.mockResolvedValue({ ...record, playedOn: '2026-11-13', playedFrom: '19:05', playedMinutes: 60 })
    await openIt()
    expect(await screen.findByText(/from 19:05, for 1 h$/)).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Change' }))
    for (const field of ['Played on', 'Started at', 'Hours', 'Minutes']) fireEvent.change(screen.getByLabelText(field), { target: { value: '' } })
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))
    await waitFor(() => expect(lib.updateChronicle).toHaveBeenCalledWith('r1', { playedOn: null, playedFrom: null, playedMinutes: null }))
  })

  it('keeps what was typed when it could not be saved', async () => {
    lib.updateChronicle.mockRejectedValueOnce(new Error('offline'))
    await openIt()
    fireEvent.click(await screen.findByRole('button', { name: 'Add when this was played' }))
    fireEvent.change(screen.getByLabelText('Hours'), { target: { value: '4' } })
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))
    await waitFor(() => expect(screen.getByRole('button', { name: 'Save' })).toHaveProperty('disabled', false))
    expect(screen.getByLabelText('Hours')).toHaveProperty('value', '4')
  })
})

it('keeps half an edit while another tab is looked at', async () => {
  render(<SavedChroniclesPanel />)
  fireEvent.click(await screen.findByText(/Session 3/))
  fireEvent.click(await screen.findByRole('button', { name: /Edit/ }))
  fireEvent.change(screen.getByLabelText('Chronicle text'), { target: { value: 'An hour of work.' } })
  fireEvent.click(screen.getByRole('tab', { name: 'Quotes' }))
  fireEvent.click(screen.getByRole('tab', { name: 'Chronicle' }))
  expect(screen.getByLabelText('Chronicle text')).toHaveProperty('value', 'An hour of work.')
})

it('keeps an edit that is not saved when another session is asked for', async () => {
  const { rerender } = render(<SavedChroniclesPanel />)
  fireEvent.click(await screen.findByText(/Session 3/))
  fireEvent.click(await screen.findByRole('button', { name: /Edit/ }))
  fireEvent.change(screen.getByLabelText('Chronicle text'), { target: { value: 'An hour of work.' } })
  rerender(<SavedChroniclesPanel openAt={{ chronicleId: 'r2' }} />)
  expect(screen.getByLabelText('Chronicle text')).toHaveProperty('value', 'An hour of work.')
  expect(lib.getChronicle).not.toHaveBeenCalledWith('r2')
  fireEvent.click(screen.getByText(/Session 3/))
  expect(screen.getByLabelText('Chronicle text')).toHaveProperty('value', 'An hour of work.')
})

it('shows a quick recap in a tab of its own, and no short version when only that was written', async () => {
  const quickRecap = { narrative: 'In brief.', bulletPoints: ['They rode out.'] }
  lib.getChronicle.mockResolvedValueOnce({ ...record, condensed: { narrative: '', bulletPoints: [], quickRecap } } as never)
  render(<SavedChroniclesPanel />)
  fireEvent.click(await screen.findByText(/Session 3/))
  fireEvent.click(await screen.findByRole('tab', { name: 'Quick recap' }))
  expect(screen.getByText('They rode out.')).toBeTruthy()
  expect(screen.queryByRole('tab', { name: 'Short version' })).toBeNull()
})
