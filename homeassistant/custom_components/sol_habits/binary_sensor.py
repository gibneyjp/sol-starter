"""Sol Habits binary sensor: whether travel mode is on.

Automations that drive the empty apartment stay quiet only while it is on, so an unreachable
Habit API never turns it off: the last known state is kept, across a Home Assistant restart too.
"""

from __future__ import annotations

import logging
from datetime import timedelta
from typing import Any

from homeassistant.components.binary_sensor import BinarySensorEntity
from homeassistant.core import HomeAssistant
from homeassistant.helpers.dispatcher import async_dispatcher_connect
from homeassistant.helpers.entity_platform import AddEntitiesCallback
from homeassistant.helpers.restore_state import RestoreEntity
from homeassistant.helpers.typing import ConfigType, DiscoveryInfoType

from .api_client import SolHabitsApiError, SolHabitsClient
from .const import DOMAIN, SIGNAL_TRAVEL_UPDATED

_LOGGER = logging.getLogger(__name__)
SCAN_INTERVAL = timedelta(seconds=60)


async def async_setup_platform(
    hass: HomeAssistant,
    config: ConfigType,
    async_add_entities: AddEntitiesCallback,
    discovery_info: DiscoveryInfoType | None = None,
) -> None:
    """Create the sensor when the integration loads it; it has no YAML of its own."""
    if discovery_info is None:
        return
    async_add_entities([SolTravelModeSensor(hass.data[DOMAIN])], update_before_add=True)


class SolTravelModeSensor(RestoreEntity, BinarySensorEntity):
    """On while travel mode is on, with its start and the habits kept.

    If the API is unavailable the last state is kept and marked stale. After a restart without
    the API the state from before the restart is used.
    """

    _attr_name = "Sol travel mode"
    _attr_unique_id = "sol_travel_mode"
    _attr_icon = "mdi:bag-suitcase"

    def __init__(self, client: SolHabitsClient) -> None:
        self._client = client
        self._attributes: dict[str, Any] = {"stale": False}
        self._loaded = False
        self._warned = False

    @property
    def available(self) -> bool:
        return self._loaded

    @property
    def extra_state_attributes(self) -> dict[str, Any]:
        return self._attributes

    async def async_added_to_hass(self) -> None:
        await super().async_added_to_hass()
        self.async_on_remove(
            async_dispatcher_connect(self.hass, SIGNAL_TRAVEL_UPDATED, self._refresh_now)
        )
        if self._loaded:
            return
        last = await self.async_get_last_state()
        if last is not None and last.state in ("on", "off"):
            self._loaded = True
            self._attr_is_on = last.state == "on"
            self._attributes = {
                "stale": True,
                "start_day": last.attributes.get("start_day"),
                "habit_ids": list(last.attributes.get("habit_ids") or []),
            }

    async def _refresh_now(self) -> None:
        await self.async_update()
        self.async_write_ha_state()

    async def async_update(self) -> None:
        try:
            travel = await self._client.travel()
        except SolHabitsApiError as err:
            self._attributes = {**self._attributes, "stale": True}
            if not self._warned:
                _LOGGER.warning("Sol travel mode is keeping its last value: %s", err.detail)
                self._warned = True
            return
        self._warned = False
        self._loaded = True
        self._attr_is_on = bool(travel["active"])
        self._attributes = {
            "stale": False,
            "start_day": travel.get("start_day"),
            "habit_ids": travel.get("habit_ids") or [],
        }
