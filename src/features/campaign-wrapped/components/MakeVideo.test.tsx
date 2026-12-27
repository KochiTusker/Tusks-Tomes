// @vitest-environment jsdom
//
// Making a video, as the user does. The browser that draws and the server that
// joins are stood in for; the drawing is in the browser journey.

import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { SMALL_VIDEO_BYTES, type WrappedVideo } from '@shared/contracts/wrappedVideo'
import { inventedWrapped } from '@shared/wrapped/invented.fixture'
import { storyOf, tell } from '@shared/wrapped/tell'
import type { Shot } from '../lib/film'

const drawing = vi.hoisted(() => ({ cards: (async () => {}) as (send: (n: number) => Promise<void>, signal: AbortSignal, shots: readonly { at: number }[]) => Promise<void> }))
vi.mock('../lib/drawCards', () => ({
  drawCards: (shots: readonly Shot[], _shape: string, signal: AbortSignal, send: (n: number, pictures: Blob) => Promise<void>) => drawing.cards((n) => send(n, new Blob(['x'])), signal, shots),
}))
import { MakeVideo } from './MakeVideo'

const made = inventedWrapped(6, {}, { id: 'made-1' })
let asked: string[]
let held: WrappedVideo[]
let refusesSong: boolean
const close = vi.fn()
const video = (more: Partial<WrappedVideo> = {}): WrappedVideo => ({ id: 'v1', shape: 'wide', state: 'ready', joined: 1, bytes: 14_200_000, seconds: 95, ...more })

beforeEach(() => {
  asked = []
  held = []
  refusesSong = false
  drawing.cards = async (send, _signal, shots) => {
    for (const n of shots.keys()) await send(n)
  }
  vi.stubGlobal('URL', Object.assign(URL, { createObjectURL: () => 'blob:song', revokeObjectURL: () => {} }))
  vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => {})
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
    const what = `${init?.method ?? 'GET'} ${url.replace('/api/campaign-wrapped', '')}`
    asked.push(what)
    const json = (v: unknown, status = 200) => new Response(JSON.stringify(v), { status, headers: { 'Content-Type': 'application/json' } })
    if (what === 'GET /made/made-1') return json(made)
    if (what === 'GET /videos?made=made-1') return json({ videos: held })
    if (what === 'POST /videos') return json((held = [video({ state: 'drawing', shape: JSON.parse(String(init!.body)).shape })])[0])
    if (what.endsWith('/join')) return json((held = [video({ shape: held[0].shape })])[0])
    if (what.includes('/song') && refusesSong) return json({ error: "Tomes can't read that song." }, 400)
    return json(held[0] ?? {})
  }))
})
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  close.mockClear()
})

const open = () => render(<MakeVideo made={made} story={storyOf(tell(made), false)} close={close} />)
const button = (name: string) => screen.getByRole<HTMLButtonElement>('button', { name })
const pickSong = () => fireEvent.change(screen.getByLabelText('An MP3 from this computer'), { target: { files: [new File(['la'], 'ours.mp3', { type: 'audio/mpeg' })] } })

it('has the user’s own song as the first choice, and starts it where they say', async () => {
  open()
  expect(screen.getByRole<HTMLInputElement>('radio', { name: 'Your own song' }).checked).toBe(true)
  expect(button('Make the video').disabled).toBe(true)
  pickSong()
  const player = await screen.findByLabelText<HTMLAudioElement>('Listen to ours.mp3')
  Object.defineProperty(player, 'currentTime', { value: 72.9 })
  fireEvent.click(button('Start the song here'))
  screen.getByText('In the video it starts at 1:12.')
  fireEvent.click(button('Make the video'))
  const result = await screen.findByRole('region', { name: 'Your wide video' })
  expect(asked).toContain('PUT /videos/v1/song?from=72')
  expect(asked.filter((a) => a.startsWith('PUT /videos/v1/cards/')).length).toBeGreaterThan(5)
  expect(result.textContent).toContain('1:35 long, 14.2 MB.')
  expect(result.textContent).not.toContain('Discord')
  expect(screen.getByRole<HTMLAnchorElement>('link', { name: 'Save the video' }).download).toBe('Harbour Run, Sessions 1 to 6 (wide).mp4')
})

it('makes a tall one without music', async () => {
  open()
  fireEvent.click(screen.getByRole('radio', { name: 'Tall, for a phone' }))
  fireEvent.click(screen.getByRole('radio', { name: 'No music' }))
  fireEvent.click(button('Make the video'))
  await screen.findByRole('region', { name: 'Your phone video' })
  expect(asked.join()).not.toContain('/song')
})

it('says a song is no good, from the browser and from the server, and makes nothing', async () => {
  open()
  pickSong()
  fireEvent.error(await screen.findByLabelText('Listen to ours.mp3'))
  screen.getByText(/This browser can't play that file/)
  expect(button('Make the video').disabled).toBe(true)
  pickSong()
  refusesSong = true
  await screen.findByLabelText('Listen to ours.mp3')
  fireEvent.click(button('Make the video'))
  await screen.findByText("No video was made: Tomes can't read that song.")
  expect(asked.join()).not.toMatch(/\/join|\/cards/)
  expect(asked).toContain('DELETE /videos/v1')
})

it('is not closed by a stray key while it draws, and Stop throws it away', async () => {
  drawing.cards = (_send, signal) => new Promise((_, reject) => signal.addEventListener('abort', () => reject(new Error('stopped'))))
  open()
  fireEvent.click(screen.getByRole('radio', { name: 'No music' }))
  fireEvent.click(button('Make the video'))
  await screen.findByText(/^Drawing card 1 of/)
  fireEvent.keyDown(document.activeElement ?? document.body, { key: 'Escape' })
  expect(close).not.toHaveBeenCalled()
  fireEvent.click(button('Stop'))
  await waitFor(() => expect(asked).toContain('DELETE /videos/v1'))
  expect(button('Make the video').disabled).toBe(false)
  expect(screen.queryByRole('alert')).toBeNull()
})

it('stops when its window is closed', async () => {
  drawing.cards = (_send, signal) => new Promise((_, reject) => signal.addEventListener('abort', () => reject(new Error('stopped'))))
  open()
  fireEvent.click(screen.getByRole('radio', { name: 'No music' }))
  fireEvent.click(button('Make the video'))
  await screen.findByText(/^Drawing card 1 of/)
  fireEvent.click(button('Close'))
  expect(close).toHaveBeenCalled()
})

it('has Stop at hand, and is as it was when the browser brings the page back', async () => {
  drawing.cards = (_send, signal) => new Promise((_, reject) => signal.addEventListener('abort', () => reject(new Error('stopped'))))
  open()
  fireEvent.click(screen.getByRole('radio', { name: 'No music' }))
  fireEvent.click(button('Make the video'))
  await screen.findByText(/^Drawing card 1 of/)
  expect(document.activeElement).toBe(button('Stop'))
  act(() => void window.dispatchEvent(new Event('pagehide')))
  expect(asked).toContain('DELETE /videos/v1')
  expect(screen.queryByText(/^Drawing card/)).toBeNull()
})

it('says that one could not be joined while nobody looked', async () => {
  held = [video({ state: 'failed' })]
  open()
  await screen.findByText(/No video was made: Tomes could not join the cards/)
})

it('shows one that was made before, and says when it is too large to send', async () => {
  held = [video({ bytes: SMALL_VIDEO_BYTES + 1 })]
  open()
  expect((await screen.findByRole('region', { name: 'Your wide video' })).textContent).toContain('too large to send on a free Discord account')
})
