// "Set up the recommended configuration" wizard.
//
// Walks a new user from a blank install to the configuration this project's
// own A/B testing settled on: Craig + Whisper for transcription, an Obsidian
// vault for lore, and per-phase routing on one API key (OpenRouter, or paid
// Gemini), with the mechanical phases on a subscription CLI if there is one.
//
// Two design rules, both learned the hard way:
//
//   1. Only the key is kept before the user confirms an explicit before/after
//      diff, as soon as it is known to work: whoever pastes a key and closes the
//      wizard expects Settings to have it. The wizard is re-runnable — someone who has spent an evening
//      tuning per-phase routing must be able to open it, see exactly what it
//      would change, and back out. All the decision logic lives in
//      src/features/routing/lib/recommendedSetup.ts so it can be tested without React.
//
//   2. Detection comes from GET /api/system/cli-detect, NOT from the add-ons'
//      own routers. Those are mounted only after the add-on is enabled and the
//      server restarted, so on a first run they don't exist yet — the wizard
//      could never answer "do you have a Claude Code subscription?" from them.

import { CONNECTION_STATUS_CHANGED_EVENT, emitActiveProviderChanged } from '@/platform/lib/appEvents'
import { useCallback, useEffect, useRef, useState } from 'react'
import { toast } from 'sonner'
import { Button } from '@/platform/ui/button'
import { Input } from '@/platform/ui/input'
import { Label } from '@/platform/ui/label'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/platform/ui/dialog'
import { getProvidersSummary, putProviderKey, refreshProviders, SubscriptionSignIn, testProviderKey } from '@/features/providers'
import { getInputFolder, inputFolderLabel, pickInputFolder as chooseVaultFolder, setInputFolder } from '@/features/lore'
import { getRouting, putRouting } from '@shared/engine/routing/routing'
import {
  streamAddonInstall,
  type InstallLogEntry,
  CpuWhisperWarning,
  OldDriverWarning,
  PythonBlockedNotice,
} from '@/features/transcription'
import {
  buildSetupPlan,
  defaultKeyProvider,
  describeCli,
  detectBestSubscription,
  KEY_LABEL,
  keyStored,
  planIsNoop,
  WHISPER_ADDON,
  type CliDetect,
  type CurrentSetup,
  type KeyProvider,
  type SetupAnswers,
  type SetupPlan,
  cloudTranscriptionOffer,
} from '@/features/routing/lib/recommendedSetup'
import type { SubscriptionTarget } from '@/features/routing/lib/budgetMode'

type Step =
  | 'intro'
  | 'prereqs'
  | 'subscription'
  | 'key'
  | 'vault'
  | 'whisper'
  | 'review'
  | 'apply'
  | 'done'

const STEP_ORDER: Step[] = [
  'intro',
  'prereqs',
  'subscription',
  'key',
  'vault',
  'whisper',
  'review',
  'apply',
  'done',
]

/** External tools the recommended setup builds on. Links only — the wizard
 *  never downloads or executes anything from these. */
const PREREQS = [
  {
    name: 'Craig (Discord recording bot)',
    href: 'https://craig.chat',
    why: 'Records one audio track per player, so Tomes always knows who said what. The free tier is enough.',
  },
  {
    name: 'Obsidian',
    href: 'https://obsidian.md/download',
    why: 'Where your campaign lore lives. Tomes reads the vault, and only reads it, to ground names and places.',
  },
]

const KEY_CHOICES: Array<{ id: KeyProvider; title: string; about: string; keyPage: string }> = [
  {
    id: 'openrouter',
    title: 'OpenRouter (recommended)',
    about:
      'One key for the chronicle and, if this computer has no strong graphics card, for transcribing recordings too. You add credit first and pay as you go.',
    keyPage: 'https://openrouter.ai/keys',
  },
  {
    id: 'gemini',
    title: 'Google Gemini',
    about: 'A key from a Google account with billing switched on.',
    keyPage: 'https://aistudio.google.com/apikey',
  },
]

