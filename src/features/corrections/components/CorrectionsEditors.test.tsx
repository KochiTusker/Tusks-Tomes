// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { toast } from 'sonner'
import type { GlossaryDocument } from '@shared/contracts/glossary'

vi.mock('sonner', () => ({ toast: { success: vi.fn(), warning: vi.fn(), error: vi.fn() } }))

/** Every request made, as `METHOD url body`. */
let calls: { method: string; url: string; body?: unknown }[] = []

/** A server that starts with `get` and keeps what is saved to it. */
function serve(get: () => Response) {
  const saved = new Map<string, unknown>()
  vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
    const method = init?.method ?? 'GET'
    const body = init?.body ? JSON.parse(String(init.body)) : undefined
    calls.push({ method, url, body })
    const path = url.split('?')[0]
    if (method !== 'GET') saved.set(path, body)
    return saved.has(path) ? Response.json(saved.get(path)) : get()
  })
}

const glossary = (doc: Partial<GlossaryDocument>) => () =>
  Response.json({ version: 1, safeReplacements: [], contextualHints: [], ...doc })

const puts = () => calls.filter((c) => c.method === 'PUT')
const save = () => fireEvent.click(screen.getByRole('button', { name: /^Save/ }))
const type = (field: HTMLElement, value: string) => fireEvent.change(field, { target: { value } })

beforeEach(async () => {
  calls = []
  // Each editor's document client caches, so every case needs a fresh module,
  // with the page's ports installed in it.
  vi.resetModules()
  await import('@/platform/lib/pageRunPorts')
  vi.clearAllMocks()
})

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

async function renderGlossary() {
  const { GlossaryEditor } = await import('./GlossaryEditor')
  render(<GlossaryEditor />)
  await waitFor(() => expect(screen.queryByText('Loading glossary…')).toBeNull())
}

describe('GlossaryEditor', () => {
  it('keeps a half-filled rule and hint in their place, says so, and saves them once finished', async () => {
    serve(glossary({ safeReplacements: [{ from: 'Tuskk', to: 'Tusk' }] }))
    await renderGlossary()
    fireEvent.click(screen.getByRole('button', { name: 'Add rule' }))
    fireEvent.click(screen.getByRole('button', { name: 'Add hint' }))
    type(screen.getAllByPlaceholderText('from (mistranscription)')[1], 'Valmoor')
    type(screen.getByPlaceholderText('e.g. Iz'), 'PC-Alpha')
    save()
    await waitFor(() => expect(toast.warning).toHaveBeenCalledWith(
      'Saved, except 1 rule without both words and 1 hint without a name or a note. Fill in what is missing, then Save.',
    ))
    expect(toast.success).not.toHaveBeenCalled()
    expect((puts()[0].body as GlossaryDocument).safeReplacements).toEqual([{ from: 'Tuskk', to: 'Tusk' }])
    type(screen.getAllByPlaceholderText('to (canonical)')[1], 'Vellmoor')
    type(screen.getByPlaceholderText(/REPLACE only when/), 'the bard')
    save()
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('Glossary saved.'))
    expect(puts()[1].body).toMatchObject({
      safeReplacements: [{ from: 'Tuskk' }, { from: 'Valmoor', to: 'Vellmoor' }],
      contextualHints: [{ canonical: 'PC-Alpha' }],
    })
  })

  it('still has unsaved edits after a look at another tab, until they are saved', async () => {
    serve(glossary({ safeReplacements: [{ from: 'Tuskk', to: 'Tusk' }] }))
    await renderGlossary()
    type(screen.getByPlaceholderText('to (canonical)'), 'Tuskar')
    cleanup()
    await renderGlossary()
    expect((screen.getByPlaceholderText('to (canonical)') as HTMLInputElement).value).toBe('Tuskar')
    save()
    await waitFor(() => expect(puts()).toHaveLength(1))
    expect((puts()[0].body as GlossaryDocument).safeReplacements).toEqual([{ from: 'Tuskk', to: 'Tuskar' }])
  })

  it('keeps the commas while mishears are typed, and saves the list', async () => {
    serve(glossary({ contextualHints: [{ canonical: 'Iz', commonMishears: [], notes: 'n' }] }))
    await renderGlossary()
    const field = screen.getByPlaceholderText('is, Izz, Iza') as HTMLInputElement
    for (const partial of ['Iza', 'Iza,', 'Iza, ', 'Iza, Is', 'Iza, Is,']) {
      type(field, partial)
      expect(field.value).toBe(partial)
    }
    fireEvent.blur(field)
    expect(field.value).toBe('Iza, Is')
    save()
    await waitFor(() => expect(puts()).toHaveLength(1))
    expect((puts()[0].body as GlossaryDocument).contextualHints[0].commonMishears).toEqual(['Iza', 'Is'])
  })

  it('shows the next hint\u2019s own mishears when the hint above it is removed', async () => {
    serve(glossary({
      contextualHints: [
        { canonical: 'A', commonMishears: ['a1'], notes: 'n' },
        { canonical: 'B', commonMishears: ['b1', 'b2'], notes: 'n' },
      ],
    }))
    await renderGlossary()
    type(screen.getAllByPlaceholderText('is, Izz, Iza')[0], 'a1, ')
    fireEvent.click(screen.getAllByRole('button', { name: 'Remove hint' })[0])
    expect((screen.getByPlaceholderText('is, Izz, Iza') as HTMLInputElement).value).toBe('b1, b2')
  })

  it('tells the server the user meant to remove the last rule', async () => {
    serve(glossary({ safeReplacements: [{ from: 'only', to: 'ONLY' }] }))
    await renderGlossary()
    fireEvent.click(screen.getByRole('button', { name: 'Remove rule' }))
    save()
    await waitFor(() => expect(puts()).toHaveLength(1))
    expect(puts()[0].url).toBe('/api/glossary?allowEmpty=1')
  })

  it('does so too when only a blank row is left beside it', async () => {
    serve(glossary({ safeReplacements: [{ from: 'only', to: 'ONLY' }] }))
    await renderGlossary()
    fireEvent.click(screen.getByRole('button', { name: 'Add rule' }))
    fireEvent.click(screen.getAllByRole('button', { name: 'Remove rule' })[0])
    save()
    await waitFor(() => expect(puts()).toHaveLength(1))
    expect(puts()[0].url).toBe('/api/glossary?allowEmpty=1')
  })

  it('offers nothing to edit or save when the glossary never loaded, until it has', async () => {
    serve(() => new Response('', { status: 500 }))
    await renderGlossary()
    expect(screen.getByText(/did not load/)).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Add rule' })).toBeNull()
    expect((screen.getByRole('button', { name: 'Save' }) as HTMLButtonElement).disabled).toBe(true)
    serve(glossary({ safeReplacements: [{ from: 'only', to: 'ONLY' }] }))
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
    await screen.findByRole('button', { name: 'Add rule' })
    expect(puts()).toHaveLength(0)
  })

  it('does not, when a rule is only left unfinished', async () => {
    serve(glossary({ safeReplacements: [{ from: 'only', to: 'ONLY' }] }))
    await renderGlossary()
    type(screen.getByPlaceholderText('to (canonical)'), '')
    save()
    await waitFor(() => expect(puts()).toHaveLength(1))
    expect(puts()[0].url).toBe('/api/glossary')
  })
})

