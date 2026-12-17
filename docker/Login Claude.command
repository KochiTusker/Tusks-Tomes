#!/bin/bash
# macOS: double-click to set up Claude Code for Tusk's Tomes (Docker) and sign
# it in to your Claude subscription. The first time, it downloads Claude Code
# from Anthropic into Tomes' own storage. Your own Claude Code on this Mac is
# not touched.
cd "$(dirname "$0")" && bash ./tomes.sh login-claude
status=$?
echo
read -r -p " Press Enter to close this window. " _
exit $status
