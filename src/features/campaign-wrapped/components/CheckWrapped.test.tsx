// @vitest-environment jsdom
//
// Making a Wrapped, looking it over and playing it, as the user does. The
// server is an in-memory copy that tells the cards with the real code.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import type { ListChange } from '@shared/contracts/campaignTally'
import type { MadeChange, MadeWrapped } from '@shared/contracts/madeWrapped'
import { inventedTally, inventedWrapped } from '@shared/wrapped/invented.fixture'
import { cardsToWord } from '@shared/engine/pipeline/wordCards'
import { storyOf, tell } from '@shared/wrapped/tell'

const toasts = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn(), message: vi.fn() }))
vi.mock('sonner', () => ({ toast: toasts }))
vi.mock('../lib/readingCost', () => ({ readingCost: async (_l: number, _w: string, other?: { provider: string }) => ({ ready: true, said: other ? `It costs about $0.01 on ${other.provider}.` : 'It uses your Claude plan.' }) }))
const OPTIONS = [{ id: 'claude-code', provider: 'claudeCode', label: 'Claude Code' }, { id: 'gemini-paid', provider: 'gemini', geminiTier: 'paid', label: 'Google Gemini' }, { id: 'openrouter', provider: 'openrouter', label: 'OpenRouter' }]
vi.mock('@/features/providers', async (real) => ({ ...(await real<object>()), fetchConfiguredCloudKeyOptions: async () => OPTIONS, getOpenRouterCatalogue: async () => ({ models: [] }) }))
vi.mock('@/features/routing', async (real) => ({ ...(await real<object>()), autoResolveSession: async () => ({ phases: { phase4: { cloudProvider: 'claudeCode' } } }), sessionOn: async () => ({ phases: { phase4: { model: 'a/model' } } }) }))
import { GROUNDS } from '../lib/grounds'
import { CardFace } from './CardFace'
import { CampaignWrapped } from './CampaignWrapped'

const SESSIONS = 12
let made: MadeWrapped | null
let changes: (MadeChange | ListChange)[]
let listFails: boolean
let wordsFail: boolean
let wording: (body: { other?: object }) => Promise<object>
beforeEach(() => {
  made = null
  changes = []
  listFails = false
  wordsFail = false
  wording = async () => ({ worded: 0, asked: 9, spentUsd: 0 })
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
    const body = init?.body ? JSON.parse(String(init.body)) : null
    const json = (v: unknown, status = 200) => new Response(JSON.stringify(v), { status, headers: { 'Content-Type': 'application/json' } })
    if (url === '/api/settings') return json({ campaignWrapped: true })
    if (url === '/api/campaign-wrapped/reading') return json({ reading: null })
    if (url.startsWith('/api/campaign-wrapped/made?')) {
      if (init?.method !== 'POST') return json({ made: made ? [{ id: made.id, covers: made.covers, madeAt: made.madeAt }] : [] })
      const never = changes.flatMap((c) => (c.kind === 'never' ? c.topics : []))
      return json((made = inventedWrapped(SESSIONS, { list: { never } })))
    }
    if (url === '/api/campaign-wrapped/made/made-1/words') return json({ made, ...(await wording(body)) })
    if (url === '/api/campaign-wrapped/made/made-1') {
      if (init?.method === 'DELETE') made = null
      if (init?.method === 'PUT') {
        const change = body as MadeChange
        if (wordsFail && change.kind === 'words') return json({ error: 'the disk is full' }, 500)
        changes.push(change)
        if (change.kind === 'show') made = { ...made!, show: { ...made!.show, [change.card]: change.on } }
        if (change.kind === 'piece') made = { ...made!, dropped: { [change.card]: change.on ? [] : [change.piece] } }
        if (change.kind === 'tone') made = { ...made!, tone: change.tone }
        if (change.kind === 'out') made = { ...made!, out: change.out ? [change.hero] : [] }
        if (change.kind === 'words') made = { ...made!, words: { cheeky: change.words ? { [change.card]: { ...change.words, by: 'you' } } : {} } }
      }
      return json(made ?? { ok: true })
    }
    if (url.startsWith('/api/campaign-wrapped/list?')) {
      if (listFails) return json({ error: 'the disk is full' }, 500)
      changes.push(body)
    }
    return json({ campaigns: [{ name: 'Harbour Run', sessions: SESSIONS }], tally: inventedTally(SESSIONS).tally })
  }))
})
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  vi.clearAllMocks()
})