export function RecommendedSetupWizard({
  open,
  onOpenChange,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
}) {
  const [step, setStep] = useState<Step>('intro')
  const [loading, setLoading] = useState(false)
  const [current, setCurrent] = useState<CurrentSetup | null>(null)
  const [answers, setAnswers] = useState<SetupAnswers>({
    provider: 'openrouter',
    installWhisper: false,
    acceptedCpuWhisper: false,
    subscription: 'none',
    vaultPath: null,
  })
  const [keyInput, setKeyInput] = useState('')
  const [vaultLabel, setVaultLabel] = useState<string | null>(null)
  const [scanning, setScanning] = useState(false)
  const [logs, setLogs] = useState<InstallLogEntry[]>([])
  const [applying, setApplying] = useState(false)
  const [applyError, setApplyError] = useState<string | null>(null)
  /** Why the key typed was turned down, shown beside it. */
  const [keyError, setKeyError] = useState<string | null>(null)
  const [tryingKey, setTryingKey] = useState(false)
  /** A key was kept in this sitting, so Back still reaches the key page. */
  const [keptKey, setKeptKey] = useState(false)
  /** The plan whose sign-in steps are open. */
  const [signingIn, setSigningIn] = useState<SubscriptionTarget | null>(null)
  const [restartNeeded, setRestartNeeded] = useState(false)
  const logRef = useRef<HTMLDivElement>(null)
  /** What an apply that stopped had already done, so the next leaves it be. */
  const applied = useRef(new Map<string, string>())

  // --- load current state --------------------------------------------------
  const refresh = useCallback(async () => {
    setLoading(true)
    try {
      const [providers, routing, addonsRes, cliRes, sysRes, inputRes, settings] = await Promise.all([
        getProvidersSummary().catch(() => null),
        getRouting().catch(() => null),
        // GET /api/addons responds { addons: [...] }, and each row's readiness
        // flag is `enabled` (which is addon.isReady() — prerequisites present),
        // NOT `ready`/`installed`. Getting this wrong left `current` null and
        // silently blanked every step that renders detection results.
        fetch('/api/addons')
          .then((r) => (r.ok ? r.json() : null))
          .catch(() => null),
        fetch('/api/system/cli-detect').then((r) => (r.ok ? r.json() : null)).catch(() => null),
        fetch('/api/system/info').then((r) => (r.ok ? r.json() : null)).catch(() => null),
        getInputFolder().catch(() => null),
        fetch('/api/settings').then((r) => (r.ok ? r.json() : null)).catch(() => null),
      ])

      const addonsReady: Record<string, boolean> = {}
      const addonRows = Array.isArray((addonsRes as { addons?: unknown } | null)?.addons)
        ? ((addonsRes as { addons: Array<{ name: string; enabled?: boolean }> }).addons)
        : []
      for (const a of addonRows) addonsReady[a.name] = a.enabled === true

      const cli: CliDetect = cliRes ?? {
        claudeCode: { installed: false, version: null, authenticated: false, loaded: false },
        codex: { installed: false, version: null, authenticated: false, loaded: false },
        restartRequired: false,
      }

      const next: CurrentSetup = {
        geminiConfigured: Boolean(providers?.configured?.includes('gemini')),
        openrouterConfigured: Boolean(providers?.configured?.includes('openrouter')),
        routing: routing ?? null,
        addonsReady,
        cli,
        inputFolder: inputRes?.set ? inputRes.path : '',
        inputFolderLabel: inputRes?.set ? inputFolderLabel(inputRes) : '',
        gpu: sysRes?.gpu ?? { detected: false },
        python: sysRes?.python,
        // Unread is not "none": only a limit known to be unset gets a suggestion.
        spendLimitUsd: settings ? (settings.runSpendCapUsd ?? 0) : undefined,
      }
      setCurrent(next)
      // Pre-select a subscription only when one is genuinely usable.
      setAnswers((a) => ({ ...a, provider: defaultKeyProvider(next), subscription: detectBestSubscription(cli) }))
    } catch (err) {
      // Without this, an unexpected response shape leaves `current` null and
      // every detection-dependent step renders as an empty panel with a live
      // Next button — which looks like the wizard works but silently isn't
      // reading anything. Fail visibly instead.
      console.error('[RecommendedSetupWizard] failed to read current setup:', err)
      toast.error(`Couldn't read the current setup: ${(err as Error).message}`)
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    if (open) {
      setStep('intro')
      setLogs([])
      setApplyError(null)
      setRestartNeeded(false)
      setKeyInput('')
      setKeyError(null)
      setKeptKey(false)
      setSigningIn(null)
      applied.current.clear()
      void refresh()
    }
  }, [open, refresh])

  // A sign-in that ended, here or in another part of the page: look again, and
  // choose the plan that has just become usable.
  useEffect(() => {
    if (!open) return
    const onChanged = async (e: Event) => {
      const tool = (e as CustomEvent<{ connection?: string }>).detail?.connection
      if (tool !== 'claudeCode' && tool !== 'codex') return
      const cli: CliDetect | null = await fetch('/api/system/cli-detect').then((r) => (r.ok ? r.json() : null)).catch(() => null)
      if (!cli) return
      setCurrent((c) => c && { ...c, cli })
      if (!cli[tool].installed || !cli[tool].authenticated) return
      setAnswers((a) => ({ ...a, subscription: tool }))
      setSigningIn((s) => (s === tool ? null : s))
    }
    const listener = (e: Event) => void onChanged(e)
    window.addEventListener(CONNECTION_STATUS_CHANGED_EVENT, listener)
    return () => window.removeEventListener(CONNECTION_STATUS_CHANGED_EVENT, listener)
  }, [open])

  useEffect(() => {
    logRef.current?.scrollTo({ top: logRef.current.scrollHeight })
  }, [logs])

  const plan: SetupPlan | null = current
    ? buildSetupPlan(current, { ...answers, vaultLabel })
    : null

  /**
   * Ask for a folder window and note the folder chosen. A folder chosen in the
   * computer's own window is only set when the plan is applied; when Tomes
   * falls back to the browser's folder window (Docker, cloud), the copy is
   * already saved and becomes the Input folder straight away.
   */
  async function pickVaultFolder() {
    setScanning(true)
    try {
      const picked = await chooseVaultFolder({
        // Long enough to still be there when the folder window closes.
        onUnavailable: (detail) => toast.info(detail, { id: 'folder-window', duration: 30_000 }),
      })
      if (!picked.ok) {
        if (picked.reason !== 'cancelled') {
          toast.error(`Couldn't open the folder picker: ${picked.detail ?? picked.reason}`)
        }
        return
      }
      toast.dismiss('folder-window')
      setAnswers((a) => ({ ...a, vaultPath: picked.path }))
      setVaultLabel(
        inputFolderLabel({
          path: picked.path,
          name: picked.name ?? '',
          browserCopy: Boolean(picked.browserCopy),
          inputHostLabel: '',
        }),
      )
    } finally {
      setScanning(false)
    }
  }

  function go(dir: 1 | -1) {
    const i = STEP_ORDER.indexOf(step)
    let next = i + dir
    // Skip the key step entirely when the key to use is already stored.
    if (STEP_ORDER[next] === 'key' && current && answers.provider !== 'plan' && keyStored(current, answers.provider) && !keptKey) next += dir
    setStep(STEP_ORDER[Math.max(0, Math.min(STEP_ORDER.length - 1, next))])
  }

  function close() {
    // A key on trial is about to be kept or refused: stay to say which.
    if (tryingKey) return
    if (keyInput.trim()) {
      toast.warning(`Your ${KEY_LABEL[answers.provider as KeyProvider]} key was not saved. Press Next after pasting it, or add it in Settings.`)
    }
    onOpenChange(false)
  }

  /** Next, once the key page has a key that works, now saved, or needs none. */
  async function leaveKey() {
    const { provider } = answers
    const key = keyInput.trim()
    if (provider === 'plan' || (!key && current && keyStored(current, provider))) return go(1)
    if (!key) {
      setKeyError(`Paste your ${KEY_LABEL[provider]} key first.`)
      return
    }
    setTryingKey(true)
    try {
      const test = await testProviderKey(provider, key)
      if (!test.ok) {
        setKeyError(test.error ?? 'The key could not be checked.')
        return
      }
      await putProviderKey(provider, key)
      await refreshProviders()
      setCurrent((c) => c && { ...c, [provider === 'gemini' ? 'geminiConfigured' : 'openrouterConfigured']: true })
      setKeptKey(true)
      setKeyInput('')
      go(1)
    } catch (err) {
      setKeyError((err as Error).message)
    } finally {
      setTryingKey(false)
    }
  }

  // --- apply ---------------------------------------------------------------
  async function apply() {
    if (!plan || !current) return
    setApplying(true)
    setApplyError(null)
    setStep('apply')
    setLogs([])
    const log = (line: string, stream: 'stdout' | 'stderr' = 'stdout') =>
      setLogs((l) => [...l, { stream, line }])

    try {
      for (const s of plan.steps) {
        if (s.skipped || applied.current.get(s.id) === s.after) {
          log(`• ${s.label} — already done, skipping.`)
          continue
        }

        if (s.kind === 'addon') {
          const addonName = s.id.replace(/^addon-/, '')
          log(`Installing ${addonName}…`)
          const { exitCode } = await streamAddonInstall(addonName, (entry) => setLogs((l) => [...l, entry]))
          if (exitCode !== 0) throw new Error(`${addonName} install exited ${exitCode} — see the log above.`)
          log(`${addonName} done.`)
          applied.current.set(s.id, s.after)
          continue
        }

        if (s.id === 'vault-path') {
          log(`Setting the Input folder to ${vaultLabel ?? answers.vaultPath}…`)
          const status = await setInputFolder(answers.vaultPath ?? '')
          log(status ? 'Input folder set.' : 'Kept the Input folder you had.')
          applied.current.set(s.id, s.after)
          continue
        }

        if (s.id === 'routing') {
          log('Saving which AI does each step…')
          const existing = current.routing
          await putRouting({
            version: 3,
            lastSelectedProvider:
              answers.provider === 'openrouter'
                ? 'openrouter'
                : answers.provider === 'plan' && answers.subscription !== 'none'
                  ? answers.subscription
                  : (existing?.lastSelectedProvider ?? 'gemini'),
            geminiTier: existing?.geminiTier ?? 'paid',
            perPhase: plan.perPhase,
            ...(existing?.wrapped && { wrapped: existing.wrapped }),
          })
          emitActiveProviderChanged()
          log('Which AI does each step is saved.')
        }
      }

      setRestartNeeded(plan.restartRequired)
      log('')
      log('All done.')
      toast.success('Recommended setup applied.')
      setStep('done')
      await refresh()
    } catch (err) {
      const message = (err as Error).message
      setApplyError(message)
      log(message, 'stderr')
      toast.error(`Setup stopped: ${message}`)
    } finally {
      setApplying(false)
    }
  }

  const sub = answers.subscription

  return (
    <Dialog open={open} onOpenChange={(next) => (next ? onOpenChange(true) : close())}>
      <DialogContent className="max-h-[85vh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>Set up the recommended configuration</DialogTitle>
          <DialogDescription>
            The combination that produced the best results in testing. A key is saved once it works;
            nothing else changes until you confirm the summary at the end.
          </DialogDescription>
        </DialogHeader>

        {loading && (
          <div className="space-y-1 text-sm text-muted-foreground">
            <p>Checking what's already set up on this computer…</p>
            {/* This genuinely takes a few seconds: it runs `claude --version`
                and `codex --version`, and asks the graphics driver what card
                you have. Saying so beats an unexplained pause. */}
            <p className="text-xs">
              Looking for an existing API key, a Claude Code or Codex sign-in, and your graphics card.
              This takes a few seconds and changes nothing.
            </p>
          </div>
        )}

        {!loading && step === 'intro' && current && (
          <div className="space-y-3 text-sm">
            <p>This will walk through four things:</p>
            <ol className="ml-5 list-decimal space-y-1 text-muted-foreground">
              <li>
                Whether you pay for Claude or ChatGPT. If you do, you can sign in here and that plan does
                part of the work, or all of it.
              </li>
              <li>An API key for the AI that writes the chronicle: OpenRouter, or paid Gemini.</li>
              <li>Optionally installing transcription, which turns recordings into text.</li>
              <li>Which AI does each step, balancing cost against quality.</li>
            </ol>
            <div className="rounded-md border border-border bg-muted/30 p-3">
              <p className="font-medium">What we found on this machine</p>
              <ul className="mt-1 space-y-0.5 text-muted-foreground">
                <li>OpenRouter key: {current.openrouterConfigured ? 'already stored' : 'not set'}</li>
                <li>Gemini key: {current.geminiConfigured ? 'already stored' : 'not set'}</li>
                <li>{describeCli('claudeCode', current.cli.claudeCode)}</li>
                <li>{describeCli('codex', current.cli.codex)}</li>
                <li>
                  Graphics card:{' '}
                  {current.gpu.detected
                    ? `${current.gpu.name ?? 'detected'}${current.gpu.vramGb ? ` (${current.gpu.vramGb} GB)` : ''}${current.gpu.driverOk === false ? ' — its driver is too old for transcription to use it' : ''}`
                    : 'none found, so turning recordings into text would be slow'}
                </li>
              </ul>
            </div>
          </div>
        )}

        {!loading && step === 'prereqs' && (
          <div className="space-y-3 text-sm">
            <p>
              Two other tools the recommended setup builds on. You install them yourself; these are links.
            </p>
            {PREREQS.map((p) => (
              <div key={p.name} className="rounded-md border border-border p-3">
                <a
                  href={p.href}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="font-medium underline"
                >
                  {p.name} ↗
                </a>
                <p className="mt-1 text-muted-foreground">{p.why}</p>
              </div>
            ))}
            <p className="text-muted-foreground">
              Neither is required to continue — you can add them later.
            </p>
          </div>
        )}

        {!loading && step === 'key' && (
          <div className="space-y-3 text-sm">
            <p>Which AI should write your chronicles? You can change this later in Settings.</p>
            <div className="space-y-2">
              {sub !== 'none' && (
                <label
                  className={`flex cursor-pointer items-start gap-2 rounded-md border p-3 ${
                    answers.provider === 'plan' ? 'border-primary' : 'border-border'
                  }`}
                >
                  <input
                    type="radio"
                    name="key-provider"
                    className="mt-1"
                    disabled={tryingKey}
                    checked={answers.provider === 'plan'}
                    onChange={() => {
                      setAnswers((a) => ({ ...a, provider: 'plan' }))
                      setKeyInput('')
                      setKeyError(null)
                    }}
                  />
                  <span>
                    <span className="font-medium">
                      No key: my {sub === 'claudeCode' ? 'Claude' : 'ChatGPT'} plan does everything
                    </span>
                    <span className="block text-muted-foreground">
                      Nothing more to pay. It asks fewer questions and picks weaker quotes and funny moments
                      than with a key, and uses more of your plan.
                    </span>
                  </span>
                </label>
              )}
              {KEY_CHOICES.map((choice) => (
                <label
                  key={choice.id}
                  className={`flex cursor-pointer items-start gap-2 rounded-md border p-3 ${
                    answers.provider === choice.id ? 'border-primary' : 'border-border'
                  }`}
                >
                  <input
                    type="radio"
                    name="key-provider"
                    className="mt-1"
                    disabled={tryingKey}
                    checked={answers.provider === choice.id}
                    onChange={() => {
                      setAnswers((a) => ({ ...a, provider: choice.id }))
                      setKeyInput('')
                      setKeyError(null)
                    }}
                  />
                  <span>
                    <span className="font-medium">{choice.title}</span>
                    <span className="block text-muted-foreground">{choice.about}</span>
                    <a href={choice.keyPage} target="_blank" rel="noopener noreferrer" className="underline">
                      Get a key ↗
                    </a>
                  </span>
                </label>
              ))}
            </div>
            {answers.provider !== 'plan' && (
              <>
                <Label htmlFor="wizard-api-key">Your {KEY_LABEL[answers.provider]} API key</Label>
                <Input
                  id="wizard-api-key"
                  type="password"
                  autoComplete="off"
                  placeholder="Paste your key"
                  disabled={tryingKey}
                  value={keyInput}
                  onChange={(e) => {
                    setKeyInput(e.target.value)
                    setKeyError(null)
                  }}
                  aria-invalid={keyError !== null}
                  aria-describedby={keyError ? 'wizard-key-error' : undefined}
                />
                {keyError && (
                  <p
                    id="wizard-key-error"
                    role="alert"
                    className="rounded-md border border-destructive/50 bg-destructive/10 p-3"
                  >
                    {keyError} The key has not been saved.
                  </p>
                )}
                <p className="text-muted-foreground">
                  Tried when you press Next, saved if it works, and kept encrypted on this computer. It is never
                  sent anywhere except to{' '}
                  {answers.provider === 'openrouter' ? 'OpenRouter' : 'Google'}.
                </p>
                {current && keyStored(current, answers.provider) && (
                  <p className="text-muted-foreground">
                    A key is already stored — leave this blank to keep it.
                  </p>
                )}
              </>
            )}
          </div>
        )}

        {!loading && step === 'subscription' && current && (
          <div className="space-y-3 text-sm">
            <p>
              If you already pay for Claude or ChatGPT, that plan can do part of the work, so you spend
              less on a key, or all of it, with no key.
            </p>
            <div className="space-y-2">
              {(['claudeCode', 'codex'] as SubscriptionTarget[]).map((target) => {
                const probe = target === 'claudeCode' ? current.cli.claudeCode : current.cli.codex
                const usable = probe.installed && probe.authenticated
                return (
                  <div key={target} className={`space-y-3 rounded-md border p-3 ${sub === target ? 'border-primary' : 'border-border'}`}>
                    <label className={`flex items-start gap-2 ${usable ? 'cursor-pointer' : ''}`}>
                      <input
                        type="radio"
                        name="subscription"
                        className="mt-1"
                        checked={sub === target}
                        disabled={!usable}
                        onChange={() => setAnswers((a) => ({ ...a, subscription: target }))}
                      />
                      <span>
                        <span className="font-medium">
                          {target === 'claudeCode' ? 'Yes — Claude Code' : 'Yes — Codex (ChatGPT)'}
                        </span>
                        <span className="block text-muted-foreground">{describeCli(target, probe)}</span>
                      </span>
                    </label>
                    {!usable && signingIn !== target && (
                      <Button size="sm" variant="outline" onClick={() => setSigningIn(target)}>
                        Sign in to {target === 'claudeCode' ? 'Claude Code' : 'Codex'}…
                      </Button>
                    )}
                    {!usable && signingIn === target && <SubscriptionSignIn tool={target} />}
                  </div>
                )
              })}
              <label
                className={`flex cursor-pointer items-start gap-2 rounded-md border p-3 ${
                  sub === 'none' ? 'border-primary' : 'border-border'
                }`}
              >
                <input
                  type="radio"
                  name="subscription"
                  className="mt-1"
                  checked={sub === 'none'}
                  onChange={() =>
                    setAnswers((a) => ({
                      ...a,
                      subscription: 'none',
                      provider: a.provider === 'plan' && current ? defaultKeyProvider(current) : a.provider,
                    }))
                  }
                />
                <span>
                  <span className="font-medium">No — use my API key for everything</span>
                  <span className="block text-muted-foreground">
                    Your key pays for every step. You pay for what you use.
                  </span>
                </span>
              </label>
            </div>
          </div>
        )}

        {!loading && step === 'vault' && (
          <div className="space-y-3 text-sm">
            <p>
              Choose the Input folder: a folder of campaign notes Tusk's Tomes uses to get names and
              places right. The folder is <strong>only ever read</strong>, never modified.
            </p>
            <p className="text-muted-foreground">
              We can't install Obsidian for you — but you don't need it to use this. Any folder of notes
              works. If you'd like the full Obsidian experience,{' '}
              <a
                href="https://obsidian.md/download"
                target="_blank"
                rel="noopener noreferrer"
                className="underline"
              >
                download it here ↗
              </a>
              .
            </p>

            <div className="flex items-center gap-2">
              <Button variant="secondary" onClick={pickVaultFolder} disabled={scanning}>
                {scanning ? 'Reading…' : answers.vaultPath ? 'Choose a different folder' : 'Choose folder…'}
              </Button>
              {answers.vaultPath && (
                <Button
                  variant="ghost"
                  onClick={() => {
                    setAnswers((a) => ({ ...a, vaultPath: null }))
                    setVaultLabel(null)
                  }}
                >
                  Skip lore
                </Button>
              )}
            </div>

            {answers.vaultPath && (
              <p className="break-all font-mono text-xs text-muted-foreground">{vaultLabel ?? answers.vaultPath}</p>
            )}
            {!answers.vaultPath && current?.inputFolder && (
              <p className="text-xs text-muted-foreground">
                Already using <span className="break-all font-mono">{current.inputFolderLabel || current.inputFolder}</span>. Leave this as it
                is to keep it.
              </p>
            )}
          </div>
        )}

        {!loading && step === 'whisper' && current && current.addonsReady[WHISPER_ADDON] === true && (
          <div className="space-y-3 text-sm">
            <p className="font-medium">Transcription is already installed.</p>
            <p className="text-muted-foreground">Nothing to do here. Press Next.</p>
            {!current.gpu.detected && <p className="text-muted-foreground">{cloudTranscriptionOffer()}</p>}
          </div>
        )}

        {!loading && step === 'whisper' && current && current.addonsReady[WHISPER_ADDON] !== true && (
          <div className="space-y-3 text-sm">
            <label className="flex cursor-pointer items-start gap-2">
              <input
                type="checkbox"
                className="mt-1"
                checked={answers.installWhisper}
                onChange={(e) => setAnswers((a) => ({ ...a, installWhisper: e.target.checked }))}
              />
              <span>
                <span className="font-medium">Install transcription, to turn recordings into text</span>
                <span className="block text-muted-foreground">
                  This downloads the speech-to-text model, around <strong>1.5 GB</strong>, into a folder
                  of its own (<code>vendor/python-venv</code>). Nothing is installed outside that folder,
                  and uninstalling removes all of it.
                </span>
              </span>
            </label>
            {answers.installWhisper && current.python && !current.python.supported && (
              <PythonBlockedNotice found={current.python.found} version={current.python.version} />
            )}
            {current.gpu.driverOk === false && answers.installWhisper && (
              <OldDriverWarning driver={current.gpu.driver} />
            )}
            {!current.gpu.detected && answers.installWhisper && (
              <CpuWhisperWarning
                accepted={answers.acceptedCpuWhisper}
                onAcceptedChange={(next) =>
                  setAnswers((a) => ({ ...a, acceptedCpuWhisper: next }))
                }
              />
            )}
          </div>
        )}

        {!loading && step === 'review' && plan && (
          <div className="space-y-3 text-sm">
            <p className="font-medium">This is everything that will change:</p>
            <ul className="space-y-2">
              {plan.steps.map((s) => (
                <li
                  key={s.id}
                  className={`rounded-md border p-3 ${s.skipped ? 'border-border opacity-60' : 'border-border'}`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-medium">{s.label}</span>
                    {s.skipped && <span className="text-xs text-muted-foreground">no change</span>}
                  </div>
                  <p className="mt-1 text-muted-foreground">{s.detail}</p>
                  {!s.skipped && (
                    <p className="mt-1 font-mono text-xs text-muted-foreground">
                      {s.before} → {s.after}
                    </p>
                  )}
                </li>
              ))}
            </ul>

            {plan.blockers.length > 0 && (
              <div className="rounded-md border border-destructive/50 bg-destructive/10 p-3">
                <p className="font-medium">Can't apply yet</p>
                <ul className="ml-5 list-disc text-muted-foreground">
                  {plan.blockers.map((b) => (
                    <li key={b}>{b}</li>
                  ))}
                </ul>
              </div>
            )}

            {plan.warnings.map((w) => (
              <p key={w} className="rounded-md border border-amber-500/40 bg-amber-500/10 p-3 text-muted-foreground">
                {w}
              </p>
            ))}

            {plan.restartRequired && (
              <p className="text-muted-foreground">
                An add-on is being enabled, so the server will need restarting afterwards before the new
                provider can be used. You will be reminded.
              </p>
            )}
          </div>
        )}

        {(step === 'apply' || step === 'done') && (
          <div className="space-y-3 text-sm">
            <div
              ref={logRef}
              className="max-h-64 overflow-y-auto rounded-md border border-border bg-muted/30 p-3 font-mono text-xs"
            >
              {logs.map((l, i) => (
                <div key={i} className={l.stream === 'stderr' ? 'text-destructive' : ''}>
                  {l.line}
                </div>
              ))}
            </div>
            {applyError && (
              <p className="rounded-md border border-destructive/50 bg-destructive/10 p-3">
                Set-up stopped here. What is listed above is done; the rest has not been changed. Go back
                to the summary to try again.
              </p>
            )}
            {step === 'done' && !applyError && restartNeeded && (
              <div className="space-y-2 rounded-md border border-amber-500/40 bg-amber-500/10 p-3">
                <p className="font-medium">One last step — restart Tusk's Tomes</p>
                <p className="text-muted-foreground">
                  New features only load when the app starts up, so they aren't active yet.
                </p>
                <ol className="ml-5 list-decimal text-muted-foreground">
                  <li>Close this browser tab.</li>
                  <li>
                    Close the black <strong>Tusk's Tomes</strong> window that's running in the background.
                  </li>
                  <li>
                    Start it again by double-clicking <code>Start_Tusks_Tomes.bat</code> in the Tusk's
                    Tomes folder. Your browser will reopen on its own.
                  </li>
                </ol>
                <p className="text-muted-foreground">
                  In Docker, press <strong>Restart</strong> beside Tomes in Docker Desktop instead, then
                  reload this page.
                </p>
                <p className="text-muted-foreground">
                  Everything you've just set up is saved — you won't need to do this again.
                </p>
              </div>
            )}
          </div>
        )}

        <DialogFooter className="gap-2">
          {step !== 'apply' && step !== 'done' && (
            <>
              <Button variant="ghost" disabled={tryingKey} onClick={() => (step === 'intro' ? close() : go(-1))}>
                {step === 'intro' ? 'Cancel' : 'Back'}
              </Button>
              {step === 'review' && plan && plan.blockers.length === 0 && planIsNoop(plan) ? (
                <Button onClick={close}>Nothing left to change: close</Button>
              ) : step === 'review' ? (
                <Button onClick={apply} disabled={!plan || plan.blockers.length > 0 || applying}>
                  Apply
                </Button>
              ) : (
                <Button onClick={() => (step === 'key' ? void leaveKey() : go(1))} disabled={loading || tryingKey}>
                  {tryingKey ? 'Trying the key…' : 'Next'}
                </Button>
              )}
            </>
          )}
          {step === 'apply' && (
            applyError ? (
              <>
                <Button variant="ghost" onClick={close}>
                  Close
                </Button>
                <Button onClick={() => setStep('review')}>Back to the summary</Button>
              </>
            ) : (
              <Button disabled>Applying…</Button>
            )
          )}
          {step === 'done' && <Button onClick={close}>Close</Button>}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
