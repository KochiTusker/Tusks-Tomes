// Pipeline tuning — one card for every optional quality/cost adjustment.
//
// Replaces three separate full-width cards (alias hints, quote reassembly,
// vault retrieval) that each spent ~150px explaining themselves in prose.
// Same three settings, same defaults, same endpoint — the change is purely
// presentational: one scannable line each, with the rationale, measurements
// and caveats folded behind an ⓘ.
//
// Each row also carries an "impact" chip showing the measured effect, so a
// new user can tell at a glance which switches matter without reading a
// word of the detail.

import { apiJson } from '@shared/engine/platform/apiClient'
import { useEffect, useState } from 'react'
import { toast } from 'sonner'
import { Loader2, SlidersHorizontal, AlertTriangle } from 'lucide-react'
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/platform/ui/card'
import { InfoHint } from '@/platform/ui/info-hint'
import { saveSettings } from '@/platform/lib/saveSettings'
import { clearSavedReplies, savedRepliesSummary } from '@shared/engine/pipeline/chunkReuse'
import { DESK, placeName } from '@/platform/lib/look'
import { RunSpendLimit } from './RunSpendLimit'

type TuningSettings = {
  serverRuns: boolean
  phase1AliasHints: boolean
  reassembleQuotes: boolean
  retrieveVaultKb: boolean
  reuseChunkReplies: boolean
  claudeCodeCacheLore: boolean
  loreCards: boolean
  sessionLedger: boolean
  carryLedger: boolean
  wholeSessionQuestions: boolean
  parallelPrep: boolean
  sessionRolls: boolean
  campaignWrapped: boolean
}

type RowDef = {
  key: keyof TuningSettings
  title: string
  /** One line, plain language. Everything else goes in the hint. */
  blurb: string
  /** Measured effect, shown as a chip. Keep it short and factual. */
  impact: string
  impactTone: 'good' | 'neutral'
  hintLabel: string
  hint: React.ReactNode
  /** Rendered in amber under the row when the setting is ON. */
  caveat?: React.ReactNode
}

/** In the new look these have a card of their own among the add-ons. */
const ADD_ONS: readonly (keyof TuningSettings)[] = ['sessionRolls', 'campaignWrapped']

