// Guards the contract of the shared run-settings read.
//
// The fallback is the part worth pinning. A run that cannot reach the settings
// endpoint must behave like a fresh install (FRESH below) and
// must not throw, because the alternative is a run that fails at the point the
// user pressed the button rather than one that runs with defaults.

import { NO_HUMOUR_TASTE } from '../../contracts/humourTaste.js'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { announce } from '../platform/runContext.js'
import { SETTINGS_CHANGED_EVENT } from '../platform/runEvents.js'
import { putInForce, settingsInForce } from '../platform/settingsInForce.js'
import { fetchRunSettings, savedHumourTaste } from './runSettings.js'

vi.mock('../platform/runContext.js', async (original) => ({
  ...(await original<typeof import('../platform/runContext.js')>()),
  announce: vi.fn(),
}))

const ALL_OFF = {
  disableThinkingOnGrounding: false,
  phase1AliasHints: false,
  runSpendCapUsd: 0,
  reuseChunkReplies: false,
  claudeCodeCacheLore: false,
  loreCards: false,
  sessionLedger: false,
  carryLedger: false,
  wholeSessionQuestions: false,
  parallelPrep: false,
  humour: NO_HUMOUR_TASTE,
  reassembleQuotes: false,
  retrieveVaultKb: false,
  perPhaseThinking: {},
  devTestMode: { enabled: false, maxChars: 24000 },
}

/** What a run goes by when nobody has chosen, or the settings can't be read. */
const FRESH = { ...ALL_OFF, parallelPrep: true }

function respondWith(body: unknown, ok = true) {
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => ({ ok, json: async () => body })),
  )
}

afterEach(() => {
  vi.unstubAllGlobals()
  putInForce(ALL_OFF)
})

describe('fetchRunSettings', () => {
  it('reads the settings the pipeline acts on', async () => {
    respondWith({
      retrieveVaultKb: true,
      reassembleQuotes: true,
      perPhaseThinking: { phase4: true },
      devTestMode: { enabled: true, maxChars: 5000 },
    })

    const s = await fetchRunSettings()
    expect(s.retrieveVaultKb).toBe(true)
    expect(s.reassembleQuotes).toBe(true)
    expect(s.perPhaseThinking).toEqual({ phase4: true })
    expect(s.devTestMode).toEqual({ enabled: true, maxChars: 5000 })
  })

  it('puts the run spending limit in force, except for a reforge', async () => {
    respondWith({ runSpendCapUsd: 1 })
    await fetchRunSettings()
    expect(settingsInForce().runSpendCapUsd).toBe(1)
    await fetchRunSettings({ enforceRunCap: false })
    expect(settingsInForce().runSpendCapUsd).toBe(0)
  })

  it('puts every run switch in force, minus reuse and the carried ledger for a reforge', async () => {
    const on = { reuseChunkReplies: true, claudeCodeCacheLore: true, loreCards: true, sessionLedger: true, carryLedger: true, parallelPrep: true }
    respondWith(on)
    expect(await fetchRunSettings()).toEqual({ ...ALL_OFF, ...on })
    expect(settingsInForce()).toEqual({ ...ALL_OFF, ...on })
    await fetchRunSettings({ enforceRunCap: false })
    expect(settingsInForce()).toEqual({ ...ALL_OFF, ...on, reuseChunkReplies: false, carryLedger: false })
    respondWith(on, false)
    await fetchRunSettings()
    expect(settingsInForce()).toEqual(FRESH)
  })

  it('leaves the spending limit standing when the settings file cannot be used, and has the notice look again', async () => {
    respondWith({ runSpendCapUsd: 5 })
    await fetchRunSettings()
    respondWith({ runSpendCapUsd: 0, settingsProblem: 'unreadable' })
    expect(await fetchRunSettings()).toEqual({ ...FRESH, runSpendCapUsd: 5 })
    expect(settingsInForce().runSpendCapUsd).toBe(5)
    expect(announce).toHaveBeenCalledExactlyOnceWith(SETTINGS_CHANGED_EVENT)
    await fetchRunSettings({ enforceRunCap: false })
    expect(settingsInForce().runSpendCapUsd).toBe(0)
  })

  it('puts Cache the lore on Claude Code in force, and turns it off when settings cannot be read', async () => {
    respondWith({ claudeCodeCacheLore: true })
    await fetchRunSettings()
    expect(settingsInForce().claudeCodeCacheLore).toBe(true)
    respondWith({ claudeCodeCacheLore: 'yes' })
    await fetchRunSettings()
    expect(settingsInForce().claudeCodeCacheLore).toBe(false)
    respondWith({ claudeCodeCacheLore: true }, false)
    await fetchRunSettings()
    expect(settingsInForce().claudeCodeCacheLore).toBe(false)
  })

  it('leaves the limit in force when the settings cannot be read', async () => {
    respondWith({ runSpendCapUsd: 1 })
    await fetchRunSettings()
    respondWith({}, false)
    await fetchRunSettings()
    expect(settingsInForce().runSpendCapUsd).toBe(1)
  })

  it('treats anything but a literal true as off', async () => {
    // The server is the schema authority, but a stale or hand-edited
    // settings.json can carry a truthy non-boolean. Coerce rather than trust.
    respondWith({ retrieveVaultKb: 'yes', reassembleQuotes: 1 })

    const s = await fetchRunSettings()
    expect(s.retrieveVaultKb).toBe(false)
    expect(s.reassembleQuotes).toBe(false)
  })

  it('falls back to what a fresh install has when the request fails', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        throw new Error('network down')
      }),
    )

    await expect(fetchRunSettings()).resolves.toEqual(FRESH)
  })

  it('falls back to what a fresh install has on a non-ok response', async () => {
    respondWith({ retrieveVaultKb: true }, false)

    await expect(fetchRunSettings()).resolves.toEqual(FRESH)
  })

  it('supplies the default dev-mode char cap when the field is absent', async () => {
    respondWith({})

    const s = await fetchRunSettings()
    expect(s.devTestMode).toEqual({ enabled: false, maxChars: 24000 })
  })
})

describe('savedHumourTaste', () => {
  it("reads the taste and leaves a finished run's lifted limit lifted", async () => {
    respondWith({ runSpendCapUsd: 1, loreCards: true, humour: { level: 'family', ideas: [], notes: '' } })
    expect((await savedHumourTaste()).level).toBe('family')
    expect(settingsInForce()).toEqual(ALL_OFF)
  })

  it('is blank when it cannot be read', async () => {
    respondWith({}, false)
    expect(await savedHumourTaste()).toEqual(NO_HUMOUR_TASTE)
  })
})
