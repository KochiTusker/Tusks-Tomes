#!/bin/sh
# Runs inside a throwaway Ubuntu container (root, so no sudo): fetches Docker's
# real install script from get.docker.com and runs it with --dry-run, which
# prints what it would do without installing anything. Needs the internet.
set -eu
apt-get update -qq >/dev/null && apt-get install -y -qq curl ca-certificates >/dev/null
curl -fsSL https://get.docker.com -o /tmp/get-docker.sh
echo "script: $(wc -c < /tmp/get-docker.sh) bytes, sha256 $(sha256sum /tmp/get-docker.sh | cut -d' ' -f1)"
out=$(sh /tmp/get-docker.sh --dry-run 2>&1)
printf '%s\n' "$out" | grep -E 'apt-get|install' | head -20
fail=0
for want in docker-ce docker-compose-plugin download.docker.com; do
  if printf '%s' "$out" | grep -q "$want"; then echo "  ok   - dry run mentions $want"; else echo "  FAIL - dry run does not mention $want"; fail=1; fi
done
if command -v docker >/dev/null 2>&1; then echo "  FAIL - dry run installed docker"; fail=1; else echo "  ok   - docker was not installed by the dry run"; fi
exit $fail
