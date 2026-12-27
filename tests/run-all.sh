#!/bin/sh
# Every check that needs no server, as CI runs them. First: npm ci, and the Python environment in
# apps/habit-tracker/README.md (set PYTHON to use another one).
set -eu
cd "$(dirname "$0")/.."
python="${PYTHON:-$PWD/apps/habit-tracker/.venv/bin/python}"

npm run check:build
npm run lint
npm run check:format
npm test
sh scripts/check-leaks.sh

"$python" -m ruff check .
"$python" -m ruff format --check .
"$python" -m pytest -q
cd apps/habit-tracker && "$python" -m pytest -q -n auto
