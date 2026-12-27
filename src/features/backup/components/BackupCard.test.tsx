// @vitest-environment jsdom
// What the Backup card says and asks: how the last backup went, the questions
// one can stop with, and that nothing is brought back before it was shown.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import type { BackupPoint, BackupStatus, RestorePreview } from '@shared/contracts/backup'
import { BackupCard } from './BackupCard'

const IDLE: BackupStatus = {
  inside: null, on: false, running: null, progress: null, outcome: null, lastFinishedAt: null, overdue: false, sameFolder: true, problem: null, leftOut: ['Your keys.'],
}
const POINT: BackupPoint = {
  place: 'main', record: '000001 a.json', createdAt: '2026-12-22T10:00:00.000Z', appVersion: '3.0.0', computer: 'aaaa1111', thisComputer: false, newestOfItsComputer: true, files: 12, bytes: 2048,
}
const PREVIEW: RestorePreview = {
  point: POINT, token: 'token-1', new: 3, same: 9, older: 0, written: 0, includeOlder: false, different: 0, changedSince: 0, joined: ['your player names'], keptOurs: [], removedInApp: 2,
  includeRemoved: false, noPlace: 0, closedHere: [], notInBackup: [], damaged: [], damagedHere: [], bytesToCopy: 2048, newerApp: false,
}

let status: BackupStatus
let answers: Record<string, BackupStatus>
let points: BackupPoint[]
let sent: Array<{ path: string; body: unknown }>

