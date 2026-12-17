#!/bin/bash
# macOS: double-click to start Tusk's Tomes (Docker) and open it, signed in.
cd "$(dirname "$0")" && bash ./tomes.sh start
status=$?
echo
read -r -p " Press Enter to close this window. " _
exit $status
