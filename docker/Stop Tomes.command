#!/bin/bash
# macOS: double-click to stop Tusk's Tomes (Docker). Everything you made is kept.
cd "$(dirname "$0")" && bash ./tomes.sh stop
status=$?
echo
read -r -p " Press Enter to close this window. " _
exit $status
