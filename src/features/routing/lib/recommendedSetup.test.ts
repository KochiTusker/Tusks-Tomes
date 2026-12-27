// Tests for the Recommended Setup planner.
//
// This is the layer that can wreck someone's configuration — it decides
// whether to overwrite a stored API key and whether to replace a hand-tuned
// per-phase routing document. The tests below are mostly about what the
// planner REFUSES to do and what it marks as already-done, rather than the
// happy path.

import { describe, expect, it } from 'vitest'
import {
  buildSetupPlan,
  defaultKeyProvider,
  detectBestSubscription,
  describeCli,
  planIsNoop,
  recommendedRouting,
  WHISPER_ADDON,
  type CliDetect,
  type CurrentSetup,
  type SetupAnswers,
} from './recommendedSetup'

const noCli: CliDetect = {
  claudeCode: { installed: false, version: null, authenticated: false, loaded: false },
  codex: { installed: false, version: null, authenticated: false, loaded: false },
  restartRequired: false,
}

const withClaudeCode: CliDetect = {
  ...noCli,
  claudeCode: { installed: true, version: '2.1.220', authenticated: true, loaded: false },
}

const base: CurrentSetup = {
  geminiConfigured: true,
  openrouterConfigured: false,
  routing: null,
  addonsReady: {},
  cli: noCli,
  gpu: { detected: true, name: 'RTX 3070 Ti', vramGb: 8 },
}

const answers: SetupAnswers = {
  provider: 'gemini',
  installWhisper: false,
  acceptedCpuWhisper: false,
  subscription: 'none',
  vaultPath: null,
}

const step = (plan: ReturnType<typeof buildSetupPlan>, id: string) =>
  plan.steps.find((s) => s.id === id)

describe('detectBestSubscription', () => {
  it('picks a CLI only when it is installed AND signed in', () => {
    expect(detectBestSubscription(noCli)).toBe('none')
    expect(detectBestSubscription(withClaudeCode)).toBe('claudeCode')
  })

  it('ignores an installed-but-not-signed-in CLI', () => {
    // Proposing this would route phases at a provider that 401s mid-run.
    expect(
      detectBestSubscription({
        ...noCli,
        claudeCode: { installed: true, version: '2.1.220', authenticated: false, loaded: false },
      }),
    ).toBe('none')
  })

  it('falls back to Codex when only Codex is usable', () => {
    expect(
      detectBestSubscription({
        ...noCli,
        codex: { installed: true, version: '0.9.0', authenticated: true, loaded: false },
      }),
    ).toBe('codex')
  })
})

describe('describeCli', () => {
  it('never claims the user is logged out — only that it could not confirm', () => {
    // Detection is a credentials-FILE presence check, not an auth query, so
    // the copy must not assert something it cannot know.
    const text = describeCli('claudeCode', {
      installed: true,
      version: '2.1.220',
      authenticated: false,
      loaded: false,
    })
    expect(text).toMatch(/no sign-in found/i)
    expect(text).not.toMatch(/logged out|not signed in/i)
  })
})

