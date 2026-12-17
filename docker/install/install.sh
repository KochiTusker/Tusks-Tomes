#!/bin/sh
# Tusk's Tomes (Docker): install what is missing, then start Tomes.
# For macOS and Linux. On a Mac, "Install Tomes.command" runs this for you.
#
#   sh install.sh           check everything, install what is missing (after you
#                           type yes), then start Tomes
#   sh install.sh --check   only check and print the report; changes nothing
#
# Order, always: 1. every check, 2. the report, 3. only then, and only after you
# type "yes" to a prompt naming what is installed and from where, the install.
# Docker is downloaded from Docker's own servers at this moment, never shipped
# in this folder. The password prompt is your computer's own.
# POSIX sh; also runs under bash 3.2 (macOS).

# shellcheck disable=SC2154 # the S_<id> results are set by preflight.sh
set -u
TOMES_INSTALL_DIR=$(cd "$(dirname "$0")" && pwd)
export TOMES_INSTALL_DIR
# shellcheck disable=SC2034 # read by preflight.sh
TOMES_PREFLIGHT_LIB=1
# shellcheck disable=SC1091 source=preflight.sh
. "$TOMES_INSTALL_DIR/preflight.sh"

say() { printf ' %s\n' "$*"; }
die() { printf ' [error] %s\n' "$*" >&2; exit 1; }

# The only way anything is installed: the word "yes", typed by the person.
confirm_yes() {
  printf ' Type yes to go ahead (anything else cancels): '
  ans=
  read -r ans || ans=
  case $(printf '%s' "$ans" | tr '[:upper:]' '[:lower:]') in yes) return 0 ;; esac
  return 1
}

case ${1:-} in
  --check) run_preflight; exit $? ;;
  "") ;;
  *) sed -n '3,8p' "$0" | sed 's/^# \{0,1\}//'; exit 2 ;;
esac

if [ "$(id -u)" = 0 ]; then
  die "Run this as your normal user, not root or with sudo. It asks for your password itself when it needs it."
fi

ME=${USER:-$(id -un)}
LAUNCHER=${TOMES_LAUNCHER:-$TOMES_INSTALL_DIR/../tomes.sh}
CLEANUP_DIR=
cleanup() {
  if [ -n "$CLEANUP_DIR" ]; then
    [ -n "${MOUNT:-}" ] && hdiutil detach "$MOUNT" -quiet >/dev/null 2>&1
    rm -rf "$CLEANUP_DIR"
  fi
}
trap cleanup EXIT

# ---- 1 and 2: every check, one report, nothing changed ----------------------
run_preflight
rc=$?
echo

# Problems that no install can get past.
blocked=
for id in os arch disk sudo docker_net; do
  eval "st=\${S_$id:-ok}"
  [ "$st" = problem ] && blocked="$blocked $id"
done
if [ -n "$blocked" ] && { [ "$S_docker" = missing ] || [ "$S_compose" = missing ]; }; then
  say "Nothing was installed. Fix the PROBLEM lines above (each has its fix), then run this again."
  exit 2
fi

DO_DOCKER=no
DO_GROUP=no
{ [ "$S_docker" = missing ] || [ "$S_compose" = missing ]; } && DO_DOCKER=yes
if [ "$OS" = Linux ]; then
  { [ "$DO_DOCKER" = yes ] || [ "${S_docker_group:-ok}" = missing ]; } && DO_GROUP=yes
fi

# ---- 3: install, only what is missing -----------------------------------------
NEED_SG=no
install_linux() {
  command -v sudo >/dev/null 2>&1 || die "sudo is needed to install Docker."
  CLEANUP_DIR=$(mktemp -d) || die "Could not make a temporary folder."
  if [ "$DO_DOCKER" = yes ]; then
    script=$CLEANUP_DIR/get-docker.sh
    say "Downloading Docker's install script from $(pf_conf URL_LINUX_SCRIPT) ..."
    curl -fsSL "$(pf_conf URL_LINUX_SCRIPT)" -o "$script" || die "Could not download Docker's install script."
    sum=$(sha256sum "$script" 2>/dev/null | cut -d' ' -f1)
    echo
    say "WHAT WILL BE INSTALLED"
    say "  Docker Engine and the Docker Compose plugin, from Docker's own packages, using"
    say "  Docker's convenience script (saved at $script"
    if [ -n "$sum" ]; then say "  sha256 $sum)."; else say "  )."; fi
    say "  The script installs packages with your system's package manager and asks for"
    say "  your password through sudo. Docker Engine is open source (Apache 2.0):"
    say "  https://github.com/moby/moby/blob/master/LICENSE"
    [ "$DO_GROUP" = yes ] && say "  Then it adds you ($ME) to the docker group, so Docker works without sudo."
    echo
    say "Type view to read the script, dry to see what it would do without doing it,"
    say "yes to install, or anything else to cancel."
    while :; do
      printf ' > '
      ans=
      read -r ans || ans=
      case $(printf '%s' "$ans" | tr '[:upper:]' '[:lower:]') in
        view) "${PAGER:-more}" "$script" ;;
        dry) sudo sh "$script" --dry-run ;;
        yes) break ;;
        *) say "Cancelled. Nothing was installed."; exit 1 ;;
      esac
    done
    sudo sh "$script" || die "Docker's install script failed. The message above says why."
    if [ -d "${TOMES_PF_SYSTEMD_DIR:-/run/systemd/system}" ]; then
      sudo systemctl enable --now docker || say "[note] Could not start Docker with systemd; start it yourself."
    fi
  else
    say "WHAT WILL BE CHANGED"
    say "  Add you ($ME) to the docker group (sudo usermod -aG docker $ME)."
    confirm_yes || { say "Cancelled. Nothing was changed."; exit 1; }
  fi
  if [ "$DO_GROUP" = yes ]; then
    sudo usermod -aG docker "$ME" || die "Could not add you to the docker group."
    NEED_SG=yes
    say "You were added to the docker group. It applies to a new login; this window"
    say "continues with it now, and a log out and in makes it permanent."
  fi
}

