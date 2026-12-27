// @vitest-environment jsdom

// The Desk look, while both looks exist: everything today's look offers is in
// it too. Both are walked page by page with every section open, and what one
// holds (each control by kind and name, each request) is compared with the
// other. The menu, the words that name a page, and what is listed in MOVED are
// the only differences.

import { afterEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import { installScenario, mountApp, settle, type Scenario } from '@/platform/__ui_golden__/harness'
import type { ScenarioOptions } from '@/platform/__ui_golden__/fixtures'

vi.mock('sonner', async () => (await import('@/platform/__ui_golden__/sonnerMock')).sonnerMock)

type Mounted = Awaited<ReturnType<typeof mountApp>>
let app: Mounted | null = null
afterEach(() => {
  app?.unmount()
  app = null
  vi.restoreAllMocks()
  vi.useRealTimers()
})

const DESK_PAGES = ['Home', 'Library', 'Campaign', 'Settings', 'Help']
const GROUPS = ['AI and models', 'Style and content', 'Spending', 'Storage and backup', 'Add-ons', 'Look', 'Updates and advanced']

async function open(look: 'today' | 'desk', opts: ScenarioOptions): Promise<Scenario> {
  const scenario = installScenario(opts)
  localStorage.setItem('look', look)
  app = await mountApp(scenario)
  return scenario
}

const menu = () => within(document.querySelector<HTMLElement>('.desk-menu')!)
const shown = (el: Element) => !el.closest('[hidden]')

async function goTo(scenario: Scenario, look: 'today' | 'desk', page: string): Promise<void> {
  await app!.user.click(look === 'desk' ? menu().getByRole('button', { name: page }) : screen.getByRole('tab', { name: page }))
  await settle(scenario)
}

/** The page behind Home: its main button leads to the session in hand. */
async function openSessionPage(scenario: Scenario): Promise<void> {
  await app!.user.click(screen.getAllByRole('button', { name: /^(Add a session|Carry on|Read it|Answer|See .*(progress|happened))$/ }).find(shown)!)
  await settle(scenario)
}
const homeCard = (title: string | RegExp) => within(screen.getByRole('heading', { level: 2, name: title }).parentElement!)

async function openEverySection(scenario: Scenario): Promise<void> {
  for (let pass = 0; pass < 6; pass++) {
    const closed = [...document.querySelectorAll('details:not([open]) > summary')].filter(shown)
    if (closed.length === 0) return
    for (const summary of closed) if (!(summary.parentElement as HTMLDetailsElement).open) await app!.user.click(summary)
    await settle(scenario)
  }
}

/** What only finds the way around a page: today's folds and jump links, and
 *  Desk's menu and list of groups. */
const WAYS_ROUND = '[role="tablist"], [aria-label="Page sections"], [id^="page-section-"] > summary, .desk-menu, .desk-skip'

/** Every other control on the page now, by kind and name. */
function controls(): string[] {
  return [...document.querySelectorAll<HTMLElement>('button, a[href], input, select, textarea, summary')]
    .filter((el) => shown(el) && !el.closest(WAYS_ROUND))
    .map((el) => {
      const label = (el as HTMLInputElement).labels?.[0]?.textContent
      const name = el.getAttribute('aria-label') || label || el.textContent || el.getAttribute('placeholder') || el.title
      return `${el.tagName.toLowerCase()} ${el.getAttribute('type') ?? ''} ${(name ?? '').replace(/\s+/g, ' ').trim()}`
        .replace(/Chronicle tab|Home page|Sessions tab|Library page|Tome of Lore tab|Campaign page/g, '<page>')
    })
}

/** Desk's Library: each other job on its page, and a session with its menu. */
async function openLibraryPages(scenario: Scenario, seen: Set<string>): Promise<void> {
  const press = async (el: Element) => {
    await app!.user.click(el)
    await settle(scenario)
  }
  const collect = async () => {
    await openEverySection(scenario)
    for (const control of controls()) seen.add(control)
    await press(screen.getAllByRole('button', { name: 'All sessions' }).find(shown)!)
  }
  const jobs = homeCard('Other jobs').getAllByRole('button').length
  for (let i = 0; i < jobs; i++) {
    await press(homeCard('Other jobs').getAllByRole('button')[i])
    await collect()
  }
  const session = document.querySelector(`[data-saved-session="${OPENED}"]`)
  if (!session) return
  await press(session)
  // First, since a press outside the menu closes it.
  await openEverySection(scenario)
  await press(screen.getByRole('button', { name: 'More' }))
  await collect()
}

/** Said or placed another way in the Desk look: today's control, and the one
 *  that does the same there. */
const MOVED: ReadonlyArray<[today: RegExp, desk: RegExp]> = [
  [/^button button Campaign-One — Session 2/, /^button button Campaign-One, session 2/],
  [/^button button Campaign-One — Session 3/, /^button button Campaign-One, session 3/],
  [/^button {2}Reforge$/, /^button button Write it again/],
  [/^button {2}Delete chronicle$/, /^button button Delete the session$/],
  [/^summary {2}Saved chronicles—/, /^button button Write a chronicle again/],
  [/^summary {2}Repair a caption file—/, /^button button Tidy a caption file/],
  [/^button {2}Provider & models ·/, /^button button Change in Settings/],
  // With nothing connected the page is its set-up.
  [/^button {2}Provider & models$/, /^button (button)? Set up Tusk's Tomes$/],
  [/^button {2}Discard this checkpoint$/, /^button button Delete$/],
  [/^button {2}Resume$/, /^button button Resume$/],
  [/^input checkbox Listen for laughter \(experimental\)/, /^input checkbox Listen for laughter ?Finds/],
  // Switched on, each card brings the rest (their own tests).
  [/^input checkbox Dice from Foundry|^button button About dice from Foundry$/, /^input checkbox Dice from Foundry/],
  [/^input checkbox Campaign Wrapped|^button button About Campaign Wrapped$/, /^input checkbox Campaign Wrapped/],
  [/^a {2}(How the two fit together|View Tusk's Vault on GitHub)$|^button {2}Re-detect Tusk's Vault$/, /^input checkbox Link with Tusk's Vault/],
]
const lost = (today: Set<string>, desk: Set<string>) =>
  missing(today, desk).filter((control) => {
    const there = MOVED.find(([from]) => from.test(control))?.[1]
    return !there || ![...desk].some((c) => there.test(c))
  })

const OPENED = 'chron-1'
/** Today's walk opens no session, which is what fetches one. */
const OPENS_ONE = `GET /api/chronicle-library/${OPENED}`

async function walk(look: 'today' | 'desk', opts: ScenarioOptions) {
  const scenario = await open(look, opts)
  scenario.routes[OPENS_ONE] = {
    body: { schemaVersion: 1, id: OPENED, createdAt: '2026-01-02T10:00:00.000Z', campaign: 'Campaign-One', sessionNumber: 3, chronicle: 'The tale.', groundedTranscript: '(DM) Hello.', extras: null, condensed: null },
  }
  const pages = look === 'desk' ? DESK_PAGES : [...(opts.audio ? ['Sessions'] : []), 'Chronicle', 'Tome of Lore', 'Settings', 'Help']
  const seen = new Set<string>()
  for (const page of pages) {
    await goTo(scenario, look, page)
    await openEverySection(scenario)
    for (const control of controls()) seen.add(control)
    if (look === 'desk' && page === 'Home') {
      // Home sends a first run to its set-up instead; other buttons lead here.
      if (opts.populated || opts.audio) await openSessionPage(scenario)
      else {
        const { emitSwitchTab } = await import('@/platform/lib/appEvents')
        emitSwitchTab('refinement')
        await settle(scenario)
      }
      await openEverySection(scenario)
      for (const control of controls()) seen.add(control)
    }
    if (look === 'desk' && page === 'Library') await openLibraryPages(scenario, seen)
    if (look !== 'desk' || page !== 'Settings') continue
    for (const group of GROUPS) {
      await app!.user.click(screen.getByRole('button', { name: new RegExp(`^${group}`) }))
      await settle(scenario)
      await openEverySection(scenario)
      for (const control of controls()) seen.add(control)
      await app!.user.click(screen.getAllByRole('button', { name: 'All settings' }).find(shown)!)
    }
  }
  expect(scenario.unmatched).toEqual([])
  const requests = new Set(scenario.take().filter((request) => request !== OPENS_ONE))
  app!.unmount()
  app = null
  vi.restoreAllMocks()
  vi.useRealTimers()
  return { seen, requests }
}

const missing = (from: Set<string>, inside: Set<string>) => [...from].filter((x) => !inside.has(x)).sort()

describe('everything in today\'s look is in the Desk look', () => {
  it.each([
    ['set up, with transcription', { audio: true, populated: true }],
    ['set up, without transcription', { audio: false, populated: true }],
    ['a first run', { audio: false, populated: false }],
  ])('%s', async (_name, opts) => {
    const today = await walk('today', opts)
    const desk = await walk('desk', opts)
    expect(today.seen.size).toBeGreaterThan(40)
    expect(lost(today.seen, desk.seen), 'controls the Desk look lost').toEqual([])
    expect(missing(desk.requests, today.requests), 'requests only the Desk look makes').toEqual([])
    expect(missing(today.requests, desk.requests), 'requests the Desk look no longer makes').toEqual([])
  })
})

describe('the Desk look', () => {
  it('keeps what is typed for a session while another page is open', async () => {
    const scenario = await open('desk', { audio: true, populated: false })
    await openSessionPage(scenario)
    const box = () => document.querySelector<HTMLInputElement>('#campaign')!
    await app!.user.type(box(), 'Place-Alpha')
    const before = box()
    for (const page of DESK_PAGES.slice(1)) await goTo(scenario, 'desk', page)
    expect(shown(box())).toBe(false)
    await goTo(scenario, 'desk', 'Home')
    expect(shown(box())).toBe(false)
    await openSessionPage(scenario)
    expect(box()).toBe(before)
    expect(box().value).toBe('Place-Alpha')
  })

  it('points back from Home to a recording that is being added', async () => {
    const scenario = await open('desk', { audio: true, populated: false })
    await openSessionPage(scenario)
    const picker = document.querySelector<HTMLInputElement>('[data-desk-session] input[type="file"][multiple]')!
    await app!.user.upload(picker, new File(['x'], 'part-1.zip', { type: 'application/zip' }))
    await app!.user.click(screen.getByRole('button', { name: 'Back to Home' }))
    expect(homeCard('You have started adding a recording').getByRole('button', { name: 'Carry on' })).toBe(document.activeElement)
    await openSessionPage(scenario)
    expect(screen.getByText('part-1.zip')).toBeTruthy()
  })

  it('makes way for the next recording once the last one was sent on', async () => {
    const { LS_UPLOAD_SESSION } = await import('@/features/providers')
    const scenario = installScenario({ audio: true, populated: false })
    scenario.routes['GET /api/sessions/sent-1/live'] = {
      body: { sessionId: 'sent-1', active: false, pending: 0, processed: 1, enqueued: 1, cueCount: 1, errors: [], participants: [], sbv: '', finalized: true },
    }
    localStorage.setItem('look', 'desk')
    localStorage.setItem(LS_UPLOAD_SESSION, JSON.stringify({ sessionId: 'sent-1', phase: 'ready', sentOn: true, committedBatches: [], sessionLabel: '' }))
    app = await mountApp(scenario)
    expect(screen.getByText('Transcription complete')).toBeTruthy()
    await openSessionPage(scenario)
    expect(screen.queryByText('Transcription complete')).toBeNull()
    expect(document.querySelector('[data-desk-session] input[type="file"][multiple]')).toBeTruthy()
  })

  it('keeps a recording still being added when a session is added before its card is there', async () => {
    const { LS_UPLOAD_SESSION } = await import('@/features/providers')
    const scenario = installScenario({ audio: false, populated: true })
    localStorage.setItem('look', 'desk')
    const record = JSON.stringify({ sessionId: 'going-1', phase: 'transcribing', committedBatches: [], sessionLabel: '' })
    localStorage.setItem(LS_UPLOAD_SESSION, record)
    app = await mountApp(scenario)
    await openSessionPage(scenario)
    expect(localStorage.getItem(LS_UPLOAD_SESSION)).toBe(record)
  })

  it('answers the buttons that open a tab with the page that holds it', async () => {
    const scenario = await open('desk', { audio: true, populated: true })
    const { emitSwitchTab } = await import('@/platform/lib/appEvents')
    const current = () => document.querySelector('.desk-menu [aria-current="page"]')?.textContent
    for (const [tab, page] of [['kb', 'Campaign'], ['settings', 'Settings'], ['help', 'Help'], ['sessions', 'Home']]) {
      emitSwitchTab(tab)
      await waitFor(() => expect(current()).toBe(page))
    }
    emitSwitchTab('library', 'rewrite')
    await waitFor(() => expect(current()).toBe('Library'))
    await settle(scenario)
    expect(document.querySelector<HTMLElement>('[data-job-page="rewrite"]')!.hidden).toBe(false)
  })

  it('keeps Plan & routing open, with Save in it, once the last phase is reset', async () => {
    const scenario = await open('desk', { audio: true, populated: true })
    await goTo(scenario, 'desk', 'Settings')
    await app!.user.click(document.querySelector('[data-group="ai"]')!)
    await settle(scenario)
    const plan = document.querySelector<HTMLDetailsElement>('#hybrid-routing')!
    expect(plan.open).toBe(true)
    for (let reset; (reset = within(plan).queryAllByRole('button', { name: 'Reset' })[0]); ) await app!.user.click(reset)
    await settle(scenario)
    expect([plan.open, ...[...plan.querySelectorAll<HTMLDetailsElement>('details')].filter((d) => /Customise phases/.test(d.textContent!)).map((d) => d.open)]).toEqual([true, true])
    expect(within(plan).getAllByRole('button', { name: 'Save' }).every((b) => !(b as HTMLButtonElement).disabled)).toBe(true)
  })

  it('opens the Settings group a button asks for, and the list from the menu', async () => {
    const scenario = await open('desk', { audio: true, populated: true })
    const { emitSwitchTab } = await import('@/platform/lib/appEvents')
    const { openSettings } = await import('@/platform/components/PageSection')
    const group = () => [...document.querySelectorAll('[data-group-page] h2')].filter(shown).map((h) => h.textContent)
    for (const [section, title] of [['providers', 'AI and models'], ['addons', 'Add-ons'], ['tuning', 'Updates and advanced']]) {
      openSettings(section)
      await waitFor(() => expect(group()).toEqual([title]))
    }
    expect(document.getElementById('transcription-engine')).toBeTruthy()
    emitSwitchTab('refinement')
    fireEvent.click(await screen.findByRole('button', { name: /Change in Settings/ }))
    await waitFor(() => expect(group()).toEqual(['AI and models']))
    await goTo(scenario, 'desk', 'Home')
    window.dispatchEvent(new CustomEvent('sbts:open-personas'))
    await waitFor(() => expect(group()).toEqual(['Style and content']))
    await goTo(scenario, 'desk', 'Settings')
    expect(group()).toEqual([])
    expect(shown(screen.getByRole('searchbox', { name: 'Search settings' }))).toBe(true)
  })

  it('is the look Tomes opens in, with what an older version left in the browser', async () => {
    const scenario = installScenario({ audio: false, populated: true })
    localStorage.removeItem('look')
    localStorage.setItem('campaign', JSON.stringify('Campaign-Alpha'))
    localStorage.setItem('sessionNumber', JSON.stringify(7))
    localStorage.setItem('refinement_state', JSON.stringify({
      campaign: '', sessionNumber: 1, rawTranscript: 'PC-Alpha: We go in.', groundedTranscript: null, dmQuestions: [], dmAnswers: {},
      chronicle: null, extras: null, condensed: null, status: 'idle', currentPhase: null, currentChunkIndex: 0, totalChunks: 0,
      partialOutput: '', countdownMs: 0, updatedAt: '2026-11-18T19:00:00.000Z',
    }))
    app = await mountApp(scenario)
    expect(document.documentElement.dataset.look).toBe('desk')
    expect(screen.getByRole('heading', { level: 1, name: 'Home' })).toBeTruthy()
    await openSessionPage(scenario)
    expect(screen.getByLabelText<HTMLTextAreaElement>('Raw transcript').value).toBe('PC-Alpha: We go in.')
    expect(document.querySelector<HTMLInputElement>('#campaign')!.value).toBe('Campaign-Alpha')
    expect(document.querySelector<HTMLInputElement>('#session')!.value).toBe('7')
  })

  it('waits for the next opening when it is chosen, so a run is not stopped', async () => {
    const scenario = await open('today', { audio: false, populated: false })
    await goTo(scenario, 'today', 'Settings')
    await app!.user.click(document.querySelector('#page-section-look > summary')!)
    await app!.user.click(screen.getByRole('checkbox', { name: /Use the new look/ }))
    expect(localStorage.getItem('look')).toBe('desk')
    expect(document.documentElement.dataset.look).toBeUndefined()
    expect(screen.getByRole('tab', { name: 'Settings' })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Show it now' })).toBeTruthy()
  })
})
