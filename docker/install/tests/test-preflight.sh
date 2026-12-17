#!/bin/sh
# shellcheck disable=SC2016,SC2015,SC2034,SC2154,SC1090,SC1091,SC2086 # stubs are single-quoted on purpose
# Every branch of preflight.sh, with stubs. Exit status 0 when all pass.
. "$(dirname "$0")/lib.sh"

echo "preflight.sh, run by ${SUT:-sh}"

# ---- a healthy Ubuntu with Docker -----------------------------------------------
new_world; with_docker
out=$(pf); rc=$?
eq "healthy Linux: exit 0" "$rc" 0
has "healthy Linux: Docker ok" "$out" "[  ok   ] Docker: installed"
has "healthy Linux: compose ok" "$out" "Docker Compose: 2.40.3"
has "healthy Linux: reached ghcr" "$out" "reached ghcr.io"
hasnt "healthy Linux: Docker download hosts not probed when Docker is here" "$out" "get.docker.com"

# ---- Docker ----------------------------------------------------------------------
new_world
out=$(pf); rc=$?
eq "docker missing: exit 1 (installable)" "$rc" 1
has "docker missing: MISSING line" "$out" "[MISSING] Docker: not installed"
has "docker missing: probes get.docker.com" "$out" "reached get.docker.com"
has "docker missing: probes download.docker.com" "$out" "reached download.docker.com"

new_world; with_docker
out=$(pf DOCKER_COMPOSE=2.20.1); rc=$?
eq "old compose 2.20: exit 2" "$rc" 2
has "old compose 2.20: PROBLEM" "$out" "[PROBLEM] Docker Compose: 2.20.1 is too old"
out=$(pf DOCKER_COMPOSE=2.24.0)
has "compose exactly 2.24 passes" "$out" "[  ok   ] Docker Compose: 2.24.0"
out=$(pf DOCKER_COMPOSE=3.0.1)
has "compose 3.0 passes" "$out" "[  ok   ] Docker Compose: 3.0.1"
out=$(pf DOCKER_COMPOSE=2.100.0)
has "compose 2.100 passes (numeric compare)" "$out" "[  ok   ] Docker Compose: 2.100.0"
out=$(pf DOCKER_COMPOSE=none); rc=$?
eq "compose missing: exit 1" "$rc" 1
has "compose missing: MISSING" "$out" "[MISSING] Docker Compose: not found"

out=$(pf DOCKER_STATE=stopped); rc=$?
has "docker not running: note, not an error" "$out" "[ note  ] Docker is running: not right now"
eq "docker not running: still exit 0" "$rc" 0
out=$(pf DOCKER_STATE=denied); rc=$?
has "docker permission denied: group MISSING" "$out" "[MISSING] docker group: your user is not a member"
eq "docker permission denied: exit 1" "$rc" 1
out=$(pf DOCKER_STATE=denied STUB_IN_GROUP=1)
has "group active in session: ok" "$out" "[  ok   ] docker group: your user is a member"
out=$(pf)
has "running without group (Docker Desktop on Linux): ok" "$out" "[  ok   ] docker group: not needed"

# ---- Port -----------------------------------------------------------------------------
new_world; with_docker
out=$(pf SS_BUSY_PORT=5180); rc=$?
eq "port busy: exit 2" "$rc" 2
has "port busy: PROBLEM" "$out" "[PROBLEM] Port 5180: already used by another program"
has "port busy: names the fix" "$out" "TOMES_PORT=5181"
out=$(pf SS_BUSY_PORT=5180 DOCKER_TOMES_CID=abc123)
has "port busy by Tomes' own container: ok" "$out" "[  ok   ] Port 5180: in use by Tomes itself"
out=$(pf SS_BUSY_PORT=5999 TOMES_PORT=5999)
has "TOMES_PORT from the environment is checked" "$out" "[PROBLEM] Port 5999"
out=$(pf SS_BUSY_PORT=5180 TOMES_PORT=5181)
has "other port free while 5180 busy" "$out" "[  ok   ] Port 5181: free"
printf 'TOMES_PORT=5333\n' > "$W/kit/.env"
out=$(pf SS_BUSY_PORT=5333)
has "TOMES_PORT from .env beside the launchers" "$out" "[PROBLEM] Port 5333"
rm -f "$W/bin/ss" "$W/kit/.env"
out=$(pf)
has "no ss or lsof: cannot tell, not a failure" "$out" "[ info  ] Port 5180: could not be checked"

