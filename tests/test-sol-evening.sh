#!/bin/sh
# Static checks for the Sol evening reminder (homeassistant/packages/sol_evening.yaml).
set -eu

repo_root="$(CDPATH= cd -- "$(dirname "$0")/.." && pwd)"
ha="$repo_root/homeassistant"

ruby -ryaml - "$ha" <<'RUBY'
ha = ARGV[0]
text = File.read("#{ha}/packages/sol_evening.yaml")
doc = YAML.safe_load(text)
sensor = File.read("#{ha}/custom_components/sol_habits/sensor.py")

abort("automation ids must be unique") unless doc.fetch("automation").map { |a| a["id"] }.uniq.size == doc["automation"].size
auto = doc["automation"].find { |a| a["id"] == "sol_evening_reminder" } or abort("missing sol_evening_reminder")
times = auto["triggers"].map { |t| t["at"] }
abort("reminder times changed: #{times}") unless times == ["23:20:00", "00:30:00"]
abort("automation must run the script") unless auto["actions"].first["action"] == "script.sol_evening_reminder"

# Counts come from sensor.sol_today_open, refreshed first; no second copy of the API token.
abort("must not call the Habit API directly") if doc.key?("rest_command") || text.include?("!secret")
seq = doc.dig("script", "sol_evening_reminder", "sequence")
first = seq.first
abort("must refresh sensor.sol_today_open first") unless first["action"] == "homeassistant.update_entity" &&
  first.dig("target", "entity_id") == "sensor.sol_today_open"
# The sensor must still provide what the reminder reads, under the same entity id.
abort("sensor unique id changed") unless sensor.include?('_attr_unique_id = "sol_habits_today_open"')
%w[open_habits open_steps stale].each do |attr|
  abort("sensor no longer exposes #{attr}") unless sensor.include?(%("#{attr}"))
end
abort("closed habit statuses changed") unless sensor.include?('CLOSED_HABIT_STATUSES = {"completed", "minimum_completed", "skipped", "canceled"}')
vars = seq.find { |s| s.key?("variables") }["variables"]
abort("stale data must count as unreadable") unless vars["readable"].include?("'stale') is false")

notify = seq.find { |s| s["action"].to_s.start_with?("notify.") } or abort("missing notification")
abort("must notify the phone") unless notify["action"] == "notify.sol_phone"
# The lock screen shows counts, never habit names.
abort("message must not list names") if notify.dig("data", "message") =~ /habits\b.*map\(attribute='name'\)|\.name\b/
abort("follow-up must replace the first message") unless notify.dig("data", "data", "tag") == "sol-evening-reminder"
RUBY

printf '%s\n' 'Sol evening tests passed.'
