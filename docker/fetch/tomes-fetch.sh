#!/bin/sh
# Tools Tusk's Tomes uses and does not ship.
#
# Claude Code and Codex each serve only the people who sign in to them, so the
# image carries neither (Anthropic's terms also forbid shipping Claude Code).
# This script downloads the official, unmodified package from its publisher
# into the user's own storage, the tomes-home volume, when they sign in, and
# then hands over to the publisher's own sign-in. Tomes never sees or stores
# a login.
#
#   tomes-fetch login <tool>                   install, then sign in unless already signed in
#   tomes-fetch install <tool>                 install the tested version, or move to it
#   tomes-fetch install <tool> --if-signed-in  the same, but only for someone already signed in
#   tomes-fetch refresh                        `install --if-signed-in` for every tool (the start
#                                              launchers run this, so an update keeps each tool working)
#   tomes-fetch status <tool>                  the installed version and the sign-in state
#   tomes-fetch newest <tool>                  move to the publisher's newest version, by choice
#   tomes-fetch tested <tool>                  go back to the tested version
#
# <tool> is claude or codex. Each tool's version is set in the Dockerfile, so
# every user runs the version the image was tested with, unless they ask for
# the newest. That choice is kept (a file in the volume) and survives restarts
# and updates, until the tested version passes it: then the tested one wins.
#
# A tool is on PATH only once someone has asked for it. Tomes offers a
# provider as soon as its program is found, so a tool nobody signed in to must
# not be found.

set -eu

# HOME is the tomes-home volume (the Dockerfile sets it).
PREFIX=$HOME/.tomes-cli                  # its bin/ is first on PATH (Dockerfile)

# ---- The table: one row per tool ---------------------------------------------
TOOLS="claude codex"

tool() { # name -> the row's fields
  case $1 in
    claude)
      NAME="Claude Code"; PUBLISHER=Anthropic
      PACKAGE=@anthropic-ai/claude-code
      WANT=${TOMES_CLAUDE_CODE_VERSION:?TOMES_CLAUDE_CODE_VERSION is not set}
      CREDENTIALS=$HOME/.claude/.credentials.json ;;
    codex)
      NAME=Codex; PUBLISHER=OpenAI
      PACKAGE=@openai/codex
      WANT=${TOMES_CODEX_VERSION:?TOMES_CODEX_VERSION is not set}
      CREDENTIALS=$HOME/.codex/auth.json ;;
    *)
      echo " [error] Unknown tool: ${1:-(none)}. Known tools: $TOOLS." >&2
      exit 2 ;;
  esac
  TOOL=$1
  PROGRAM=$PREFIX/bin/$1
  CHOSEN=$PREFIX/$1.newest              # present: the user chose the newest version
}

# Each tool's own words for "am I signed in", "sign in" and "show who I am".
signed_in_claude() { (cd /tmp && "$PROGRAM" auth status 2>/dev/null) | grep -q '"loggedIn": *true'; }
sign_in_claude() {
  echo " Claude Code will print a link. Open it in your browser, approve the"
  echo " sign-in, then paste the code it shows you back into this window."
  echo
  (cd /tmp && "$PROGRAM" auth login)
}
show_claude() { (cd /tmp && "$PROGRAM" auth status); }

signed_in_codex() { (cd /tmp && "$PROGRAM" login status >/dev/null 2>&1); }
sign_in_codex() {
  echo " Codex will print a link and a short code. Open the link in your"
  echo " browser, enter the code, and approve the sign-in."
  echo
  (cd /tmp && "$PROGRAM" login --device-auth)
}
show_codex() { (cd /tmp && "$PROGRAM" login status); }

# ---- The same for every tool -------------------------------------------------
installed_version() {
  [ -x "$PROGRAM" ] || return 0
  "$PROGRAM" --version 2>/dev/null | sed -n 's/^[^0-9]*\([0-9][0-9.]*\).*/\1/p' | head -n 1
}

signed_in() {
  [ -x "$PROGRAM" ] || return 1
  "signed_in_$TOOL"
}

# Is version $1 older than version $2? (dotted numbers)
older() {
  [ "$1" != "$2" ] && [ "$(printf '%s\n%s\n' "$1" "$2" | sort -t. -k1,1n -k2,2n -k3,3n -k4,4n | head -n 1)" = "$1" ]
}

