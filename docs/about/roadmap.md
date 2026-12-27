# Roadmap

<sub>Last edited 27 December 2026</sub>

A running list of what's shipped, what's coming next, what the community
has suggested, and what's been considered and declined. Updated as the
Tusker community grows.

> **Want a feature?** Drop it in the [feedback form](https://docs.google.com/forms/d/e/1FAIpQLSdxdqOhb1SQvI3fs50gMJv_Cesh2MuxUm95QO2iZia5sFhyyQ/viewform?usp=header)
> or [open a feature request](https://github.com/KochiTusker/Tusks-Tomes/issues/new/choose)
> — see [How to suggest a feature](#how-to-suggest-a-feature) below for
> what makes a great suggestion. Every idea gets read; the most-upvoted
> ones move up this list.

---

<details class="docs-section">
<summary><h2>Contents</h2></summary>
<div class="docs-section-body">


- [What's coming next](#whats-coming-next) — actively prioritised backlog
- [Community-suggested features](#community-suggested-features) — ideas from the feedback form and GitHub
- [How to suggest a feature](#how-to-suggest-a-feature)
- [Recently shipped](#recently-shipped)
- [Won't do (and why)](#wont-do-and-why) — politely declined, with reasoning
- [Developer notes](#developer-notes) — decision log, QoL backlog, theming + animation specs

---


</div>
</details>

<details class="docs-section">
<summary><h2>What's coming next</h2></summary>
<div class="docs-section-body">


The active backlog — items on deck for the next handful of releases.
Order is loose; community demand can promote things.

- [ ] **Docker on more systems** — the Docker version runs on Windows. Launchers for macOS and Linux are written but not yet proven on real machines. The image also builds for Apple Silicon and ARM Linux; on a real ARM machine it builds in under a minute and transcribes correctly on the processor, taking about two and a half times the length of the recording. Transcription on a graphics card stays NVIDIA-only, and on a Mac it runs on the processor, or through cloud transcription. A first outside tester on a fresh computer is next.
- [ ] **Community Discord server** — a shared home for Tusk's Tomes and [Tusk's Vault](https://github.com/KochiTusker/Tusks-Vault). Setup help, feature-idea voting, chronicle showcase, dev talk. Will spin up once there's enough signalled interest via the [feedback form](https://docs.google.com/forms/d/e/1FAIpQLSdxdqOhb1SQvI3fs50gMJv_Cesh2MuxUm95QO2iZia5sFhyyQ/viewform?usp=header) — the form has a "would you join a community Discord?" question, and a yes there is the trigger.
- [ ] **GPU transcription for non-NVIDIA cards** — a whisper.cpp bridge already exists in **Settings → Transcription** (you point it at your own whisper.cpp binary and model), but a one-click add-on is currently impossible, and worth recording why so it isn't re-investigated from scratch. `faster-whisper` (CTranslate2) implements only CUDA and CPU, so AMD, Intel Arc and Apple GPUs go unused. A survey of the alternatives in August 2026 found: **whisper.cpp** ships CPU, BLAS (still CPU) and CUDA builds — its Vulkan backend exists in source but is in *no* release asset; **sherpa-onnx** ships CPU and CUDA only, no DirectML; **Const-me/Whisper** genuinely does use any DirectX 11 GPU via DirectCompute and ships a 0.4 MB CLI, but has had no release since July 2023. So the only ready-made vendor-agnostic option is unmaintained. Re-open if any of these ships a Vulkan or DirectML release asset, or if hosting a self-built, signed Vulkan binary becomes worth the publisher burden. A one-click install would also drop the Python 3.10–3.12 requirement and the about 1.5–2.5 GB Python environment. Both engines return the same result shape (`{segments, durationMs, language}`, see `server/features/transcription/services/whisper/invoke.ts`), and the engine is chosen per request.
- [ ] **Campaign names spelled right in the transcript itself** — a first version gave Whisper the names in your notes to listen for all the way through. On a real session it got stuck repeating them, took nearly twice as long and hardly spelled names better, so it was taken out before release. Your glossary corrects misheard names in the chronicle. A new version ships only once it does better on real recordings.
- [ ] **Cut silence before local Whisper by default** — today it is an experimental switch in **Settings → Transcription**. It becomes the default once side-by-side runs show it is as good as whole tracks, including lines spoken in another language.
- [ ] **YouTube SRT/VTT parser** — sister formats to `.sbv`, same caption-repair pipeline
- [ ] **Whisper diarisation for single-track audio** — recover speaker labels via pyannote when there's no per-speaker source
- [ ] **In-PDF image OCR** — handle scanned session notes and handwritten lore
- [ ] **Tusk's Tomes Launcher** — standalone Electron version manager (separate from the app); lets non-technical users download, install, switch versions, repair, and clean-reinstall from a desktop GUI; Windows installer via Inno Setup; distributed as a $1 Patreon convenience item (core app stays MIT/free on GitHub); Mac/Linux parity is a follow-on roadmap item
- [ ] **In-browser audio trim** — clip out pre-game small-talk before transcription
- [ ] **Live push-to-Vault on chronicle finalise** — today's flow is filesystem-based; make it event-driven
- [ ] **Embedding-based retrieval, for very large lore archives** — Chronicle and Condense (Phases 3 and 5) carry the whole knowledge base in every chunk's prompt, while Ground, Audit and Extras carry a compact glossary. The **Send only relevant lore to Chronicle and Condense** setting in **Settings → Updates and advanced** (off by default) already narrows the lore to the notes whose titles or aliases the text mentions, and the app switches it on by itself when a known model window cannot hold the whole vault. What is not built is embedding the knowledge base once and retrieving the top-K relevant passages per chunk. Deferred because title and alias matching already removes most of the lore a session never mentions. When embedding does land, retrieval has to run locally — a bundled embedding model or an in-context scheme — because an embedding API we pay for would break the no-hosted-services rule. Re-open when someone turns up with a KB where title and alias matching still sends too much.
- [ ] **Verified Linux and macOS support** — the stack (Node, Vite, Express, React) is cross-platform and the POSIX launcher scripts exist, but neither OS has actually been run end to end here, so the docs say "untested" rather than "supported". Closing this means a real run on each: launcher, Whisper setup, config paths, and the add-on install flow. No per-OS forks — one codebase or it does not ship. The Docker version is the route to this: one package for all three systems.
- [ ] **Dice from Foundry: the Foundry module** — Tomes already works out which rolls counted, with a **Dice** tab to check the turns it wasn't sure about (**Settings → Add-ons**, off by default). Still to come: the Tusk dice recorder, the Foundry module it needs, planned for 3.1.
- [ ] **Campaign Wrapped: pictures and clips** — the list of what a campaign adds up to is built, and so are the cards to flick through with your table and the video of them (**Settings → Add-ons**, off by default). Still to come: saving a card as a picture, and clips from your own recording in the video.
- [ ] **Campaign book export** — one Word file, plus a print view so it can be saved as a PDF, holding every session of a campaign in order, with a title page, a contents page and a quotes appendix. Reforged versions currently save as separate, ungrouped entries, so this needs a way to choose which version of each session goes in: reforges grouped under their original.
- [ ] **More kept apart by campaign** — each campaign already has its own notes and save folders ([Keeping campaigns apart](../extras/campaigns.md)). Still shared: speaker mappings and the glossary, so speaker names from two games can clash. Renaming a campaign, and giving one you already had a folder of its own, come with it.
- [ ] **Run Extras alongside the Chronicle** — the Extras step does not need the chronicle. When the two steps use different connections, running them at the same time shortens a run by about the length of the Extras step. It gives no gain when both use the same provider, because they share its rate limit. Pausing, progress display and saved progress all assume one step at a time, so they need reworking first. It would ship switched off at first.

The accessibility goal stays paramount: **every "installer" / "launcher" / "in-app" item above is in service of making Tusk's Tomes usable by people who have never cloned a Git repository.**

---


</div>
</details>

<details class="docs-section">
<summary><h2>Community-suggested features</h2></summary>
<div class="docs-section-body">


Ideas raised via the [feedback form](https://docs.google.com/forms/d/e/1FAIpQLSdxdqOhb1SQvI3fs50gMJv_Cesh2MuxUm95QO2iZia5sFhyyQ/viewform?usp=header),
GitHub issues, or 1:1 with users. Status tags indicate where each one
sits today.

---

> **Note**: this section is where suggestions are logged as they come in. If a suggestion is missing, the
> [feedback form](https://docs.google.com/forms/d/e/1FAIpQLSdxdqOhb1SQvI3fs50gMJv_Cesh2MuxUm95QO2iZia5sFhyyQ/viewform?usp=header)
> is the fastest way to surface it — it probably just hasn't been
> logged yet. A "researching" tag isn't a deferral; most items sit
> there while scope and fit get worked out.

### Under active consideration

<!-- Add new items here. Format:
- **<Feature name>** — <one-sentence pitch>. <Who suggested it / where>. <Current thinking>.
-->

- **Which quality switches to turn on by default** — Skip unchanged
  chunks, Cache the lore on Claude Code, Send lore as cards, Keep a session
  ledger and Carry the ledger to the next session are all off until a
  comparison on real sessions shows the chronicle is at least as good with
  them. Run prep steps side by side is on already: it changes how long a run
  takes, not what is asked for. The comparison is built and proved on
  stand-in replies: the same parts of two real sessions run with every switch
  off, with the ones that only change price and time, and with all of them,
  read blind. The real run is next; each switch whose result holds becomes
  the default.
- **The rest of the work without the page** — chronicles, Reforge and what is
  added to a finished chronicle now carry on when the page closes. Next is what
  is typed and not begun, so any browser can carry on with it; then a vault's
  map, repairing refused parts, a narrator's voice, reading dice by AI and
  tidying a caption file. Last, the switch and the page's own way of running go.
- **The rest of the new look** — the menu, Home, Library, Campaign, Settings
  and Help are built, and Tomes opens in it. So is the page a session is added on.
  So are the pages of a chronicle being written and of one just finished.
  Then the new look becomes the only one, and Tusk's Vault wears
  the same one in its own colours.
- **Provider pinning as a routing option** — let a phase pin which upstream
  serves a model, not just which model. Measured on an identical request:
  one provider honoured a reasoning cap and returned in 110 seconds for $0.055;
  another ignored the same cap, reasoned past fifteen thousand tokens, took ten
  minutes and cost five times as much — and sometimes returned nothing at all.
  The app currently has no way to express the difference.

### Researching — needs scoping

<!-- Items wanted but not yet sized. -->

_(Empty for now.)_

### Parked — waiting on something

<!-- Items blocked on an upstream dep, a missing user, or a still-undecided architectural choice. -->

- [ ] **Opening the Docker version from another device** — the Docker version answers only on the computer it runs on. Opening it to others needs the sign-in to be designed for other devices first.

---


</div>
</details>

<details class="docs-section">
<summary><h2>How to suggest a feature</h2></summary>
<div class="docs-section-body">


Three paths, all good — pick whichever feels lighter:

1. **[Feedback form](https://docs.google.com/forms/d/e/1FAIpQLSdxdqOhb1SQvI3fs50gMJv_Cesh2MuxUm95QO2iZia5sFhyyQ/viewform?usp=header)** — fastest, lowest friction. Half-formed ideas welcome. (A community Discord is on the roadmap; until then, this is the out-of-band channel.)
2. **[Open a feature request](https://github.com/KochiTusker/Tusks-Tomes/issues/new/choose)** — best for ideas that need a paper trail or that you want others to upvote.
3. **Open a PR** — if you've already built it. For larger changes, sketch the design in the feedback form first to avoid wasted work.

**What makes a great suggestion:**

- **The use case in your own words.** "As a DM running long sessions, I want to…" beats "we should add X".
- **Why the existing flow doesn't already cover it.** (Sometimes it does and the feature is just hard to find — that's good info too.)
- **A rough sketch of the UX.** Even one sentence on where it'd live (which tab, what the button says).
- **Whether you'd help build it.** Not required, but if you would, say so.

**Heuristics for what fits:**

- Things that strengthen the **local-first, no-account, no-telemetry** stance
- Things that make Tusk's Tomes **easier for non-developers** to install / use
- Things that **integrate with tools DMs already use** (VTTs, lore wikis, recording bots)
- Things that **improve chronicle quality** without burning more LLM tokens

Ideas that need a cloud account, telemetry or a paywall are covered under [Won't do](#wont-do-and-why).

If your idea doesn't pass the heuristics but you think it should, **say so** — these aren't laws, they're priors. Community feedback shifts them.

---


</div>
</details>

<details class="docs-section">
<summary><h2>Recently shipped</h2></summary>
<div class="docs-section-body">


Everything that has been built, version by version and with release dates, is in
the [changelog](changelog.md).

---


</div>
</details>

<details class="docs-section">
<summary><h2>Won't do (and why)</h2></summary>
<div class="docs-section-body">


These were proposed (some publicly, some internally) and considered.
Each was declined for a specific reason; **re-open the discussion if
your situation invalidates the reasoning** — these aren't permanent.

- **Two-pass chronicle (structured extraction → narrative).** The existing `phase3Chronicle` with `priorTail` continuity already produces NotebookLM-grade output without the round-trip cost.
- **Dedicated humor-extraction pass.** `phase4Extras` already extracts jests, gore, and quotes with kind classification.
- **Lore → structured glossary compilation via one-time cloud Tier-3 call.** The existing KB concat works for all frontier providers; the extra cost isn't justified.
- **9-test capability probe for local models.** Replaced with a 2-test mini-probe (structured JSON + grounding fidelity). The longer probe was slower without producing better routing decisions.
- **NVIDIA Parakeet / Canary-Qwen as alternative transcription engines.** `faster-whisper` large-v3 with `int8_float16` was chosen for better community support, faster install, and fewer GPU memory edge cases. Worth noting what that comparison did *not* cover: `faster-whisper`'s CUDA-only backend is the reason AMD and Intel GPUs get no acceleration through the bundled engine. The whisper.cpp bridge in **Settings → Transcription** is the route for those cards when you bring your own build; why it is not a one-click add-on is recorded under [What's coming next](#whats-coming-next).
- **Live streaming transcription from a bot in voice channels.** The in-app bot path is retired; Craig handles recording. Post-session batch transcription is more accurate and simpler.
- **Fully lazy add-ons (code only downloaded on Install click).** Considered an architecture where add-on source — server modules and React UI alike — lived outside the public clone and downloaded on Install via sha256-verified tarballs from GitHub Releases, with the SPA loading add-on UI as separate Vite chunks. Goal: a fresh clone ships zero add-on code, single source of truth stays in the canonical repo. Spiked the colocation pass (all three add-ons reorganised under `server/addons/<name>/` + `src/components/addons/<name>/` + `src/lib/addons/<name>/`, tests green) and then declined the rest. The Python venv — the only large disk footprint at ~1.5 GB — is *already* lazy via the Whisper opt-in card; the remaining JS/TS savings would be ~120 KB built + ~5,500 LOC source, which doesn't justify the architectural surface (Vite library-mode chunks, importmap for externalised React, dynamic SPA loader, tarball pipeline, sha256 verification, postinstall sandbox, release-script exclusion logic). Re-open if a future add-on with substantial native deps changes the disk-footprint calculus.
- **A Python-style `src/` tree (`providers/`, `router/` and so on).** This project is TypeScript. The Python sidecar is scoped to `faster-whisper` invocation only.
- **API keys stored in `.env` for end-user distribution.** Keys go into an encrypted file managed via GUI — `.env` is a developer convenience only.
- **Cloud account / sign-in.** Tusk's Tomes is local-first by design. No accounts, ever.
- **Telemetry / usage analytics.** None, ever. Usage is learned about via the feedback form (and, once it exists, the community Discord), not phone-home.
- **Subscription / paid tier for the chronicler.** MIT-licensed and free forever. Buy Me a Coffee exists for supporters, but no feature is paywalled. Note: a convenience installer distributed via Patreon (the Tusk's Tomes Launcher) is not a paywall — it is a paid shortcut to something anyone can do for free from the GitHub repo.

---


</div>
</details>

<details class="docs-section">
<summary><h2>Developer notes</h2></summary>
<div class="docs-section-body">


The rest of this document is the technical decision log — the QoL
backlog with file references, theming + animation specs, project
conventions, and a glossary of pipeline terms. Useful
if you're contributing code; safe to skip otherwise.

### Shipped steps and current conventions

The original 16 numbered steps shipped. For the current shape of the
system, read [architecture.md](how-its-built.md). The remainder of this
file is a **decision log + binding conventions + prioritised backlog**.

Since the original roadmap was written:

- The in-app **Discord voice-channel bot is retired**. Recording happens
  externally (Craig Bot is the recommended recorder); the app is a pure
  post-processor that consumes multi-track zips / loose WAVs. The
  bot UI and server code are gone (QoL-4 below lists what was removed).
- The **Phase 3.5 (Polish, local-only)** and **Phase 5 (Condense)** passes
  shipped.
- Finished chronicles **auto-save** to
  `<repo>/Sessions/<campaign>/<campaign> - Session <n>.md`
  via `POST /api/chronicle/save`.
- The five-step provider abstraction matured to support **Gemini Paid /
  Free tier escalation** at run start.

### Binding engineering principles

Folded in from the old `milestones.md`, which was retired once most of
what it planned had shipped. Two of its seven milestones are still live
and now sit in the backlog above (embedding-based retrieval, and verified Linux/macOS
support); the rest were either delivered or abandoned. The abandoned one
is worth naming explicitly: that file described the goal as a
**one-time-purchase desktop tool** with offline licence-key enforcement.
That is not the project. Tusk's Tomes is MIT-licensed and free, and the
"Won't do" section above records that decision.

These constraints still bind, whatever you are working on:

1. **Provider isolation.** Anything provider-specific stays inside its
   own module under `shared/engine/providers/providers/`. The pipeline only ever calls
   `generate(req, opts)` through the `LLMProvider` interface. Do not
   sprinkle a vendor's SDK types across the pipeline.

2. **Tier-based model selection.** Phases declare a tier; the provider
   resolves it to a concrete model ID. Never hardcode a model ID in the
   pipeline, and keep model lists dynamic or config-driven — when the
   next model generation ships, a user should pick it from a dropdown
   rather than wait for a release.

3. **No services we host.** localStorage, the config directory, and the
   local Express server are the entire persistence story. No database we
   run, no API we pay for per user, no phone-home. This is what makes
   the free-forever position sustainable rather than a promise that
   quietly expires.

4. **Do not outgrow the laptop.** Every stage must run on a moderate
   consumer machine. If the knowledge base grows past what fits, that is
   what retrieval is for; output length is already handled by chunking.

5. **Mature content stays.** These are adult tabletop sessions. Safety
   thresholds stay permissive wherever a provider allows it, and where
   one cannot be tuned that way, say so plainly in the provider docs
   rather than quietly sanitising someone's game.


</div>
</details>

<details class="docs-section">
<summary><h2>Quality-of-life backlog</h2></summary>
<div class="docs-section-body">


Concrete items found while auditing the current code. Each is a
specific change at a specific surface.

### QoL-1 — Upload-state persistence across a reload  *(user-flagged)*

Switching tabs keeps an upload: the Sessions tab stays mounted.
What is left is surviving a hard reload mid-transcription. Lift the
in-flight upload state to a context provider at `App.tsx` and rehydrate it
from `/api/sessions/:id/live` on mount. The `File` objects in `entries`
can't be re-hydrated from disk, so this only covers the post-upload
`transcribing` / `ready` phases.

### QoL-5 — Kill the `state.campaign` / `state.sessionNumber` zombie fields

`useRefinementState` exposes `setCampaign` / `setSessionNumber` actions
that nothing in the UI ever calls; `state.campaign` is always `''` and
`state.sessionNumber` is always `1`. The chronicle-save wiring already
read directly from the Header's `LS_CAMPAIGN` / `LS_SESSION`. Drop the
dead fields from `RefinementState` and the matching actions; the
ChronicleView, Phase 5 prompt, and download filename then have a
single source of truth.

### QoL-7 — Surface the chronicle save path in the success toast

The chronicle save toast already shows the relative path; clicking it
should open the containing folder via a tiny `/api/chronicle/open`
endpoint that uses `child_process.exec('explorer / open / xdg-open',
absPath)`. Quality-of-life equivalent of "Show in Finder" on Mac.

### QoL-8 — Top-bar "Active session" indicator

When a session is mid-transcription (live queue is draining), surface
that in the Header — a small pulsing rune + "Whisper · 47 / 132
utterances". One click jumps to the Sessions tab and scrolls to the
in-flight session. Reuses the existing `/api/sessions/:id/live` poll. Not built: the Header has no active-session indicator today.

### QoL-9 — Phase-by-phase replay from the Sessions list

Each processed Sessions row already has **Download SBV** and **Use this transcript**. Still missing at row
level: **Re-run Phase 5 only** and **Open chronicle .md**, so the user
doesn't have to open the session or switch tabs first.

### QoL-10 — Cost dashboard

`Usage` is already returned by every cloud provider call. Aggregate
across runs into `{cacheDir}/usage.json` and surface a simple per-month
total in Settings → Providers. Mentioned in the legacy Future Work
list; promoting it because the data is already there.

### QoL-11 — Drag-and-reorder the upload chunk list

`UploadPanel.tsx` moves chunks one row at a time via up/down
arrows. For 4× hour-long Craig zips this is fine; for >6 chunks it's
tedious. Add HTML5 drag-and-drop reorder.

---


</div>
</details>

<details class="docs-section">
<summary><h2>UI direction — fantasy / D&D theming</h2></summary>
<div class="docs-section-body">


The current theme is the violet arcane one in `src/index.css` (Cinzel
display, Fondamento script, a void-violet base; `--color-gold` is kept as
an alias of `--arcane`). The earlier brass-on-navy palette is gone, so
where an idea below says gold or brass, read the arcane accent. The polish
below extends the theme without rewriting the design system.

### T-1 — Illuminated capitals on the chronicle

The first letter of each Phase 3 paragraph should render as a Cinzel
2.5em drop cap with a soft gold radial behind it — the look of an
illuminated manuscript. CSS-only via `.chronicle-prose p:first-letter`.

### T-2 — Parchment background option

Add a togglable "parchment" theme variant: replace the abyssal navy
with an aged-paper texture (subtle paper-fibre SVG) and shift the
foreground to a warm sepia. Toggle lives in Settings → Display.
Defaults to the existing dark theme.

### T-3 — Ornamental section dividers

The existing `.ornament` class draws a brass line with a centred gap;
replace the gap with a small heraldic glyph (a tusk + open book,
matching the existing `TuskLogo` SVG) sized to ~14px. Use it between
"Chronicle" / "Jests" / "Gore" / "Quotes" sections in the chronicle
view.

### T-4 — Phase glyphs

Replace the generic `Loader2` spinner per phase with a phase-specific
icon:

| Phase | Glyph                                 |
|-------|---------------------------------------|
| 1     | A quill nib drawing a circle         |
| 2     | A magnifier over runes                |
| 3     | An open tome with a flame             |
| 3.5   | A polishing cloth over a sigil        |
| 4     | Three coins (jests / gore / quotes)   |
| 5     | A scroll with a tied ribbon           |

Render as inline SVG so the gold colour pulls from `var(--color-gold)`.

### T-5 — Tab pill style

The current TabsList is a flat muted rectangle. Replace with **engraved
brass plates** — each pill gets a 1px inset gold ridge, the active pill
gets a soft inner glow. Pure CSS via the existing `.arcane-card` /
inset shadow pattern.

### T-6 — Header rework

Re-render the Header as a **banner across the top** — left edge: the
tusk sigil inside an embossed roundel; centre: the wordmark; right
edge: a small wax-seal motif holding the active campaign + session
number. Currently it's three loose elements separated by flex gaps.

### T-7 — Sigil watermark in the background

A very faint (~3% opacity) tusk-and-book sigil tiled in the body
background at low contrast, similar to a printed letterhead. CSS
`background-image: url(/sigil.svg); background-size: 240px; opacity:
0.03`.

### T-8 — Chronicle title rendered as a hand-lettered banner

When the chronicle finishes, render
`{campaign} — Session {n}` in Fondamento with a subtle gold underline
flourish (an SVG that draws under the text). Live preview of how a
title page would look.

### T-9 — Dice-themed loader

Replace the generic spinner during long phases with a **rolling d20**
SVG. Cycles through faces every 60ms, matches the Cinzel + gold tone,
reads as flavour rather than chrome.

---


</div>
</details>

<details class="docs-section">
<summary><h2>Animation ideas</h2></summary>
<div class="docs-section-body">


CSS-first wherever possible; reach for Framer Motion only when state
transitions need orchestration. All animations honour
`prefers-reduced-motion` (already wired in `src/index.css`).

### A-1 — Page-turn between major phases

When the pipeline transitions idle → in-progress → done, wrap the
top-level branch in `AnimatePresence` with a horizontal 3D rotateY
that suggests a manuscript page turning. ~400ms, ease-in-out. Already
have `motion` in deps.

### A-2 — Ink-bleed reveal for chronicle text

When the chronicle lands, the prose fades in with a soft left-to-right
mask — like ink soaking into paper. `mask-image` with a moving
gradient + `animation: 1.2s ease-out`.

### A-3 — Quill-write title

The chronicle title types itself in a hand-lettered Fondamento, one
character every ~40ms, capped at 1.5s total. Skip on
`prefers-reduced-motion`.

### A-4 — Stagger-fade for jests / gore / quotes

When the Extras tab opens, its list items cascade in 60ms apart,
0px → 0px + 4px upward translate. Already have `motion` —
`<motion.li initial={{...}} transition={{ delay: i*0.06 }}>`.

### A-5 — Phase-progress rune pulse

The spinner during a phase pulses a faint gold halo behind the phase
glyph (from T-4) on a 1.6s sine — slow enough to read as "alive", not
"alert". Pure CSS: `@keyframes rune-pulse { 50% { box-shadow: 0 0 24px
gold/0.4 } }`.

### A-6 — Sigil flourish on chronicle save

When `/api/chronicle/save` returns success, the success toast's icon
is the tusk sigil drawing itself via SVG stroke-dashoffset animation
(0.8s). Sells the "tome was written" beat.

### A-7 — Upload drop-zone shimmer

When the user drags files over the upload zone, the dashed border
animates as a moving brass-gradient (CSS `background-position`).
Currently it just changes colour.

### A-8 — DM-question card flip

The DMQuestionsModal's per-question card flips with a Y-axis rotate
(160ms) when answered — visual confirmation that the answer landed
before the next card slides in.

### A-10 — Toast brass slide-in

The sonner toast already slides; replace the slide with an "unfurl"
keyframe that scales the toast x-axis from 0 → 1 (350ms, ease-out),
suggesting a small scroll unrolling.

---


</div>
</details>

<details class="docs-section">
<summary><h2>Project conventions (binding for future work)</h2></summary>
<div class="docs-section-body">


- **Language:** TypeScript everywhere except the Whisper sidecar
  (Python). No Python in `src/` or `server/`.
- **Indentation:** match surrounding code (2 spaces).
- **Paths:** use absolute imports via the `@/` alias configured in
  `tsconfig.json` and `vite.config.ts`.
- **No new top-level frameworks.** Stick with React 19, Express 4,
  Vite 6. No Next, no Redux, no Zustand.
- **Persistent state goes to disk, not localStorage.** localStorage is
  reserved for ephemeral UI state. Disk state lives in the platform
  app-data directory (see below).
- **Express routes for new persistent state.** The React app talks to
  disk through the Express API, not by reaching into the filesystem
  from the browser.
- **Provider choice is per phase.** The routing document names a default
  provider and any phase can override it, so one run can mix providers;
  there is no run-start selection prompt.
- **No emojis in code or docs unless explicitly requested.**
- **Don't add error handling for impossible cases.** Validate at
  boundaries (user input, file IO, network), trust internal types.
- **No comments that explain what code does** — only why, and only
  when non-obvious.
- **Animations honour `prefers-reduced-motion`.** Every new keyframe
  added under `@layer components` in `src/index.css` is silenced by
  the existing media query.

### App data directory

Cross-platform paths via the `env-paths` npm package:

```ts
import envPaths from 'env-paths'
const paths = envPaths('tusks-tomes', { suffix: '' })
// paths.config — settings, glossary, speakers, profiles, routing, providers.enc
// paths.data   — recordings, transcripts
// paths.cache  — capability probe results
```

Resolves to:
- Windows: config `%APPDATA%\tusks-tomes\Config\`, data `%LOCALAPPDATA%\tusks-tomes\Data\`, cache `%LOCALAPPDATA%\tusks-tomes\Cache\`
- macOS: config `~/Library/Preferences/tusks-tomes/`, data `~/Library/Application Support/tusks-tomes/`, cache `~/Library/Caches/tusks-tomes/`
- Linux: config `~/.config/tusks-tomes/`, data `~/.local/share/tusks-tomes/`, cache `~/.cache/tusks-tomes/`

App state lives under these roots, apart from the repo's `Sessions/` folder and the lore folder you pick. `server/platform/appData.ts`
exposes the canonical accessor functions.

The project was previously named "Silence Beyond the Sea" and used the
env-paths key `silence-beyond-the-sea`. `migrateLegacyAppData()` runs
at server boot and moves any pre-rename trees into the new locations
exactly once.

---


</div>
</details>

<details class="docs-section">
<summary><h2>Glossary of terms</h2></summary>
<div class="docs-section-body">


- **Phase 1 / 2 / 3 / 3.5 / 4 / 5** — the user-facing phase numbers, used
  in the app and every doc. Don't renumber. The files in
  `shared/engine/pipeline/phases/` count differently: Polish (3.5) is
  `phase5Polish.ts` and Condense (5) is `phase6Condense.ts`.
- **Grounding** — Phase 1; correcting transcript text against the KB
  and the glossary.
- **Audit** — Phase 2; surfacing DM clarification questions.
- **Chronicle** — the Phase 3 output: narrative prose of the session.
- **Polish** — Phase 3.5; local-only smoothing of the chronicle. Cloud
  providers skip this phase (pass-through).
- **Extras** — the Phase 4 output: jests, gore, quotes.
- **Condense** — Phase 5 (optional, user-triggered): tightened
  retelling of the key parts, plus an optional quick recap.
- **Glossary** — the structured corrections data
  (`safeReplacements` + `contextualHints`) in
  `{configDir}/glossary.json`.
- **Speakers** — the persistent mapping of
  `discordUserId → playerName → characterName` in
  `{configDir}/speakers.json`. The `discordUserId` is a Craig-derived
  identifier — usually the Discord user ID Craig embedded in the
  filename, or a stable hash of the filename for non-Craig sources.
- **Provider** — a cloud connection (`gemini` | `openrouter` |
  `claudeCode` | `codex`) or a local LLM backend (`local`).
- **Profile** — per-provider configuration: which model to use for
  which phase.
- **Routing** — for a given pipeline run, which provider/profile
  handles which phase. With Hybrid Mode, may mix local + cloud.
- **Mini-probe** — the 2-test local-LLM capability check (structured
  JSON + grounding fidelity).
- **Session** — one recorded D&D session, identified by `sessionId`
  (UUID). Source is a Craig zip or loose audio uploaded via the
  Sessions tab.
- **Utterance** — a single audio file (one speaker, one continuous
  stretch). For Craig uploads, the whole per-speaker track becomes one
  long "utterance" before the live queue splits it on word-gaps.
- **Chunk (upload)** — one Craig zip's worth of tracks. Sequential
  chunks stitch end-to-end into one session.

---


</div>
</details>

<details class="docs-section">
<summary><h2>Future work (speculative — not authorised for autonomous pickup)</h2></summary>
<div class="docs-section-body">


Deferred until there's user feedback to ground them. Mostly carried
over from the previous roadmap with a couple of additions; items
already promoted into the Quality-of-life backlog above are removed.

- **Batch API support.** Gemini's batch mode offers a ~50%
  discount for batched processing with delayed delivery. Phases 2 and
  4 are excellent candidates. Adds latency, fine for non-interactive
  runs.
- **Glossary update proposals.** After each chronicle, a Tier-1 pass
  surfaces newly-introduced names for user review.
- **Continuous quality sampling for local LLMs.** Re-route 5–10% of
  local outputs through the cloud as a verifier; flag drift early.
- **Multi-language support.** Whisper handles it; the pipeline
  doesn't. Would touch every prompt.
- **Concurrent sessions.** One session at a time is enough for now.
  Concurrency means GPU scheduling, queue management, etc.
- **App packaging (Electron / Tauri).** Promoted to active roadmap as the Tusk's Tomes Launcher — see "What's coming next".
- **Embedded Python distribution.** Bundling a `python-embed` build so
  the user doesn't need a system Python install. ~150 MB per platform.
- **Phase 3 prompt for local providers at higher capability tiers.**
  The mini-probe currently hard-codes `phase3: false` for local
  models. A richer probe could validate prose quality and unlock local
  Phase 3.
- **PWA / installable webapp.** Service worker for offline asset
  caching once the local-LLM path is reliable enough that the user
  could genuinely run offline end-to-end.
- **Player-share mode.** Read-only export of the chronicle as a static
  HTML page (no API keys, no toolbar) for sharing in a campaign
  Discord. Renders the same prose + extras the user sees.

---


</div>
</details>

