#!/bin/sh
# Tusk's Tomes (Docker): check this Mac or Linux computer before installing.
#
#   sh preflight.sh            run every check and print one report
#
# It changes NOTHING: it only reads. Exit code 0 means ready, 1 means
# something is missing that install.sh can add, 2 means a problem a script
# cannot fix. The limits come from requirements.conf, shared with Windows.
#
# install.sh uses this file as a library (TOMES_PREFLIGHT_LIB=1) and reads the
# S_<id> variables afterwards. Written for POSIX sh and bash 3.2 (macOS).

# shellcheck disable=SC2034 # the S_<id> results are read by install.sh
PF_DIR=${TOMES_INSTALL_DIR:-$(cd "$(dirname "$0")" 2>/dev/null && pwd)}
# Docker Desktop's command-line tools live here until its first start links them.
PATH="$PATH:/usr/local/bin:/Applications/Docker.app/Contents/Resources/bin"

pf_conf() { sed -n "s/^$1=//p" "$PF_DIR/requirements.conf" | head -n 1 | tr -d '\r'; }

PF_OK=0 PF_MISSING=0 PF_PROBLEM=0 PF_WARN=0

# pf_row <id> <ok|missing|problem|warn|info> <label> <detail> [fix]
pf_row() {
  eval "S_$1=\$2"
  case $2 in
    ok) tag='  ok   '; PF_OK=$((PF_OK + 1)) ;;
    missing) tag='MISSING'; PF_MISSING=$((PF_MISSING + 1)) ;;
    problem) tag='PROBLEM'; PF_PROBLEM=$((PF_PROBLEM + 1)) ;;
    warn) tag=' note  '; PF_WARN=$((PF_WARN + 1)) ;;
    *) tag=' info  ' ;;
  esac
  printf ' [%s] %s: %s\n' "$tag" "$3" "$4"
  if [ -n "${5:-}" ]; then
    case $2 in ok|info) ;; *) printf '            Fix: %s\n' "$5" ;; esac
  fi
}

# Whole numbers only: "12.4" -> 12 and 4.
pf_major() { printf '%s' "${1%%.*}"; }
pf_minor() { r=${1#*.}; [ "$r" = "$1" ] && r=0; printf '%s' "${r%%.*}"; }
pf_isnum() { case $1 in ''|*[!0-9]*) return 1 ;; *) return 0 ;; esac; }
pf_ver_ge() { # $1 >= $2, as major.minor
  a=$(pf_major "$1"); b=$(pf_minor "$1"); c=$(pf_major "$2"); d=$(pf_minor "$2")
  pf_isnum "$a" && pf_isnum "$b" && pf_isnum "$c" && pf_isnum "$d" || return 1
  [ "$a" -gt "$c" ] || { [ "$a" -eq "$c" ] && [ "$b" -ge "$d" ]; }
}

pf_reach() { # a server answered, with any HTTP status
  command -v curl >/dev/null 2>&1 || return 2
  code=$(curl -sS -o /dev/null -I -m 8 -w '%{http_code}' "$1" 2>/dev/null)
  [ -n "$code" ] && [ "$code" != 000 ]
}

pf_port_listening() { # 0 busy, 1 free, 2 cannot tell
  if command -v ss >/dev/null 2>&1; then
    ss -ltn 2>/dev/null | awk -v p=":$1" '$4 ~ p"$" { f = 1 } END { exit !f }' && return 0
    return 1
  fi
  if command -v lsof >/dev/null 2>&1; then
    lsof -nP -iTCP:"$1" -sTCP:LISTEN >/dev/null 2>&1 && return 0
    return 1
  fi
  return 2
}

