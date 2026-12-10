import {
  CatalogItem,
  DptCode,
  KnxBusDeviceInfo,
  KnxBusMemoryReadResult,
  KnxBusProgramResult,
  KnxBusProgramStepResult,
  KnxDevice,
  KnxIpInterfaceConfig,
  KnxOpenKnxFileTransferInfo,
  KnxProject,
  KnxTelegram,
  KnxVirtualBusDeviceSummary,
} from '../types/knx';
import {
  buildCemiFrame,
  decodeDptPayload,
  encodeDptValue,
} from './knxDpt';
import {
  compileDeviceMemoryImage,
  decodeParametersFromMemoryRanges,
  getReadableParameterMemoryRanges,
} from './knxMemoryImage';
import type { ExtendedBusDeviceInfo } from '../core/busScanMerge';
import { suggestCatalogMatches } from '../core/catalogMatching';
import { formatPhysicalAddress } from './knxDpt';
import { resolveKnxManufacturerName } from './knxManufacturers';

export type RuntimeEnvironment = 'home-assistant' | 'standalone-server' | 'browser-only';

export interface BusConnectionInfo {
  runtime: RuntimeEnvironment;
  connected: boolean;
  connecting: boolean;
  label: string;
  gatewayHost?: string | null;
  gatewayPort?: number | null;
  connectionType?: string | null;
  channelId?: number | null;
  assignedPa?: string | null;
  rxCount?: number;
  txCount?: number;
  lastError?: string | null;
}

export interface DiscoveredKnxGateway {
  name: string;
  host: string;
  port: number;
  physicalAddress: string;
  macAddress: string;
  supportsTunneling: boolean;
  supportsRouting: boolean;
}

export interface SendTelegramPayload {
  sourceAddress: string;
  sourceName: string;
  destinationAddress: string;
  destinationName: string;
  apci: KnxTelegram['apci'];
  dpt: DptCode;
  value: string;
}

function bytesToHexStr(bytes: number[]): string {
  return bytes.map((b) => (b & 0xff).toString(16).padStart(2, '0').toUpperCase()).join(' ');
}

function hexStrToByteArray(hex: string): number[] {
  const clean = hex.replace(/[^0-9a-fA-F]/g, '');
  if (!clean || clean.length % 2 !== 0) return [];
  const out: number[] = [];
  for (let i = 0; i < clean.length; i += 2) {
    out.push(Number.parseInt(clean.slice(i, i + 2), 16));
  }
  return out;
}

function nowTimeStamp(): string {
  const now = new Date();
  return `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(
    2,
    '0'
  )}:${String(now.getSeconds()).padStart(2, '0')}.${String(now.getMilliseconds()).padStart(
    3,
    '0'
  )}`;
}

