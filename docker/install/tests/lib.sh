#!/bin/sh
# shellcheck disable=SC2016,SC2015,SC2034,SC2154,SC1090,SC1091,SC2086 # stubs are single-quoted on purpose
# Test harness for the macOS/Linux installer. Everything a check or install
# would touch is a stub on a private PATH, so nothing real is read or changed:
# no Docker, no sudo, no network. Run from run.sh, inside a Linux container.

INSTALL_SRC=${INSTALL_SRC:-$(cd "$(dirname "$0")/.." && pwd)}
T_PASS=0
T_FAIL=0

pass() { T_PASS=$((T_PASS + 1)); printf '  ok   - %s\n' "$1"; }
fail() { T_FAIL=$((T_FAIL + 1)); printf '  FAIL - %s\n' "$1"; [ -n "${2:-}" ] && printf '%s\n' "$2" | sed 's/^/         | /'; }
has() { # name, text, needle
  case $2 in *"$3"*) pass "$1" ;; *) fail "$1 (expected: $3)" "$2" ;; esac
}
hasnt() {
  case $2 in *"$3"*) fail "$1 (unexpected: $3)" "$2" ;; *) pass "$1" ;; esac
}
eq() { [ "$2" = "$3" ] && pass "$1" || fail "$1 (got '$2', wanted '$3')"; }

# A fresh private world: a PATH of symlinks to the few real tools the scripts
# use, stubs for everything else, and a copy of the installer folder.
new_world() {
  W=$(mktemp -d)
  mkdir -p "$W/bin" "$W/state" "$W/home" "$W/tmp" "$W/systemd" "$W/kit"
  cp -R "$INSTALL_SRC" "$W/kit/install"
  rm -rf "$W/kit/install/tests"
  : > "$W/log"
  for t in sed awk tr head tail cat grep cut rm mkdir mktemp dirname sort sleep sha256sum cp ls expr date basename wc env sh bash chmod touch printf cat; do
    p=$(command -v "$t" 2>/dev/null) && [ -x "$p" ] && ln -sf "$p" "$W/bin/$t"
  done
  # SUT: the shell the scripts run under (dash by default; bash named sh runs as bash does on a Mac).
  ln -sf "${SUT:-$(command -v sh)}" "$W/bin/sh"
  stub uname 'case $1 in -s) echo "${STUB_OS:-Linux}";; -m) echo "${STUB_ARCH:-x86_64}";; esac'
  stub id 'case $1 in -u) echo "${STUB_UID:-1000}";; -un) echo me;;
 -nG) if [ -f "$STUB_STATE/group" ] || [ -n "${STUB_IN_GROUP:-}" ]; then echo "me docker"; else echo "me"; fi;; esac'
  stub df 'echo "Filesystem 1024-blocks Used Available Capacity Mounted on"; echo "/dev/x 999 1 ${STUB_FREE_KB:-104857600} 1% /"'
  stub curl 'echo "curl $*" >> "$STUB_LOG"
probe=no; out=; url=
while [ $# -gt 0 ]; do case $1 in -I) probe=yes;; -o) shift; out=$1;; -*) ;; *) url=$1;; esac; shift; done
if [ "$probe" = yes ]; then
  for h in ${STUB_DOWN_HOSTS:-}; do case $url in *"$h"*) printf 000; exit 6;; esac; done
  printf "%s" "${STUB_HTTP:-200}"; exit 0
fi
case $url in
  *get.docker.com*) cat > "$out" <<PAYLOAD
echo "RAN get-docker.sh \$*" >> "$STUB_LOG"
case "\$*" in *--dry-run*) ;; *) cp "$W/docker-stub" "$W/bin/docker";; esac
PAYLOAD
  ;;
  *) echo dmg > "$out" ;;
esac'
  stub sudo 'echo "sudo $*" >> "$STUB_LOG"; exec "$@"'
  stub usermod 'echo "usermod $*" >> "$STUB_LOG"; touch "$STUB_STATE/group"'
  stub systemctl 'echo "systemctl $*" >> "$STUB_LOG"'
  stub sg 'echo "sg $*" >> "$STUB_LOG"; shift; shift; STUB_IN_GROUP=1 exec sh -c "$1"'
  stub ss 'echo "State Recv-Q Send-Q Local Address:Port Peer Address:Port"
[ -n "${SS_BUSY_PORT:-}" ] && echo "LISTEN 0 4096 0.0.0.0:$SS_BUSY_PORT 0.0.0.0:*"; exit 0'
  cat > "$W/docker-stub" <<'STUB'
#!/bin/sh
st=${DOCKER_STATE:-running}
[ "$st" = denied ] && [ -n "${STUB_IN_GROUP:-}" ] && st=running
case $1 in
  compose) [ "${DOCKER_COMPOSE:-2.40.3}" = none ] && exit 1; echo "v${DOCKER_COMPOSE:-2.40.3}"; exit 0 ;;
  info)
    case $st in
      running) rt=${DOCKER_RUNTIMES:-none}; [ "${2:-}" = --format ] && echo "$rt"; exit 0 ;;
      denied) echo "permission denied while trying to connect to the Docker API" >&2; exit 1 ;;
      *) echo "Cannot connect to the Docker daemon" >&2; exit 1 ;;
    esac ;;
  ps) [ -n "${DOCKER_TOMES_CID:-}" ] && echo "$DOCKER_TOMES_CID"; exit 0 ;;
esac
exit 0
STUB
  chmod +x "$W/docker-stub"
  printf 'ID=ubuntu\nPRETTY_NAME="Ubuntu 24.04 LTS"\n' > "$W/os-release"
  printf 'MemTotal:       16384000 kB\n' > "$W/meminfo"
  mkdir -p "$W/systemd"
  # the launcher the installer hands over to
  printf '#!/bin/bash\necho "LAUNCHER $*" >> "$STUB_LOG"\n' > "$W/kit/tomes.sh"
}
stub() { printf '#!/bin/sh\n%s\n' "$2" > "$W/bin/$1"; chmod +x "$W/bin/$1"; }
with_docker() { cp "$W/docker-stub" "$W/bin/docker"; }
with_gpu() { stub nvidia-smi "echo '| NVIDIA-SMI 550.00   Driver Version: 550.00     $1 |'"; }

# Runs a script with only the private PATH. Extra VAR=value arguments before
# the script name are set for it.
runw() { # [VAR=val ...] script [args]
  ( PATH="$W/bin"; export PATH
    env STUB_STATE="$W/state" STUB_LOG="$W/log" W="$W" HOME="$W/home" TMPDIR="$W/tmp" \
      TOMES_PF_OS_RELEASE="$W/os-release" TOMES_PF_MEMINFO="$W/meminfo" \
      TOMES_PF_SYSTEMD_DIR="$W/systemd" "$@" )
}
pf() { runw "$@" sh "$W/kit/install/preflight.sh" 2>&1; }

summary() {
  printf '\n%s passed, %s failed\n' "$T_PASS" "$T_FAIL"
  [ "$T_FAIL" -eq 0 ]
}