run_preflight() {
  PF_OK=0 PF_MISSING=0 PF_PROBLEM=0 PF_WARN=0
  OS=$(uname -s 2>/dev/null)
  ARCH=$(uname -m 2>/dev/null)
  APPLE_SILICON=no
  docker_needed=no
  S_docker_net=ok

  printf '\n Checking this computer (nothing is changed)...\n\n'

  # ---- Operating system ------------------------------------------------------
  case $OS in
    Darwin)
      ver=$(sw_vers -productVersion 2>/dev/null)
      major=$(pf_major "$ver")
      if ! pf_isnum "$major"; then
        pf_row os warn "Operating system" "macOS (version not readable)"
      elif [ "$major" -ge "$(pf_conf MIN_MACOS)" ]; then
        pf_row os ok "Operating system" "macOS $ver"
      else
        pf_row os problem "Operating system" "macOS $ver is too old for Docker Desktop" \
          "Update macOS (Apple menu > System Settings > General > Software Update), then run this again."
      fi ;;
    Linux)
      osr=${TOMES_PF_OS_RELEASE:-/etc/os-release}
      id_=$(sed -n 's/^ID=//p' "$osr" 2>/dev/null | head -n 1 | tr -d '"')
      pretty=$(sed -n 's/^PRETTY_NAME=//p' "$osr" 2>/dev/null | head -n 1 | tr -d '"')
      [ -n "$pretty" ] || pretty=Linux
      case $id_ in
        ubuntu|debian|raspbian|fedora|centos|rhel|rocky|almalinux|sles|ol)
          pf_row os ok "Operating system" "$pretty" ;;
        *)
          if command -v docker >/dev/null 2>&1; then
            pf_row os ok "Operating system" "$pretty (Docker is already here)"
          else
            pf_row os problem "Operating system" "$pretty is not supported by Docker's install script" \
              "Install Docker Engine with your distribution's package manager (https://docs.docker.com/engine/install/), then run this again."
          fi ;;
      esac ;;
    *)
      pf_row os problem "Operating system" "${OS:-unknown} is not macOS or Linux" \
        "On Windows, double-click Install-Tomes.bat instead." ;;
  esac

  # ---- Processor ------------------------------------------------------------------
  case $OS in
    Darwin)
      # A Terminal running under Rosetta says x86_64 on Apple Silicon too.
      if [ "$(sysctl -n hw.optional.arm64 2>/dev/null)" = 1 ] || [ "$ARCH" = arm64 ]; then
        APPLE_SILICON=yes
        pf_row arch ok "Processor" "Apple Silicon (arm64); Rosetta is not required"
      elif [ "$ARCH" = x86_64 ]; then
        pf_row arch ok "Processor" "Intel (x86_64)"
      else
        pf_row arch problem "Processor" "${ARCH:-unknown} is not supported" "Tomes needs an Apple Silicon or Intel Mac."
      fi ;;
    *)
      case $ARCH in
        x86_64|amd64) pf_row arch ok "Processor" "x86_64" ;;
        aarch64|arm64) pf_row arch ok "Processor" "arm64 (transcription runs on the processor)" ;;
        *) pf_row arch problem "Processor" "${ARCH:-unknown} is not supported" "Tomes needs a 64-bit x86_64 or arm64 computer." ;;
      esac ;;
  esac

  # ---- Memory ---------------------------------------------------------------------
  if [ "$OS" = Darwin ]; then
    ram_mb=$(( $(sysctl -n hw.memsize 2>/dev/null || echo 0) / 1048576 ))
  else
    ram_mb=$(( $(awk '/^MemTotal:/ { print $2 }' "${TOMES_PF_MEMINFO:-/proc/meminfo}" 2>/dev/null || echo 0) / 1024 ))
  fi
  need_ram=$(pf_conf MIN_RAM_GB)
  # A computer sold as 8 GB reports a little under, so allow for that.
  if [ "$ram_mb" -eq 0 ]; then
    pf_row ram warn "Memory" "could not be read"
  elif [ "$ram_mb" -ge $((need_ram * 1024 * 9 / 10)) ]; then
    pf_row ram ok "Memory" "$((ram_mb / 1024)) GB"
  else
    pf_row ram warn "Memory" "$((ram_mb / 1024)) GB; $need_ram GB or more is recommended" \
      "Tomes can run, but transcription and big sessions may be slow or fail. Close other programs while it works."
  fi

  # ---- Disk -----------------------------------------------------------------------
  need_disk=$(pf_conf MIN_DISK_GB)
  [ "$APPLE_SILICON" = yes ] && need_disk=$(pf_conf MIN_DISK_GB_APPLE_SILICON)
  disk_path=$HOME
  if [ "$OS" = Linux ]; then
    disk_path=/var/lib/docker
    [ -d "$disk_path" ] || disk_path=/
  fi
  free_kb=$(df -Pk "$disk_path" 2>/dev/null | awk 'NR == 2 { print $4 }')
  if ! pf_isnum "${free_kb:-}"; then
    pf_row disk warn "Free disk space" "could not be read for $disk_path"
  elif [ "$free_kb" -ge $((need_disk * 1048576)) ]; then
    pf_row disk ok "Free disk space" "$((free_kb / 1048576)) GB free (need about $need_disk GB)"
  else
    # With Docker already here the image may be downloaded already.
    if command -v docker >/dev/null 2>&1; then st=warn; else st=problem; fi
    pf_row disk "$st" "Free disk space" "$((free_kb / 1048576)) GB free; Tomes needs about $need_disk GB" \
      "Free up space (empty the bin, remove large files), then run this again."
  fi

  # ---- Linux: systemd, sudo, who you are ---------------------------------------
  if [ "$OS" = Linux ]; then
    if [ -d "${TOMES_PF_SYSTEMD_DIR:-/run/systemd/system}" ]; then
      pf_row systemd ok "systemd" "running (Docker will start with the computer)"
    else
      pf_row systemd warn "systemd" "not running; Docker will not start by itself" \
        "After installing, start Docker yourself (for example: sudo service docker start)."
    fi
    uid=$(id -u 2>/dev/null)
    if [ "$uid" = 0 ]; then
      pf_row sudo problem "Administrator rights" "you are logged in as root" \
        "Run this as your normal user. Tomes' data folder would otherwise belong to root."
    elif command -v sudo >/dev/null 2>&1; then
      pf_row sudo ok "Administrator rights" "sudo is available (it will ask for your password)"
    elif command -v docker >/dev/null 2>&1; then
      pf_row sudo info "Administrator rights" "sudo is not installed (not needed: Docker is already here)"
    else
      pf_row sudo problem "Administrator rights" "sudo is not installed" \
        "Install sudo and add your user to it, or ask an administrator to install Docker (https://docs.docker.com/engine/install/)."
    fi
  elif [ "$OS" = Darwin ]; then
    pf_row sudo ok "Administrator rights" "macOS will ask for your password when Docker is installed"
  fi

  # ---- Docker ---------------------------------------------------------------------
  docker_info=
  if command -v docker >/dev/null 2>&1; then
    pf_row docker ok "Docker" "installed"
    docker_info=$(docker info 2>&1)
    docker_up=$?
    cv=$(docker compose version --short 2>/dev/null | sed 's/^v//')
    min_compose=$(pf_conf MIN_COMPOSE)
    if [ -z "$cv" ]; then
      pf_row compose missing "Docker Compose" "not found" \
        "install.sh adds the docker-compose-plugin (on a Mac or Windows, update Docker Desktop)."
    elif pf_ver_ge "$cv" "$min_compose"; then
      pf_row compose ok "Docker Compose" "$cv (need $min_compose or newer)"
    else
      pf_row compose problem "Docker Compose" "$cv is too old; Tomes needs $min_compose or newer" \
        "Update Docker Desktop, or on Linux the docker-compose-plugin package."
    fi
    if [ "$docker_up" -eq 0 ]; then
      pf_row running ok "Docker is running" "yes"
    else
      case $docker_info in
        *"permission denied"*)
          pf_row running warn "Docker is running" "yes, but your user may not use it yet" \
            "Add yourself to the docker group, then log out and in (install.sh does the first part)." ;;
        *) pf_row running warn "Docker is running" "not right now; the launcher starts it" ;;
      esac
    fi
  else
    docker_needed=yes
    pf_row docker missing "Docker" "not installed" "install.sh installs it from Docker's own servers, after you agree."
    pf_row compose info "Docker Compose" "checked after Docker is installed"
    pf_row running info "Docker is running" "checked after Docker is installed"
  fi

  if [ "$OS" = Linux ]; then
    case " $(id -nG 2>/dev/null) " in
      *" docker "*) pf_row docker_group ok "docker group" "your user is a member" ;;
      *)
        if [ "$docker_needed" = yes ]; then
          pf_row docker_group info "docker group" "install.sh adds your user after Docker is installed"
        elif [ "${docker_up:-1}" -eq 0 ]; then
          pf_row docker_group ok "docker group" "not needed: Docker answers without it"
        else
          case $docker_info in
            *"permission denied"*)
              pf_row docker_group missing "docker group" "your user is not a member" \
                "install.sh adds you (sudo usermod -aG docker \"\$USER\"); log out and in afterwards." ;;
            *) pf_row docker_group info "docker group" "cannot tell until Docker is running" ;;
          esac
        fi ;;
    esac
  fi

  # ---- Port -----------------------------------------------------------------------
  port=${TOMES_PORT:-}
  [ -n "$port" ] || port=$(sed -n 's/^[[:space:]]*TOMES_PORT[[:space:]]*=[[:space:]]*//p' "$PF_DIR/../.env" 2>/dev/null | tail -n 1 | tr -d ' \r"')
  [ -n "$port" ] || port=$(pf_conf DEFAULT_PORT)
  pf_port_listening "$port"
  case $? in
    0)
      mine=
      if [ "$docker_needed" = no ]; then
        mine=$(docker ps -q --filter label=com.docker.compose.project=tusks-tomes-docker --filter "publish=$port" 2>/dev/null)
      fi
      if [ -n "$mine" ]; then
        pf_row port ok "Port $port" "in use by Tomes itself (already running; starting it again is fine)"
      else
        pf_row port problem "Port $port" "already used by another program" \
          "Put TOMES_PORT=5181 in a file named .env beside the launchers (any free port works), then run this again."
      fi ;;
    1) pf_row port ok "Port $port" "free" ;;
    *) pf_row port info "Port $port" "could not be checked (no ss or lsof)" ;;
  esac

  # ---- NVIDIA card ------------------------------------------------------------------
  if [ "$OS" = Darwin ]; then
    pf_row gpu info "NVIDIA card" "not usable from Docker on a Mac; transcription runs on the processor"
  elif command -v nvidia-smi >/dev/null 2>&1 && nvidia-smi >/dev/null 2>&1; then
    cuda=$(nvidia-smi 2>/dev/null | sed -n 's/.*CUDA[A-Z ]*Version:[[:space:]]*\([0-9][0-9]*\.[0-9][0-9]*\).*/\1/p' | head -n 1)
    min_cuda=$(pf_conf MIN_CUDA)
    if [ -z "$cuda" ]; then
      pf_row gpu warn "NVIDIA driver" "present, but its CUDA version could not be read"
    elif pf_ver_ge "$cuda" "$min_cuda"; then
      pf_row gpu ok "NVIDIA driver" "supports CUDA $cuda (need $min_cuda or newer)"
      if docker info --format '{{json .Runtimes}}' 2>/dev/null | grep -q nvidia; then
        pf_row toolkit ok "NVIDIA Container Toolkit" "installed"
      else
        pf_row toolkit warn "NVIDIA Container Toolkit" "not set up in Docker; transcription would run on the processor" \
          "Optional. install.sh prints the steps from NVIDIA ($(pf_conf URL_NVIDIA_TOOLKIT))."
      fi
    else
      pf_row gpu warn "NVIDIA driver" "CUDA $cuda is older than the $min_cuda Tomes needs; transcription would run on the processor" \
        "Optional. Update the NVIDIA driver to use the card."
    fi
  else
    pf_row gpu info "NVIDIA card" "none found; transcription runs on the processor"
  fi

  # ---- Internet -------------------------------------------------------------------
  if [ "$OS" = Darwin ]; then where=docker-mac; else where=docker-linux; fi
  sed -n 's/^HOST=//p' "$PF_DIR/requirements.conf" | tr -d '\r' > "${TMPDIR:-/tmp}/tomes-hosts.$$"
  while IFS='|' read -r grp url why; do
    [ -n "$url" ] || continue
    case $grp in
      app) ;;
      "$where") [ "$docker_needed" = yes ] || continue ;;
      *) continue ;;
    esac
    # Not a function-local: the id has to survive for install.sh.
    hid=net_$(printf '%s' "$url" | sed 's|https://||; s|/.*||; s|[^A-Za-z0-9]|_|g')
    pf_reach "$url"
    case $? in
      0) pf_row "$hid" ok "Internet" "reached $why" ;;
      2) pf_row "$hid" problem "Internet" "curl is not installed" "Install curl, then run this again." ;;
      *)
        if [ "$grp" = app ]; then st=warn; else st=problem; S_docker_net=problem; fi
        pf_row "$hid" "$st" "Internet" "cannot reach $why" \
          "Check your connection, proxy or firewall; this address must be reachable. Then run this again." ;;
    esac
  done < "${TMPDIR:-/tmp}/tomes-hosts.$$"
  rm -f "${TMPDIR:-/tmp}/tomes-hosts.$$"

  printf '\n Result: %s ok, %s missing, %s problem(s), %s note(s)\n' "$PF_OK" "$PF_MISSING" "$PF_PROBLEM" "$PF_WARN"
  [ "$PF_PROBLEM" -eq 0 ] || return 2
  [ "$PF_MISSING" -eq 0 ] || return 1
  return 0
}

if [ -z "${TOMES_PREFLIGHT_LIB:-}" ]; then
  run_preflight
  exit $?
fi
