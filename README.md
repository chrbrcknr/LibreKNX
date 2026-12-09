# LibreKNX

**LibreKNX** is a cross-platform, open-source KNX engineering workbench for the browser, Linux (`knxd`), standalone Docker servers, and **Home Assistant (HACS)**.

> **Independent Open-Source Project (MIT):** LibreKNX is built with custom TypeScript parsers under the MIT License. It is not affiliated with or endorsed by KNX Association cvba or any hardware manufacturer.

---

## Features

- **Project Interoperability**: Import and export unencrypted `.knxproj` project archives (KNX XML) and `.esf` files using custom MIT-licensed parsers. Supports project versioning/snapshots and multi-project merging.
- **Local Product Catalog (`.knxprod` / XML) & OpenKNX GitHub Import**:
  - Load unencrypted manufacturer product files (`.knxprod` and manufacturer XML) locally in your browser without uploading proprietary databases.
  - Fetch OpenKNX application releases directly via the built-in GitHub proxy (automatically unpacking `.zip` / `.knxprod` / `.xml` release bundles).
  - Signed or encrypted product containers are cleanly detected and never bypassed.
- **Topology, Addresses & DPT Validation**:
  - Clear visual separation between **Physical Addresses (`PA A.L.D`)** for hardware topology and **Group Addresses (`GA M/M/S`)** for logical bus functions.
  - Strict **DPT compatibility checks** before linking Communication Objects to Group Addresses (prevents bit-length or subtype mismatches such as `1.001` vs. `9.001` or `1.008`).
  - Dynamic device parameter editor supporting conditional `<Dynamic>` parameter trees, `<ModuleDef>` expansion, and validation ranges.
- **Bus Recovery & Virtual Test Bus (Rest-Bus Simulation)**:
  - **Bus Recovery**: Scan KNX lines (`A_DeviceDescriptor_Read`, Manufacturer ID, Serial Number, `AddressTable`, `AssociationTable`, and OpenKNX OFM Object 159) and reconstruct devices, Group Addresses, and Communication Object links into your active project or as a brand-new project.
  - **Virtual Test Bus**: Built-in server-side KNX rest-bus simulator answering real cEMI management frames (`A_IndividualAddress_Read/Write`, `T_Connect`, `A_DeviceDescriptor_Read`, `A_PropertyValue_Read`, `A_Memory_Read/Write`, `A_FunctionPropertyCommand` Obj 159, `A_Restart`) and `GroupValueRead -> GroupValueResponse` without requiring physical KNX hardware.
  - **Memory Inspector & Byte-Level Diff**: Inspect device memory segments, verify written vs. read-back bytes, and diagnose OpenKNX FileTransferModule (`OFM`, Object 159).
- **Live Bus & Group Monitor**: Real-time cEMI frame decoding, DPT encoding/decoding, group value cache, and telegram injection/simulator.
- **Multi-Mode Bus Connectivity**:
  - **KNXnet/IP** (Unicast Tunneling, Routing, and UDP Multicast LAN Discovery on `224.0.23.12:3671`)
  - **Linux `knxd`** bridge
  - **Home Assistant native KNX (`xknx`)** WebSocket bridge
  - **Virtual Test Bus** (built-in rest-bus simulator)
- **Customizable UI**: Resizable topology sidebar, device inspector, and table columns, bilingual **EN / DE** switcher, and light/dark themes.

---

## Quick Start (Local & Production Server)

**Prerequisites:** Node.js 20+ (Node.js 22 recommended)

```bash
npm install
npm run dev
```

Open `http://localhost:3000` in your browser. Server-side projects and custom catalogs are persisted locally in `./data` (configurable via `LIBREKNX_DATA_DIR`).

To build and run the bundled standalone server in production:

```bash
npm run build
npm run build:server
NODE_ENV=production PORT=3000 node dist-server/server.mjs
```

---

## Docker Server Setup (Self-Hosted)

LibreKNX includes a multi-stage `Dockerfile` and `docker-compose.yml` for self-hosting on Linux servers, NAS devices, or Raspberry Pi.

```bash
docker compose up -d --build
```

The web UI and API run on `http://localhost:3000` with persistent storage mounted at `./data -> /app/data` and an automatic health check at `/api/health`.

Or build and run directly with Docker:

```bash
docker build -t libreknx:latest .
docker run -d --name libreknx \
  -p 3000:3000 \
  -v libreknx_data:/app/data \
  -e LIBREKNX_DATA_DIR=/app/data \
  libreknx:latest
```

