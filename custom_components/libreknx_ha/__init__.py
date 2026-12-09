"""LibreKNX Home Assistant Integration (MIT License).

Registriert das LibreKNX-Sidebar-Panel in Home Assistant und nutzt die
bereits konfigurierte native KNX-Integration (xknx) direkt für Telegramme
und Live-Bus-Monitoring — ohne zweiten KNXnet/IP-Tunnel zu belegen.
"""
from __future__ import annotations

import asyncio
import inspect
import logging
from pathlib import Path
from typing import Any

import voluptuous as vol
from homeassistant.components import frontend, panel_custom, websocket_api
from homeassistant.components.http import StaticPathConfig
from homeassistant.config_entries import ConfigEntry
from homeassistant.core import Event, HomeAssistant, callback
from homeassistant.helpers.storage import Store
from homeassistant.helpers.typing import ConfigType

from .const import DOMAIN, PANEL_URL_PATH, STATIC_URL_PATH, STORAGE_KEY, STORAGE_VERSION

_LOGGER = logging.getLogger(__name__)


def _get_xknx(hass: HomeAssistant) -> Any | None:
    """Safely retrieve the running XKNX instance from HA's native knx integration."""
    knx_module = hass.data.get("knx")
    if knx_module is None:
        return None
    return getattr(knx_module, "xknx", None)


def _describe_ha_knx_connection(hass: HomeAssistant) -> dict[str, Any]:
    """Return non-sensitive metadata about Home Assistant's active KNX gateway."""
    knx_loaded = "knx" in hass.config.components
    xknx = _get_xknx(hass)
    gateway_host = None
    gateway_port = None
    connection_type = "unknown"
    connected = False

    if xknx is not None:
        conn_mgr = getattr(xknx, "connection_manager", None)
        if conn_mgr is not None:
            connected = bool(getattr(conn_mgr, "connected", None) and conn_mgr.connected.is_set())
        conn_cfg = getattr(xknx, "connection_config", None)
        if conn_cfg is not None:
            gateway_host = getattr(conn_cfg, "gateway_ip", None)
            gateway_port = getattr(conn_cfg, "gateway_port", None)
            ctype = getattr(conn_cfg, "connection_type", None)
            connection_type = getattr(ctype, "name", str(ctype)) if ctype else "auto"

    return {
        "knx_loaded": knx_loaded,
        "connected": connected or knx_loaded,
        "connection_type": connection_type,
        "gateway_host": gateway_host,
        "gateway_port": gateway_port,
        "own_address": str(getattr(xknx, "own_address", "")) if xknx else None,
    }


async def _ensure_panel_and_commands(hass: HomeAssistant) -> None:
    """Register static path, sidebar panel, and WebSocket API once."""
    domain_data = hass.data.setdefault(DOMAIN, {})
    if domain_data.get("initialized"):
        return

    store = Store(hass, STORAGE_VERSION, STORAGE_KEY)
    domain_data["store"] = store

    static_dir = Path(__file__).parent / "www"
    if static_dir.exists():
        await hass.http.async_register_static_paths(
            [StaticPathConfig(STATIC_URL_PATH, str(static_dir), cache_headers=False)]
        )

    if PANEL_URL_PATH not in hass.data.get("frontend_panels", {}):
        await panel_custom.async_register_panel(
            hass,
            webcomponent_name="libreknx-panel",
            frontend_url_path=PANEL_URL_PATH,
            sidebar_title="LibreKNX",
            sidebar_icon="mdi:lan",
            module_url=f"{STATIC_URL_PATH}/libreknx-panel.js",
            require_admin=True,
        )

    websocket_api.async_register_command(hass, ws_status)
    websocket_api.async_register_command(hass, ws_get_data)
    websocket_api.async_register_command(hass, ws_save_data)
    websocket_api.async_register_command(hass, ws_send_telegram)
    websocket_api.async_register_command(hass, ws_subscribe_telegrams)
    websocket_api.async_register_command(hass, ws_scan_programming_mode)
    websocket_api.async_register_command(hass, ws_read_device_info)
    websocket_api.async_register_command(hass, ws_write_individual_address)
    websocket_api.async_register_command(hass, ws_program_device)
    websocket_api.async_register_command(hass, ws_scan_line)
    websocket_api.async_register_command(hass, ws_read_memory)
    websocket_api.async_register_command(hass, ws_openknx_ft_info)

    domain_data["initialized"] = True
    _LOGGER.info("LibreKNX Panel unter /%s registriert (HA KNX-Bridge aktiv).", PANEL_URL_PATH)


