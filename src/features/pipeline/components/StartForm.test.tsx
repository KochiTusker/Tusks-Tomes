/** @vitest-environment jsdom */
// The page a session is added on, in the Desk look: what is folded away says
// how it is set, and what stops a run is never inside a fold.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, render, screen, within } from '@testing-library/react'
import type { ActiveConnection } from '@/features/providers'
import type { RunSession } from '@/features/routing'
import { whileTranscriptComes } from '@/platform/lib/transcriptComing'
import { StartForm, outputsNow } from './StartForm'

type Props = Parameters<typeof StartForm>[0]

const connection = vi.hoisted(() => ({ now: {} as ActiveConnection }))
vi.mock('@/features/providers', async (real) => ({ ...(await real<object>()), useActiveConnection: () => connection.now }))
const addons = vi.hoisted(() => ({ loading: false, recordings: true }))
const repair = vi.hoisted(() => ({ said: '' }))
vi.mock('@shared/engine/pipeline/readingPrice', () => ({ repairSaid: () => repair.said }))
const saved = vi.hoisted(() => ({ now: null as Record<string, unknown> | null }))
vi.mock('@/platform/hooks/useSettingOn', async (real) => ({ ...(await real<object>()), useSavedSettings: () => saved.now }))
vi.mock('@/platform/contexts/AddonContext', () => ({
  useAddons: () => ({ loading: addons.loading, isLoaded: () => addons.recordings }),
}))
vi.mock('@/platform/lib/look', async (load) => ({ ...(await load<object>()), DESK: true }))

const key = { label: 'OpenRouter' } as NonNullable<ActiveConnection['active']>
const outputs = { chronicle: true, extras: true, condensed: false, quickRecap: false, condensePercentage: 20 }

const cloud = (cloudProvider: string) => ({ cloudProvider, model: 'm', phaseTarget: { target: 'cloud' }, override: false })
const sessionWith = (chronicle: object) =>
  ({
    phases: { phase1: cloud('openrouter'), phase2: cloud('openrouter'), phase3: chronicle, phase4: cloud('openrouter'), phase6: cloud('openrouter') },
  }) as unknown as RunSession

const form = (over: Partial<Props> = {}, server: Partial<NonNullable<Props['server']>> = {}) =>
  render(
    <StartForm
      transcript="(DM) The gate opens."
      onTranscript={() => {}}
      onPlayed={() => {}}
      lore={{ documents: 2, chars: 900, reading: false }}
      session={null}
      writersKnown
      estimate={null}
      steps={[]}
      retry={null}
      running={false}
      onBegin={() => {}}
      server={{
        problem: null,
        cannotBegin: false,
        limitInSettings: 0,
        outputs,
        onOutputs: () => {},
        funnyMoments: '',
        onFunnyMoments: () => {},
        ...server,
      }}
      {...over}
    />,
  )
const fold = (title: string) => screen.getByText(title).closest('details') as HTMLDetailsElement

beforeEach(() => {
  connection.now = { hasLoaded: true, options: [key], active: key, notConnected: false, plans: [] }
  addons.recordings = true
  repair.said = ''
  saved.now = null
})
afterEach(() => cleanup())