const ROWS: RowDef[] = [
  {
    key: 'serverRuns',
    title: 'Keep runs going when the page closes',
    blurb: 'Tomes writes the chronicle itself, so you can close the page and come back to it later.',
    impact: 'Same chronicle, same cost',
    impactTone: 'good',
    hintLabel: 'About runs that keep going',
    hint: (
      <>
        <p className="mb-2">
          With this on, Tomes writes the chronicle in the background, so closing the page doesn&apos;t stop it. Any page you open shows the run: which step it is in, how far along, what it
          has cost, and whether it needs you to answer a question or press Resume.
        </p>
        <p className="mb-2">
          You choose what to write before you begin. One chronicle is written at a time; start another and it
          waits its turn. If Tomes or the computer restarts, the finished parts are kept and one press of Resume
          carries on.
        </p>
        <p>
          A run paid for by an API key always has a spending limit: yours, or about twice its estimate if you
          have not set one.
        </p>
      </>
    ),
    caveat: (
      <>
        Tomes itself has to stay open. It covers new chronicles, Reforge and what you add to a finished one.
        Tidying a caption file and repairing a missing part still need the page. A Gemini key locked to a web
        page can&apos;t be used: change the key, or turn this off and the page writes the chronicle itself.
      </>
    ),
  },
  {
    key: 'parallelPrep',
    title: 'Run prep steps side by side',
    blurb: 'Grounding, the audit, extras and condense send up to three chunks at once instead of one after another.',
    impact: 'Faster runs, same cost',
    impactTone: 'good',
    hintLabel: 'About running prep steps side by side',
    hint: (
      <>
        <p className="mb-2">
          The steps that prepare your session (grounding, the audit, extras and condense) look at each chunk
          on its own, so Tomes can send up to three chunks at once and wait for them together. The same
          chunks are sent with the same words, so the cost is the same; the run just finishes sooner. Each
          step still hands its chunks on in order, so progress, pausing and resuming work as before.
        </p>
        <p className="mb-2">
          The chronicle itself is still written one part after another, because each part reads the one
          before it.
        </p>
        <p>
          If your provider or plan says to slow down (a rate limit), the rest of that step goes one chunk at a time
          and the chunk that was turned away is sent again, so nothing is lost. A free Gemini key, a free
          OpenRouter model and a local model always go one at a time.
        </p>
      </>
    ),
    caveat: (
      <>
        Takes effect from your next run. A spending limit can be passed by up to two chunks, since they
        were already on their way. Turn it off if your plan or provider keeps saying to slow down.
      </>
    ),
  },
  {
    key: 'wholeSessionQuestions',
    title: 'Check questions against the whole session',
    blurb: 'Before Tomes asks you anything, it reads all its questions together, knowing how the whole session went.',
    impact: 'Fewer repeated questions, and each says where you were and why it matters',
    impactTone: 'good',
    hintLabel: 'About checking questions against the whole session',
    hint: (
      <>
        <p className="mb-2">
          The audit reads your session a part at a time, so two parts can ask you the same thing, or one
          can ask what another part answers. With this on, each part also leaves a short note of what
          happened in it. One last AI request then reads every note, every question and what the rest of
          the session says about each.
        </p>
        <p className="mb-2">
          Questions with the same answer become one. A question is left out only when the AI can point at
          the line in your transcript that answers it. Each one that is left says where in the story you
          were and what the chronicle would get wrong without your answer.
        </p>
        <p>If that last request fails, you are asked the questions as they were. An audit on a local model is unchanged.</p>
      </>
    ),
    caveat: (
      <>
        One more AI request per session, and only when there is something to ask. Off by default until it
        has been tried on real sessions.
      </>
    ),
  },
  {
    key: 'sessionLedger',
    title: 'Keep a session ledger',
    blurb: 'The chronicle remembers what the session has already settled, explains only what a newcomer would ask, and ends each part at a scene break.',
    impact: 'Chronicle: smoother joins, nothing looked up twice',
    impactTone: 'good',
    hintLabel: 'About the session ledger',
    hint: (
      <>
        <p className="mb-2">
          The audit also lists a few questions someone new to your campaign would ask about each part
          (who is this, where are they, why). Before a part is written, Tomes looks for the answers
          itself, with no extra AI call: in what the session has already settled, the part itself, the
          part before, earlier in the session, then your lore. What it finds goes into a short ledger
          that travels with the rest of the chronicle, so nothing is looked up twice. A question
          nothing answers comes with a reminder to use only what that part shows, so the AI doesn&apos;t
          invent an answer.
        </p>
        <p className="mb-2">
          The AI also adds a two-line &ldquo;where we are&rdquo; note after each part, which goes into the
          ledger and never into your chronicle. A note that carries a name that sounds like one in your
          lore but isn&apos;t (a misheard name) is left out, so a mistake isn&apos;t carried forward.
          Parts now end at a scene break (the DM moving the story on, a divider or a long pause) where
          one falls near the end of a part.
        </p>
        <p>The ledger stays small (about 1,500 tokens at most). A chronicle written by a local model is unchanged.</p>
      </>
    ),
    caveat: (
      <>
        Takes effect from the audit of your next run. Off by default until a comparison run shows the
        chronicle is at least as good.
      </>
    ),
  },
  {
    key: 'carryLedger',
    title: 'Carry the ledger to the next session',
    blurb: 'With the session ledger on, each session starts knowing where the last one ended and who is who.',
    impact: 'Chronicle: a better start, no lore looked up again',
    impactTone: 'good',
    hintLabel: 'About carrying the ledger to the next session',
    hint: (
      <>
        <p className="mb-2">
          When a chronicle run finishes, Tomes keeps what its ledger settled (where the party ended up, who
          the people they met are), filed under the campaign and session number at the top of the page. The
          next session&apos;s run starts its ledger from that, so its first part already knows where things
          stand. It is kept in Tomes&apos; own storage, never in your lore folder, and never exported.
        </p>
        <p className="mb-2">
          Only the session just before is read, never a chain of older ones. Running a session again
          replaces what it saved. A line carrying a name that sounds like one in your lore but isn&apos;t
          is left out, so a name you have corrected since isn&apos;t carried on.
        </p>
        <p>
          The first time, when the session before has nothing saved, Tomes starts from that session&apos;s
          condensed chronicle in your saved chronicles instead: one small AI call (about 5,000 tokens) turns
          it into a starting ledger, kept so the call is made once. Without a condensed chronicle the run
          starts as it does today.
        </p>
      </>
    ),
    caveat: (
      <>
        Works only with &ldquo;Keep a session ledger&rdquo; on, and needs the campaign name and session
        number at the top of the page. Off by default until a comparison run shows the chronicle is at
        least as good.
      </>
    ),
  },
  {
    key: 'loreCards',
    title: 'Send lore as cards',
    blurb: 'Each chronicle chunk gets a short card for each character, place or thing it names, instead of your whole lore.',
    impact: 'Chronicle: lore no longer grows with your vault',
    impactTone: 'good',
    hintLabel: 'About sending lore as cards',
    hint: (
      <>
        <p className="mb-2">
          Today every chunk of the chronicle carries your whole lore, so a big vault costs a lot on every
          chunk. With this on, Tomes reads your notes itself (no AI) and gives each one a card: what it
          is, pronouns, class, and one line from the note. Each chunk is sent the cards of who and what it
          names, plus the chunk before, and a relationship your notes state (a property such as
          &ldquo;sibling: [[Name]]&rdquo;) only when both are in the chunk.
        </p>
        <p className="mb-2">
          The audit also checks every name in the transcript against your lore. A name your lore
          doesn&apos;t have that sounds like one it does (&ldquo;Morvin&rdquo; for Morvan) becomes a
          question for you, so a misheard name can&apos;t become a new character.
        </p>
        <p>Your notes are only read, never changed. A chronicle written by a local model still gets the whole lore; the name check runs on every connection.</p>
      </>
    ),
    caveat: (
      <>
        A detail that is only in the body of a note, not its first line or its properties, no longer
        reaches the chronicle. Off by default until a comparison run shows nothing is lost.
      </>
    ),
  },
  {
    key: 'claudeCodeCacheLore',
    title: 'Cache the lore on Claude Code',
    blurb: 'Claude Code reads your lore and instructions once per step and reuses them for every later chunk.',
    impact: 'Claude Code: lore read from cache after chunk 1',
    impactTone: 'good',
    hintLabel: 'About caching the lore on Claude Code',
    hint: (
      <>
        <p className="mb-2">
          Grounding, Chronicle and Condense send the same lore and instructions with every chunk. Gemini
          and OpenRouter already reuse that part from their cache. Claude Code only caches its own
          system prompt, so today it reads your whole lore again on every chunk.
        </p>
        <p className="mb-2">
          With this on, the part that never changes between chunks goes to Claude Code as part of its
          system prompt, and only the chunk itself goes as the message. The AI sees exactly the same
          words in the same order; only where they sit changes.
        </p>
        <p>
          Only Claude Code runs change. It counts against your subscription&apos;s usage, so this
          lets the same plan go further.
        </p>
      </>
    ),
  },
  {
    key: 'reuseChunkReplies',
    title: 'Skip unchanged chunks when you run a session again',
    blurb: 'A chunk sent exactly as before reuses the answer from last time instead of asking the AI again.',
    impact: 're-run of an unchanged session: no AI calls',
    impactTone: 'good',
    hintLabel: 'About skipping unchanged chunks',
    hint: (
      <>
        <p className="mb-2">
          Every answer the AI gives for a chunk is saved on this computer. When a later run would send
          the very same request again (same text, same lore, same settings, same model), the saved
          answer is used and nothing is charged.
        </p>
        <p className="mb-2">
          Change one part of a session and only the chunks that change run again, plus the ones that
          read them: the audit reads the grounded chunk, and each chronicle chunk reads how the one
          before it ended. An edit that adds or removes text moves the chunk boundaries after it, so
          those later chunks run again too.
        </p>
        <p>
          Reforge always asks afresh. Saved answers live in Tomes&apos; cache folder, capped at
          64&nbsp;MB, oldest removed first.
        </p>
      </>
    ),
    caveat: (
      <>
        Running a session again to get a <strong>different wording</strong> gives you the same wording
        while this is on. Press &ldquo;Forget saved answers&rdquo; below first.
      </>
    ),
  },
  {
    key: 'retrieveVaultKb',
    title: 'Send only relevant lore to Chronicle and Condense',
    blurb: 'Both steps receive just the notes your session mentions, instead of your whole vault.',
    impact: '−92% lore sent',
    impactTone: 'good',
    hintLabel: 'About lore retrieval',
    hint: (
      <>
        <p className="mb-2">
          Chronicle and Condense are the steps that receive your entire lore vault — every note,
          on every run. Chronicle is the heavier of the two: it sends the vault once per chunk of
          transcript, so a large vault is re-sent several times in a single run.
        </p>
        <p className="mb-2">
          On a vault past roughly 800,000 characters, Chronicle stops being merely expensive and
          starts failing outright — the lore alone no longer fits the model&apos;s context window,
          and no amount of caching helps, because cached text still occupies the window.
        </p>
        <p className="mb-2">
          Measured on a 2.13&nbsp;MB vault: <strong>2,228,864 → 176,196 characters</strong>, with
          all 17 referenced entities still present.
        </p>
        <p className="mb-2">
          Selection works on any vault layout — it matches note titles and frontmatter aliases,
          never folder names.
        </p>
        <p className="text-emerald-700 dark:text-emerald-400">
          This cannot silently lose lore: any note named in your chronicle is always included. A
          bad match can only send a few extra notes, never drop one.
        </p>
      </>
    ),
  },
  {
    key: 'reassembleQuotes',
    title: 'Reassemble fragmented quotes',
    blurb: 'Lets the Extras phase rejoin split speech into complete sentences before quoting it.',
    impact: 'quotes 70% → 93% complete',
    impactTone: 'good',
    hintLabel: 'About quote reassembly',
    hint: (
      <>
        <p className="mb-2">
          Transcription cuts each speaker into roughly two-second slices, so one spoken sentence is
          usually split across several lines with no punctuation. Quoting verbatim then lifts a
          single slice — which is how you get <em>“came back with that”</em> when the “I” was on
          the line above.
        </p>
        <p className="mb-2">
          With this on, the phase may rejoin a speaker’s consecutive fragments and restore
          punctuation, producing <em>“I came back with that.”</em>
        </p>
        <p>
          Measured across two chunks, five runs each, blind-judged: grammatically complete quotes
          rose <strong>70% → 93%</strong> and truncated quotes fell <strong>25% → 5%</strong>, with
          quote volume unchanged. Costs nothing extra — it is only a prompt change.
        </p>
      </>
    ),
    caveat: (
      <>
        Verbatim fidelity drops slightly: about <strong>one quote in six</strong> gets a light edit
        — usually a stutter dropped (<em>“stunning a strike”</em> → <em>“stunning strike”</em>),
        occasionally a word substituted. Leave this off if exact word-for-word accuracy matters more
        than readable sentences.
      </>
    ),
  },
  {
    key: 'phase1AliasHints',
    title: 'Use lore aliases to catch misheard names',
    blurb: 'Grounding gets phonetic hints from your lore index, for names transcription mangles.',
    impact: 'no extra cost',
    impactTone: 'neutral',
    hintLabel: 'About alias hints',
    hint: (
      <>
        <p className="mb-2">
          Grounding consumes your lore alias index to catch phonetic mishearings that exact
          matching misses — for example a name transcribed as <em>“more than vain”</em> is
          annotated as a suggestion for <em>“Morvan Vayne”</em>, which the model accepts or rejects
          from context.
        </p>
        <p className="mb-2">
          <strong>Zero extra cost</strong> — the hint just sits in the prompt.
        </p>
        <p>
          The matcher is tuned conservatively, so it will not catch every mishearing. For names it
          repeatedly gets wrong, a Glossary entry {DESK ? 'on' : 'in'} the {placeName('names')} is the reliable fix — that
          runs before any AI and is exact.
        </p>
      </>
    ),
  },
  {
    key: 'sessionRolls',
    title: 'Dice from Foundry (experimental)',
    blurb: 'Reads the dice file from Foundry and works out which rolls counted. A saved session with dice gets a Dice tab. Needs a Foundry module that is planned for Tomes 3.1. Off, it is hidden and nothing is deleted.',
    impact: 'Never touches a chronicle',
    impactTone: 'neutral',
    hintLabel: 'About dice from Foundry',
    hint: (
      <>
        <p className="mb-2">
          Needs the Tusk dice recorder, a module for Foundry that is planned for Tomes 3.1. You start it yourself, for one session or several at once, after their
          chronicles are finished. It sends only the parts of the transcript where dice were rolled to the AI you choose.
        </p>
        <p>
          It has been tried on invented evenings only. Anything it can&apos;t confirm twice over is kept for you to look at, never
          guessed.
        </p>
      </>
    ),
  },
  {
    key: 'campaignWrapped',
    title: 'Campaign Wrapped (experimental)',
    blurb: 'One list of what your campaign adds up to: who turned up, damage, times down, and the running jokes you want counted.',
    impact: 'Counting is free',
    impactTone: 'neutral',
    hintLabel: 'About Campaign Wrapped',
    hint: (
      <>
        <p className="mb-2">
          It reads the sessions you already saved, on your own computer, and counts. The list is in the Chronicle tab, below Saved chronicles.
        </p>
        <p>Damage and times down need the dice from Foundry, planned for Tomes 3.1. Off, the list is hidden and what you set up is kept.</p>
      </>
    ),
  },
]

