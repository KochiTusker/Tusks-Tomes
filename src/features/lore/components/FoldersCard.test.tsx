/** @vitest-environment jsdom */
// What the Folders card tells the owner about the two folders: the line that
// says they may be one folder, the gentle warning when the Output folder sits
// inside the Input folder, and the Docker wording (the owner's own folder, no
// Change… that could not remount anything).

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import type { InputFolderStatus } from '@shared/contracts/inputFolder'

const state = vi.hoisted(() => ({
  input: null as unknown,
  output: null as unknown,
  pickOutput: vi.fn(async (): Promise<unknown> => ({ ok: false, reason: 'cancelled' })),
  setInput: vi.fn(async (_path: string, _ask?: unknown): Promise<unknown> => null),
  refresh: null as null | ((ask: (c: unknown) => Promise<boolean>) => Promise<unknown>),
  look: null as unknown,
  problems: undefined as undefined | Array<{ relPath: string; problem: 'damaged' }>,
  reloadDocuments: vi.fn(async (): Promise<void> => undefined),
  toastError: vi.fn(),
  toastInfo: vi.fn(),
  toastSuccess: vi.fn(),
  toastWarning: vi.fn(),
  pickInput: vi.fn(async (_deps?: unknown): Promise<unknown> => ({ ok: false, reason: 'cancelled' })),
  rememberedFolder: vi.fn(async (): Promise<unknown> => ({ name: 'Vault-Alpha' })),
  allowReading: vi.fn(async (): Promise<boolean> => true),
  syncFolder: vi.fn(async (_folder?: unknown): Promise<unknown> => null),
}))

vi.mock('sonner', () => ({
  toast: {
    dismiss: () => {},
    error: (...args: unknown[]) => state.toastError(...args),
    info: (...args: unknown[]) => state.toastInfo(...args),
    success: (...args: unknown[]) => state.toastSuccess(...args),
    warning: (...args: unknown[]) => state.toastWarning(...args),
  },
}))
vi.mock('@/features/lore/lib/browserFolder', () => ({
  allowReading: () => state.allowReading(),
  chooseFolderInBrowser: async () => null,
  confirmDifferent: () => false,
  isFolderGone: (err: Error) => err.name === 'NotFoundError',
  lookAtFolder: async () => state.look,
  pickInputFolder: (deps?: unknown) => state.pickInput(deps),
  rememberedFolder: () => state.rememberedFolder(),
  syncFolderToTomes: () => state.syncFolder(),
}))
vi.mock('@/features/lore/lib/inputFolder', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/features/lore/lib/inputFolder')>()
  return {
    ...actual,
    getInputFolder: async () => state.input,
    refreshInputFolder: async (ask: (c: unknown) => Promise<boolean>) => (state.refresh ? state.refresh(ask) : state.input),
    setInputFolder: (p: string, _campaign?: string, ask?: unknown) => (ask ? state.setInput(p, ask) : state.setInput(p)),
  }
})
vi.mock('@/features/lore/lib/lore', () => ({
  getLoreStatus: async () => state.output,
  chooseLoreLocation: async () => state.output,
  pickLoreLocation: () => state.pickOutput(),
}))
vi.mock('@/features/lore/hooks/useLoreDocuments', () => ({
  NOTES_FOLDER_EVENT: 'notes-folder',
  followInputFolder: () => {},
  refreshLoreDocuments: () => state.reloadDocuments(),
  useLoreDocuments: () => ({ problems: state.problems }),
}))

const { FoldersCard } = await import('./FoldersCard')

const input = (extra: Partial<InputFolderStatus> = {}): InputFolderStatus => ({
  set: true,
  path: '/notes/Vault-Alpha',
  name: 'Vault-Alpha',
  missing: false,
  kind: 'folder',
  browserCopy: false,
  count: 3,
  counting: false,
  mapBuiltAt: null,
  readAt: null,
  changes: null,
  outputInsideInput: false,
  outputHostLabel: '',
  inputHostLabel: '',
  mountNotInUse: null,
  ...extra,
})

