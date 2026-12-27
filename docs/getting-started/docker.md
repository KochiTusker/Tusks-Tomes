# Install with Docker

<sub>Last edited 26 December 2026. Last checked for Tomes 3.0.0</sub>

This is the step-by-step guide to running Tusk's Tomes in Docker, the recommended way to install it. You do not need Node.js, Git or Python. Docker holds everything the app needs in one download.

**What is Docker?** A program, free for personal use, that runs an app in a closed box of its own with everything the app needs already inside. Tomes moved to it because installing those pieces by hand ran into compatibility problems on different computers. With Docker, each computer runs the same box.

You paste one line to start it. After that everything is on Tomes' own pages, and Docker Desktop's Start and Stop buttons turn it on and off. There is nothing to download or unzip, and no script to run.

> **Honest status:** the Docker version is proven on Windows. On a Mac it is not yet proven on a real machine.

The full reference is [`docker/README.md`](https://github.com/KochiTusker/Tusks-Tomes/blob/main/docker/README.md). Prefer to run Tomes without Docker? See [Installation](installation.md).

---

## 1. Install Docker

If you already have Docker Desktop running, skip to step 2.

- **Windows 10 or 11, or a Mac:** install [Docker Desktop](https://www.docker.com/products/docker-desktop/) and open it once.
- **Linux:** install [Docker Desktop](https://docs.docker.com/desktop/setup/install/linux/). If you use Docker Engine without Docker Desktop, start Tomes [with the scripts](#with-the-scripts-instead) so that it finds local models on your computer.

You need about 20 GB of free disk space (about 10 GB on an Apple Silicon Mac).

## 2. Start Tomes

Did you use Tomes before? Read [Coming from an earlier Docker version](#coming-from-an-earlier-docker-version) or [Moving from the install without Docker](#moving-from-the-install-without-docker) first.

In Docker Desktop, open **Terminal** at the bottom right, paste this line and press Enter:

```sh
docker compose --project-directory / -p tusks-tomes-docker -f oci://ghcr.io/kochitusker/tusks-tomes-start up -d --wait --pull always -y; docker logs --tail 40 tusks-tomes-docker-tomes-1
```

**With an NVIDIA graphics card,** paste this one instead, so recordings are transcribed on the card:

```sh
docker compose --project-directory / -p tusks-tomes-docker -f oci://ghcr.io/kochitusker/tusks-tomes-start:gpu up -d --wait --pull always -y; docker logs --tail 40 tusks-tomes-docker-tomes-1
```

The first start downloads Tomes and takes a while. After that it starts in seconds. Docker also prints `Your compose stack "oci://…" is stored in "C:\\"` (or `"/"` on a Mac or Linux). Nothing of Tomes is put there: your work is in Docker's own storage, or in the folders you name.

## 3. Open it

The terminal ends with a link under `First time in this browser?`. Click it, or copy it into your browser. That signs this browser in, once. From then on open <http://localhost:5180>. The link is your key, so don't share it. Use `localhost`, not `127.0.0.1`.

Tomes answers only on your own computer. Nothing else on your network can reach it.

**After that you need no terminal.** Tomes comes back by itself when Docker Desktop starts, and the **Start** and **Stop** buttons beside `tusks-tomes-docker` in Docker Desktop do the rest. Another browser signs in once with the same link: open the container's **Logs** in Docker Desktop, near the end.

## 4. Add a way to reach a model

Do one of these:

- Press **Set up Tusk's Tomes** on the first page, or **Guided setup** in **Settings**. If you pay for Claude or ChatGPT, sign in right there and that plan can do all of the work with no key. Otherwise paste an OpenRouter key: the simplest start, and the same key can transcribe recordings if you have no NVIDIA card. A Google Gemini key works too. See [choosing a provider](../models/choosing-a-provider.md).
- Open **Settings → AI and models** and press **Sign in to Claude Code** in the Claude Code row to use your Claude subscription, or **Sign in to Codex** in the Codex row to use your ChatGPT one. Claude Code and Codex come with Docker. They download into your own Docker volume the first time you sign in, so they stay up to date and no login is stored in the image. The page shows each step: Claude gives you a code to paste into Tomes; for ChatGPT, Tomes gives you a code to type there.

If you have a strong graphics card, a local model (Ollama, LM Studio and others) running on your computer is found automatically and can take some of the steps. Start it yourself, then press **Detect again**.

## 5. Choose your folders (when you want to)

A new install needs no folder: everything Tomes makes is kept inside Docker, and you can start your first chronicle now. Two folders are worth choosing:

- **A folder for a second copy of your work (recommended).** Inside Docker alone, one reset or lost computer takes everything. Open **Settings → Storage and backup**, name a folder, best one that Google Drive, OneDrive or Dropbox copies online (with Google Drive, an ordinary folder that you add in its app), and paste the line Tomes writes for you into Docker Desktop's **Terminal**. Tomes restarts, and the first copy starts by itself about a minute later. Open **Contents.html** in the folder to see every session's files. See [Back up and bring back your work](../settings/backup.md).
- **Your Input folder,** the notes Tomes reads for names and lore. Under **Campaign**, press **Choose folder…** and pick it: your Obsidian vault, or any folder of Word, PDF, text and Markdown files. Tomes keeps a copy in its own storage, and **Refresh** sends only the files that changed.

**To have Tomes read your notes where they are, with no copy,** open **Read my notes where they are, without a copy** below that, name the folder and paste the line it writes. Tomes only reads that folder and cannot change it. Tusk's Vault can read the same one, so your notes stay in one place. See [Obsidian vault](../extras/obsidian-vault.md). While Tomes is running, the computer may refuse to rename or move that folder: press **Stop** in Docker Desktop first. If you choose another folder later, **Read that folder** on the same page goes back to this one.

**Why a line, and not a button?** Docker lets a program see a folder of your computer only when it is named from outside. Tomes can write the line, but only you can run it.

Input and Output can be the same folder, but do not have to be. If Output is inside Input, Tomes warns that new chronicles will also be read as lore, and lets you carry on.

## 6. Where your files live

| What | Where |
|---|---|
| Finished chronicles, transcripts, the chronicle library | A Docker volume, with a second copy in the folder you chose for it. Each one also has a save button in Tomes. If you used Tomes in Docker before version 3.0: your own folder, as before. |
| Your notes | Your own folder. Tomes keeps a copy in its own storage, or reads them where they are if you paste the line from step 5 |
| Settings, API keys, recordings, and your Claude Code and Codex logins | Docker volumes. You cannot browse them. Recordings are in the second copy too; keys and logins never are. |
| Whisper model files | A Docker volume |

An update never touches any of these. Docker's clean-up and reset commands can delete the volumes, so read **What deletes your data** in the [full guide](https://github.com/KochiTusker/Tusks-Tomes/blob/main/docker/README.md#what-deletes-your-data) before using them.

## 7. Everyday use

| To | Do this |
|---|---|
| Start, stop or restart Tomes | The buttons beside `tusks-tomes-docker` in Docker Desktop |
| Open it | <http://localhost:5180> |
| Update it | See [Updating](#updating) |
| Choose or change a folder | **Campaign**, or **Settings → Storage and backup** |
| See what it is doing | The container's **Logs** in Docker Desktop. Lines starting `[status]` say what is running and whether it is safe to stop |
| Turn an add-on on or off | **Settings → Add-ons**, then **Restart** in Docker Desktop |
| Remove it | See [Removing Tomes](#removing-tomes) |

<a id="updating"></a>

## Updating

In Tomes, open **Settings → Updates and advanced**. **Check for updates** says whether a newer version is out, and the line to paste is there with your folders already in it. Copy it, paste it into Docker Desktop's **Terminal** and press Enter. Your keys, settings, library, recordings, notes and sign-ins are kept.

Use the line from that page and not the one from step 2: the page's line also names your folders.

<a id="coming-from-an-earlier-docker-version"></a>

## Coming from an earlier Docker version

Up to version 2.9.2, Tomes in Docker was started with a script and saved into a folder on your computer. You keep that folder, and everything in it.

1. Finish or pause any chronicle.
2. Paste the line from [step 2](#2-start-tomes). Tomes finds that you have a folder already. It stops before it changes anything.
3. Open <http://localhost:5180>. The page says **Your work is in a folder on your computer** and asks where the folder is: it is called `data`, beside `Start-Tomes` in the `docker` folder of your Tomes download. If you chose an Output folder of your own, name it too: the file `.env` beside `Start-Tomes` has it after `TOMES_LORE_DIR=`. If Tomes read your notes where they are, name that folder too, also when it is `obsidian-vault` inside `data`.
4. Press **Make my line**, press **Copy the line**, and paste it into Docker Desktop's **Terminal**.

Your Library, keys, recordings and sign-ins are as you left them, and Tomes goes on saving into the same folder. Keep the `data` folder where it is. The rest of the download is no longer needed.

If the page says **Your work isn't in this folder**, the address has a mistake in it. Your work is untouched: type the address again there. Docker makes a folder that isn't there, so you may find an empty one under the mistaken name. You can delete it.

You can also update once more with the script you know. Afterwards **Settings → Updates and advanced** shows the same line, filled in. On Linux without Docker Desktop, stay with the scripts: the line can't open your saved keys there.

<a id="moving-from-the-install-without-docker"></a>

## Moving from the install without Docker

The two installs keep separate storage, so Docker starts empty. This brings your work across. It only copies: your old install stays as it is until you remove it.

1. **Finish or pause any chronicle, then close the old Tomes** (press Ctrl+C in its window). Don't use both at once with the same lore folder.
2. **Tell the Docker version to go on saving into the folder you use now.** For its first start, put your `Tusks-Lore` folder in front of the line from step 2. On Windows that is `$env:TOMES_LORE_DIR='D:\Campaign\Tusks-Lore'; ` and then the line; on a Mac or Linux, `TOMES_LORE_DIR='/Volumes/Campaign/Tusks-Lore' ` and then the line. Your saved chronicles are kept inside that folder. If Tomes says your work is inside Docker, because you started it once already, press **Use the folder from now on**. Once Tomes has started, press **Stop** in Docker Desktop.
3. **Copy your settings, names, paused runs and recordings.** Run this in PowerShell on Windows:

   ```powershell
   docker run --rm -v tusks-tomes-docker_tomes-home:/to -v "$env:APPDATA/tusks-tomes/Config:/config:ro" -v "$env:LOCALAPPDATA/tusks-tomes/Data:/data:ro" alpine sh -c "mkdir -p /to/.config/tusks-tomes /to/.local/share/tusks-tomes; cd /config; tar c --exclude=./providers.enc --exclude=./.salt --exclude=./lore-location.json --exclude=./input-folder.json --exclude=./obsidian-vault.json --exclude=./whisper-cpp.json . | tar x -C /to/.config/tusks-tomes; cp -a /data/. /to/.local/share/tusks-tomes/; chown -R 1000:1000 /to/.config /to/.local"
   ```

   On Linux run the same command with `~/.config/tusks-tomes` and `~/.local/share/tusks-tomes` as the two folders; on a Mac, `~/Library/Preferences/tusks-tomes` and `~/Library/Application Support/tusks-tomes`.
4. **Start Tomes**, then enter your API keys again, or sign in to Claude Code or Codex again. They are sealed to the old install on purpose. Pick your Input folder again too.
5. Check that your chronicles and recordings are in the Library before you remove anything.

Markdown copies of old chronicles stay in the `Sessions` folder of the old install. They are ordinary files, so keep them wherever you like.

## 8. Asking for help

In **Settings → Updates and advanced**, open **Diagnostics**, press **Build bundle now**, then **Save** beside it. That is one text file, and it is sent nowhere. Read it before you send it: it may name your sessions and files. Never send the sign-in link from the Logs.

<a id="removing-tomes"></a>

## Removing Tomes

In Docker Desktop, press **Stop** beside `tusks-tomes-docker`, then the bin. That removes the program and keeps your work: paste the line again and everything is back.

To delete your work too, open **Volumes** in Docker Desktop and delete the ones that start with `tusks-tomes-docker`. This can't be undone, so save out what you want to keep first.

<a id="with-the-scripts-instead"></a>

## With the scripts instead

The scripts still work. They are for Linux without Docker Desktop, and for building Tomes from its source. Download the ZIP from <https://github.com/KochiTusker/Tusks-Tomes> (**Code → Download ZIP**), unzip it, open the `docker` folder and run `Start-Tomes.bat` (Windows), `Start Tomes.command` (macOS) or `./tomes.sh start` (Linux). The [full reference](https://github.com/KochiTusker/Tusks-Tomes/blob/main/docker/README.md) lists the rest.

---

## Transcription and graphics cards

Whisper and Python are built in, so there is nothing to install for audio transcription.

- **NVIDIA card:** you need a driver that supports CUDA 12.4 or newer. Run `nvidia-smi` and read the CUDA version on its first lines. On Linux you also need the [NVIDIA Container Toolkit](https://docs.nvidia.com/datacenter/cloud-native/container-toolkit/latest/install-guide.html). Docker Desktop on Windows needs nothing extra.
- **Anything else, and every Mac:** transcription runs on the processor, which is much slower. Optional paid cloud transcription through OpenRouter is in **Settings → Add-ons**, under **Where it runs and how fast**; it sends the speech in your recording off your computer, and is off unless you choose it. If Tomes does not use the card, start it with the NVIDIA line from step 2.
- **Memory:** Tomes uses at most 5 GB. To raise that you need [the scripts](#with-the-scripts-instead), which take `TOMES_MEM_LIMIT=8g` in `.env`.
- The first transcription downloads the Whisper model, about 3 GB, once.

## If something goes wrong

| What you see | What to do |
|---|---|
| `port is already allocated` or `ports are not available` | Something else uses port 5180. Put another one in front of the line: `$env:TOMES_PORT='5181'; ` on Windows, `TOMES_PORT=5181 ` on a Mac or Linux. Then open `http://localhost:5181`. |
| `docker` is not recognised, or it can't connect | Docker Desktop isn't running. Open it, wait until it says it is running, and paste the line again. |
| `could not select device driver "nvidia"` | Docker can't use your card. Update the NVIDIA driver, or paste the other line from step 2. |
| Linux: `Docker refused your user` | Run `sudo usermod -aG docker "$USER"`, log out and back in, then start again. Do not use `sudo`. |
| The page says **Sign in once** | Follow the steps on it: click the link in the container's Logs in Docker Desktop. Each browser does this once. |
| You started Tomes from Docker Desktop and the page says to sign in | Open the container's **Logs** in Docker Desktop and click the link under `First time in this browser?`, near the end. Each browser signs in once. The address is <http://localhost:5180>. |
| The Claude Code or Codex row in **Settings** reads "Not signed in" | Open the row and press **Sign in**. The first time also downloads the tool. |
| The first transcription seems stuck | It is downloading the Whisper model. The container's Logs show progress. |
| Docker Desktop did not start within two minutes (Windows) | See the first row of the troubleshooting table in the [full guide](https://github.com/KochiTusker/Tusks-Tomes/blob/main/docker/README.md#if-something-goes-wrong). |

More cases, backups and uninstalling are in the [full guide](https://github.com/KochiTusker/Tusks-Tomes/blob/main/docker/README.md). Known gaps are on [Known issues](../troubleshooting/known-issues.md).
