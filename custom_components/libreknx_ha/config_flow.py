"""Config flow for LibreKNX Home Assistant integration."""
from __future__ import annotations

from typing import Any

from homeassistant import config_entries
from homeassistant.data_entry_flow import FlowResult

from .const import DOMAIN


class LibreKnxConfigFlow(config_entries.ConfigFlow, domain=DOMAIN):
    """Handle a config flow for LibreKNX."""

    VERSION = 1

    async def async_step_user(
        self, user_input: dict[str, Any] | None = None
    ) -> FlowResult:
        """Handle the initial setup step."""
        await self.async_set_unique_id(DOMAIN)
        self._abort_if_unique_id_configured()

        if "knx" not in self.hass.config.components:
            return self.async_abort(reason="knx_not_configured")

        if user_input is not None:
            return self.async_create_entry(
                title="LibreKNX Workbench",
                data={"use_ha_knx": True},
            )

        return self.async_show_form(step_id="user")
