import { KnxIpInterfaceConfig, KnxIpInterfaceMode, Language } from '../types/knx';
import { parsePhysicalAddress } from './knxDpt';

export const STORAGE_KEY_IP_INTERFACE = 'libreknx_ip_interface_v1';

export const DEFAULT_IP_INTERFACE_CONFIG: KnxIpInterfaceConfig = {
  mode: 'tunneling',
  label: 'KNXnet/IP Gateway',
  host: '192.168.1.50',
  port: 3671,
  localPhysicalAddress: '1.1.254',
  tunnelClientRange: '1.1.200:8',
  knxdUrl: 'ip:localhost',
  bridgeWsUrl: '',
  updatedAt: '2026-11-18T00:00:00.000Z',
};

export interface IpInterfaceValidationErrors {
  host?: string;
  port?: string;
  localPhysicalAddress?: string;
  tunnelClientRange?: string;
  knxdUrl?: string;
  bridgeWsUrl?: string;
}

const VALID_MODES: KnxIpInterfaceMode[] = ['tunneling', 'routing', 'knxd', 'virtual', 'simulator'];

export function isValidHostOrIp(raw: string): boolean {
  const value = raw.trim();
  if (!value || /\s/.test(value)) return false;

  // Check strict IPv4 if all characters are digits and dots
  if (/^\d+(\.\d+)*$/.test(value)) {
    const octets = value.split('.');
    if (octets.length !== 4) return false;
    return octets.every((part) => {
      if (!/^\d{1,3}$/.test(part)) return false;
      const num = Number(part);
      return num >= 0 && num <= 255;
    });
  }

  // Hostname (localhost, knx-gw.local, etc.)
  return /^[a-zA-Z0-9]([a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?(\.[a-zA-Z0-9]([a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?)*$/.test(
    value
  );
}

export function isValidPort(port: number): boolean {
  return Number.isInteger(port) && port >= 1 && port <= 65535;
}

export function isValidTunnelClientRange(raw: string): boolean {
  const value = raw.trim();
  if (!value) return false;
  const [addrPart, countPart] = value.split(':');
  if (!parsePhysicalAddress(addrPart)) return false;
  if (countPart !== undefined) {
    const count = Number(countPart);
    if (!Number.isInteger(count) || count < 1 || count > 32) return false;
  }
  return true;
}

export function validateIpInterfaceConfig(
  config: KnxIpInterfaceConfig,
  language: Language = 'de'
): IpInterfaceValidationErrors {
  const errors: IpInterfaceValidationErrors = {};
  const noNetworkSocket = config.mode === 'simulator' || config.mode === 'virtual';

  if (!noNetworkSocket) {
    const lowerHost = config.host.trim().toLowerCase();
    const isBlockedMetadata =
      lowerHost === 'metadata.google.internal' ||
      lowerHost.endsWith('.internal') ||
      /^169\.254\.\d{1,3}\.\d{1,3}$/.test(lowerHost);
    if (!isValidHostOrIp(config.host) || isBlockedMetadata) {
      errors.host =
        language === 'en'
          ? 'Enter a valid LAN IPv4 address or hostname (e.g. 192.168.1.50).'
          : 'Gültige LAN-IPv4-Adresse oder Hostname angeben (z. B. 192.168.1.50).';
    }
    if (!isValidPort(config.port)) {
      errors.port =
        language === 'en'
          ? 'Port must be an integer between 1 and 65535 (standard KNXnet/IP: 3671).'
          : 'Port muss eine Ganzzahl zwischen 1 und 65535 sein (Standard KNXnet/IP: 3671).';
    }
  }

  if (!parsePhysicalAddress(config.localPhysicalAddress)) {
    errors.localPhysicalAddress =
      language === 'en'
        ? 'Physical address must follow Area.Line.Device (e.g. 1.1.254).'
        : 'Physikalische Adresse muss Bereich.Linie.Gerät entsprechen (z. B. 1.1.254).';
  }

  if (!noNetworkSocket && !isValidTunnelClientRange(config.tunnelClientRange)) {
    errors.tunnelClientRange =
      language === 'en'
        ? 'Tunnel range must look like 1.1.200:8 (PA or PA:slots).'
        : 'Tunnel-Bereich im Format 1.1.200:8 angeben (PA oder PA:Slots).';
  }

  if (config.bridgeWsUrl.trim()) {
    const trimmedBridge = config.bridgeWsUrl.trim();
    if (!/^(wss?|https?):\/\/[^\s]+$/i.test(trimmedBridge)) {
      errors.bridgeWsUrl =
        language === 'en'
          ? 'Bridge endpoint must start with ws://, wss://, http://, or https://.'
          : 'Bridge-Endpunkt muss mit ws://, wss://, http:// oder https:// beginnen.';
    }
  }

  return errors;
}

export function deriveKnxdUrl(config: KnxIpInterfaceConfig): string {
  const explicit = config.knxdUrl.trim();
  if (explicit) return explicit;
  if (config.mode === 'tunneling') {
    return `ipt:${config.host.trim()}:${config.port}`;
  }
  if (config.mode === 'routing') {
    return `iptn:${config.host.trim() || '224.0.23.12'}:${config.port}`;
  }
  if (config.mode === 'knxd') {
    return `ip:${config.host.trim() || 'localhost'}:${config.port}`;
  }
  if (config.mode === 'virtual') {
    return 'virtual://rest-bus';
  }
  return 'ip:localhost';
}

export function buildKnxdDaemonCommand(config: KnxIpInterfaceConfig): string {
  const pa = config.localPhysicalAddress.trim() || '1.1.254';
  const range = config.tunnelClientRange.trim() || '1.1.200:8';
  const host = config.host.trim() || '192.168.1.50';
  const port = isValidPort(config.port) ? config.port : 3671;

  if (config.mode === 'virtual') {
    return '# Virtueller Server-Testbus aktiv (Rest-Bus-Simulation ohne Hardware)';
  }
  if (config.mode === 'simulator') {
    return '# Browser-Simulator aktiv — lokale knxd-Verbindung optional';
  }
  if (config.mode === 'routing') {
    return `knxd -e ${pa} -E ${range} -D -T -R -S -b iptn:${host}:${port}`;
  }
  if (config.mode === 'knxd') {
    return `knxd -e ${pa} -E ${range} -D -T -R -S -i ${port === 3671 ? 6720 : port}`;
  }
  return `knxd -e ${pa} -E ${range} -D -T -R -S -b ipt:${host}:${port}`;
}

export function formatInterfaceSummary(
  config: KnxIpInterfaceConfig,
  language: Language = 'de'
): string {
  if (config.mode === 'virtual') {
    return language === 'en'
      ? `Virtual Rest-Bus (PA ${config.localPhysicalAddress})`
      : `Virtueller Test-Bus (PA ${config.localPhysicalAddress})`;
  }
  if (config.mode === 'simulator') {
    return language === 'en'
      ? `Browser Simulator (PA ${config.localPhysicalAddress})`
      : `Browser-Simulator (PA ${config.localPhysicalAddress})`;
  }
  if (config.mode === 'routing') {
    return `KNXnet/IP Routing · ${config.host}:${config.port}`;
  }
  if (config.mode === 'knxd') {
    return `Linux knxd · ${config.host}:${config.port} (PA ${config.localPhysicalAddress})`;
  }
  return `KNXnet/IP Tunnel · ${config.host}:${config.port}`;
}

export function normalizeIpInterfaceConfig(raw: unknown): KnxIpInterfaceConfig {
  if (!raw || typeof raw !== 'object') {
    return { ...DEFAULT_IP_INTERFACE_CONFIG };
  }
  const obj = raw as Partial<KnxIpInterfaceConfig>;
  const mode: KnxIpInterfaceMode =
    obj.mode && VALID_MODES.includes(obj.mode) ? obj.mode : DEFAULT_IP_INTERFACE_CONFIG.mode;
  const portNum = Number(obj.port);

  return {
    mode,
    label:
      typeof obj.label === 'string' && obj.label.trim()
        ? obj.label.trim()
        : DEFAULT_IP_INTERFACE_CONFIG.label,
    host:
      typeof obj.host === 'string' && obj.host.trim()
        ? obj.host.trim()
        : mode === 'routing'
        ? '224.0.23.12'
        : mode === 'virtual'
        ? 'virtual-bus'
        : DEFAULT_IP_INTERFACE_CONFIG.host,
    port: isValidPort(portNum) ? portNum : DEFAULT_IP_INTERFACE_CONFIG.port,
    localPhysicalAddress:
      typeof obj.localPhysicalAddress === 'string' && parsePhysicalAddress(obj.localPhysicalAddress)
        ? obj.localPhysicalAddress.trim()
        : DEFAULT_IP_INTERFACE_CONFIG.localPhysicalAddress,
    tunnelClientRange:
      typeof obj.tunnelClientRange === 'string' && isValidTunnelClientRange(obj.tunnelClientRange)
        ? obj.tunnelClientRange.trim()
        : DEFAULT_IP_INTERFACE_CONFIG.tunnelClientRange,
    knxdUrl:
      typeof obj.knxdUrl === 'string'
        ? obj.knxdUrl.trim()
        : DEFAULT_IP_INTERFACE_CONFIG.knxdUrl,
    bridgeWsUrl: typeof obj.bridgeWsUrl === 'string' ? obj.bridgeWsUrl.trim() : '',
    projectDeviceId: typeof obj.projectDeviceId === 'string' ? obj.projectDeviceId : undefined,
    updatedAt:
      typeof obj.updatedAt === 'string' && obj.updatedAt
        ? obj.updatedAt
        : DEFAULT_IP_INTERFACE_CONFIG.updatedAt,
  };
}

export function loadIpInterfaceConfig(
  storage: Pick<Storage, 'getItem'> | null = typeof window !== 'undefined'
    ? window.localStorage
    : null
): KnxIpInterfaceConfig {
  if (!storage) return { ...DEFAULT_IP_INTERFACE_CONFIG };
  try {
    const raw = storage.getItem(STORAGE_KEY_IP_INTERFACE);
    if (!raw) return { ...DEFAULT_IP_INTERFACE_CONFIG };
    return normalizeIpInterfaceConfig(JSON.parse(raw));
  } catch {
    return { ...DEFAULT_IP_INTERFACE_CONFIG };
  }
}

export function saveIpInterfaceConfig(
  config: KnxIpInterfaceConfig,
  storage: Pick<Storage, 'setItem'> | null = typeof window !== 'undefined'
    ? window.localStorage
    : null
): KnxIpInterfaceConfig {
  const normalized = normalizeIpInterfaceConfig(config);
  if (storage) {
    try {
      storage.setItem(STORAGE_KEY_IP_INTERFACE, JSON.stringify(normalized));
    } catch {
      // Ignore quota errors
    }
  }
  return normalized;
}
