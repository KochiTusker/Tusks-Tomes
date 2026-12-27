# Audio Transcription

<sub>Last edited 26 December 2026. Last checked for Tomes 3.0.0</sub>

This is the add-on that turns recordings into text, using
[`faster-whisper`](https://github.com/SYSTRAN/faster-whisper) running on your
own machine. It adds uploading to the **Add a session** page, and the full Craig
workflow. Unless you switch on [cloud transcription](#cloud-transcription-optional-off-by-default), your audio never leaves the computer, which was the whole point —
I wasn't willing to upload my friends' voices to somebody's cloud, and I
assumed I wasn't alone in that.

It's also the biggest and most fragile thing here: a download of about 1.5–2.5 GB, a
Python dependency, and — read this bit — an **NVIDIA** GPU if you want it fast, since
any other card runs on the processor unless you bring a [whisper.cpp build](whisper-cpp.md).
If that sounds like more than you want to take on, [the YouTube route](../importing/youtube-captions.md)
gets you a transcript with none of it.

> [!NOTE]
> **View in app:** this doc renders inside Tusk's Tomes too — open **Help** and pick "Audio Transcription", or click **Read docs** under **Turn recordings into text** in **Settings → Add-ons**.

This is the one module that genuinely installs something. Everything else in Tomes ships with the app.

| | |
|---|---|
| **Name** | `audio-addon` |
| **Adds to the app** | An upload panel at the top of the **Add a session** page, and a list of your recordings under **Library → Recordings** |
| **Disk footprint** | About 1.5–2.5 GB for the venv + torch wheels, plus the large-v3 model weights fetched into the Hugging Face cache on your first transcription |
| **Runtime cost** | Nothing runs until your first transcription; after that the Whisper worker keeps the model loaded until you stop the app |
| **Hard prereq** | Python 3.10–3.12 on PATH |
| **Optional prereq** | An **NVIDIA** GPU + recent drivers (several times faster than CPU). AMD / Intel / Apple GPUs are not used by this engine — see the [whisper.cpp bridge](whisper-cpp.md). |

---

<details class="docs-section">
<summary><h2>What it enables</h2></summary>
<div class="docs-section-body">


Without this add-on, your only path into the pipeline is **paste text** or **drop a pre-made `.sbv`**. With the add-on installed, the upload panel at the top of the **Add a session** page accepts:

- **[Craig](https://craig.chat) multitrack `.zip` files** — one or many, with staged batch upload for sessions split across hour-long Craig chunks. Per-speaker tracks survive into the chronicle, so every line is attributed to the right player and character.
- **Loose per-speaker WAV / FLAC files** — drop one file per speaker, label them in the speaker-mapping table.
- **Single-track audio (any common format)** — transcribed without speaker attribution, but you still get the cleaned narrative chronicle.

**Library → Recordings** lists everything you've uploaded — view or download a transcript, delete a session, or send it to the **Add a session** page (change per-phase routing in **Settings** → **AI and models** first to run it differently).

In the Docker version, Whisper is built in: there is nothing to install or uninstall.

---


</div>
</details>

<details class="docs-section">
<summary><h2>Cloud transcription (optional, off by default)</h2></summary>
<div class="docs-section-body">


Without an NVIDIA card, Whisper runs on the processor, and a long session can
take hours. The **Transcription engine** card, in **Settings → Add-ons** under
**Where it runs and how fast**, offers a second engine: the same
Whisper large-v3 model, run by a provider through
[OpenRouter](https://openrouter.ai/docs) on your own prepaid OpenRouter key.
The card warns you when it finds no NVIDIA card or a driver older than 525.
You are also told before it matters. When no NVIDIA card is found, or its driver is
older than 525, the install check and setup wizard say so and mention the cloud
option. After an upload, on the
computer running Tomes, a notice beside **Start** says local transcription will
be slow and links to the card, unless you have a card Whisper can use or a
[whisper.cpp build](whisper-cpp.md) that uses your graphics card. It never
switches the engine for you.
Nothing is sent to OpenRouter until you press **Check key and prices**, and the
cloud choice stays greyed out until your key is checked and has credit. Once it
is chosen, only the computer running Tomes can start a transcription. In the
Docker version that means anyone who has signed in to its page, since the
page's own sign-in already decides who can use it.

**What changes, and what doesn't.** Uploading, the per-player Craig tracks and
how their words are merged into one conversation are exactly the same. Only the
step that turns audio into words runs somewhere else. Your local engine is not
touched, and switching back is one click.

**What leaves your computer.** The speech in each track, cut into short pieces
(silence is never sent), goes to OpenRouter. Every request asks for a provider
that keeps no data and does not train on it (OpenRouter's zero-data-retention
routing); there is no setting to turn that off. Your campaign's names list
(the hint the local engine gets) is not sent, because OpenRouter does not use
it. If your recordings must not leave the computer, keep the local engine.

**If something goes wrong.** No key, a refused key and no credit are said in
plain words. If a track cannot be transcribed (the connection dropped, the
credit ran out), Tomes says whose it is, the finished tracks are kept and **Try the missing
track again** does only the rest, so a finished track is never sent or paid for twice.
A track that failed part-way is sent again from its start. If nothing at all
could be transcribed, the run says it failed and offers **Try again**. A run cut
off by a restart shows **Resume** and carries on the same way; Tomes says at
start-up, in its window or container log, how many are waiting. An upload cut
off by a restart, or by closing the page while it is being sent, has to be dropped in
again; your browser asks before it closes. Once it has been sent you can close the page.

**What it costs.** Only speech is sent, which is about a fifth to a quarter of a
typical Craig recording, so a long session usually costs well under a dollar on
Whisper large-v3. The figure shown [before you start](#before-you-start) is for
the cheapest provider, which Tomes asks OpenRouter for. If that provider is
unavailable a dearer one is used, and Tomes shows how high that could go. A
microphone that was never muted between lines in a noisy room can count as speech
throughout; the figures then show nearly the whole track, and you can decide
before you press Start.

**Which model.** Whisper large-v3 is the default and the only model marked
**tested**: its word timings have been checked against the local engine, and
Tomes needs those timings to put each player's lines in the right order. Below
it are the OpenRouter models that cost less per hour of speech, marked
**cheaper**. A model that works but showed a fault when tried is left to **Show
all**, marked **not recommended**: Qwen3 ASR 0.6B wrote some lines of an
English session in Chinese. **Show all … models that work** adds the rest, so a newer model
appears there as soon as OpenRouter lists it; **Check again** fetches the list
fresh. Apart from price, nothing is known here about an untested model: it may
hear your table worse or place lines less precisely. A model is only listed if
a provider of it both times each word and keeps no data. If a model you chose
earlier no longer does, the card says so. A piece that comes back without word timings is
asked for again, up to three times in all (each answer is charged), and then
placed by the times of its lines. If there are none of those either, that
person's recording is shown as missing, with a button to try it again.

**Language.** Every engine but a whisper.cpp build is told that the table speaks
English. If yours doesn't, OpenRouter can work the language out by itself: under
**Settings → Add-ons**, in the **Transcription engine** card, set **Language
spoken** to **Work out the language**. It guesses for each piece, so a short line
can be taken for the wrong language. The built-in engine has no such setting yet.

**Breaths and clicks.** A speech model sometimes writes a stock phrase, such as
"Bye" or "Thank you", for a breath or a mouse click. Tomes listens to each short
or doubtful line on your computer and leaves it out if there is next to no voice
in it. If it can't listen, it keeps the line. Some can still get through, most
often for a cough or a laugh.

**Tomes running in the cloud.** A copy of Tomes hosted on Google Cloud has no
graphics card of its own. There, the default engine is a GPU job in the same
cloud project, running this same Whisper on the same speech pieces. It starts
on a cheaper Spot machine first; if that machine is taken away mid-run,
transcription pauses and carries on from the pieces already done. Trying the
same track again reuses a finished job rather than paying for it twice, and the
uploaded speech is deleted from the bucket once the answers are read. Copies on
your own computer, Docker included, always use your own card.

**Fast mode (off by default).** Local Whisper reads several stretches of speech
at once instead of one after another. In testing it was about twice as fast on an
8 GB NVIDIA card and made no more mistakes, but it can word a few short
interjections differently. It needs about 3.6 GB more graphics memory; a track
that does not fit, or a retry after a failure, is read the usual way, and it is
not used on the processor. It has no second try on a stretch it finds unclear
and no separate silence check, and it gives your glossary's names to every
stretch of speech.

Fast mode applies to the built-in local Whisper only, not to whisper.cpp or
the cloud engine.

**Names Whisper mishears.** Add the name to your
[glossary](../troubleshooting/faq.md#what-is-the-glossary), under **Campaign**, with the
wrong spellings you see in the transcript. Every later chronicle then has them put right.
Whisper is also told the glossary's names at the start of each track, or of each piece
when **Cut silence** is on, which helps a little there and not further in.

**Cut silence before local Whisper too (experimental).** The same card has a switch
that sends the local engine only the speech too, using the same pieces. It is
off by default while it is being compared against whole-track transcription.


</div>
</details>

<details class="docs-section">
<summary><h2>Listen for laughter (experimental, off by default)</h2></summary>
<div class="docs-section-body">


Whisper writes almost no laughter down, so Tomes has always had to guess what
your table found funny from the words. With **Listen for laughter** on
(**Settings → Add-ons**; with the old tabs, **Settings → Transcription**, on the
engine card), Tomes also listens to each
person's track once the transcript is done and looks for moments when two or
more people laughed together.

**What it does with them.** Extras picks its quotes, jests and gore exactly as
it would without this. Then it takes a second look at about a minute of
talk before each shared laugh, and may add something it missed. It never replaces or
removes a pick. That second look is one extra request to your Extras model, up to three on a long, merry evening, and is
in the cost shown before you start: the
lines around each laugh, what is already picked, and the same short names
list the other Extras requests carry.

**Seeing what it found.** In the list of recordings (**Library → Recordings**; with
the old tabs, **Sessions**), open a finished session with **View transcript**. **The table laughed** lists the times and who was laughing.

**What to expect.** It is a hint, not a judge. On recordings of real meetings
nearly everything it called laughter was laughter, but it found only about half
of the shared laughs. It misses quiet chuckles, laughing while talking and
distant microphones, so don't read it as a score of who laughs most. It has not
been proven on many real game nights yet.

**What it needs.** This add-on, and a recording with one track per person (a
Craig zip) to tell who laughed. With a single mixed track it can only say that
the table did. A pasted transcript or caption file has no sound to listen to.
It works with either transcription engine.

**What it downloads and where it runs.** Turning it on downloads a 7 MB sound
model once from Hugging Face. If that fails, the switch stays off and says why.
The listening sends nothing anywhere.

**How long it takes.** Allow half an hour or more for a long evening. It starts
once the transcript is done, runs on your processor even if you have a graphics
card, and listens to every person's whole track, so more people take longer. On
one gaming PC, five of the six tracks of a five-hour session took 27 minutes,
about as long as turning that session into text on its graphics card.

**Before you make the chronicle.** While Tomes is still listening, a line beside
**Use this transcript** says so. You can carry on, and the chronicle may go
without the laughs, or wait until the line goes. A session you transcribed before
turning it on is listened to when you send it to Chronicle, which waits up to
two minutes for it; if it needs longer, the transcript goes without, and sending
it again later has the laughs.

---


</div>
</details>

<details class="docs-section">
<summary><h2>Installation</h2></summary>
<div class="docs-section-body">


### From the in-app manager (recommended)

1. Open **Settings → Add-ons**.
2. Find **Turn recordings into text** → click **Install**. A short check of your Python and graphics card opens first; **Download and install (~1.5 GB)** starts the install once it passes. With no NVIDIA card it asks you to acknowledge that transcription will be slow, and an unsupported Python blocks the install.
3. Watch the live install log — it streams every line from the setup script. It takes roughly 5–15 minutes, depending on your connection (the Python environment plus wheels is about 1.5–2.5 GB).
4. When the toast says **"Restart Tusk's Tomes to activate it"**, stop the server with `Ctrl+C` (or close its window) and start it again.
5. After the restart, press **Add a session** on **Home**: uploading is the first thing on it.

If install fails partway through, the most common cause is Python not being on PATH. Open a fresh terminal, run `python --version` — if it prints anything other than `Python 3.10.x` / `3.11.x` / `3.12.x`, that's your fix. Re-install Python (Windows installer → tick **"Add python.exe to PATH"**) and retry.

### From the CLI (advanced users)

Same outcome, more control:

```sh
# Windows (CPU or GPU — script auto-detects CUDA via nvidia-smi)
npm run whisper:setup

# macOS / Linux (CPU only)
npm run whisper:setup:posix

# macOS / Linux (CUDA 12.4)
bash scripts/whisper/setup.sh --cuda 12.4
```

Scripts live in `scripts/whisper/` — plain readable shell, no admin elevation. Audit them first if you'd like.

### Disabling without uninstalling

The toggle on the row switches the module off without removing the Python environment, which is useful when you want to free RAM or CPU for a while. After the next restart the upload panel is hidden and the module's routes are not mounted; the environment and your session data stay on disk.

![The states of the Audio Transcription module. Not installed: the row offers Install. Install, with a live log, leads to Installed, not running: the row says Enabled with a Restart required to activate pill, and uploading is still hidden. Restarting Tomes leads to Active, where uploading is shown. From Active, switch off and restart reaches Switched off, where the environment stays on disk, and switch on and restart returns to Active. Uninstall, from Active or Switched off, deletes the environment but not your sessions and returns to Not installed; a restart finishes it.](../assets/diagrams/module-states.svg)

### Uninstalling

**Settings → Add-ons → Uninstall** wipes `vendor/python-venv/`; uploading goes at the next restart. Or, manually: `rm -rf vendor/python-venv/`. What stays behind is the on/off switch in `addons.json` (only if you ever flipped it) and the model weights, which live in the Hugging Face cache that `faster-whisper` uses by default, not in the venv.

> [!WARNING]
> Uninstalling removes the transcription environment, not your sessions.
> Transcribed audio and transcripts live in the sessions directory and are left
> alone.

---


</div>
</details>

<details class="docs-section">
<summary><h2>What it costs you</h2></summary>
<div class="docs-section-body">


- **Disk:** about 1.5–2.5 GB on install, with torch the bulk of it. The venv lives at `vendor/python-venv/` inside the repo. The large-v3 model weights are a separate download that `faster-whisper` fetches the first time you actually transcribe something, into the Hugging Face cache in your user profile (`~/.cache/huggingface/hub`, moved by `HF_HOME`), so the install figure is not the final on-disk total.
- **First-transcription wait:** Whisper downloads the model the first time it runs (~3 GB for `large-v3`). After that, transcription is local-only.
- **Time per session:** about 10 minutes per hour of session at five or six speaker tracks on a mid-range NVIDIA card, so roughly half an hour for a three-hour session. CPU-only is several times slower. The dashboard shows live progress.
- **Network:** With the local engine, zero outbound calls after the initial install + model download, and audio stays on your machine. Cloud transcription, if you switch it on, sends the speech to OpenRouter.

---


</div>
</details>

<details class="docs-section">
<summary><h2>Route B — YouTube audio captures</h2></summary>
<div class="docs-section-body">


Have a session uploaded to YouTube (public / private / unlisted)? Two options:

1. **Tidy a caption file** (no add-on needed; it is in the **Library**, under **Other jobs**) — download the auto-caption `.sbv` from YouTube Studio, drop it in.
2. **Audio Transcription** — extract the audio yourself with `yt-dlp` or your tool of choice, then drop it onto the **Add a session** page. Whisper produces better, more consistent quality than YouTube's auto-captions.

---


</div>
</details>

<details class="docs-section">
<summary><h2>Route C — Craig multitrack (the premium pipeline)</h2></summary>
<div class="docs-section-body">


This is the workflow Tusk's Tomes was originally designed around. **[Craig](https://craig.chat)** is a free, donation-supported Discord recording bot that records each speaker to their own audio track. The per-speaker tracks survive through Whisper into the chronicle, so every line in the final write-up is correctly attributed.

**One-time Craig setup** (~2 minutes):

1. Open <https://craig.chat> → **Invite Craig**.
2. Pick your D&D Discord server. Approve.
3. Done — Craig runs on their infrastructure, no hosting needed.

**During the session:**

1. Everyone joins voice. Run `/join`. Craig records each speaker to their own track.
2. At the end: `/stop`. Craig DMs you a download link valid for 7 days.

**After the session:**

1. Click the link → **Multi-track FLAC** (the default). You'll get a `.zip` per Craig chunk (Craig rolls hourly). Download all of them.
2. In Tusk's Tomes, press **Add a session** on **Home** and drag all the zips in. The **Session label** box starts as the Campaign and Session № at the top of that page (for example "The Underdark Crusade — Session 42"); type over it if you want a different name. Either upload everything at once OR use the **staged batch upload** flow:
   - Drop your first set → **Save Part 1** → green confirmation appears.
   - Click **Add another batch** → drop the next set → **Save Part 2**. Repeat as needed.
   - Click **All audio uploaded — start transcription**.

   <a id="before-you-start"></a>**Before you start**, Tomes shows above that
   button how long the recording is, how much of it is speech once the silences
   are cut (all players added together), and what transcribing will cost. It
   finds the speech on your computer, which takes a few minutes for a very long
   session, and fills the figures in as it goes; you don't have to wait. It also
   says how long transcribing should take, going by the last recording this
   computer transcribed the same way. The first time, it has nothing to go by.
3. Whisper grinds through each track from each batch. The speaker-mapping table appears in the same view — edit player + character names while Whisper runs.
4. Click the green **Use this transcript** button, then **Begin the Chronicle** below. A long
   session's transcript can take a few minutes to prepare; **Begin the Chronicle** waits for it.

![Zips are dropped on the Add a session page. Each zip holds one track per player, here PC-Alpha, PC-Beta and the DM, and the zips are laid end to end: each zip starts where the last one ends. Whisper transcribes one track at a time, on your GPU or the CPU, and the result is one transcript in time order, each line tagged with who said it.](../assets/diagrams/craig-to-transcript.svg)

Every line of the resulting `.sbv` carries a `[Character (Player)]` label.

When you send the transcript to Chronicle, lines a player said much louder than
their own usual level also get a `[loud]` tag at the end. The extras step uses
it to find the moments the table reacted to. With
[Listen for laughter](#listen-for-laughter-experimental-off-by-default) on, the
line before a shared laugh gets a `[table laughed]` tag too. The **Download SBV** copy stays
untagged. See [How the phases work](../chronicling/how-the-phases-work.md#phase-4--extras).

---


</div>
</details>

<details class="docs-section">
<summary><h2>Credits</h2></summary>
<div class="docs-section-body">


The Craig workflow **only works because [Craig](https://craig.chat) exists.** Run by [Yahweasel](https://github.com/Yahweasel) — free for everyone, no rate limits, no premium tier, no dark patterns. The per-speaker multitrack output is the gold standard for TTRPG Discord recording.

**If it works for you, go and support Craig directly — [craig.chat](https://craig.chat).** This project sends no money to Craig and is not affiliated with them. We just rely on their excellent work.

---


</div>
</details>

<details class="docs-section">
<summary><h2>GPU acceleration (optional, but worth it)</h2></summary>
<div class="docs-section-body">


A CUDA-capable NVIDIA GPU transcribes at about 10 minutes per hour of session with five or six speaker tracks — roughly half an hour for a three-hour session on a mid-range card, where the CPU path takes several times longer. On Windows the install script checks for an NVIDIA card with `nvidia-smi` and installs the CUDA 12.4 build of torch when it answers, the CPU build when it does not. The macOS and Linux script installs the CPU build unless you pass `--cuda`. If the GPU cannot be used at run time, Whisper drops to the processor until the app is restarted.

On macOS or Linux, pass `--cuda <version>` to `scripts/whisper/setup.sh` (for example `bash scripts/whisper/setup.sh --cuda 11.8`) to install a CUDA build of torch. The Windows script takes no options. To redo the install, delete `vendor/python-venv/` and re-run `npm run whisper:setup`, which checks `nvidia-smi` again.

No GPU? The CPU path works fine — you'll just want to start transcription before dinner instead of during it.

---


</div>
</details>

<details class="docs-section">
<summary><h2>Troubleshooting</h2></summary>
<div class="docs-section-body">


| Symptom | Likely cause | Fix |
|---|---|---|
| "Python not found" during install | Python not on PATH | Re-install Python with **"Add to PATH"** ticked; open a fresh terminal |
| Torch import failure on first transcription | CUDA mismatch | Delete `vendor/python-venv/` and re-run the install (on macOS and Linux with `--cuda <your-version>`) |
| Install hangs at ~80% | Slow connection / large torch download | Wait it out (about 1.5–2.5 GB); the SSE log keeps you informed |
| Transcription runs on CPU even with GPU present | `nvidia-smi` not on PATH | Reinstall NVIDIA drivers; verify with `nvidia-smi` in a terminal |
| No upload panel after installing | Tomes has not been restarted | Stop Tomes and start it again |
| An upload over 16 GB is refused | One upload holds up to 16 GB, in at most 32 files | Send the rest as another part |
| You're told the NVIDIA driver is too old | Driver older than 525 | Update the driver; until then transcription runs on the processor (slower) |

For anything else, drop a note in the [feedback form](https://docs.google.com/forms/d/e/1FAIpQLSdxdqOhb1SQvI3fs50gMJv_Cesh2MuxUm95QO2iZia5sFhyyQ/viewform?usp=header) — a community Discord with a `#support` channel is on the [roadmap](../about/roadmap.md), and the form is the interim path.

---


</div>
</details>

<details class="docs-section">
<summary><h2>Files this add-on touches</h2></summary>
<div class="docs-section-body">


| Path | Purpose |
|---|---|
| `vendor/python-venv/` | Python virtual environment (faster-whisper + torch) |
| `scripts/whisper/setup.ps1` / `setup.sh` | Install scripts |
| `server/features/transcription/services/whisper/` | Whisper sidecar invocation + per-session transcription queue |
| `server/features/transcription/services/upload/` | Multitrack zip / loose-audio extractor |
| `<Output folder>/Transcripts/Raw/` | A copy of each finished session's raw transcript, when an Output folder is chosen |
| `server/features/transcription/routes/whisper.ts`, `transcribe.ts`, `upload.ts` | HTTP routes (mounted only when the add-on is installed and switched on) |
| `{configDir}/addons.json` | The on/off switch, written only when you flip it |
| `~/.cache/huggingface/` (outside the repo) | The large-v3 model weights `faster-whisper` downloads on the first transcription |
| `{cacheDir}/laughter/` | The sound model for **Listen for laughter**, only once you turn it on |

When the add-on is disabled, none of these routes are mounted — Express returns 404, no Python import is attempted. See [`architecture.md`](../about/how-its-built.md) for the registry/loader implementation.


</div>
</details>