async def async_setup(hass: HomeAssistant, config: ConfigType) -> bool:
    """Support optional YAML setup (`libreknx_ha:`)."""
    if DOMAIN in config:
        await _ensure_panel_and_commands(hass)
    return True


async def async_setup_entry(hass: HomeAssistant, entry: ConfigEntry) -> bool:
    """Set up LibreKNX from a UI config entry."""
    await _ensure_panel_and_commands(hass)
    return True


async def async_unload_entry(hass: HomeAssistant, entry: ConfigEntry) -> bool:
    """Unload LibreKNX config entry."""
    if PANEL_URL_PATH in hass.data.get("frontend_panels", {}):
        frontend.async_remove_panel(hass, PANEL_URL_PATH)
    domain_data = hass.data.get(DOMAIN)
    if isinstance(domain_data, dict):
        domain_data["initialized"] = False
    return True


@websocket_api.websocket_command(
    {
        vol.Required("type"): "libreknx_ha/status",
    }
)
@callback
def ws_status(
    hass: HomeAssistant,
    connection: websocket_api.ActiveConnection,
    msg: dict[str, Any],
) -> None:
    """Return HA KNX interface status."""
    connection.send_result(msg["id"], _describe_ha_knx_connection(hass))


@websocket_api.websocket_command(
    {
        vol.Required("type"): "libreknx_ha/get_data",
    }
)
@websocket_api.async_response
async def ws_get_data(
    hass: HomeAssistant,
    connection: websocket_api.ActiveConnection,
    msg: dict[str, Any],
) -> None:
    """Load persisted projects and custom catalog from HA .storage."""
    store: Store = hass.data[DOMAIN]["store"]
    data = await store.async_load()
    connection.send_result(msg["id"], data or {})


@websocket_api.websocket_command(
    {
        vol.Required("type"): "libreknx_ha/save_data",
        vol.Optional("projects"): list,
        vol.Optional("catalog"): list,
    }
)
@websocket_api.async_response
async def ws_save_data(
    hass: HomeAssistant,
    connection: websocket_api.ActiveConnection,
    msg: dict[str, Any],
) -> None:
    """Save projects and custom catalog to HA .storage."""
    store: Store = hass.data[DOMAIN]["store"]
    current = (await store.async_load()) or {}
    if "projects" in msg:
        current["projects"] = msg["projects"]
    if "catalog" in msg:
        current["catalog"] = msg["catalog"]
    await store.async_save(current)
    connection.send_result(msg["id"], {"ok": True})


@websocket_api.websocket_command(
    {
        vol.Required("type"): "libreknx_ha/send_telegram",
        vol.Required("address"): str,
        vol.Optional("apci", default="GroupValueWrite"): vol.In(
            ["GroupValueWrite", "GroupValueRead", "GroupValueResponse"]
        ),
        vol.Optional("payload"): vol.Any(int, [int]),
        vol.Optional("dpt_type"): str,
    }
)
@websocket_api.async_response
async def ws_send_telegram(
    hass: HomeAssistant,
    connection: websocket_api.ActiveConnection,
    msg: dict[str, Any],
) -> None:
    """Forward a KNX telegram through Home Assistant's native knx integration."""
    if "knx" not in hass.config.components:
        connection.send_error(
            msg["id"], "knx_not_loaded", "Native Home-Assistant KNX-Integration ist nicht geladen."
        )
        return

    address = msg["address"]
    apci = msg["apci"]

    try:
        if apci == "GroupValueRead":
            await hass.services.async_call(
                "knx",
                "read",
                {"address": address},
                blocking=True,
            )
        else:
            service_data: dict[str, Any] = {
                "address": address,
                "payload": msg.get("payload", 0),
            }
            if apci == "GroupValueResponse":
                service_data["response"] = True
            if msg.get("dpt_type"):
                service_data["type"] = msg["dpt_type"]
            await hass.services.async_call(
                "knx",
                "send",
                service_data,
                blocking=True,
            )
        connection.send_result(msg["id"], {"ok": True})
    except Exception as err:  # noqa: BLE001
        connection.send_error(msg["id"], "knx_send_failed", str(err))


