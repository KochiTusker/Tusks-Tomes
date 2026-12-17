#!/bin/bash
# macOS: double-click to check this Mac, install Docker if it is missing (after
# you agree), and start Tusk's Tomes (Docker).
cd "$(dirname "$0")" && bash ./install.sh
status=$?
echo
read -r -p " Press Enter to close this window. " _
exit $status
