# Your first chronicle

<sub>Last edited 26 December 2026. Last checked for Tomes 3.0.0</sub>

A complete first-time walkthrough from "I have a session to chronicle" through "I have a polished chronicle saved to disk", including what to do if you hit a rate limit halfway through.

> **Just want the speedrun?** Five bullets: paste transcript → add an API key → press **Begin the Chronicle** → answer DM clarifications when prompted → done. Read the rest if any of those steps surprise you.

Not installed yet? [Install with Docker](docker.md) is the recommended route, or see [Installation](installation.md) for the install without Docker.

---

## Step 1 — Drop a transcript or recording

Three workflow paths. Pick the one that matches what you have. On a new install, connect an AI first ([Step 2](#step-2--configure-once)): until then **Home** may not offer **Add a session**.

### I have any text transcript

The **Add a session** page accepts free-form text. Came from NotebookLM? A previous Whisper run? A manual notetaker? Doesn't matter — Tomes doesn't care where the words came from.

**How:** on **Home**, press **Add a session** → paste in the **Raw transcript** box → next step.

### I have a YouTube auto-caption file

If you already upload sessions to YouTube (public, private, or unlisted), the auto-caption `.sbv` works directly.

**How:** YouTube Studio → your video → Subtitles → ⋮ → Download `.sbv`. Then in Tomes, in the **Library**, open **Tidy a caption file** → **Choose .sbv file** → **Repair captions** → **Download corrected .sbv**. On the **Add a session** page, load that file with **Load .txt / .sbv**. You can also load the first file there and skip the repair.

### I have a Craig multitrack recording (best result)

Per-speaker audio tracks survive end-to-end into the chronicle, so every line of dialogue is attributed to the right character. Requires the **Audio Transcription** add-on (already built in if you use Docker).

**How:** **Settings → Add-ons**, find **Turn recordings into text** → **Install** (one-time setup that downloads the Whisper sidecar — roughly **5–15 minutes** depending on your connection, since the Python environment, including `torch` and the CUDA wheels, is about 1.5–2.5 GB). Restart Tomes when prompted. Then **Home** → **Add a session** → drop the Craig `.zip` → **Save Part 1** → **All audio uploaded — start transcription** → edit speaker mappings while Whisper grinds → **Use this transcript**. Without an NVIDIA card this is slow; [paid cloud transcription](../extras/audio-transcription.md) is optional.

Deep dive: [Extras & integrations → Audio Transcription](../extras/README.md#audio-transcription--the-only-one-that-installs).

---

## Step 2 — Configure once

You only do this for the first session; after that it sticks.

### Add an LLM API key (required)

**Settings → AI and models** → paste at least one (a signed-in Claude Code or Codex CLI also works without a key). OpenRouter is the simplest start: one key, around 400 models including every Anthropic and OpenAI model ([sign-up walkthrough](../models/choosing-a-provider.md#openrouter--one-key-around-400-models)). A paid Google Gemini key is the other route.

The quickest way is **Set up Tusk's Tomes** on the first page: it asks first whether you pay for Claude or ChatGPT, and with either you can sign in there and need no key. Otherwise choose OpenRouter and paste the key. It tests the key, saves it, and picks the model that did best for each step.

Keys are encrypted at rest. The keystore is machine-bound and the GUI is the only way to manage them — they never appear in `.env`, never appear in logs, and never leave the host except when calling the provider itself.

### Upload your campaign lore (optional but huge upgrade)

**Campaign** → Input folder **Choose folder…** → pick the folder that holds your campaign notes (PDF, Word, text or Markdown files, an Obsidian vault included). Tomes only reads it, and uses it to ground the chronicle: proper nouns get spelled correctly, and the narrative voice picks up your world's tone. With no Input folder chosen, Tomes reads the documents in your Output folder. If a file can't be read (damaged, password-protected, empty or scanned), the card names it and says what to do.

Without lore: the chronicle is still good but uses generic fantasy phrasings. With lore: the model writes in your campaign's actual voice.

### Set character + player names (optional)

**Campaign** → **Speakers**: give each speaker a player and character name (**Add speaker** adds one). Persists across sessions, so you set it once and forget. The chronicle then writes "Quillfeather drew his sword" instead of "Speaker 3 drew his sword". The AI you choose is told the character, never the player.

---

## Step 3 — Begin the Chronicle

Under your transcript, **When was this played?** takes the day of the session (**Today**, **Yesterday** or **Another day**), or you can leave it.

Tick what you want under **What to write** (Chronicle, Extras, Condensed, Quick recap) and set how long the condensed version should be. Tomes says about how many words to expect. Then press **Begin the Chronicle**.

The pipeline runs through five phases. The page shows which one is running and how far along it is.

| # | Phase | What it does | How long |
|---|---|---|---|
| 1 | **Ground** | Cleans up `[Music]`/`[Laughter]` markers, applies your glossary, runs an LLM pass to fix misheard names against the KB. | Scales with the transcript |
| 2 | **Audit** | Looks for ambiguous moments and surfaces clarification questions for you to answer. Most chunks return zero questions. | Small output |
| — | **DM clarifications** | The run waits and the questions appear on the page. Answer what you can and press **Continue to chronicle**, or press **Skip all**. | You |
| 3 | **Chronicle** | The big one — turns the grounded transcript into novel-style prose, attributing dialogue to characters. | Scales with the transcript |
| 3.5 | **Polish** | Smoothing pass for a locally written chronicle. It runs only when Chronicle is routed to a local model, which the app does not offer, so it does not run today. | Local only |
| 4 | **Extras** | Extracts jests, gore, and memorable quotes (tagged funny / stupid / dark; single lines or multi-speaker exchanges). | Small output |
| 5 | **Condense** | The key parts of the story, retold as shorter prose. Can also write a quick recap: one paragraph and about five bullets. Length controlled by the **Condense length** slider under **What to write** (default 20%). Runs automatically when "Condensed" is checked at run start. | Small output |

Wall-clock time depends on the transcript's length, the models you route to and your provider's pacing. Local LLMs are slower, depending on hardware. The table is in run order: Polish (3.5) comes straight after the chronicle, before Extras (4), which reads the grounded transcript.

A card on the **Add a session** page shows the step, the part it is on (such as part 3 of 8) and what the run has cost. The chronicle appears there when it is ready, with each step's calls, tokens and time.

You can close the page and come back later, as long as Tomes itself keeps running. [What that changes](../chronicling/how-the-phases-work.md#keep-a-run-going-when-the-page-closes).

On an API key, you can cap what one run costs: **Settings → Spending → Spending limit for one run** (0 means none). The run pauses at the limit with your progress saved.

---

## Step 4 — Review the chronicle

When the run finishes, the chronicle is on the page to read, with its parts as tabs:

- **Chronicle** — the main narrative prose.
- **Short version** — the condensed version, a shorter retelling; or the quick recap, one short paragraph and about five bullets for a player who missed the session. If there are both, choose between **One page** and **Quick recap**. If you didn't tick them, press **Write a short version** or **Write a quick recap** under **Add to it**.
- **Quotes** — the quotes, then **Jests** and **Gore**: the standout moments from Phase 4. If you didn't tick Extras, press **Collect quotes and moments** under **Add to it**. Quotes are tagged Funny / Stupid / Dark. A quote can be a single line or a short back-and-forth: when the joke is the volley rather than any one line, the whole exchange is kept together and shown with each speaker's turn in order. With a cloud model, a jest or gore entry has its lines beneath the description too. After a long session you see 25 quotes at most, with the rest under **More from this session**. **Choose quotes** lets you pick your own, and **Remove** takes out an entry you don't want.
- **Transcript** — the text the chronicle was written from.

If anything feels off, you can re-run the whole pipeline from the same transcript — your glossary edits will be picked up automatically.

---

## Step 5 — Save and share

### Auto-save to disk

Tomes writes the chronicle to `<repo>/Sessions/<campaign>/<campaign> - Session <n>.md` when you first see the finished chronicle (at once if you left the page open), and again whenever extras or the condensed version arrive; it needs a campaign name, at the latest when the chronicle appears. The chronicle keeps the name its run began with: to change it afterwards, press **More** on the page where it was written, then **Change its name**. (In the old look, type the new one at the top of the page and press **File as**.) Another chronicle's file is never replaced, nor one you have edited yourself; the new one is saved as `<campaign> - Session <n> (2).md`. The folder is gitignored — you decide whether to commit individual chronicles.

### Save to Tusk's Lore (`.docx`)

Once you've chosen an Output folder (Settings → Storage and backup → Output folder **Change…**, or in Docker the line that card writes; any folder, a Google Drive one included; a new Docker install has none; choose a folder for a second copy of your work and the Word files are put there), a chronicle that has just finished, on the page where it was written, has **Save as Word in Tusk's Lore** and **Save the short version in Tusk's Lore** under **More**. Output lands at `<Output folder>/Sessions/<campaign>/Session-NN-<date>-<full|condensed>.docx`. A file already there that differs, one you edited in Word for example, is kept, and the new one is numbered: `… (2).docx`. Every finished session is also there as an Obsidian note by itself, in `Obsidian notes/<campaign>/Session N.md`, ready to copy into your vault. **Save as an Obsidian note**, under **More**, gives you the same one, also where Docker keeps everything and there is no folder to open.

### Send to Tusk's Vault

If you've also installed [Tusk's Vault](https://github.com/KochiTusker/Tusks-Vault) as a sibling, **Send to Vault**, under **More**, pushes a markdown copy into Vault's `Lore/Tomes/` tree. Vault then makes the chronicle searchable via `@`-mention in Discord. See [Tusk's Vault](../extras/tusks-vault.md). The Docker version has no pairing and no button.

---

## If it gets stuck on a rate limit

Every LLM provider rate-limits API calls — paid keys have generous limits but they're not unlimited, and an optional free-tier Gemini key has tighter per-minute and per-day quotas that a long run can trip.

The run slows down by itself. If your provider still refuses, it pauses with everything finished so far saved, and says why. Press **Resume** when the limit has cleared: a minute for a per-minute limit, usually the next day for a daily one.

### If the page writes the run

This is only for a run written by the page itself, because you turned off **Settings → Updates and advanced → Keep runs going when the page closes** or opened Tomes from another device. When Gemini returns a 429, a dialog opens with four options.

| Provider | On a 429 (too many requests) |
|---|---|
| Gemini | Names the kind of limit and opens the dialog. A daily quota is a message that says per day, or three exhaustions within five minutes; a rate limit is per minute or unclear. Anything else waits and retries with no dialog. |
| OpenRouter | Waits what its `Retry-After` header says; without one, 35 seconds, and 65 before the last of four retries. |
| Claude Code and Codex | Do not retry: the run pauses and saves a checkpoint. |

The dialog offers four exits:

- **Stop and export what we have**: use it when you have decided to call it a night. The partial chronicle downloads as Markdown.
- **Slow down (3× longer between calls)**: same key, wider gaps. It is disabled for a daily quota.
- **Pause and save for later**: writes a checkpoint. Close the app and click **Resume** under **Paused earlier** once the quota refills.
- **Switch to paid key for the rest**: needs a paid key. It saves a checkpoint, then **Resume** continues on the paid key.

Pausing and resuming tomorrow is usually the right call for a daily quota. Behind the dialog a rate-limited Gemini call keeps retrying, with 35-second waits and 65 seconds before the last of four retries. A daily quota with no other key to switch to stops at once.

---

## The closed-loop pitch

Once you've set up Tomes the way you like it, the recurring per-week work is:

1. Drop a transcript / recording (60 seconds)
2. Press **Begin the Chronicle** (zero seconds)
3. Walk away while it runs
4. Open the finished chronicle when you're back

**Same three clicks per week, forever.** That's the design goal — minimal recurring effort, maximum recurring value.

---

## Next steps

- [Features](../about/features.md) — the full feature list, organised by what you do.
- [Workflows](../importing/README.md) — the three workflow paths in more depth.
- [Providers](../models/choosing-a-provider.md) — picking an LLM, getting an API key, the cost story.
- [Extras](../extras/README.md) — the optional modules.
- [Architecture](../about/how-its-built.md) — what happens under the hood, phase by phase.