@websocket_api.websocket_command(
    {
        vol.Required("type"): "libreknx_ha/subscribe_telegrams",
    }
)
@callback
def ws_subscribe_telegrams(
    hass: HomeAssistant,
    connection: websocket_api.ActiveConnection,
    msg: dict[str, Any],
) -> None:
    """Stream live KNX bus telegrams from HA's xknx instance to the LibreKNX Bus Monitor."""
    xknx = _get_xknx(hass)
    unsub_callbacks: list[Any] = []

    if xknx is not None and hasattr(xknx, "telegram_queue"):
        @callback
        def _on_xknx_telegram(telegram: Any) -> None:
            try:
                src = str(getattr(telegram, "source_address", "0.0.0"))
                dst = str(getattr(telegram, "destination_address", "0/0/0"))
                payload_obj = getattr(telegram, "payload", None)
                apci_name = type(payload_obj).__name__ if payload_obj else "GroupValueWrite"
                raw_bytes: list[int] = []
                val_attr = getattr(payload_obj, "value", None)
                if val_attr is not None:
                    raw_val = getattr(val_attr, "value", None)
                    if isinstance(raw_val, (bytes, bytearray, tuple, list)):
                        raw_bytes = [int(b) & 0xFF for b in raw_val]
                    elif isinstance(raw_val, int):
                        raw_bytes = [raw_val & 0xFF]

                direction = str(getattr(telegram, "direction", "Incoming"))
                connection.send_message(
                    websocket_api.event_message(
                        msg["id"],
                        {
                            "sourceAddress": src,
                            "destinationAddress": dst,
                            "apci": apci_name
                            if apci_name in ("GroupValueWrite", "GroupValueRead", "GroupValueResponse")
                            else "GroupValueWrite",
                            "rawBytes": raw_bytes,
                            "service": "L_Data.req" if "Outgoing" in direction else "L_Data.ind",
                        },
                    )
                )
            except Exception as err:  # noqa: BLE001
                _LOGGER.debug("Telegram forward error: %s", err)

        cb = xknx.telegram_queue.register_telegram_received_cb(
            _on_xknx_telegram, match_for_outgoing=True
        )
        unsub_callbacks.append(
            lambda: xknx.telegram_queue.unregister_telegram_received_cb(cb)
        )
    else:
        @callback
        def _on_knx_event(event: Event) -> None:
            data = event.data
            raw = data.get("data")
            raw_bytes: list[int] = []
            if isinstance(raw, int):
                raw_bytes = [raw & 0xFF]
            elif isinstance(raw, list):
                raw_bytes = [int(b) & 0xFF for b in raw]
            connection.send_message(
                websocket_api.event_message(
                    msg["id"],
                    {
                        "sourceAddress": str(data.get("source", "0.0.0")),
                        "destinationAddress": str(data.get("destination", "0/0/0")),
                        "apci": str(data.get("telegramtype", "GroupValueWrite")),
                        "rawBytes": raw_bytes,
                        "service": "L_Data.ind",
                    },
                )
            )

        unsub_callbacks.append(hass.bus.async_listen("knx_event", _on_knx_event))

    def _unsubscribe() -> None:
        for fn in unsub_callbacks:
            try:
                fn()
            except Exception:  # noqa: BLE001
                pass

    connection.subscriptions[msg["id"]] = _unsubscribe
    connection.send_result(msg["id"])


@websocket_api.websocket_command(
    {
        vol.Required("type"): "libreknx_ha/scan_programming_mode",
        vol.Optional("timeout_s", default=1.8): vol.Coerce(float),
    }
)
@websocket_api.async_response
async def ws_scan_programming_mode(
    hass: HomeAssistant,
    connection: websocket_api.ActiveConnection,
    msg: dict[str, Any],
) -> None:
    """Scan bus via HA's xknx for devices currently in programming mode."""
    xknx = _get_xknx(hass)
    if xknx is None:
        connection.send_error(msg["id"], "knx_not_loaded", "HA KNX (xknx) ist nicht aktiv.")
        return
    try:
        from xknx.management import procedures  # type: ignore[import-not-found]

        addrs = await procedures.nm_individual_address_read(
            xknx, timeout=max(0.5, min(5.0, float(msg.get("timeout_s", 1.8))))
        )
        connection.send_result(
            msg["id"],
            {"ok": True, "physicalAddresses": [str(a) for a in (addrs or [])]},
        )
    except Exception as err:  # noqa: BLE001
        connection.send_error(msg["id"], "scan_failed", f"Programmiermodus-Scan fehlgeschlagen: {err}")


