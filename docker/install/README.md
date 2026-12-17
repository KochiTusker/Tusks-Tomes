# Install Tusk's Tomes (Docker) with one double-click

You do not need to know what Docker is. This installer checks your computer,
tells you what is missing, installs it if you agree, and starts Tomes.

| Windows 10 / 11 | macOS (Apple Silicon or Intel) | Linux |
|---|---|---|
| Double-click `Install-Tomes.bat` | Double-click `Install Tomes.command` | In a terminal in this folder: `sh install.sh` |

## What happens, in this order

1. **Every check runs first, and nothing is changed.** You get one report, one
   line per check: `ok`, `MISSING` (the installer can add it), `PROBLEM` (it
   cannot, and the line says exactly how to fix it) or `note` (worth knowing,
   not blocking).
2. **Only if something is missing**, it shows what it will install, where from,
   and where the licence is, then asks you to type `yes`. Anything else
   cancels, and nothing is installed.
3. It installs only what is missing.
4. It checks everything again, and only if all is well starts Tomes through the
   normal launcher (`Start-Tomes.bat` or `tomes.sh start`).

Run the report alone, with no install: `Install-Tomes.bat -PreflightOnly`
(Windows), `sh install.sh --check` (macOS, Linux).

## What it checks

| | Windows | macOS | Linux |
|---|---|---|---|
| System | Windows 10 22H2 or Windows 11 23H2 and newer | macOS 13 or newer | A distribution Docker's script supports (Ubuntu, Debian, Fedora, RHEL and relatives) |
| Processor | 64-bit Intel or AMD | Apple Silicon or Intel (Rosetta is not needed) | x86_64 or arm64 |
| Memory | 8 GB recommended (a note below that) | same | same |
| Free disk | About 20 GB | About 10 GB on Apple Silicon, 20 GB on Intel | About 20 GB |
| Virtualization | Turned on in the BIOS | n/a | n/a |
| WSL 2 | Installed, version 2.1.5 or newer | n/a | n/a |
| Also | winget (optional), Server service | admin rights at install | systemd, sudo, `docker` group |
| Docker | Docker Desktop installed and running | same | Docker Engine, running |
| Docker Compose | 2.24 or newer | same | same |
| Port | 5180 free (or the `TOMES_PORT` in `.env`) | same | same |
| NVIDIA card | CUDA 12.4 or newer driver, if you have one | not usable from Docker | same, plus the NVIDIA Container Toolkit |
| Internet | `ghcr.io` (the Tomes image), `registry.npmjs.org` (Claude Code, downloaded when you sign in), `huggingface.co` (the Whisper model), and Docker's download server if Docker must be installed |

The limits live in one file, `requirements.conf`, read by both the Windows
checks (`Tomes-Checks.ps1`) and the macOS/Linux checks (`preflight.sh`).

## What it installs, and from where

Docker is **never** shipped in this folder: it is proprietary, so it is
downloaded from Docker's own servers when you say `yes`.

| System | What | From | Licence |
|---|---|---|---|
| Windows | WSL 2 (only if missing): `wsl --install --no-distribution`, or `wsl --update` | Microsoft, built into Windows | [MIT](https://github.com/microsoft/WSL/blob/master/LICENSE) |
| Windows | Docker Desktop: `winget install -e --id Docker.DockerDesktop` when winget exists, otherwise Docker's installer from `desktop.docker.com` (its Docker Inc signature is checked before it runs) | Docker | [Docker Subscription Service Agreement](https://www.docker.com/legal/docker-subscription-service-agreement) |
| macOS | Docker Desktop, `Docker.dmg` for your chip, copied to Applications by Docker's own installer (its Docker Inc signature is checked first) | `desktop.docker.com` | same agreement |
| Linux | Docker Engine and the Compose plugin, with Docker's convenience script from `get.docker.com`; then you are added to the `docker` group | Docker | [Apache 2.0](https://github.com/moby/moby/blob/master/LICENSE) |

Docker Desktop is free for personal use, education, non-commercial open source
and small businesses; larger companies need a paid plan. **Typing `yes` is the
point at which the installer tells Docker's installer that you accepted the
agreement** (its accept-licence option, and for winget its two agreement
options). It never passes those options before you type `yes`, and it never
changes your PC's script execution policy: the Windows `.bat` lets its
PowerShell helper run for that one window only.

On Linux, before `yes` you can type `view` to read the script or `dry` to
see what it would do without doing it.

The NVIDIA Container Toolkit (Linux, for transcription on an NVIDIA card) is
never installed for you: the installer prints [NVIDIA's steps](https://docs.nvidia.com/datacenter/cloud-native/container-toolkit/latest/install-guide.html)
for you to run. Without it Tomes works, with transcription on the processor.

## What cannot be one click

Be ready for these. A script cannot, and should not, get around them.

- **Your computer's own approval prompts.** Windows asks you to approve
  (UAC), macOS asks for your password, Linux asks for your `sudo` password.
  These are the system's, not ours.
- **Virtualization switched off in the BIOS (Windows).** Only you can turn it
  on: restart, open the BIOS/UEFI setup (Del, F2 or F10 as it starts), enable
  "Intel Virtualization Technology" or "SVM Mode", save. The installer detects
  it and says so before installing anything.
- **A restart after WSL** on Windows. The installer says so; restart, then
  double-click `Install-Tomes.bat` again. It only installs what is still missing.
- **Docker's first start.** Docker Desktop may show a window, a welcome
  screen or a sign-in offer (you can skip signing in). Because you accepted
  Docker's agreement at the prompt, its terms screen should not appear.
- **A new login on Linux.** Joining the `docker` group takes effect at the
  next login. The installer carries on in the meantime, but log out and in
  once to make it permanent.
- **Warnings for downloaded scripts.** These scripts are not signed.
  Windows SmartScreen may say "Windows protected your PC": choose **More
  info**, then **Run anyway**. macOS says the `.command` file cannot be
  opened: **System Settings, Privacy & Security, Open Anyway**, or in Terminal
  run `bash "Install Tomes.command"`. Signing them is a later decision for
  the maintainer.
- **Anything the checks call a PROBLEM**: old Windows or macOS, too little
  disk space, port 5180 taken, no internet to Docker's servers. Each line
  says what to do.

## Testing the installer (maintainers)

```sh
sh docker/install/tests/run.sh            # everything
sh docker/install/tests/run.sh --offline  # skip the internet checks
```

It needs Docker (it runs throwaway containers) and, on Windows, PowerShell. It
installs nothing on your computer: the macOS/Linux checks run against stubbed
commands, the Windows checks against made-up facts, and every command that
would change a PC is replaced by a recorder. The same run checks the scripts
with shellcheck, fetches Docker's real install script and runs it with
`--dry-run` in an Ubuntu container, and confirms with HEAD requests that every
download address resolves and belongs to Docker, NVIDIA, Microsoft or GitHub.