describe('the plan reads what the rest of the app reads', () => {
  it('says a check that could not run was not checked, rather than not found', () => {
    const text = describeCli('codex', {
      installed: false,
      version: null,
      authenticated: false,
      loaded: false,
      probeFailed: 'spawn codex EACCES',
    })
    expect(text).toMatch(/couldn't check/i)
    expect(text).not.toMatch(/not set up/i)
    expect(describeCli('codex', noCli.codex)).toMatch(/not set up yet/i)
  })

  it('does not tell someone with Whisper installed to skip it', () => {
    const plan = buildSetupPlan(
      { ...base, gpu: { detected: false }, addonsReady: { [WHISPER_ADDON]: true } },
      answers,
    )
    expect(plan.warnings.join(' ')).not.toMatch(/skipping it is fine/)
    // And without it installed the advice stays.
    expect(buildSetupPlan({ ...base, gpu: { detected: false } }, answers).warnings.join(' ')).toMatch(/skipping it is fine/)
  })

  it('names the Input folder already in use, and skips setting it to the same folder', () => {
    const same = buildSetupPlan({ ...base, inputFolder: '/notes/Vault-Alpha' }, { ...answers, vaultPath: '/notes/Vault-Alpha' })
    expect(step(same, 'vault-path')).toMatchObject({ before: '/notes/Vault-Alpha', skipped: true })
    const other = buildSetupPlan({ ...base, inputFolder: '/notes/Vault-Alpha' }, { ...answers, vaultPath: '/notes/Vault-Beta' })
    expect(step(other, 'vault-path')).toMatchObject({ before: '/notes/Vault-Alpha', after: '/notes/Vault-Beta', skipped: false })
    const none = buildSetupPlan({ ...base, inputFolder: '' }, { ...answers, vaultPath: '/notes/Vault-Beta' })
    expect(step(none, 'vault-path')?.before).toBe('no Input folder chosen')
  })

  it('names a mounted Input folder by its name on the computer, and still compares the path', () => {
    const mounted = { ...base, inputFolder: '/tomes/obsidian-vault', inputFolderLabel: 'D:\\Notes\\Vault-Alpha' }
    const plan = buildSetupPlan(mounted, { ...answers, vaultPath: '/tomes/obsidian-vault' })
    expect(step(plan, 'vault-path')).toMatchObject({ before: 'D:\\Notes\\Vault-Alpha', skipped: true })
  })
})

describe('blockers', () => {
  it('refuses to proceed with no Gemini key', () => {
    const plan = buildSetupPlan({ ...base, geminiConfigured: false }, answers)
    expect(plan.blockers.join(' ')).toMatch(/Gemini API key is required/i)
  })

  it('has nothing left to do about a key that is saved', () => {
    const plan = buildSetupPlan(base, answers)
    expect(plan.blockers).toHaveLength(0)
    expect(step(plan, 'api-key')?.skipped).toBe(true)
  })

  it('blocks a subscription that is not installed', () => {
    const plan = buildSetupPlan(base, { ...answers, subscription: 'claudeCode' })
    expect(plan.blockers.join(' ')).toMatch(/isn't set up yet.*press Sign in/i)
  })

  it('blocks a subscription that is installed but not signed in, and says where to sign in', () => {
    const plan = buildSetupPlan(
      {
        ...base,
        cli: {
          ...noCli,
          codex: { installed: true, version: '0.9.0', authenticated: false, loaded: false },
        },
      },
      { ...answers, subscription: 'codex' },
    )
    expect(plan.blockers.join(' ')).toMatch(/isn't signed in yet.*press Sign in/i)
  })
})

describe('idempotence — re-running must not clobber', () => {
  it('marks an existing Gemini key as skipped rather than overwriting it', () => {
    const plan = buildSetupPlan(base, answers)
    const s = step(plan, 'api-key')
    expect(s?.skipped).toBe(true)
    expect(s?.after).toBe('unchanged')
  })

  it('marks routing skipped when already on the recommended config', () => {
    // Must ask for the SAME routing the planner will choose for this fixture:
    // `base` has no Whisper, so the planner picks the caption route.
    const rec = recommendedRouting('none', { localTranscription: false })
    const plan = buildSetupPlan(
      { ...base, routing: { version: 3, lastSelectedProvider: 'gemini', perPhase: rec.perPhase } },
      answers,
    )
    expect(step(plan, 'routing')?.skipped).toBe(true)
  })

  it('is a complete no-op when everything is already in the desired state', () => {
    const rec = recommendedRouting('none', { localTranscription: false })
    const plan = buildSetupPlan(
      { ...base, routing: { version: 3, lastSelectedProvider: 'gemini', perPhase: rec.perPhase } },
      answers,
    )
    expect(planIsNoop(plan)).toBe(true)
    expect(plan.restartRequired).toBe(false)
  })

  it('marks an already-installed add-on as skipped', () => {
    const plan = buildSetupPlan(
      { ...base, addonsReady: { 'audio-addon': true } },
      { ...answers, installWhisper: true },
    )
    expect(step(plan, 'addon-audio-addon')?.skipped).toBe(true)
  })
})

describe('an OpenRouter key on its own', () => {
  const providersOf = (perPhase: ReturnType<typeof recommendedRouting>['perPhase']) =>
    Object.values(perPhase).map((p) => (p.target === 'cloud' ? p.cloudProvider : 'local'))
  const nothing: CurrentSetup = { ...base, geminiConfigured: false }
  const openrouter: SetupAnswers = { ...answers, provider: 'openrouter' }

  it('is what somebody new is offered, and somebody with only a Gemini key keeps Gemini', () => {
    expect(defaultKeyProvider(nothing)).toBe('openrouter')
    expect(defaultKeyProvider({ geminiConfigured: true, openrouterConfigured: true })).toBe('openrouter')
    expect(defaultKeyProvider({ geminiConfigured: true, openrouterConfigured: false })).toBe('gemini')
  })

  it('is enough: no Gemini key is asked for and nothing is routed to Gemini', () => {
    const plan = buildSetupPlan({ ...nothing, openrouterConfigured: true }, openrouter)
    expect(plan.blockers).toEqual([])
    expect(JSON.stringify(plan)).not.toMatch(/gemini/i)
    for (const localTranscription of [true, false]) {
      const { perPhase } = recommendedRouting('none', { provider: 'openrouter', localTranscription })
      expect(providersOf(perPhase)).toEqual(Array(5).fill('openrouter'))
    }
  })

  it('leaves the mechanical phases to a signed-in subscription', () => {
    const { perPhase } = recommendedRouting('claudeCode', { provider: 'openrouter' })
    expect(providersOf(perPhase)).toEqual([
      'claudeCode', 'claudeCode', 'openrouter', 'openrouter', 'openrouter',
    ])
  })

  it('says a key is missing, whatever other key is stored', () => {
    expect(buildSetupPlan(base, openrouter).blockers.join(' ')).toMatch(/OpenRouter API key is required/)
  })
})

describe('a Claude or ChatGPT plan on its own', () => {
  const nothing: CurrentSetup = { ...base, geminiConfigured: false, cli: withClaudeCode }

  it('is enough: no key is asked for, every step runs on it, and what it does less well is said', () => {
    const plan = buildSetupPlan(nothing, { ...answers, provider: 'plan', subscription: 'claudeCode' })
    expect(plan.blockers).toEqual([])
    expect(step(plan, 'api-key')).toBeUndefined()
    expect(Object.values(plan.perPhase).map((p) => p.target === 'cloud' && p.cloudProvider)).toEqual(Array(5).fill('claudeCode'))
    expect(plan.warnings.join(' ')).toMatch(/fewer questions/)
  })

  it('is not enough when nobody is signed in to one', () => {
    const cli = noCli
    expect(buildSetupPlan({ ...nothing, cli }, { ...answers, provider: 'plan' }).blockers).toHaveLength(1)
    expect(buildSetupPlan({ ...nothing, cli }, { ...answers, provider: 'plan', subscription: 'codex' }).blockers).toHaveLength(1)
  })
})

describe('Whisper GPU gate', () => {
  it('BLOCKS installing Whisper with no GPU until the user accepts the cost', () => {
    // A blocker, not a warning: a 1.5 GB install that then takes hours per
    // session is the worst possible first experience, and clicking Next
    // through a wizard is not consent to it.
    const plan = buildSetupPlan(
      { ...base, gpu: { detected: false } },
      { ...answers, installWhisper: true },
    )
    expect(plan.blockers.join(' ')).toMatch(/several hours/i)
  })

  it('allows it once acknowledged', () => {
    const plan = buildSetupPlan(
      { ...base, gpu: { detected: false } },
      { ...answers, installWhisper: true, acceptedCpuWhisper: true },
    )
    expect(plan.blockers).toHaveLength(0)
  })

  it('never gates when a GPU is present', () => {
    const plan = buildSetupPlan(base, { ...answers, installWhisper: true })
    expect(plan.blockers).toHaveLength(0)
  })

  it('does not gate a Whisper install that is already done', () => {
    const plan = buildSetupPlan(
      { ...base, gpu: { detected: false }, addonsReady: { 'audio-addon': true } },
      { ...answers, installWhisper: true },
    )
    expect(plan.blockers).toHaveLength(0)
  })

  it('suggests the YouTube route when Whisper is skipped on a GPU-less machine', () => {
    const plan = buildSetupPlan({ ...base, gpu: { detected: false } }, answers)
    expect(plan.warnings.join(' ')).toMatch(/YouTube/i)
    expect(plan.warnings.join(' ')).toMatch(/no speaker labels/i)
  })

  it('tells someone with an OpenRouter key that it can transcribe for them, and nobody else', () => {
    const said = (provider: 'openrouter' | 'gemini', gpu: boolean) =>
      buildSetupPlan({ ...base, gpu: { detected: gpu } }, { ...answers, provider }).warnings.join(' ')
    expect(said('openrouter', false)).toMatch(/OpenRouter key can transcribe/)
    expect(said('gemini', false)).not.toMatch(/OpenRouter/)
    expect(said('openrouter', true)).not.toMatch(/can transcribe/)
  })
})

describe('Input folder', () => {
  it('records the chosen folder without an enable step', () => {
    // The Input folder is part of the app — there is no add-on to enable,
    // only a folder to point at.
    const plan = buildSetupPlan(base, { ...answers, vaultPath: 'D:/Vault' })
    expect(step(plan, 'addon-obsidian-vault-addon')).toBeUndefined()
    expect(step(plan, 'vault-path')?.after).toBe('D:/Vault')
  })

  it('names a folder copied into Tomes by its name, not by where the copy is kept', () => {
    const plan = buildSetupPlan(base, { ...answers, vaultPath: '/inside/copies/Notes-Alpha', vaultLabel: 'Notes-Alpha' })
    expect(step(plan, 'vault-path')?.after).toBe('Notes-Alpha')
    expect(JSON.stringify(step(plan, 'vault-path'))).not.toContain('/inside')
  })

  it('never plans a write into the folder: there is no conversion step', () => {
    const plan = buildSetupPlan(base, { ...answers, vaultPath: 'D:/Vault' })
    expect(plan.steps.map((s) => s.id)).not.toContain('vault-convert')
  })

  it('adds no vault steps when no folder was chosen', () => {
    const plan = buildSetupPlan(base, answers)
    expect(plan.steps.some((s) => s.kind === 'vault')).toBe(false)
  })

  it('does not require a restart to adopt a vault lore source', () => {
    // The Input folder routes are always mounted; choosing a folder is pure
    // configuration.
    const plan = buildSetupPlan(base, { ...answers, vaultPath: 'D:/Vault' })
    expect(plan.restartRequired).toBe(false)
  })
})

describe('warnings', () => {
  it('warns before replacing existing custom routing', () => {
    const plan = buildSetupPlan(
      {
        ...base,
        routing: {
          version: 3,
          lastSelectedProvider: 'claudeCode',
          perPhase: { phase3: { target: 'cloud', cloudProvider: 'claudeCode', modelId: 'claude-opus-4-8' } },
        },
      },
      answers,
    )
    expect(plan.warnings.join(' ')).toMatch(/replaces that/i)
    expect(step(plan, 'routing')?.before).toMatch(/your own choice of AI for each step/)
  })

  it('points out the cheaper subscription path when one is available but declined', () => {
    const plan = buildSetupPlan({ ...base, cli: withClaudeCode }, answers)
    expect(plan.warnings.join(' ')).toMatch(/Claude Code is installed and signed in/i)
    expect(plan.warnings.join(' ')).toMatch(/allowance you already pay for/i)
  })

  // CPU-only Whisper was a warning here originally. It is now a hard blocker
  // requiring explicit acknowledgement — see the "Whisper GPU gate" block.
})

describe('restart handling', () => {
  it('a subscription CLI needs no enable step and no restart', () => {
    // The CLI bridges are part of the app; detection is the only gate.
    const plan = buildSetupPlan(
      { ...base, cli: withClaudeCode },
      { ...answers, subscription: 'claudeCode' },
    )
    expect(plan.steps.some((s) => s.kind === 'addon')).toBe(false)
    expect(plan.restartRequired).toBe(false)
  })

  it('still requires a restart when Whisper is newly installed', () => {
    // Audio transcription is the one genuine install — its routes mount at
    // startup, so a fresh install cannot serve traffic in this process.
    const plan = buildSetupPlan(base, { ...answers, installWhisper: true })
    expect(step(plan, 'addon-audio-addon')?.skipped).toBe(false)
    expect(plan.restartRequired).toBe(true)
  })

  it('does not require a restart for a routing-only change', () => {
    const plan = buildSetupPlan(base, answers)
    expect(plan.steps.some((s) => s.kind === 'addon')).toBe(false)
    expect(plan.restartRequired).toBe(false)
  })
})

describe('recommendedRouting', () => {
  it('routes mechanical phases to the subscription and prose to Gemini', () => {
    const { perPhase } = recommendedRouting('claudeCode')
    expect(perPhase.phase1).toMatchObject({ cloudProvider: 'claudeCode' })
    expect(perPhase.phase2).toMatchObject({ cloudProvider: 'claudeCode' })
    expect(perPhase.phase3).toMatchObject({ cloudProvider: 'gemini' })
    expect(perPhase.phase6).toMatchObject({ cloudProvider: 'gemini' })
  })

  it('falls back to Gemini everywhere with no subscription', () => {
    const { perPhase, savingPct } = recommendedRouting('none')
    for (const entry of Object.values(perPhase)) {
      expect(entry).toMatchObject({ cloudProvider: 'gemini' })
    }
    expect(savingPct).toBeGreaterThan(0)
  })

  it('quotes a bigger saving for the subscription path than Gemini-only', () => {
    expect(recommendedRouting('claudeCode').savingPct).toBeGreaterThan(
      recommendedRouting('none').savingPct,
    )
  })
})

describe('caption route — no local transcription', () => {
  // Without Whisper the user is importing YouTube captions, which carry no
  // speaker labels. Phase 1 has to infer who spoke and Phase 2 has to ask when
  // it can't, so both need Pro. Flash under-asks: it guesses an attribution
  // and moves on, and a confidently wrong speaker is worse than a question.
  it('puts Gemini Pro on every judgement phase', () => {
    const { perPhase } = recommendedRouting('none', { localTranscription: false })
    for (const phase of ['phase1', 'phase2', 'phase3', 'phase6'] as const) {
      expect(perPhase[phase]).toMatchObject({ cloudProvider: 'gemini', modelId: 'gemini-3.1-pro-preview' })
    }
  })

  it('leaves Flash on extras, which is extraction rather than inference', () => {
    const { perPhase } = recommendedRouting('none', { localTranscription: false })
    expect(perPhase.phase4).toMatchObject({ modelId: 'gemini-3.8-flash' })
  })

  it('overrides the subscription preset — attribution outranks cost here', () => {
    // Even with Claude Code available, the caption route wins: a cheap run
    // that misattributes half the dialogue is not a saving.
    const { perPhase } = recommendedRouting('claudeCode', { localTranscription: false })
    expect(perPhase.phase1).toMatchObject({ cloudProvider: 'gemini' })
  })

  it('does not apply when transcription is local', () => {
    const { perPhase } = recommendedRouting('none', { localTranscription: true })
    expect(perPhase.phase1).toMatchObject({ modelId: 'gemini-3.8-flash' })
  })

  it('is selected by the planner when Whisper is neither present nor being installed', () => {
    const plan = buildSetupPlan(base, answers)
    const routing = plan.steps.find((s) => s.id === 'routing')
    expect(routing?.detail).toMatch(/Gemini Pro to check names/i)
  })

  it('is NOT selected when Whisper is already installed', () => {
    const plan = buildSetupPlan(
      { ...base, addonsReady: { 'audio-addon': true } },
      answers,
    )
    expect(plan.steps.find((s) => s.id === 'routing')?.detail).not.toMatch(/Gemini Pro to check names/i)
  })

  it('is NOT selected when Whisper is being installed in this run', () => {
    const plan = buildSetupPlan(base, { ...answers, installWhisper: true })
    expect(plan.steps.find((s) => s.id === 'routing')?.detail).not.toMatch(/Gemini Pro to check names/i)
  })
})

describe('suggestions that change nothing by themselves', () => {
  const noCard = { ...base, gpu: { detected: false }, addonsReady: { [WHISPER_ADDON]: true } }

  it('suggests a spending limit only when none is set and steps are paid for', () => {
    const warns = (spendLimitUsd?: number, provider = answers.provider) =>
      buildSetupPlan({ ...base, spendLimitUsd }, { ...answers, provider }).warnings.some((w) => /spending limit/.test(w))
    expect([warns(0), warns(5), warns(undefined), warns(0, 'plan')]).toEqual([true, false, false, false])
  })

  it('offers cloud transcription on a computer with no graphics card', () => {
    const offered = (current: typeof base) => buildSetupPlan(current, answers).warnings.some((w) => /Cloud transcription/.test(w))
    expect(offered(noCard)).toBe(true)
    expect(offered({ ...noCard, gpu: { detected: true } })).toBe(false)
  })
})