describe('the form a session is added on', () => {
  it('says where recordings are switched on when they are not', () => {
    addons.recordings = false
    form()
    expect(screen.getByText(/Have a recording\?/)).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Open Add-ons' })).toBeTruthy()
  })

  it('gives one reason for having no lore: the folder that went, or none chosen', async () => {
    const lore = { documents: 0, chars: 0, reading: false }
    form({ lore })
    expect(screen.getByText(/No lore yet/)).toBeTruthy()
    cleanup()
    vi.stubGlobal('fetch', async () => Response.json({ set: true, missing: true, browserCopy: false, changes: null }))
    form({ lore })
    expect(await screen.findByText(/can't find your notes folder/)).toBeTruthy()
    expect(screen.queryByText(/No lore yet/)).toBeNull()
    vi.unstubAllGlobals()
  })

  it('folds what is usually left alone, saying how each is set', () => {
    form()
    for (const [title, now] of [
      ['What to write', 'Chronicle, quotes and moments'],
      ['How it should read', 'Bard'],
      ['Who writes it', 'OpenRouter'],
    ]) {
      expect(fold(title).open).toBe(false)
      expect(within(fold(title)).getAllByText(now).length).toBeGreaterThan(0)
    }
    expect(screen.getByRole('group', { name: 'When was this played?' }).closest('details')).toBeNull()
    expect(screen.getByText('Names are checked against 2 documents of your lore.')).toBeTruthy()
  })

  it('says nothing is connected beside the button, not in a fold', () => {
    connection.now = { hasLoaded: true, options: [], active: null, notConnected: false, plans: [] }
    form()
    expect(screen.getByText(/No cloud API key configured/).closest('details')).toBeNull()
    expect(fold('Who writes it').textContent).toContain('Nothing connected yet')
  })

  it("names every AI the run would use, the chronicle's first", () => {
    form({ session: sessionWith(cloud('claudeCode')) })
    expect(fold('Who writes it').querySelector('summary')?.textContent).toContain('Claude Code and OpenRouter')
    cleanup()
    form({ session: sessionWith({ ...cloud('openrouter'), phaseTarget: { target: 'local' } }) })
    expect(fold('Who writes it').querySelector('summary')?.textContent).toContain('Local AI and OpenRouter')
  })

  it('keeps every reason a run would stop or cost out of the folds', () => {
    form(
      { estimate: { totalDollars: 1.5, calibratedFrom: 0 } },
      { problem: 'That key is refused.', cannotBegin: true, outputs: { ...outputs, chronicle: false, extras: false } },
    )
    for (const text of [/That key is refused/, /too short for a session/, /Tick at least one thing/, /^~\$1\.50$/])
      expect(screen.getByText(text).closest('details')).toBeNull()
  })
})

describe('who writes it and who pays, beside the button', () => {
  const plan = { phase: 'phase1_ground', model: 'sonnet', paidBy: 'claudePlan' } as const
  const keyed = (chargedBy: 'Google' | 'OpenRouter') =>
    ({ phase: 'phase3_chronicle', model: 'm', paidBy: 'key', chargedBy, dollars: 1.5, priceKnown: true }) as const
  const estimate = { totalDollars: 1.5, calibratedFrom: 0 }
  const claude = { ...key, short: 'Claude Code', provider: 'claudeCode', slot: 'claudeCode' } as typeof key
  beforeEach(() => {
    connection.now = { ...connection.now, plans: [claude] }
  })
  const said = () => {
    const at = screen.getByTestId('who-pays')
    expect(at.closest('details')).toBeNull()
    return at.textContent
  }

  it('says a plan adds no bill', () => {
    form({ steps: [plan] })
    expect(said()).toBe('Written by Claude Code on your Claude plan. No extra bill.')
  })

  it('does not call a plan free when nobody is signed in to one', () => {
    connection.now = { ...connection.now, plans: [] }
    form({ steps: [plan] })
    expect(said()).toContain('Claude Code is not signed in with a plan, so this may stop, or be charged by use.')
    expect(said()).not.toContain('No extra bill')
  })

  it('does not begin before it can say so', () => {
    connection.now = { ...connection.now, hasLoaded: false }
    form({ steps: [plan] })
    expect(screen.queryByTestId('who-pays')).toBeNull()
    expect((screen.getByRole('button', { name: /Begin the Chronicle/ }) as HTMLButtonElement).disabled).toBe(true)
  })

  it('says whose key is charged and about how much', () => {
    connection.now = { ...connection.now, plans: [] }
    form({ steps: [keyed('Google')], estimate })
    expect(said()).toBe('Written by Gemini on your paid key. Google charges you about $1.50. Choose another AI')
    cleanup()
    form({ steps: [keyed('Google')] })
    expect(said()).toContain('Google charges you for it.')
    cleanup()
    connection.now = { ...connection.now, plans: [claude] }
    form({ steps: [plan, keyed('OpenRouter')], estimate })
    expect(said()).toContain('Written by OpenRouter on your API key and Claude Code on your Claude plan. OpenRouter charges you about $1.50.')
  })

  it('names a plan that is signed in and not used', () => {
    connection.now = { ...connection.now, plans: [claude] }
    form({ steps: [keyed('Google')], estimate })
    expect(said()).toContain('You are also signed in to Claude Code, which adds no bill.')
    cleanup()
    form({ steps: [plan, keyed('Google')], estimate })
    expect(said()).not.toContain('also signed in')
  })

  it('calls a free model free, and a price it could not read a rough guess', () => {
    form({ steps: [{ phase: 'phase3_chronicle', model: 'm:free', paidBy: 'freeModel' }] })
    expect(said()).toBe('Written by a free model on OpenRouter. No extra bill.')
    cleanup()
    form({ steps: [{ ...keyed('OpenRouter'), priceKnown: false }], estimate })
    expect(said()).toContain('OpenRouter charges you about $1.50, a rough guess.')
  })

  it('never says a plan adds no bill when something after it does', () => {
    repair.said = 'What Claude declines goes to your paid Gemini key, which you pay for by use.'
    form({ steps: [plan] })
    expect(said()?.trim()).toBe(`Written by Claude Code on your Claude plan. ${repair.said}`)
    cleanup()
    repair.said = ''
    saved.now = { campaignWrapped: true, wrappedReads: true, wrappedReadsPaidBy: ['gemini'], wrappedReadsUsd: 0.2 }
    const wrapped = { usd: 0.2, price: { paidBy: ['gemini' as const], usd: 0.2 } }
    form({ steps: [plan] }, { wrapped })
    expect(said()?.trim()).toBe('Written by Claude Code on your Claude plan. Reading it for Campaign Wrapped afterwards costs about $0.20.')
    cleanup()
    const cheap = { usd: 0.003, price: { paidBy: ['gemini' as const], usd: 0.003 } }
    form({ steps: [plan] }, { wrapped: cheap })
    expect(said()?.trim()).toBe('Written by Claude Code on your Claude plan. Reading it for Campaign Wrapped afterwards costs less than a cent.')
    expect(screen.getByText(/an AI reads this session for crimes/).textContent).toContain('for less than a cent')
    cleanup()
    form({ steps: [plan] }, { wrapped, outputs: { ...outputs, skipWrapped: true } })
    expect(said()).toContain('No extra bill.')
  })

  describe('when the AI Tomes is set to is not connected', () => {
    const missing = () => screen.queryByTestId('not-connected')?.textContent ?? null
    const onClaude = { ...plan, phase: 'phase3_chronicle' } as const

    it('says so only when a step about to run goes to it', () => {
      connection.now = { ...connection.now, active: claude, notConnected: true }
      form({ steps: [onClaude], session: sessionWith(cloud('claudeCode')) })
      expect(missing()).toContain('Claude Code is not connected on this computer')
      expect(screen.queryByTestId('who-pays')).toBeNull()
      cleanup()
      // The chronicle is not ticked.
      form({ steps: [{ ...keyed('OpenRouter'), phase: 'phase4_extras' }], session: sessionWith(cloud('claudeCode')) })
      expect(missing()).toBeNull()
      expect(said()).toContain('Written by OpenRouter')
    })

    it('still says what the other steps charge', () => {
      connection.now = { ...connection.now, active: claude, notConnected: true }
      form({ steps: [onClaude, { ...keyed('OpenRouter'), phase: 'phase4_extras' }], session: sessionWith(cloud('claudeCode')), estimate })
      expect(missing()).toContain('Claude Code is not connected')
      expect(said()).toContain('Written by OpenRouter on your API key. OpenRouter charges you about $1.50.')
    })

    it('tells the free Gemini key from the paid one', () => {
      connection.now = { ...connection.now, active: { short: 'Gemini Free', provider: 'gemini', geminiTier: 'free' } as typeof key, notConnected: true }
      form({ steps: [keyed('Google')], session: sessionWith({ ...cloud('gemini'), geminiTier: 'paid' }) })
      expect(missing()).toBeNull()
      cleanup()
      form({ steps: [{ ...plan, phase: 'phase3_chronicle', paidBy: 'freeKey' }], session: sessionWith({ ...cloud('gemini'), geminiTier: 'free' }) })
      expect(missing()).toContain('Gemini Free is not connected')
    })
  })
})

describe('outputsNow', () => {
  it('reads as a sentence, whatever is ticked', () => {
    expect(outputsNow(outputs)).toBe('Chronicle, quotes and moments')
    expect(outputsNow({ ...outputs, chronicle: false, extras: false })).toBe('Nothing yet')
    expect(outputsNow({ ...outputs, skipWrapped: true }, 'reads')).toBe('Chronicle, quotes and moments, not read for Campaign Wrapped')
    expect(outputsNow(outputs, 'reads')).toBe('Chronicle, quotes and moments, read for Campaign Wrapped')
    expect(outputsNow(outputs, 'asksFirst')).toBe('Chronicle, quotes and moments, Campaign Wrapped has a question first')
    expect(outputsNow({ ...outputs, condensed: true, condensePercentage: 0 })).toBe('Chronicle, quotes and moments')
    expect(outputsNow({ ...outputs, condensed: true, quickRecap: true })).toBe(
      'Chronicle, quotes and moments, condensed version, quick recap',
    )
  })
})

describe('while another transcript is on its way', () => {
  const begin = () => screen.getByRole('button', { name: /Begin the Chronicle/ }) as HTMLButtonElement

  it('Begin waits, since the page still holds the one before it', async () => {
    form()
    expect(begin().disabled).toBe(false)
    let land = () => {}
    let handOver = Promise.resolve()
    act(() => {
      handOver = whileTranscriptComes(() => new Promise<void>((done) => (land = done)))
    })
    expect(begin().disabled).toBe(true)
    screen.getByText(/Preparing the transcript you chose/)
    await act(async () => {
      land()
      await handOver
    })
    expect(begin().disabled).toBe(false)
    expect(screen.queryByText(/Preparing the transcript you chose/)).toBeNull()
  })

  it('a hand-over that fails gives Begin back', async () => {
    form()
    await act(async () => {
      await whileTranscriptComes(() => Promise.reject(new Error('gone'))).catch(() => {})
    })
    expect(begin().disabled).toBe(false)
  })
})

describe('how long the chronicle should be', () => {
  const transcript = `[DM (Name)] ${'word '.repeat(10_000)}`
  const finished = (lengths: object[]) => vi.stubGlobal('fetch', async (url: string) => Response.json(String(url).endsWith('/lengths') ? { lengths } : {}))
  afterEach(() => vi.unstubAllGlobals())

  it('is said by Begin, with the condensed version, and as a first guess', async () => {
    finished([])
    form({ transcript }, { outputs: { ...outputs, condensed: true, condensePercentage: 10 } })
    expect(await screen.findByText(/about 7,000 words, and the condensed version about 700\. This is a first guess/)).toBeTruthy()
    expect(within(fold('What to write')).getByText('10% ≈ 700 words')).toBeTruthy()
  })

  it('goes by the sessions finished here', async () => {
    finished([{ spoken: 2000, chronicle: 1000 }, { spoken: 2000, chronicle: 1000 }])
    form({ transcript })
    expect(await screen.findByText(/about 5,000 words\. That goes by 2 sessions/)).toBeTruthy()
  })

  it('is left out for a snippet, and when no chronicle is written', () => {
    finished([])
    form()
    form({ transcript }, { outputs: { ...outputs, chronicle: false } })
    expect(screen.queryByText(/The chronicle should be/)).toBeNull()
  })
})
