# Install with Docker

This is the step-by-step guide to running Tusk's Tomes in Docker, the recommended way to install it. You do not need Node.js, Git or Python. Docker holds everything the app needs in one download.

The full reference for every launcher and setting is [`docker/README.md`](https://github.com/KochiTusker/Tusks-Tomes/blob/main/docker/README.md). Prefer to run Tomes without Docker? See [Installation](installation.md).

> **Honest status:** the Docker version is proven on Windows. The macOS and Linux launchers are written but not yet proven on real machines. If you get stuck, the Support launcher (step 8) writes one file you can send with your report.

---

## 1. Install Docker

If you already have Docker running, skip to step 2.

- **Windows 10 or 11, or a Mac:** install [Docker Desktop](https://www.docker.com/products/docker-desktop/).
- **Linux:** install [Docker Engine](https://docs.docker.com/engine/install/) with the Compose plugin, or Docker Desktop.

Never used Docker? After step 2, open the `install` folder inside `docker` and run the installer for your system: `Install-Tomes.bat` (Windows), `Install Tomes.command` (macOS) or `sh install.sh` (Linux). It checks your computer, prints one report, changes nothing until you type `yes`, installs only what is missing, and then starts Tomes. It cannot skip your computer's own approval prompts, a restart Windows may ask for, or virtualization turned off in the BIOS.

You need about 20 GB of free disk space (about 10 GB on an Apple Silicon Mac).

## 2. Get Tomes

Either:

- **Download the ZIP** from <https://github.com/KochiTusker/Tusks-Tomes> (**Code → Download ZIP**) and unzip it anywhere, or
- **Clone it:** `git clone https://github.com/KochiTusker/Tusks-Tomes.git`

## 3. Start Tomes

Open the `docker` folder and start Tomes:

| Windows | macOS | Linux |
|---|---|---|
| Double-click `Start-Tomes.bat` | Double-click `Start Tomes.command` | In a terminal in that folder: `./tomes.sh start` |

On a Mac, if it refuses to open the downloaded script, open Terminal in the folder and run `bash tomes.sh start`.

The first start downloads Tomes and takes a while. After that it starts in seconds. Tomes opens in your browser at <http://localhost:5180>, already signed in, and keeps running in the background until you stop it. Use `localhost`, not `127.0.0.1`.

Tomes answers only on your own computer. Nothing else on your network can reach it.

**After the first start, Docker Desktop is enough.** Tomes appears there as `tusks-tomes-docker`, and its own Start and Stop buttons start and stop it on the same address. It also comes back by itself when Docker Desktop starts. A browser that has never opened Tomes needs signing in once: either run the start launcher, or open the container's **Logs** in Docker Desktop and click the line that starts `Sign in once from Docker Desktop`. That link is your key, so don't share it.

## 4. Add a way to reach a model

Open **Settings → Providers & models** and do one of these:

- Paste a Google Gemini or OpenRouter key. See [choosing a provider](../models/choosing-a-provider.md).
- Press **Sign in to Claude Code** in the Claude Code row to use your Claude subscription. Claude Code and Codex come with Docker. They download into your own Docker volume the first time you sign in, so they stay up to date and no login is stored in the image. Open the link it shows, approve it, and paste the code back.
- For Codex and your ChatGPT subscription, run the Codex login launcher (`Login-Codex.bat`, `Login Codex.command` or `./tomes.sh login-codex`), then press **Check again**.

A local model (Ollama, LM Studio and others) running on your computer is found automatically. Start it yourself, then press **Detect again**.

## 5. Choose your lore folder and Obsidian vault

Tomes in Docker sees only the folders Docker hands it. The lore folder and an existing Tusk's Vault are set in a file named `.env` beside the launchers, one setting per line:

| Setting | What it is |
|---|---|
| `TOMES_LORE_DIR=/path/to/Tusks-Lore` | Your lore folder. Default: `Tusks-Lore` in the `data` folder. |
| `TOMES_OBSIDIAN_VAULT=/path/to/vault` | Your Obsidian vault. |
| `TOMES_TUSKS_VAULT_DIR=/path/to/tusks-vault` | An existing Tusk's Vault install. |

On Windows write paths like `D:/Games/Obsidian/MyVault`. After changing `.env`, run the start launcher again.

For the Obsidian vault you do not need `.env`. Press **Browse...** in Tomes and your browser opens its own folder window; pick your vault and Tomes reads a copy of the notes, which it keeps while it runs (pick it again after a restart). To keep the vault itself mounted instead, run `Choose-Obsidian-Vault.bat` (Windows), `Choose Obsidian Vault.command` (macOS) or `./tomes.sh choose-vault` (Linux): it remembers your choice in `.env` and restarts Tomes if it is running. See [Obsidian vault](../extras/obsidian-vault.md).

## 6. Where your files live

| What | Where |
|---|---|
| Finished chronicles, your lore, vault folders, diagnosis bundles | The `data` folder beside the launchers, or the folders your `.env` names. You can open these. |
| Settings, API keys, the chronicle library, recordings, and your Claude Code and Codex logins | Docker volumes. You cannot browse them. |
| Whisper model files | A Docker volume |

An update never touches any of these. Docker's clean-up and reset commands can delete the volumes, so read **What deletes your data** in the [full guide](https://github.com/KochiTusker/Tusks-Tomes/blob/main/docker/README.md#what-deletes-your-data) before using them.

## 7. Everyday use

| To | Windows | macOS | Linux |
|---|---|---|---|
| Start and open Tomes | Docker Desktop's Start button, or `Start-Tomes.bat` | Docker Desktop's Start button, or `Start Tomes.command` | `./tomes.sh start` |
| Stop it | Docker Desktop's Stop button, or `Stop-Tomes.bat` | Docker Desktop's Stop button, or `Stop Tomes.command` | `./tomes.sh stop` |
| Update to the newest version | See [Updating](#updating) | See [Updating](#updating) | See [Updating](#updating) |
| See what it is printing | `Logs-Tomes.bat` | `Logs Tomes.command` | `./tomes.sh logs` |

To turn an add-on on or off, run the Stop launcher and then the Start launcher. Start on its own leaves a running Tomes as it is.

<a id="updating"></a>

## Updating

The Docker version updates outside the app. In Tomes, **Settings → Maintenance → Updates → Check** says whether a newer version is out and links here.

1. Run the Update launcher in the `docker` folder: `Update-Tomes.bat` (Windows), `Update Tomes.command` (macOS) or `./tomes.sh update` (Linux).
2. It gets the newest Tomes, builds or downloads it, and starts it again. This can take a few minutes.
3. Open Tomes as usual. Your keys, settings, library, recordings, lore and Claude Code and Codex logins are kept.

If you downloaded a ZIP rather than cloning, download the newest ZIP, unzip it over the old folder (keep your `.env` and `data` folder), then run the Update launcher.

## 8. Asking for help

Run the Support launcher (`Support-Tomes.bat`, `Support Tomes.command` or `./tomes.sh support`). It writes one text file beside the launchers and sends nothing anywhere. Folder names, sign-in tokens, API keys and e-mail addresses are taken out. Read it before you send it: the log may name your sessions and files.

---

## Transcription and graphics cards

Whisper and Python are built in, so there is nothing to install for audio transcription.

- **NVIDIA card:** you need a driver that supports CUDA 12.4 or newer. Run `nvidia-smi` and read the CUDA version on its first lines. On Linux you also need the [NVIDIA Container Toolkit](https://docs.nvidia.com/datacenter/cloud-native/container-toolkit/latest/install-guide.html). Docker Desktop on Windows needs nothing extra.
- **Anything else, and every Mac:** transcription runs on the processor, which is much slower. Setting `TOMES_GPU=off` in `.env` stops Tomes using the card.
- The first transcription downloads the Whisper model, about 3 GB, once.

## If something goes wrong

| What you see | What to do |
|---|---|
| `port is already allocated` | Something else uses port 5180. Put `TOMES_PORT=5181` in `.env` and start again. |
| macOS says the `.command` file cannot be opened | Open **System Settings → Privacy & Security**, choose **Open Anyway**, or run `bash tomes.sh start` in Terminal. |
| Linux: `Docker refused your user` | Run `sudo usermod -aG docker "$USER"`, log out and back in, then start again. Do not use `sudo` with the launcher. |
| The page says to open Tusk's Tomes with the launcher | Run the start launcher. It signs your browser in. |
| You started Tomes from Docker Desktop and the page says to sign in | Open the container's **Logs** in Docker Desktop and click the `Sign in once from Docker Desktop` link, or run the start launcher. Each browser signs in once. The address is <http://localhost:5180>. |
| The Claude Code or Codex row says `spawn claude ENOENT` or `spawn codex ENOENT` | That tool is not downloaded yet. Sign in to it, then press **Check again**. |
| The first transcription seems stuck | It is downloading the Whisper model. The Logs launcher shows progress. |
| Docker Desktop did not start within two minutes (Windows) | See the first row of the troubleshooting table in the [full guide](https://github.com/KochiTusker/Tusks-Tomes/blob/main/docker/README.md#if-something-goes-wrong). |

More cases, backups and uninstalling are in the [full guide](https://github.com/KochiTusker/Tusks-Tomes/blob/main/docker/README.md). Known gaps are on [Known issues](../troubleshooting/known-issues.md).
