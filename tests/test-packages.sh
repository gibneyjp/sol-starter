#!/bin/sh
# Checks shared by every Home Assistant package: unique ids, one place for the phone, and no
# service or script that nothing provides.
set -eu

repo_root="$(CDPATH= cd -- "$(dirname "$0")/.." && pwd)"

ruby -Eutf-8 -ryaml - "$repo_root/homeassistant" <<'RUBY'
ha = ARGV[0]
files = Dir["#{ha}/packages/*.yaml"].sort
docs = files.to_h { |f| [File.basename(f), YAML.safe_load(File.read(f))] }
services = YAML.safe_load(File.read("#{ha}/custom_components/sol_habits/services.yaml")).keys

ids = docs.values.flat_map { |d| (d["automation"] || []).map { |a| a["id"] } }
abort("duplicate automation ids: #{ids.tally.select { |_, n| n > 1 }.keys}") unless ids.uniq.size == ids.size

scripts = docs.values.flat_map { |d| (d["script"] || {}).keys }
files.each do |f|
  name = File.basename(f)
  text = File.read(f).gsub(/^\s*#.*$/, "")
  text.scan(/sol_habits\.([a-z_]+)/).flatten.uniq.each do |s|
    abort("#{name} calls sol_habits.#{s}, which the integration does not have") unless services.include?(s)
  end
  text.scan(/\bscript\.(sol_[a-z_]+)/).flatten.uniq.each do |s|
    abort("#{name} uses script.#{s}, which no package defines") unless scripts.include?(s)
  end
  next if name == "sol_notify.yaml"
  abort("#{name} names a phone; send to notify.sol_phone instead") if text.include?("mobile_app_") && text =~ /notify\.mobile_app_/
end
RUBY

printf '%s\n' 'Home Assistant package tests passed.'
