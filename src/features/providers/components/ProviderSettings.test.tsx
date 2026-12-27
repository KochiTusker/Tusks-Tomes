// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { ProviderSettings } from './ProviderSettings'

const EMPTY = { configured: [], gemini: {}, openrouter: {}, claudeCode: {} }
let accepts: boolean
let sent: { call: string; body?: unknown }[]
beforeEach(() => {
  accepts = false
  sent = []
  vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
    sent.push({ call: `${init?.method ?? 'GET'} ${url}`, body: init?.body })
    if (String(url).endsWith('/test')) return Response.json(accepts ? { ok: true } : { ok: false, error: 'OpenRouter rejected the key (401).', rejected: true })
    if (url === '/api/providers/availability') return Response.json({})
    return Response.json(EMPTY)
  })
})
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

const saved = () => sent.filter((s) => s.call === 'PUT /api/providers/openrouter')

it('tries a typed key before keeping it, and keeps none that is refused', async () => {
  render(<ProviderSettings />)
  const add = await screen.findAllByRole('button', { name: 'Add' })
  await userEvent.click(add[0])
  const box = screen.getByLabelText('New api key')
  await userEvent.type(box, 'sk-or-mistyped')
  const save = () => screen.getByRole('button', { name: 'Save' })
  await userEvent.click(save())
  await waitFor(() => expect(sent.some((s) => s.call === 'POST /api/providers/openrouter/test')).toBe(true))
  expect(saved()).toHaveLength(0)
  expect((box as HTMLInputElement).value).toBe('sk-or-mistyped')

  accepts = true
  await userEvent.click(save())
  await waitFor(() => expect(saved()).toHaveLength(1))
})

it('keeps a key that could not be checked, rather than leaving no way to save it', async () => {
  vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
    sent.push({ call: `${init?.method ?? 'GET'} ${url}` })
    if (String(url).endsWith('/test')) return Response.json({ ok: false, error: 'fetch failed', rejected: false })
    return Response.json(url === '/api/providers/availability' ? {} : EMPTY)
  })
  render(<ProviderSettings />)
  await userEvent.click((await screen.findAllByRole('button', { name: 'Add' }))[0])
  await userEvent.type(screen.getByLabelText('New api key'), 'sk-or-offline')
  await userEvent.click(screen.getByRole('button', { name: 'Save' }))
  await waitFor(() => expect(saved()).toHaveLength(1))
})
