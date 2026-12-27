# Tusk's Tomes in Docker

<sub>Last edited 27 December 2026. Last checked for Tomes 3.0.0</sub>

This is the Docker version of Tusk's Tomes. It runs inside Docker on Windows, macOS or Linux.
Everything a normal install sets up on your computer (Node.js, Python, the
Whisper transcription engine) is already inside one download, so
every computer runs the same program and there is nothing else to install.
Claude Code and Codex, which Tomes can use with your Claude or ChatGPT
subscription, are the two exceptions: Tomes downloads each from its publisher
(Anthropic, OpenAI) the first time you sign in to it, into its own storage (see [Claude Code and Codex](#claude-code-and-codex)).

## Start with one line

This is the simplest way, and it needs no script and no download. Install
[Docker Desktop](https://www.docker.com/products/docker-desktop/), open its
**Terminal**, paste this and press Enter:

```sh
docker compose --project-directory / -p tusks-tomes-docker -f oci://ghcr.io/kochitusker/tusks-tomes-start up -d --wait --pull always -y; docker logs --tail 40 tusks-tomes-docker-tomes-1
```

With an NVIDIA graphics card, paste this one instead:

```sh
docker compose --project-directory / -p tusks-tomes-docker -f oci://ghcr.io/kochitusker/tusks-tomes-start:gpu up -d --wait --pull always -y; docker logs --tail 40 tusks-tomes-docker-tomes-1
```

It ends with a link that signs your browser in. After that Tomes is at
**http://localhost:5180**, and Docker Desktop's Start and Stop buttons are all
you need. Everything else is on Tomes' own pages:

| To | Do this |
|---|---|
| Update | Paste the line from **Settings → Updates and advanced**. It has your folders in it |
| Keep a second copy of your work in a folder | **Settings → Storage and backup** |
| Have Tomes read your notes where they are | **Campaign**, **Read my notes where they are, without a copy** |
| Sign in to Claude Code or Codex | **Settings → AI and models**, the Claude Code or Codex row |
| Turn an add-on on or off | **Settings → Add-ons**, then **Restart** in Docker Desktop |
| Save a report to ask for help | **Settings → Updates and advanced**, Diagnostics |
| See what it is doing | The container's **Logs** in Docker Desktop |

**You used Tomes in Docker before version 3.0?** Paste the same line. Tomes sees
that your work is in a folder, changes nothing, and asks on its page where that
folder is. It then writes you a line that goes on with the same folder. The
[step-by-step guide](https://github.com/KochiTusker/Tusks-Tomes/blob/main/docs/getting-started/docker.md)
has the steps.

**When you need the scripts below instead:** on Linux without Docker Desktop
(the line does not reach local models there, and can't open keys an earlier
version saved), to give Tomes more than 5 GB of memory, or to build it from
source. The rest of this page describes them. Both start the same Tomes, so
what it says about your data, backups and Docker is true for both.

## Install with the scripts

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

If you already have Docker, skip to the next part.

## Get started with the scripts

1. **Install Docker** (or use the installer above).
   - Windows 10 or 11, or a Mac: [Docker Desktop](https://www.docker.com/products/docker-desktop/).
   - Linux: [Docker Engine](https://docs.docker.com/engine/install/) with the Compose plugin, or Docker Desktop.
2. **Unzip this folder** wherever you like. Tomes keeps your work inside Docker, so there is no folder to choose first.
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
| See what it is doing | `Logs-Tomes.bat` | `Logs Tomes.command` | `./tomes.sh logs` |
| Set up Claude Code and sign it in to your Claude subscription (or press **Sign in to Claude Code** in Settings → AI and models, which does the same without a terminal) | `Login-Claude.bat` | `Login Claude.command` | `./tomes.sh login-claude` |
| Set up Codex and sign it in to your ChatGPT subscription (or press **Sign in to Codex** in the same place) | `Login-Codex.bat` | `Login Codex.command` | `./tomes.sh login-codex` |
| Choose your Input folder, the notes Tomes reads, with no copy made (opens a folder window) | `Choose-Obsidian-Vault.bat` | `Choose Obsidian Vault.command` | `./tomes.sh choose-vault` |
| Choose a folder for a second copy of your work (recommended), or, where Tomes saves into a folder, that Output folder (opens a folder window) | `Choose-Output-Folder.bat` | `Choose Output Folder.command` | `./tomes.sh choose-output` |
| Write one file about this install, to send when asking for help | `Support-Tomes.bat` | `Support Tomes.command` | `./tomes.sh support` |

**What it is doing.** Lines starting `[status]` in the Logs (or the container's Logs tab in Docker Desktop) say what Tomes is working on and how far along it is. While one says `Keep Tusk's Tomes running`, do not stop it. `Nothing is running on the server` covers chronicles too, unless you turned off **Settings → Updates and advanced → Keep runs going when the page closes** or are writing a chronicle again from the Library; then check your browser tab as well.

After the first start, Docker Desktop's own Start and Stop buttons do the same on the same address, and Tomes comes back when Docker Desktop starts. A browser new to Tomes signs in once with the start launcher or with the link under `First time in this browser?` near the end of the container's Logs. The Logs also give the full path of the start launcher and of the Input folder launcher, ready to copy into File Explorer's address bar, or into a terminal on a Mac or Linux.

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
the app. So the first time you press **Sign in to Claude Code**, Tomes downloads the
official, unmodified Claude Code from Anthropic (a few hundred MB, once) into
Tomes' own storage on your computer, then starts Anthropic's sign-in: Tomes
shows a link, you approve it in your browser and paste the code back.
Tomes never sees your login.

After that, Tomes uses Claude Code with your subscription exactly as a normal
install does. Your own Claude Code on this computer, if you have one, is not
touched, and its login stays separate. Tomes installs the Claude Code version
it was tested with; an update to Tomes moves it to the next tested version by
itself.

Codex works the same way. The first time you press **Sign in to Codex**, Tomes
downloads the official Codex from OpenAI (once) into its own storage, then
starts OpenAI's sign-in: Tomes shows a link and a short code to type there, and
notices by itself when you approve. The login launchers do the same from a
terminal. Until you have done that, Tomes does not offer Codex as a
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

Without a usable card there is also an optional paid cloud engine, through
OpenRouter, in **Settings → Add-ons**, under
**Where it runs and how fast**. It is off unless you choose it, and
the speech in your recording leaves your computer (see
[Audio Transcription](https://github.com/KochiTusker/Tusks-Tomes/blob/main/docs/extras/audio-transcription.md)).

## Where your things are kept

A new install keeps everything Tomes makes inside Docker: there is no folder to
choose before you start. An install that already saves into the `data` folder, or
into a folder you chose, goes on exactly as before; nothing is moved.

**When everything is kept inside Docker** (new installs):

| What | Where | Visible on your computer? |
|---|---|---|
| Finished chronicles, transcripts and the Library | The Docker volume `tusks-tomes-docker_tomes-output` | No. Every chronicle, transcript and recording has a save button in Tomes |
| Chronicles saved as Markdown by themselves; diagnosis bundles | The volumes `tusks-tomes-docker_tomes-saved` and `tusks-tomes-docker_tomes-diagnose` | No. The Support launcher copies out the latest bundle |
| **The second copy, once you choose a folder for it** | The folder `TOMES_COPY_DIR` names | Yes: recordings, chronicles, transcripts, names, voices and settings, as ordinary files. `Contents.html` in it lists every session |
| Your notes | Your own folder, read in place | Yes. They are never changed, and copied only if you ask for it on the Backup card |
| Settings, keys, recordings, sign-ins; Whisper models; uploads in progress | The same three volumes as below | No |

Inside Docker alone is the simple way. We recommend both, one copy inside Docker
and one in a folder of yours, best one that Google Drive, OneDrive or Dropbox
copies online: see [Backing up](#backing-up).

**When Tomes saves into a folder** (installs from before Tomes 3.0, or `TOMES_KEEP=folder`):

| What | Where | Visible on your computer? |
|---|---|---|
| Finished chronicles (`Sessions`), your lore (`Tusks-Lore`, which also holds the Chronicle library in its hidden `.tomes` folder and each saved run's cleaned transcript in `Transcripts`, once it is a Tusk's Lore), an Obsidian vault (`obsidian-vault`), diagnosis bundles (`diagnose`) | The `data` folder beside these files, or the folders your `.env` names | Yes |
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
| `TOMES_KEEP=inside` or `folder` | Where Tomes keeps your work: inside Docker, or in a folder on this computer. The launchers write it once and never change it. Changing it by hand moves nothing: Tomes notices, doesn't start, and shows a page that says so. With `TOMES_LORE_DIR` set, that folder is used either way | `inside` for a new install, `folder` for one that already had a folder |
| `TOMES_COPY_DIR=/path/to/folder` | With `inside`: the folder for the second copy (set by the launcher) | None |
| `TOMES_DATA=/path/to/folder` | With `folder`: where the `data` folders live | `./data` |
| `TOMES_LORE_DIR=/path/to/Tusks-Lore` | With `folder`: an existing Tusk's Lore folder | `data/Tusks-Lore` |
| `TOMES_OBSIDIAN_VAULT=/path/to/folder` | Your Input folder, read in place (set by the launcher; see [Your own folders](#your-own-folders)) | None |
| `TOMES_FORWARD_PORTS=11434,1234,8080,8888,5001` | Ports of local model runners on this computer | Ollama, LM Studio, llama.cpp, Unsloth |
| `TOMES_GPU=off` | Never use the NVIDIA card | Use it when it works |
| `TOMES_MEM_LIMIT=8g` | Memory limit for the Tomes container; set a higher value or `0` to lift the limit, then restart Tomes | `5g` (5 GB) |
| `PAID_GEMINI_API_KEY=...`, `VITE_GEMINI_API_KEY=...`, `OPENROUTER_API_KEY=...` | Fill Tomes' saved API keys on the first start, as a normal install's `.env` does; after that, change keys in Settings | None |

Keys given in `.env` stay in the container's environment. Once Tomes has
saved them, remove those lines from `.env`; the change takes effect at the
next Stop launcher, then Start launcher.

Model overrides from a normal install's `.env` (`VITE_MODEL_PRO`, `VITE_MODEL_FLASH`,
`VITE_MAX_OUTPUT_TOKENS`) are fixed when the image is built, so they have no
effect here; choose models per phase in **Settings → AI and models** (the **Plan & routing** card) instead.

On Windows write paths like `D:/Campaign/Tusks-Lore`. After changing
`.env`, run the start launcher again.

### Your own folders

Tomes sees each folder under a fixed name, whatever it is called on your
computer:

| In `.env` | Inside Tomes |
|---|---|
| `TOMES_COPY_DIR` | `/tomes/copy`: the second copy, when everything is kept inside Docker. |
| `TOMES_LORE_DIR` | `/tomes/Tusks-Lore`, when Tomes saves into a folder. This is your lore folder: any folder on your computer, a Google Drive one included. Tomes sets it up the first time it starts (a `tusks-lore.json` marker and a `Sessions` folder) and leaves what is already there alone. |
| `TOMES_OBSIDIAN_VAULT` | `/tomes/obsidian-vault`: your Input folder, read in place (mounted read-only, so Tomes cannot change it), once you choose it with the launcher below. |

**When everything is kept inside Docker,** `Choose-Output-Folder.bat` (Windows),
`Choose Output Folder.command` (macOS) or `./tomes.sh choose-output` (Linux) asks
for the folder of the second copy, records it as `TOMES_COPY_DIR` and restarts
Tomes if it is running. The first copy starts by itself about a minute later.
The rest of this part is for installs that save into a folder.

**Your Output folder** is the folder `TOMES_LORE_DIR` names, a real folder on
your computer where Tomes saves your Word chronicles. In **Settings → Storage
and backup**, Tomes shows it by its place on your computer (the launchers tell it),
not as `/tomes/Tusks-Lore`. Tomes in Docker cannot change that folder from the
card, because Docker only mounts it when it starts: run `Choose-Output-Folder.bat`
(Windows), `Choose Output Folder.command` (macOS) or `./tomes.sh choose-output`
(Linux). It opens a folder window on your computer, records `TOMES_LORE_DIR` in
`.env` and restarts Tomes if it is running. Any other folder is refused with that
message, so a chronicle is never saved somewhere only Docker can reach.

**Your Input folder** is best read where it is. Run `Choose-Obsidian-Vault.bat`
(Windows), `Choose Obsidian Vault.command` (macOS) or `./tomes.sh choose-vault`
(Linux) and pick your Obsidian vault, or any folder of Word, PDF, text and
Markdown files. It opens a folder window on your computer, remembers the folder
in `.env` as `TOMES_OBSIDIAN_VAULT` and restarts Tomes if it is running. Tomes
then reads that one folder in place and cannot change it. No copy is made, and
Tusk's Vault can read the same folder, so your notes stay in one place. To
switch to a different folder later, run it again. (The scripts keep their older
names so existing setups keep working.)

**If you can't use the launcher,** press **Change…** on the Input folder under **Campaign** in Tomes
and your browser opens its own folder window. This way Tomes keeps a copy in
its own storage, which survives restarts and updates. **Refresh** looks at the
folder again and sends only the files that changed. If files in the copy are no
longer in the folder, Tomes names some and asks before it removes them from the
copy, because a folder that is still syncing looks the same. Your own folder is
only ever read. Chrome and Edge can remember the folder and ask once to read it
again; other browsers ask you to pick it again when you press Refresh. If you
run the launcher afterwards, Tomes moves to that folder by itself the next time
it opens.

The Input and Output folders can be the same folder, but do not have
to be; Tomes warns, and blocks nothing, when the Output folder is inside the
Input folder, because new chronicles would then be read as lore too.

For the other folders, use the name in the right-hand column.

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
OpenRouter, Claude Code, Codex, local models), transcription, lore, an
Obsidian vault, the library, Reforge, caption
repair and diagnostics. These differ:

| The normal install | The Docker version |
|---|---|
| "Install Claude Code" | Press **Sign in to Claude Code** in the Claude Code row: it downloads Claude Code the first time, then signs it in. The Login launcher does the same from a terminal. |
| **Settings → Updates and advanced**, Updates | **Check for updates** says whether a newer version is out and links to [Updating](https://github.com/KochiTusker/Tusks-Tomes/blob/main/docs/getting-started/docker.md#updating), the one page with the update steps. The card never updates the Docker version itself. |
| **Settings → Add-ons**, Install / Uninstall, "Requires Python on your PATH" | Nothing to install: Python and Whisper are built in. In place of Uninstall the screen says it isn't available here, and transcription always works. |
| Guided setup's transcription step | Shows transcription as already installed; press **Next**. |
| Guided setup's Input folder step | Run the Input folder launcher first and the step shows your folder, read in place (see [Your own folders](#your-own-folders)). **Choose folder…** opens your browser's folder window instead, and Tomes keeps a copy. |
| "Restart Tusk's Tomes (in Docker, restart the container)" (after turning an add-on on or off) | Press **Restart** in Docker Desktop, or run the Stop launcher, then the Start launcher. Start on its own leaves a running Tomes as it is. |
| Folder buttons open a folder window | The Input folder's **Change…** opens your browser's folder window (to switch an in-place mounted folder, run `Choose-Obsidian-Vault`). The Output folder is chosen with `Choose-Output-Folder.bat` / `Choose Output Folder.command` / `./tomes.sh choose-output` (see [Your own folders](#your-own-folders)). |
| "Drop files into Tusks-Lore in File Explorer" | Kept inside Docker, there is no such folder: choose an Input folder instead. Otherwise that folder is `Tusks-Lore` in the `data` folder, or the one `TOMES_LORE_DIR` names. |
| **Paired with Tusk's Vault** and **Send to Vault** | There is no pairing in Docker; the card says so and Send to Vault is not offered. Docker Vault reads whichever folder holds the finished chronicles: choose your Obsidian vault or Tomes' Output folder as Docker Vault's Input folder. With everything kept inside Docker, choose the folder of the second copy. |
| Messages that name `TUSKS_LORE_DIR` | In Docker the setting is `TOMES_LORE_DIR`, in `.env`. |
| **Settings → Updates and advanced**, Diagnostics: `diagnostics.log` and diagnosis bundles | Bundles and captured blocked chunks show and copy their paths in the `diagnose` folder inside `data` on your computer; with everything kept inside Docker, or started with the one line, each bundle has a **Save** link instead. The `diagnostics.log` file stays inside Docker; run the Logs launcher (`Logs-Tomes.bat`, `Logs Tomes.command` or `./tomes.sh logs`) to watch live output, or the Support launcher (`Support-Tomes.bat`, `Support Tomes.command` or `./tomes.sh support`) to share a support file. |
| **Diagnostics → Forward to the server's output** | What it prints shows in the Logs launcher. |
| API keys you saved in a normal install | Enter them once more. Keys are sealed to the install that saved them. |
| Opens at `http://localhost:5173` | Opens at `http://localhost:5180`, so both can run at once. Some Help pages still give `http://localhost:5173/`; use `http://localhost:5180`, or the port you set as `TOMES_PORT`. |
| Campaign, session number, guardrails and which sections are open | The browser keeps these for one address. In another browser or at another address they start empty. Your library, keys and recordings are not affected. |

These are not available in Docker:

| Not available | Why, and what to do |
|---|---|
| Transcription on a Mac's graphics (Metal), or on AMD or Intel graphics (whisper.cpp) | Docker cannot reach them. Transcription runs on the processor; a Mac that transcribes a lot is faster with a normal install. |
| A whisper.cpp program you built yourself | It is built for your system, not for Docker's Linux. |
| Opening Tomes from another device on your network | The Docker version answers only on this computer. To read a chronicle on a tablet or a second computer, download it as a Word document and send it across. |

## How it stays separate from a normal install

A normal Tomes install and this one can run on the same computer at the same
time without touching each other: different address, separate settings, keys
and library, separate Claude Code and Codex logins, and their own lore and
vault folders unless you point `.env` at the same ones.

## Backing up

The **Backup** card inside Tomes copies your recordings, chronicles, names and
settings into a folder on this computer, checks each copy and can bring it back:
the one for the second copy when everything is kept inside Docker, and your
Output folder otherwise. It leaves out keys and sign-ins.
[How it works](https://github.com/KochiTusker/Tusks-Tomes/blob/main/docs/settings/backup.md).

To copy the whole volume by hand instead, sign-ins included:

Stop Tomes first, then run this in the folder you want the backup in
(PowerShell, Terminal or a Linux shell):

```sh
docker run --rm -v tusks-tomes-docker_tomes-home:/from:ro -v "${PWD}:/to" alpine tar czf /to/tomes-home-backup.tgz -C /from .
```

Keep the backup private. It holds your API keys and your Claude Code and Codex
logins, and the keys inside it open on any computer that runs Tomes in Docker.

With everything kept inside Docker, your chronicles and the Library are in
another volume. Run the same command once more with `tomes-output` in place of
`tomes-home`, in both places it stands, and do the same to restore.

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
logins, and your chronicles too when everything is kept inside Docker. A second
copy in a folder of yours is not touched. Nothing in this folder ever runs them:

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

1. Run the Stop launcher, or press **Stop** in Docker Desktop.
2. Run `docker compose -p tusks-tomes-docker down`. This removes the container
   and keeps your data.
3. Run `docker image ls`, then `docker image rm` with the name of the Tusk's
   Tomes image. This removes the program and keeps your data.
4. Delete the folder with the launchers, once you have copied out anything you
   want from its `data` folder, if it has one.

To delete your data as well (keys, library, recordings, logins and, kept inside
Docker, your chronicles; this cannot be undone), run `docker compose -p tusks-tomes-docker down -v` in step 2 instead, and delete the `data`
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
| The page says `Your work is in a folder on your computer`, or `Your work is inside Docker` | Tomes was started the other way round from last time: inside Docker before and in a folder now, or the reverse. Nothing is lost or changed. The page says how to go on; started with the one line, it asks for the folder and writes the right line. Only its button starts with an empty Library, and that leaves the old work where it is too. |
| The page says `Your work isn't in this folder` | The line names an Output folder Tomes never saved into, most often because of a mistake in its address. Your work is untouched. Type the address again on that page, and delete the empty folder Docker made under the mistaken name. |
| `port is already allocated` or `ports are not available` | Something else uses port 5180. Started with the one line: put `$env:TOMES_PORT='5181'; ` (Windows) or `TOMES_PORT=5181 ` (Mac, Linux) in front of it. With the scripts: put `TOMES_PORT=5181` in `.env` and start again. |
| The launcher says Tomes cannot save into a folder | Docker may not use that folder. On Windows or a Mac, check Docker Desktop → **Settings** → **Resources** → **File sharing**. On Linux, the launcher prints the command that lets it in. |
| You started Tomes from Docker Desktop and the page says to sign in | Open the container's Logs in Docker Desktop and click the link under `First time in this browser?`, near the end (it carries the key, so don't share it), or run the start launcher. The Support launcher removes the key from what it collects. |
| The page says `Sign in once`, and you don't use Docker Desktop | Run the start launcher; it signs the browser in. Each browser signs in once. To cancel a sign-in link that someone else has seen, run `docker exec -w /tomes/home tusks-tomes-docker-tomes-1 rm .tomes-gate/token`, then restart Tomes. Every browser then signs in again. |
| The Claude Code or Codex row in **Settings** reads "Not signed in" | Open the row and press **Sign in**. The first time, Tomes downloads the tool, because it fetches Claude Code and Codex only for people who sign in to them. |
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
audio file names, Discord account numbers, sign-in tokens, API keys and e-mail
addresses are taken out. Read it before you send it: the log may name your
sessions and files.