beforeEach(() => {
  status = IDLE
  answers = {}
  points = [POINT]
  sent = []
  vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
    const path = url.replace('/api/backup/', '')
    if (path === 'points') return Response.json({ points })
    if (init?.method === 'POST') {
      sent.push({ path, body: JSON.parse(String(init.body)) })
      status = answers[path] ?? status
    }
    return Response.json(status)
  })
})
afterEach(() => {
  cleanup()
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

const press = async (name: string | RegExp) => fireEvent.click(await screen.findByRole('button', { name }))

describe('a copy of the notes', () => {
  it('is off until ticked, and only that is saved', async () => {
    render(<BackupCard />)
    const tick = (await screen.findByRole('checkbox', { name: /Keep a copy of my notes there too/ })) as HTMLInputElement
    expect(tick.checked).toBe(false)
    fireEvent.click(tick)
    await vi.waitFor(() => expect(sent).toEqual([{ path: '/api/settings', body: { copyNotes: true } }]))
    await vi.waitFor(() => expect(tick.disabled).toBe(false))
    expect(tick.checked).toBe(true)
  })

  it('is not offered while there is no folder for it', async () => {
    status = { ...IDLE, sameFolder: false, inside: { copyFolder: '', copyFolderBefore: '', notesFolder: '', outputFolder: '', savedFolder: '', startLine: '' } }
    render(<BackupCard />)
    await screen.findByText(/Your work is only inside Docker/)
    expect(screen.queryByRole('checkbox')).toBeNull()
  })
})

describe('BackupCard where everything stays inside Docker', () => {
  const INSIDE = { copyFolder: '', copyFolderBefore: '', notesFolder: '', outputFolder: '', savedFolder: '', startLine: 'docker compose up' }

  it('says the work is only in Docker, and writes the line that adds a folder', async () => {
    status = { ...IDLE, sameFolder: false, inside: INSIDE, problem: { code: 'no-folder', message: 'No folder.' } }
    render(<BackupCard />)
    expect(await screen.findByText(/Your work is only inside Docker/)).toBeTruthy()
    // There is nowhere to back up to, so nothing offers to.
    expect(screen.queryByRole('button', { name: 'Back up now' })).toBeNull()
    expect(screen.queryByText('No folder.')).toBeNull()
    const folder = screen.getByLabelText('Folder for the second copy')
    fireEvent.change(folder, { target: { value: 'my copies' } })
    expect(screen.getByText(/full address/)).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Copy the line' })).toBeNull()
    fireEvent.change(folder, { target: { value: '/copies/PC-Alpha' } })
    expect(screen.getByText(/^TOMES_COPY_DIR='\/copies\/PC-Alpha' .*docker compose up$/)).toBeTruthy()
  })

  it('names the launcher where a launcher starts Tomes', async () => {
    status = { ...IDLE, sameFolder: false, inside: { ...INSIDE, startLine: '' } }
    render(<BackupCard />)
    expect(await screen.findByText('Choose-Output-Folder.bat')).toBeTruthy()
    expect(screen.queryByLabelText('Folder for the second copy')).toBeNull()
  })

  it('names the folder it lost, and suggests that one again', async () => {
    status = { ...IDLE, on: true, sameFolder: false, inside: { ...INSIDE, copyFolderBefore: '/copies/PC-Alpha' } }
    render(<BackupCard />)
    expect(await screen.findByText(/started without the folder for your second copy/)).toBeTruthy()
    expect((screen.getByLabelText('Folder for the second copy') as HTMLInputElement).value).toBe('/copies/PC-Alpha')
  })

  it('backs up as usual once there is a folder', async () => {
    status = { ...IDLE, on: true, sameFolder: false, inside: { ...INSIDE, copyFolder: '/copies/PC-Alpha' } }
    const { unmount } = render(<BackupCard />)
    expect(await screen.findByText('Tomes makes the first copy within a few minutes.')).toBeTruthy()
    unmount()
    status = { ...status, lastFinishedAt: new Date().toISOString() }
    render(<BackupCard />)
    expect(await screen.findByText('/copies/PC-Alpha')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Back up now' })).toBeTruthy()
    expect(screen.queryByText(/only inside Docker/)).toBeNull()
  })
})

describe('BackupCard', () => {
  it('says there is no backup yet, and that one in the Output folder is not enough by itself', async () => {
    render(<BackupCard />)
    expect(await screen.findByText('There is no complete backup yet.')).toBeTruthy()
    expect(screen.getByText(/losing the computer loses both/)).toBeTruthy()
  })

  it('follows a backup to its end', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    answers.run = { ...IDLE, running: 'backup', progress: { done: 1, total: 4 } }
    render(<BackupCard />)
    await press('Back up now')
    expect(await screen.findByText(/Backing up, 25%/)).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Back up now' })).toBeNull()
    status = { ...IDLE, on: true, lastFinishedAt: new Date().toISOString(), outcome: { job: 'backup', backup: { added: 2, replaced: 1, files: 12, bytes: 2048, removedInApp: 3, finishedAt: '' } } }
    await act(() => vi.advanceTimersByTimeAsync(1100))
    expect(screen.getByText('2 files added, 1 file updated. The backup holds 12 files, 2.0 KB. It also keeps 3 files no longer in Tomes.')).toBeTruthy()
    expect(screen.getByText(/Last complete backup: just now/)).toBeTruthy()
  })

  it('asks each question by name, and remembers the first yes when a second one follows', async () => {
    const stopped = (code: 'other-backup' | 'many-gone') => ({ ...IDLE, outcome: { job: 'backup' as const, problem: { code, message: `Stopped: ${code}` } } })
    const sure = vi.fn(() => true)
    vi.stubGlobal('confirm', sure)
    answers.run = stopped('other-backup')
    render(<BackupCard />)
    await press('Back up now')
    expect(await screen.findByText('Stopped: other-backup')).toBeTruthy()
    answers.run = stopped('many-gone')
    await press('Keep both in this folder')
    await press('Back up what is here')
    expect(sent.map((s) => s.body)).toEqual([{}, { join: true }, { join: true, manyGone: true }])
    // A yes is for the question it answered, not for the next backup.
    await press('Back up now')
    expect(sent.at(-1)?.body).toEqual({})
  })

  it('says a backup is late only when nothing else explains it', async () => {
    status = { ...IDLE, on: true, overdue: true, lastFinishedAt: new Date(Date.now() - 4 * 86_400_000).toISOString() }
    const { unmount } = render(<BackupCard />)
    expect(await screen.findByText(/4 days ago\. The next one is overdue\./)).toBeTruthy()
    unmount()
    status = { ...status, problem: { code: 'unreachable', message: 'The folder is away.' } }
    render(<BackupCard />)
    expect(await screen.findByText('The folder is away.')).toBeTruthy()
    expect(screen.queryByText(/overdue/)).toBeNull()
  })

  it('says that a drive may only be away before it starts afresh in an empty folder', async () => {
    const sure = vi.fn((_: string) => false)
    vi.stubGlobal('confirm', sure)
    status = { ...IDLE, on: true, problem: { code: 'unmarked-folder', message: 'No sign of your backups.' } }
    render(<BackupCard />)
    await press('This is a new folder, use it')
    expect(sure.mock.calls[0][0]).toMatch(/not connected, press Cancel/)
    expect(sent).toEqual([])
  })

  it('shows what stands in the way although something else was asked last', async () => {
    status = { ...IDLE, on: true, problem: { code: 'disk-full', message: 'The disk is full.' }, outcome: { job: 'preview', preview: PREVIEW } }
    render(<BackupCard />)
    expect(await screen.findByText('The disk is full.')).toBeTruthy()
    expect(screen.getByText('3 files to bring back.')).toBeTruthy()
  })

  it('names what a restore could not bring back, and never says it all was here', async () => {
    status = { ...IDLE, outcome: { job: 'restore', restore: { added: 0, same: 9, older: 0, written: 0, keptBoth: 0, keptOurs: [], damagedHere: [], notBack: ['Sessions/one.docx'], stillDifferent: [], finishedAt: '' } } }
    render(<BackupCard />)
    expect(await screen.findByText('Sessions/one.docx')).toBeTruthy()
    expect(screen.queryByText(/already here/)).toBeNull()
    // Nothing came back, so there is nothing new to reload for.
    expect(screen.queryByText(/Reload/)).toBeNull()
  })

  it.each([
    [{ added: 0, same: 9 }, false],
    [{ added: 2, same: 7 }, true],
    [{ added: 0, same: 7, keptBoth: 2 }, true],
  ])('asks for a reload only when something came back: %o', async (restored, reload) => {
    status = { ...IDLE, outcome: { job: 'restore', restore: { older: 0, written: 0, keptBoth: 0, keptOurs: [], damagedHere: [], notBack: [], stillDifferent: [], finishedAt: '', ...restored } } }
    render(<BackupCard />)
    expect(await screen.findByText(/already here|brought back|saved beside/)).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Reload' }) !== null).toBe(reload)
  })

  it('names what a restore left as it was', async () => {
    status = { ...IDLE, outcome: { job: 'restore', restore: { added: 1, same: 0, older: 0, written: 0, keptBoth: 0, keptOurs: ['your corrections'], damagedHere: ['your settings'], notBack: [], stillDifferent: [], finishedAt: '' } } }
    render(<BackupCard />)
    expect(await screen.findByText(/yours stayed: your corrections\. Damaged on this computer, so left as it is: your settings\./)).toBeTruthy()
  })

  it('names the files that would not open, with the part that worked', async () => {
    status = { ...IDLE, on: true, outcome: { job: 'backup', backup: { added: 1, replaced: 0, files: 9, bytes: 10, removedInApp: 0, finishedAt: '' }, problem: { code: 'incomplete', message: '1 file could not be copied.', files: ['Recordings/s1/a.flac'], fileCount: 1 } } }
    render(<BackupCard />)
    expect(await screen.findByText('Recordings/s1/a.flac')).toBeTruthy()
    expect(screen.getByText(/The backup holds 9 files/)).toBeTruthy()
  })

  it('shows what a backup would bring back, and brings back exactly that', async () => {
    answers.preview = { ...IDLE, outcome: { job: 'preview', preview: PREVIEW } }
    render(<BackupCard />)
    await press('Bring something back')
    expect(await screen.findByText(/another computer \(aaaa\)/)).toBeTruthy()
    await press('See what it brings back')
    expect(await screen.findByText('3 files to bring back.')).toBeTruthy()
    answers.preview = { ...IDLE, outcome: { job: 'preview', preview: { ...PREVIEW, includeRemoved: true, new: 5, token: 'token-2' } } }
    await press('Also bring back 2 files no longer in Tomes')
    await screen.findByText('5 files to bring back.')
    answers.restore = { ...IDLE, outcome: { job: 'restore', restore: { added: 5, same: 9, older: 0, written: 0, keptBoth: 0, keptOurs: [], damagedHere: [], notBack: [], stillDifferent: [], finishedAt: '' } } }
    await press('Bring it back')
    expect(await screen.findByText(/5 files brought back/)).toBeTruthy()
    expect(sent.at(-1)).toEqual({ path: 'restore', body: { place: 'main', record: POINT.record, includeRemoved: true, includeOlder: false, acceptMissing: false, token: 'token-2' } })
  })

  it('says that a chronicle changed since stays, and offers its older version', async () => {
    status = { ...IDLE, outcome: { job: 'preview', preview: { ...PREVIEW, older: 1, written: 2 } } }
    answers.preview = { ...IDLE, outcome: { job: 'preview', preview: { ...PREVIEW, different: 1, includeOlder: true, token: 'token-2' } } }
    render(<BackupCard />)
    expect(await screen.findByText('1 file different here now. Yours stays as it is, and the version from then stays in the backup.')).toBeTruthy()
    expect(screen.getByText('2 unfinished sessions left out: their chronicles are in your Library.')).toBeTruthy()
    await press('Also bring these back, beside what you have')
    expect(await screen.findByRole('button', { name: 'Leave out what you have a later version of' })).toBeTruthy()
    expect(sent.at(-1)).toEqual({ path: 'preview', body: { place: 'main', record: POINT.record, includeRemoved: false, includeOlder: true } })
  })

  it('says so when a part of the backup is damaged, and offers the rest', async () => {
    status = { ...IDLE, outcome: { job: 'preview', preview: { ...PREVIEW, damaged: ['Sessions/one.docx'] } } }
    render(<BackupCard />)
    expect(await screen.findByText(/Damaged in the backup.*Sessions\/one\.docx/)).toBeTruthy()
    await press('Bring back the rest')
    expect(sent.at(-1)?.body).toMatchObject({ acceptMissing: true })
  })
})