const press = (name: string | RegExp) => fireEvent.click(screen.getByRole('button', { name }))
async function make() {
  render(<CampaignWrapped />)
  fireEvent.click(await screen.findByRole('button', { name: `Make a Wrapped of ${SESSIONS} sessions` }))
  await screen.findByText('Harbour Run, sessions 1 to 12')
}
const seen = () => screen.getByRole('region', { name: 'What players will see' })
const story = () => within(screen.getByRole('dialog'))

describe('making one', () => {
  it('makes none when what was typed there could not be saved, and shows what counts', async () => {
    listFails = true
    render(<CampaignWrapped />)
    const box = await screen.findByLabelText<HTMLInputElement>(/Never joke about/)
    fireEvent.change(box, { target: { value: 'goose' } })
    fireEvent.blur(box)
    press(`Make a Wrapped of ${SESSIONS} sessions`)
    await waitFor(() => expect(box.value).toBe(''))
    await screen.findByRole('button', { name: `Make a Wrapped of ${SESSIONS} sessions` })
    expect(toasts.error).toHaveBeenCalledWith(expect.stringContaining('the disk is full'))
    expect(made).toBeNull()
  })

  it('leaves out what was typed under Never joke about, also when the button is pressed straight after', async () => {
    render(<CampaignWrapped />)
    const box = await screen.findByLabelText(/Never joke about/)
    fireEvent.change(box, { target: { value: 'goose; , crate' } })
    fireEvent.blur(box)
    press(`Make a Wrapped of ${SESSIONS} sessions`)
    await screen.findByText('Harbour Run, sessions 1 to 12')
    expect(changes).toEqual([{ kind: 'never', topics: ['goose', 'crate'] }])
    expect(seen().textContent).not.toMatch(/goose/i)
  })

  it('finds it again under Made before, and deletes it when that is confirmed', async () => {
    await make()
    press('Back to the list')
    const open = await screen.findByRole('button', { name: /^Open Sessions 1 to 12, made on/ })
    const sure = vi.spyOn(window, 'confirm').mockReturnValue(false)
    press(/^Delete Sessions 1 to 12/)
    expect(made).not.toBeNull()
    sure.mockReturnValue(true)
    press(/^Delete Sessions 1 to 12/)
    await waitFor(() => expect(open.isConnected).toBe(false))
    expect(made).toBeNull()
  })
})

