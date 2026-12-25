#!/bin/sh
# Static checks for the Sol School reminder automation (homeassistant/packages/sol_school.yaml).
set -eu

repo_root="$(CDPATH= cd -- "$(dirname "$0")/.." && pwd)"
ha="$repo_root/homeassistant"

ruby -ryaml - "$ha" <<'RUBY'
ha = ARGV[0]
doc = YAML.safe_load(File.read("#{ha}/packages/sol_school.yaml"))
init = File.read("#{ha}/custom_components/sol_habits/__init__.py")

autos = doc.fetch("automation")
abort("automation ids changed") unless autos.map { |a| a["id"] } == ["sol_school_reminders"]
a = autos.first
abort("must ask every 15 minutes") unless a["triggers"] == [{ "trigger" => "time_pattern", "minutes" => "/15" }]
abort("must not overlap itself") unless a["mode"] == "single"
check = a["actions"].first
abort("must call sol_habits.school_check") unless check["action"] == "sol_habits.school_check" && check["response_variable"] == "school"
abort("a failed check must not raise") unless check["continue_on_error"] == true
# The service must exist and return the reminders list the automation loops over.
abort("sol_habits no longer registers school_check") unless init.include?('"school_check"') && init.include?('"reminders": result.get("reminders") or []')
# Travel mode: Canvas is still read (the check runs first), but no reminder is sent.
travel = { "condition" => "template", "value_template" => "{{ not is_state('binary_sensor.sol_travel_mode', 'on') }}" }
gate_at = a["actions"].index(travel) or abort("sol_school_reminders must not send in travel mode")
abort("the travel check belongs between the school check and the sending") unless gate_at.positive? && gate_at < a["actions"].index { |s| s.key?("repeat") }
abort("Canvas must still be read in travel mode") if a.key?("conditions")
loop = a["actions"].find { |s| s.key?("repeat") } or abort("missing reminder loop")
notify = loop.dig("repeat", "sequence").first
abort("must notify the phone") unless notify["action"] == "notify.sol_phone"
abort("each reminder needs its own tag") unless notify.dig("data", "data", "tag").include?("repeat.item.task_id")
RUBY

printf '%s\n' 'Sol School tests passed.'
