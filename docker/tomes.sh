#!/usr/bin/env bash
# Tusk's Tomes (Docker) for macOS and Linux.
#
#   ./tomes.sh start          start Tomes and open it in your browser, signed in
#   ./tomes.sh stop           stop it (everything you made is kept)
#   ./tomes.sh update         get the newest version, then start it
#   ./tomes.sh logs           watch what it prints (Ctrl+C stops watching)
#   ./tomes.sh login-claude   set up Claude Code (downloaded from Anthropic) and sign it in
#   ./tomes.sh login-codex    sign the Docker version's Codex in
#   ./tomes.sh newest-claude  move Claude Code to Anthropic's newest version (kept until tested-claude)
#   ./tomes.sh tested-claude  go back to the Claude Code version Tomes was tested with
#   ./tomes.sh choose-vault   pick the folder of your Obsidian vault (or: choose-vault /path)
#   ./tomes.sh support        write one file about this install, to send when asking for help
#
# On a Mac, the .command files beside this script run these for you.
# It never deletes anything: your keys, library, recordings and logins live in
# Docker volumes that only you can remove. Written for bash 3.2, which is what
# macOS ships.

set -u
START_DIR=$(pwd)
cd "$(dirname "$0")" || exit 1
HERE=$(pwd)
OS=$(uname -s)

say()  { printf ' %s\n' "$*"; }
warn() { printf ' [note] %s\n' "$*"; }
die()  { printf ' [error] %s\n' "$*" >&2; exit 1; }