// Same-origin Home Assistant panel RPC helper
function callHaWs<T = unknown>(
  payload: Record<string, unknown>,
  timeoutMs = 8000
): Promise<T> {
  return new Promise((resolve, reject) => {
    if (typeof window === 'undefined' || window.parent === window) {
      reject(new Error('Kein Home-Assistant-Panel aktiv.'));
      return;
    }
    const requestId = `ha-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    const timer = window.setTimeout(() => {
      window.removeEventListener('message', handler);
      reject(new Error('Zeitüberschreitung bei Home-Assistant-WebSocket.'));
    }, timeoutMs);

    const handler = (event: MessageEvent) => {
      if (event.origin !== window.location.origin) return;
      const data = event.data as
        | { type?: string; requestId?: string; result?: T; error?: string }
        | undefined;
      if (!data || data.type !== 'libreknx-ha-ws-result' || data.requestId !== requestId) {
        return;
      }
      window.clearTimeout(timer);
      window.removeEventListener('message', handler);
      if (data.error) {
        reject(new Error(data.error));
      } else {
        resolve(data.result as T);
      }
    };

    window.addEventListener('message', handler);
    window.parent.postMessage(
      { type: 'libreknx-ha-ws', requestId, payload },
      window.location.origin
    );
  });
}

export async function detectRuntimeEnvironment(): Promise<BusConnectionInfo> {
  if (typeof window === 'undefined') {
    return {
      runtime: 'browser-only',
      connected: false,
      connecting: false,
      label: 'Browser-Simulator',
    };
  }

  const isHaFrame =
    window.location.search.includes('mode=ha') && window.parent !== window;

  if (isHaFrame) {
    // Handshake with <libreknx-panel>
    await new Promise<void>((resolve) => {
      let done = false;
      const timer = window.setTimeout(() => {
        if (!done) {
          done = true;
          window.removeEventListener('message', onReady);
          resolve();
        }
      }, 600);
      const onReady = (ev: MessageEvent) => {
        if (ev.origin !== window.location.origin) return;
        if ((ev.data as { type?: string })?.type === 'libreknx-ha-ready') {
          if (!done) {
            done = true;
            window.clearTimeout(timer);
            window.removeEventListener('message', onReady);
            resolve();
          }
        }
      };
      window.addEventListener('message', onReady);
      window.parent.postMessage({ type: 'libreknx-ha-handshake' }, window.location.origin);
    });

    try {
      const haStatus = await callHaWs<{
        knx_loaded?: boolean;
        connected?: boolean;
        connection_type?: string;
        gateway_host?: string | null;
        gateway_port?: number | null;
        own_address?: string | null;
      }>({ type: 'libreknx_ha/status' });
      const gwInfo = haStatus.gateway_host
        ? ` · ${haStatus.gateway_host}:${haStatus.gateway_port ?? 3671}`
        : '';
      return {
        runtime: 'home-assistant',
        connected: Boolean(haStatus.connected),
        connecting: false,
        label: haStatus.knx_loaded
          ? `HA KNX-Integration (${haStatus.connection_type || 'xknx'}${gwInfo})`
          : 'HA ohne konfigurierte KNX-Integration',
        gatewayHost: haStatus.gateway_host ?? null,
        gatewayPort: haStatus.gateway_port ?? null,
        connectionType: haStatus.connection_type ?? null,
        assignedPa: haStatus.own_address ?? null,
      };
    } catch {
      return {
        runtime: 'home-assistant',
        connected: false,
        connecting: false,
        label: 'Home Assistant Panel (verbinde...)',
      };
    }
  }

  // Probe Standalone Express server
  try {
    const resp = await fetch('/api/health', { cache: 'no-store' });
    if (resp.ok) {
      const json = (await resp.json()) as {
        ok?: boolean;
        runtime?: string;
        gateway?: {
          connected: boolean;
          connecting: boolean;
          mode: string;
          host: string;
          port: number;
          channelId: number | null;
          assignedPa: string | null;
          rxCount: number;
          txCount: number;
          lastError: string | null;
        };
      };
      if (json.ok && json.runtime === 'standalone-server') {
        const gw = json.gateway;
        const connectedLabel =
          gw?.connected && gw.mode === 'virtual'
            ? 'Virtueller Test-Bus (Rest-Bus aktiv)'
            : gw?.connected
            ? `Server-Bridge · ${gw.mode.toUpperCase()} (${gw.host}:${gw.port})`
            : 'Standalone-Server (Gateway bereit)';
        return {
          runtime: 'standalone-server',
          connected: Boolean(gw?.connected),
          connecting: Boolean(gw?.connecting),
          label: connectedLabel,
          gatewayHost: gw?.host ?? null,
          gatewayPort: gw?.port ?? null,
          channelId: gw?.channelId ?? null,
          assignedPa: gw?.assignedPa ?? null,
          rxCount: gw?.rxCount ?? 0,
          txCount: gw?.txCount ?? 0,
          lastError: gw?.lastError ?? null,
        };
      }
    }
  } catch {
    // No backend server reachable -> browser-only mode
  }

  return {
    runtime: 'browser-only',
    connected: false,
    connecting: false,
    label: 'Browser-Simulator (Offline)',
  };
}

export async function loadRemoteWorkspaceData(runtime: RuntimeEnvironment): Promise<{
  projects?: KnxProject[];
  catalog?: CatalogItem[];
  ipInterface?: KnxIpInterfaceConfig;
} | null> {
  if (runtime === 'home-assistant') {
    try {
      const data = await callHaWs<{ projects?: KnxProject[]; catalog?: CatalogItem[] }>({
        type: 'libreknx_ha/get_data',
      });
      return {
        projects: Array.isArray(data.projects) && data.projects.length > 0 ? data.projects : undefined,
        catalog: Array.isArray(data.catalog) ? data.catalog : undefined,
      };
    } catch {
      return null;
    }
  }

  if (runtime === 'standalone-server') {
    try {
      const [pRes, cRes, iRes] = await Promise.all([
        fetch('/api/projects'),
        fetch('/api/catalog'),
        fetch('/api/ip-interface'),
      ]);
      const pJson = pRes.ok ? ((await pRes.json()) as { projects?: KnxProject[] }) : {};
      const cJson = cRes.ok ? ((await cRes.json()) as { items?: CatalogItem[] }) : {};
      const iJson = iRes.ok ? ((await iRes.json()) as { config?: KnxIpInterfaceConfig }) : {};
      return {
        projects:
          Array.isArray(pJson.projects) && pJson.projects.length > 0 ? pJson.projects : undefined,
        catalog: Array.isArray(cJson.items) ? cJson.items : undefined,
        ipInterface: iJson.config,
      };
    } catch {
      return null;
    }
  }

  return null;
}

export async function saveRemoteProjects(
  runtime: RuntimeEnvironment,
  projects: KnxProject[]
): Promise<void> {
  if (runtime === 'home-assistant') {
    await callHaWs({ type: 'libreknx_ha/save_data', projects });
    return;
  }
  if (runtime === 'standalone-server') {
    await fetch('/api/projects', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ projects }),
    });
  }
}

export async function saveRemoteCatalog(
  runtime: RuntimeEnvironment,
  items: CatalogItem[]
): Promise<void> {
  if (runtime === 'home-assistant') {
    await callHaWs({ type: 'libreknx_ha/save_data', catalog: items });
    return;
  }
  if (runtime === 'standalone-server') {
    await fetch('/api/catalog', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ items }),
    });
  }
}

export async function saveRemoteIpInterface(
  runtime: RuntimeEnvironment,
  config: KnxIpInterfaceConfig
): Promise<void> {
  if (runtime !== 'standalone-server') return;
  await fetch('/api/ip-interface', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ config }),
  });
}

export async function discoverStandaloneGateways(): Promise<DiscoveredKnxGateway[]> {
  const resp = await fetch('/api/knx/discover', { method: 'POST' });
  if (!resp.ok) {
    throw new Error('LAN-Suche nach KNXnet/IP-Gateways fehlgeschlagen.');
  }
  const data = (await resp.json()) as { gateways?: DiscoveredKnxGateway[] };
  return data.gateways ?? [];
}

export async function connectStandaloneGateway(
  config: KnxIpInterfaceConfig
): Promise<BusConnectionInfo> {
  const resp = await fetch('/api/knx/connect', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ config }),
  });
  const data = (await resp.json()) as {
    ok?: boolean;
    error?: string;
    status?: {
      connected: boolean;
      connecting: boolean;
      mode: string;
      host: string;
      port: number;
      channelId: number | null;
      assignedPa: string | null;
      rxCount: number;
      txCount: number;
      lastError: string | null;
    };
  };
  if (!resp.ok) {
    throw new Error(data.error || 'Verbindung zum KNX-Gateway fehlgeschlagen.');
  }
  const gw = data.status;
  const connectedLabel =
    gw?.connected && gw.mode === 'virtual'
      ? 'Virtueller Test-Bus (Rest-Bus aktiv)'
      : gw?.connected
      ? `Server-Bridge · ${gw.mode.toUpperCase()} (${gw.host}:${gw.port})`
      : 'Standalone-Server (getrennt)';
  return {
    runtime: 'standalone-server',
    connected: Boolean(gw?.connected),
    connecting: Boolean(gw?.connecting),
    label: connectedLabel,
    gatewayHost: gw?.host ?? config.host,
    gatewayPort: gw?.port ?? config.port,
    channelId: gw?.channelId ?? null,
    assignedPa: gw?.assignedPa ?? null,
    rxCount: gw?.rxCount ?? 0,
    txCount: gw?.txCount ?? 0,
    lastError: gw?.lastError ?? null,
  };
}

export async function disconnectStandaloneGateway(): Promise<BusConnectionInfo> {
  const resp = await fetch('/api/knx/disconnect', { method: 'POST' });
  const data = (await resp.json()) as { status?: { host: string; port: number } };
  return {
    runtime: 'standalone-server',
    connected: false,
    connecting: false,
    label: 'Standalone-Server (getrennt)',
    gatewayHost: data.status?.host ?? null,
    gatewayPort: data.status?.port ?? null,
  };
}

export async function sendBusTelegram(
  runtime: RuntimeEnvironment,
  payload: SendTelegramPayload,
  nextSequence: number
): Promise<{ transmitted: boolean; telegram: KnxTelegram }> {
  const encoded =
    payload.apci === 'GroupValueRead'
      ? { hex: '', display: 'Leseanforderung (Read)' }
      : encodeDptValue(payload.dpt, payload.value);

  const localTelegram: KnxTelegram = {
    id: `TEL-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    timestamp: nowTimeStamp(),
    sequence: nextSequence,
    service: 'L_Data.ind',
    priority: 'Low',
    sourceAddress: payload.sourceAddress,
    sourceName: payload.sourceName,
    destinationAddress: payload.destinationAddress,
    destinationName: payload.destinationName,
    apci: payload.apci,
    dpt: payload.dpt,
    rawHex: encoded.hex || '—',
    decodedValue: encoded.display,
    cemiFrame: buildCemiFrame(
      payload.sourceAddress,
      payload.destinationAddress,
      payload.apci,
      encoded.hex
    ),
  };

  if (runtime === 'home-assistant') {
    const rawBytes = hexStrToByteArray(encoded.hex);
    const haPayload =
      payload.dpt.startsWith('1.') && rawBytes.length === 1
        ? rawBytes[0] & 0x01
        : rawBytes.length > 0
        ? rawBytes
        : 0;

    await callHaWs({
      type: 'libreknx_ha/send_telegram',
      address: payload.destinationAddress,
      apci: payload.apci,
      payload: haPayload,
    });
    return {
      transmitted: true,
      telegram: { ...localTelegram, service: 'L_Data.req', sourceName: 'HA KNX (xknx)' },
    };
  }

  if (runtime === 'standalone-server') {
    const resp = await fetch('/api/knx/send', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    const data = (await resp.json()) as {
      ok?: boolean;
      error?: string;
      transmitted?: boolean;
      telegram?: KnxTelegram;
    };
    if (!resp.ok) {
      throw new Error(data.error || 'Telegramm konnte nicht gesendet werden.');
    }
    return {
      transmitted: Boolean(data.transmitted),
      telegram: data.telegram ?? localTelegram,
    };
  }

  return { transmitted: false, telegram: localTelegram };
}

export function subscribeLiveBusEvents(
  runtime: RuntimeEnvironment,
  getGroupAddressMeta: (addr: string) => { name: string; dpt: DptCode } | undefined,
  callbacks: {
    onTelegram: (tel: KnxTelegram) => void;
    onStatus: (status: BusConnectionInfo) => void;
  }
): () => void {
  if (typeof window === 'undefined') return () => {};

  if (runtime === 'home-assistant') {
    let seq = 1000;
    const onMessage = (event: MessageEvent) => {
      if (event.origin !== window.location.origin) return;
      const data = event.data as {
        type?: string;
        telegram?: {
          sourceAddress: string;
          destinationAddress: string;
          apci: KnxTelegram['apci'];
          rawBytes: number[];
          service?: KnxTelegram['service'];
        };
      };
      if (data?.type !== 'libreknx-ha-telegram' || !data.telegram) return;
      const t = data.telegram;
      const meta = getGroupAddressMeta(t.destinationAddress);
      const dpt: DptCode = meta?.dpt ?? '1.001';
      const bytes = Uint8Array.from(t.rawBytes ?? []);
      const hex = bytesToHexStr(t.rawBytes ?? []);
      const decoded =
        t.apci === 'GroupValueRead'
          ? 'Leseanforderung (Read)'
          : decodeDptPayload(dpt, bytes);

      callbacks.onTelegram({
        id: `HA-TEL-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        timestamp: nowTimeStamp(),
        sequence: seq++,
        service: t.service ?? 'L_Data.ind',
        priority: 'Low',
        sourceAddress: t.sourceAddress,
        sourceName: `PA ${t.sourceAddress}`,
        destinationAddress: t.destinationAddress,
        destinationName: meta?.name || `GA ${t.destinationAddress}`,
        apci: t.apci,
        dpt,
        rawHex: hex || '—',
        decodedValue: decoded,
        cemiFrame: buildCemiFrame(
          t.sourceAddress,
          t.destinationAddress,
          t.apci,
          hex.replace(/\s+/g, '')
        ),
      });
    };
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }

  if (runtime === 'standalone-server' && typeof EventSource !== 'undefined') {
    const es = new EventSource('/api/knx/stream');
    es.addEventListener('telegram', (ev) => {
      try {
        const tel = JSON.parse((ev as MessageEvent).data) as KnxTelegram;
        callbacks.onTelegram(tel);
      } catch {
        // Ignore parse error
      }
    });
    es.addEventListener('status', (ev) => {
      try {
        const gw = JSON.parse((ev as MessageEvent).data) as {
          connected: boolean;
          connecting: boolean;
          mode: string;
          host: string;
          port: number;
          channelId: number | null;
          assignedPa: string | null;
          rxCount: number;
          txCount: number;
          lastError: string | null;
        };
        const connectedLabel =
          gw.connected && gw.mode === 'virtual'
            ? 'Virtueller Test-Bus (Rest-Bus aktiv)'
            : gw.connected
            ? `Server-Bridge · ${gw.mode.toUpperCase()} (${gw.host}:${gw.port})`
            : 'Standalone-Server (Gateway bereit)';
        callbacks.onStatus({
          runtime: 'standalone-server',
          connected: gw.connected,
          connecting: gw.connecting,
          label: connectedLabel,
          gatewayHost: gw.host,
          gatewayPort: gw.port,
          channelId: gw.channelId,
          assignedPa: gw.assignedPa,
          rxCount: gw.rxCount,
          txCount: gw.txCount,
          lastError: gw.lastError,
        });
      } catch {
        // Ignore parse error
      }
    });
    return () => es.close();
  }

  return () => {};
}

export async function scanBusProgrammingMode(
  runtime: RuntimeEnvironment,
  timeoutMs = 1800
): Promise<string[]> {
  if (runtime === 'home-assistant') {
    const res = await callHaWs<{ physicalAddresses?: string[] }>(
      { type: 'libreknx_ha/scan_programming_mode', timeout_s: timeoutMs / 1000 },
      timeoutMs + 4000
    );
    return res.physicalAddresses ?? [];
  }
  if (runtime === 'standalone-server') {
    const resp = await fetch('/api/knx/device/scan-prog-mode', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ timeoutMs }),
    });
    const data = (await resp.json()) as { error?: string; physicalAddresses?: string[] };
    if (!resp.ok) throw new Error(data.error || 'Programmiermodus-Scan fehlgeschlagen.');
    return data.physicalAddresses ?? [];
  }
  return [];
}

export async function readBusDeviceInfo(
  runtime: RuntimeEnvironment,
  physicalAddress: string
): Promise<KnxBusDeviceInfo> {
  if (runtime === 'home-assistant') {
    const res = await callHaWs<{ info?: KnxBusDeviceInfo }>(
      { type: 'libreknx_ha/read_device_info', physical_address: physicalAddress },
      12000
    );
    if (!res.info) {
      return { physicalAddress, reachable: false, error: 'Keine Antwort vom HA KNX-Bus.' };
    }
    return res.info;
  }
  if (runtime === 'standalone-server') {
    const resp = await fetch('/api/knx/device/read-info', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ physicalAddress }),
    });
    const data = (await resp.json()) as { error?: string; info?: KnxBusDeviceInfo };
    if (!resp.ok) {
      return {
        physicalAddress,
        reachable: false,
        error: data.error || 'Geräteabfrage fehlgeschlagen.',
      };
    }
    return data.info ?? { physicalAddress, reachable: false };
  }
  return {
    physicalAddress,
    reachable: false,
    error: 'Offline-Simulator aktiv (kein echtes KNX-Gateway verbunden).',
  };
}

export async function writeBusIndividualAddress(
  runtime: RuntimeEnvironment,
  physicalAddress: string
): Promise<{ ok: boolean; steps: KnxBusProgramStepResult[] }> {
  if (runtime === 'home-assistant') {
    return callHaWs<{ ok: boolean; steps: KnxBusProgramStepResult[] }>(
      { type: 'libreknx_ha/write_individual_address', physical_address: physicalAddress },
      12000
    );
  }
  if (runtime === 'standalone-server') {
    const resp = await fetch('/api/knx/device/write-pa', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ physicalAddress }),
    });
    const data = (await resp.json()) as {
      ok?: boolean;
      error?: string;
      steps?: KnxBusProgramStepResult[];
    };
    if (!resp.ok) throw new Error(data.error || 'PA-Zuweisung fehlgeschlagen.');
    return { ok: Boolean(data.ok), steps: data.steps ?? [] };
  }
  throw new Error('PA-Zuweisung erfordert ein verbundenes KNX-Gateway (Server oder Home Assistant).');
}

export async function programBusDevice(
  runtime: RuntimeEnvironment,
  busStatus: BusConnectionInfo,
  device: KnxDevice,
  project: KnxProject,
  mode: 'full' | 'partial' | 'pa-only' | 'verify'
): Promise<KnxBusProgramResult> {
  const physicalAddress = `${device.areaAddress}.${device.lineAddress}.${device.deviceAddress}`;

  if (runtime === 'home-assistant' && busStatus.connected) {
    const compiled = compileDeviceMemoryImage(device, project);
    return callHaWs<KnxBusProgramResult>(
      {
        type: 'libreknx_ha/program_device',
        physical_address: physicalAddress,
        mode,
        writes: compiled.writes,
        reason_if_unavailable: compiled.reasonIfUnavailable,
      },
      25000
    );
  }

  if (runtime === 'standalone-server' && busStatus.connected) {
    const resp = await fetch('/api/knx/device/program', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ device, project, mode }),
    });
    const data = (await resp.json()) as KnxBusProgramResult & { error?: string };
    if (!resp.ok) {
      throw new Error(data.error || 'Bus-Programmierung fehlgeschlagen.');
    }
    return data;
  }

  // Browser-only / disconnected simulator fallback — never hides that hardware wasn't touched
  return {
    ok: true,
    simulated: true,
    physicalAddress,
    mode,
    updatedProgramming: { Adr: true, Prg: true, Par: true, Grp: true, Cfg: true },
    steps: [
      {
        order: 1,
        service: 'Offline-Simulation',
        detail:
          runtime === 'browser-only'
            ? 'Kein Server/HA verbunden — Download nur im Projektstatus vorgemerkt.'
            : 'KNX-Gateway nicht verbunden — bitte zuerst unter IP-Interface verbinden.',
        ok: true,
      },
    ],
    summary: `Simulierter ${mode === 'full' ? 'Voll' : 'Teil'}-Download für PA ${physicalAddress} (kein aktives Bus-Gateway verbunden).`,
  };
}

export interface BusScanProgress {
  scanned: number;
  total: number;
  found: number;
  currentRange: string;
  aborted?: boolean;
}

export interface ScanBusLineOptions {
  area: number;
  line: number;
  startDevice: number;
  endDevice: number;
  chunkSize?: number;
  signal?: AbortSignal;
  onProgress?: (progress: BusScanProgress, devicesSoFar: KnxBusDeviceInfo[]) => void;
}

function mergeScannedDevices(
  target: Map<string, KnxBusDeviceInfo>,
  incoming: KnxBusDeviceInfo[]
): KnxBusDeviceInfo[] {
  for (const item of incoming) {
    target.set(item.physicalAddress, item);
  }
  return Array.from(target.values()).sort((a, b) => {
    const devA = Number(a.physicalAddress.split('.')[2] ?? 0);
    const devB = Number(b.physicalAddress.split('.')[2] ?? 0);
    return devA - devB;
  });
}

async function runChunkedBusScan(
  opts: ScanBusLineOptions,
  fetchChunk: (chunkStart: number, chunkEnd: number) => Promise<KnxBusDeviceInfo[]>
): Promise<KnxBusDeviceInfo[]> {
  const start = Math.max(0, Math.min(255, opts.startDevice));
  const end = Math.max(start, Math.min(255, opts.endDevice));
  const total = end - start + 1;
  const chunkSize = Math.max(1, Math.min(32, opts.chunkSize ?? 12));
  const byPa = new Map<string, KnxBusDeviceInfo>();

  let scanned = 0;
  for (let chunkStart = start; chunkStart <= end; chunkStart += chunkSize) {
    if (opts.signal?.aborted) {
      opts.onProgress?.(
        {
          scanned,
          total,
          found: byPa.size,
          currentRange: `${opts.area}.${opts.line}.${chunkStart}`,
          aborted: true,
        },
        Array.from(byPa.values())
      );
      break;
    }

    const chunkEnd = Math.min(end, chunkStart + chunkSize - 1);
    const currentRange = `${opts.area}.${opts.line}.${chunkStart}–${chunkEnd}`;
    opts.onProgress?.(
      {
        scanned,
        total,
        found: byPa.size,
        currentRange,
      },
      Array.from(byPa.values())
    );

    const chunkDevices = await fetchChunk(chunkStart, chunkEnd);
    const ordered = mergeScannedDevices(byPa, chunkDevices);
    scanned = Math.min(total, chunkEnd - start + 1);

    opts.onProgress?.(
      {
        scanned,
        total,
        found: ordered.length,
        currentRange,
        aborted: Boolean(opts.signal?.aborted),
      },
      ordered
    );
  }

  return Array.from(byPa.values()).sort((a, b) => {
    const devA = Number(a.physicalAddress.split('.')[2] ?? 0);
    const devB = Number(b.physicalAddress.split('.')[2] ?? 0);
    return devA - devB;
  });
}

export async function scanBusLine(
  runtime: RuntimeEnvironment,
  opts: ScanBusLineOptions
): Promise<KnxBusDeviceInfo[]> {
  if (runtime === 'home-assistant') {
    return runChunkedBusScan(opts, async (chunkStart, chunkEnd) => {
      const res = await callHaWs<{ devices?: KnxBusDeviceInfo[] }>(
        {
          type: 'libreknx_ha/scan_line',
          area: opts.area,
          line: opts.line,
          start_device: chunkStart,
          end_device: chunkEnd,
        },
        90000
      );
      return res.devices ?? [];
    });
  }
  if (runtime === 'standalone-server') {
    return runChunkedBusScan(opts, async (chunkStart, chunkEnd) => {
      const resp = await fetch('/api/knx/device/scan-line', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: opts.signal,
        body: JSON.stringify({
          area: opts.area,
          line: opts.line,
          startDevice: chunkStart,
          endDevice: chunkEnd,
        }),
      });
      const data = (await resp.json()) as { error?: string; devices?: KnxBusDeviceInfo[] };
      if (!resp.ok) {
        throw new Error(data.error || 'Linien-Bus-Scan fehlgeschlagen.');
      }
      return data.devices ?? [];
    });
  }
  throw new Error(
    'Linien-Bus-Scan erfordert eine aktive Verbindung zum Standalone-Server oder Home Assistant KNX-Gateway.'
  );
}

export async function readBusMemoryRange(
  runtime: RuntimeEnvironment,
  physicalAddress: string,
  address: number,
  length: number
): Promise<KnxBusMemoryReadResult> {
  if (runtime === 'home-assistant') {
    const res = await callHaWs<{ result?: KnxBusMemoryReadResult }>(
      {
        type: 'libreknx_ha/read_memory',
        physical_address: physicalAddress,
        address,
        length,
      },
      20000
    );
    if (!res.result) {
      return {
        physicalAddress,
        address,
        length: 0,
        dataHex: '',
        bytes: [],
        error: 'Keine Speicherantwort vom Home-Assistant KNX-Bus.',
      };
    }
    return res.result;
  }
  if (runtime === 'standalone-server') {
    const resp = await fetch('/api/knx/device/read-memory', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ physicalAddress, address, length }),
    });
    const data = (await resp.json()) as { error?: string; result?: KnxBusMemoryReadResult };
    if (!resp.ok) {
      return {
        physicalAddress,
        address,
        length: 0,
        dataHex: '',
        bytes: [],
        error: data.error || 'Speicherabfrage fehlgeschlagen.',
      };
    }
    return (
      data.result ?? {
        physicalAddress,
        address,
        length: 0,
        dataHex: '',
        bytes: [],
      }
    );
  }
  return {
    physicalAddress,
    address,
    length: 0,
    dataHex: '',
    bytes: [],
    error: 'Offline-Simulator aktiv (kein aktives KNX-Gateway verbunden).',
  };
}

export async function queryBusOpenKnxFileTransfer(
  runtime: RuntimeEnvironment,
  physicalAddress: string
): Promise<KnxOpenKnxFileTransferInfo> {
  if (runtime === 'home-assistant') {
    const res = await callHaWs<{ info?: KnxOpenKnxFileTransferInfo }>(
      { type: 'libreknx_ha/openknx_ft_info', physical_address: physicalAddress },
      12000
    );
    return (
      res.info ?? {
        supported: false,
        error: 'Keine Antwort von OpenKNX OFM über Home Assistant.',
      }
    );
  }
  if (runtime === 'standalone-server') {
    const resp = await fetch('/api/knx/device/openknx-ft-info', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ physicalAddress }),
    });
    const data = (await resp.json()) as { error?: string; info?: KnxOpenKnxFileTransferInfo };
    if (!resp.ok) {
      return {
        supported: false,
        error: data.error || 'OpenKNX OFM-Abfrage fehlgeschlagen.',
      };
    }
    return (
      data.info ?? {
        supported: false,
        error: 'Kein OpenKNX OFM-Modul erkannt.',
      }
    );
  }
  return {
    supported: false,
    error: 'Offline-Simulator aktiv (kein echtes KNX-Gateway verbunden).',
  };
}

export async function recoverBusLine(
  runtime: RuntimeEnvironment,
  opts: ScanBusLineOptions
): Promise<KnxBusDeviceInfo[]> {
  if (runtime === 'standalone-server') {
    return runChunkedBusScan(opts, async (chunkStart, chunkEnd) => {
      const resp = await fetch('/api/knx/device/recover-line', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: opts.signal,
        body: JSON.stringify({
          area: opts.area,
          line: opts.line,
          startDevice: chunkStart,
          endDevice: chunkEnd,
        }),
      });
      const data = (await resp.json()) as { error?: string; devices?: KnxBusDeviceInfo[] };
      if (!resp.ok) {
        throw new Error(data.error || 'Bus-Recovery-Scan fehlgeschlagen.');
      }
      return data.devices ?? [];
    });
  }
  return scanBusLine(runtime, opts);
}

export async function readBusDeviceParameters(
  runtime: RuntimeEnvironment,
  busInfo: KnxBusDeviceInfo,
  templateDevice: KnxDevice
): Promise<Array<{ paramId: string; label: string; value: string | number | boolean }>> {
  const ranges = getReadableParameterMemoryRanges(templateDevice);
  if (ranges.length === 0) return [];

  const readRanges: Array<{ address: number; bytes: number[] }> = [];
  for (const range of ranges) {
    const res = await readBusMemoryRange(runtime, busInfo.physicalAddress, range.address, range.length);
    if (!res.error && res.bytes.length > 0) {
      readRanges.push({ address: range.address, bytes: res.bytes });
    }
  }
  if (readRanges.length === 0) return [];

  const decoded = decodeParametersFromMemoryRanges(templateDevice, readRanges);
  return decoded.parameters.map((p) => ({
    paramId: p.id,
    label: p.label,
    value: p.value,
  }));
}

export interface ReadAllBusDevicesOptions {
  endDevice?: number;
  signal?: AbortSignal;
  onProgress?: (progress: { lineLabel: string; scanned: number; total: number; found: number }) => void;
}

export async function readAllBusDevicesAndParameters(
  runtime: RuntimeEnvironment,
  project: KnxProject,
  customCatalog: CatalogItem[],
  opts?: ReadAllBusDevicesOptions
): Promise<ExtendedBusDeviceInfo[]> {
  if (runtime === 'browser-only') {
    throw new Error(
      'Auslesen erfordert eine aktive Verbindung zum Standalone-Server (IP-Interface oder Virtueller Test-Bus) bzw. Home Assistant.'
    );
  }

  const areaById = new Map(project.areas.map((a) => [a.id, a.address]));
  const lineTargets = new Map<string, { area: number; line: number; endDevice: number }>();

  for (const line of project.lines) {
    const area = areaById.get(line.areaId) ?? 1;
    const key = `${area}.${line.address}`;
    const maxDev = project.devices
      .filter((d) => d.areaAddress === area && d.lineAddress === line.address)
      .reduce((m, d) => Math.max(m, d.deviceAddress), 0);
    lineTargets.set(key, {
      area,
      line: line.address,
      endDevice: opts?.endDevice ?? Math.max(63, Math.min(255, maxDev + 16)),
    });
  }

  if (lineTargets.size === 0) {
    lineTargets.set('1.1', { area: 1, line: 1, endDevice: opts?.endDevice ?? 63 });
  }

  const allFound: KnxBusDeviceInfo[] = [];
  for (const target of lineTargets.values()) {
    if (opts?.signal?.aborted) break;
    const found = await recoverBusLine(runtime, {
      area: target.area,
      line: target.line,
      startDevice: 0,
      endDevice: target.endDevice,
      chunkSize: 16,
      signal: opts?.signal,
      onProgress: (p) => {
        opts?.onProgress?.({
          lineLabel: `${target.area}.${target.line}`,
          scanned: p.scanned,
          total: p.total,
          found: allFound.length + p.found,
        });
      },
    });
    allFound.push(...found.filter((d) => d.reachable));
  }

  const deviceByPa = new Map<string, KnxDevice>(
    project.devices.map((d) => [formatPhysicalAddress(d.areaAddress, d.lineAddress, d.deviceAddress), d])
  );

  const extended: ExtendedBusDeviceInfo[] = [];
  for (const busInfo of allFound) {
    let templateDevice: KnxDevice | undefined = deviceByPa.get(busInfo.physicalAddress);
    if ((!templateDevice || !templateDevice.memoryMap) && customCatalog.length > 0) {
      const resolvedMfr = resolveKnxManufacturerName(busInfo.manufacturerId) || '';
      const dummyDev: KnxDevice = templateDevice ?? {
        id: `TEMP-${busInfo.physicalAddress}`,
        name: busInfo.recoveredProductName || resolvedMfr || '',
        manufacturer: resolvedMfr,
        orderNumber: '',
        description: '',
        areaAddress: Number(busInfo.physicalAddress.split('.')[0] ?? 1),
        lineAddress: Number(busInfo.physicalAddress.split('.')[1] ?? 1),
        deviceAddress: Number(busInfo.physicalAddress.split('.')[2] ?? 0),
        medium: 'TP',
        roomId: '',
        comObjects: [],
        parameters: [],
        programming: { Adr: true, Prg: true, Par: true, Grp: true, Cfg: true },
        lastModified: new Date().toISOString().slice(0, 10),
      };
      const matches = suggestCatalogMatches(dummyDev, customCatalog, 1);
      if (matches.length > 0 && matches[0].item.memoryMap) {
        templateDevice = {
          ...dummyDev,
          parameters: matches[0].item.defaultParameters.map((p) => ({ ...p })),
          memoryMap: matches[0].item.memoryMap,
        };
      }
    }

    let decodedParameters: Array<{ paramId: string; label: string; value: string | number | boolean }> | undefined;
    if (templateDevice && templateDevice.memoryMap) {
      try {
        decodedParameters = await readBusDeviceParameters(runtime, busInfo, templateDevice);
      } catch {
        // Parameter readback best-effort per device
      }
    }

    extended.push({
      ...busInfo,
      decodedParameters,
    });
  }

  return extended;
}

export async function fetchVirtualBusDevices(): Promise<KnxVirtualBusDeviceSummary[]> {
  const resp = await fetch('/api/knx/virtual-bus', { cache: 'no-store' });
  if (!resp.ok) return [];
  const data = (await resp.json()) as { devices?: KnxVirtualBusDeviceSummary[] };
  return data.devices ?? [];
}

export async function toggleVirtualBusProgMode(
  physicalAddress: string,
  state?: boolean
): Promise<KnxVirtualBusDeviceSummary[]> {
  const resp = await fetch('/api/knx/virtual-bus/toggle-prog', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ physicalAddress, state }),
  });
  const data = (await resp.json()) as { error?: string; devices?: KnxVirtualBusDeviceSummary[] };
  if (!resp.ok) throw new Error(data.error || 'Programmier-LED konnte nicht umgeschaltet werden.');
  return data.devices ?? [];
}

export async function seedVirtualBusFromProject(
  project: KnxProject
): Promise<KnxVirtualBusDeviceSummary[]> {
  const resp = await fetch('/api/knx/virtual-bus/seed-from-project', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ project }),
  });
  const data = (await resp.json()) as { error?: string; devices?: KnxVirtualBusDeviceSummary[] };
  if (!resp.ok) throw new Error(data.error || 'Projekt-Synchronisierung fehlgeschlagen.');
  return data.devices ?? [];
}

export async function resetVirtualBusDevices(): Promise<KnxVirtualBusDeviceSummary[]> {
  const resp = await fetch('/api/knx/virtual-bus/reset', { method: 'POST' });
  const data = (await resp.json()) as { error?: string; devices?: KnxVirtualBusDeviceSummary[] };
  if (!resp.ok) throw new Error(data.error || 'Zurücksetzen fehlgeschlagen.');
  return data.devices ?? [];
}

export interface OpenKnxRepoSummary {
  owner: string;
  repo: string;
  title: string;
  description: string;
}

export interface OpenKnxReleaseSummary {
  tagName: string;
  name: string;
  publishedAt: string;
  htmlUrl: string;
  assets: Array<{
    name: string;
    size: number;
    downloadUrl: string;
    contentType: string;
  }>;
}

export async function fetchOpenKnxRepositories(): Promise<{
  repos: OpenKnxRepoSummary[];
  source: string;
  warning?: string;
}> {
  const resp = await fetch('/api/catalog/openknx/repos', { cache: 'no-store' });
  if (!resp.ok) {
    throw new Error('OpenKNX-Repositories konnten nicht geladen werden.');
  }
  return (await resp.json()) as {
    repos: OpenKnxRepoSummary[];
    source: string;
    warning?: string;
  };
}

export async function fetchOpenKnxRepoReleases(
  owner: string,
  repo: string
): Promise<OpenKnxReleaseSummary[]> {
  const resp = await fetch(
    `/api/catalog/openknx/releases?owner=${encodeURIComponent(owner)}&repo=${encodeURIComponent(repo)}`,
    { cache: 'no-store' }
  );
  const data = (await resp.json()) as { error?: string; releases?: OpenKnxReleaseSummary[] };
  if (!resp.ok) {
    throw new Error(data.error || 'GitHub-Releases konnten nicht geladen werden.');
  }
  return data.releases ?? [];
}

export async function downloadOpenKnxReleaseAsset(
  downloadUrl: string,
  fileName: string
): Promise<{ fileName: string; bytes: Uint8Array }> {
  const resp = await fetch('/api/catalog/openknx/fetch-asset', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ downloadUrl, fileName }),
  });
  const data = (await resp.json()) as {
    error?: string;
    fileName?: string;
    base64?: string;
  };
  if (!resp.ok || !data.base64) {
    throw new Error(data.error || 'OpenKNX-Asset konnte nicht heruntergeladen werden.');
  }
  const binary = atob(data.base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return { fileName: data.fileName || fileName, bytes };
}