# ---- NVIDIA -----------------------------------------------------------------------------
new_world; with_docker; with_gpu "CUDA Version: 12.2"
out=$(pf)
has "CUDA 12.2: note, falls back to processor" "$out" "[ note  ] NVIDIA driver: CUDA 12.2 is older than the 12.4"
new_world; with_docker; with_gpu "CUDA Version: 12.4"
out=$(pf DOCKER_RUNTIMES=runc)
has "CUDA 12.4: ok" "$out" "[  ok   ] NVIDIA driver: supports CUDA 12.4"
has "no nvidia runtime: toolkit note" "$out" "[ note  ] NVIDIA Container Toolkit: not set up"
out=$(pf DOCKER_RUNTIMES=runc,nvidia)
has "nvidia runtime present: toolkit ok" "$out" "[  ok   ] NVIDIA Container Toolkit: installed"
new_world; with_docker; with_gpu "CUDA UMD Version: 13.4"
out=$(pf)
has "CUDA UMD Version 13.4: ok" "$out" "supports CUDA 13.4"
new_world; with_docker; with_gpu "CUDA Version: 11.8"
out=$(pf)
has "CUDA 11.8: note" "$out" "CUDA 11.8 is older"
new_world; with_docker
out=$(pf)
has "no NVIDIA card: info" "$out" "[ info  ] NVIDIA card: none found"
new_world; with_docker; stub nvidia-smi 'echo "| nothing useful |"'
out=$(pf)
has "nvidia-smi without a CUDA label: note" "$out" "CUDA version could not be read"

# ---- Internet ---------------------------------------------------------------------------
new_world; with_docker
out=$(pf STUB_HTTP=000); rc=$?
has "no internet, Docker present: app hosts are notes" "$out" "[ note  ] Internet: cannot reach ghcr.io"
eq "no internet, Docker present: not a hard failure" "$rc" 0
out=$(pf STUB_DOWN_HOSTS=huggingface.co)
has "one host down is named" "$out" "cannot reach huggingface.co"
has "other hosts still ok" "$out" "reached ghcr.io"
out=$(pf STUB_HTTP=401)
has "HTTP 401 counts as reachable" "$out" "reached ghcr.io"
new_world
out=$(pf STUB_HTTP=000); rc=$?
has "no internet, Docker missing: PROBLEM on Docker's host" "$out" "[PROBLEM] Internet: cannot reach get.docker.com"
eq "no internet, Docker missing: exit 2" "$rc" 2
new_world; with_docker; rm -f "$W/bin/curl"
out=$(pf)
has "curl missing: noted" "$out" "curl is not installed"

# ---- Linux machine ------------------------------------------------------------------------
new_world; with_docker; rmdir "$W/systemd"
out=$(pf)
has "no systemd: note" "$out" "[ note  ] systemd: not running"
new_world; with_docker; printf 'MemTotal:        4000000 kB\n' > "$W/meminfo"
out=$(pf); rc=$?
has "4 GB RAM: note" "$out" "[ note  ] Memory: 3 GB; 8 GB or more is recommended"
eq "4 GB RAM: warns but exit 0" "$rc" 0
printf 'MemTotal:        8000000 kB\n' > "$W/meminfo"
out=$(pf)
has "8 GB marketed (7.6 GiB reported): ok" "$out" "[  ok   ] Memory"
new_world; with_docker
out=$(pf STUB_FREE_KB=5242880)
has "5 GB free, Docker present: note" "$out" "[ note  ] Free disk space: 5 GB free; Tomes needs about 20 GB"
new_world
out=$(pf STUB_FREE_KB=5242880)
has "5 GB free, Docker missing: PROBLEM" "$out" "[PROBLEM] Free disk space: 5 GB free"
out=$(pf STUB_FREE_KB=20971520)
has "exactly 20 GB: ok" "$out" "[  ok   ] Free disk space: 20 GB free"
new_world; with_docker
out=$(pf STUB_UID=0); rc=$?
has "root: PROBLEM" "$out" "[PROBLEM] Administrator rights: you are logged in as root"
eq "root: exit 2" "$rc" 2
new_world; rm -f "$W/bin/sudo"
out=$(pf)
has "no sudo, Docker missing: PROBLEM" "$out" "[PROBLEM] Administrator rights: sudo is not installed"
new_world; with_docker; rm -f "$W/bin/sudo"
out=$(pf)
has "no sudo, Docker present: info" "$out" "[ info  ] Administrator rights: sudo is not installed"
new_world; printf 'ID=arch\nPRETTY_NAME="Arch Linux"\n' > "$W/os-release"
out=$(pf)
has "unsupported distro, no Docker: PROBLEM" "$out" "[PROBLEM] Operating system: Arch Linux is not supported"
new_world; with_docker; printf 'ID=arch\nPRETTY_NAME="Arch Linux"\n' > "$W/os-release"
out=$(pf)
has "unsupported distro with Docker: ok" "$out" "[  ok   ] Operating system: Arch Linux (Docker is already here)"
for d in debian fedora rhel; do
  new_world; printf 'ID=%s\nPRETTY_NAME="X"\n' "$d" > "$W/os-release"
  out=$(pf); has "distro $d supported" "$out" "[  ok   ] Operating system: X"
