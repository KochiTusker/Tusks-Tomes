<div align="center">

# Tusk's Tomes

### Turn a recording of your D&D, Pathfinder or any other tabletop session into a chronicle that reads like a chapter of a book.

**A local-first session chronicler. Open source, MIT-licensed.**

[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](LICENSE)
[![Node 22+](https://img.shields.io/badge/Node-22%2B-339933?logo=node.js&logoColor=white)](https://nodejs.org/)
[![GitHub last commit](https://img.shields.io/github/last-commit/KochiTusker/Tusks-Tomes?color=8B6F2C)](https://github.com/KochiTusker/Tusks-Tomes/commits/main)

*Paste a transcript or drop a Craig recording, walk away, come back to a chronicle.*

**[Documentation](docs/README.md)**
&nbsp;·&nbsp;
[Sample output](https://kochitusker.github.io/Tusks-Tomes/examples/)
&nbsp;·&nbsp;
[Installation](docs/getting-started/installation.md)

<p>
  <a href="https://docs.google.com/forms/d/e/1FAIpQLSdxdqOhb1SQvI3fs50gMJv_Cesh2MuxUm95QO2iZia5sFhyyQ/viewform?usp=header" target="_blank"><img src="https://img.shields.io/badge/Share_Feedback-Google_Form-4285F4?style=for-the-badge&logo=googleforms&logoColor=white" alt="Share feedback via Google Form" height="50" /></a>
  &nbsp;
  <a href="https://buymeacoffee.com/kochitusker" target="_blank"><img src="https://cdn.buymeacoffee.com/buttons/v2/default-violet.png" alt="Buy Me a Coffee" height="50" /></a>
</p>

</div>

## Why I built this

I wanted a record of my campaign. Not minutes, the actual story: the bit where
the plan fell apart in an interesting way, the joke that had everyone crying,
the line the DM delivered that made the table go quiet for a second.

Everyone at every table says they'll write it up. Almost nobody does. I managed
it once.

The obvious tools didn't fit. Meeting transcribers are built for standups: you
get a transcript and some bullet points about what was "discussed", processed
on someone else's server. None of them have the faintest idea who your
characters are. They hear an invented fantasy name, guess a spelling, and use
that guess with total confidence for four hours straight.

So I built Tusk's Tomes. It takes a session recording or transcript and writes
it up three ways: a chronicle you'll want to reread, a recap you can paste into
Discord, and a list of the lines worth remembering. It checks names and places
against your own campaign glossary, so the cleric's name comes out spelled the
same way every time.

It's for anyone at the table: the DM with a backlog of sessions nobody wrote
up, the player who wants to remember what their character actually said, the
solo player recording their own narration, the group that streams its games.
It doesn't care what system you play. [Who it's for](docs/about/who-its-for.md)
goes into more detail.

You stay in control of all of it. Transcription runs on your own machine, so
your recordings stay there unless you switch on the optional cloud
transcription; the only other thing that goes out is the text you send to the
model you picked. You choose that model: around 400
through one OpenRouter key, Gemini, or a Claude Code or Codex subscription you
already have. With a strong graphics card, a local model can take some of the
steps. There's no
account and no telemetry, and it's MIT-licensed, so the prompts, the narrator's
voice and which model runs each phase are yours to change.

It's a niche tool for a niche group of people, and I'm fine with that. If
you're one of them, hello.

**A fair warning before you get excited:** this is one person's project, tested
on one Windows PC, and the install without Docker expects you to be comfortable installing Node.js
and running a `.bat` file. [What it installs](docs/security/what-it-installs.md)
lays out exactly what it installs, what it changes, and what could go wrong.

## Recommended: install with Docker

Docker is now the recommended way to install Tomes. It packages the app and
everything it needs as one image that runs the same on every computer. There is
nothing to unzip and no script to run: install Docker Desktop, paste this line
into its **Terminal**, and click the link it ends with.

```sh
docker compose --project-directory / -p tusks-tomes-docker -f oci://ghcr.io/kochitusker/tusks-tomes-start up -d --wait --pull always -y; docker logs --tail 40 tusks-tomes-docker-tomes-1
```

It is proven on Windows, and not yet on a real Mac. The install without Docker
(below) stays available.

You install:

- **Docker Desktop** on Windows or macOS, or **Docker Engine with Compose** on Linux.
- For transcription on a graphics card, an **NVIDIA card with a driver that
  supports CUDA 12.4 or newer**; on Linux also the
  [NVIDIA Container Toolkit](https://docs.nvidia.com/datacenter/cloud-native/container-toolkit/latest/install-guide.html) (Docker Desktop on Windows has
  it built in). The guide has the line for it. Without a card, and on every
  Mac, the processor does the work.

You do **not** install these, because they come inside the image: Node.js,
Python, the Whisper transcription engine, the CUDA libraries (cuDNN, cuBLAS) and
ffmpeg. You do not need Git either. Claude Code and Codex come with Docker
too: the first time you sign in (**Sign in to Claude Code** or **Sign in to Codex** in
Settings), Tomes downloads it into your own Docker volume, so it can
stay up to date and your login is never stored in the image.

The image takes about 4.3 GB on disk, and the 3 GB Whisper model downloads the
first time you transcribe. The step-by-step guide is
[Install with Docker](docs/getting-started/docker.md);
[`docker/README.md`](docker/README.md) is the full reference: signing in, where your files live, backups, and the
scripts for those who prefer them.
[Installation](docs/getting-started/installation.md)
compares the two routes.

## Quick start (without Docker)

This is the install on your computer. You need:

- **Node.js 22+** — [download from nodejs.org](https://nodejs.org/). Node 22 applies from version 2.7.0; earlier releases run on Node 20.
- **Git** — [download from git-scm.com](https://git-scm.com/)
- **A model to run on:** an OpenRouter or Gemini API key, or a Claude Code or
  Codex subscription.

Audio transcription is optional, and it's the only part that installs anything
extra (it needs Python 3.10–3.12). The [requirements page](docs/getting-started/requirements.md)
has the full list.

```sh
git clone https://github.com/KochiTusker/Tusks-Tomes.git
cd Tusks-Tomes
```

| Platform | First time | After that |
|---|---|---|
| **Windows** | Double-click `setup.bat` | Double-click `Start_Tusks_Tomes.bat` |
| **macOS / Linux** | `bash setup.sh` | `bash start.sh` |

The launcher opens <http://localhost:5173> once the app is ready. Add a key in
**Settings → AI and models**, press **Add a session** on **Home**, paste a
transcript and run it.

[Your first chronicle](docs/getting-started/quickstart.md)
walks through a whole first session. [Installation](docs/getting-started/installation.md)
covers updating, uninstalling and what to do when setup fails, and
[Without a terminal](docs/getting-started/without-a-terminal.md)
is for anyone who has never installed software this way.

## How it works

A run goes through five phases. It grounds names and speakers against your
glossary, asks you about anything it can't work out, writes the chronicle, pulls
out quotes, jests and gore, and can condense the result into a shorter recap. A three-hour session takes about
half an hour.

The guides that come with this version:

- [How the phases work](docs/chronicling/how-the-phases-work.md): what each phase does and what it costs.
- [Bringing a session in](docs/importing/README.md): pasted text, YouTube captions, Craig recordings and other audio.
- [Audio transcription](docs/extras/audio-transcription.md): local Whisper, one track per speaker, so every line goes to the right character.
- [Choosing a provider](docs/models/choosing-a-provider.md) and [per-phase routing](docs/models/per-phase-routing.md): which model runs which phase.
- [What it costs](docs/models/costs.md): the per-session figure for each setup, from a paid key down to nothing.
- [Reforging a chronicle](docs/chronicling/reforging.md): rerun the later phases on a different model.
- [Extras and integrations](docs/extras/README.md): local models, subscriptions, narrator personas, Obsidian and whisper.cpp.
- [Security and privacy](docs/security/overview.md): what's protected by default, and what changes if you open it to your network.
- [How it compares](docs/about/comparison.md): against other tabletop tools and meeting transcribers.
- [Questions I get asked](docs/troubleshooting/faq.md) and [known issues](docs/troubleshooting/known-issues.md).
- [Changelog](docs/about/changelog.md) and [roadmap](docs/about/roadmap.md).

A companion project, [Tusk's Vault](https://github.com/KochiTusker/Tusks-Vault),
answers questions about your campaign in Discord, in Foundry VTT or from any MCP
client, citing your chronicles and lore and refusing when they don't say. [Tusk's Vault and Tomes](docs/extras/tusks-vault.md)
explains how the two fit together.

## Feedback and support

The [feedback form](https://docs.google.com/forms/d/e/1FAIpQLSdxdqOhb1SQvI3fs50gMJv_Cesh2MuxUm95QO2iZia5sFhyyQ/viewform?usp=header)
is the quickest way to reach me with a question, a feature request or a
chronicle you want to show off. Bug reports and pull requests are welcome too;
[CONTRIBUTING.md](CONTRIBUTING.md) has the dev workflow.

If you'd like to chip in, [buy me a coffee](https://buymeacoffee.com/kochitusker)
or [support Craig](https://craig.chat). The audio transcription module wouldn't
exist without them.

## License

[MIT](LICENSE). Use it, fork it, change it. Just don't blame me if your party's
worst quotes make it into the chronicle.

<sub>Last checked for Tomes 3.0.0</sub>