describe('SpeakerEditor', () => {
  async function renderSpeakers() {
    serve(() => Response.json({ version: 1, speakers: [] }))
    const { SpeakerEditor } = await import('./SpeakerEditor')
    render(<SpeakerEditor />)
    await waitFor(() => expect(screen.queryByText('Loading speakers…')).toBeNull())
  }
  const add = () => fireEvent.click(screen.getByRole('button', { name: 'Add speaker' }))
  const fields = (label: string) => screen.getAllByLabelText(label) as HTMLInputElement[]

  it('keeps a row with names but no ID in its place, says so, and lets it be saved later', async () => {
    await renderSpeakers()
    add()
    add()
    add()
    type(fields('Character name')[0], 'PC-Beta')
    type(fields('Speaker ID')[1], 'pc-alpha')
    save()
    await waitFor(() => expect(toast.warning).toHaveBeenCalledWith(expect.stringContaining('no Speaker ID')))
    expect(toast.success).not.toHaveBeenCalled()
    // The untouched third row goes, as before.
    expect(fields('Speaker ID').map((f) => f.value)).toEqual(['', 'pc-alpha'])
    expect(fields('Character name')[0].value).toBe('PC-Beta')

    type(fields('Speaker ID')[0], 'pc-beta')
    save()
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('Speakers saved.'))
    expect(puts()[1].body).toMatchObject({ speakers: [{ discordUserId: 'pc-beta' }, { discordUserId: 'pc-alpha' }] })
  })
  it('still has unsaved edits after a look at another tab', async () => {
    await renderSpeakers()
    add()
    type(fields('Character name')[0], 'PC-Beta')
    cleanup()
    const { SpeakerEditor } = await import('./SpeakerEditor')
    render(<SpeakerEditor />)
    await waitFor(() => expect(fields('Character name')[0].value).toBe('PC-Beta'))
    expect((screen.getByRole('button', { name: /^Save/ }) as HTMLButtonElement).disabled).toBe(false)
  })
})
