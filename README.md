# LibreKNX

**Open-source KNX engineering workbench for Home Assistant (HACS), Docker, Linux (`knxd`), and the browser.**

![Version 0.3.0](https://img.shields.io/badge/version-0.3.0-0284c7?style=flat-square)
![Home Assistant HACS](https://img.shields.io/badge/Home%20Assistant-HACS%20Integration-18bcf2?style=flat-square&logo=homeassistant&logoColor=white)
![License: MIT](https://img.shields.io/badge/license-MIT-16a34a?style=flat-square)
![TypeScript](https://img.shields.io/badge/TypeScript-React%20%2B%20Vite-3178c6?style=flat-square)

Manage KNX topology, buildings, group addresses, dynamic `.knxprod` device parameters, bus scans/merges, and live cEMI monitoring directly inside **Home Assistant** — reusing your existing `xknx` connection with **no second KNXnet/IP tunnel required** — or run LibreKNX standalone via Docker / Node.js.

> **Independent Open-Source Project (MIT):** LibreKNX is built with custom TypeScript parsers under the MIT License. It is not affiliated with or endorsed by KNX Association cvba or any hardware manufacturer.

---

## Works Natively in Home Assistant (HACS)

LibreKNX ships with the `custom_components/libreknx_ha` integration that embeds the full engineering workbench straight into your Home Assistant sidebar:

- **One-click sidebar panel** (`panel_custom`, admin-only) — no separate port or reverse proxy needed.
- **Reuses Home Assistant's native KNX integration (`xknx`)** via WebSocket API (`knx.send`, `knx.read`, live telegram subscription) — zero extra tunneling slots consumed.
- **Persistent HA storage** — projects and imported product catalogs live inside Home Assistant's `.storage`.
- **Automatic `knx.yaml` generator & HACS ZIP export** built directly into the toolbar (**Linux & HACS**).

<p align="center">
  <img src="docs/screenshots/home-assistant.png" alt="LibreKNX Home Assistant (HACS), Docker & Linux integration dialog showing HACS ZIP export and generated knx.yaml" width="900" />
</p>

### Quick Install in Home Assistant via HACS

> Requires **Home Assistant 2024.6.0+** with the built-in **KNX** integration configured.

1. Open **HACS → Integrations → ⋮ (top right) → Custom repositories**.
2. Add this GitHub repository URL and choose category **Integration**.
3. Search for **LibreKNX**, click **Download** (select release **v0.3.0**), and **restart Home Assistant**.
4. Go to **Settings → Devices & Services → Add Integration → LibreKNX**.
5. Click **LibreKNX** in the Home Assistant sidebar — it connects automatically to your active KNX bus bridge.

<details>
<summary><b>Alternative: Manual Install or Build from Source</b></summary>

- **From the app:** Click **Linux & HACS → Generate HACS Package (.zip)** and extract `libreknx_ha/` into `<ha-config>/custom_components/libreknx_ha/`.
- **From source:**
  ```bash
  npm install
  npm run build:ha   # compiles frontend into custom_components/libreknx_ha/www/app
  ```
  Then copy `custom_components/libreknx_ha` into `<ha-config>/custom_components/` and restart Home Assistant.

</details>

---

## Screenshots

### Bus Topology & Context-Sensitive Device Inspector
Clear separation of **Physical Addresses (`PA A.L.D`)**, line utilization overview, programming status flags (`Adr / Prg / Par / Grp / Cfg`), bus-scan/merge triggers, and live Communication Object + flag (`K / L / S / Ü / A / I`) inspector.

![LibreKNX Topology Overview and Device Inspector](docs/screenshots/topology.png)

### Dynamic Parameter Editor (Nested `.knxprod` Menus & Direct Download)
Structured multi-level parameter trees (e.g. MDT Glastaster II Smart), quick-find function filters, conditional `<Dynamic>` parameter visibility, change highlighting, and one-click **Download** / **Partial Download**.

![LibreKNX Dynamic Parameter Editor](docs/screenshots/parameters.png)

<table>
  <tr>
    <td width="50%">
      <strong>Group Addresses &amp; Linked Devices</strong><br />
      3-level structure with strict DPT validation. The right inspector adapts to the selected GA and lets you double-click any linked device to jump straight into its parameters.<br /><br />
      <img src="docs/screenshots/group-addresses.png" alt="Group Addresses view with context-sensitive inspector" />
    </td>
    <td width="50%">
      <strong>Buildings &amp; Floor-Disambiguated Spaces</strong><br />
      Always-visible form to create buildings, floors, rooms, and distribution boards, delete controls, floor-aware room labels (e.g. <code>Erdgeschoss › Flur</code>), and unified roots when merging projects.<br /><br />
      <img src="docs/screenshots/buildings.png" alt="Buildings view with space creation form and inspector" />
    </td>
  </tr>
  <tr>
    <td colspan="2">
      <strong>Live Bus &amp; Group Monitor</strong><br />
      Real-time cEMI raw-frame decoding, live group value cache, and integrated telegram sender (<code>GroupValueWrite</code> / <code>GroupValueRead</code>).<br /><br />
      <img src="docs/screenshots/bus-monitor.png" alt="Live KNX Bus and Group Monitor" />
    </td>
  </tr>
</table>

---

## Key Features (v0.3.0)

- **Own Product Catalog Only (No Built-in Standard Catalog)**
  - Clean workspace without hardcoded demo device catalogs — import your own unencrypted `.knxprod` / manufacturer XML files, OpenKNX GitHub releases, or JSON catalog backups.
  - Devices missing a catalog product are clearly flagged in the overview with automatic **name/order-number match suggestions** and one-click assignment.
- **Full Bus Read, Bus-Scan Merge & Parameter Download**
  - Read all devices on the bus including parameters and Group Address associations (**Read All Bus Devices**).
  - **Bus-Scan & Merge** compares discovered bus hardware against your project and highlights deviations (*New on Bus*, *Deviations*, *Identical*, *Project Only*) with per-device merge actions.
  - Direct **Download** / **Partial Download** buttons right inside the parameter editor.
- **Project Management, Undo/Redo & Navigation History**
  - Import and export unencrypted `.knxproj` archives (ETS XML) and `.esf` files, merge multiple projects into a single unified **Building** hierarchy, and save version snapshots.
  - Dedicated **Back**, **Undo**, and **Redo** buttons (plus keyboard shortcuts) across edits.
- **Context-Sensitive Properties Inspector**
  - Automatically switches between **Device** (Topology/Parameters), **Group Address** (with linked devices; double-click jumps to Parameters), and **Space / Room** (Buildings).
- **Virtual Test Bus & Multi-Mode Connectivity**
  - Built-in server-side rest-bus simulator (`A_DeviceDescriptor_Read`, `A_Memory_Read/Write`, `OFM` Obj 159, `GroupValueRead/Response`) for hardware-free testing.
  - Supports **Home Assistant native KNX (`xknx`)**, **KNXnet/IP** (Tunneling, Routing & UDP Multicast LAN Discovery on `224.0.23.12:3671`), **Linux `knxd`**, and **Virtual Test Bus**.
- **Customizable Bilingual UI**
  - German (**DE**) and English (**EN**) switcher, light/dark themes, and resizable sidebars, inspectors, and table columns.

---

## Standalone Server & Docker

If you prefer running LibreKNX outside Home Assistant (e.g. on a Linux server, NAS, or Raspberry Pi):

### Docker Compose

```bash
docker compose up -d --build
```

Open `http://localhost:3000`. Data persists in `./data -> /app/data` with health endpoint `/api/health`.

> **Multicast Discovery / Routing:** On Linux hosts, uncomment `network_mode: host` in `docker-compose.yml` if you need automatic UDP multicast gateway discovery (`224.0.23.12:3671`) or KNXnet/IP Routing. Unicast Tunneling and the Virtual Test Bus work with standard port mapping (`3000:3000`).

### Local Node.js (Node 20+ / 22 recommended)

```bash
npm install
npm run dev
```

Production build:

```bash
npm run build
npm run build:server
NODE_ENV=production PORT=3000 node dist-server/server.mjs
```

### Environment Variables

| Variable | Default | Description |
| --- | --- | --- |
| `PORT` | `3000` | HTTP server port |
| `HOST` | `0.0.0.0` | Bind address |
| `LIBREKNX_DATA_DIR` | `./data` | Storage directory for server projects and catalogs |

---

## Architecture Overview

Core domain logic is decoupled from the React interface so parsers, protocol encoding, and project commands can be tested independently:

```text
src/
├── core/         # Pure domain commands, undo/redo history, catalog matching, bus-scan merge
├── utils/        # .knxproj / .knxprod / .esf parsers, project merge, DPT & cEMI codecs, HA export
├── hooks/        # React state bridges (undo/redo, navigation history, column resizing)
├── server/       # Express API, JSON storage, KNXnet/IP transport, programmer & virtual test bus
├── components/   # React UI views, inspectors, and dialogs
└── i18n/         # DE / EN translations
custom_components/libreknx_ha/
                  # Native Home Assistant integration (HACS) + compiled frontend bundle (www/app)
```

---

## Development, Testing & Release Builds

```bash
npm run lint          # TypeScript typecheck (tsc --noEmit)
npm test              # Run all unit tests (core, parsers, DPT, bus recovery, virtual bus)
npm run build         # Production frontend build -> dist/
npm run build:server  # Production backend bundle -> dist-server/server.mjs
npm run build:ha      # Frontend bundle for Home Assistant -> custom_components/libreknx_ha/www/app
```

---

## Changelog

See [CHANGELOG.md](./CHANGELOG.md) for detailed release notes.

## License, Trademarks & Safety

- **License:** [MIT License](./LICENSE) — no GPL copyleft dependencies.
- **Trademarks:** **KNX®** is a registered trademark of **KNX Association cvba** (Brussels). Technical references are strictly descriptive for interoperability.
- **Electrical Safety:** Provided *"AS IS"* without warranty. Changes to live 230 V / 400 V installations and KNX systems must only be inspected and commissioned by qualified electricians according to applicable local standards.
