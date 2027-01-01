#!/usr/bin/env sh
# Bug Replay: one-click start for macOS / Linux (installs dependencies on first run).
cd "$(dirname "$0")" || exit 1
if ! command -v node >/dev/null 2>&1; then
  echo "Node.js 20+ is required. Download it from https://nodejs.org and run this script again."
  exit 1
fi
if [ ! -d node_modules ]; then
  echo "Installing dependencies, this takes a minute the first time..."
  npm install || exit 1
fi
echo
echo "Bug Replay is starting at http://localhost:5173  (Ctrl+C to stop)"
echo
(sleep 4 && (open http://localhost:5173 2>/dev/null || xdg-open http://localhost:5173 2>/dev/null)) &
npm run dev
