#!/bin/bash
# macOS: double-click to update Tusk's Tomes (Docker) to the newest version.
cd "$(dirname "$0")" && bash ./tomes.sh update
status=$?
echo
read -r -p " Press Enter to close this window. " _
exit $status
