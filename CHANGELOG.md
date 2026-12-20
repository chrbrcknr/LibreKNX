# Changelog

All notable changes to **LibreKNX** are documented in this file.

## [0.3.0] - 2026-12-20

### Added
- **Full Bus Read & Parameter Adoption:** Added *"Alle Bus-Geräte auslesen"* / *"Read all bus devices"* in Topology and Bus-Scan to read discovered participants including parameters and group address links.
- **Parameter Download Action:** Added direct **Download** and **Partial Download** buttons inside the Parameter editor.
- **Bus-Scan Merge & Deviation Comparison:** Compare scanned bus devices against the active project (*New on Bus*, *Deviations*, *Identical*, *Project Only*) with per-device merge actions.
- **Catalog Assignment Status & Auto-Suggestions:** Devices missing a catalog product are highlighted in the overview with ranked suggestions based on designation/order number and one-click assignment.
- **Context-Sensitive Properties Inspector:** Adapts automatically per tab — shows linked devices for the selected Group Address (double-click jumps straight into the device's parameters), space/room details in Buildings, and device details in Topology/Parameters.
- **Navigation Back + Undo / Redo:** Added Back, Undo, and Redo toolbar controls with keyboard shortcuts.
- **Buildings View Enhancements:** Always-visible form for creating rooms/floors/distribution boards, delete controls for rooms, distribution boards, and floors, and floor disambiguation (e.g. `Erdgeschoss › Flur`) across room assignments.
- **Refreshed Documentation & Screenshots:** Added live screenshots covering Topology, Dynamic Parameters, Group Addresses, Buildings, Bus Monitor, and Home Assistant (HACS) integration in `README.md`.

### Changed
- **Removed Built-in Standard Catalog:** Only user-imported product databases (`.knxprod`, manufacturer XML, OpenKNX GitHub releases, or JSON catalog backups) are shown.
- **Unified Project Version:** Synchronized `package.json`, standalone server health endpoint, exported Home Assistant manifest template, and `custom_components/libreknx_ha/manifest.json` to **`0.3.0`**.
- **Test Script Coverage:** Updated `npm test` to include `src/core/*.test.ts` alongside `src/utils/*.test.ts`.

### Fixed
- **Merged Project Buildings:** Merging multiple projects now consolidates all root building nodes into one unified building instead of keeping separate source buildings.
- **Virtual Bus Scan Speed:** Optimized virtual bus probe timings for instant local testing while preserving full hardware timeouts for real KNXnet/IP gateways.

## [0.2.3] - 2026-12-10
- Synchronized patch version across package, standalone server, and Home Assistant integration before the 0.3.0 release.

## [0.2.2] - 2026-12-09
- Home Assistant WebSocket callback fix (`@callback`) and improved nested parameter tree handling for complex `.knxprod` devices (e.g. Glastaster II).