done
new_world; with_docker
out=$(pf STUB_ARCH=aarch64)
has "Linux arm64: ok" "$out" "[  ok   ] Processor: arm64"
out=$(pf STUB_ARCH=i686); rc=$?
has "32-bit: PROBLEM" "$out" "[PROBLEM] Processor: i686 is not supported"
eq "32-bit: exit 2" "$rc" 2
out=$(pf STUB_OS=FreeBSD)
has "unknown OS: PROBLEM" "$out" "[PROBLEM] Operating system: FreeBSD is not macOS or Linux"

# ---- macOS ------------------------------------------------------------------------------------
new_mac() {
  new_world
  stub sw_vers 'echo "${STUB_MACOS:-15.1}"'
  stub sysctl 'case $2 in hw.memsize) echo "${STUB_MEMSIZE:-17179869184}";; hw.optional.arm64) echo "${STUB_ARM64:-1}";; esac'
  stub lsof '[ -n "${LSOF_BUSY:-}" ] && exit 0; exit 1'
  rm -f "$W/bin/ss"
}
new_mac
out=$(pf STUB_OS=Darwin STUB_ARCH=arm64); rc=$?
has "Apple Silicon: detected" "$out" "[  ok   ] Processor: Apple Silicon (arm64); Rosetta is not required"
has "macOS 15 ok" "$out" "[  ok   ] Operating system: macOS 15.1"
has "Apple Silicon disk need is 10 GB" "$out" "(need about 10 GB)"
has "Mac: GPU info" "$out" "[ info  ] NVIDIA card: not usable from Docker on a Mac"
has "Mac: Docker missing, probes desktop.docker.com" "$out" "reached desktop.docker.com"
hasnt "Mac: does not probe get.docker.com" "$out" "get.docker.com"
eq "Mac missing Docker: exit 1" "$rc" 1
out=$(pf STUB_OS=Darwin STUB_ARCH=x86_64 STUB_ARM64=1)
has "Terminal under Rosetta is still Apple Silicon" "$out" "Apple Silicon"
out=$(pf STUB_OS=Darwin STUB_ARCH=x86_64 STUB_ARM64=0 STUB_FREE_KB=12582912)
has "Intel Mac detected" "$out" "[  ok   ] Processor: Intel (x86_64)"
has "Intel: 12 GB free is not enough" "$out" "[PROBLEM] Free disk space: 12 GB free; Tomes needs about 20 GB"
out=$(pf STUB_OS=Darwin STUB_ARCH=arm64 STUB_FREE_KB=12582912)
has "Apple Silicon: 12 GB free is enough" "$out" "[  ok   ] Free disk space: 12 GB free"
out=$(pf STUB_OS=Darwin STUB_ARCH=arm64 STUB_MACOS=12.7)
has "macOS 12: PROBLEM" "$out" "[PROBLEM] Operating system: macOS 12.7 is too old"
out=$(pf STUB_OS=Darwin STUB_ARCH=arm64 STUB_MACOS=13.0)
has "macOS 13: ok (the floor)" "$out" "[  ok   ] Operating system: macOS 13.0"
out=$(pf STUB_OS=Darwin STUB_ARCH=arm64 LSOF_BUSY=1)
has "Mac port busy (lsof)" "$out" "[PROBLEM] Port 5180"
out=$(pf STUB_OS=Darwin STUB_ARCH=arm64 STUB_MEMSIZE=4294967296)
has "Mac 4 GB RAM: note" "$out" "[ note  ] Memory: 4 GB"
with_docker
out=$(pf STUB_OS=Darwin STUB_ARCH=arm64); rc=$?
eq "Mac healthy: exit 0" "$rc" 0
hasnt "Mac: no systemd check" "$out" "systemd"

# ---- it changes nothing ---------------------------------------------------------------------
new_world; with_docker
pf >/dev/null
hasnt "preflight ran no sudo" "$(cat "$W/log")" "sudo"
hasnt "preflight installed nothing" "$(cat "$W/log")" "RAN"
eq "preflight created no files in the kit folder" "$(find "$W/kit/install" -type f | wc -l | tr -d ' ')" "$(find "$INSTALL_SRC" -type f -not -path '*/tests/*' | wc -l | tr -d ' ')"

summary