# ---- Settings: .env beside this file, overridden by the environment ----------
env_get() {
  [ -f .env ] || return 0
  sed -n "s/^[[:space:]]*$1[[:space:]]*=[[:space:]]*//p" .env | tail -n 1 \
    | sed -e '/^["'"'"']/!s/[[:space:]][[:space:]]*#.*$//' -e 's/[[:space:]]*$//' -e 's/^"\(.*\)"$/\1/' -e "s/^'\(.*\)'\$/\1/"
}
env_set() {
  if [ -f .env ] && grep -q "^[[:space:]]*$1[[:space:]]*=" .env; then
    tmp=$(mktemp) || die "Could not write .env."
    grep -v "^[[:space:]]*$1[[:space:]]*=" .env > "$tmp"
    cat "$tmp" > .env
    rm -f "$tmp"
  fi
  # An editor may have left the last line without its newline.
  if [ -s .env ] && [ -n "$(tail -c 1 .env)" ]; then echo >> .env; fi
  printf '%s=%s\n' "$1" "$2" >> .env
}
setting() { # name default -> environment, else .env, else default
  eval "v=\${$1:-}"
  [ -n "$v" ] || v=$(env_get "$1")
  [ -n "$v" ] || v=$2
  printf '%s' "$v"
}
# A folder setting as an absolute path; relative ones are relative to here,
# as Docker Compose reads them.
abs_dir() {
  case $1 in
    /*) printf '%s' "$1" ;;
    "~"/*) printf '%s' "$HOME${1#"~"}" ;;
    *) printf '%s' "$HERE/${1#./}" ;;
  esac
}

# ---- Docker ------------------------------------------------------------------
need_docker() {
  if [ "$(id -u)" = 0 ] && [ -n "${SUDO_USER:-}" ]; then
    die "Run this without sudo. It would make your data folder belong to root."
  fi
  # Docker Compose cannot use a folder whose path holds a % sign.
  case $HERE in *%*) die "The folder these files are in has a % sign in its path:
           $HERE
         Docker Compose cannot use a folder with a % in its path. Rename or move
         the folder, then run this again." ;; esac
  if ! command -v docker >/dev/null 2>&1; then
    if [ "$OS" = Darwin ]; then
      die "Docker Desktop is not installed. Get it from https://www.docker.com/products/docker-desktop/ then run this again."
    fi
    die "Docker is not installed. Install Docker Engine (https://docs.docker.com/engine/install/) or Docker Desktop, then run this again."
  fi
  docker compose version >/dev/null 2>&1 \
    || die "Docker Compose v2 is missing. Install the docker-compose-plugin package (or Docker Desktop), then run this again."
  # The compose files use `!reset`, which Compose understands from 2.24.
  cv=$(docker compose version --short 2>/dev/null | sed 's/^v//')
  cv_major=${cv%%.*}; cv_rest=${cv#*.}; cv_minor=${cv_rest%%.*}
  case $cv_major$cv_minor in *[!0-9]*|"") ;; *)
    if [ "$cv_major" -lt 2 ] || { [ "$cv_major" -eq 2 ] && [ "$cv_minor" -lt 24 ]; }; then
      die "Docker Compose $cv is too old; Tusk's Tomes needs 2.24 or newer. Update Docker (or the docker-compose-plugin package), then run this again."
    fi ;;
  esac

  info=$(docker info 2>&1) && return 0
  case $info in
    *"permission denied"*)
      die "Docker refused your user. Run: sudo usermod -aG docker \"\$USER\"   then log out and back in, and run this again." ;;
  esac
  say "Starting Docker..."
  if [ "$OS" = Darwin ]; then
    open -a Docker >/dev/null 2>&1 || die "Could not start Docker Desktop. Open it yourself, wait for it to say it is running, then run this again."
  elif command -v systemctl >/dev/null 2>&1 && systemctl --user list-unit-files docker-desktop.service >/dev/null 2>&1; then
    systemctl --user start docker-desktop >/dev/null 2>&1
  else
    die "Docker is not running. Start it with: sudo systemctl start docker   then run this again."
  fi
  waited=0
  until docker info >/dev/null 2>&1; do
    [ "$waited" -ge 120 ] && die "Docker did not start within two minutes. Start it yourself, then run this again."
    sleep 3; waited=$((waited + 3))
  done
}

# Linux without Docker Desktop shares the computer's network (see
# compose.linux-engine.yaml). Decided once and recorded, because the choice
# decides what saved API keys are sealed to.
network_mode() {
  mode=$(setting TOMES_NETWORK "")
  if [ -z "$mode" ]; then
    mode=bridge
    if [ "$OS" = Linux ]; then
      case $(docker info --format '{{.OperatingSystem}}' 2>/dev/null) in
        *"Docker Desktop"*) mode=bridge ;;
        *) mode=host ;;
      esac
    fi
    env_set TOMES_NETWORK "$mode"
  fi
  printf '%s' "$mode"
}

compose_files() {
  FILES="-f compose.yaml"
  if [ -f image/Dockerfile ] && [ -f ../package.json ]; then FILES="$FILES -f compose.build.yaml"; fi
  if [ "$(network_mode)" = host ]; then FILES="$FILES -f compose.linux-engine.yaml"; fi
}
# shellcheck disable=SC2086 # FILES is a list of -f flags without spaces.
dc() { docker compose $FILES "$@"; }

# ---- NVIDIA card (Linux only: Docker on a Mac has no GPU access) ----------------
cuda_ok() { # the driver supports CUDA 12.4, the version inside the image
  ver=$(nvidia-smi 2>/dev/null | sed -n 's/.*CUDA[A-Z ]*Version:[[:space:]]*\([0-9][0-9]*\)\.\([0-9][0-9]*\).*/\1 \2/p' | head -n 1)
  [ -n "$ver" ] || return 1
  major=${ver% *}; minor=${ver#* }
  [ "$major" -gt 12 ] || { [ "$major" -eq 12 ] && [ "$minor" -ge 4 ]; }
}
use_gpu() {
  [ "$OS" = Linux ] || return 1
  [ "$(setting TOMES_GPU auto)" = off ] && return 1
  command -v nvidia-smi >/dev/null 2>&1 && nvidia-smi >/dev/null 2>&1 || return 1
  if ! docker info --format '{{json .Runtimes}}' 2>/dev/null | grep -q nvidia; then
    warn "This computer has an NVIDIA card, but Docker cannot use it yet. Install the NVIDIA Container Toolkit (https://docs.nvidia.com/datacenter/cloud-native/container-toolkit/latest/install-guide.html) to transcribe on it. Transcription will run on the processor."
    return 1
  fi
  if ! cuda_ok; then
    warn "Your NVIDIA driver is too old for the transcription engine (it needs CUDA 12.4 or newer; see the CUDA version at the top of nvidia-smi). Install the latest NVIDIA driver to transcribe on the card (a recent driver also avoids other GPU problems). Until then transcription runs on the processor."
    return 1
  fi
  return 0
}

# ---- Folders -----------------------------------------------------------------
prepare_folders() {
  DATA=$(abs_dir "$(setting TOMES_DATA ./data)")
  for d in Sessions diagnose Tusks-Lore tusks-vault obsidian-vault; do
    mkdir -p "$DATA/$d" || die "Could not create $DATA/$d."
  done
  for name in TOMES_LORE_DIR TOMES_TUSKS_VAULT_DIR TOMES_OBSIDIAN_VAULT; do
    v=$(setting "$name" "")
    [ -z "$v" ] && continue
    [ -d "$(abs_dir "$v")" ] || die "$name in .env names a folder that does not exist: $v"
  done
}

# The folder on this computer behind a folder inside the container.
host_folder() {
  case $1 in
    /tomes/Tusks-Tomes/Sessions) printf '%s' "$DATA/Sessions" ;;
    /tomes/Tusks-Tomes/.diagnose) printf '%s' "$DATA/diagnose" ;;
    /tomes/Tusks-Lore) abs_dir "$(setting TOMES_LORE_DIR "$DATA/Tusks-Lore")" ;;
    /tomes/tusks-vault) abs_dir "$(setting TOMES_TUSKS_VAULT_DIR "$DATA/tusks-vault")" ;;
    /tomes/obsidian-vault) abs_dir "$(setting TOMES_OBSIDIAN_VAULT "$DATA/obsidian-vault")" ;;
    *) printf 'the Docker volume mounted at %s' "$1" ;;
  esac
}

