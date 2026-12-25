#!/bin/sh
# Every check that needs no server. The API tests need its virtual environment
# (apps/habit-tracker/README.md); set PYTHON to use another one.
set -eu
root="$(CDPATH= cd -- "$(dirname "$0")/.." && pwd)"
for check in test-sol-app test-sol-habits test-sol-deep-work test-sol-evening test-sol-school test-packages; do
    printf '\n== %s\n' "$check"
    sh "$root/tests/$check.sh"
done
printf '\n== leak check\n'
sh "$root/scripts/check-leaks.sh"
printf '\n== Habit API\n'
python="${PYTHON:-$root/apps/habit-tracker/.venv/bin/python}"
if [ -x "$python" ]; then
    (cd "$root/apps/habit-tracker" && "$python" -m pytest -q)
else
    printf '%s\n' "Skipped: no Python environment at $python. See apps/habit-tracker/README.md."
fi