@websocket_api.websocket_command(
    {
        vol.Required("type"): "libreknx_ha/write_individual_address",
        vol.Required("physical_address"): str,
    }
)
@websocket_api.async_response
async def ws_write_individual_address(
    hass: HomeAssistant,
    connection: websocket_api.ActiveConnection,
    msg: dict[str, Any],
) -> None:
    """Write physical address over HA's xknx to the device in programming mode."""
    xknx = _get_xknx(hass)
    if xknx is None:
        connection.send_error(msg["id"], "knx_not_loaded", "HA KNX (xknx) ist nicht aktiv.")
        return
    target_pa = msg["physical_address"]
    steps: list[dict[str, Any]] = []
    try:
        from xknx.management import procedures  # type: ignore[import-not-found]
        from xknx.telegram import IndividualAddress  # type: ignore[import-not-found]

        active = await procedures.nm_individual_address_read(xknx, timeout=1.2)
        if not active:
            steps.append({
                "order": 1,
                "service": "A_IndividualAddress_Read",
                "detail": "Kein Gerät im Programmiermodus gefunden (rote LED prüfen).",
                "ok": False,
            })
            connection.send_result(msg["id"], {"ok": False, "steps": steps})
            return
        if len(active) > 1:
            steps.append({
                "order": 1,
                "service": "A_IndividualAddress_Read",
                "detail": f"Mehr als ein Gerät im Programmiermodus ({', '.join(str(a) for a in active)}). Abgebrochen.",
                "ok": False,
            })
            connection.send_result(msg["id"], {"ok": False, "steps": steps})
            return

        steps.append({
            "order": 1,
            "service": "A_IndividualAddress_Read",
            "detail": f"Gerät im Programmiermodus erkannt (aktuelle PA: {active[0]}).",
            "ok": True,
        })
        await procedures.nm_individual_address_write(xknx, IndividualAddress(target_pa))
        steps.append({
            "order": 2,
            "service": "A_IndividualAddress_Write",
            "detail": f"Physikalische Adresse {target_pa} über xknx zugewiesen.",
            "ok": True,
        })
        verified_list = await procedures.nm_individual_address_read(xknx, timeout=1.2)
        verified = any(str(a) == target_pa for a in (verified_list or []))
        steps.append({
            "order": 3,
            "service": "A_IndividualAddress_Read (Verify)",
            "detail": (
                f"Verifikation erfolgreich: PA {target_pa} antwortet."
                if verified
                else f"Keine Bestätigung für PA {target_pa} erhalten."
            ),
            "ok": verified,
        })
        connection.send_result(msg["id"], {"ok": verified, "steps": steps})
    except Exception as err:  # noqa: BLE001
        connection.send_error(msg["id"], "write_pa_failed", f"PA-Zuweisung fehlgeschlagen: {err}")


async def _p2p_request(p2p: Any, payload: Any, expected: Any) -> Any:
    """Send an APCI request on P2PConnection compatible with xknx 3.x (expected=) and 4.x."""
    params = inspect.signature(p2p.request).parameters
    if "expected" in params:
        telegram = await p2p.request(payload=payload, expected=expected)
    else:
        telegram = await p2p.request(payload=payload)
    return getattr(telegram, "payload", telegram)


async def _p2p_send_data(p2p: Any, payload: Any) -> None:
    """Send an APCI payload without waiting for an APCI response (xknx 3.x & 4.x)."""
    send_fn = getattr(p2p, "send_data", None) or getattr(p2p, "_send_data", None)
    if send_fn is None:
        raise RuntimeError("P2PConnection bietet keine send_data-Methode.")
    await send_fn(payload)


def _format_device_descriptor(desc_resp: Any) -> str:
    val = getattr(desc_resp, "value", desc_resp)
    if isinstance(val, int):
        return f"{val:04X}"
    if isinstance(val, (bytes, bytearray)):
        return bytes(val).hex().upper()
    return str(val)