# Can Tomes write where it must? On Linux a folder owned by another user ID,
# rootless Docker or SELinux can each stop it; this names the folder and the fix.
check_writable() {
  # An older image's gate has no such check, and would start a second Tomes.
  # (No pipe here: a pipe would report tr's exit status, not the check's.)
  if bad=$(dc exec -T tomes sh -c 'grep -q -- --check-writable /tomes/gate/gate.mjs && node /tomes/gate/gate.mjs --check-writable' 2>/dev/null); then
    return 0
  fi
  bad=$(printf '%s\n' "$bad" | tr -d '\r')
  [ -n "$bad" ] || return 0
  warn "Tusk's Tomes cannot save into:"
  printf '%s\n' "$bad" | while IFS= read -r d; do say "  $(host_folder "$d")"; done
  if [ "$OS" = Linux ]; then
    say "Tomes runs as user ID 1000 inside Docker. To let it write to a folder of yours, run:"
    say "  sudo setfacl -R -m u:1000:rwX -m d:u:1000:rwX \"<your folder>\""
    say "(rootless Docker and Podman are not supported.)"
  else
    say "Check that Docker Desktop may use this folder: Settings > Resources > File sharing."
  fi
  return 1
}

open_browser() {
  url=$1
  if [ -n "${TOMES_NO_BROWSER:-}" ]; then return 0; fi
  if [ "$OS" = Darwin ]; then open "$url" && return 0
  elif command -v xdg-open >/dev/null 2>&1 && { [ -n "${DISPLAY:-}" ] || [ -n "${WAYLAND_DISPLAY:-}" ]; }; then
    xdg-open "$url" >/dev/null 2>&1 & return 0
  fi
  say "Open this link in your browser to sign in (it works only on this computer):"
  say "  $url"
}