> **Linux LAN Discovery / KNXnet/IP Routing Note:** Standard Docker bridge networking isolates UDP multicast traffic (`224.0.23.12:3671`). For automatic LAN gateway discovery or KNXnet/IP Multicast Routing on a Linux host, uncomment `network_mode: host` in `docker-compose.yml` (or pass `--network host` to `docker run`). For Unicast KNXnet/IP Tunneling or the Virtual Test Bus, standard port mapping (`3000:3000`) is sufficient.

---

## Home Assistant Integration (HACS)

LibreKNX ships with a native Home Assistant custom component (`custom_components/libreknx_ha`, MIT-licensed) that:
1. Registers a **LibreKNX** panel directly in your Home Assistant sidebar (`panel_custom`, admin-only).
2. Reuses Home Assistant's already-configured **KNX integration** (`xknx`, `knx.send`, `knx.read`, `knx_event`) over the Home Assistant WebSocket API — **no second KNXnet/IP tunnel is required**.
3. Persists LibreKNX projects and imported catalogs directly in Home Assistant's `.storage`.

### Option 1: Install via HACS (Custom Repository)

> Requires **Home Assistant 2024.6.0+** and the native Home Assistant **KNX** integration configured.

1. If building from a source checkout, make sure the HACS frontend bundle is compiled first:
   ```bash
   npm install
   npm run build:ha
   ```
   *(This outputs the web app into `custom_components/libreknx_ha/www/app`.)*
2. In Home Assistant, open **HACS → Integrations → ⋮ (top right) → Custom repositories**.
3. Add your repository URL and select category **Integration**.
4. Search for **LibreKNX**, click **Download**, and restart Home Assistant.

### Option 2: Manual Installation / In-App HACS ZIP Export

1. Either copy `custom_components/libreknx_ha` from this repository (after running `npm run build:ha`), **or** click **Linux & HACS → Generate HACS Package (.zip)** inside the LibreKNX toolbar.
2. Place the `libreknx_ha` folder inside your Home Assistant configuration directory at:
   ```text
   <ha-config>/custom_components/libreknx_ha/
   ```
3. Restart Home Assistant.

### Enabling LibreKNX in Home Assistant

1. Ensure the built-in **KNX** integration is already active in Home Assistant.
2. Go to **Settings → Devices & Services → Add Integration**.
3. Search for **LibreKNX** and complete the setup flow.
4. **LibreKNX** now appears in the left Home Assistant sidebar and automatically connects to your active KNX bus bridge.

### Exporting `knx.yaml` for Home Assistant

Open **Linux & HACS** in the LibreKNX toolbar to preview, copy, or download a ready-to-use `knx.yaml` configuration generated from your project's Group Addresses and Data Point Types (`switch`, `light`, `cover`, `sensor`, etc.).

---

## Linux & `knxd` Integration

On Linux hosts running `knxd`, LibreKNX can connect via IP interface / `knxd` (`ipt:` / `ip:`) or run alongside `knxd` in Docker or native Node.js. See the **Linux & knxd** tab inside the **Linux & HACS** dialog for ready-to-copy service and connection snippets.

---

## Development, Testing & Build Scripts

```bash
npm run lint          # TypeScript typecheck (tsc --noEmit)
npm test              # Unit tests (parsers, DPT rules, bus recovery, virtual bus, GitHub helper)
npm run build         # Production frontend build -> dist/
npm run build:server  # Production backend bundle -> dist-server/server.mjs
npm run build:ha      # Frontend build for Home Assistant -> custom_components/libreknx_ha/www/app
```

---

## Environment Variables

See `.env.example` for optional runtime variables:

| Variable | Default | Description |
| --- | --- | --- |
| `PORT` | `3000` | HTTP server port |
| `HOST` | `0.0.0.0` | Bind address |
| `LIBREKNX_DATA_DIR` | `./data` | Directory for persisted server projects and custom catalogs |

---

## License, Trademarks & Safety

- **License:** Released under the [MIT License](./LICENSE) with no GPL copyleft dependencies.
- **Trademarks:** **KNX®** is a registered trademark of **KNX Association cvba** (Brussels). Any technical references are purely descriptive for interoperability.
- **Electrical Safety:** Provided *"AS IS"* without warranty of any kind. Modifications to live 230 V / 400 V building installations and KNX systems must only be inspected and commissioned by qualified electricians in accordance with applicable local electrical standards.
