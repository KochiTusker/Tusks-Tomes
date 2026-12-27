# Recommended settings

<sub>Last edited 25 December 2026. Last checked for Tomes 3.0.0</sub>

This doc tells you which settings to keep on their defaults, which ones to tweak for cost or speed, and which ones to never touch unless you have a specific reason. Tusk's Tomes ships sensible defaults — most users only need step 1 of the TL;DR.

## TL;DR

Press **Guided setup** in Settings. With a Claude or ChatGPT plan, sign in there and let it do everything. Otherwise choose **OpenRouter** and paste your key. It tests the key and applies **OpenRouter everywhere**, which runs each phase on the model that measured best for it, for under a dollar a session. The table below carries the current cost for each routing.

If you paste the key in **Settings → AI and models** yourself, press **Apply** on **OpenRouter everywhere** as well, then **Save**: without it, every phase uses one cheap general model.

For the best prose, use a **paid Google Gemini key** instead; the defaults for it need no further choice.

> **Why pay at all?** Tomes ships as free, open-source software — there's no payment to the project. The only money involved is your chosen LLM provider's API fees. Google's free Gemini tier no longer includes Pro-class models, and free Flash on its own is too rate-limited to carry a 3-hour session's main pipeline within a sensible runtime. If you already hold a free-tier Gemini key, you can configure it as an optional secondary that can take Phase 4 extras in the Smart Budget recipe, which you set in the per-phase rows; a phase you leave on its default uses your paid key, and only moves to the free one if the paid key runs out of quota. See [providers.md](../models/choosing-a-provider.md).
>
> ** Better home for a free key:** [Tusk's Vault](https://github.com/KochiTusker/Tusks-Vault) is the companion chatbot that answers questions from your campaign lore — far lower per-query token use than Tomes' multi-phase pipeline, so a free quota fits comfortably. Consider saving your free Gemini key for it.

## The best-quality stack (what experience actually recommends)

If you want the short answer to "what should I pick for the best result", this
is the combination that has produced the strongest output in practice. Every
part is optional and swappable.

1. **Record with [Craig](https://craig.chat) — the free tier is sufficient.**
   One audio track per participant. No paid Craig plan is needed for this
   workflow.
2. **Transcribe with Whisper locally** (Audio Transcription add-on). Strongly
   advised *alongside* Craig specifically: per-speaker tracks give Whisper
   audio that is trivially attributable, so every line in the finished
   chronicle is tied to the right person. This is the single biggest quality
   difference against any single-stream transcript. It does need an
   **NVIDIA** GPU specifically: AMD and Intel cards go completely unused, so
   they get the same speed as no graphics card at all. See
   [workflows.md](../importing/README.md) for the hardware reality and the alternative
   that needs no GPU.
3. **Keep lore in an Obsidian vault** and choose it as the **Input folder**
   ([Obsidian vault](../extras/obsidian-vault.md); under **Campaign**),
   in preference to a plain folder of documents. It grounds names and
   lore more reliably. In head-to-head testing the two were *comparable* — the
   folder route is far from useless — but Obsidian is the better of the pair.
   Don't be shy with volume: **up to ~100,000 words of lore across several
   documents made no noticeable difference to cost**, and the grounding it buys
   is worth far more than the tokens.
4. **Route Gemini + Claude Code.** The best cost-to-quality balance found so
   far. Part of the reason is bluntly practical: **Gemini's API allows the
   content filters to be switched off** (Tomes maps the per-category
   guardrail toggles to `BLOCK_NONE` — see [configuration.md](../settings/configuration.md)),
   so the mature material a real session contains — violence, swearing,
   explicit dialogue — is processed and written up as it happened. Claude and
   ChatGPT models sanitise that content by default, and prompt framing only
   partly mitigates it. Pairing Gemini with a Claude Code subscription keeps
   API spend down at the same time.

### How long a chronicle gets

A three-hour session lands at very roughly **15,000 to 20,000 words**. Once a
transcript is in, Tomes says what to expect from it, above **Begin the
Chronicle**: about so many words for the chronicle, and for the condensed
version if you ticked it. With **Keep runs going when the page closes** turned
off, it says so after the questions, where you choose what to write.

The estimate counts only the words that were said, not speaker names or times.
At first it expects 7 words of chronicle for every 10 spoken. Then it moves
towards what your own chronicles come to, by the last five sessions you
finished. It is still an estimate: a talkative table, or another AI model, can
make a chronicle a good deal longer or shorter. The condensed version is a share
of the finished chronicle, so it follows whatever length that turns out to be.

## Which routing to pick

All of these live in **Settings → AI and models**. You can set them phase
by phase, or take a one-click rung from the guided routing ladder.

<!-- COSTS:START -->
| Profile | Per session | Routing |
|---|---|---|
| **Value** | $1.81 | Gemini Flash everywhere — the cheapest Gemini routing that still reads well |
| **Balanced** | $3.17 | Gemini Smart Budget — Pro on the prose, Flash on the rest |
| **Quality** | $5.41 | Gemini Pro on every phase |
| **One key, no Gemini** | $0.66 | OpenRouter everywhere, each phase on its measured best |
| **Free** | $0.00 | A Claude Code or Codex plan you already pay for |

The Gemini routings were priced on **2026-12-24** from Google's own price list, and the rest on **2026-12-17** against the live OpenRouter catalogue (464 models). All are regenerated every time the site is published.
<!-- COSTS:END -->

> [!CAUTION]
> **Thinking tokens dominate the bill, and they bill at the output rate.** On
> the chronicle phase they run near the model\u2019s ceiling on every call. This is
> why a Pro-everywhere run costs several times what a naive token count
> suggests, and why the figures above are generated from a calibrated
> estimator rather than typed in by hand.

### Value — Gemini Flash everywhere

The cheapest Gemini routing that still reads well: press **Apply** on **Gemini Flash
everywhere** in the list of plans. It came
out of a controlled A/B on a real session rather than from guesswork: the
Gemini Flash runs all five phases, because in the blind test it matched
Pro on the chronicle with thinking left on. Google doubles the price of Flash on
1 January 2027, and this plan then costs about $3.61 a session: from that day
**OpenRouter everywhere** is much the cheaper of the two.

### Balanced — Gemini Smart Budget

Pro writes the chronicle, Flash handles grounding and audit, Flash-Lite
condenses. It is not one of the guided rungs, so you set it in the per-phase
rows. If you have a free-tier Gemini key as well, this recipe sends Phase 4
extras to it.

### Quality — Gemini Pro everywhere

Every phase on the strongest Gemini model. Slowest and dearest, best prose.
Worth it if you are publishing the result — an actual-play recap, or a
campaign archive you intend other people to read.

### One key, no Gemini — OpenRouter everywhere

Each phase on the model that measured best for it, all through a single
OpenRouter key:

| Phase | Model | Why this one |
|---|---|---|
| 1 — Ground | `qwen/qwen3-30b-a3b-instruct-2507` | Mechanical work; a mid-size instruct model is enough |
| 2 — Audit | `qwen/qwen3-30b-a3b-instruct-2507` | JSON output, same reasoning as above |
| 3 — Chronicle | `deepseek/deepseek-v4-pro` | Close to Gemini Pro on prose, at a fraction of the cost |
| 4 — Extras | `z-ai/glm-5.2` | **Genuinely better than Gemini here** — the one phase where the OpenRouter route wins outright |
| 5 — Condense | `deepseek/deepseek-v4-pro` | Short but high-stakes output |

The honest comparison: extras come out better than the Gemini route, and the
chronicle is close but a step below. If prose is what you care about most,
Gemini Pro still has it.

> [!TIP]
> **Mixing a subscription in costs nothing extra.** If you already pay for
> Claude or ChatGPT, putting the mechanical phases on that CLI and leaving only
> the prose on a metered model spends no API credit on those phases \u2014 see the
> two subscription-plus-prose rows on [the costs page](../models/costs.md).

Reaching a Claude or GPT model for the chronicle means an OpenRouter key;
per-phase routing lets you mix freely, and Gemini on grounding plus a strong
prose model on the chronicle is a common combination.
## Per-setting reference

Every setting the UI exposes (or that ships with a sensible default), with the recommended action.

| Setting | Default | Keep or change? |
|---|---|---|
| **Active provider** | `Gemini` | Keep, unless you've configured an OpenRouter key or a subscription CLI. **Who writes it**, on the **Add a session** page, shows which connection a run will use. |
| **Phase 1-5 model** | On Gemini: `gemini-3.1-pro-preview` (Phase 1/3/5), `gemini-3.8-flash` (Phase 2/4) | Keep. Swap individual phases in the routing rows only if you're chasing one of the profiles above. |
| **Phase 3.5 (Polish)** | Does not run | Keep. Polish is the clean-up pass for a locally written chronicle; it runs only when Chronicle is routed to a local model, which the app does not offer, so it does not run today. |
| **Input folder / Output folder** | Input under **Campaign**, Output in **Settings → Storage and backup** | Choose both. The Input folder is only read; the Output folder is where chronicles are saved. |
| **Spending limit for one run** | `0` (none) | Set it in **Settings → Spending** if you use an API key and want a ceiling. The run pauses with your progress saved. |
| **Keep runs going when the page closes** | On | Leave it on, so a chronicle carries on when you close the page. Turn it off only if your Gemini key works from a web page alone. [What it changes](how-the-phases-work.md#keep-a-run-going-when-the-page-closes). |
| **Run prep steps side by side** | On | Leave it on: runs finish sooner at the same cost. Turn it off, in **Settings → Updates and advanced**, if your plan or provider keeps saying to slow down. [What it does](how-the-phases-work.md#what-tomes-does-side-by-side). |
| **Other quality switches**, in **Settings → Updates and advanced** (skip unchanged chunks, cache the lore on Claude Code, lore cards, checking questions against the whole session, session ledger and carrying it over) | Off | Try them if you like; [How the phases work](how-the-phases-work.md) and [What it costs](../models/costs.md) say what they do. |
| **Transcription engine** | Local Whisper | Keep. The cloud engine is paid and sends the speech off your computer; it is for computers without a fast NVIDIA card. |
| **Fast mode** | Off | Optional, under **Settings → Add-ons**. See [audio transcription](../extras/audio-transcription.md). |
| **Max output tokens** | `32,768` (`65,536` for Gemini 4 on a Gemini key) | Keep. Safe ceiling for all current models. Override via `.env` (`VITE_MAX_OUTPUT_TOKENS=…`) only if your model genuinely supports more. |
| **Max retries** | `4` | Keep. Tuned to ride out a single bad chunk + a brief network blip. |
| **Phase 5 condense target** | **Condense length** slider (0-100%, default 20% — set for each run under **What to write**) | A wand-themed slider sets the target. The slider shows about how many words that is as you drag; Phase 5 works it out again from the finished chronicle and instructs the model to aim within ±10%. 20% on a typical 14,000-word session lands around 2,800 words. |
| **Phase 5 condense floor** | `200 words` (catastrophic-only warning) | Keep. Anything below 200 indicates a truncation / quota event, not under-condensation. |
| **Cloud chunk sizes** | Per-provider table in `shared/engine/providers/chunking.ts` | Don't touch. Tuned empirically for each provider's TPM ceiling. |
| **Rate-limit pacing** | Seeded figures for OpenRouter (20 requests a minute for `:free` models, a nominal 60 for others), static table (Gemini) | Don't touch. A run that hits a limit slows down by itself. When the page writes the run, the "Slow down" option in its dialog does the same. |
| **Audio Transcription add-on** | Off by default | Install only if you record sessions with audio. Downloads roughly 1.5–2.5 GB of Python dependencies. See [extras/audio-transcription.md](../extras/audio-transcription.md). |
| **Local LLMs add-on** | Built in; used only when you route a phase to a local runner | Nothing to install. Start Ollama / LM Studio / Unsloth, open Settings → AI and models (the panel detects it, and **Detect again** repeats the check), and route the phases you want through it. See [extras/local-llms.md](../extras/local-llms.md). |
| **Personas add-on** | Built in | Nothing to install. Pick a narrator in Settings → Style and content for narrator-voice presets (Gandalf, Arnold, etc.). Cosmetic; doesn't affect grounding. |
| **Whisper compute type** | `int8_float16` on CUDA, `int8` on CPU | Keep. Chosen from the device when a transcription starts. |
| **Pause and resume** | Every finished part is saved as the run goes | Nothing to set. Press **Pause** and **Resume** whenever you like. |

## What NOT to touch

These settings exist as constants in the codebase because they're tuned, not configurable through the UI. Touching them without a specific reason makes things worse:

- **Chunk sizes** (`shared/engine/providers/chunking.ts`). Sized to keep each chunk under the provider's TPM ceiling while leaving headroom for the system prompt and response. Smaller chunks = more round-trips = more cost + more 429s. Larger chunks = the model truncates output mid-paragraph.
- **Rate-limit logic** (`shared/engine/providers/rateLimit.ts`). OpenRouter is paced on seeded figures (20 requests a minute for `:free` models, a nominal 60 for others), because the browser cannot see its rate-limit headers. Gemini uses a static tier table; the paid or free row applies according to which key the call goes out on. Changing these without re-reading the providers' published rate-limit docs will cause 429 storms.
- **`MAX_RETRIES = 4`**. More retries = longer hangs on permanent failures (bad model ID, billing not enabled). Fewer retries = transient 5xx errors abort the run.
- **Phase 1 grounding prompt** (`shared/engine/pipeline/prompts.ts`). The voice contract baked into Phase 3 (DM-as-narration, exhaustive chronicle, condense formula) was iterated on real-session output — see the in-repo iteration history. Edits here can quietly degrade chronicle quality across the board.
- **`server_boot_id`** localStorage key. Auto-managed; the UI uses it to detect server restarts and clear a run that was under way in the page. What is finished or not yet begun stays.

## When to override the defaults via `.env`

The only common reason: your Gemini API key reports newer model IDs that aren't in the default constants. Override via `.env`:

```sh
VITE_MODEL_PRO=gemini-pro-latest
VITE_MODEL_FLASH=gemini-flash-latest
```

The in-app probe button next to each key (Settings → AI and models) lists what that key can actually call. If a phase-1 grounding call fails with HTTP 404 on a model ID, that's the fix.

For everything else, the routing rows are the right surface — `.env` overrides apply across all phases and are harder to back out.