describe('looking it over', () => {
  it('asks about what an AI judged, and shows that card only after a yes', async () => {
    await make()
    expect(seen().textContent).not.toContain('The charge sheet')
    const asks = screen.getByRole('region', { name: /need your yes$/ })
    expect(asks.textContent).toContain('An AI found these. Are they fair?')
    press('Yes, show it: 12 crimes')
    await waitFor(() => expect(seen().textContent).toContain('The charge sheet'))
    expect(seen().textContent).not.toContain('Are they fair?')
  })

  it('says beside the play button that a card waits for a yes', async () => {
    await make()
    const note = screen.getByText(/left out until you say yes/)
    expect(note.textContent).toMatch(/^2 cards are left out until you say yes\. Look at them$/)
    for (const yes of screen.getAllByRole('button', { name: /^Yes, show it/ })) fireEvent.click(yes)
    await waitFor(() => expect(screen.queryByText(/left out until you say yes/)).toBeNull())
  })

  it('names the worst of each hero only where something was worse than petty', async () => {
    const card = (gravest: 'petty' | 'war') => {
      const told = tell(inventedWrapped(SESSIONS)).find((t) => t.card.kind === 'crime')!
      const body = { ...told.body, rows: [{ name: 'PC-Alpha', count: 3, gravest }, { name: 'PC-Beta', count: 1, gravest: 'petty' }] } as typeof told.body
      const { container } = render(<CardFace told={{ ...told, body }} at={0} picked={null} pick={() => {}} />)
      return container.querySelector('.wrapped-bars')!.textContent
    }
    expect(card('petty')).toBe('PC-Alpha3PC-Beta1')
    expect(card('war')).toBe('PC-Alpha3, worst: war crimePC-Beta1, worst: petty')
  })

  it('says why it starts in this tone, and where to say what they find funny', async () => {
    await make()
    const tone = screen.getByRole('region', { name: 'Tone' })
    expect(tone.textContent).toContain('It starts on Cheeky, as Tomes saw no clear taste in these sessions.')
    await waitFor(() => expect(tone.textContent).toContain('up to five spare moments'))
    press('Back to the list')
    expect(await screen.findByText(/^What you find funny:/)).toBeTruthy()
  })

  it('changes the tone, leaves a hero out, and says what that took away', async () => {
    await make()
    press('Family-friendly')
    await screen.findByText(/they aren't Family-friendly|it isn't Family-friendly/)
    expect(seen().textContent).not.toContain('swear jar')
    fireEvent.click(screen.getByRole('checkbox', { name: 'Leave out PC-Beta' }))
    await screen.findByText(/somebody you left out/)
    // The lines behind a card stay whole, for the GM to check it by.
    for (const card of seen().querySelectorAll('label')) expect(card.textContent).not.toContain('PC-Beta')
  })

  it("puts a card in the user's words, and back", async () => {
    await make()
    const joke = () => within(seen()).getByText('The joke that will not die').closest('li')!
    fireEvent.click(within(joke()).getByRole('button', { name: /^Change the words/ }))
    fireEvent.change(within(joke()).getByLabelText('Headline'), { target: { value: 'It is always the goose' } })
    fireEvent.click(within(joke()).getByRole('button', { name: 'Save' }))
    await waitFor(() => expect(joke().textContent).toContain('It is always the goose'))
    expect(joke().textContent).toContain('In your words.')
    fireEvent.click(within(joke()).getByRole('button', { name: /^Change the words/ }))
    fireEvent.click(within(joke()).getByRole('button', { name: "Use Tomes' words" }))
    await waitFor(() => expect(joke().textContent).toContain('“Goose”, 72 times'))
  })

  it('keeps what was typed when it could not be saved', async () => {
    await make()
    wordsFail = true
    fireEvent.click(within(seen()).getAllByRole('button', { name: /^Change the words/ })[0])
    fireEvent.change(within(seen()).getByLabelText('Headline'), { target: { value: 'A long thought' } })
    fireEvent.click(within(seen()).getByRole('button', { name: 'Save' }))
    await waitFor(() => expect(toasts.error).toHaveBeenCalled())
    expect(within(seen()).getByLabelText('Headline')).toHaveProperty('value', 'A long thought')
  })

  it('says how many cards the AI worded, and that the rest keep theirs', async () => {
    await make()
    wording = async () => {
      const [first] = tell(made!)
      made = { ...made!, words: { cheeky: { [first.card.id]: { headline: 'Well, that happened', under: '', by: 'ai' } } } }
      return { worded: 1, asked: 9, spentUsd: 0.01 }
    }
    const button = screen.getByRole('button', { name: 'Let your AI write the jokes' })
    await waitFor(() => expect(button).toHaveProperty('disabled', false))
    fireEvent.click(button)
    await screen.findByText(/New words on 1 of 9 cards\. The rest keep/)
    expect(seen().textContent).toContain('Well, that happened')
    expect(seen().textContent).toContain("Written by your AI. Check it's true.")
    expect(screen.getByRole('button', { name: 'Ask for other jokes' })).toBeTruthy()
  })

  it('drops one line, and keeps the rest of the card', async () => {
    await make()
    const row = [...seen().querySelectorAll<HTMLElement>('[data-check-card]')].find((r) => r.querySelector('[data-pieces]') && tell(made!).some((t) => t.card.id === r.dataset.cardId && t.body.is === 'exchange'))!
    const id = row.dataset.cardId!
    const before = tell(made!).find((t) => t.card.id === id)!
    fireEvent.click(within(row.querySelector<HTMLElement>('[data-pieces]')!).getAllByRole('checkbox')[0])
    await waitFor(() => expect(changes.at(-1)).toEqual({ kind: 'piece', card: id, piece: 0, on: false }))
    const after = tell(made!).find((t) => t.card.id === id)!
    expect(after.body.is === 'exchange' && before.body.is === 'exchange' && after.body.lines).toEqual(before.body.is === 'exchange' && before.body.lines.slice(1))
    expect(after.shown).toBe(true)
  })

  it('names the cards the AI refused, and asks another AI only at a press', async () => {
    await make()
    const { headline, card } = cardsToWord(made!)[0]
    const sent: object[] = []
    wording = async (body) => {
      sent.push(body)
      made = { ...made!, refused: { cheeky: body.other ? [] : [card.id] } }
      return { worded: 8, asked: 9, spentUsd: 0 }
    }
    const button = screen.getByRole('button', { name: 'Let your AI write the jokes' })
    await waitFor(() => expect(button).toHaveProperty('disabled', false))
    fireEvent.click(button)
    await screen.findByText(/Your AI refused or skipped this card/)
    const box = () => within(document.querySelector<HTMLElement>('[data-refused-cards]')!)
    expect(box().getByText(headline)).toBeTruthy()
    const pick = await box().findByLabelText('Try it with')
    expect([...pick.querySelectorAll('option')].map((o) => o.textContent)).toEqual(['Google Gemini', 'OpenRouter'])
    fireEvent.change(pick, { target: { value: 'openrouter' } })
    await waitFor(() => expect(box().getByLabelText('Model')).toHaveProperty('value', 'a/model'))
    fireEvent.change(box().getByLabelText('Model'), { target: { value: 'b/model' } })
    await box().findByText(/on openrouter/)
    expect(sent).toHaveLength(1)
    fireEvent.click(box().getByRole('button', { name: 'Ask it for this card' }))
    await waitFor(() => expect(sent[1]).toMatchObject({ other: { provider: 'openrouter', model: 'b/model' } }))
    await waitFor(() => expect(document.querySelector('[data-refused-cards]')).toBeNull())
  })

  it('says on Dark and Filthy that it is fiction for adults and that an AI may refuse', async () => {
    await make()
    expect(document.querySelector('[data-adults-note]')).toBeNull()
    press('Dark')
    expect(await screen.findByText(/This is fiction, for adults/)).toBeTruthy()
  })

  it('says plainly when the AI wrote nothing', async () => {
    await make()
    const button = screen.getByRole('button', { name: 'Let your AI write the jokes' })
    await waitFor(() => expect(button).toHaveProperty('disabled', false))
    fireEvent.click(button)
    await screen.findByText(/wrote nothing that Tomes could use/)
  })
})

