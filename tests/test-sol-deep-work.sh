#!/bin/sh
# Static checks for the deep work left-running nudge (homeassistant/packages/sol_deep_work.yaml).
set -eu

repo_root="$(CDPATH= cd -- "$(dirname "$0")/.." && pwd)"
ha="$repo_root/homeassistant"

ruby -Eutf-8 -ryaml - "$ha" <<'RUBY'
ha = ARGV[0]
text = File.read("#{ha}/packages/sol_deep_work.yaml")
doc = YAML.safe_load(text)
sensor = File.read("#{ha}/custom_components/sol_habits/sensor.py")
services = YAML.safe_load(File.read("#{ha}/custom_components/sol_habits/services.yaml"))
app = YAML.safe_load(File.read("#{ha}/packages/sol_app.yaml"))

abort("unexpected top-level keys: #{doc.keys}") unless
  doc.keys.sort == %w[automation input_boolean input_datetime input_number]

# Helpers: no `initial`, so your values survive a restart; defaults are set once instead.
helpers = {
  "input_number" => %w[sol_deep_work_nudge_minutes sol_deep_work_nudge_repeat_minutes],
  "input_boolean" => %w[sol_deep_work_nudge sol_deep_work_nudge_defaults_set],
  "input_datetime" => %w[sol_deep_work_quiet_until],
}
helpers.each do |domain, names|
  abort("#{domain} helpers changed: #{doc[domain].keys}") unless doc[domain].keys == names
  names.each { |n| abort("#{domain}.#{n} must not set initial") if doc[domain][n].key?("initial") }
end
nudge = doc.dig("input_number", "sol_deep_work_nudge_minutes")
abort("nudge range changed") unless [nudge["min"], nudge["max"], nudge["step"]] == [30, 360, 15]
gap = doc.dig("input_number", "sol_deep_work_nudge_repeat_minutes")
abort("repeat range changed") unless [gap["min"], gap["max"], gap["step"]] == [15, 240, 15]
quiet = doc.dig("input_datetime", "sol_deep_work_quiet_until")
abort("quiet-until needs date and time") unless quiet["has_date"] && quiet["has_time"]

autos = doc.fetch("automation")
ids = autos.map { |a| a["id"] }
expected = %w[sol_deep_work_nudge_defaults sol_deep_work_nudge sol_deep_work_nudge_stop
              sol_deep_work_nudge_still_working sol_deep_work_nudge_session_end]
abort("automation ids changed: #{ids}") unless ids == expected
autos.each { |a| abort("#{a['id']} needs alias and mode") unless a["alias"] && a["mode"] }
by_id = autos.to_h { |a| [a["id"], a] }

# No other package may reuse these ids or helper names.
Dir["#{ha}/packages/*.yaml"].reject { |f| f.end_with?("sol_deep_work.yaml") }.each do |f|
  other = YAML.safe_load(File.read(f).gsub(/!secret (\S+)/, '"SECRET:\1"')) || {}
  clash = (other["automation"] || []).map { |a| a["id"] } & ids
  abort("#{File.basename(f)} reuses automation ids #{clash}") unless clash.empty?
  helpers.each do |domain, names|
    clash = (other[domain] || {}).keys & names
    abort("#{File.basename(f)} reuses #{domain} #{clash}") unless clash.empty?
  end
end

# Defaults: 120 minutes, 60 minute gap, nudge on, applied once behind the marker.
defaults = by_id["sol_deep_work_nudge_defaults"]
abort("defaults must be gated on the marker") unless
  defaults["conditions"] == [{ "condition" => "state", "entity_id" => "input_boolean.sol_deep_work_nudge_defaults_set", "state" => "off" }]
values = defaults["actions"].select { |s| s["action"] == "input_number.set_value" }
  .to_h { |s| [s.dig("target", "entity_id"), s.dig("data", "value")] }
abort("defaults changed: #{values}") unless values == {
  "input_number.sol_deep_work_nudge_minutes" => 120, "input_number.sol_deep_work_nudge_repeat_minutes" => 60 }
turned_on = defaults["actions"].select { |s| s["action"] == "input_boolean.turn_on" }.map { |s| s.dig("target", "entity_id") }
abort("defaults must turn the nudge and marker on") unless
  turned_on == %w[input_boolean.sol_deep_work_nudge input_boolean.sol_deep_work_nudge_defaults_set]

# The sensor still provides what the nudge reads.
abort("sensor unique id changed") unless sensor.include?('_attr_unique_id = "sol_habits_deep_work_now"')
abort("sensor states changed") unless sensor.include?('"running" if active else "idle"')
%w[started_at stale].each { |a| abort("sensor no longer exposes #{a}") unless sensor.include?(%("#{a}")) }

# Nudge: checked every minute, single run, requires running, not stale, past threshold and quiet.
main = by_id["sol_deep_work_nudge"]
abort("nudge must check every minute") unless main["triggers"] == [{ "trigger" => "time_pattern", "minutes" => "/1" }]
abort("nudge must run single") unless main["mode"] == "single"
cond = main["conditions"].to_s
%w[input_boolean.sol_deep_work_nudge sensor.sol_deep_work_now input_number.sol_deep_work_nudge_minutes
   input_datetime.sol_deep_work_quiet_until started_at].each do |e|
  abort("nudge conditions must read #{e}") unless cond.include?(e)
