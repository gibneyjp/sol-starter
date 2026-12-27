"""The example automations: that what they call exists, and the promises they make hold."""

from __future__ import annotations

import re
from collections import Counter
from pathlib import Path

import pytest
import yaml

HOMEASSISTANT = Path(__file__).resolve().parents[1]
PACKAGES = {path.stem: path for path in sorted((HOMEASSISTANT / "packages").glob("*.yaml"))}
NOT_TRAVELLING = {
    "condition": "template",
    "value_template": "{{ not is_state('binary_sensor.sol_travel_mode', 'on') }}",
}


class Loader(yaml.SafeLoader):
    """YAML with Home Assistant's own tags."""


Loader.add_constructor("!secret", lambda loader, node: f"secret:{loader.construct_scalar(node)}")
Loader.add_multi_constructor("!include", lambda loader, tag, node: f"include{tag}:{node.value}")


def load(path: Path) -> dict:
    return yaml.load(path.read_text(encoding="utf-8"), Loader)


def package(name: str) -> dict:
    return load(PACKAGES[name])


def automations(name: str) -> dict[str, dict]:
    return {automation["id"]: automation for automation in package(name)["automation"]}


def actions(steps: object) -> list[dict]:
    """Every action in a sequence, in order, including those inside if/then/else and repeats."""
    if isinstance(steps, dict):
        found = [steps] if "action" in steps else []
        return found + [action for value in steps.values() for action in actions(value)]
    if isinstance(steps, list):
        return [action for step in steps for action in actions(step)]
    return []


def names(steps: object) -> list[str]:
    return [action["action"] for action in actions(steps)]


# --- Every package ----------------------------------------------------------------------------


def test_automation_ids_are_unique():
    ids = Counter(a["id"] for name in PACKAGES for a in package(name).get("automation", []))
    assert [automation_id for automation_id, count in ids.items() if count > 1] == []


@pytest.mark.parametrize("name", PACKAGES)
def test_a_package_calls_only_what_exists(name):
    text = re.sub(r"^\s*#.*$", "", PACKAGES[name].read_text(encoding="utf-8"), flags=re.M)
    services = load(HOMEASSISTANT / "custom_components/sol_habits/services.yaml")
    scripts = {script for other in PACKAGES for script in package(other).get("script", {})}
    assert set(re.findall(r"\bsol_habits\.([a-z_]+)", text)) <= set(services)
    assert set(re.findall(r"\bscript\.(sol_[a-z_]+)", text)) <= scripts


@pytest.mark.parametrize("name", [name for name in PACKAGES if name != "sol_notify"])
def test_the_phone_is_named_in_one_place(name):
    """Everything else sends to notify.sol_phone, so changing phones is a one-line change."""
    assert "notify.mobile_app_" not in PACKAGES[name].read_text(encoding="utf-8")


def test_the_api_token_comes_from_the_secrets_file():
    config = load(HOMEASSISTANT / "configuration/sol-habits.yaml")
    assert config["sol_habits"]["api_token"].startswith("secret:")


# --- Deep work left running -------------------------------------------------------------------


def test_the_nudge_waits_before_it_asks_again():
    """The quiet period is set first, so a failed notification cannot repeat every minute."""
    nudge = automations("sol_deep_work")["sol_deep_work_nudge"]
    order = names(nudge["actions"])
    assert order[0] == "homeassistant.update_entity"
    assert order.index("input_datetime.set_datetime") < order.index("notify.sol_phone")
    assert nudge["mode"] == "single"
    assert NOT_TRAVELLING in nudge["conditions"]


def test_the_nudge_never_shows_what_the_session_is_for():
    """A lock screen is public."""
    assert "intention" not in PACKAGES["sol_deep_work"].read_text(encoding="utf-8")


@pytest.mark.parametrize(
    "automation",
    ["sol_deep_work_nudge_stop", "sol_deep_work_nudge_still_working", "sol_deep_work_nudge_session_end"],
)
def test_every_way_out_clears_the_nudge(automation):
    steps = actions(automations("sol_deep_work")[automation]["actions"])
    cleared = [
        s["data"]["data"]["tag"] for s in steps if s.get("data", {}).get("message") == "clear_notification"
    ]
    assert cleared == ["sol-deep-work-nudge"]


