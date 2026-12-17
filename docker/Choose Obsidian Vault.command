#!/bin/bash
# macOS: double-click to choose the folder of your Obsidian vault for Tusk's
# Tomes (Docker). A folder window opens; Tomes then sees that vault.
cd "$(dirname "$0")" && bash ./tomes.sh choose-vault
status=$?
echo
read -r -p " Press Enter to close this window. " _
exit $status