beforeEach(() => {
  state.output = { found: true, loreRoot: '/tomes/Tusks-Lore', writable: true, sessionsCount: 2, source: 'env' }
})
afterEach(() => {
  cleanup()
  state.refresh = null
  state.look = null
  state.reloadDocuments.mockImplementation(async () => undefined)
  state.pickOutput.mockImplementation(async () => ({ ok: false, reason: 'cancelled' }))
  state.toastError.mockClear()
  state.toastInfo.mockClear()
  state.toastSuccess.mockClear()
  state.toastWarning.mockClear()
  state.pickInput.mockReset()
  state.pickInput.mockImplementation(async () => ({ ok: false, reason: 'cancelled' }))
  state.syncFolder.mockReset()
  state.syncFolder.mockImplementation(async () => null)
})

describe('FoldersCard', () => {
  it('says the two folders may be the same, and shows no warning when they are apart', async () => {
    state.input = input()
    render(<FoldersCard />)
    expect(await screen.findByText("Input and Output can be the same folder, but don't have to be.")).toBeTruthy()
    expect(screen.queryByText(/is inside your Input folder/)).toBeNull()
    expect(screen.getAllByRole('button', { name: 'Change…' })).toHaveLength(2)
  })

  it('warns, without blocking, when new chronicles would be read back as lore', async () => {
    state.input = input({ outputInsideInput: true })
    render(<FoldersCard />)
    expect(
      await screen.findByText('Your Output folder is inside your Input folder, so new chronicles will also be read as lore.'),
    ).toBeTruthy()
    expect((screen.getByRole('button', { name: /Refresh/ }) as HTMLButtonElement).disabled).toBe(false)
  })

  it("in Docker shows the folder on the owner's computer, points to the Output folder launcher, and shows no Change… for it", async () => {
    state.input = input({ browserCopy: true, outputHostLabel: 'D:/Campaign/Tusks-Lore' })
    render(<FoldersCard />)
    await waitFor(() => expect(screen.getByText('D:/Campaign/Tusks-Lore', { selector: 'code' })).toBeTruthy())
    // The path is shown once, in the box; the sentence points at the launcher.
    expect(screen.getAllByText(/D:\/Campaign\/Tusks-Lore/)).toHaveLength(1)
    const outputRegion = screen.getByRole('region', { name: 'Output folder' })
    expect(outputRegion.textContent).toContain('In Docker, Tomes saves to the folder shown above.')
    expect(outputRegion.textContent).toContain('Choose-Output-Folder.bat')
    expect(outputRegion.textContent).toContain('Choose Output Folder.command')
    expect(outputRegion.textContent).toContain('./tomes.sh choose-output')
    expect(screen.queryByText('/tomes/Tusks-Lore', { selector: 'code' })).toBeNull()
    expect(outputRegion.textContent).not.toContain('This folder was set when Tomes was started')
    expect(screen.getAllByRole('button', { name: 'Change…' })).toHaveLength(1)
  })

  it('shows a folder still being counted at once, then its count when asked again', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    try {
      state.input = input({ kind: 'obsidian-vault', count: null, counting: true, inputHostLabel: 'D:/Campaign/Notes' })
      render(<FoldersCard />)
      await waitFor(() => expect(screen.getByText('D:/Campaign/Notes', { selector: 'code' })).toBeTruthy())
      expect(screen.getByText(/counting notes…/)).toBeTruthy()
      state.input = input({ kind: 'obsidian-vault', count: 1301, counting: false, inputHostLabel: 'D:/Campaign/Notes' })
      await vi.advanceTimersByTimeAsync(3_000)
      await waitFor(() => expect(screen.getByText(/1,301 notes/)).toBeTruthy())
      expect(screen.queryByText(/counting notes…/)).toBeNull()
    } finally {
      vi.useRealTimers()
    }
  })

  it("shows the mounted Input folder by its place on the owner's computer", async () => {
    state.input = input({ path: '/tomes/obsidian-vault', name: 'obsidian-vault', inputHostLabel: 'D:/Campaign/Notes' })
    render(<FoldersCard />)
    await waitFor(() => expect(screen.getByText('D:/Campaign/Notes', { selector: 'code' })).toBeTruthy())
    expect(screen.queryByText('/tomes/obsidian-vault', { selector: 'code' })).toBeNull()
  })

  it('names no environment variable when the Output folder was fixed at start-up', async () => {
    state.input = input()
    state.output = { found: true, loreRoot: '/data/Tusks-Lore', source: 'env', sessionsCount: 0, writable: true }
    const { container } = render(<FoldersCard />)
    await screen.findByText('/data/Tusks-Lore', { selector: 'code' })
    expect(container.textContent).toContain('set when Tomes was started')
    expect(container.textContent).not.toContain('TUSKS_LORE_DIR')
  })

  it('has no Output folder to choose when everything stays inside Docker, and offers to read notes in place', async () => {
    state.input = input({ set: false, path: '', name: '', kind: null, count: null })
    const inside = { copyFolder: '', notesFolder: '', outputFolder: '', savedFolder: '', startLine: 'docker compose up' }
    state.output = { found: true, loreRoot: '/tomes/Tusks-Lore', source: 'env', writable: true, inside }
    const { unmount } = render(<FoldersCard />)
    const outputRegion = await screen.findByRole('region', { name: 'Output folder' })
    await within(outputRegion).findByText('Inside Docker', { selector: 'code' })
    expect(within(outputRegion).queryByRole('button', { name: 'Change…' })).toBeNull()
    expect(outputRegion.textContent).toContain('It is safest to keep a second copy in a folder too')
    fireEvent.change(screen.getByLabelText('Folder your notes are in'), { target: { value: '/notes/Vault-Alpha' } })
    expect(screen.getByText(/^TOMES_OBSIDIAN_VAULT='\/notes\/Vault-Alpha' .*docker compose up$/)).toBeTruthy()
    unmount()
    state.output = { found: true, loreRoot: '/tomes/Tusks-Lore', source: 'env', writable: true, inside: { ...inside, copyFolder: '/copies', notesFolder: '/notes' } }
    render(<FoldersCard />)
    expect(await screen.findByText('/copies')).toBeTruthy()
    expect(screen.queryByText('Read my notes where they are, without a copy')).toBeNull()
  })

  it('stops using the Input folder, and offers that only while one is set', async () => {
    state.input = input()
    state.setInput.mockImplementation(async () => {
      state.input = input({ set: false, path: '', name: '', kind: null, count: null })
      return state.input
    })
    render(<FoldersCard />)
    fireEvent.click(await screen.findByRole('button', { name: 'Stop using this folder' }))
    await waitFor(() => expect(state.setInput).toHaveBeenCalledWith(''))
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Stop using this folder' })).toBeNull())
    expect(screen.getByText('Not chosen', { selector: 'code' })).toBeTruthy()
    expect(screen.getByText('No Input folder chosen. Tomes reads the documents in your Output folder.')).toBeTruthy()
  })

  it('goes back to the folder Tomes was started with, and offers that only while it is not read', async () => {
    const mount = { path: '/tomes/obsidian-vault', label: 'D:/Campaign/Notes' }
    state.input = input({ browserCopy: true, mountNotInUse: mount })
    state.setInput.mockImplementation(async () => input({ path: mount.path, inputHostLabel: mount.label }))
    render(<FoldersCard />)
    fireEvent.click(await screen.findByRole('button', { name: 'Read that folder' }))
    await waitFor(() => expect(state.setInput).toHaveBeenCalledWith(mount.path, expect.any(Function)))
    await waitFor(() => expect(screen.getByText(mount.label, { selector: 'code' })).toBeTruthy())
    expect(screen.queryByRole('button', { name: 'Read that folder' })).toBeNull()
  })

  it('has nothing to stop when no Input folder is chosen', async () => {
    state.input = input({ set: false, path: '', name: '', kind: null, count: null })
    render(<FoldersCard />)
    await screen.findByText('Not chosen', { selector: 'code' })
    expect(screen.queryByRole('button', { name: 'Stop using this folder' })).toBeNull()
  })

  it('ends Refresh when the folder is read, without waiting for the documents to reload', async () => {
    state.input = input()
    let finishReload: () => void = () => undefined
    state.reloadDocuments.mockImplementation(() => new Promise<void>((resolve) => { finishReload = resolve }))
    state.reloadDocuments.mockClear()
    render(<FoldersCard />)
    fireEvent.click(await screen.findByRole('button', { name: /^Refresh$/ }))
    await waitFor(() => expect(state.reloadDocuments).toHaveBeenCalledTimes(1))
    // The reload is still pending, yet the button is back.
    await waitFor(() => expect(screen.getByRole('button', { name: /Refresh/ }).getAttribute('aria-busy')).toBe('false'))
    expect(screen.queryByText('Refreshing…')).toBeNull()
    finishReload()
  })

  it('shows the Docker hint detail when Output folder pick is unavailable', async () => {
    const dockerHint =
      'In Docker, Tomes saves to the folder mounted at /tomes/Tusks-Lore. To use another folder, run Choose-Output-Folder.bat on Windows, ' +
      'Choose Output Folder.command on a Mac, or ./tomes.sh choose-output on Linux ' +
      '(which sets TOMES_LORE_DIR in .env and restarts Tomes). ' +
      'Tomes can only save into that folder, so a folder inside Docker alone is refused.'
    state.input = input({ outputHostLabel: '' })
    state.pickOutput.mockResolvedValue({ ok: false, reason: 'unavailable', detail: dockerHint })
    render(<FoldersCard />)
    const outputRegion = await screen.findByRole('region', { name: 'Output folder' })
    fireEvent.click(within(outputRegion).getByRole('button', { name: 'Change…' }))
    await waitFor(() => expect(state.toastError).toHaveBeenCalledWith(dockerHint))
  })

  it('falls back to the generic toast when Output folder pick is unavailable without detail', async () => {
    state.input = input({ outputHostLabel: '' })
    state.pickOutput.mockResolvedValue({ ok: false, reason: 'unavailable' })
    render(<FoldersCard />)
    const outputRegion = await screen.findByRole('region', { name: 'Output folder' })
    fireEvent.click(within(outputRegion).getByRole('button', { name: 'Change…' }))
    await waitFor(() =>
      expect(state.toastError).toHaveBeenCalledWith(
        "Tomes can't open a folder window here. Set the folder when you start Tomes (see Help, Configuration), then restart.",
      ),
    )
  })

  it('passes progress and unavailable handler on Input change, and warns when notes are skipped', async () => {
    state.input = input({ browserCopy: true, name: 'Vault-Alpha' })
    state.setInput.mockResolvedValue(state.input)
    state.pickInput.mockImplementation(async (deps: unknown) => {
      const d = deps as { onProgress?: unknown; onUnavailable?: (msg: string) => void }
      expect(typeof d?.onProgress).toBe('function')
      d?.onUnavailable?.('Run Choose-Obsidian-Vault.bat')
      return { ok: true, path: '/copy/Vault-Alpha', name: 'Vault-Alpha', browserCopy: true, skipped: 2 }
    })
    render(<FoldersCard />)
    const inputRegion = await screen.findByRole('region', { name: 'Input folder' })
    fireEvent.click(within(inputRegion).getByRole('button', { name: 'Change…' }))
    await waitFor(() => expect(state.toastInfo).toHaveBeenCalledWith('Run Choose-Obsidian-Vault.bat', { id: 'folder-window', duration: 30_000 }))
    await waitFor(() => expect(state.toastWarning).toHaveBeenCalledWith('2 notes left out (past the limits).'))
  })

  it('warns when notes are skipped on browser-copy Refresh', async () => {
    state.input = input({ browserCopy: true, name: 'Vault-Alpha' })
    state.syncFolder.mockResolvedValue({ status: state.input, changes: null, skipped: 1 })
    render(<FoldersCard />)
    fireEvent.click(await screen.findByRole('button', { name: /^Refresh$/ }))
    await waitFor(() => expect(state.toastWarning).toHaveBeenCalledWith('1 note left out (past the limits).'))
  })

  const changes = (extra = {}) => ({ sameFolder: true, added: 0, changed: 0, removed: 0, before: 20, kept: 20, now: 20, different: false, ...extra })
  const lastRead = { readAt: new Date().toISOString() }

  it('keeps Refresh inside the Input folder, with when it was read and what a press found', async () => {
    state.input = input({ ...lastRead, changes: changes({ added: 2, removed: 1 }) })
    state.refresh = async () => input({ ...lastRead, changes: changes(), read: changes({ added: 2, removed: 1 }) } as never)
    render(<FoldersCard />)
    const region = within(await screen.findByRole('region', { name: 'Input folder' }))
    await region.findByText(/Your notes have changed since Tomes last read them: 2 added, 1 removed\. A chronicle Tomes writes in the background uses them/)
    expect(region.getByText('Last read just now.')).toBeTruthy()
    fireEvent.click(region.getByRole('button', { name: 'Read them again' }))
    await region.findByText('Last read just now: 2 added, 1 removed.')
    expect(region.queryByText(/have changed since/)).toBeNull()
    state.refresh = async () => input({ ...lastRead, changes: changes(), read: changes() } as never)
    fireEvent.click(region.getByRole('button', { name: /^Refresh$/ }))
    await region.findByText('Last read just now: nothing had changed.')
  })

  it('says a missing folder is missing, and asks where it is now', async () => {
    state.input = input({ ...lastRead, missing: true, kind: null, count: null })
    render(<FoldersCard />)
    const alert = await screen.findByRole('alert')
    expect(alert.textContent).toContain("Can't find your notes folder.")
    expect(alert.textContent).toContain('Nothing has been deleted.')
    fireEvent.click(within(alert).getByRole('button', { name: 'Show where it is now' }))
    await waitFor(() => expect(state.pickInput).toHaveBeenCalledTimes(1))
  })

  it('says so when the browser can no longer find the folder it read, and keeps its notes', async () => {
    state.input = input({ browserCopy: true })
    state.syncFolder.mockRejectedValue(Object.assign(new Error('gone'), { name: 'NotFoundError' }))
    render(<FoldersCard />)
    fireEvent.click(await screen.findByRole('button', { name: /^Refresh$/ }))
    expect((await screen.findByRole('alert')).textContent).toContain('Tomes still has the notes it read before, and uses those.')
    expect(state.toastError).not.toHaveBeenCalled()
  })

  it("says so when Tomes' own copy is not there any more, whatever the browser can see", async () => {
    state.input = input({ browserCopy: true, missing: true, kind: null, count: null })
    state.look = { state: 'read', changes: changes({ added: 200, before: 0 }) }
    render(<FoldersCard />)
    const alert = await screen.findByRole('alert')
    expect(alert.textContent).toContain('new chronicles are written without these notes')
    expect(screen.queryByText(/have changed since/)).toBeNull()
  })

  it('answers no, and says so, when the page is left before the folder was compared', async () => {
    state.input = input()
    state.pickInput.mockImplementation(async () => ({ ok: true, path: '/notes/Vault-Beta' }))
    let compared: () => void = () => undefined
    let answer: Promise<boolean> | undefined
    state.setInput.mockImplementation(async (_path, ask) => {
      await new Promise<void>((resolve) => { compared = resolve })
      answer = (ask as (c: unknown) => Promise<boolean>)(changes({ sameFolder: false, kept: 0, different: true }))
      await answer
      return null
    })
    const { unmount } = render(<FoldersCard />)
    const region = within(await screen.findByRole('region', { name: 'Input folder' }))
    fireEvent.click(region.getByRole('button', { name: 'Change…' }))
    await waitFor(() => expect(state.setInput).toHaveBeenCalled())
    unmount()
    compared()
    await waitFor(() => expect(answer).toBeDefined())
    expect(await answer).toBe(false)
    expect(state.toastWarning).toHaveBeenCalledWith(expect.stringContaining('nothing was changed'))
  })

  it('says a folder with nothing to read in it holds none, not that all is well', async () => {
    state.input = input({ count: 0 })
    state.pickInput.mockResolvedValue({ ok: true, path: '/notes/Vault-Alpha' })
    state.setInput.mockResolvedValue(state.input)
    render(<FoldersCard />)
    const region = within(await screen.findByRole('region', { name: 'Input folder' }))
    fireEvent.click(region.getByRole('button', { name: 'Change…' }))
    await waitFor(() => expect(state.toastWarning).toHaveBeenCalledWith(expect.stringContaining('nothing to read: Tomes reads')))
    expect(state.toastSuccess).not.toHaveBeenCalled()
  })

  it("shows the open campaign's own folder and its count, on the owner's disk in Docker", async () => {
    state.output = { found: true, loreRoot: '/data/lore', sessionsCount: 0, writable: true, source: 'env', campaign: { path: '/data/lore/PC-Beta', within: 'PC-Beta', sessionsCount: 3 } }
    state.input = input({ outputHostLabel: 'C:\\Lore' })
    render(<FoldersCard campaign="PC-Beta" />)
    const region = within(await screen.findByRole('region', { name: 'Output folder' }))
    expect(await region.findByText('C:\\Lore\\PC-Beta')).toBeTruthy()
    expect(region.getByText(/3 Word files/)).toBeTruthy()
  })

  it('says when the browser needs permission, or the folder chosen again', async () => {
    state.input = input({ browserCopy: true, ...lastRead })
    state.look = { state: 'ask' }
    const { unmount } = render(<FoldersCard />)
    await screen.findByText(/your browser needs your permission again: press Refresh, then Allow/)
    unmount()
    state.look = { state: 'choose' }
    render(<FoldersCard />)
    await screen.findByText(/choose the folder again: this browser does not remember it/)
  })

  it('asks before a very different folder is used, naming the campaign, with every way out', async () => {
    const different = changes({ sameFolder: false, kept: 1, different: true })
    const answers: boolean[] = []
    state.input = input()
    state.pickInput.mockImplementation(async () => ({ ok: true, path: '/notes/Vault-Beta' }))
    state.setInput.mockImplementation(async (_path, ask) => {
      const yes = await (ask as (c: unknown) => Promise<boolean>)(different)
      answers.push(yes)
      return yes ? input({ path: '/notes/Vault-Beta', name: 'Vault-Beta' }) : null
    })
    const other = vi.fn()
    render(<FoldersCard campaign="Campaign-Alpha" onOtherCampaign={other} />)
    const region = within(await screen.findByRole('region', { name: 'Input folder' }))
    const change = () => fireEvent.click(region.getByRole('button', { name: 'Change…' }))
    const answer = async (name: string) => fireEvent.click(within(await region.findByRole('alert')).getByRole('button', { name }))
    await region.findByText('/notes/Vault-Alpha')

    change()
    expect((await region.findByRole('alert')).textContent).toContain(
      'This folder looks very different from the notes you had for Campaign-Alpha: only 1 of 20 notes are the same.',
    )
    await answer('Keep what I had')
    await waitFor(() => expect(region.queryByRole('alert')).toBeNull())
    expect(region.getByText('/notes/Vault-Alpha')).toBeTruthy()
    await waitFor(() => expect(region.getByRole('button', { name: /^Refresh$/ })).toBeTruthy())
    change()
    await answer('Add it as a separate campaign')
    expect(other).toHaveBeenCalledTimes(1)
    await waitFor(() => expect(region.getByRole('button', { name: /^Refresh$/ })).toBeTruthy())
    change()
    await answer('Choose another folder')
    await waitFor(() => expect(state.pickInput).toHaveBeenCalledTimes(4))
    await answer('Use it for Campaign-Alpha')
    await region.findByText('/notes/Vault-Beta')
    expect(answers).toEqual([false, false, false, true])
  })

  it('names each lore file that could not be read, and says why', async () => {
    state.problems = [{ relPath: 'Torn-Map.pdf', problem: 'damaged' }]
    render(<FoldersCard />)
    const warning = await screen.findByRole('alert')
    expect(warning.textContent).toContain("1 file couldn't be read")
    expect(warning.textContent).toContain('Torn-Map.pdf: The file looks damaged')
    state.problems = undefined
  })
})
