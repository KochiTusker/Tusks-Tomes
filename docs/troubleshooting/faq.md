# Common questions

<sub>Last edited 26 December 2026. Last checked for Tomes 3.0.0</sub>

Most of these came up either from someone trying it or from me staring at
something at midnight wondering why it wasn't working. If your question isn't
here, the [feedback form](https://docs.google.com/forms/d/e/1FAIpQLSdxdqOhb1SQvI3fs50gMJv_Cesh2MuxUm95QO2iZia5sFhyyQ/viewform?usp=header)
comes straight to me and "this bit of the docs made no sense" is a perfectly
good message to send.

## What running one session actually looks like

Start to finish, so you know what's normal and what isn't. If you want the
click-by-click version, that's [walkthrough.md](../getting-started/quickstart.md) — this is the
"what's happening, how long will it take, should I be worried yet" companion.
Skip past it for the individual questions.

**1. First launch.** Start the app and open `http://127.0.0.1:5173/` in your browser. **Home** opens and says **Connect an AI to start**. That's expected on a fresh install.

**2. Add a provider key (one-time).** Go to **Settings** → **AI and models**, where the **API Keys** block sits at the top. Pick a provider (OpenRouter is the simplest start; see [pricing.md](../models/costs.md) for what to expect), paste your key and **Save**, then press **Test**. A "key works" message means the key is good; an error message tells you what to fix. Your key is encrypted on disk at `%APPDATA%\tusks-tomes\Config\providers.enc` and is *machine-bound* — copying that file to another computer won't decrypt. Then press **Apply** on **OpenRouter everywhere** in the list of plans below, and **Save**, so each step runs on the model that did best at it. **Set up Tusk's Tomes** on the first page does all of this for you (see [recommended-settings.md](../chronicling/recommended-settings.md)).

**3. Get a transcript into the app.** Three workflows, pick whichever fits your group:
- *Paste text.* Copy any session transcript and paste it into the **Raw transcript** box.
- *Load a YouTube `.sbv` file.* Click **Load .txt / .sbv** and pick the auto-caption file you downloaded from YouTube Studio. Tomes parses the timestamps and detaches them.
- *Upload audio.* (Requires the Audio Transcription add-on, installed under **Settings** → **Add-ons**.) On **Home**, press **Add a session** and drag your `.mp3`/`.wav`/Craig zip onto the upload panel at the top. Whisper transcribes locally on CPU or GPU (unless you have chosen cloud transcription), then press **Use this transcript**.

For best results, first open **Campaign**: choose your notes folder as the **Input folder**, and add your campaign's names to the glossary below it — phase-1 grounding uses both.

**4. Set campaign + session number, click Begin.** Type a campaign name (e.g. "Curse of Strahd") and a session number at the top of the **Add a session** page. Click **Begin the Chronicle**. The disabled-state vanishes when both the transcript and a configured key are in place. The cost estimator shows a rough total before you commit.

**5. Phase 1 — Grounding.** Tomes splits the transcript into chunks and asks the LLM to correct Whisper's phonetic errors. Names like "Quillfeather" no longer come back as "quill father"; "Underdark Crusade" no longer comes back as "Underdog Crusade". The page shows which part it is on, such as *part 3 of 8*, and what the run has cost so far. This phase costs the most because it processes the full transcript at flagship-model quality.

**6. Phase 2 — Audit.** The pipeline compares the raw vs grounded transcripts and produces a JSON list of DM questions — short, specific clarifications you might want to answer ("Did the cleric cast Bless on round 2 or 3?"). The questions then appear on the page and the run waits: answer what you can and press **Continue to chronicle**, or press **Skip all**. Your answers go into the chronicle, extras and condense prompts as ground truth.

**7. Phase 3 — Chronicle.** This phase runs when Chronicle was ticked under **What to write**, where you choose the outputs before you begin. The main story prose lands here. This phase is intentionally **exhaustive** — it's the canonical long-form record. Expect roughly the same level of detail as the source transcript, not a summary. NPC dialogue is quoted; DM out-of-character speech is re-narrated as scene description (not quoted as dialogue). The chronicle appears on the page when it is finished.

**8. Phase 3.5 — Polish (skipped).** The clean-up pass for a locally written chronicle. It runs only when the whole run uses a local provider, which the app does not offer, so it does not run today and makes no model call.

**9. Phase 4 — Extras.** Memorable quotes (with speaker attribution), comedic moments ("jests"), and combat highlights ("gore"). All extracted as structured lists and rendered as cards. Cheap phase, fast.

**10. Phase 5 — Condense.** A tight recap, length set by the **Condense length** slider under **What to write** (0-100% in 5% steps, default 20% — about 2,800 words from a 14,000-word chronicle). The slider previews the projected word count as you drag; Phase 5 then instructs the model to aim within ±10% of that target. This is the version to share in your Discord recap channel; the full chronicle is the version to keep in your campaign vault. Ticking **Condensed** there (or pressing **Write a short version** on the finished chronicle) adds it alongside the chronicle; the chronicle is **not** shortened to make this — it's a separate output. For something shorter still, tick **Quick recap**: one paragraph and about five bullets, for keeping track from session to session.

**11. Review + export.** The chronicle, its short version and the quotes are tabs on one page. Press **Save as Word**, or **Save as Markdown** under **More**; your browser puts the file in its usual Downloads folder. Tomes also saves a Markdown copy to `Sessions/<campaign>/` in the repo by itself. If you have a [Tusk's Vault](../extras/tusks-vault.md) pair configured, **Send to Vault**, also under **More**, copies the chronicle into your campaign archive.

**Fixing a name or a line.** The chronicle text is editable. Press **Edit** above the chronicle, when it has just finished or when you open it from the **Library**. The text becomes a plain box holding the Markdown. **Save** updates your saved copy, and on one that has just finished it also rewrites the Markdown file kept in your campaign's sessions folder. **Cancel** throws the changes away. If the campaign or session number is wrong on one that has just finished, press **More**, then **Change its name**. (In the old look, type the right one at the top of the page and press **File as**.) The chronicle's editor doesn't change the quotes or the condensed version. To mend a quote, use **Choose quotes** on the **Quotes** tab, then **Change the lines**. If a passage is marked as refused, leave its `<!--TUSKS-REFUSAL:…-->` line in place until you have repaired it, because the repair uses that line to find where the new text goes.

**When a session was played.** Open it in the **Library**: under its name it says which day it was played, when it started and how long it ran. A Craig zip fills these in, as long as its `info.txt` is still inside; any other recording fills in only the length, and not even that when it came in several parts, because the breaks between them aren't known. A pasted transcript fills in nothing. That is why Tomes asks **When was this played?** under the transcript, before you begin: press **Today**, **Yesterday** or **Another day**. A day the recording knows is filled in already. If the game ran past midnight, pick the day it started. You can leave the question unanswered. Until you give the day, a session made from a recording says when it was transcribed instead. Click **Change**, or **Add when this was played** for an older one, to put it right. Tomes leaves them blank rather than guess.

**12. Pause and resume.** Press **Pause** at any time, and **Resume** to carry on from the last finished part. After Tomes or the computer closes, **Resume** does the same.

The rest of this step is for a run written by the page itself, which happens only if you turned off **Settings → Updates and advanced → Keep runs going when the page closes** or opened Tomes from another device. There the button is **Stop**, and the checkpoint is written to `%APPDATA%\tusks-tomes\Config\runs\`.

![A paused run in three steps, top to bottom. 1, the run stops: you halt it, a rate limit hits, or a chunk fails. 2, a checkpoint is saved on your machine. 3, a banner offers Resume or Delete, straight away or the next time you open Tomes; Resume carries the run on.](../assets/diagrams/pause-and-resume.svg)

Resume carries on at the saved chunk for Ground, Chronicle and Extras. Audit runs again from its start, without repeating Ground, and so does Condense, without repeating the chronicle. A run on a local model that fails in Polish offers **Continue from the Polish step** instead. A resumed run keeps the campaign and session it was saved with, for its title, its place in your Library and its files, even if the page shows others by then, and a Condense that finishes it uses the saved length. A run saved with no campaign name takes both from the page. **Delete** discards a checkpoint you no longer want, and a clean finish deletes it.

Closing and reopening the app lists the paused run under **Paused earlier**, and Home says so too. If you edited the glossary or the lore alias index while a run paused in Grounding, a warning says so but the resume still goes ahead: once a Grounding chunk had finished, the resumed run keeps the chunk boundaries saved at the pause, so the edit does not apply to chunks already dispatched.

**Closing the page while it runs.** Tomes carries on without it, and shows the run with **Pause**, **Stop** and **Resume** when you come back. If you turned off **Settings → Updates and advanced → Keep runs going when the page closes**, the run stops instead and you can continue it later. [What that changes](../chronicling/how-the-phases-work.md#keep-a-run-going-when-the-page-closes).

**What to do if something hangs.** The pipeline self-paces between chunks to stay under the provider's rate limits; long pauses between phase-progress events are normal. One long answer can take many minutes on a slow model; Tomes waits up to 30 minutes for it. If you don't see any progress for more than 5 minutes, press **Pause**; what is finished is kept. Then open **Settings → Updates and advanced → Diagnostics** and press **Build bundle now** for a report of what happened. Press **Resume** once the problem is sorted.

---

<details class="docs-section">
<summary><h2>What is Tusk's Tomes, in one sentence?</h2></summary>
<div class="docs-section-body">


A free, open-source, local-first AI session chronicler for D&D and other tabletop RPGs: it transcribes your session recording with Whisper (optional add-on, offline by default), then runs a 5-phase LLM pipeline to produce a polished narrative recap grounded in your campaign's own glossary and lore.


</div>
</details>

<details class="docs-section">
<summary><h2>Is Tusk's Tomes free?</h2></summary>
<div class="docs-section-body">


Yes. The software itself is MIT-licensed and free forever — no subscription, no account, no telemetry, no paywall. The only money you might spend is on a cloud LLM API key — Gemini and OpenRouter are both pay-as-you-go, and Tomes is engineered to keep that bill small (prefix caching, per-tier chunk sizing, guided routing recipes). A three-hour session costs from nothing to a few dollars depending on the routing you pick; [what it costs](../models/costs.md) has the current figure for each one, priced against the live catalogue. If you already pay for Claude or ChatGPT, the Claude Code and Codex CLIs spend that allowance instead of API credit. Local models via [Ollama](https://ollama.com), [LM Studio](https://lmstudio.ai), or Unsloth can take the grounding, audit and extras phases at no cost, but the chronicle itself needs a cloud model or a subscription. See [pricing.md](../models/costs.md).


</div>
</details>

<details class="docs-section">
<summary><h2>What is an API key, and how do I get one?</h2></summary>
<div class="docs-section-body">


A long password that lets Tomes use your account with an AI company, which then
bills you for what you use. You make one on the company's website:
[Google AI Studio](https://aistudio.google.com/apikey) for Gemini, or
[OpenRouter](https://openrouter.ai/keys) for many AIs with one key. Copy it,
paste it in **Settings → AI and models**, press **Save**, then **Test**.
Tomes keeps it encrypted on your computer. Never post it anywhere. If you lose a key,
make a new one there.

You need no key with a Claude or ChatGPT plan: see the next question.


</div>
</details>

<details class="docs-section">
<summary><h2>My API key doesn't work. What do I do?</h2></summary>
<div class="docs-section-body">


When you press **Save** in **Settings → AI and models**, Tomes tries the key and
keeps it only if the service doesn't refuse it. If it is refused, copy the whole key
again from the company's website, with no spaces, into the box for the right
company: a Gemini key and an OpenRouter key are different. If it still fails, make
a new key there. A key that was fine but stops part-way through a run has
usually [run out of credit](#it-says-i-ran-out-of-credit-what-now).


</div>
</details>

<details class="docs-section">
<summary><h2>Can I use my Claude Pro/Max subscription instead of an API key?</h2></summary>
<div class="docs-section-body">


Yes — use [Claude Code](../extras/claude-code.md), which is built in. It runs the pipeline through the `claude` CLI you've already installed and logged into, billed against your plan with **no API key**. One caveat: subscriptions meter headless use in rolling ~5-hour windows, and the pipeline is token-heavy — **in testing, one full session used up to ~60% of the allowance in a 5-hour window**. Budget for roughly one or two sessions per window, and consider letting Claude Code do the grounding + chronicle while [Chronicle Reforge](../chronicling/reforging.md) handles the cheaper extras + recap on Gemini.


</div>
</details>

<details class="docs-section">
<summary><h2>The extras or recap came out weak — do I have to re-run everything?</h2></summary>
<div class="docs-section-body">


No. **[Chronicle Reforge](../chronicling/reforging.md)** (**Library**, open the session, **More → Write it again**) re-runs just the later phases of a finished chronicle on a different model — keep the chronicle and redo the quotes / jests / gore and condensed recap on any other AI you have connected, or regenerate the chronicle itself in a persona voice. It saves a new entry, so your original stays put. And if a provider *declined* specific chunks, those are flagged in the output and **Repair what is missing** on the finished page has another of your AIs write only those.


</div>
</details>

<details class="docs-section">
<summary><h2>How do I fix a mistake in a chronicle?</h2></summary>
<div class="docs-section-body">


Open the session in the **Library**, press **Edit**, change the text, such as a character's name or gender the AI got wrong, and save it.
Edit changes the chronicle only. To have the AI redo the quotes, the short version
or the chronicle itself, press **More → Write it again**; the one you have is kept.
The chronicle can be written again only if its transcript was saved with it.
[Reforging a chronicle](../chronicling/reforging.md) says more.


</div>
</details>

<details class="docs-section">
<summary><h2>How do I make a chronicle longer or shorter?</h2></summary>
<div class="docs-section-body">


The chronicle is long on purpose: it is the full record. For less to read, tick
**Condensed** under **What to write** before you begin and set its length with the
**Condense length** slider, or tick **Quick recap** for one paragraph and a few bullets. For
a session you already have, open it in the **Library** and press **More → Write it
again**.


</div>
</details>

<details class="docs-section">
<summary><h2>Names are spelled wrong. How do I fix them?</h2></summary>
<div class="docs-section-body">


For a chronicle you already have, open the session in the **Library** and press
**Edit**. To get them right next time, give Tomes your notes: open **Campaign** and
choose an [Input folder](../extras/obsidian-vault.md). For a name it keeps
mishearing, add it to the **Glossary** on the same page, with the wrong spellings
you have seen.


</div>
</details>

<details class="docs-section">
<summary><h2>What is the glossary?</h2></summary>
<div class="docs-section-body">


A list of the names and words from your game, on the **Campaign** page: each one
spelled right, with the wrong spellings Tomes tends to hear. Tomes uses it to put
names right before it writes. It is optional, and you can add to it at any time.


</div>
</details>

<details class="docs-section">
<summary><h2>A line is given to the wrong person. What can I do?</h2></summary>
<div class="docs-section-body">


With a recording that has one track for each person, such as Craig's, open
**Campaign → Speakers** and check who each track belongs to. The names go in while
the recording is turned into text, so this helps the next one, not a transcript you
already have. Tomes can't tell voices apart in one mixed recording. YouTube captions don't say who is speaking, so Tomes works it out and
asks you; it can still be wrong in places.

In a finished chronicle, open the session in the **Library** and press **Edit**. For
a wrong name on a quote, press **More → Write it again** and redo the quotes.


</div>
</details>

<details class="docs-section">
<summary><h2>How do I share a chronicle with my players?</h2></summary>
<div class="docs-section-body">


Open the session in the **Library**. **Save as Word** gives you a file to send, and
**Copy** copies the part you are looking at, such as the short version or the
quotes, to paste into a chat. To print it, print the Word file. To let players ask questions about past sessions, use
[Tusk's Vault](../extras/tusks-vault.md).


</div>
</details>

<details class="docs-section">
<summary><h2>How do I keep my players' real names out?</h2></summary>
<div class="docs-section-body">


Tomes takes them out of the speakers' names in what you share. Your transcript names each speaker as Character
(Player), and a finished session's quotes, jests, gore and files name the character
only. A first name said out loud at the table can still appear, in a quote or in the
story itself, because Tomes can't tell it from a person in the story. Check before you
share; **Edit** changes one in the chronicle. The transcript itself always keeps both.
To put the players back in, tick **Keep players' real names in finished sessions** in **Settings → Style and content**.

**The AI you choose isn't told them.** Whichever AI it is, cloud or local, each speaker
label reaches it as the character's name alone, or as "Speaker 2" for a voice you
haven't named, and Tomes puts the names back in what it answers. A few things still go as
they are: a name somebody says out loud, because it is part of the words, a name written
in your own notes, and a name Tomes can't tell from a character's or an everyday word,
such as a voice called "Raven" that you haven't named yet. If you paste a transcript from
elsewhere, label its lines the way Tomes does, `[Character (Player)]`: a label written
another way, like "Sam: hello", goes as it is.


</div>
</details>

<details class="docs-section">
<summary><h2>Can I put a chronicle in my Obsidian vault?</h2></summary>
<div class="docs-section-body">


Yes. Open the session in the **Library**, press **More**, then **Save as an Obsidian
note**, and put the file in your vault. It has the session, the day and the characters
at the top. Tomes never writes into the vault you gave it to read.


</div>
</details>

<details class="docs-section">
<summary><h2>How do I delete a session?</h2></summary>
<div class="docs-section-body">


Open it in the **Library** and press **More → Delete the session**. It asks first.
The chronicle, short version, quotes and transcript leave the Library for good;
files already saved to your folder stay there. A recording is separate: delete it
under **Library → Recordings**. A chronicle made from it keeps its own copy of the
transcript in the Library. With an Output folder, and always in Docker, another copy
stays in `Transcripts/Raw` in that folder. A [backup](../settings/backup.md) keeps what
it already copied.


</div>
</details>

<details class="docs-section">
<summary><h2>Is my recording private? Does my session audio get uploaded anywhere?</h2></summary>
<div class="docs-section-body">


**Not by default.** Audio transcription happens locally, on your CPU or GPU, using [`faster-whisper`](https://github.com/SYSTRAN/faster-whisper) (via the [Audio Transcription add-on](../extras/audio-transcription.md)). The one exception is **cloud transcription** (**Settings → Add-ons → Transcription engine**), which is off unless you choose it: it sends the speech in each track to OpenRouter. See [cloud transcription](../extras/audio-transcription.md). With the local engine the raw audio never touches the network. Only the resulting **text transcript** + prompt scaffolding is sent to the LLM provider you've configured — and only when you click Run. The built-in [Local LLMs](../extras/local-llms.md) (Ollama / LM Studio / Unsloth) can take Ground, Audit and Extras, so the text for those phases stays on your machine; the chronicle and Condense always go to a cloud model or a subscription CLI. See [privacy.md](../security/overview.md) for the full trust model.


</div>
</details>

<details class="docs-section">
<summary><h2>Do I need a GPU?</h2></summary>
<div class="docs-section-body">


No, but it helps a lot — and it only matters if you're using the Audio Transcription add-on. It has to be an **NVIDIA** card.

![A flowchart for each track Whisper transcribes. First question: is whisper.cpp set up? If yes, your own whisper.cpp build transcribes, and it uses the GPU only if you built it with Vulkan, CUDA or Metal. If no, the built-in engine, faster-whisper, tries the GPU. If an NVIDIA GPU works, it runs on the GPU. If not, it is tried twice and then runs on the CPU until you restart Tomes.](../assets/diagrams/which-engine-transcribes.svg)

The built-in engine runs on `faster-whisper`, whose backend (CTranslate2) implements only two devices, `cuda` and `cpu`, so an **AMD, Intel or Apple GPU isn't used at all**: you get processor speed. The [whisper.cpp bridge](../extras/whisper-cpp.md) uses those cards if you compile a Vulkan or Metal build of whisper.cpp yourself. With an NVIDIA card, transcription runs at about 10 minutes per hour of session with five or six speaker tracks; on CPU it is several times slower. When installing it (Settings → Add-ons) on Windows, the installer checks for your GPU with `nvidia-smi` and installs the CUDA build of torch, or the CPU build if it finds none; on macOS and Linux the in-app install uses the CPU build.

An NVIDIA driver older than 525 counts as no usable card: the install check says what to update, and transcription runs on the processor until you do. Without a usable card you can also choose the paid cloud engine under **Settings → Add-ons → Transcription engine**; it is off unless you pick it. See [cloud transcription](../extras/audio-transcription.md).


</div>
</details>

<details class="docs-section">
<summary><h2>Which LLM provider should I use?</h2></summary>
<div class="docs-section-body">


![Four wants, each pointing at a route. Already paying for Claude or ChatGPT: use Claude Code or Codex. Wanting to use Google models: use Gemini with a paid key. Wanting the widest choice from one key: use OpenRouter, with about 400 models. Wanting Ground, Audit and Extras free: use a local runner for Phases 1, 2 and 4, plus one of the other routes for the chronicle.](../assets/diagrams/which-route-suits-you.svg)

OpenRouter's roughly 400 models include every Anthropic and OpenAI model, at pass-through rates. You can mix and match per pipeline phase in **Settings → AI and models**, where each phase gets one row. For most groups, a cheap model on the mechanical phases plus a strong one on the prose phase is the sweet spot. See [providers.md](../models/choosing-a-provider.md).


</div>
</details>

<details class="docs-section">
<summary><h2>Does Tusk's Tomes work with systems other than D&D?</h2></summary>
<div class="docs-section-body">


Yes. Pathfinder, Call of Cthulhu, Blades in the Dark, Vampire: the Masquerade, Daggerheart, Fabula Ultima, homebrew systems — anything you'd record as a Discord session or upload to YouTube. The chronicler doesn't know or care about the system; it grounds itself in *your* glossary and *your* lore PDFs, which is where system-specific terminology lives.


</div>
</details>

<details class="docs-section">
<summary><h2>How is this different from Otter.ai, NotebookLM, or the tabletop services?</h2></summary>
<div class="docs-section-body">


Two different answers, because they're two different categories.

**Otter, Descript and NotebookLM** have no concept of "this is a TTRPG session" — they'll mis-transcribe every fantasy proper noun and they upload your audio to their cloud. NotebookLM is closest in spirit, but it's a generic research tool: you'd upload a transcript by hand, prompt it by hand, and get generic prose rather than a chronicle.

**The services built for tabletop** — Tabletop Scribe, DnD Scrybe, Kazkar, SessionKeeper, Saga20 and others — are a fairer comparison, and several are good. They ground names against your lore too, so that isn't the difference. Three things are. Your audio stays on your machine by default, because Whisper runs locally rather than on someone's server. Attribution is known rather than inferred, because Craig hands over one track per player instead of one mixed recording. And you choose the model, the narrator and the prompts, because it's MIT-licensed.

The cost of the middle one is real: they work from a browser and this doesn't. See [comparison.md](../about/comparison.md) for the full breakdown, including when to pick one of them instead.


</div>
</details>

<details class="docs-section">
<summary><h2>Do I need Craig?</h2></summary>
<div class="docs-section-body">


No — Craig is one workflow, not a requirement. The lowest-friction path is the **YouTube `.sbv` workflow** (works without any add-on): if you already upload sessions to YouTube (public, private, or unlisted), download the auto-caption file from YouTube Studio and drop it in. Craig gives you per-speaker attribution throughout the chronicle, which is great if you want it, but it's optional. See [workflows.md](../importing/README.md).


</div>
</details>

<details class="docs-section">
<summary><h2>What's an "add-on"?</h2></summary>
<div class="docs-section-body">


An optional capability the core app doesn't need. The core program does paste-a-transcript chronicling with cloud LLMs on its own.

Five have a switch in **Settings → Add-ons**: **Turn recordings into text**, **Listen for laughter** (shown once recordings can be turned into text), **Dice from Foundry**, **Campaign Wrapped** and the **Link with Tusk's Vault**. Only the first has an install step: it downloads a Python environment, so it has an Install button, a live log and a restart. Listen for laughter downloads a small sound model when you switch it on. The rest (whisper.cpp bridge, Local LLMs, Chronicle Personas, Claude Code, Codex, Obsidian Vault lore) are built in and need no switch.

See [Extras & integrations](../extras/README.md).


</div>
</details>

<details class="docs-section">
<summary><h2>Can I run Tusk's Tomes without GitHub or the terminal?</h2></summary>
<div class="docs-section-body">


Yes, with [Docker](../getting-started/docker.md): you need only Docker Desktop, and you paste one line into its Terminal. Without Docker, almost. You need to install Node.js (GUI installer from nodejs.org) and Git (git-scm.com; setup stops without it), and you need to either clone the repo or [download the ZIP](https://github.com/KochiTusker/Tusks-Tomes/archive/refs/heads/main.zip). After that, it's double-click `setup.bat` (Windows) and then double-click `Start_Tusks_Tomes.bat`. Python is only required if you want audio transcription — and even then, you can skip it on first install and add it from **Settings → Add-ons** later. The full beginner walkthrough is in [beginner-guide.md](../getting-started/without-a-terminal.md). A signed Windows installer that bundles everything is on the [roadmap](../about/roadmap.md).


</div>
</details>

<details class="docs-section">
<summary><h2>How long does a 4-hour session take, and how long until it's done?</h2></summary>
<div class="docs-section-body">


With a GPU and the Audio Transcription add-on, Whisper transcription takes roughly 10 minutes per hour of session at five or six speaker tracks, so about 40 minutes for four hours. The model passes come after that. How long they take depends on the transcript's length, the model you route each phase to and your provider's pacing, so there is no single figure; the page shows which step and part it is on. On CPU, the transcription step is several times slower but the model passes are unchanged.


</div>
</details>

<details class="docs-section">
<summary><h2>Where did my chronicle go? Where did my recording go?</h2></summary>
<div class="docs-section-body">


If a chronicle seems to have disappeared, look in the **Library**, where every
finished one is kept. Type a name or place from the session in the
search box there to find it. One that is still being written, or
paused, shows on **Home**. Recordings are under **Library → Recordings**.


</div>
</details>

<details class="docs-section">
<summary><h2>I closed the page while it was writing. Did I lose it?</h2></summary>
<div class="docs-section-body">


No. Tomes carries on without the page. Open it again and **Home** shows how far it
has got. If you turned off **Settings → Updates and advanced → Keep runs going when
the page closes**, it paused instead: what was finished is kept, and **Resume**
carries on.

You can open and close the page as often as you like. These carry on without it:

- a chronicle being written, and one waiting for your answers. The finished one is in
  your library, with its text file in Tomes' own `Sessions` folder, even if no page was open
- a recording being turned into text, once it has been sent
- **Generate extras**, a short version, a quick recap or **Write it again**, for a
  finished chronicle
- a backup or a restore

These need the page open until they are done:

- sending a recording
- copying a notes folder that you picked in the browser, and the map Tomes makes of a
  vault you have just chosen
- **Repair what is missing**, and reading dice again
- **Tidy a caption file**, and having a narrator's voice written for you

If you close the page while a recording or a notes folder is being sent, a caption file is
being tidied, a vault's map is being made, a part is being repaired or dice are being read,
or with an edit, a name or a spending limit you have not saved, your browser asks first.
Choose to stay, and it is all still there.

A transcript you pasted but have not begun is kept in that browser, also after Tomes
restarts. Another browser does not have it.


</div>
</details>

<details class="docs-section">
<summary><h2>How do I stop Tomes, or turn it off?</h2></summary>
<div class="docs-section-body">


With Docker, press Stop beside `tusks-tomes-docker` in Docker Desktop. Without Docker, close the window Tomes started in. Pause a chronicle
that is being written first; **Resume** carries on when you are back. To remove Tomes
altogether, see [uninstalling](../getting-started/installation.md#uninstalling).


</div>
</details>

<details class="docs-section">
<summary><h2>Where are my files saved, and how do I back them up?</h2></summary>
<div class="docs-section-body">


In Docker, a new install keeps everything inside Docker. Name a folder for a
second copy in **Settings → Storage and backup**, and choose it again on a new
computer ([how](../settings/backup.md#in-docker)). The rest of this answer is
for an install with an Output folder.

Word chronicles and cleaned transcripts go in the **Output folder** you chose
in **Settings → Storage and backup**. Copy that folder, or keep it in Google Drive,
OneDrive or Dropbox. Each chronicle is also saved as a plain text file in the
`Sessions` folder inside the folder Tomes is installed in; copy that too.

Recordings and settings are kept apart from it, in Tomes' own storage. Press
**Back up now** in **Settings → Storage and backup** to copy your chronicles,
recordings, names and settings into your Output folder. Your API keys and your
notes are not in it. Keep a copy of that folder on another drive or online:
[how it works, and how to bring it back](../settings/backup.md).
[Where things live](../settings/configuration.md#where-things-live-on-disk) lists
every folder on Windows, a Mac and Linux.

On a new computer, install Tomes, choose the same Output folder, and enter your
API keys again: without Docker, saved keys open only on the computer they were
saved on.


</div>
</details>

<details class="docs-section">
<summary><h2>Can I open it on my phone, or from another computer?</h2></summary>
<div class="docs-section-body">


There is no app for iPhone or Android; Tomes opens in a browser. With Docker it
answers only on the computer it runs on. The install
without Docker can be opened to your home network, so a phone or tablet can read
your chronicles. It has no password, so use it only on a network you trust:
[how, and what it lets others do](../security/overview.md#cross-device-lan-access-tusks_host--tusks_lan_writes--i-want-to-use-tomes-from-my-tablet--phone--laptop-on-the-same-wi-fi).


</div>
</details>

<details class="docs-section">
<summary><h2>What happens if I update — do I lose my chronicles or settings?</h2></summary>
<div class="docs-section-body">


No. An update replaces only the program's tracked code; your keys, glossary, sessions and chronicles are outside it or gitignored.

![Three places Tusk's Tomes keeps files. The program folder holds the program code and is replaced by an update, but your Sessions folder and .env file inside it are left alone. Your profile, outside the program folder, holds settings, keys, recordings and saved chronicles, and survives an update. Your lore folder, any folder you pick, holds lore notes and .docx exports, and also survives an update.](../assets/diagrams/where-files-live.svg)

Inside the program folder, `Sessions/`, `vendor/` and `.env` are gitignored, so an update skips them too.

The in-app updater (Settings → Updates and advanced) does a guarded `git pull`, shows the `npm install` command when dependencies changed, and refuses to clobber uncommitted edits to the app's own files. A file you added yourself, such as a screenshot in the app folder, doesn't block an update. Nor does a `package-lock.json` that setup itself rewrote. See [configuration.md](../settings/configuration.md) for exactly where things live on disk.


</div>
</details>

<details class="docs-section">
<summary><h2>Tomes won't open. What do I do?</h2></summary>
<div class="docs-section-body">


With Docker, open Docker Desktop and wait until it says it is running. Under
**Containers**, press Start beside `tusks-tomes-docker`, then go to
<http://localhost:5180>. If the page says **Sign in once**, follow the steps on it.
[More Docker problems](../getting-started/docker.md#if-something-goes-wrong).

Without Docker, start Tomes again and read the last lines in its window. The usual
causes are in [the installation guide](../getting-started/installation.md#troubleshooting--common-gotchas).


</div>
</details>

<details class="docs-section">
<summary><h2>Does Tomes have a password?</h2></summary>
<div class="docs-section-body">


No. With Docker, each browser signs in once with a private link instead:
click the link in the container's **Logs** in Docker Desktop.
Treat that link like a password and don't share it. Without Docker there is no
sign-in, and Tomes answers only on your own computer unless you open it to your
network. The long password an AI company gives you is an API key: see the question
about it above.


</div>
</details>

<details class="docs-section">
<summary><h2>Tomes says it couldn't read my saved settings. What do I do?</h2></summary>
<div class="docs-section-body">


Your chronicles, recordings and keys are in other files and are not affected. Until it is sorted out, Tomes uses the standard settings, which means **no spending limit on runs**.

- **"The file is damaged"**: open **Settings** and choose your settings again, starting with the limit in **Spending**. The first change you make keeps the old file beside the new one as `settings.json.damaged-<date>`, in the folder listed under [Configuration](../settings/configuration.md), so you can copy anything back from it.
- **"Tomes can't open your saved settings right now"**: another program may be holding `settings.json`, or Tomes may not have permission to read it. Nothing has been changed, and settings can't be saved until it opens. Close other programs and reload the page.


</div>
</details>

<details class="docs-section">
<summary><h2>Tomes says it couldn't read my keys, AI choices, speakers or glossary. What do I do?</h2></summary>
<div class="docs-section-body">


The notice at the top of every screen names the file. Tomes never saves over a file it can't read without keeping a copy of it first, named with `.damaged-<date>` on the end, in the folder listed under [Configuration](../settings/configuration.md).

- **API keys** (`providers.enc`): this also happens when the file comes from another computer or user account. Paste your keys again in **Settings**.
- **AI choices, model choices, speakers or glossary** (`routing.json`, `profiles.json`, `speakers.json`, `glossary.json`): put a good copy of the file back, or press **Keep the old file and start fresh** in the notice. No chronicle can start while `routing.json` is damaged.
- **The chosen Input folder** (`input-folder.json`): Tomes reads your Output folder's documents meanwhile. Choose your Input folder again. The folders you left out stay left out.
- **The folders you left out** (`folder-choices.json`): no folder of your notes is read until you say again. On the **Campaign** page, untick the ones to leave out under **Folders to read**, then press **Save folders**.
- **"Tomes can't open your saved …"**: another program may be holding the file, or Tomes may not have permission to read it. Close other programs and reload the page.

If a speaker list or glossary says it **did not load**, press **Try again**. It can't be edited or saved until it has loaded.


</div>
</details>

<details class="docs-section">
<summary><h2>Some of my lore files aren't being read</h2></summary>
<div class="docs-section-body">


Open **Campaign**. A file that is damaged, password-protected, empty or a scanned image can't be read; the page lists each one and says what to do. Your other files are read as usual.


</div>
</details>

<details class="docs-section">
<summary><h2>Half the session, or part of it, is missing. What can I do?</h2></summary>
<div class="docs-section-body">


Open the session in the **Library** and look at its **Transcript** tab. If the
missing part is there, press **More**, then **Write it again**. If it isn't, Tomes
never had it: the recording or the text you pasted stopped early. Add the session
again with all of it.


</div>
</details>

<details class="docs-section">
<summary><h2>My recording zip is too big, or some tracks failed</h2></summary>
<div class="docs-section-body">


- **A big recording**: Tomes takes a zip over 2 GB as it is, up to 16 GB in one upload. If the disk has too little room it says so before unpacking.
- **Cloud transcription stopped part-way**: press **Try the missing track again** on the session. Finished tracks are kept, so they are not paid for twice.
- **"… track is missing from this transcript"**: that person's recording could not be turned into text, so nothing they said on it would be in the chronicle. Press **Try the missing track again**: it does only theirs. If it fails again, **Go on without …** uses what there is.


</div>
</details>

<details class="docs-section">
<summary><h2>My session is in two recordings. Can I combine them?</h2></summary>
<div class="docs-section-body">


Yes. On **Add a session**, drop all the Craig zips in together, or one batch at a
time with **Add another batch**. They become one session, in the order they are
listed; the arrows change the order. [Step by step](../extras/audio-transcription.md).


</div>
</details>

<details class="docs-section">
<summary><h2>What happens if I hit a rate limit halfway through a 3-hour session?</h2></summary>
<div class="docs-section-body">


You're covered. The run slows down by itself. If your provider still refuses, it pauses with everything finished so far saved, and says why. Press **Resume** when the limit has cleared.

If you turned off **Settings → Updates and advanced → Keep runs going when the page closes**, the page writes the run and asks you instead. When Gemini returns a 429 (quota exhausted), a dialog opens with four options.

| Provider | On a 429 (too many requests) |
|---|---|
| Gemini | Names the kind of limit and opens the dialog. A daily quota is a message that says per day, or three exhaustions within five minutes; a rate limit is per minute or unclear. Anything else waits and retries with no dialog. |
| OpenRouter | Waits what its `Retry-After` header says; without one, 35 seconds, and 65 before the last of four retries. |
| Claude Code and Codex | Do not retry: the run pauses and saves a checkpoint. |

The dialog offers four exits:

- **Stop and export what we have**: the partial chronicle downloads as Markdown.
- **Slow down (3× longer between calls)**: same key, wider gaps. It is disabled when the quota looks daily.
- **Pause and save for later**: writes a checkpoint. Close the app and click **Resume** under **Paused earlier** when the quota refills.
- **Switch to paid key for the rest**: needs a paid Gemini key. It saves a checkpoint, then **Resume** continues on the paid key.

Behind the dialog a rate-limited Gemini call keeps retrying, with 35-second waits and 65 seconds before the last of four retries. A daily quota with no other key to switch to stops at once.

Daily quotas typically reset at midnight UTC; per-minute limits clear in 60 seconds. None of your work is lost regardless of which option you pick.


</div>
</details>

<details class="docs-section">
<summary><h2>It says I ran out of credit. What now?</h2></summary>
<div class="docs-section-body">


Your account with the AI company has no money left on it. Add credit on their website,
such as OpenRouter, then press **Resume**. What was
finished is kept, so you don't pay for it twice.


</div>
</details>

<details class="docs-section">
<summary><h2>Do I need the internet?</h2></summary>
<div class="docs-section-body">


To write a chronicle, yes: that step uses an online AI. Turning a recording into text
works offline once its speech model has downloaded, and a [local AI](../extras/local-llms.md)
can do some of the other steps.


</div>
</details>

<details class="docs-section">
<summary><h2>How can I keep costs low?</h2></summary>
<div class="docs-section-body">


Three levers, in roughly the order most users reach for them:

1. **Pick a cheaper rung in guided routing.** Settings → AI and models offers a ladder of complete per-phase recipes, from maximum quality down to free. Moving off the flagship-everywhere rung cuts the cost several times over. Quality on the long-form chronicle phase is noticeably weaker on fast-tier models — A/B-test a 30-minute slice before committing if quality matters.
2. **Build Smart Budget by hand.** It is not one of the guided rungs; set it in the per-phase rows of the same panel. Paid Flash for grounding + audit, Paid Pro for the chronicle (the quality phase), Paid Flash-Lite for condense. If you've also configured an optional free-tier Gemini key, you can point Phase 4 extras at it. Cheaper than Pro-everywhere, with the chronicle still on Pro. [What it costs](../models/costs.md) has the current figure.
3. **Mix-and-match per phase manually.** Same panel, one row per phase. Use the cheap model on Phase 1 (Grounding) and Phase 4 (Extras) where prose quality barely matters, and keep the strong model on Phase 3 (Chronicle) where it does.

To see where the tokens went, look at **What it used** under a finished chronicle on the **Add a session** page. **Settings → Spending** has a limit for one run, and **Settings → Updates and advanced** has **Skip unchanged chunks**, so running a session again only pays for what changed.

See [providers.md](../models/choosing-a-provider.md) and [what it costs](../models/costs.md).

> ** If you also have a free-tier Gemini key, the better home for it is [Tusk's Vault](https://github.com/KochiTusker/Tusks-Vault)** — the companion chatbot that answers questions from your campaign lore. Vault makes one model call per question, where Tomes' five-phase pipeline makes dozens per session, so a free quota carries Vault's workload comfortably.


</div>
</details>

<details class="docs-section">
<summary><h2>Is there a Discord community?</h2></summary>
<div class="docs-section-body">


Not yet — it's a [roadmap](../about/roadmap.md) item. A shared community Discord for Tusk's Tomes and the companion project [Tusk's Vault](https://github.com/KochiTusker/Tusks-Vault) (`#support`, `#feature-ideas`, `#showcase`, `#dev-talk`) will be spun up once there's enough signalled interest.

In the meantime, the **[feedback form](https://docs.google.com/forms/d/e/1FAIpQLSdxdqOhb1SQvI3fs50gMJv_Cesh2MuxUm95QO2iZia5sFhyyQ/viewform?usp=header)** is where to drop setup questions, feature ideas, chronicles you want to share, and — most importantly — a "yes" to the "would you join a community Discord?" question. That signal is what triggers the launch.


</div>
</details>

<details class="docs-section">
<summary><h2>Can I use this commercially? (e.g. an actual-play podcast)</h2></summary>
<div class="docs-section-body">


Yes. Tusk's Tomes is [MIT-licensed](../../LICENSE) — you can use it personally, commercially, modify it, ship it inside your own product, sell support around it, anything. The only requirement is that the MIT copyright notice travels with the code. We'd love to hear about commercial uses via the [feedback form](https://docs.google.com/forms/d/e/1FAIpQLSdxdqOhb1SQvI3fs50gMJv_Cesh2MuxUm95QO2iZia5sFhyyQ/viewform?usp=header), but you don't owe us anything.


</div>
</details>

<details class="docs-section">
<summary><h2>How do I contribute or report a bug?</h2></summary>
<div class="docs-section-body">


[Open an issue](https://github.com/KochiTusker/Tusks-Tomes/issues/new/choose) (there are guided templates for bug reports and feature requests), or send a PR straight from your fork. For larger changes, sketch the idea via the [feedback form](https://docs.google.com/forms/d/e/1FAIpQLSdxdqOhb1SQvI3fs50gMJv_Cesh2MuxUm95QO2iZia5sFhyyQ/viewform?usp=header) first (a community Discord with a `#dev-talk` channel is on the [roadmap](../about/roadmap.md)). The full contributor guide is [CONTRIBUTING.md](../../CONTRIBUTING.md), and the community standards are in the [Code of Conduct](../../.github/CODE_OF_CONDUCT.md).


</div>
</details>