async def _read_ha_device_info(
    xknx: Any,
    target_pa: str,
    probe_timeout: float | None = None,
    prop_timeout: float | None = None,
) -> dict[str, Any]:
    from xknx.telegram import IndividualAddress, apci  # type: ignore[import-not-found]

    addr = IndividualAddress(target_pa)
    async with xknx.management.connection(address=addr) as p2p:
        desc_coro = _p2p_request(
            p2p,
            apci.DeviceDescriptorRead(descriptor=0),
            apci.DeviceDescriptorResponse,
        )
        desc_resp = (
            await asyncio.wait_for(desc_coro, timeout=probe_timeout)
            if probe_timeout is not None
            else await desc_coro
        )
        mask_hex = _format_device_descriptor(desc_resp)
        mfg_id = None
        serial_hex = None
        try:
            mfg_coro = _p2p_request(
                p2p,
                apci.PropertyValueRead(object_index=0, property_id=12, count=1, start_index=1),
                apci.PropertyValueResponse,
            )
            mfg_resp = (
                await asyncio.wait_for(mfg_coro, timeout=prop_timeout)
                if prop_timeout is not None
                else await mfg_coro
            )
            mfg_bytes = getattr(mfg_resp, "data", b"") or b""
            if getattr(mfg_resp, "count", 0) > 0 and isinstance(mfg_bytes, (bytes, bytearray)) and len(mfg_bytes) >= 2:
                mfg_id = f"M-{int.from_bytes(mfg_bytes[:2], 'big'):04X}"
        except Exception:  # noqa: BLE001
            pass
        try:
            ser_coro = _p2p_request(
                p2p,
                apci.PropertyValueRead(object_index=0, property_id=11, count=1, start_index=1),
                apci.PropertyValueResponse,
            )
            ser_resp = (
                await asyncio.wait_for(ser_coro, timeout=prop_timeout)
                if prop_timeout is not None
                else await ser_coro
            )
            ser_bytes = getattr(ser_resp, "data", b"") or b""
            if getattr(ser_resp, "count", 0) > 0 and isinstance(ser_bytes, (bytes, bytearray)) and len(ser_bytes) > 0:
                serial_hex = bytes(ser_bytes).hex(" ").upper()
        except Exception:  # noqa: BLE001
            pass
        return {
            "physicalAddress": target_pa,
            "reachable": True,
            "maskVersion": mask_hex,
            "manufacturerId": mfg_id,
            "serialNumberHex": serial_hex,
        }


@websocket_api.websocket_command(
    {
        vol.Required("type"): "libreknx_ha/read_device_info",
        vol.Required("physical_address"): str,
    }
)
@websocket_api.async_response
async def ws_read_device_info(
    hass: HomeAssistant,
    connection: websocket_api.ActiveConnection,
    msg: dict[str, Any],
) -> None:
    """Read MaskVersion, Manufacturer ID, and Serial Number via HA xknx P2P."""
    xknx = _get_xknx(hass)
    if xknx is None:
        connection.send_error(msg["id"], "knx_not_loaded", "HA KNX (xknx) ist nicht aktiv.")
        return
    target_pa = msg["physical_address"]
    try:
        info = await _read_ha_device_info(xknx, target_pa)
        connection.send_result(msg["id"], {"ok": True, "info": info})
    except Exception as err:  # noqa: BLE001
        connection.send_result(
            msg["id"],
            {
                "ok": False,
                "info": {
                    "physicalAddress": target_pa,
                    "reachable": False,
                    "error": f"Geräteabfrage fehlgeschlagen: {err}",
                },
            },
        )


