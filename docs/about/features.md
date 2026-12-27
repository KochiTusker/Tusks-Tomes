# Everything it does

<sub>Last edited 27 December 2026. Last checked for Tomes 3.0.0</sub>

The full list. Most of these exist because something annoyed me once and I
fixed it — which is why the set is a bit lopsided, with a great deal of care
spent on getting names right and comparatively little on, say, theming.

Core features work straight away. Anything needing an optional module is
labelled, and you can ignore those entirely if you only want to paste
transcripts.

<details class="docs-section">
<summary><h2>Core (no add-on needed)</h2></summary>
<div class="docs-section-body">


### Optional modules, only one of which installs
The core app runs without Python or any local LLM runner installed. Seven modules extend it, and exactly one — Audio Transcription — is a real installation, with live install logs streamed over Server-Sent Events and a restart when it finishes. The other six ship with the app and mount unconditionally; whether one is *usable* is a detection question its own status row answers, not an installation question. See [Extras & integrations](../extras/README.md) for the catalogue.

### YouTube `.sbv` pipeline
Drop a YouTube auto-caption file and the model cleans up hallucinations using your glossary as ground truth. Caption repair lives in the **Library**, as **Tidy a caption file**. The cleaned `.sbv` then goes through the same five-phase pipeline as any other transcript.

