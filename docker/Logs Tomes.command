#!/bin/bash
# macOS: double-click to watch what Tusk's Tomes (Docker) prints. Close the
# window or press Ctrl+C to stop watching; Tomes keeps running.
cd "$(dirname "$0")" && exec bash ./tomes.sh logs
