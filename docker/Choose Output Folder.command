#!/bin/bash
# macOS: double-click to choose your Output folder (where Tusk's Tomes saves
# chronicles) for Tusk's Tomes (Docker). A folder window opens; Tomes then
# saves there.
cd "$(dirname "$0")" && bash ./tomes.sh choose-output
status=$?
echo
read -r -p " Press Enter to close this window. " _
exit $status