install() {
  have=$(installed_version)
  if [ -f "$CHOSEN" ] && [ -n "$have" ] && ! older "$have" "$WANT"; then
    echo " $NAME $have is installed (you chose the newest; tested: $WANT)."
    return 0
  fi
  # The choice goes only once the tested version is in, so a failed
  # download leaves both the install and the choice as they were.
  install_version "$WANT" && rm -f "$CHOSEN"
}

# Install exactly version $1 from the publisher. Both tools' downloads go to one
# place, so they take turns: two people pressing Sign in must not make npm
# write over itself.
install_version() {
  if ! command -v flock >/dev/null 2>&1; then
    install_now "$1"
    return
  fi
  mkdir -p "$PREFIX"
  (
    if ! flock -n 9; then
      echo " Downloading $NAME once another download has finished..."
      flock 9
    fi
    install_now "$1"
  ) 9>"$PREFIX/.lock"
}

install_now() {
  want=$1
  have=$(installed_version)
  if [ "$have" = "$want" ]; then
    echo " $NAME $want is installed."
    return 0
  fi
  if [ -n "$have" ]; then
    echo " Moving $NAME from $have to $want, downloaded from $PUBLISHER..."
  else
    echo " Downloading $NAME $want from $PUBLISHER. This happens once and takes a minute or two..."
  fi
  # npm's own output goes to a log that is shown only when something fails.
  log=$(mktemp)
  if ! npm install --global --prefix "$PREFIX" --no-audit --no-fund --no-update-notifier \
      --fetch-retries=1 --fetch-timeout=30000 \
      "$PACKAGE@$want" >"$log" 2>&1; then
    if grep -qE 'EAI_AGAIN|ENOTFOUND|ETIMEDOUT|ECONNREFUSED|ECONNRESET|network' "$log"; then
      echo " [error] Could not reach the download server (registry.npmjs.org) for $NAME." >&2
      echo "         Check the internet connection, then try again. Nothing was changed." >&2
    else
      echo " [error] $NAME did not install. npm said:" >&2
      grep -E 'npm (ERR|error)' "$log" | tail -n 5 >&2
    fi
    rm -f "$log"
    return 1
  fi
  rm -f "$log"
  npm cache clean --force >/dev/null 2>&1 || true
  if [ "$(installed_version)" != "$want" ]; then
    echo " [error] $NAME did not install correctly. Check the internet connection and try again." >&2
    return 1
  fi
  echo " $NAME $want is installed."
}

# Move to the publisher's newest version, and remember that the user chose it.
newest() {
  latest=$(npm view "$PACKAGE" version --no-update-notifier 2>/dev/null | tail -n 1)
  if [ -z "$latest" ]; then
    echo " [error] Could not ask $PUBLISHER's download server (registry.npmjs.org) for the newest $NAME." >&2
    echo "         Check the internet connection, then try again. Nothing was changed." >&2
    return 1
  fi
  if older "$latest" "$WANT"; then latest=$WANT; fi
  install_version "$latest" || return 1
  mkdir -p "$PREFIX"
  echo "$latest" >"$CHOSEN"
  echo " $NAME stays on $latest until you run 'tested', or until Tomes tests a newer one."
}

install_if_signed_in() {
  [ -s "$CREDENTIALS" ] || return 0   # nobody has signed in here: the tool waits until they choose to
  install
}

case ${1:-} in
  install)
    tool "${2:-}"
    if [ "${3:-}" = --if-signed-in ]; then install_if_signed_in; else install; fi
    ;;
  refresh)
    failed=0
    for name in $TOOLS; do
      tool "$name"
      install_if_signed_in || failed=1
    done
    exit "$failed"
    ;;
  login)
    tool "${2:-}"
    install
    if signed_in; then
      echo " Already signed in to $NAME:"
    else
      echo
      "sign_in_$TOOL"
    fi
    "show_$TOOL"
    ;;
  newest)
    tool "${2:-}"
    newest
    ;;
  tested)
    tool "${2:-}"
    install_version "$WANT" && rm -f "$CHOSEN"
    ;;
  status)
    tool "${2:-}"
    chosen=""; [ -f "$CHOSEN" ] && chosen="  (newest, by your choice)"
    echo " installed: $(installed_version || true)  tested: $WANT$chosen"
    if signed_in; then echo " signed in: yes"; else echo " signed in: no"; fi
    ;;
  *)
    sed -n '11,19p' "$0" | sed 's/^# \{0,1\}//'
    exit 2
    ;;
esac
