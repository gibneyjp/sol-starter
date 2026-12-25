#!/bin/sh
# Validates the Sol app custom panel: syntax, helper logic, panel registration, and that the
# browser code carries no credentials and calls only the reviewed Sol Habits commands.

set -eu

repo_root="$(CDPATH= cd -- "$(dirname "$0")/.." && pwd)"
app="$repo_root/homeassistant/www/sol-app.js"
loader="$repo_root/homeassistant/www/sol-app-loader.js"
package="$repo_root/homeassistant/packages/sol_app.yaml"

# The deployed file is built from apps/sol-app/src; every module must parse and the committed
# build must match the source.
for module in "$repo_root"/apps/sol-app/src/*.js "$repo_root"/apps/sol-app/src/panel/*.js; do
    node --check "$module"
done
node "$repo_root/apps/sol-app/build.mjs" --check
node --check "$app"
node --check "$loader"
grep -q '"/local/sol-app.js"' "$loader"
node "$repo_root/tests/sol-app/logic.test.mjs" "$app"
node "$repo_root/tests/sol-app/motion.test.mjs"
# The panel's removal stops every timer it owns.
node "$repo_root/tests/sol-app/panel-cleanup.test.mjs"
# Week in review keeps its place while its numbers arrive.
node "$repo_root/tests/sol-app/week-review-held.test.mjs"
# The open chat day is read again when the dashboard's "needs you" count changes.
node "$repo_root/tests/sol-app/chat-refresh.test.mjs"
# Every Sol Habits command the app sends is classed as a read (keeps an Undo) or a write.
node "$repo_root/tests/sol-app/command-classes.test.mjs"
# No audio, video, speech or microphone use outside the reviewed, tap-only call sites (the phone's
# music must not pause because the app loaded).
node "$repo_root/tests/sol-app/no-audio-at-load.test.mjs" "$app"
# The preview's Gym fake and the app's reads against the real API's recorded answers.
node "$repo_root/tests/sol-app/gym-contract.test.mjs" "$app"
# The habit check-off message and "Done earlier…" times against the contract the Habit API's
# tests share (habit-action-contract.json), and the integration's schema for it.
node "$repo_root/tests/sol-app/habit-action-contract.test.mjs" "$app"
# A check-off's Retry (same idempotency key) and Undo (the earlier status, the 4 AM rollover).
node "$repo_root/tests/sol-app/habit-actions.test.mjs"
# The preview's Finance fake and the app's reads against the real API's recorded answers.
node "$repo_root/tests/sol-app/finance-contract.test.mjs"
node "$repo_root/tests/sol-app/finance-analytics-contract.test.mjs"
# The deep work range read: the preview fake against deep-work-contract.json.
node "$repo_root/tests/sol-app/deep-work-contract.test.mjs"
# The Gym analytics model and the numbers to beat (gym-stats.js) and the set log's per-visit
# model (panel/gym-log.js), against hand-made sets and the preview's invented histories.
node "$repo_root/tests/sol-app/gym-stats.test.mjs" "$app"
# The workout view's numbers to beat as panel/gym-workout.js wires them: one
# source per visit, the target while editing, Against last time.
node "$repo_root/tests/sol-app/gym-workout.test.mjs"
# The gym set queue's sends and a change saved while a set is on its way.
node "$repo_root/tests/sol-app/gym-queue.test.mjs"
# Year in grades' arithmetic (src/year-grades.js) and the preview's invented months.
node "$repo_root/tests/sol-app/year-grades.test.mjs"
# Week in review's week maths (week-review.js): ranges, comparisons and the summaries
# from the read shapes.
node "$repo_root/tests/sol-app/week-review.test.mjs" "$app"
# Life analytics: wake, grade, deep work and habit maths.
node "$repo_root/tests/sol-app/life-stats.test.mjs" "$app"
# Find's matching and every page's address (find-match.js, find-links.js).
node "$repo_root/tests/sol-app/find.test.mjs"
# The packed build (apps/sol-app/scripts/pack.mjs): the comment stripper keeps the program,
# and the .br and .gz copies must decompress to exactly the served file.
node "$repo_root/tests/sol-app/pack.test.mjs" "$app"
# The cold open's timing line (/sol?perf) and how an older integration's refusal is recognised.
node "$repo_root/tests/sol-app/loading.test.mjs" "$app"
# The dashboard read: lean, "unchanged" answers, the many-habit history read.
node "$repo_root/tests/sol-app/dashboard-contract.test.mjs" "$app"

ruby -e '
  require "yaml"
  doc = YAML.safe_load(File.read(ARGV[0]))
  panels = doc.fetch("panel_custom")
  abort("expected one panel") unless panels.length == 1
  p = panels.first
  abort("panel element name must match customElements.define") unless p["name"] == "sol-app-panel"
  abort("panel must be admin-only") unless p["require_admin"] == true
  abort("module_url must be the versioned /local loader") unless p["module_url"] =~ %r{\A/local/sol-app-loader\.js\?v=[0-9A-Za-z.-]+\z}
  abort("panel must not embed an iframe") unless p["embed_iframe"] == false
' "$package"

grep -q 'customElements.define("sol-app-panel"' "$app"

# No tokens, fetch calls, or direct API URLs: everything goes through the hass connection.
if grep -nE 'Bearer|access_token|api_token|fetch\(|XMLHttpRequest|:3005|/api/v1' "$app" \
    || grep -nE 'Bearer|access_token|api_token|XMLHttpRequest|:3005|/api/v1' "$loader"; then
    echo "sol-app.js must not carry credentials or call services directly" >&2
    exit 1
fi

# Fonts are self-hosted (local-first): never loaded from Google, and every font URL the app
# names must be a file in homeassistant/www/fonts/ (served at /local/fonts/).
if grep -nE 'fonts\.googleapis|gstatic' "$app"; then
    echo "sol-app.js must not load fonts from Google" >&2
    exit 1
fi
font_urls="$(grep -oE 'FONT_[A-Z_]*URL *= *"[^"]*"' "$repo_root/apps/sol-app/src/constants.js" | sed -E 's/.*"([^"]*)"/\1/')"
[ -n "$font_urls" ] || { echo "no FONT_*_URL found in constants.js" >&2; exit 1; }
for url in $font_urls; do
    case "$url" in
        /local/fonts/*) ;;
        *) echo "font URL is not under /local/fonts/: $url" >&2; exit 1 ;;
    esac
    [ -f "$repo_root/homeassistant/www/fonts/${url#/local/fonts/}" ] \
        || { echo "font file missing for $url" >&2; exit 1; }
done

allowed='dashboard month_grades weekly_review action routine_action task_create task_action task_reschedule tasks_completed rest_day wake_override wake_schedule capture_voice capture_text inbox_day voice_proposal voice_retry food_label create update delete correct habit_history routines routine_create routine_update routine_steps gym gym_day_types_save gym_exercises gym_exercise_save gym_exercise_archive gym_workout_start gym_workout gym_workout_update gym_workout_delete gym_set_add gym_set_update gym_set_delete gym_history gym_reports gym_set_log deep_work deep_work_range deep_work_action deep_work_reflect deep_work_session deep_work_items deep_work_tasks_retry deep_work_suggestions finance finance_analytics food_week travel travel_set travel_clear'
used="$(grep -oE 'sol_habits/[a-z_]+' "$app" | sed 's#sol_habits/##' | sort -u)"
for command in $used; do
    case " $allowed " in
        *" $command "*) ;;
        *) echo "unreviewed Sol Habits command in sol-app.js: $command" >&2; exit 1 ;;
    esac
done
# Every command the app calls must exist in the integration.
for command in $used; do
    grep -q "f\"{DOMAIN}/$command\"" "$repo_root/homeassistant/custom_components/sol_habits/websocket.py" \
        || { echo "sol_habits/$command is not registered by the integration" >&2; exit 1; }
done

# The preview's scripted demos in headless Chrome (no server; skipped with a message when no
# Chrome is found). By default a short set; SOL_APP_DEMOS=all runs every one (about 20 minutes),
# SOL_APP_DEMOS=0 none.
case "${SOL_APP_DEMOS:-short}" in
    0) ;;
    all) node "$repo_root/tests/sol-app/run-demos.mjs" ;;
    *) node "$repo_root/tests/sol-app/run-demos.mjs" manage-money page-links find travel render-deferred ;;
esac

echo "sol-app: ok"