@websocket_api.websocket_command(
    {
        vol.Required("type"): "libreknx_ha/program_device",
        vol.Required("physical_address"): str,
        vol.Optional("mode", default="full"): vol.In(["full", "partial", "pa-only", "verify"]),
        vol.Optional("writes", default=[]): list,
        vol.Optional("reason_if_unavailable"): str,
    }
)
@websocket_api.async_response
async def ws_program_device(
    hass: HomeAssistant,
    connection: websocket_api.ActiveConnection,
    msg: dict[str, Any],
) -> None:
    """Execute KNX device programming over Home Assistant's active xknx tunnel."""
    xknx = _get_xknx(hass)
    if xknx is None:
        connection.send_error(msg["id"], "knx_not_loaded", "HA KNX (xknx) ist nicht aktiv.")
        return

    target_pa = msg["physical_address"]
    mode = msg["mode"]
    writes: list[dict[str, Any]] = msg.get("writes", [])
    steps: list[dict[str, Any]] = []
    updated_prog: dict[str, bool] = {}
    order = 1

    try:
        from xknx.management import procedures  # type: ignore[import-not-found]
        from xknx.telegram import IndividualAddress, apci  # type: ignore[import-not-found]

        if mode in ("full", "pa-only"):
            active = await procedures.nm_individual_address_read(xknx, timeout=1.2)
            if len(active) == 1:
                await procedures.nm_individual_address_write(xknx, IndividualAddress(target_pa))
                updated_prog["Adr"] = True
                steps.append({
                    "order": order,
                    "service": "A_IndividualAddress_Write",
                    "detail": f"PA {target_pa} über xknx zugewiesen.",
                    "ok": True,
                })
            else:
                steps.append({
                    "order": order,
                    "service": "A_IndividualAddress_Read",
                    "detail": "Kein eindeutiges Gerät im Programmiermodus (überspringe PA-Write, prüfe direkte PA-Erreichbarkeit).",
                    "ok": False,
                })
            order += 1

        try:
            info = await _read_ha_device_info(xknx, target_pa)
            updated_prog["Adr"] = True
            steps.append({
                "order": order,
                "service": "A_DeviceDescriptor_Read",
                "detail": f"Gerät {target_pa} erreichbar (Maske {info.get('maskVersion', '—')}, Hersteller {info.get('manufacturerId', '—')}).",
                "ok": True,
                "responseHex": info.get("maskVersion"),
            })
            order += 1
        except Exception as info_err:  # noqa: BLE001
            info = {"physicalAddress": target_pa, "reachable": False, "error": str(info_err)}
            steps.append({
                "order": order,
                "service": "A_DeviceDescriptor_Read",
                "detail": f"Gerät {target_pa} nicht erreichbar: {info_err}",
                "ok": False,
            })
            connection.send_result(
                msg["id"],
                {
                    "ok": False,
                    "physicalAddress": target_pa,
                    "mode": mode,
                    "updatedProgramming": updated_prog,
                    "deviceInfo": info,
                    "steps": steps,
                    "summary": f"Gerät {target_pa} über Home Assistant xknx nicht erreichbar.",
                },
            )
            return

        if mode in ("verify", "pa-only"):
            connection.send_result(
                msg["id"],
                {
                    "ok": True,
                    "physicalAddress": target_pa,
                    "mode": mode,
                    "updatedProgramming": updated_prog,
                    "deviceInfo": info,
                    "steps": steps,
                    "summary": f"Gerät {target_pa} über Home Assistant xknx geprüft (Maske {info.get('maskVersion', '—')}).",
                },
            )
            return

        if not writes:
            steps.append({
                "order": order,
                "service": "Memory-Image Check",
                "detail": msg.get("reason_if_unavailable") or "Kein unverschlüsseltes .knxprod Memory-Layout vorhanden.",
                "ok": False,
            })
            connection.send_result(
                msg["id"],
                {
                    "ok": False,
                    "physicalAddress": target_pa,
                    "mode": mode,
                    "updatedProgramming": updated_prog,
                    "deviceInfo": info,
                    "steps": steps,
                    "summary": "Gerät auf Bus geprüft, aber kein Parameter-/GA-Download möglich (unverschlüsseltes .knxprod Memory-Layout fehlt).",
                },
            )
            return

        write_ok = True
        total_bytes = 0
        async with xknx.management.connection(address=IndividualAddress(target_pa)) as p2p:
            for op in writes:
                mem_addr = int(op["address"])
                raw_bytes = bytes.fromhex(str(op["dataHex"]).replace(" ", ""))
                if not raw_bytes or len(raw_bytes) > 12:
                    continue
                await _p2p_send_data(p2p, apci.MemoryWrite(address=mem_addr, data=raw_bytes))
                read_resp = await _p2p_request(
                    p2p,
                    apci.MemoryRead(address=mem_addr, count=len(raw_bytes)),
                    apci.MemoryResponse,
                )
                read_back = bytes(getattr(read_resp, "data", b"") or b"")
                matched = read_back == raw_bytes
                if not matched:
                    write_ok = False
                total_bytes += len(raw_bytes)
                steps.append({
                    "order": order,
                    "service": "A_Memory_Write + Verify",
                    "detail": f"{op.get('label', 'Segment')} @ 0x{mem_addr:04X} ({len(raw_bytes)} B)",
                    "ok": matched,
                    "responseHex": read_back.hex(" ").upper(),
                })
                order += 1

        await procedures.dm_restart(xknx, IndividualAddress(target_pa))
        steps.append({
            "order": order,
            "service": "A_Restart",
            "detail": f"Gerät {target_pa} neu gestartet.",
            "ok": True,
        })

        if write_ok:
            updated_prog.update({"Prg": True, "Par": True, "Grp": True, "Cfg": True})

        connection.send_result(
            msg["id"],
            {
                "ok": write_ok,
                "physicalAddress": target_pa,
                "mode": mode,
                "updatedProgramming": updated_prog,
                "deviceInfo": info,
                "steps": steps,
                "summary": (
                    f"Download über HA xknx abgeschlossen ({total_bytes} Bytes auf {target_pa} geschrieben)."
                    if write_ok
                    else f"Speicher-Verifikation auf {target_pa} fehlgeschlagen."
                ),
            },
        )
    except Exception as err:  # noqa: BLE001
        connection.send_error(msg["id"], "program_failed", f"Programmierung über HA fehlgeschlagen: {err}")