### 5-phase LLM pipeline
- **Phase 1 — Cleanup + grounding** (deterministic pre-pass + AI grounding against your glossary).
- **Phase 2 — Audit** (compares raw vs grounded, surfaces DM questions).
- **Phase 3 — Chronicle** (narrative prose in your campaign's voice).
- **Phase 3.5 — Polish** *(the clean-up pass for a locally written chronicle; it runs only when Chronicle is routed to a local model, which the app does not offer, so it does not run today).*
- **Phase 4 — Extras** (memorable quotes, jests, gore — curated).
- **Phase 5 — Condense** *(optional — the key parts of the story as shorter prose, and a quick recap of one paragraph and about five bullets).*

**Your choice of quotes.** 25 at most show first, with the rest kept below. **Choose quotes** goes through them one at a time (favourite, like or leave out), and lets you mend or join them, with no AI cost. **Remove** takes out a quote, jest or gore entry; once you have chosen your quotes, use **Change**, then **Leave out**.

### Pick any cloud LLM, switch live
Around 400 models through a single [OpenRouter](../models/choosing-a-provider.md) key — including every Anthropic and OpenAI model at pass-through rates — or Gemini directly (with free + paid tier handling). Hot-swap at any time from Settings; no restart required. Local routing (Ollama / LM Studio / Unsloth) and subscription routing through the [Claude Code](../extras/claude-code.md) or [Codex](../extras/codex.md) CLI are built in.

### Chronicle Reforge
In the **Library**, open a session and press **More → Write it again**. Re-run the later phases of a finished chronicle on a different model without starting over. Keep the chronicle and redo just the extras (quotes / jests / gore) and the condensed chronicle or quick recap on any other AI you have connected — or regenerate the chronicle itself in a chosen persona voice. You can redo just one list, such as the quotes, and keep the jests and gore you already have. Extras can be read from the grounded transcript (thorough) or the chronicle prose (cheaper). Saves a new library entry; your original is kept. See [reforge.md](../chronicling/reforging.md).

### Dice from Foundry (experimental)
Reads the file the Tusk dice recorder saves from Foundry and works out which rolls really counted, from the dice, the hit points and what was said at the table. One file can hold several evenings, and it works on sessions you have already chronicled. Link Foundry once and its sessions come over by themselves. Off by default, and it needs a Foundry module that is planned for Tomes 3.1. See [Dice from Foundry](../chronicling/dice-from-foundry.md).

### Campaign Wrapped (experimental)
One list of what a campaign's saved sessions add up to: who turned up, hours played, the time between sessions, who talks the most, who is quoted most, jests and best kills, laughs round the table, damage dealt and taken, natural 20s, times each hero went down, and the words and running jokes you choose, each with the lines behind it. That uses no AI and costs nothing. When you ask for it, an AI also reads the sessions once for things that happened, such as crimes, romances and promises, and Tomes checks each one against the transcript. From all of it Tomes makes cards to flick through with your table, which you check first: they start in your group's own humour, and you choose the tone, change the words, or leave a player out. The cards can also become a video, wide or for a phone, with your own song. Off by default. See [Campaign Wrapped](../chronicling/campaign-wrapped.md).

### Refusal markers + targeted repair
When any AI declines a part, or stops part-way and can't finish it in smaller pieces, that part is marked in the output and the run carries on. **Repair what is missing**, on the finished chronicle, has just those parts written by whichever of your connected AIs you pick, with no full re-run. It starts on a plan you are signed in to, or a free key, where another AI than the one that declined has one, and says who charges.

### Adaptive per-provider pacing
Between chunks Tomes waits long enough to stay under the provider's limits. Gemini uses a static table keyed on the key tier (paid or free) and the model (Pro or Flash). OpenRouter is paced on requests per minute: 20 for `:free` models and a nominal 60 for the rest. Claude Code, Codex and local runners are not paced. When OpenRouter answers a 429 with `Retry-After`, Tomes waits exactly that long; Gemini retries on fixed waits.

### Per-provider chunk sizing
Cloud chunks are sized for each provider's throughput budget — Gemini paid runs the largest chunks, since a 1M context absorbs them easily. Fast-tier models run chunks roughly half the flagship size: cheaper per call, and they degrade less on long inputs. Local LLMs use a single conservative table because consumer GPUs lose accuracy on long contexts. Editable in `shared/engine/providers/chunking.ts` if you want to override.

### Help inside the app
Every doc that lives in the GitHub repo also renders inside the app, under **Help**. Search finds the right part of a guide from everyday words, or pick one from a list grouped by what you are trying to do. Each guide shows when it was last edited and the version it was last checked for. Module rows link straight to the relevant doc with one click.

### Per-phase model routing
Different phases have different needs — grounding wants determinism, the chronicle wants prose. **Settings → AI and models** gives each phase one row: the model in effect, what that phase costs on it, and what the phase actually wants from a model. The picker covers every connection you've configured, grouped by how the call is billed rather than by who made the model.

If you'd rather not assemble a recipe by hand, guided routing offers a ladder of complete presets — each one line, with its reasoning and measurements behind an information control, and the rung matching your current routing badged so you can see where you stand.

### One menu, on a computer or a phone

A menu at the side, or along the bottom on a phone, a Home page that shows the one thing to do next, a Library that finds a session by any word in it and opens it as a page to read or to copy into WhatsApp or Discord, Settings as a short list you can search, and guides you can read light or dark. The old tabs are still there under **Settings → Look**. [Where things moved](../settings/the-new-look.md).

### Your lore
Campaign notes and documents (Markdown, text, Word, PDF) used as in-context grounding for the narrative phases. The model writes in your campaign's voice instead of a generic fantasy tone. There are two folders: the [Input folder](../extras/obsidian-vault.md), chosen under **Campaign**, which Tomes reads and never changes, and the Output folder, chosen in **Settings → Storage and backup**, where it saves chronicles. A lore file that can't be read is named under **Campaign**, with what to do.

### What a run spends, and a limit on it
The run card on the **Add a session** page lists each step: calls, tokens sent and received, how many were reused from a cache, and how long it took. **Settings → Spending** has a limit for one run: on an API key, a run that reaches it pauses with its progress saved.

### A chronicle that carries on with the page closed
Tomes writes the chronicle by itself, and any page you open shows how far along it is and what it needs, with **Pause**, **Stop** and **Resume**. [What it changes](../chronicling/how-the-phases-work.md#keep-a-run-going-when-the-page-closes).

### Shorter runs
The steps around the chronicle send up to three parts of your session to the AI at once, so a whole run finishes sooner at the same cost. If your plan or provider says to slow down, that step goes one part at a time. The switch is **Run prep steps side by side**, in **Settings → Updates and advanced**.

### Opt-in savings and quality switches
**Settings → Updates and advanced** also holds switches that are off until you turn them on, among them **Skip unchanged chunks when you run a session again**, **Cache the lore on Claude Code**, **Send lore as cards**, **Check questions against the whole session** and **Keep a session ledger**.

### Run it in Docker
Docker is the recommended way to install Tomes: no Node.js, Git or Python to set up. Proven on Windows; the macOS and Linux launchers are not yet proven on real machines. See [Install with Docker](../getting-started/docker.md).

### Glossary + speakers
One-time setup (edited in-app) keeps proper nouns spelled correctly forever. Speaker mappings persist across sessions so player + character names are pre-filled on every upload.

### One-click Tusk's Vault export
Sibling-detect [Tusk's Vault](https://github.com/KochiTusker/Tusks-Vault) install; **Send to Vault**, under **More** on a finished chronicle, copies it into the Vault checkout's `Lore/` folder. Vault answers from it when that folder is what it reads. Not offered in Docker.

### Listen for laughter (experimental, off by default)
Finds where the table laughed in a recording with one track per person, so Extras takes a second look there. [How it works](../extras/audio-transcription.md#listen-for-laughter-experimental-off-by-default).

### In-app updater
**Settings → Updates and advanced** → *Check for updates* → *Apply update*. Runs a guarded `git pull` and prints the `npm install` command when dependencies changed. Refuses to clobber uncommitted edits to the app's own files; a file you added yourself, such as a screenshot in the app folder, doesn't block it. Nor does a `package-lock.json` that setup itself rewrote.

### Encrypted-at-rest keystore
AES-256-GCM with a machine-bound scrypt key (hostname + username + platform). A copied `providers.enc` does not decrypt on a machine with a different host name or user name. The dashboard never shows raw keys back — only "configured / not configured" indicators.

### Localhost-only by default
Server binds to `127.0.0.1` by default. Other devices on your LAN cannot reach the UI without explicit opt-in (`TUSKS_HOST=0.0.0.0`), and even then they get read-only access unless you also set `TUSKS_LAN_WRITES=1`. Cross-origin POSTs to `/api/*` are rejected by a same-origin middleware so a malicious page can't drive-by-trigger an install.

### Auditable setup scripts
Plain readable shell, no silent system installs. Open `setup.bat` / `setup.sh` in Notepad first if you want — they're about 100 lines.

### Resilient state
All disk writes go through atomic rename-from-tmp. Crashes mid-write leave the old file intact. `localStorage` writes use quota-aware wrappers that surface a UI event on overflow.

---


</div>
</details>

<details class="docs-section">
<summary><h2>Audio Transcription</h2></summary>
<div class="docs-section-body">


The one module that installs. See [Audio Transcription](../extras/audio-transcription.md) for the full deep-dive. The features it adds:

### Multitrack Craig ingest
Drop one or more [Craig](https://craig.chat) zips, or per-speaker WAV / FLAC files. Same speaker across Craig chunks is auto-merged by speaker ID.

### Staged batch uploads
For long or chunked sessions: commit Part 1, then *Add another batch* for Part 2/3/…, then *All audio uploaded — start transcription*. Each batch saves independently and is restartable.

### Offline Whisper
`faster-whisper` runs on the GPU when it can and falls back to the processor; on Windows the installer uses `nvidia-smi` to choose the CUDA build of torch. A three-hour session with five or six speaker tracks takes roughly half an hour on a mid-range NVIDIA card — about 10 minutes per hour of session — and several times longer on CPU. With the local engine, audio never touches the network.

### Cloud transcription (off by default)
For computers without a working NVIDIA card, **Settings → Add-ons** can send the speech in each track to Whisper through OpenRouter, on your own paid key. Tomes shows the speech in the recording and the estimated cost before you start, and you can retry only the tracks that failed. See [Audio Transcription](../extras/audio-transcription.md).

### Speaker-aware merged SBV
Every Whisper segment from every track is sorted into one chronological transcript with `[Character (Player)]` labels. The pipeline preserves these labels all the way into the final chronicle.

### Sessions history
**Library → Recordings** lists every recording you've uploaded — view or download a transcript, delete a session, or send it to the **Add a session** page, where you can run it again with different routing. Uploading is the first thing on that page.

---


</div>
</details>

<details class="docs-section">
<summary><h2>Local LLMs</h2></summary>
<div class="docs-section-body">


See [Local LLMs](../extras/local-llms.md) for the full deep-dive. The features it adds:

### Three local runner integrations
Ollama (default port 11434), LM Studio / any OpenAI-compatible server (1234), Unsloth Studio (8888 with OAuth2 password auth). The panel probes each default port when it opens, and **Detect again** repeats the check and lists available models.

### Runner launch route
The server can spawn the local runner (detached, survives a Tomes restart), launching `ollama serve` with `OLLAMA_FLASH_ATTENTION=1` and `OLLAMA_KV_CACHE_TYPE=q4_0` set. The Local LLMs panel has no button for it, so you start the runner yourself.

### Capability probe
Runs two fixed tests against your selected model, structured JSON and grounding, and reports both scores plus tokens/sec, then marks which of Phases 1, 2 and 4 it qualifies for. Lets you compare models without spending cloud for a real run.

### Per-phase routing
**Settings → AI and models** assigns each phase to a different target. Local Phase 1 plus cloud Phase 3 is a common pattern — Phase 1 is the chattiest phase and grounding is cheap; Phase 3 wants the best prose model.

### Same-origin proxy
Tomes proxies the browser's calls through `/api/local/*` instead of sending them straight to `localhost:11434`. The proxy only forwards to `localhost` or private-network addresses.


</div>
</details>

<details class="docs-section">
<summary><h2>Claude Code</h2></summary>
<div class="docs-section-body">


See [Claude Code](../extras/claude-code.md) for the full deep-dive. The features it adds:

### Bring-your-own Claude subscription
Power the pipeline with your locally-installed [Claude Code](https://docs.claude.com/en/docs/claude-code) (Pro/Max) plan instead of a per-token API key. The app shells out to the `claude` CLI you've already logged into in headless mode — it never handles your credentials. Tomes has no Anthropic key slot, and it removes any Anthropic key or token left in your shell from the call, so it always resolves to the subscription.

### Per-phase routable
Assign it to individual phases in the routing rows — e.g. Claude Code for grounding and chronicle, something cheaper for the rest.

### Usage-window aware
Subscriptions meter headless use in rolling ~5-hour windows. The pipeline is token-heavy — **in testing, one full session used up to ~60% of the allowance in a window** — so budget one or two sessions per window and pair it with Chronicle Reforge to keep the cheaper phases on another model. Cost shows as **$0**, covered by your plan.


</div>
</details>

<details class="docs-section">
<summary><h2>The remaining modules</h2></summary>
<div class="docs-section-body">


### Codex (your ChatGPT subscription)
The same shape as Claude Code, for an OpenAI plan: phases run through the locally-installed `codex` CLI you've signed into, with no API key. Completely independent of Claude Code — use either, both, or neither. `OPENAI_API_KEY` is stripped from the CLI's environment so you can't be silently switched onto per-token billing. See [Codex](../extras/codex.md).

### whisper.cpp bridge
Transcription on AMD, Intel and Apple GPUs, which the built-in Whisper sidecar can't accelerate — it only has CUDA and CPU backends. You compile the build; Tomes detects it, reads its capability line so it can tell you "this is a CPU-only build" rather than leaving you wondering why it's slow, and falls back to the built-in engine if anything stops checking out. Nothing is downloaded. See [whisper.cpp](../extras/whisper-cpp.md).

### Chronicle Personas
Swap the narrator out of the default bardic voice. Six presets ship; you can author your own from a template, from scratch, or generated by your active LLM. Personas only override the prose phases (3, 3.5 and 5) — grounding, audit and extras are voice-neutral and untouched. Found under **Settings → Style and content**. See [Personas](../extras/personas.md).

### Obsidian Vault lore
Ground chronicles against an Input folder: an Obsidian vault or any folder of notes, read in place and never written to. For a vault the app derives an entity index from your notes' frontmatter aliases and bodies, cached outside the vault. One **Refresh** re-reads it. Chronicles are saved to the separate Output folder. See [Input folder](../extras/obsidian-vault.md).


</div>
</details>
