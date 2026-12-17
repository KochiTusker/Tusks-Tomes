#!/bin/sh
# One command for every installer test. Needs Docker (for the Linux container)
# and, on Windows, PowerShell. Nothing is installed or changed on this computer:
# the shell tests run in throwaway containers against stubs.
#
#   sh docker/install/tests/run.sh             everything, including the internet checks
#   sh docker/install/tests/run.sh --offline   skip the URL check and Docker's real dry run
#
# Steps: 1 shellcheck, 2 the shell tests under dash, bash and bash 3.2 (the
# shell on a Mac), 3 the PowerShell tests (when PowerShell is here), 4 the
# URL and dry-run checks, 5 hygiene (line endings, no personal paths).
set -u
HERE=$(cd "$(dirname "$0")" && pwd)
INSTALL=$(dirname "$HERE")
DOCKER_DIR=$(dirname "$INSTALL")
# Docker Desktop on Windows needs a Windows path for the mount.
if command -v cygpath >/dev/null 2>&1; then MNT=$(cygpath -m "$DOCKER_DIR"); else MNT=$DOCKER_DIR; fi
export MSYS_NO_PATHCONV=1
OFFLINE=no
[ "${1:-}" = --offline ] && OFFLINE=yes
FAILED=""
step() { printf '\n=== %s\n' "$1"; }
bad() { FAILED="$FAILED
  $1"; }

command -v docker >/dev/null 2>&1 || { echo "Docker is needed to run these tests."; exit 2; }

step "1. shellcheck (koalaman/shellcheck:stable)"
if docker run --rm -v "$MNT:/mnt:ro" koalaman/shellcheck:stable -s sh \
  /mnt/install/preflight.sh /mnt/install/install.sh /mnt/install/tests/lib.sh \
  /mnt/install/tests/test-preflight.sh /mnt/install/tests/test-install.sh \
  /mnt/install/tests/run.sh /mnt/install/tests/test-linux-dryrun.sh /mnt/install/tests/check-urls.sh; then
  echo "  ok   - POSIX scripts are shellcheck-clean"
else
  bad "shellcheck (sh)"
fi
if docker run --rm -v "$MNT:/mnt:ro" koalaman/shellcheck:stable -s bash "/mnt/install/Install Tomes.command"; then
  echo "  ok   - Install Tomes.command is shellcheck-clean"
else
  bad "shellcheck (command)"
fi

step "2. shell tests: preflight and installer, with stubs"
docker run --rm -v "$MNT:/src:ro" ubuntu:24.04 sh -c '
  cd /src/install/tests || exit 1
  rc=0
  for sut in /usr/bin/dash /usr/bin/bash; do
    echo "--- scripts run by $sut"
    SUT=$sut sh test-preflight.sh || rc=1
    SUT=$sut sh test-install.sh || rc=1
  done
  exit $rc' || bad "shell tests (Ubuntu: dash, bash)"
echo "--- scripts run by bash 3.2 (what macOS ships)"
docker run --rm -v "$MNT:/src:ro" bash:3.2 bash -c '
  cd /src/install/tests || exit 1
  SUT=$(command -v bash); export SUT
  rc=0; sh test-preflight.sh || rc=1; sh test-install.sh || rc=1; exit $rc' || bad "shell tests (bash 3.2)"

step "3. PowerShell tests"
PS=
command -v powershell.exe >/dev/null 2>&1 && PS=powershell.exe
[ -z "$PS" ] && command -v pwsh >/dev/null 2>&1 && PS=pwsh
if [ -n "$PS" ]; then
  # Bypass applies to this one process; no policy on the computer is changed.
  WINTEST=$HERE/test-checks.ps1
  command -v cygpath >/dev/null 2>&1 && WINTEST=$(cygpath -w "$WINTEST")
  "$PS" -NoProfile -ExecutionPolicy Bypass -File "$WINTEST" || bad "PowerShell tests"
else
  echo "  skipped: no PowerShell on this computer"
fi

if [ "$OFFLINE" = no ]; then
  step "4a. every download and link resolves (HEAD only) and is Docker's, NVIDIA's, Microsoft's or GitHub's"
  docker run --rm -v "$MNT:/src:ro" ubuntu:24.04 sh -c \
    'apt-get update -qq >/dev/null && apt-get install -y -qq curl ca-certificates >/dev/null 2>&1; sh /src/install/tests/check-urls.sh' || bad "URL check"
  step "4b. Docker's real install script, dry run, in a throwaway Ubuntu container"
  docker run --rm -v "$MNT:/src:ro" ubuntu:24.04 sh /src/install/tests/test-linux-dryrun.sh || bad "Linux dry run"
fi

step "5. hygiene"
cd "$INSTALL" || exit 1
for f in *.bat; do
  if [ "$(tr -cd '\r' < "$f" | wc -c)" -gt 0 ]; then echo "  ok   - $f is CRLF"; else bad "$f is not CRLF"; fi
done
for f in *.sh "Install Tomes.command" tests/*.sh; do
  if [ "$(tr -cd '\r' < "$f" | wc -c)" -gt 0 ]; then bad "$f has CRLF"; else echo "  ok   - $f is LF"; fi
done
# Bracketed letters keep this line from matching its own patterns, and from
# tripping the release audit's personal-path check.
if grep -rnE 'C:\Users|D:[\/]Tomes|/hom[e]/[a-z]|/User[s]/[A-Za-z]' --include='*' . | grep -v 'tests/run.sh'; then
  bad "personal path found"
else
  echo "  ok   - no personal paths"
fi

echo
if [ -z "$FAILED" ]; then echo "ALL INSTALLER TESTS PASSED"; exit 0; fi
echo "FAILED:$FAILED"; exit 1