@websocket_api.websocket_command(
    {
        vol.Required("type"): "libreknx_ha/scan_line",
        vol.Optional("area", default=1): vol.All(int, vol.Range(min=0, max=15)),
        vol.Optional("line", default=1): vol.All(int, vol.Range(min=0, max=15)),
        vol.Optional("start_device", default=0): vol.All(int, vol.Range(min=0, max=255)),
        vol.Optional("end_device", default=31): vol.All(int, vol.Range(min=0, max=255)),
    }
)
@websocket_api.async_response
async def ws_scan_line(
    hass: HomeAssistant,
    connection: websocket_api.ActiveConnection,
    msg: dict[str, Any],
) -> None:
    """Scan a KNX line PA range over Home Assistant's active xknx tunnel."""
    xknx = _get_xknx(hass)
    if xknx is None:
        connection.send_error(msg["id"], "knx_not_loaded", "HA KNX (xknx) ist nicht aktiv.")
        return

    area = int(msg["area"])
    line = int(msg["line"])
    start_dev = int(msg["start_device"])
    end_dev = int(msg["end_device"])
    if end_dev < start_dev or (end_dev - start_dev + 1) > 64:
        connection.send_error(msg["id"], "invalid_range", "Maximal 64 Geräteadressen pro Bus-Scan.")
        return

    devices: list[dict[str, Any]] = []
    for dev in range(start_dev, end_dev + 1):
        pa = f"{area}.{line}.{dev}"
        try:
            info = await asyncio.wait_for(
                _read_ha_device_info(xknx, pa, probe_timeout=1.8, prop_timeout=1.5),
                timeout=5.5,
            )
            if info.get("reachable"):
                devices.append(info)
        except (AttributeError, TypeError, NameError, ImportError, SyntaxError) as fatal_err:
            connection.send_error(
                msg["id"],
                "scan_failed",
                f"Interner xknx-Fehler beim Bus-Scan ({pa}): {fatal_err}",
            )
            return
        except Exception:  # noqa: BLE001
            continue

    connection.send_result(msg["id"], {"ok": True, "devices": devices})


