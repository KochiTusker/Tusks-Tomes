#!/bin/bash
# macOS: double-click to sign the Docker version's Codex in to your ChatGPT
# subscription. Your own Codex on this Mac is not touched.
cd "$(dirname "$0")" && bash ./tomes.sh login-codex
status=$?
echo
read -r -p " Press Enter to close this window. " _
exit $status