/** What a feature asks before its switch goes off. `onOff` takes other settings
 *  that change with it. */
export type BeforeOff = (ask: { asking: boolean; onKeep: () => void; onOff: (also?: Record<string, unknown>) => void }) => React.ReactNode

/** `under` shows another feature's own options below its switch, while it is on. */
export function PipelineTuningCard({ under = {}, beforeOff = {} }: {
  under?: Partial<Record<keyof TuningSettings, React.ReactNode>>
  beforeOff?: Partial<Record<keyof TuningSettings, BeforeOff>>
}) {
  const [asking, setAsking] = useState<keyof TuningSettings | null>(null)
  const [settings, setSettings] = useState<TuningSettings | null>(null)
  const [saving, setSaving] = useState<string | null>(null)
  const [cap, setCap] = useState(0)
  const [savedCount, setSavedCount] = useState<number | null>(null)

  useEffect(() => {
    if (!settings?.reuseChunkReplies) return
    savedRepliesSummary()
      .then((s) => setSavedCount(s.count))
      .catch(() => setSavedCount(null))
  }, [settings?.reuseChunkReplies])

  async function forgetSaved() {
    setSaving('forgetSaved')
    try {
      await clearSavedReplies()
      setSavedCount(0)
      toast.success('Saved answers forgotten. The next run asks the AI for every chunk.')
    } catch (err) {
      toast.error(`Couldn't forget the saved answers: ${(err as Error).message}`)
    } finally {
      setSaving(null)
    }
  }

  useEffect(() => {
    void (async () => {
      try {
        const body = await apiJson<Partial<TuningSettings> & { runSpendCapUsd?: number }>('/api/settings', { errorMode: 'json' })
        setSettings({
          serverRuns: body.serverRuns === true,
          phase1AliasHints: body.phase1AliasHints === true,
          reassembleQuotes: body.reassembleQuotes === true,
          retrieveVaultKb: body.retrieveVaultKb === true,
          reuseChunkReplies: body.reuseChunkReplies === true,
          claudeCodeCacheLore: body.claudeCodeCacheLore === true,
          loreCards: body.loreCards === true,
          sessionLedger: body.sessionLedger === true,
          carryLedger: body.carryLedger === true,
          wholeSessionQuestions: body.wholeSessionQuestions === true,
          parallelPrep: body.parallelPrep !== false,
          sessionRolls: body.sessionRolls === true,
          campaignWrapped: body.campaignWrapped === true,
        })
        setCap(typeof body.runSpendCapUsd === 'number' ? body.runSpendCapUsd : 0)
      } catch (err) {
        console.warn('[PipelineTuningCard] failed to load settings:', err)
      }
    })()
  }, [])

  async function toggle(key: keyof TuningSettings, next: boolean, also: Record<string, unknown> = {}) {
    if (!settings) return
    setSaving(key)
    const prev = settings
    setSettings({ ...settings, [key]: next })
    try {
      await saveSettings({ ...also, [key]: next })
    } catch (err) {
      setSettings(prev)
      toast.error(`Couldn't save that setting: ${(err as Error).message}`)
    } finally {
      setSaving(null)
    }
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <SlidersHorizontal className="h-5 w-5" />
          Pipeline tuning
        </CardTitle>
        <CardDescription>
          Optional adjustments to output quality and cost. Every one starts <strong>off</strong>,
          {' '}except keeping runs going when the page closes and running prep steps side by side.
        </CardDescription>
      </CardHeader>
      <CardContent>
        {!settings ? (
          <div className="flex items-center gap-2 py-2 text-sm text-muted-foreground">
            <Loader2 className="h-4 w-4 animate-spin" />
            Loading settings…
          </div>
        ) : (
          <div className="divide-y divide-border/60 rounded-md border">
            {ROWS.filter((row) => !DESK || !ADD_ONS.includes(row.key)).map((row) => {
              const on = settings[row.key]
              return (
                <div key={row.key} className="p-3">
                  <label className="flex cursor-pointer items-start gap-3">
                    <input
                      type="checkbox"
                      className="mt-0.5 h-4 w-4 shrink-0"
                      checked={on}
                      disabled={saving === row.key}
                      onChange={(e) => (!e.target.checked && beforeOff[row.key] ? setAsking(row.key) : void toggle(row.key, e.target.checked))}
                    />
                    <span className="min-w-0 flex-1 space-y-0.5">
                      <span className="flex flex-wrap items-center gap-2">
                        <span className="text-sm font-medium">{row.title}</span>
                        <span
                          className={
                            row.impactTone === 'good'
                              ? 'rounded-full bg-emerald-600/15 px-2 py-0.5 text-[11px] font-semibold text-emerald-700 dark:text-emerald-400'
                              : 'rounded-full bg-muted px-2 py-0.5 text-[11px] font-semibold text-muted-foreground'
                          }
                        >
                          {row.impact}
                        </span>
                        <InfoHint label={row.hintLabel}>{row.hint}</InfoHint>
                        {saving === row.key && (
                          <Loader2 className="h-3 w-3 animate-spin text-muted-foreground" />
                        )}
                      </span>
                      <span className="block text-xs text-muted-foreground">{row.blurb}</span>
                    </span>
                  </label>
                  {row.caveat && on && (
                    <div className="mt-2 ml-7 flex items-start gap-2 rounded-md border border-amber-500/40 bg-amber-500/10 p-2 text-xs">
                      <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-600 dark:text-amber-500" />
                      <span className="text-muted-foreground">{row.caveat}</span>
                    </div>
                  )}
                  {on && saving !== row.key && under[row.key] && <div className="ml-7 mt-3">{under[row.key]}</div>}
                  {beforeOff[row.key]?.({
                    asking: asking === row.key,
                    onKeep: () => setAsking(null),
                    onOff: (also) => {
                      setAsking(null)
                      void toggle(row.key, false, also)
                    },
                  })}
                </div>
              )
            })}
            {settings.reuseChunkReplies && (
              <div className="flex flex-wrap items-center gap-3 p-3 text-xs" data-testid="saved-answers">
                <span className="text-muted-foreground">
                  {savedCount === null ? 'Saved answers' : `${savedCount} saved answer${savedCount === 1 ? '' : 's'}`}
                </span>
                <button
                  type="button"
                  className="rounded-md border px-2 py-1 font-medium hover:bg-muted disabled:opacity-50"
                  disabled={saving === 'forgetSaved' || savedCount === 0}
                  onClick={() => void forgetSaved()}
                >
                  Forget saved answers
                </button>
              </div>
            )}
            {!DESK && <RunSpendLimit limit={cap} />}
          </div>
        )}
      </CardContent>
    </Card>
  )
}
