import JSZip from 'jszip';
import { GroupAddress, KnxProject } from '../types/knx';

function escapeYamlString(val: string): string {
  if (/[:#{}[\],&*!|>'"%@`]/.test(val) || val.trim() !== val) {
    return `"${val.replace(/"/g, '\\"')}"`;
  }
  return `"${val}"`;
}

/**
 * Matches a command GA (e.g. "Foyer Deckenlicht Schalten") with an optional status GA
 * (e.g. "Foyer Deckenlicht Status") inside the same project.
 */
function findMatchingStatusGa(
  commandGa: GroupAddress,
  allGas: GroupAddress[]
): GroupAddress | undefined {
  const base = commandGa.name
    .replace(/\b(schalten|ein\/aus|auf\/ab|wert|soll|dimmwert)\b/gi, '')
    .trim()
    .toLowerCase();
  if (!base) return undefined;

  return allGas.find(
    (candidate) =>
      candidate.id !== commandGa.id &&
      candidate.dpt === commandGa.dpt &&
      /status|rückmeldung|ist/i.test(candidate.name) &&
      candidate.name.toLowerCase().includes(base)
  );
}

/**
 * Converts a KnxProject into valid Home Assistant `knx:` YAML configuration.
 */
export function generateHomeAssistantKnxYaml(project: KnxProject): string {
  const lights: string[] = [];
  const switches: string[] = [];
  const covers: string[] = [];
  const sensors: string[] = [];

  const usedAsStatus = new Set<string>();

  for (const ga of project.groupAddresses) {
    if (/status|rückmeldung/i.test(ga.name)) {
      usedAsStatus.add(ga.id);
    }
  }

  for (const ga of project.groupAddresses) {
    if (usedAsStatus.has(ga.id) && ga.dpt === '1.001') {
      continue;
    }

    const lowerName = ga.name.toLowerCase();

    // 1. Lights (DPT 1.001 with Licht/Beleuchtung/Leuchte/Deckenlicht)
    if (
      ga.dpt === '1.001' &&
      /(licht|leucht|beleuchtung|lampe|spot|dimm)/i.test(lowerName)
    ) {
      const statusGa = findMatchingStatusGa(ga, project.groupAddresses);
      const lines = [
        `    - name: ${escapeYamlString(ga.name)}`,
        `      address: "${ga.address}"`,
      ];
      if (statusGa) {
        lines.push(`      state_address: "${statusGa.address}"`);
      }
      lights.push(lines.join('\n'));
      continue;
    }

    // 2. Covers / Blinds (DPT 1.008 Auf/Ab)
    if (ga.dpt === '1.008') {
      const posGa = project.groupAddresses.find(
        (g) =>
          g.dpt === '5.001' &&
          /(behang|position|rollladen|raffstore|jalousie)/i.test(g.name) &&
          g.main === ga.main
      );
      const lines = [
        `    - name: ${escapeYamlString(ga.name)}`,
        `      move_long_address: "${ga.address}"`,
      ];
      if (posGa) {
        lines.push(`      position_address: "${posGa.address}"`);
      }
      covers.push(lines.join('\n'));
      continue;
    }

    // 3. Generic Switches (remaining DPT 1.001)
    if (ga.dpt === '1.001') {
      const statusGa = findMatchingStatusGa(ga, project.groupAddresses);
      const lines = [
        `    - name: ${escapeYamlString(ga.name)}`,
        `      address: "${ga.address}"`,
      ];
      if (statusGa) {
        lines.push(`      state_address: "${statusGa.address}"`);
      }
      switches.push(lines.join('\n'));
      continue;
    }

    // 4. Sensors (Temperature 9.001, Illuminance 9.004, Power 14.056, Percent 5.001)
    if (
      ga.dpt === '9.001' ||
      ga.dpt === '9.004' ||
      ga.dpt === '14.056' ||
      ga.dpt === '5.010'
    ) {
      const typeMap: Record<string, string> = {
        '9.001': 'temperature',
        '9.004': 'illuminance',
        '14.056': 'power',
        '5.010': 'pulse',
      };
      sensors.push(
        [
          `    - name: ${escapeYamlString(ga.name)}`,
          `      state_address: "${ga.address}"`,
          `      type: ${typeMap[ga.dpt]}`,
        ].join('\n')
      );
    }
  }

  const sections: string[] = [
    `# Generiert von LibreKNX für Home Assistant (Projekt: ${project.name})`,
    `# Einfügen in configuration.yaml oder knx.yaml (!include knx.yaml)`,
    `knx:`,
  ];

  if (lights.length > 0) {
    sections.push(`  light:\n${lights.join('\n')}`);
  }
  if (covers.length > 0) {
    sections.push(`  cover:\n${covers.join('\n')}`);
  }
  if (switches.length > 0) {
    sections.push(`  switch:\n${switches.join('\n')}`);
  }
  if (sensors.length > 0) {
    sections.push(`  sensor:\n${sensors.join('\n')}`);
  }
  if (
    lights.length === 0 &&
    covers.length === 0 &&
    switches.length === 0 &&
    sensors.length === 0
  ) {
    sections.push(`  # Noch keine passenden Gruppenadressen im Projekt vorhanden`);
  }

  return sections.join('\n');
}

/**
 * Generates a downloadable HACS-compatible Home Assistant custom component bundle (.zip)
 * that registers LibreKNX as a Sidebar Panel extending the HA KNX workflow.
 */
export async function generateHacsIntegrationZip(project: KnxProject): Promise<Uint8Array> {
  const zip = new JSZip();

  const hacsJson = {
    name: 'LibreKNX',
    content_in_root: false,
    render_readme: true,
    homeassistant: '2024.6.0',
  };

  const manifestJson = {
    domain: 'libreknx_ha',
    name: 'LibreKNX',
    codeowners: ['@libreknx'],
    config_flow: true,
    dependencies: ['knx', 'panel_custom', 'http', 'websocket_api'],
    documentation: 'https://github.com/libreknx/libreknx',
    iot_class: 'local_push',
    issue_tracker: 'https://github.com/libreknx/libreknx/issues',
    requirements: [],
    version: '0.2.0',
  };

  const constPy = `"""Constants for the LibreKNX Home Assistant integration."""

DOMAIN = "libreknx_ha"
STORAGE_KEY = "libreknx_ha_data"
STORAGE_VERSION = 1
PANEL_URL_PATH = "libreknx"
STATIC_URL_PATH = "/libreknx_ha_static"
`;

  const configFlowPy = `"""Config flow for LibreKNX Home Assistant integration."""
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
`;

  const stringsJson = {
    config: {
      step: {
        user: {
          title: 'LibreKNX Workbench einrichten',
          description:
            'Registriert das LibreKNX-Sidebar-Panel in Home Assistant und nutzt die bereits eingerichtete KNX-Integration (xknx) direkt für Telegramme und den Bus-Monitor.',
        },
      },
      abort: {
        already_configured: 'LibreKNX ist bereits eingerichtet.',
        knx_not_configured:
          'Bitte zuerst die offizielle KNX-Integration in Home Assistant einrichten.',
      },
    },
  };

  const initPy = `"""LibreKNX — Home Assistant Integration (MIT License).
Nutzt die native Home-Assistant KNX-Integration (xknx) direkt für Telegramme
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
    knx_module = hass.data.get("knx")
    return getattr(knx_module, "xknx", None) if knx_module is not None else None


async def _ensure_panel_and_commands(hass: HomeAssistant) -> None:
    domain_data = hass.data.setdefault(DOMAIN, {})
    if domain_data.get("initialized"):
        return
    domain_data["store"] = Store(hass, STORAGE_VERSION, STORAGE_KEY)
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


async def async_setup(hass: HomeAssistant, config: ConfigType) -> bool:
    if DOMAIN in config:
        await _ensure_panel_and_commands(hass)
    return True


async def async_setup_entry(hass: HomeAssistant, entry: ConfigEntry) -> bool:
    await _ensure_panel_and_commands(hass)
    return True


async def async_unload_entry(hass: HomeAssistant, entry: ConfigEntry) -> bool:
    if PANEL_URL_PATH in hass.data.get("frontend_panels", {}):
        frontend.async_remove_panel(hass, PANEL_URL_PATH)
    if isinstance(hass.data.get(DOMAIN), dict):
        hass.data[DOMAIN]["initialized"] = False
    return True


@websocket_api.websocket_command({vol.Required("type"): "libreknx_ha/status"})
@callback
def ws_status(hass: HomeAssistant, connection: websocket_api.ActiveConnection, msg: dict[str, Any]) -> None:
    knx_loaded = "knx" in hass.config.components
    xknx = _get_xknx(hass)
    conn_cfg = getattr(xknx, "connection_config", None) if xknx else None
    connection.send_result(msg["id"], {
        "knx_loaded": knx_loaded,
        "connected": knx_loaded,
        "gateway_host": getattr(conn_cfg, "gateway_ip", None) if conn_cfg else None,
        "gateway_port": getattr(conn_cfg, "gateway_port", None) if conn_cfg else None,
    })


@websocket_api.websocket_command({vol.Required("type"): "libreknx_ha/get_data"})
@websocket_api.async_response
async def ws_get_data(hass: HomeAssistant, connection: websocket_api.ActiveConnection, msg: dict[str, Any]) -> None:
    data = await hass.data[DOMAIN]["store"].async_load()
    connection.send_result(msg["id"], data or {})


@websocket_api.websocket_command({
    vol.Required("type"): "libreknx_ha/save_data",
    vol.Optional("projects"): list,
    vol.Optional("catalog"): list,
})
@websocket_api.async_response
async def ws_save_data(hass: HomeAssistant, connection: websocket_api.ActiveConnection, msg: dict[str, Any]) -> None:
    store: Store = hass.data[DOMAIN]["store"]
    current = (await store.async_load()) or {}
    if "projects" in msg:
        current["projects"] = msg["projects"]
    if "catalog" in msg:
        current["catalog"] = msg["catalog"]
    await store.async_save(current)
    connection.send_result(msg["id"], {"ok": True})


@websocket_api.websocket_command({
    vol.Required("type"): "libreknx_ha/send_telegram",
    vol.Required("address"): str,
    vol.Optional("apci", default="GroupValueWrite"): vol.In(["GroupValueWrite", "GroupValueRead", "GroupValueResponse"]),
    vol.Optional("payload"): vol.Any(int, [int]),
})
@websocket_api.async_response
async def ws_send_telegram(hass: HomeAssistant, connection: websocket_api.ActiveConnection, msg: dict[str, Any]) -> None:
    if msg["apci"] == "GroupValueRead":
        await hass.services.async_call("knx", "read", {"address": msg["address"]}, blocking=True)
    else:
        data: dict[str, Any] = {"address": msg["address"], "payload": msg.get("payload", 0)}
        if msg["apci"] == "GroupValueResponse":
            data["response"] = True
        await hass.services.async_call("knx", "send", data, blocking=True)
    connection.send_result(msg["id"], {"ok": True})


@websocket_api.websocket_command({vol.Required("type"): "libreknx_ha/subscribe_telegrams"})
@callback
def ws_subscribe_telegrams(hass: HomeAssistant, connection: websocket_api.ActiveConnection, msg: dict[str, Any]) -> None:
    @callback
    def _on_knx_event(event: Event) -> None:
        raw = event.data.get("data")
        raw_bytes = [raw & 0xFF] if isinstance(raw, int) else [int(b) & 0xFF for b in raw] if isinstance(raw, list) else []
        connection.send_message(websocket_api.event_message(msg["id"], {
            "sourceAddress": str(event.data.get("source", "0.0.0")),
            "destinationAddress": str(event.data.get("destination", "0/0/0")),
            "apci": str(event.data.get("telegramtype", "GroupValueWrite")),
            "rawBytes": raw_bytes,
            "service": "L_Data.ind",
        }))
    unsub = hass.bus.async_listen("knx_event", _on_knx_event)
    connection.subscriptions[msg["id"]] = unsub
    connection.send_result(msg["id"])


@websocket_api.websocket_command({vol.Required("type"): "libreknx_ha/scan_programming_mode", vol.Optional("timeout_s", default=1.8): vol.Coerce(float)})
@websocket_api.async_response
async def ws_scan_programming_mode(hass: HomeAssistant, connection: websocket_api.ActiveConnection, msg: dict[str, Any]) -> None:
    xknx = _get_xknx(hass)
    if xknx is None:
        connection.send_error(msg["id"], "knx_not_loaded", "HA KNX (xknx) ist nicht aktiv.")
        return
    try:
        from xknx.management import procedures
        addrs = await procedures.nm_individual_address_read(xknx, timeout=max(0.5, min(5.0, float(msg.get("timeout_s", 1.8)))))
        connection.send_result(msg["id"], {"ok": True, "physicalAddresses": [str(a) for a in (addrs or [])]})
    except Exception as err:
        connection.send_error(msg["id"], "scan_failed", str(err))


@websocket_api.websocket_command({vol.Required("type"): "libreknx_ha/write_individual_address", vol.Required("physical_address"): str})
@websocket_api.async_response
async def ws_write_individual_address(hass: HomeAssistant, connection: websocket_api.ActiveConnection, msg: dict[str, Any]) -> None:
    xknx = _get_xknx(hass)
    if xknx is None:
        connection.send_error(msg["id"], "knx_not_loaded", "HA KNX (xknx) ist nicht aktiv.")
        return
    from xknx.management import procedures
    from xknx.telegram import IndividualAddress
    target_pa = msg["physical_address"]
    active = await procedures.nm_individual_address_read(xknx, timeout=1.2)
    if len(active) != 1:
        connection.send_result(msg["id"], {"ok": False, "steps": [{"order": 1, "service": "A_IndividualAddress_Read", "detail": "Genau ein Gerät in Programmiermodus erforderlich.", "ok": False}]})
        return
    await procedures.nm_individual_address_write(xknx, IndividualAddress(target_pa))
    verified = any(str(a) == target_pa for a in (await procedures.nm_individual_address_read(xknx, timeout=1.2) or []))
    connection.send_result(msg["id"], {"ok": verified, "steps": [{"order": 1, "service": "A_IndividualAddress_Write", "detail": f"PA {target_pa} zugewiesen.", "ok": verified}]})


async def _p2p_request(p2p: Any, payload: Any, expected: Any) -> Any:
    params = inspect.signature(p2p.request).parameters
    if "expected" in params:
        telegram = await p2p.request(payload=payload, expected=expected)
    else:
        telegram = await p2p.request(payload=payload)
    return getattr(telegram, "payload", telegram)


async def _p2p_send_data(p2p: Any, payload: Any) -> None:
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
    from xknx.telegram import IndividualAddress, apci
    async with xknx.management.connection(address=IndividualAddress(target_pa)) as p2p:
        desc_coro = _p2p_request(p2p, apci.DeviceDescriptorRead(descriptor=0), apci.DeviceDescriptorResponse)
        desc_resp = await asyncio.wait_for(desc_coro, timeout=probe_timeout) if probe_timeout is not None else await desc_coro
        mask = _format_device_descriptor(desc_resp)
        mfg_id = None
        serial_hex = None
        try:
            mfg_coro = _p2p_request(p2p, apci.PropertyValueRead(object_index=0, property_id=12, count=1, start_index=1), apci.PropertyValueResponse)
            mfg_resp = await asyncio.wait_for(mfg_coro, timeout=prop_timeout) if prop_timeout is not None else await mfg_coro
            mfg_bytes = getattr(mfg_resp, "data", b"") or b""
            if getattr(mfg_resp, "count", 0) > 0 and isinstance(mfg_bytes, (bytes, bytearray)) and len(mfg_bytes) >= 2:
                mfg_id = f"M-{int.from_bytes(mfg_bytes[:2], 'big'):04X}"
        except Exception:
            pass
        try:
            ser_coro = _p2p_request(p2p, apci.PropertyValueRead(object_index=0, property_id=11, count=1, start_index=1), apci.PropertyValueResponse)
            ser_resp = await asyncio.wait_for(ser_coro, timeout=prop_timeout) if prop_timeout is not None else await ser_coro
            ser_bytes = getattr(ser_resp, "data", b"") or b""
            if getattr(ser_resp, "count", 0) > 0 and isinstance(ser_bytes, (bytes, bytearray)) and len(ser_bytes) > 0:
                serial_hex = bytes(ser_bytes).hex(" ").upper()
        except Exception:
            pass
        return {"physicalAddress": target_pa, "reachable": True, "maskVersion": mask, "manufacturerId": mfg_id, "serialNumberHex": serial_hex}


@websocket_api.websocket_command({vol.Required("type"): "libreknx_ha/read_device_info", vol.Required("physical_address"): str})
@websocket_api.async_response
async def ws_read_device_info(hass: HomeAssistant, connection: websocket_api.ActiveConnection, msg: dict[str, Any]) -> None:
    xknx = _get_xknx(hass)
    if xknx is None:
        connection.send_error(msg["id"], "knx_not_loaded", "HA KNX (xknx) ist nicht aktiv.")
        return
    target_pa = msg["physical_address"]
    try:
        info = await _read_ha_device_info(xknx, target_pa)
        connection.send_result(msg["id"], {"ok": True, "info": info})
    except Exception as err:
        connection.send_result(msg["id"], {"ok": False, "info": {"physicalAddress": target_pa, "reachable": False, "error": f"Geräteabfrage fehlgeschlagen: {err}"}})


@websocket_api.websocket_command({vol.Required("type"): "libreknx_ha/program_device", vol.Required("physical_address"): str, vol.Optional("mode", default="full"): str, vol.Optional("writes", default=[]): list, vol.Optional("reason_if_unavailable"): str})
@websocket_api.async_response
async def ws_program_device(hass: HomeAssistant, connection: websocket_api.ActiveConnection, msg: dict[str, Any]) -> None:
    xknx = _get_xknx(hass)
    if xknx is None:
        connection.send_error(msg["id"], "knx_not_loaded", "HA KNX (xknx) ist nicht aktiv.")
        return
    from xknx.management import procedures
    from xknx.telegram import IndividualAddress, apci
    target_pa = msg["physical_address"]
    mode = msg["mode"]
    writes = msg.get("writes", [])
    steps = []
    updated_prog: dict[str, bool] = {}
    order = 1
    if mode in ("full", "pa-only"):
        active = await procedures.nm_individual_address_read(xknx, timeout=1.2)
        if len(active) == 1:
            await procedures.nm_individual_address_write(xknx, IndividualAddress(target_pa))
            updated_prog["Adr"] = True
            steps.append({"order": order, "service": "A_IndividualAddress_Write", "detail": f"PA {target_pa} über xknx zugewiesen.", "ok": True})
        else:
            steps.append({"order": order, "service": "A_IndividualAddress_Read", "detail": "Kein eindeutiges Gerät im Programmiermodus.", "ok": False})
        order += 1
    try:
        info = await _read_ha_device_info(xknx, target_pa)
        updated_prog["Adr"] = True
        steps.append({"order": order, "service": "A_DeviceDescriptor_Read", "detail": f"Gerät {target_pa} erreichbar (Maske {info.get('maskVersion', '—')}).", "ok": True, "responseHex": info.get("maskVersion")})
        order += 1
    except Exception as info_err:
        steps.append({"order": order, "service": "A_DeviceDescriptor_Read", "detail": f"Gerät {target_pa} nicht erreichbar: {info_err}", "ok": False})
        connection.send_result(msg["id"], {"ok": False, "physicalAddress": target_pa, "mode": mode, "updatedProgramming": updated_prog, "steps": steps, "summary": f"Gerät {target_pa} über HA xknx nicht erreichbar."})
        return
    if mode in ("verify", "pa-only"):
        connection.send_result(msg["id"], {"ok": True, "physicalAddress": target_pa, "mode": mode, "updatedProgramming": updated_prog, "deviceInfo": info, "steps": steps, "summary": f"Gerät {target_pa} über HA xknx geprüft (Maske {info.get('maskVersion', '—')})."})
        return
    if not writes:
        steps.append({"order": order, "service": "Memory-Image Check", "detail": msg.get("reason_if_unavailable") or "Kein unverschlüsseltes .knxprod Memory-Layout vorhanden.", "ok": False})
        connection.send_result(msg["id"], {"ok": False, "physicalAddress": target_pa, "mode": mode, "updatedProgramming": updated_prog, "deviceInfo": info, "steps": steps, "summary": "Kein unverschlüsseltes .knxprod Memory-Layout vorhanden."})
        return
    write_ok = True
    async with xknx.management.connection(address=IndividualAddress(target_pa)) as p2p:
        for op in writes:
            raw_bytes = bytes.fromhex(str(op["dataHex"]).replace(" ", ""))
            if not raw_bytes or len(raw_bytes) > 12:
                continue
            await _p2p_send_data(p2p, apci.MemoryWrite(address=int(op["address"]), data=raw_bytes))
            rb_resp = await _p2p_request(p2p, apci.MemoryRead(address=int(op["address"]), count=len(raw_bytes)), apci.MemoryResponse)
            rb_bytes = bytes(getattr(rb_resp, "data", b"") or b"")
            ok = rb_bytes == raw_bytes
            if not ok:
                write_ok = False
            steps.append({"order": order, "service": "A_Memory_Write + Verify", "detail": op.get("label", "Segment"), "ok": ok})
            order += 1
    await procedures.dm_restart(xknx, IndividualAddress(target_pa))
    steps.append({"order": order, "service": "A_Restart", "detail": f"Gerät {target_pa} neu gestartet.", "ok": True})
    if write_ok:
        updated_prog.update({"Prg": True, "Par": True, "Grp": True, "Cfg": True})
    connection.send_result(msg["id"], {"ok": write_ok, "physicalAddress": target_pa, "mode": mode, "updatedProgramming": updated_prog, "deviceInfo": info, "steps": steps, "summary": f"Download über HA xknx für {target_pa} {'abgeschlossen' if write_ok else 'fehlgeschlagen'}."})


@websocket_api.websocket_command({vol.Required("type"): "libreknx_ha/scan_line", vol.Optional("area", default=1): int, vol.Optional("line", default=1): int, vol.Optional("start_device", default=0): int, vol.Optional("end_device", default=31): int})
@websocket_api.async_response
async def ws_scan_line(hass: HomeAssistant, connection: websocket_api.ActiveConnection, msg: dict[str, Any]) -> None:
    xknx = _get_xknx(hass)
    if xknx is None:
        connection.send_error(msg["id"], "knx_not_loaded", "HA KNX (xknx) ist nicht aktiv.")
        return
    area, line, start_dev, end_dev = int(msg["area"]), int(msg["line"]), int(msg["start_device"]), int(msg["end_device"])
    if end_dev < start_dev or (end_dev - start_dev + 1) > 64:
        connection.send_error(msg["id"], "invalid_range", "Maximal 64 Geräteadressen pro Bus-Scan.")
        return
    devices = []
    for dev in range(start_dev, end_dev + 1):
        pa = f"{area}.{line}.{dev}"
        try:
            info = await asyncio.wait_for(_read_ha_device_info(xknx, pa, probe_timeout=1.8, prop_timeout=1.5), timeout=5.5)
            if info.get("reachable"):
                devices.append(info)
        except (AttributeError, TypeError, NameError, ImportError, SyntaxError) as fatal_err:
            connection.send_error(msg["id"], "scan_failed", f"Interner xknx-Fehler beim Bus-Scan ({pa}): {fatal_err}")
            return
        except Exception:
            continue
    connection.send_result(msg["id"], {"ok": True, "devices": devices})


@websocket_api.websocket_command({vol.Required("type"): "libreknx_ha/read_memory", vol.Required("physical_address"): str, vol.Required("address"): int, vol.Required("length"): int})
@websocket_api.async_response
async def ws_read_memory(hass: HomeAssistant, connection: websocket_api.ActiveConnection, msg: dict[str, Any]) -> None:
    xknx = _get_xknx(hass)
    if xknx is None:
        connection.send_error(msg["id"], "knx_not_loaded", "HA KNX (xknx) ist nicht aktiv.")
        return
    from xknx.telegram import IndividualAddress, apci
    target_pa, start_addr, total_len = msg["physical_address"], max(0, min(0xFFFF, int(msg["address"]))), max(1, min(256, int(msg["length"])))
    collected: list[int] = []
    try:
        async with xknx.management.connection(address=IndividualAddress(target_pa)) as p2p:
            offset = 0
            while offset < total_len:
                chunk_len = min(12, total_len - offset)
                chunk_resp = await _p2p_request(p2p, apci.MemoryRead(address=(start_addr + offset) & 0xFFFF, count=chunk_len), apci.MemoryResponse)
                chunk_bytes = bytes(getattr(chunk_resp, "data", b"") or b"")
                if not chunk_bytes:
                    break
                collected.extend(int(b) & 0xFF for b in chunk_bytes)
                offset += len(chunk_bytes)
        connection.send_result(msg["id"], {"ok": True, "result": {"physicalAddress": target_pa, "address": start_addr, "length": len(collected), "dataHex": bytes(collected).hex(" ").upper(), "bytes": collected}})
    except Exception as err:
        connection.send_result(msg["id"], {"ok": False, "result": {"physicalAddress": target_pa, "address": start_addr, "length": len(collected), "dataHex": bytes(collected).hex(" ").upper(), "bytes": collected, "error": str(err)}})


@websocket_api.websocket_command({vol.Required("type"): "libreknx_ha/openknx_ft_info", vol.Required("physical_address"): str})
@websocket_api.async_response
async def ws_openknx_ft_info(hass: HomeAssistant, connection: websocket_api.ActiveConnection, msg: dict[str, Any]) -> None:
    xknx = _get_xknx(hass)
    if xknx is None:
        connection.send_error(msg["id"], "knx_not_loaded", "HA KNX (xknx) ist nicht aktiv.")
        return
    from xknx.telegram import IndividualAddress, apci
    target_pa = msg["physical_address"]
    try:
        if not hasattr(apci, "FunctionPropertyCommand") or not hasattr(apci, "FunctionPropertyStateResponse"):
            connection.send_result(msg["id"], {"ok": False, "info": {"supported": False, "error": "xknx unterstützt keine FunctionProperties."}})
            return
        async with xknx.management.connection(address=IndividualAddress(target_pa)) as p2p:
            ver_resp = await _p2p_request(p2p, apci.FunctionPropertyCommand(object_index=159, property_id=100, data=b""), apci.FunctionPropertyStateResponse)
            rc = getattr(ver_resp, "return_code", 0)
            raw_ver = bytes(getattr(ver_resp, "data", b"") or b"")
            connection.send_result(msg["id"], {"ok": rc == 0 and bool(raw_ver), "info": {"supported": rc == 0 and bool(raw_ver), "versionHex": raw_ver.hex(" ").upper() if raw_ver else None, "listing": []}})
    except Exception as err:
        connection.send_result(msg["id"], {"ok": False, "info": {"supported": False, "error": str(err)}})
`;

  const panelJs = `class LibreKnxPanel extends HTMLElement {
  constructor() {
    super();
    this._hass = null;
    this._iframe = null;
    this._unsub = null;
    this._onMsg = this._handleMessage.bind(this);
  }
  connectedCallback() {
    window.addEventListener("message", this._onMsg);
    if (!this._iframe) {
      const iframe = document.createElement("iframe");
      iframe.setAttribute("src", "/libreknx_ha_static/app/index.html?mode=ha");
      iframe.setAttribute("title", "LibreKNX Workbench");
      iframe.style.cssText = "border:0;width:100%;height:100vh;display:block;";
      this._iframe = iframe;
      this.appendChild(iframe);
    }
  }
  disconnectedCallback() {
    window.removeEventListener("message", this._onMsg);
    if (typeof this._unsub === "function") this._unsub();
  }
  set hass(hass) {
    this._hass = hass;
  }
  async _handleMessage(event) {
    if (event.origin !== window.location.origin || !this._iframe || event.source !== this._iframe.contentWindow) return;
    const msg = event.data;
    if (!msg || typeof msg !== "object") return;
    if (msg.type === "libreknx-ha-handshake") {
      this._iframe.contentWindow.postMessage({ type: "libreknx-ha-ready" }, window.location.origin);
      if (this._hass?.connection && !this._unsub) {
        try {
          this._unsub = await this._hass.connection.subscribeMessage(
            (ev) => this._iframe.contentWindow.postMessage({ type: "libreknx-ha-telegram", telegram: ev }, window.location.origin),
            { type: "libreknx_ha/subscribe_telegrams" }
          );
        } catch (_e) {}
      }
    } else if (msg.type === "libreknx-ha-ws" && msg.requestId && msg.payload) {
      try {
        const result = await this._hass.callWS(msg.payload);
        this._iframe.contentWindow.postMessage({ type: "libreknx-ha-ws-result", requestId: msg.requestId, result }, window.location.origin);
      } catch (err) {
        this._iframe.contentWindow.postMessage({ type: "libreknx-ha-ws-result", requestId: msg.requestId, error: err?.message || "WS-Fehler" }, window.location.origin);
      }
    }
  }
}
if (!customElements.get("libreknx-panel")) customElements.define("libreknx-panel", LibreKnxPanel);
`;

  const readmeMd = `# LibreKNX für Home Assistant (HACS)

Diese Custom-Integration erweitert Home Assistant um das **LibreKNX**-Sidebar-Panel und nutzt direkt deine bestehende Home-Assistant-KNX-Integration (\`xknx\`) — ohne zweiten Tunnel zu belegen.

## Einrichtung
1. Repository in **HACS** als Benutzerdefiniertes Repository (Integration) hinzufügen & installieren.
2. Home Assistant neu starten.
3. Unter **Einstellungen → Geräte & Dienste → Integration hinzufügen → LibreKNX** einrichten (Config Flow).
4. Frontend einmalig mit \`npm run build:ha\` direkt nach \`custom_components/libreknx_ha/www/app\` bauen (bzw. im Repository bereits enthalten).
`;

  const mitLicense = `MIT License\n\nCopyright (c) 2026 LibreKNX Contributors\n`;
  const legalMd = `# Rechtliche Hinweise\n\nDieses Projekt steht in keiner Verbindung zur KNX Association cvba. ETS® und KNX® sind eingetragene Marken der KNX Association.\n`;

  zip.file('LICENSE', mitLicense);
  zip.file('LEGAL.md', legalMd);
  zip.file('hacs.json', JSON.stringify(hacsJson, null, 2));
  zip.file('README.md', readmeMd);
  zip.file('knx_generated.yaml', generateHomeAssistantKnxYaml(project));
  zip.file('custom_components/libreknx_ha/manifest.json', JSON.stringify(manifestJson, null, 2));
  zip.file('custom_components/libreknx_ha/const.py', constPy);
  zip.file('custom_components/libreknx_ha/config_flow.py', configFlowPy);
  zip.file('custom_components/libreknx_ha/strings.json', JSON.stringify(stringsJson, null, 2));
  zip.file('custom_components/libreknx_ha/translations/de.json', JSON.stringify(stringsJson, null, 2));
  zip.file('custom_components/libreknx_ha/__init__.py', initPy);
  zip.file('custom_components/libreknx_ha/www/libreknx-panel.js', panelJs);

  return zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });
}
