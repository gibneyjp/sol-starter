"""Imports the integration without a Home Assistant installation.

The integration's own modules, voluptuous and aiohttp are the real ones. Only the parts of Home
Assistant they import are replaced, with the smallest thing that behaves the same for these tests,
so they run in a second on any Python. They do not replace trying it in a real Home Assistant.
"""

from __future__ import annotations

import sys
import types
from collections import defaultdict
from datetime import date, datetime
from pathlib import Path

import pytest

HOMEASSISTANT = Path(__file__).resolve().parents[1]


def _module(name: str, **members: object) -> None:
    module = types.ModuleType(name)
    module.__dict__.update(members)
    module.__path__ = []  # a package, so its children can be imported
    sys.modules[name] = module
    parent, _, child = name.rpartition(".")
    if parent:
        setattr(sys.modules[parent], child, module)


def _websocket_command(schema: dict):
    def decorate(handler):
        handler.schema = schema
        return handler

    return decorate


def _require_admin(handler):
    handler.admin_only = True
    return handler


class _RestoreEntity:
    hass = None
    last_state = None
    writes = 0

    async def async_added_to_hass(self) -> None:
        pass

    async def async_get_last_state(self):
        return self.last_state

    def async_on_remove(self, unsubscribe) -> None:
        pass

    def async_write_ha_state(self) -> None:
        self.writes += 1


def _string(value: object) -> str:
    if value is None or isinstance(value, (list, dict)):
        raise ValueError("expected a string")
    return str(value)


_module("homeassistant")
_module("homeassistant.const", Platform=types.SimpleNamespace(SENSOR="sensor", BINARY_SENSOR="binary_sensor"))
_module(
    "homeassistant.core",
    HomeAssistant=object,
    ServiceCall=object,
    ServiceResponse=object,
    SupportsResponse=types.SimpleNamespace(ONLY="only", OPTIONAL="optional", NONE="none"),
)
_module(
    "homeassistant.exceptions",
    HomeAssistantError=type("HomeAssistantError", (Exception,), {}),
    Unauthorized=type("Unauthorized", (Exception,), {"__init__": lambda self, context=None: None}),
)
_module("homeassistant.components")
_module(
    "homeassistant.components.websocket_api",
    ActiveConnection=object,
    websocket_command=_websocket_command,
    require_admin=_require_admin,
    async_response=lambda handler: handler,
    async_register_command=lambda hass, handler: hass.commands.append(handler),
)
_module(
    "homeassistant.components.sensor",
    SensorDeviceClass=types.SimpleNamespace(TIMESTAMP="timestamp"),
    SensorEntity=_RestoreEntity,
)
_module("homeassistant.components.binary_sensor", BinarySensorEntity=type("BinarySensorEntity", (), {}))
_module("homeassistant.helpers")
_module(
    "homeassistant.helpers.config_validation",
    string=_string,
    boolean=bool,
    date=lambda value: value if isinstance(value, date) else date.fromisoformat(value),
    ensure_list=lambda value: value if isinstance(value, list) else [value],
)
_module("homeassistant.helpers.discovery", async_load_platform=None)
_module(
    "homeassistant.helpers.dispatcher",
    async_dispatcher_send=lambda hass, signal: hass.signals.append(signal),
    async_dispatcher_connect=lambda hass, signal, target: hass.listeners[signal].append(target),
)
_module("homeassistant.helpers.aiohttp_client", async_get_clientsession=None)
_module("homeassistant.helpers.entity_platform", AddEntitiesCallback=object)
_module("homeassistant.helpers.restore_state", RestoreEntity=_RestoreEntity)
_module("homeassistant.helpers.typing", ConfigType=dict, DiscoveryInfoType=dict)
_module("homeassistant.util")
_module("homeassistant.util.dt", parse_datetime=datetime.fromisoformat)

sys.path.insert(0, str(HOMEASSISTANT / "custom_components"))


class FakeHass:
    """What the integration uses of `hass`: its data, services, users, commands and signals."""

    def __init__(self, client: object) -> None:
        self.data = {"sol_habits": client}
        self.commands: list = []
        self.signals: list[str] = []
        self.listeners: dict[str, list] = defaultdict(list)
        self.users: dict[str, object] = {}
        self.registered: dict[str, tuple] = {}
        self.services = types.SimpleNamespace(async_register=self._register)
        self.auth = types.SimpleNamespace(async_get_user=self._get_user)

    def _register(self, domain, name, handler, schema=None, supports_response="none") -> None:
        self.registered[name] = (handler, schema)

    async def _get_user(self, user_id):
        return self.users.get(user_id)

    async def call(self, service: str, data: dict | None = None, *, user_id: str | None = None):
        """Call a service the way Home Assistant does: validate, then run."""
        handler, schema = self.registered[service]
        context = types.SimpleNamespace(user_id=user_id, id="context-1")
        return await handler(types.SimpleNamespace(data=schema(data or {}), context=context))


class FakeConnection:
    def __init__(self) -> None:
        self.results: list = []
        self.errors: list[tuple[str, str]] = []

    def send_result(self, message_id, result=None) -> None:
        self.results.append(result)

    def send_error(self, message_id, code, message) -> None:
        self.errors.append((code, message))


class RecordingClient:
    """Stands in for SolHabitsClient: every call is recorded, and answers come from `answers`."""

    def __init__(self) -> None:
        self.calls: list[tuple] = []
        self.answers: dict[str, object] = {}

    def __getattr__(self, name: str):
        async def call(*args, **kwargs):
            self.calls.append((name, args, kwargs))
            answer = self.answers.get(name)
            if isinstance(answer, Exception):
                raise answer
            return answer

        return call


@pytest.fixture
def client() -> RecordingClient:
    return RecordingClient()


@pytest.fixture
def hass(client: RecordingClient) -> FakeHass:
    return FakeHass(client)


@pytest.fixture
def connection() -> FakeConnection:
    return FakeConnection()


@pytest.fixture
def send(hass: FakeHass, connection: FakeConnection):
    """Send a WebSocket command the way the app does: find it, validate the message, run it."""
    import voluptuous as vol
    from sol_habits.websocket import async_register_commands

    async_register_commands(hass)
    commands = {handler.schema["type"]: handler for handler in hass.commands}

    async def run(command: str, **fields):
        handler = commands[f"sol_habits/{command}"]
        message = vol.Schema(handler.schema)({"type": f"sol_habits/{command}", **fields})
        await handler(hass, connection, {**message, "id": 1})
        return connection.results[-1] if connection.results else None

    return run