def test_stopping_from_the_phone_leaves_focus_mode_properly():
    """The focus script stops the session itself; flipping its switch here would skip that."""
    stop = names(automations("sol_deep_work")["sol_deep_work_nudge_stop"]["actions"])
    assert {"script.sol_focus_toggle", "sol_habits.stop_deep_work"} <= set(stop)
    assert not {"input_boolean.turn_on", "input_boolean.turn_off"} & set(stop)
    [toggle] = [s for s in package("sol_app")["script"]["sol_focus_toggle"]["sequence"] if "then" in s]
    assert "sol_habits.start_deep_work" in names(toggle["then"])
    assert "sol_habits.stop_deep_work" in names(toggle["else"])


@pytest.mark.parametrize("domain", ["input_number", "input_boolean", "input_datetime"])
def test_your_settings_survive_a_restart(domain):
    """`initial` would overwrite them every time Home Assistant starts."""
    assert [key for key, helper in package("sol_deep_work")[domain].items() if "initial" in helper] == []


# --- Evening reminder and school --------------------------------------------------------------


def test_the_evening_reminder_reads_fresh_counts_and_no_names():
    sequence = package("sol_evening")["script"]["sol_evening_reminder"]["sequence"]
    steps = actions(sequence)
    assert steps[0]["action"] == "homeassistant.update_entity"
    assert steps[0]["target"]["entity_id"] == "sensor.sol_today_open"
    [notification] = [s for s in steps if s["action"].startswith("notify.")]
    assert notification["data"]["data"]["tag"] == "sol-evening-reminder"
    assert "name" not in notification["data"]["message"]


def test_school_is_still_read_while_travelling_but_nothing_is_sent():
    [school] = package("sol_school")["automation"]
    steps = school["actions"]
    check = next(i for i, step in enumerate(steps) if step.get("action") == "sol_habits.school_check")
    send = next(i for i, step in enumerate(steps) if "repeat" in step)
    assert check < steps.index(NOT_TRAVELLING) < send
    assert steps[check]["continue_on_error"] is True


# --- The app's panel --------------------------------------------------------------------------


def test_the_panel_is_for_administrators_and_loads_through_the_loader():
    [panel] = package("sol_app")["panel_custom"]
    assert panel["name"] == "sol-app-panel"
    app = (HOMEASSISTANT / "www/sol-app.js").read_text(encoding="utf-8")
    assert 'customElements.define("sol-app-panel"' in app
    assert panel["require_admin"] is True
    assert panel["embed_iframe"] is False
    assert panel["module_url"].startswith("/local/sol-app-loader.js?v=")


@pytest.mark.parametrize("script", ["sol-app.js", "sol-app-loader.js"])
def test_the_browser_code_holds_no_credentials_and_calls_no_service_directly(script):
    text = (HOMEASSISTANT / "www" / script).read_text(encoding="utf-8")
    assert re.findall(r"Bearer|access_token|api_token|XMLHttpRequest|:3005|/api/v1", text) == []
    if script == "sol-app.js":
        assert "fetch(" not in text


def test_the_app_sends_only_commands_the_integration_has(hass):
    from sol_habits.websocket import async_register_commands

    async_register_commands(hass)
    known = {command.schema["type"] for command in hass.commands}
    app = (HOMEASSISTANT / "www/sol-app.js").read_text(encoding="utf-8")
    assert set(re.findall(r"sol_habits/[a-z_]+", app)) <= known


def test_the_fonts_are_served_from_home():
    app = (HOMEASSISTANT / "www/sol-app.js").read_text(encoding="utf-8")
    fonts = re.findall(r'"/local/(fonts/[^"]+)"', app)
    assert fonts
    assert [font for font in fonts if not (HOMEASSISTANT / "www" / font).is_file()] == []
    assert not re.search(r"fonts\.googleapis|gstatic", app)