# Two copies of this folder share one Tomes (the compose project is named,
# not derived from the folder). Starting from a second copy would recreate
# the container on that copy's empty data folder, and sessions, lore and the
# vault link would seem to vanish. Stop instead, and name the other folder.
# Someone who set TOMES_DATA chose the folder on purpose, and a folder that is
# gone was moved or renamed: neither is stopped. Any doubt lets the start go on.
check_same_folder() {
  [ -z "$(setting TOMES_DATA "")" ] || return 0
  cid=$(dc ps -aq tomes 2>/dev/null | head -n 1)
  [ -n "$cid" ] || return 0
  theirs=$(docker inspect -f '{{range .Mounts}}{{if eq .Destination "/tomes/Tusks-Tomes/Sessions"}}{{.Source}}{{end}}{{end}}' "$cid" 2>/dev/null | tr -d '\r' | head -n 1)
  # Docker Desktop reports a folder of this computer under its own prefix.
  theirs=$(printf '%s' "$theirs" | sed -e 's#^/host_mnt##' -e 's#^/run/desktop/mnt/host##' -e 's#/*$##')
  case $theirs in /*/Sessions) ;; *) return 0 ;; esac
  [ -d "$theirs" ] || return 0
  [ "$(cd "$theirs" && pwd -P)" != "$(cd "$DATA/Sessions" && pwd -P)" ] || return 0
  die "Tusk's Tomes already keeps its data in another folder:
           ${theirs%/Sessions}
         Starting it from this folder would switch it to this folder's empty data,
         and your sessions and lore would seem to disappear. Start Tomes from the
         folder you used before. To use that data from here on purpose, set
         TOMES_DATA in this folder's .env to the folder above."
}

# ---- Commands ----------------------------------------------------------------
cmd_start() {
  need_docker
  compose_files
  prepare_folders
  check_same_folder
  port=$(setting TOMES_PORT 5180)

  say "Starting Tusk's Tomes (the first start downloads or builds it, which takes a while)..."
  if use_gpu; then
    if dc -f compose.gpu.yaml up -d; then
      say "[ok] Transcription will use the NVIDIA card."
    else
      warn "Docker could not use the NVIDIA card; starting without it. Transcription will run on the processor."
      dc up -d || die "Docker could not start Tusk's Tomes. The message above says why."
    fi
  else
    dc up -d || die "Docker could not start Tusk's Tomes. The message above says why."
  fi

  cid=$(dc ps -q tomes)
  [ -n "$cid" ] || die "The container did not start. Run ./tomes.sh logs to see why."
  waited=0
  until [ "$(docker inspect -f '{{.State.Health.Status}}' "$cid" 2>/dev/null)" = healthy ]; do
    [ "$waited" -ge 180 ] && die "Tusk's Tomes did not become ready. Run ./tomes.sh logs to see why."
    sleep 2; waited=$((waited + 2))
  done

  check_writable || warn "Tomes is running, but saving into the folders above will fail until that is fixed."

  # Tomes ships neither Claude Code nor Codex; each is downloaded from its
  # publisher at sign-in. After an update this puts the tested version back in
  # place for anyone already signed in.
  dc exec -T tomes sh -c 'if command -v tomes-fetch >/dev/null; then tomes-fetch refresh; fi' \
    || warn "Could not bring Claude Code or Codex up to date. Run its Login launcher to try again."

  token=$(dc exec -T tomes node /tomes/gate/gate.mjs --print-token 2>/dev/null | tr -d '\r\n')
  [ -n "$token" ] || die "Could not read the sign-in token. Run ./tomes.sh logs to see why."
  open_browser "http://localhost:$port/?tomes_token=$token"

  say ""
  say "READY - Tusk's Tomes is running at http://localhost:$port"
  say "It keeps running in Docker until you stop it, and starts again with Docker."
}

cmd_stop() {
  need_docker; compose_files
  dc stop || die "Docker could not stop Tusk's Tomes."
  say "Tusk's Tomes is stopped. Your keys, library, recordings and logins are kept."
}

# A copy built from source gets the newest source first: git pull in a clone.
# A ZIP download cannot update itself, so it says where to get the new one.
update_source() {
  root=$(dirname "$HERE")
  [ -d "$root/.git" ] || die "This folder was not downloaded with Git. Download the newest ZIP from the Tusk's Tomes page, unpack it over this folder (keep .env and data), then run update again."
  command -v git >/dev/null 2>&1 || die "Git is not installed, so Tomes cannot get its newest version. Install Git, or download the newest ZIP."
  changed=$(git -C "$root" status --porcelain --untracked-files=no 2>/dev/null)
  if [ -n "$changed" ]; then
    printf ' [error] These files that belong to Tomes have been edited, so nothing was updated:\n%s\n' "$changed"
    die "Copy out anything you want to keep, then undo those edits (git checkout -- .) and try again."
  fi
  say "Getting the newest Tusk's Tomes..."
  git -C "$root" pull --ff-only || die "The update did not complete. Nothing was changed."
}

cmd_update() {
  need_docker; compose_files
  case $FILES in
    *compose.build.yaml*) update_source && say "Building Tusk's Tomes from this folder's source..." && dc build --pull ;;
    *) say "Downloading the newest Tusk's Tomes..."; dc pull ;;
  esac || die "The update did not complete. Nothing was changed."
  cmd_start
}

cmd_logs() { need_docker; compose_files; dc logs -f --tail 200; }

cmd_login() { # cli
  need_docker; compose_files
  [ -n "$(dc ps -q tomes)" ] || die "Start Tusk's Tomes first."
  dc exec -T tomes sh -c 'command -v tomes-fetch' >/dev/null 2>&1 \
    || die "This copy of Tomes is older than its launchers. Run Update Tomes, then try again."
  # The first time, this downloads the tool from its publisher (Tomes ships
  # neither), then runs the publisher's own sign-in.
  dc exec -it -w /tmp tomes tomes-fetch login "$1" || die "The sign-in did not complete. Run it again when you are ready."
  say "Then press Check again in Tomes' Settings."
}

cmd_version() { # newest|tested cli
  need_docker; compose_files
  [ -n "$(dc ps -q tomes)" ] || die "Start Tusk's Tomes first."
  dc exec -T tomes tomes-fetch "$1" "$2" || die "Claude Code was not moved; the lines above say why. If this copy of Tomes is older than its launchers, run Update Tomes first."
}

# ---- Obsidian vault ------------------------------------------------------------
# Inside Docker Tomes cannot open a folder window, so the vault stays on this
# computer and is mounted from TOMES_OBSIDIAN_VAULT in .env.
pick_vault_folder() { # prints the chosen folder; prints nothing when cancelled
  if [ "$OS" = Darwin ] && command -v osascript >/dev/null 2>&1; then
    osascript -e 'POSIX path of (choose folder with prompt "Choose your Obsidian vault")' 2>/dev/null
  elif { [ -n "${DISPLAY:-}" ] || [ -n "${WAYLAND_DISPLAY:-}" ]; } && command -v zenity >/dev/null 2>&1; then
    zenity --file-selection --directory --title="Choose your Obsidian vault" 2>/dev/null
  elif { [ -n "${DISPLAY:-}" ] || [ -n "${WAYLAND_DISPLAY:-}" ]; } && command -v kdialog >/dev/null 2>&1; then
    kdialog --getexistingdirectory "$HOME" --title "Choose your Obsidian vault" 2>/dev/null
  else
    printf ' Type or paste the full path of your Obsidian vault folder, then press Enter.\n > ' >&2
    read -r typed || typed=
    printf '%s' "$typed"
  fi
}

cmd_choose_vault() { # [folder]
  chosen=${1:-}
  [ -n "$chosen" ] || chosen=$(pick_vault_folder)
  chosen=$(printf '%s' "$chosen" | sed -e 's/^[[:space:]]*//' -e 's/[[:space:]]*$//' -e 's/^"\(.*\)"$/\1/' -e "s/^'\(.*\)'\$/\1/")
  if [ -z "$chosen" ]; then say "Nothing changed."; return 0; fi
  case $chosen in
    "~") chosen=$HOME ;;
    "~"/*) chosen=$HOME${chosen#"~"} ;;
    /*) ;;
    *) chosen=$START_DIR/${chosen#./} ;;
  esac
  [ -d "$chosen" ] || die "That folder does not exist: $chosen"
  vault=$(cd "$chosen" && pwd) || die "Could not open that folder: $chosen"
  [ -d "$vault/.obsidian" ] || warn "This doesn't look like an Obsidian vault (no .obsidian folder) - using it anyway."
  case $vault in
    *" #"*) value="'$vault'" ;;
    *) value=$vault ;;
  esac
  env_set TOMES_OBSIDIAN_VAULT "$value"
  say "Your Obsidian vault is now: $vault"
  [ -z "${TOMES_OBSIDIAN_VAULT:-}" ] || warn "TOMES_OBSIDIAN_VAULT is also set in your environment and wins over .env; unset it."

  if docker info >/dev/null 2>&1; then
    compose_files
    if [ -n "$(dc ps -q tomes 2>/dev/null)" ]; then
      say "Restarting Tusk's Tomes so it can see the vault..."
      cmd_start
    else
      say "Start Tusk's Tomes to use it."
    fi
  else
    say "Start Tusk's Tomes to use it."
  fi
  say ""
  say "In Tomes: Tome of Lore > Lore source > Obsidian Vault Lore > Browse... (or type /tomes/obsidian-vault) > Save."
}

# ---- Support bundle --------------------------------------------------------------
# One text file that says enough about this install for a problem to be
# reproduced on another computer. It can be made when Docker is stopped or
# Tomes will not start, which is when it is needed, so no step may end it.
# It asks Docker for named facts only (`docker info` whole carries the
# computer's name), lists the settings in .env by name without their values,
# and everything written goes through scrub.

# Make a string safe to use as a sed pattern with # as the delimiter.
sed_literal() { printf '%s' "$1" | sed 's/[][\\.*^$#]/\\&/g'; }

# Take out what should not leave the computer: this folder and the home
# folder (both carry the user's name), any other user's folder, sign-in
# tokens, API keys and e-mail addresses. The [U] and [h] match only those
# letters; written so, the release audit, which looks in every file for a
# home folder's path, does not take these two patterns for one.
scrub() {
  sed -e "s#$(sed_literal "$HERE")#<this folder>#g" \
      -e "s#$(sed_literal "$HOME")#<home>#g" \
      -e 's#/[U]sers/[^/[:space:]"]*#/Users/<you>#g' \
      -e 's#/[h]ome/[^/[:space:]"]*#/home/<you>#g' \
      -e 's#\([A-Za-z]:[\\/]Users[\\/]\)[^\\/[:space:]"]*#\1<you>#g' \
      -e 's/\(tomes_token=\)[A-Za-z0-9_-]*/\1<removed>/g' \
      -e 's/\(tomes_gate[_0-9]*=\)[A-Za-z0-9_-]*/\1<removed>/g' \
      -e 's/sk-[A-Za-z0-9_-]\{16,\}/<key removed>/g' \
      -e 's/AIza[A-Za-z0-9_-]\{20,\}/<key removed>/g' \
      -e 's/[A-Za-z0-9._%+-]\{1,\}@[A-Za-z0-9.-]\{1,\}\.[A-Za-z]\{2,\}/<e-mail removed>/g'
}