end
abort("nudge must skip stale data") unless cond.include?("'stale') is false")
# Travel mode: no nudge.
travel = { "condition" => "template", "value_template" => "{{ not is_state('binary_sensor.sol_travel_mode', 'on') }}" }
abort("sol_deep_work_nudge must not run in travel mode") unless main["conditions"].include?(travel)
steps = main["actions"]
abort("nudge must refresh the sensor first") unless steps.first["action"] == "homeassistant.update_entity" &&
  steps.first.dig("target", "entity_id") == "sensor.sol_deep_work_now"
abort("nudge must recheck after the refresh") unless steps[1].key?("condition") && steps[1].to_s.include?("running")
set_at = steps.index { |s| s["action"] == "input_datetime.set_datetime" } or abort("nudge must set quiet-until")
send_at = steps.index { |s| s["action"] == "notify.sol_phone" } or abort("nudge must notify the phone")
abort("quiet-until must be set before sending") unless set_at < send_at
abort("quiet-until must use the repeat gap") unless steps[set_at].to_s.include?("sol_deep_work_nudge_repeat_minutes")
note = steps[send_at]["data"]
abort("nudge tag changed") unless note.dig("data", "tag") == "sol-deep-work-nudge"
abort("nudge must open the reflection link") unless note.dig("data", "url") == "/sol?reflect=deep-work"
buttons = note.dig("data", "actions").map { |b| [b["action"], b["title"]] }
abort("nudge buttons changed: #{buttons}") unless
  buttons == [%w[SOL_DEEP_WORK_STOP Stop\ now], %w[SOL_DEEP_WORK_STILL_WORKING Still\ working]]

abort("unexpected notify target") unless text.scan(/notify\.\w+/).uniq == ["notify.sol_phone"]

# The lock screen never shows what the session is for.
abort("the intention must never be read") if text.include?("intention")

# Buttons: each listens for its own action id.
def action_of(auto) = auto["triggers"].first.dig("event_data", "action")
stop = by_id["sol_deep_work_nudge_stop"]
still = by_id["sol_deep_work_nudge_still_working"]
[stop, still].each do |a|
  abort("#{a['id']} must trigger on mobile_app_notification_action") unless
    a["triggers"].first["event_type"] == "mobile_app_notification_action"
end
abort("Stop now action id") unless action_of(stop) == "SOL_DEEP_WORK_STOP"
abort("Still working action id") unless action_of(still) == "SOL_DEEP_WORK_STILL_WORKING"

# Stop now: only while running; focus mode on -> the focus script; otherwise the service.
stop_s = stop["actions"].to_s
abort("Stop now must check the session is running") unless stop_s.include?('"state" => "running"') || stop_s.include?('"state"=>"running"')
abort("Stop now must end focus mode through script.sol_focus_toggle") unless stop_s.include?("script.sol_focus_toggle")
abort("Stop now must check focus mode") unless stop_s.include?("input_boolean.sol_focus")
abort("Stop now must call sol_habits.stop_deep_work otherwise") unless stop_s.include?("sol_habits.stop_deep_work")
abort("Stop now must not flip focus mode itself") if stop_s =~ /input_boolean\.turn_(on|off)/
abort("sol_habits.stop_deep_work no longer exists") unless services.key?("stop_deep_work") &&
  services.dig("stop_deep_work", "fields", "source", "selector", "select", "options").include?("home_assistant")
# The script it relies on starts a session on the way in and stops it on the way out.
toggle = app.dig("script", "sol_focus_toggle", "sequence")&.first or abort("script.sol_focus_toggle is gone")
abort("focus mode must start deep work") unless toggle["then"].any? { |s| s["action"] == "sol_habits.start_deep_work" }
abort("leaving focus mode must stop deep work") unless toggle["else"].any? { |s| s["action"] == "sol_habits.stop_deep_work" }

# Still working: quiet for the repeat gap.
still_set = still["actions"].find { |s| s["action"] == "input_datetime.set_datetime" } or abort("Still working must set quiet-until")
abort("Still working must use the repeat gap") unless still_set.to_s.include?("sol_deep_work_nudge_repeat_minutes")

# Every route clears the nudge by its tag.
%w[sol_deep_work_nudge_stop sol_deep_work_nudge_still_working sol_deep_work_nudge_session_end].each do |id|
  clear = by_id[id]["actions"].find { |s| s.dig("data", "message") == "clear_notification" } or abort("#{id} must clear the nudge")
  abort("#{id} must clear tag sol-deep-work-nudge") unless clear.dig("data", "data", "tag") == "sol-deep-work-nudge"
end

# Session end: idle from any route, or a replaced session, but not a restart's unavailable->running.
ended = by_id["sol_deep_work_nudge_session_end"]
abort("session end must trigger on idle") unless ended["triggers"].any? { |t| t["to"] == "idle" && t["entity_id"] == "sensor.sol_deep_work_now" }
abort("session end must watch started_at") unless ended["triggers"].any? { |t| t["attribute"] == "started_at" }
abort("session end must ignore a restart") unless ended["conditions"].to_s.include?("from_state.state == 'running'")
RUBY

printf '%s\n' 'Sol deep work tests passed.'