@websocket_api.websocket_command(
    {
        vol.Required("type"): "libreknx_ha/read_memory",
        vol.Required("physical_address"): str,
        vol.Required("address"): vol.All(int, vol.Range(min=0, max=0xFFFF)),
        vol.Required("length"): vol.All(int, vol.Range(min=1, max=256)),
    }
)
@websocket_api.async_response
async def ws_read_memory(
    hass: HomeAssistant,
    connection: websocket_api.ActiveConnection,
    msg: dict[str, Any],
) -> None:
    """Read a KNX device memory range in <=12-byte chunks over HA xknx."""
    xknx = _get_xknx(hass)
    if xknx is None:
        connection.send_error(msg["id"], "knx_not_loaded", "HA KNX (xknx) ist nicht aktiv.")
        return

    target_pa = msg["physical_address"]
    start_addr = int(msg["address"])
    total_len = int(msg["length"])
    collected: list[int] = []

    try:
        from xknx.telegram import IndividualAddress, apci  # type: ignore[import-not-found]

        async with xknx.management.connection(address=IndividualAddress(target_pa)) as p2p:
            offset = 0
            while offset < total_len:
                chunk_len = min(12, total_len - offset)
                chunk_resp = await _p2p_request(
                    p2p,
                    apci.MemoryRead(
                        address=(start_addr + offset) & 0xFFFF,
                        count=chunk_len,
                    ),
                    apci.MemoryResponse,
                )
                chunk_bytes = bytes(getattr(chunk_resp, "data", b"") or b"")
                if not chunk_bytes:
                    break
                for b in chunk_bytes:
                    collected.append(int(b) & 0xFF)
                offset += len(chunk_bytes)

        connection.send_result(
            msg["id"],
            {
                "ok": True,
                "result": {
                    "physicalAddress": target_pa,
                    "address": start_addr,
                    "length": len(collected),
                    "dataHex": bytes(collected).hex(" ").upper(),
                    "bytes": collected,
                },
            },
        )
    except Exception as err:  # noqa: BLE001
        connection.send_result(
            msg["id"],
            {
                "ok": False,
                "result": {
                    "physicalAddress": target_pa,
                    "address": start_addr,
                    "length": len(collected),
                    "dataHex": bytes(collected).hex(" ").upper(),
                    "bytes": collected,
                    "error": f"Speicherabfrage fehlgeschlagen: {err}",
                },
            },
        )


@websocket_api.websocket_command(
    {
        vol.Required("type"): "libreknx_ha/openknx_ft_info",
        vol.Required("physical_address"): str,
    }
)
@websocket_api.async_response
async def ws_openknx_ft_info(
    hass: HomeAssistant,
    connection: websocket_api.ActiveConnection,
    msg: dict[str, Any],
) -> None:
    """Query OpenKNX OFM-FileTransferModule (Object Index 159) via xknx FunctionProperties."""
    xknx = _get_xknx(hass)
    if xknx is None:
        connection.send_error(msg["id"], "knx_not_loaded", "HA KNX (xknx) ist nicht aktiv.")
        return

    target_pa = msg["physical_address"]
    try:
        from xknx.telegram import IndividualAddress, apci  # type: ignore[import-not-found]

        if not hasattr(apci, "FunctionPropertyCommand") or not hasattr(apci, "FunctionPropertyStateResponse"):
            connection.send_result(
                msg["id"],
                {
                    "ok": False,
                    "info": {
                        "supported": False,
                        "error": "Installierte xknx-Version unterstützt keine FunctionProperties (OFM).",
                    },
                },
            )
            return

        async with xknx.management.connection(address=IndividualAddress(target_pa)) as p2p:
            ver_resp = await _p2p_request(
                p2p,
                apci.FunctionPropertyCommand(object_index=159, property_id=100, data=b""),
                apci.FunctionPropertyStateResponse,
            )
            return_code = getattr(ver_resp, "return_code", 0)
            raw_ver = bytes(getattr(ver_resp, "data", b"") or b"")
            if return_code != 0 or not raw_ver:
                connection.send_result(
                    msg["id"],
                    {
                        "ok": False,
                        "info": {
                            "supported": False,
                            "error": "Kein OpenKNX OFM-FileTransferModule (Objekt 159) gefunden.",
                        },
                    },
                )
                return

            version_hex = raw_ver.hex(" ").upper()
            try:
                is_ascii = all(0x20 <= b <= 0x7E for b in raw_ver)
                version_str = raw_ver.decode("ascii") if is_ascii else f"OFM v{raw_ver[0]}.{raw_ver[1]}"
            except Exception:  # noqa: BLE001
                version_str = version_hex

            connection.send_result(
                msg["id"],
                {
                    "ok": True,
                    "info": {
                        "supported": True,
                        "versionHex": version_hex,
                        "versionString": version_str,
                        "listing": [],
                    },
                },
            )
    except Exception as err:  # noqa: BLE001
        connection.send_result(
            msg["id"],
            {
                "ok": False,
                "info": {
                    "supported": False,
                    "error": f"OpenKNX OFM-Abfrage fehlgeschlagen: {err}",
                },
            },
        )