install_macos() {
  if [ "$APPLE_SILICON" = yes ]; then url=$(pf_conf URL_MAC_ARM64); else url=$(pf_conf URL_MAC_AMD64); fi
  CLEANUP_DIR=$(mktemp -d) || die "Could not make a temporary folder."
  echo
  say "WHAT WILL BE INSTALLED"
  say "  Docker Desktop, about 600 MB, downloaded now from Docker's own server:"
  say "  $url"
  say "  It is checked for Docker's signature, copied to /Applications by Docker's"
  say "  own installer (macOS asks for your password), and then opened."
  say "  Docker Desktop is free for personal use, education, non-commercial open source"
  say "  and small businesses; larger companies need a paid plan. Its terms, the"
  say "  Docker Subscription Service Agreement, are here:"
  say "  $(pf_conf URL_TERMS)"
  say "  Typing yes means you have read and accept them (the installer is told so)."
  echo
  confirm_yes || { say "Cancelled. Nothing was installed."; exit 1; }
  say "Downloading Docker Desktop..."
  curl -fL --progress-bar -o "$CLEANUP_DIR/Docker.dmg" "$url" || die "The download failed. Check your connection and run this again."
  MOUNT=$CLEANUP_DIR/mnt
  mkdir -p "$MOUNT"
  hdiutil attach -nobrowse -readonly -mountpoint "$MOUNT" -quiet "$CLEANUP_DIR/Docker.dmg" || die "Could not open the downloaded disk image."
  app=$MOUNT/Docker.app
  codesign --verify --deep --strict "$app" >/dev/null 2>&1 || die "The download is not correctly signed, so it was not installed."
  codesign -dvv "$app" 2>&1 | grep -q 'Authority=Developer ID Application: Docker Inc' \
    || die "The download is not signed by Docker Inc, so it was not installed."
  say "Installing (your Mac asks for your password; this takes a few minutes)..."
  sudo "$app/Contents/MacOS/install" --accept-license --user="$(id -un)" || die "Docker's installer failed. The message above says why."
  hdiutil detach "$MOUNT" -quiet >/dev/null 2>&1
  MOUNT=
  say "Opening Docker Desktop. Wait for it to say it is running; it may ask you to"
  say "sign in, which you can skip. This can take a minute or two."
  open -a Docker >/dev/null 2>&1 || say "[note] Open Docker Desktop yourself from Applications."
  waited=0
  until docker info >/dev/null 2>&1; do
    [ "$waited" -ge 300 ] && break
    sleep 3; waited=$((waited + 3))
  done
}

if [ "$DO_DOCKER" = yes ] || [ "$DO_GROUP" = yes ]; then
  case $OS in
    Linux) install_linux ;;
    Darwin) install_macos ;;
    *) die "This installer is for macOS and Linux." ;;
  esac
else
  say "Everything Tomes needs is already installed."
fi

# NVIDIA steps are printed, never run: they change Docker's configuration.
if [ "${S_gpu:-}" = ok ] && [ "${S_toolkit:-ok}" != ok ] && [ "$OS" = Linux ]; then
  echo
  say "OPTIONAL: transcribe on your NVIDIA card. This needs the NVIDIA Container Toolkit."
  say "Follow NVIDIA's steps for your distribution:"
  say "  $(pf_conf URL_NVIDIA_TOOLKIT)"
  say "They end with:"
  say "  sudo nvidia-ctk runtime configure --runtime=docker"
  say "  sudo systemctl restart docker"
  say "Without it Tomes still works; transcription runs on the processor."
fi

# ---- Confirm, then hand over to the launcher ----------------------------------
echo
say "Checking again..."
if [ "$NEED_SG" = yes ] && command -v sg >/dev/null 2>&1; then
  sg docker -c "TOMES_INSTALL_DIR='$TOMES_INSTALL_DIR' sh '$TOMES_INSTALL_DIR/preflight.sh'"
else
  run_preflight
fi
rc=$?
if [ "$rc" -ne 0 ]; then
  echo
  say "Not everything is ready yet; the lines above say what is left (log out and in if you"
  say "were just added to the docker group). Run this again afterwards. Tomes was not started."
  exit "$rc"
fi

echo
say "All checks passed. Starting Tusk's Tomes..."
if [ "$NEED_SG" = yes ] && command -v sg >/dev/null 2>&1; then
  exec sg docker -c "bash '$LAUNCHER' start"
fi
exec bash "$LAUNCHER" start
