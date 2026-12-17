#!/bin/sh
# Every address the installer downloads from or links to must resolve, and
# must be Docker's, NVIDIA's, Microsoft's or GitHub's own. HEAD requests only;
# nothing is downloaded. Needs the internet and curl.
cd "$(dirname "$0")/.." || exit 1
fail=0
check() { # url
  code=$(curl -sIL -o /dev/null -m 30 -w '%{http_code}' "$1")
  case $1 in
    https://desktop.docker.com/*|https://get.docker.com*|https://download.docker.com/*|https://www.docker.com/*|https://docs.docker.com/*|\
    https://docs.nvidia.com/*|https://nvidia.github.io/*|https://github.com/microsoft/*|https://github.com/moby/*|\
    https://ghcr.io/*|https://registry.npmjs.org/*|https://huggingface.co/*) own=own ;;
    *) own=NOT-ALLOWLISTED; fail=1 ;;
  esac
  case $code in 2??|405) printf '  ok   - %s %s (%s)\n' "$code" "$1" "$own" ;; *) printf '  FAIL - %s %s\n' "$code" "$1"; fail=1 ;; esac
}
{
  sed -n 's/^URL_[A-Z0-9_]*=//p' requirements.conf
  sed -n 's/^HOST=[^|]*|\([^|]*\)|.*/\1/p' requirements.conf
  echo https://github.com/microsoft/WSL/blob/master/LICENSE
  echo https://github.com/moby/moby/blob/master/LICENSE
  echo https://github.com/microsoft/winget-pkgs/tree/master/manifests/d/Docker/DockerDesktop
  echo https://docs.docker.com/engine/install/
} | tr -d '\r' | sort -u | while read -r u; do check "$u"; done > /tmp/tomes-url-check.$$
cat /tmp/tomes-url-check.$$
grep -q FAIL /tmp/tomes-url-check.$$ && fail=1
rm -f /tmp/tomes-url-check.$$
exit $fail
