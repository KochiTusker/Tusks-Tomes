# Tusk's Tomes in Docker

This is the Docker version of Tusk's Tomes. It runs inside Docker on Windows, macOS or Linux.
Everything a normal install sets up on your computer (Node.js, Python, the
Whisper transcription engine) is already inside one download, so
every computer runs the same program and there is nothing else to install.
Claude Code and Codex, which Tomes can use with your Claude or ChatGPT
subscription, are the two exceptions: each Login launcher downloads its tool
from its publisher (Anthropic, OpenAI) the first time you run it, into Tomes'
own storage, and then signs you in (see [Claude Code and Codex](#claude-code-and-codex)).

## Install

Never used Docker? Open the `install` folder and run the installer for your
system: `Install-Tomes.bat` (Windows), `Install Tomes.command` (macOS) or
`sh install.sh` (Linux). It checks your computer first and prints one report,
changes nothing until you type `yes`, installs only what is missing (Docker
and, on Windows, WSL, downloaded from Docker's and Microsoft's own servers,
never bundled here), and then starts Tomes. It cannot skip your computer's own
approval prompt, a restart Windows may ask for after WSL, virtualization turned
off in the BIOS, or the warning your system shows for a downloaded, unsigned
script. The `README.md` in the `install` folder says exactly what it checks,
installs and cannot do.

If you already have Docker, skip to **Get started**.

## Get started

1. **Install Docker** (or use the installer above).
   - Windows 10 or 11, or a Mac: [Docker Desktop](https://www.docker.com/products/docker-desktop/).
   - Linux: [Docker Engine](https://docs.docker.com/engine/install/) with the Compose plugin, or Docker Desktop.
2. **Unzip this folder** wherever you like. Your chronicles are kept in a `data` folder beside the launchers.
3. **Start Tomes:**

   | Windows | macOS | Linux |
   |---|---|---|
   | Double-click `Start-Tomes.bat`. | Double-click `Start Tomes.command`. The first time, macOS refuses to open a downloaded script; see [below](#if-something-goes-wrong). Or, always: open Terminal in this folder and run `bash tomes.sh start`. | In a terminal in this folder: `./tomes.sh start` |

The first start downloads Tomes, which takes a while. After that it starts in
seconds. Tomes opens in your browser at **http://localhost:5180**, already
signed in, and keeps running in the background until you stop it, starting
again whenever Docker starts.

## Everyday use

| To | Windows | macOS | Linux |
|---|---|---|---|
| Start Tomes and open it | `Start-Tomes.bat` | `Start Tomes.command` | `./tomes.sh start` |
| Stop it | `Stop-Tomes.bat` | `Stop Tomes.command` | `./tomes.sh stop` |
| Update to the newest version | `Update-Tomes.bat` | `Update Tomes.command` | `./tomes.sh update` |
| See what it is printing | `Logs-Tomes.bat` | `Logs Tomes.command` | `./tomes.sh logs` |
| Set up Claude Code and sign it in to your Claude subscription (or press **Sign in to Claude Code** in Settings → Providers & models, which does the same without a terminal) | `Login-Claude.bat` | `Login Claude.command` | `./tomes.sh login-claude` |
| Sign Codex in to your ChatGPT subscription | `Login-Codex.bat` | `Login Codex.command` | `./tomes.sh login-codex` |
| Choose your Obsidian vault (opens a folder window) | `Choose-Obsidian-Vault.bat` | `Choose Obsidian Vault.command` | `./tomes.sh choose-vault` |
| Write one file about this install, to send when asking for help | `Support-Tomes.bat` | `Support Tomes.command` | `./tomes.sh support` |

After the first start, Docker Desktop's own Start and Stop buttons do the same on the same address, and Tomes comes back when Docker Desktop starts. A browser new to Tomes signs in once with the start launcher or with the `Sign in once from Docker Desktop` link in the container's Logs.

On a Mac you can also run any of these from Terminal: `bash tomes.sh start`.

**Claude Code's version.** Tomes installs the Claude Code version it was
tested with, and keeps it there. To move to Anthropic's newest version
whenever you choose, run `newest-claude` (Windows: in this folder,
`powershell -ExecutionPolicy Bypass -File tomes.ps1 newest-claude`; macOS and
Linux: `./tomes.sh newest-claude`). Your choice stays through restarts and
updates until a Tomes update tests a newer version, and `tested-claude` goes
back. Your sign-in is kept either way: it lives in your own Docker volume,
never in the image.

An update leaves the old program on disk. To get that space back, run
`docker image prune`. It removes only images that nothing uses and does not
touch volumes, unlike the commands listed under [What deletes your data](#what-deletes-your-data).

The start launcher signs in your computer's default browser only. To use
another browser, make it the default and run the start launcher again.

Tomes answers only on this computer: nothing else on your network can reach
it, and a browser that has not been signed in by a launcher sees a page asking
you to use it. Use `http://localhost`, not `127.0.0.1`: browsers treat them as
different sites.

## Claude Code and Codex

Anthropic's terms let an app like Tomes use Claude Code, but not ship it inside
the app. So the first time you run the Claude login launcher, it downloads the
official, unmodified Claude Code from Anthropic (a few hundred MB, once) into
Tomes' own storage on your computer, then opens Anthropic's sign-in: Claude
Code prints a link, you approve it in your browser and paste the code back.
Tomes never sees your login.

After that, Tomes uses Claude Code with your subscription exactly as a normal
install does. Your own Claude Code on this computer, if you have one, is not
touched, and its login stays separate. Tomes installs the Claude Code version
it was tested with; an update to Tomes moves it to the next tested version by
itself.

Codex works the same way. The first time you run the Codex login launcher it
downloads the official Codex from OpenAI (once) into Tomes' own storage, then
runs OpenAI's sign-in: Codex prints a link and a short code, and you approve
it in your browser. Until you have done that, Tomes does not offer Codex as a
way to run a chronicle. Your own Codex on this computer is not touched.

## What you need

| | Windows | macOS | Linux |
|---|---|---|---|
| Docker | Docker Desktop | Docker Desktop, on Apple Silicon or Intel | Docker Engine with the Compose plugin, or Docker Desktop |
| Free disk space | About 20 GB | About 10 GB on Apple Silicon, 20 GB on Intel | About 20 GB |
| Transcription on a graphics card | An NVIDIA card whose driver supports CUDA 12.4 | Not available in Docker; transcription runs on the processor | An NVIDIA card whose driver supports CUDA 12.4, plus the [NVIDIA Container Toolkit](https://docs.nvidia.com/datacenter/cloud-native/container-toolkit/latest/install-guide.html) |

**Apple Silicon and ARM Linux** get their own build of the same image, with
no NVIDIA libraries (about 1 GB). On a real ARM machine (a 4-core cloud ARM
server, 2026-12-17) it built in 55 s and transcribed correctly on the
processor with the large-v3 model, taking about two and a half times the
length of the recording (measured on one short clip; at that rate a 4-hour
session would take roughly 10 hours). An Apple Silicon Mac's faster cores
should do somewhat better (not measured yet), but still far slower than an
NVIDIA card, so for long sessions on a Mac plan on letting it run overnight.

For an NVIDIA card, only the normal driver is needed: CUDA comes inside
Tomes, as just the two NVIDIA libraries the transcription engine calls
(cuBLAS and cuDNN, about 1.5 GB of the image). Keep the driver up to date:
we recommend the latest one from NVIDIA. To check the driver, run `nvidia-smi` and read the CUDA version on its
first lines (labelled `CUDA Version` or `CUDA UMD Version`): it must be 12.4
or higher. The launcher checks this too, and without a usable card
transcription runs on the processor, more slowly.

## Where your things are kept

| What | Where | Visible on your computer? |
|---|---|---|
| Finished chronicles (`Sessions`), your lore (`Tusks-Lore`, which also holds the Chronicle library in its hidden `.tomes` folder and each saved run's cleaned transcript in `Transcripts`, once it is a Tusk's Lore), a Tusk's Vault install (`tusks-vault`, which Send to Vault uses only when it holds a real Tusk's Vault: a `package.json` named `tusks-vault` and a `Lore` folder), an Obsidian vault (`obsidian-vault`), diagnosis bundles (`diagnose`) | The `data` folder beside these files, or the folders your `.env` names | Yes |
| Settings, API keys, the Chronicle library until you have a Tusk's Lore (Tomes then moves it into the lore folder by itself), recordings and their transcriptions, Claude Code and Codex once you sign in to them, and their logins | The Docker volume `tusks-tomes-docker_tomes-home` | No |
| Whisper model files | The Docker volume `tusks-tomes-docker_tomes-models` | No |
| Uploads still in progress | The Docker volume `tusks-tomes-docker_tomes-tmp` | No |

The program itself cannot change its own files; only the places above are
writable. An update replaces the program and leaves all of them alone.

## Settings

Put any of these in a file named `.env` beside the launchers, one per line:

| Setting | What it does | Default |
|---|---|---|
| `TOMES_PORT=5181` | The address Tomes answers on, if 5180 is taken | `5180` |
| `TOMES_DATA=/path/to/folder` | Where the `data` folders live | `./data` |
| `TOMES_LORE_DIR=/path/to/Tusks-Lore` | An existing Tusk's Lore folder | `data/Tusks-Lore` |
| `TOMES_TUSKS_VAULT_DIR=/path/to/tusks-vault` | An existing Tusk's Vault install | `data/tusks-vault` |
| `TOMES_OBSIDIAN_VAULT=/path/to/vault` | Your Obsidian vault | `data/obsidian-vault` |
| `TOMES_FORWARD_PORTS=11434,1234,8080,8888,5001` | Ports of local model runners on this computer | Ollama, LM Studio, llama.cpp, Unsloth |
| `TOMES_GPU=off` | Never use the NVIDIA card | Use it when it works |
| `PAID_GEMINI_API_KEY=...`, `VITE_GEMINI_API_KEY=...`, `OPENROUTER_API_KEY=...` | Fill Tomes' saved API keys on the first start, as a normal install's `.env` does; after that, change keys in Settings | None |

Keys given in `.env` stay in the container's environment. Once Tomes has
saved them, remove those lines from `.env`; the change takes effect at the
next Stop launcher, then Start launcher.

Model overrides from a normal install's `.env` (`VITE_MODEL_PRO`, `VITE_MODEL_FLASH`,
`VITE_MAX_OUTPUT_TOKENS`) are fixed when the image is built, so they have no
effect here; choose models per phase in **Settings → Plan & routing** instead.

On Windows write paths like `D:/Games/Obsidian/MyVault`. After changing
`.env`, run the start launcher again.

### Your own folders

Tomes sees each folder under a fixed name, whatever it is called on your
computer:

| In `.env` | Inside Tomes |
|---|---|
| `TOMES_LORE_DIR` | `/tomes/Tusks-Lore`. This is your lore folder: any folder on your computer, a Google Drive one included. Tomes sets it up the first time it starts (a `tusks-lore.json` marker and a `Sessions` folder) and leaves what is already there alone. |
| `TOMES_TUSKS_VAULT_DIR` | `/tomes/tusks-vault`. Tomes uses it only when the folder holds a real Tusk's Vault. |
| `TOMES_OBSIDIAN_VAULT` | `/tomes/obsidian-vault`: in **Tome of Lore → Lore source → Obsidian Vault Lore**, type it as the vault path and press **Save** |

Folder buttons in Tomes cannot open a folder window on your computer from
inside Docker, so choose your Obsidian vault with the chooser instead:
`Choose-Obsidian-Vault.bat` (Windows), `Choose Obsidian Vault.command` (macOS)
or `./tomes.sh choose-vault` (Linux). It opens a folder window on your
computer, remembers the folder in `.env` and restarts Tomes if it is
running. After that, **Browse...** in Tomes fills in `/tomes/obsidian-vault`
for you, and Tomes reads the vault in place across restarts. Until you do,
**Browse...** opens your browser's folder window instead and the browser
reads the vault for Tomes, for as long as the container runs (Help, Obsidian
vault, "A vault read in your browser" explains it). For
the other folders, type the name from the right-hand column.

The Tusk's Lore folder is chosen the same way, in `.env`: in **Tome of Lore**,
**Browse...** and a folder typed as it is on your computer answer with where
to set it (`TOMES_LORE_DIR`), and the folder Tomes uses is always
`/tomes/Tusks-Lore`.

## Local model runners

Ollama, LM Studio, llama.cpp and Unsloth running on your computer are found
automatically, on their usual ports. Start them yourself, as with a normal
install, then press **Detect again** in Tomes. If you moved a runner to
another port, add it to `TOMES_FORWARD_PORTS`.

A local model can take the supporting phases (audit and extras, and grounding
when the model probes well). A full chronicle still needs a cloud key or a
Claude or ChatGPT subscription.

On Linux without Docker Desktop, Tomes shares your computer's network (the
launcher sets this up the first time, as `TOMES_NETWORK=host` in `.env`), so a
runner on any port is found.

## Compared with a normal install

Everything you do in Tomes works the same: chronicling, every provider (Gemini,
OpenRouter, Claude Code, Codex, local models), transcription, lore, the Tusk's
Vault export, an Obsidian vault, the library, Reforge, caption
repair and diagnostics. These differ:

| The normal install | The Docker version |
|---|---|
| "Install Claude Code" | Press **Sign in to Claude Code** in the Claude Code row: it downloads Claude Code the first time, then signs it in. The Login launcher does the same from a terminal. |
| "Run `codex login`" | Use the Login-Codex launcher, then press **Check again**. It also downloads Codex the first time. |
| **Settings → Maintenance → Updates** | Check says whether a newer version is out and links to [Updating](https://kochitusker.github.io/Tusks-Tomes/docs/getting-started/docker/#updating), the one page with the update steps. The card never updates the Docker version itself. |
| **Settings → Transcription → Install / Uninstall**, "Requires Python on your PATH" | Nothing to install: Python and Whisper are built in. Uninstall answers that Whisper is built in, changes nothing, and transcription still works. |
| Guided setup offers to install Whisper | Skip that step; Whisper is already built in. |
| Guided setup's Obsidian vault step | It has no box for a path. Finish it with the Choose Obsidian Vault launcher (see [Your own folders](#your-own-folders)). |
| "Restart Tusk's Tomes" (after turning an add-on on or off) | Run the Stop launcher, then the Start launcher. Start on its own leaves a running Tomes as it is. |
| "Gemini API key missing … create `.env` … restart `npm run dev`" | Save the key in **Settings → Providers**. |
| Folder buttons open a folder window | Type the folder's name inside Tomes (see [Your own folders](#your-own-folders)). |
| "Drop files into Tusks-Lore in File Explorer" | That folder is `Tusks-Lore` in the `data` folder, or the one `TOMES_LORE_DIR` names. |
| "Clone Tusk's Vault beside Tomes, or set `TUSKS_VAULT_DIR`" | Set `TOMES_TUSKS_VAULT_DIR` in `.env` (see [Settings](#settings)). |
| Messages that name `TUSKS_LORE_DIR` or `TUSKS_VAULT_DIR` | In Docker the settings are `TOMES_LORE_DIR` and `TOMES_TUSKS_VAULT_DIR`, in `.env`. |
| **Diagnostics**: paths that start `/tomes/Tusks-Tomes/.diagnose` | The same files are in the `diagnose` folder in `data`. The `diagnostics.log` file stays inside Docker; send a diagnosis bundle instead. |
| **Diagnostics → Forward to the dev-server terminal** | What it prints shows in the Logs launcher. |
| API keys you saved in a normal install | Enter them once more. Keys are sealed to the install that saved them. |
| Opens at `http://localhost:5173` | Opens at `http://localhost:5180`, so both can run at once. Some Help pages still give `http://localhost:5173/`; use `http://localhost:5180`, or the port you set as `TOMES_PORT`. |
| **Build graphify map** | The button is disabled, as on a normal install without Graphify. Chronicles do not use a Graphify map. To build one anyway, run Graphify on your own computer against the same vault folder. |
| Campaign, session number, guardrails and which sections are open | The browser keeps these for one address. In another browser or at another address they start empty. Your library, keys and recordings are not affected. |

These are not available in Docker:

| Not available | Why, and what to do |
|---|---|
| Transcription on a Mac's graphics (Metal), or on AMD or Intel graphics (whisper.cpp) | Docker cannot reach them. Transcription runs on the processor; a Mac that transcribes a lot is faster with a normal install. |
| A whisper.cpp program you built yourself | It is built for your system, not for Docker's Linux. |
| Opening Tomes from another device on your network | The Docker version answers only on this computer. |

## How it stays separate from a normal install

A normal Tomes install and this one can run on the same computer at the same
time without touching each other: different address, separate settings, keys
and library, separate Claude Code and Codex logins, and their own lore and
vault folders unless you point `.env` at the same ones.

## Backing up

Stop Tomes first, then run this in the folder you want the backup in
(PowerShell, Terminal or a Linux shell):

```sh
docker run --rm -v tusks-tomes-docker_tomes-home:/from:ro -v "${PWD}:/to" alpine tar czf /to/tomes-home-backup.tgz -C /from .
```

Keep the backup private. It holds your API keys and your Claude Code and Codex
logins, and the keys inside it open on any computer that runs Tomes in Docker.

The `data` folder beside the launchers (or the folder `TOMES_DATA` names) is
not in that backup. It holds your finished chronicles and your lore, so copy
it too, along with any folders your `.env` points at.

To restore, start Tomes once so the volume exists, run the Stop launcher, put
the backup file in the folder you are in and run:

```sh
docker run --rm -v tusks-tomes-docker_tomes-home:/to -v "${PWD}:/from:ro" alpine tar xzf /from/tomes-home-backup.tgz -C /to
```

Then run the start launcher. The backup's files are written over the ones in
the volume; files made since the backup stay.

### What deletes your data

These remove the volumes, and with them your keys, library, recordings and
logins. Nothing in this folder ever runs them:

- `docker compose down -v`, `docker volume rm`, `docker volume prune`, `docker system prune --volumes`
- Docker Desktop's **Troubleshoot → Clean / Purge data** and **Reset to factory defaults**
- Uninstalling Docker Desktop
- `wsl --unregister docker-desktop` (Windows)
- Moving or deleting Docker Desktop's disk image file

These do not delete the volumes, but Tomes starts as if new, because each side
keeps its own storage. Going back brings your data back:

- Switching Docker Desktop on Windows between its WSL 2 and Hyper-V backends
- Moving between Docker Desktop for Linux and Docker Engine

`docker image prune`, by contrast, removes only images nothing uses and leaves
every volume alone.

## Uninstalling

1. Run the Stop launcher.
2. In the folder with the launchers, run `docker compose down`. This removes
   the container and keeps your data.
3. Run `docker image ls`, then `docker image rm` with the name of the Tusk's
   Tomes image. This removes the program and keeps your data.
4. Delete the folder with the launchers, once you have copied out anything you
   want from its `data` folder.

To delete your data as well (keys, library, recordings, logins; this cannot be
undone), run `docker compose down -v` in step 2 instead, and delete the `data`
folder. Back up first if there is any doubt.

## Moving Docker's disk

Docker Desktop keeps its images and volumes in one disk file. To move it:
Docker Desktop → **Settings** → **Resources** → **Advanced** → **Disk image
location**, choose a folder on another drive, then **Apply & restart**.

## If something goes wrong

| What you see | What to do |
|---|---|
| Docker Desktop did not start within two minutes (Windows) | Open Docker Desktop and read its message. If it mentions `docker-secrets-engine` and `engine.sock`, Windows has kept a file from Docker's last run locked. Quit Docker Desktop (right-click the whale by the clock → **Quit**), rename the folder `%LOCALAPPDATA%\docker-secrets-engine` to anything else, and start Docker Desktop again. Docker makes a fresh one; nothing of yours is in it. |
| macOS says the `.command` file cannot be opened | Open **System Settings → Privacy & Security**, scroll down and choose **Open Anyway**, then double-click it again (on older macOS, right-click it and choose **Open**). Or skip the double-click: open Terminal in this folder and run `bash tomes.sh start`. To let all the `.command` files open at once, run `xattr -dr com.apple.quarantine` followed by this folder's path. |
| `Docker Compose ... is too old` | Update Docker Desktop, or on Linux the `docker-compose-plugin` package, to Compose 2.24 or newer. |
| Linux: `Docker refused your user` | Run `sudo usermod -aG docker "$USER"`, log out and back in, then start again. Do not run the launcher with `sudo`. |
| `port is already allocated` | Something else uses port 5180. Put `TOMES_PORT=5181` in `.env` and start again. |
| The launcher says Tomes cannot save into a folder | Docker may not use that folder. On Windows or a Mac, check Docker Desktop → **Settings** → **Resources** → **File sharing**. On Linux, the launcher prints the command that lets it in. |
| You started Tomes from Docker Desktop and the page says to sign in | Open the container's Logs in Docker Desktop and click the `Sign in once from Docker Desktop` link (it carries the key, so don't share it), or run the start launcher. The Support launcher removes the key from what it collects. |
| The page says to open Tusk's Tomes with the launcher | Run the start launcher; it signs the browser in. Each browser signs in once. To cancel a sign-in link that someone else has seen, run `docker compose exec -w /tomes/home tomes rm .tomes-gate/token` in the folder with the launchers, then run the Stop launcher and the Start launcher. Every browser then signs in again through the start launcher. |
| The Claude Code or Codex row in **Settings** reads "Couldn't check", with `spawn claude ENOENT` or `spawn codex ENOENT` | That tool is not downloaded yet: Tomes fetches Claude Code and Codex only when you sign in to them. Run the Claude or Codex login launcher, then press **Check again**. |
| Transcription fails with a message to re-run the Audio Transcription install | The computer was too slow to load the transcription engine in time, which can happen on a slow or emulated one (for example arm64 under emulation). There is nothing to reinstall in Docker. Try again once the computer is idle. |
| The first transcription seems stuck | It is downloading the Whisper model, about 3 GB, once. The logs launcher shows the progress. Without a usable NVIDIA card, transcription runs on the processor, which is much slower, and the first one after each start notes that the GPU was unavailable; that note is expected. |
| A local model (Ollama, LM Studio) says there is not enough memory | Docker and the model share your computer's memory, and Docker keeps what it has used for a while. Close other programs, pick a smaller model, or stop Tomes while you use the model on its own. |
| Saved API keys stopped working on Linux | You switched `TOMES_NETWORK` in `.env`. Switch it back, or enter the keys again. |

### Asking for help

Run the support launcher (`Support-Tomes.bat` on Windows, `Support Tomes.command`
on a Mac, `./tomes.sh support` on Linux). It writes one text file beside the launchers, named
`tomes-support-` and the date, and sends nothing anywhere. The file holds
Docker's and Tomes' versions, the names of your settings without their values,
the last lines Tomes printed and the app's latest diagnosis. Folder names,
sign-in tokens, API keys and e-mail addresses are taken out. Read it before
you send it: the log may name your sessions and files.
