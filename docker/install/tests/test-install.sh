#!/bin/sh
# shellcheck disable=SC2016,SC2015,SC2034,SC2154,SC1090,SC1091,SC2086 # stubs are single-quoted on purpose
# install.sh: nothing is installed without a typed "yes", nothing is installed
# when a check has a problem, only what is missing is installed, and the
# launcher starts only after a clean second check. All stubs; nothing real runs.
. "$(dirname "$0")/lib.sh"

echo "install.sh"
inst() { # stdin text, then VAR=val args
  ans=$1; shift
  printf '%s' "$ans" | runw TOMES_LAUNCHER="$W/kit/tomes.sh" "$@" sh "$W/kit/install/install.sh" 2>&1
}
log() { cat "$W/log"; }

# ---- Linux, Docker missing ------------------------------------------------------
new_world
out=$(inst "no
"); rc=$?
eq "answer no: exit 1" "$rc" 1
has "the report comes first" "$out" "[MISSING] Docker: not installed"
has "the prompt names the source" "$out" "https://get.docker.com"
has "the prompt names the licence" "$out" "https://github.com/moby/moby/blob/master/LICENSE"
has "answer no: cancelled" "$out" "Cancelled. Nothing was installed."
hasnt "answer no: Docker's script never ran" "$(log)" "RAN"
hasnt "answer no: no sudo" "$(log)" "sudo"
hasnt "answer no: no launcher" "$(log)" "LAUNCHER"

for a in "y" "yes please" "Y" "ok" ""; do
  new_world
  out=$(inst "$a
"); rc=$?
  hasnt "answer '$a' does not install" "$(log)" "RAN"
done
new_world
out=$(inst ""); rc=$?
hasnt "EOF on input does not install" "$(log)" "RAN"
eq "EOF on input: exit 1" "$rc" 1

new_world
out=$(inst "dry
no
")
has "dry runs the script with --dry-run" "$(log)" "sudo sh $W/tmp/"
has "dry: dry-run flag passed" "$(log)" "RAN get-docker.sh --dry-run"
hasnt "dry then no: no real install" "$(log)" "RAN get-docker.sh
"
hasnt "dry then no: nothing but dry" "$(log | grep RAN | grep -v -- --dry-run)" "RAN"
hasnt "dry then no: no usermod" "$(log)" "usermod"

new_world
out=$(inst "yes
"); rc=$?
eq "yes: exit 0 through to the launcher" "$rc" 0
has "yes: the script ran" "$(log)" "RAN get-docker.sh"
has "yes: through sudo" "$(log)" "sudo sh $W/tmp/"
has "yes: user added to the docker group" "$(log)" "usermod -aG docker me"
has "yes: Docker enabled with systemd" "$(log)" "systemctl enable --now docker"
has "yes: second report is printed" "$out" "Checking again..."
has "yes: group applied through sg" "$(log)" "sg docker -c"
has "yes: launcher started last" "$(log)" "LAUNCHER start"
has "yes: tells about re-login" "$out" "log out and in"
hasnt "yes: no --accept flag exists for the Linux script" "$(log)" "accept"
case $(log | tail -n 1) in LAUNCHER*) pass "launcher is the very last step" ;; *) fail "launcher is the very last step" "$(log)" ;; esac

new_world
out=$(inst "YES
")
has "YES in capitals also works" "$(log)" "RAN get-docker.sh"

# ---- blockers -----------------------------------------------------------------------
new_world
out=$(inst "yes
" STUB_FREE_KB=1048576); rc=$?
eq "low disk, Docker missing: exit 2" "$rc" 2
has "low disk: says nothing was installed" "$out" "Nothing was installed."
hasnt "low disk: never prompted" "$out" "WHAT WILL BE INSTALLED"
hasnt "low disk: no install" "$(log)" "RAN"
new_world
out=$(inst "yes
" STUB_HTTP=000); rc=$?
eq "no internet, Docker missing: exit 2" "$rc" 2
hasnt "no internet: no install" "$(log)" "RAN"
new_world
out=$(inst "yes
" STUB_UID=0); rc=$?
eq "run as root: refused" "$rc" 1
has "root: tells why" "$out" "not root"
new_world; printf 'ID=arch\nPRETTY_NAME="Arch Linux"\n' > "$W/os-release"
out=$(inst "yes
"); rc=$?
eq "unsupported distro: exit 2" "$rc" 2
hasnt "unsupported distro: no install" "$(log)" "RAN"

# ---- nothing missing --------------------------------------------------------------------
new_world; with_docker
out=$(inst ""); rc=$?
eq "everything present: exit 0" "$rc" 0
has "everything present: says so" "$out" "Everything Tomes needs is already installed."
has "everything present: launcher started" "$(log)" "LAUNCHER start"
hasnt "everything present: no sudo, no prompt" "$(log)" "sudo"
hasnt "everything present: no prompt text" "$out" "WHAT WILL BE"

# a problem that is not an install problem: the launcher is not started
new_world; with_docker
out=$(inst "" DOCKER_COMPOSE=2.1.0); rc=$?
eq "old compose: exit 2" "$rc" 2
hasnt "old compose: launcher not started" "$(log)" "LAUNCHER"
new_world; with_docker
out=$(inst "" SS_BUSY_PORT=5180); rc=$?
eq "port busy: exit 2" "$rc" 2
hasnt "port busy: launcher not started" "$(log)" "LAUNCHER"

# ---- docker group only ----------------------------------------------------------------------
new_world; with_docker
out=$(inst "no
" DOCKER_STATE=denied); rc=$?
has "group only: prompt names the change" "$out" "Add you (me) to the docker group"
hasnt "group only: no Docker download" "$(log)" "get.docker.com"
eq "group only, no: exit 1" "$rc" 1
hasnt "group only, no: nothing changed" "$(log)" "usermod"
new_world; with_docker
out=$(inst "yes
" DOCKER_STATE=denied); rc=$?
has "group only, yes: usermod" "$(log)" "usermod -aG docker me"
hasnt "group only, yes: Docker script not run" "$(log)" "RAN"
has "group only, yes: launcher through sg" "$(log)" "sg docker -c"

# ---- NVIDIA steps are printed, never run --------------------------------------------------------
new_world; with_docker; with_gpu "CUDA Version: 12.8"
out=$(inst "" DOCKER_RUNTIMES=runc); rc=$?
has "NVIDIA toolkit: steps printed" "$out" "nvidia-ctk runtime configure --runtime=docker"
has "NVIDIA toolkit: links NVIDIA's guide" "$out" "docs.nvidia.com"
hasnt "NVIDIA toolkit: never run" "$(log)" "nvidia-ctk"

# ---- --check ----------------------------------------------------------------------------------------
new_world
out=$(printf 'yes
' | runw "TOMES_LAUNCHER=$W/kit/tomes.sh" sh "$W/kit/install/install.sh" --check 2>&1); rc=$?
eq "--check on a PC without Docker: exit 1" "$rc" 1
hasnt "--check: no prompt" "$out" "WHAT WILL BE"
hasnt "--check: nothing ran" "$(log)" "RAN"
hasnt "--check: no sudo" "$(log)" "sudo"

# ---- macOS -----------------------------------------------------------------------------------------------
new_mac() {
  new_world
  stub sw_vers 'echo "15.1"'
  stub sysctl 'case $2 in hw.memsize) echo 17179869184;; hw.optional.arm64) echo "${STUB_ARM64:-1}";; esac'
  stub lsof 'exit 1'
  stub hdiutil 'echo "hdiutil $*" >> "$STUB_LOG"
case $1 in attach)
  while [ $# -gt 0 ]; do [ "$1" = -mountpoint ] && mp=$2; shift; done
  mkdir -p "$mp/Docker.app/Contents/MacOS"
  printf "#!/bin/sh\necho \"INSTALLER \$*\" >> \"%s\"\ncp \"%s\" \"%s/bin/docker\"\n" "$STUB_LOG" "$W/docker-stub" "$W" > "$mp/Docker.app/Contents/MacOS/install"
  chmod +x "$mp/Docker.app/Contents/MacOS/install";; esac'
  stub codesign 'echo "codesign $*" >> "$STUB_LOG"
case $1 in -dvv) echo "Authority=${STUB_SIGNER:-Developer ID Application: Docker Inc (XXXX)}" >&2;; esac; exit ${STUB_CODESIGN_RC:-0}'
  stub open 'echo "open $*" >> "$STUB_LOG"'
  rm -f "$W/bin/ss"
}
MAC="STUB_OS=Darwin STUB_ARCH=arm64"
new_mac
# shellcheck disable=SC2086
out=$(inst "no
" $MAC); rc=$?
eq "mac, no: exit 1" "$rc" 1
has "mac: prompt names the source" "$out" "https://desktop.docker.com/mac/main/arm64/Docker.dmg"
has "mac: prompt links the terms" "$out" "https://www.docker.com/legal/docker-subscription-service-agreement"
has "mac: prompt says free for personal use" "$out" "free for personal use"
hasnt "mac, no: nothing downloaded" "$(log)" "curl -fL"
hasnt "mac, no: no installer ran" "$(log)" "INSTALLER"
hasnt "mac, no: no accept-license anywhere" "$(log)" "accept-license"
new_mac
# shellcheck disable=SC2086
out=$(inst "yes
" $MAC); rc=$?
eq "mac, yes: exit 0" "$rc" 0
has "mac: arm64 dmg fetched" "$(log)" "desktop.docker.com/mac/main/arm64/Docker.dmg"
has "mac: signature verified" "$(log)" "codesign --verify"
has "mac: installer run through sudo" "$(log)" "sudo $W/tmp/"
has "mac: --accept-license only now" "$(log)" "INSTALLER --accept-license --user=me"
has "mac: Docker opened" "$(log)" "open -a Docker"
has "mac: launcher started" "$(log)" "LAUNCHER start"
has "mac: disk image unmounted" "$(log)" "hdiutil detach"
new_mac
# shellcheck disable=SC2086
out=$(inst "yes
" STUB_OS=Darwin STUB_ARCH=x86_64 STUB_ARM64=0)
has "mac Intel: amd64 dmg fetched" "$(log)" "desktop.docker.com/mac/main/amd64/Docker.dmg"
new_mac
# shellcheck disable=SC2086
out=$(inst "yes
" $MAC STUB_SIGNER="Developer ID Application: Someone Else"); rc=$?
eq "mac: wrong signer refused" "$rc" 1
has "mac: says why" "$out" "not signed by Docker Inc"
hasnt "mac: wrong signer never installed" "$(log)" "INSTALLER"
new_mac
# shellcheck disable=SC2086
out=$(inst "yes
" $MAC STUB_CODESIGN_RC=1); rc=$?
hasnt "mac: failed signature check never installed" "$(log)" "INSTALLER"

summary