section() { printf '\n==== %s ====\n' "$1"; }
# One fact: what the command prints, or that it could not be read.
fact() { # label command...
  label=$1; shift
  if out=$("$@" 2>/dev/null) && [ -n "$out" ]; then printf '%s: %s\n' "$label" "$out"
  else printf '%s: (not available)\n' "$label"; fi
}
# Compose for reading only. The project is named in compose.yaml, so this
# finds Tomes whichever files started it, and it writes nothing to .env.
sdc() { docker compose -f compose.yaml "$@"; }

support_report() {
  echo "Tusk's Tomes (Docker): support bundle"
  echo "Made $(date -u '+%Y-%m-%d %H:%M') UTC by tomes.sh"
  echo "Folder names, sign-in tokens, API keys and e-mail addresses were taken out."
  echo "Read it before you send it: the log may name your sessions and files."

  section "This computer"
  fact "System" uname -srm
  if command -v nvidia-smi >/dev/null 2>&1; then
    fact "NVIDIA card (name, driver, memory)" nvidia-smi --query-gpu=name,driver_version,memory.total --format=csv,noheader
  else
    echo "NVIDIA card: none found"
  fi

  section "Docker"
  if ! command -v docker >/dev/null 2>&1; then
    echo "Docker: not installed, or not on the PATH"
    return 0
  fi
  fact "Client" docker version --format '{{.Client.Version}}'
  fact "Engine" docker version --format '{{.Server.Version}}'
  fact "Compose" docker compose version --short
  fact "Runs on" docker info --format '{{.OperatingSystem}}, {{.OSType}}/{{.Architecture}}, {{.NCPU}} processors, {{.MemTotal}} bytes of memory'

  section "Settings"
  echo "Port: $(setting TOMES_PORT 5180)"
  echo "Network: $(setting TOMES_NETWORK '(not chosen yet)')"
  echo "Graphics card: $(setting TOMES_GPU auto)"
  if [ -f .env ]; then
    echo "Named in .env (values left out): $(sed -n 's/^[[:space:]]*\([A-Za-z_][A-Za-z0-9_]*\)[[:space:]]*=.*/\1/p' .env | sort -u | tr '\n' ' ')"
  else
    echo "There is no .env file."
  fi

  section "Tusk's Tomes"
  cid=$(sdc ps -aq tomes 2>/dev/null | head -n 1)
  if [ -z "$cid" ]; then
    echo "No Tomes container: it has not been started, or Docker is not running."
    return 0
  fi
  fact "Image" docker inspect -f '{{.Config.Image}}' "$cid"
  fact "Image id" docker inspect -f '{{.Image}}' "$cid"
  fact "Image built" docker image inspect -f '{{.Created}}' "$(docker inspect -f '{{.Image}}' "$cid" 2>/dev/null)"
  fact "State" docker inspect -f '{{.State.Status}}, health {{if .State.Health}}{{.State.Health.Status}}{{else}}none{{end}}, restarted {{.RestartCount}} times, started {{.State.StartedAt}}' "$cid"
  fact "Tomes version" sdc exec -T tomes node -p 'require("/tomes/Tusks-Tomes/package.json").version'
  fact "Tomes build" sdc exec -T tomes cat /tomes/build.json
  fact "Claude Code" sdc exec -T tomes tomes-fetch status claude
  fact "Codex" sdc exec -T tomes tomes-fetch status codex

  section "What Tomes printed (the last 300 lines)"
  sdc logs --no-color --tail 300 2>&1 || echo "(not available)"

  section "The app's latest diagnosis"
  latest=$(abs_dir "$(setting TOMES_DATA ./data)")/diagnose/latest.md
  if [ -f "$latest" ]; then cat "$latest"
  else echo "None yet. To add one: in Tomes, open Diagnostics and make a diagnosis bundle, then run this again."; fi
}

cmd_support() {
  file=tomes-support-$(date '+%Y%m%d-%H%M%S').txt
  say "Gathering what describes this install..."
  support_report 2>&1 | tr -d '\r' | scrub > "$file" || die "Could not write $file in this folder."
  say "Wrote $file, beside the launchers."
  say "It holds Docker's and Tomes' versions, your settings' names, the last lines Tomes"
  say "printed and the app's latest diagnosis. Folder names, sign-in tokens, API keys and"
  say "e-mail addresses were taken out. Read it before you send it."
}

case ${1:-start} in
  start) cmd_start ;;
  stop) cmd_stop ;;
  update) cmd_update ;;
  logs) cmd_logs ;;
  login-claude) cmd_login claude ;;
  login-codex) cmd_login codex ;;
  newest-claude) cmd_version newest claude ;;
  tested-claude) cmd_version tested claude ;;
  choose-vault) cmd_choose_vault "${2:-}" ;;
  support) cmd_support ;;
  *) sed -n '3,14p' "$HERE/${0##*/}" | sed 's/^# \{0,1\}//'; exit 2 ;;
esac
