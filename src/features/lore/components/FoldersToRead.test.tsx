/** @vitest-environment jsdom */
// The folders of the notes on the Folders card: what a tick changes, and that
// nothing changes until it is saved.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import type { FolderRow, FoldersToChoose } from '@shared/contracts/folderChoices'
import { FoldersToRead } from './FoldersToRead'

const row = (path: string, notes: number, read = true): FolderRow => ({ path, notes, read, byDefault: read })
const FOLDERS = [row('People', 2), row('Places', 1), row('Places/Hidden', 3), row('Templates', 1, false)]

let posted: Array<{ skip: string[]; read: string[] }>
let refuse: boolean
let unsure: FoldersToChoose['unsure']
beforeEach(() => {
  posted = []
  refuse = false
  unsure = undefined
  vi.stubGlobal('fetch', async (_url: string, init?: RequestInit) => {
    if (init?.method !== 'POST') return new Response(JSON.stringify({ folders: FOLDERS.map((f) => (unsure?.folders.includes(f.path) ? { ...f, read: false } : f)), loose: 1, unsure }), { status: 200 })
    if (refuse) return new Response(JSON.stringify({ error: 'The disk is full.' }), { status: 500 })
    const choice = JSON.parse(String(init.body)) as { skip: string[]; read: string[] }
    posted.push(choice)
    const folders = FOLDERS.map((f) => ({ ...f, read: !choice.skip.includes(f.path) && (f.byDefault || choice.read.includes(f.path)) }))
    return new Response(JSON.stringify({ folders, loose: 1 }), { status: 200 })
  })
})
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

const box = (name: RegExp) => screen.getByRole('checkbox', { name, hidden: true }) as HTMLInputElement
const button = (name: string) => screen.getByRole('button', { name, hidden: true }) as HTMLButtonElement

describe('Folders to read', () => {
  it('saves every folder that is unticked, once Save is pressed', async () => {
    const saved = vi.fn(async () => {})
    render(<FoldersToRead seen="1" onSaved={saved} />)
    await screen.findByText('Leaving out Templates')
    expect(box(/^Templates/).checked).toBe(false)
    expect(button('Save folders').disabled).toBe(true)

    fireEvent.click(button('Show the folders inside Places'))
    fireEvent.click(box(/^Hidden/))
    expect(screen.getByText('Not saved yet')).toBeTruthy()
    expect(box(/^Places/).indeterminate).toBe(true)
    expect(posted).toEqual([])

    fireEvent.click(button('Save folders'))
    await waitFor(() => expect(saved).toHaveBeenCalled())
    expect(posted).toEqual([expect.objectContaining({ skip: ['Places/Hidden', 'Templates'], read: [] })])
    expect(await screen.findByText('Leaving out Places/Hidden, Templates')).toBeTruthy()
  })

  it('takes the folders inside along with one that is unticked, and undoes it', async () => {
    render(<FoldersToRead seen="1" onSaved={async () => {}} />)
    fireEvent.click(await screen.findByRole('button', { name: 'Show the folders inside Places', hidden: true }))
    fireEvent.click(box(/^Places/))
    expect(box(/^Hidden/).checked).toBe(false)
    expect(box(/^Hidden/).disabled).toBe(true)
    fireEvent.click(button('Undo changes'))
    expect(box(/^Hidden/).checked).toBe(true)
    expect(screen.getByText('Leaving out Templates')).toBeTruthy()
  })

  it('says why when it could not be saved, and keeps the ticks', async () => {
    refuse = true
    render(<FoldersToRead seen="1" onSaved={async () => {}} />)
    await screen.findByText('Leaving out Templates')
    fireEvent.click(box(/^People/))
    fireEvent.click(button('Save folders'))
    expect((await screen.findByRole('alert', { hidden: true })).textContent).toContain('The disk is full.')
    expect(box(/^People/).checked).toBe(false)
    expect(screen.getByText('Not saved yet')).toBeTruthy()
  })

  it.each([
    ['Leave them out', ['People', 'Places/Hidden', 'Templates']],
    ['Read them', ['Templates']],
  ])('asks about folders of a name left out before, and "%s" is saved at once', async (answer, skip) => {
    unsure = { because: 'left-out-elsewhere', folders: ['People', 'Places/Hidden'] }
    render(<FoldersToRead seen="1" onSaved={async () => {}} />)
    expect((await screen.findByRole('alert')).textContent).toContain('People, Places/Hidden')
    fireEvent.click(button(answer))
    await waitFor(() => expect(posted).toEqual([expect.objectContaining({ skip, read: [] })]))
    await waitFor(() => expect(screen.queryByRole('alert')).toBeNull())
  })

  it('lets the choice be saved as it stands when the old one can no longer be read', async () => {
    unsure = { because: 'record-lost', folders: [] }
    render(<FoldersToRead seen="1" onSaved={async () => {}} />)
    await screen.findByText('None until you save')
    fireEvent.click(button('Save folders'))
    await waitFor(() => expect(posted).toEqual([expect.objectContaining({ skip: ['Templates'], read: [] })]))
    expect(await screen.findByText('Leaving out Templates')).toBeTruthy()
  })

  it('reads a folder that was left out itself only when told to', async () => {
    unsure = { because: 'left-out-itself', folders: [] }
    render(<FoldersToRead seen="1" onSaved={async () => {}} />)
    await screen.findByText('None until you save')
    fireEvent.click(button('Read this folder'))
    await waitFor(() => expect(posted).toEqual([expect.objectContaining({ skip: ['Templates'], keptOut: ['Templates', '*'] })]))
  })
})