describe('by keyboard', () => {
  it('stays with a card that moves to another list', async () => {
    await make()
    const yes = screen.getAllByRole('button', { name: /^Yes, show it/ })[0]
    const card = yes.closest('li')!.getAttribute('data-card-id')
    yes.focus()
    fireEvent.click(yes)
    await waitFor(() => expect(document.activeElement).toHaveProperty('checked', true))
    expect(document.activeElement!.closest('li')!.getAttribute('data-card-id')).toBe(card)
    fireEvent.click(document.activeElement!)
    await waitFor(() => expect(document.activeElement?.textContent).toBe('Spare cards'))
  })
})

describe('the story', () => {
  it('goes on at the space bar, from the start, and never closes at it', async () => {
    await make()
    press('See it as they will')
    const dialog = screen.getByRole('dialog')
    await waitFor(() => expect(document.activeElement).toBe(dialog))
    fireEvent.keyDown(dialog, { key: ' ' })
    expect(story().getByRole('status').textContent).toMatch(/^2 of/)
    fireEvent.keyDown(story().getByRole('button', { name: 'Back' }), { key: ' ' })
    expect(story().getByRole('status').textContent).toMatch(/^2 of/)
  })

  it('says so when some of a card is below the screen', async () => {
    const tall = vi.spyOn(Element.prototype, 'scrollHeight', 'get').mockReturnValue(900)
    await make()
    press('See it as they will')
    expect(story().getByRole('button', { name: 'More below' })).toBeTruthy()
    tall.mockReturnValue(0)
    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'ArrowRight' })
    expect(story().queryByRole('button', { name: 'More below' })).toBeNull()
    tall.mockRestore()
  })

  it('closes on Back, and the page under it stays', async () => {
    await make()
    window.history.replaceState({ place: 'here' }, '')
    press('See it as they will')
    act(() => window.history.back())
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(window.history.state).toEqual({ place: 'here' })
    expect(seen()).toBeTruthy()
  })

  it('goes through every card that is ticked by button and by key, and none of the GM', async () => {
    await make()
    const cards = storyOf(tell(made!), false)
    press('See it as they will')
    expect(story().getByRole('status').textContent).toBe(`1 of ${cards.length}`)
    expect(story().queryByRole('button', { name: 'Back' })).toBeNull()
    const told: string[] = []
    for (const [i] of cards.entries()) {
      told.push(document.querySelector('[data-card]')!.getAttribute('data-card')!)
      if (i % 2) fireEvent.click(story().getByRole('button', { name: /Next|Start again/ }))
      else fireEvent.keyDown(screen.getByRole('dialog'), { key: 'ArrowRight' })
    }
    expect(told).toEqual(cards.map((c) => c.card.kind))
    expect(told.join()).not.toContain('gm_')
    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Home' })
    expect(story().getByRole('status').textContent).toBe(`1 of ${cards.length}`)
    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' })
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  })

  it('goes by a swipe on a phone, and not by scrolling down', async () => {
    await make()
    press('See it as they will')
    const swipe = (x: number, y: number) => {
      const init = (clientX: number, clientY: number) => Object.assign(new MouseEvent('pointerdown', { bubbles: true, clientX, clientY }), { pointerType: 'touch' })
      fireEvent(screen.getByRole('dialog'), init(200, 200))
      fireEvent(screen.getByRole('dialog'), new MouseEvent('pointerup', { bubbles: true, clientX: 200 + x, clientY: 200 + y }))
    }
    swipe(-20, -150)
    expect(story().getByRole('status').textContent).toMatch(/^1 of/)
    swipe(-120, 10)
    expect(story().getByRole('status').textContent).toMatch(/^2 of/)
  })

  it('shows the card of the hero that is pressed, and keeps a vote', async () => {
    await make()
    press('See it as they will')
    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'End' })
    fireEvent.click(story().getByRole('button', { name: 'PC-Gamma' }))
    expect(document.querySelector('.wrapped-emblem')!.textContent).toContain('PC-Gamma')
    const kill = storyOf(tell(made!), false).findIndex((t) => t.card.kind === 'kill')
    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Home' })
    for (let i = 0; i < kill; i++) fireEvent.keyDown(screen.getByRole('dialog'), { key: 'ArrowRight' })
    const [first] = document.querySelectorAll<HTMLButtonElement>('.wrapped-pick button')
    fireEvent.click(first)
    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'ArrowRight' })
    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'ArrowLeft' })
    expect(document.querySelector('.wrapped-pick button')!.getAttribute('aria-pressed')).toBe('true')
  })
})

describe('the colours of the cards', () => {
  const light = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4)).reduce((sum, c, i) => sum + c * [0.2126, 0.7152, 0.0722][i], 0)
  const contrast = (a: string, b: string) => {
    const [hi, lo] = [light(a), light(b)].sort((x, y) => y - x)
    return (hi + 0.05) / (lo + 0.05)
  }
  it.each(GROUNDS.map((g) => [g.ground, g] as const))('can be read on %s', (_, { ground, ink, accent, second, faint }) => {
    expect(contrast(ink, ground)).toBeGreaterThan(4.5)
    // What is guessed or voted for is written over the faint colour.
    expect(contrast(ink, faint)).toBeGreaterThan(4.5)
    expect(contrast(accent, ground)).toBeGreaterThan(3)
    expect(contrast(second, ground)).toBeGreaterThan(3)
  })
})
