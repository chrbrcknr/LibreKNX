import type { KnxBusDeviceInfo, KnxBusScanEntry, KnxDevice, KnxProject } from '../types/knx.ts';
import { formatPhysicalAddress, parsePhysicalAddress } from './knxDpt.ts';

const KNX_MANUFACTURERS: Record<string, string> = {
  'M-0001': 'Siemens',
  'M-0002': 'ABB',
  'M-0004': 'Albrecht Jung',
  'M-0005': 'Bticino',
  'M-0007': 'Busch-Jaeger',
  'M-0008': 'Gira',
  'M-0009': 'Berker',
  'M-000A': 'Hager',
  'M-000B': 'Instabus / Siemens',
  'M-000C': 'Merten',
  'M-0024': 'Schneider Electric',
  'M-0032': 'Theben (Alt)',
  'M-0048': 'Theben',
  'M-004C': 'Bosch',
  'M-0064': 'Elsner Elektronik',
  'M-006B': 'Zennio',
  'M-0072': 'Mean Well',
  'M-007C': 'Enertex Bayern',
  'M-0083': 'MDT technologies',
  'M-0089': 'Eelectron',
  'M-00B0': 'Tense',
  'M-00C5': 'Weinzierl',
  'M-00C8': 'Peaknx',
  'M-00FA': 'OpenKNX / TAPKO',
  'M-0100': 'Selfbus',
};

const KNX_MASK_VERSIONS: Record<string, string> = {
  '0012': 'System 1 (BCU 1 · TP1)',
  '0013': 'System 1 (BCU 1.3 · TP1)',
  '0020': 'System 2 (BCU 2.0 · TP1)',
  '0021': 'System 2 (BCU 2.1 · TP1)',
  '0025': 'System 2 (BCU 2.5 · TP1)',
  '0701': 'System 7 (BIM M112 · TP1)',
  '0705': 'System 7.5 (TP1)',
  '07B0': 'System B (TP1)',
  '091A': 'KNX Linien-/Bereichskoppler (TP1)',
  '17B0': 'System B (Powerline PL110)',
  '27B0': 'System B (KNX RF)',
  '57B0': 'KNXnet/IP (System B)',
  '0AF0': 'OpenKNX / Custom Stack',
};

export function normalizeManufacturerCode(raw?: string): string | undefined {
  if (!raw) return undefined;
  const trimmed = raw.trim().toUpperCase();
  if (/^M-[0-9A-F]{4}$/.test(trimmed)) return trimmed;
  if (/^[0-9A-F]{1,4}$/.test(trimmed)) {
    return `M-${trimmed.padStart(4, '0')}`;
  }
  return trimmed;
}

export function resolveKnxManufacturerName(rawCode?: string): string {
  const norm = normalizeManufacturerCode(rawCode);
  if (!norm) return 'Unbekannter Hersteller';
  return KNX_MANUFACTURERS[norm] ?? norm;
}

export function resolveKnxMaskLabel(maskHex?: string): string {
  if (!maskHex) return 'Unbekannte Maskenversion';
  const clean = maskHex.trim().toUpperCase().replace(/^MV-/, '');
  return KNX_MASK_VERSIONS[clean] ?? `Maske 0x${clean}`;
}

export function reconcileScannedBusDevice(
  info: KnxBusDeviceInfo,
  project: KnxProject
): KnxBusScanEntry {
  const parsed = parsePhysicalAddress(info.physicalAddress);
  const existing = parsed
    ? project.devices.find(
        (d) =>
          d.areaAddress === parsed.area &&
          d.lineAddress === parsed.line &&
          d.deviceAddress === parsed.device
      )
    : undefined;

  const manufacturerName = info.manufacturerId
    ? resolveKnxManufacturerName(info.manufacturerId)
    : undefined;
  const maskLabel = info.maskVersion ? resolveKnxMaskLabel(info.maskVersion) : undefined;

  let status: KnxBusScanEntry['status'] = 'new';
  if (existing) {
    const existingMfg = existing.manufacturer.toLowerCase();
    const scannedMfg = (manufacturerName ?? '').toLowerCase();
    const mfgLooksDifferent =
      Boolean(scannedMfg) &&
      !scannedMfg.startsWith('m-') &&
      !existingMfg.includes(scannedMfg.split(' ')[0]) &&
      !scannedMfg.includes(existingMfg.split(' ')[0]);
    status = mfgLooksDifferent ? 'mismatch' : 'matched';
  }

  return {
    ...info,
    manufacturerName,
    maskLabel,
    matchingProjectDeviceId: existing?.id,
    matchingProjectDeviceName: existing?.name,
    status,
  };
}

export function buildProjectDeviceFromBusInfo(entry: KnxBusScanEntry): KnxDevice {
  const parsed = parsePhysicalAddress(entry.physicalAddress) ?? { area: 1, line: 1, device: 1 };
  const mfgName = entry.manufacturerName || resolveKnxManufacturerName(entry.manufacturerId);
  const maskClean = (entry.maskVersion || '').toUpperCase();
  const medium: KnxDevice['medium'] =
    maskClean === '57B0' ? 'IP' : maskClean === '27B0' ? 'RF' : 'TP';
  const isCoupler = maskClean === '091A' || maskClean === '57B0';
  const pa = formatPhysicalAddress(parsed.area, parsed.line, parsed.device);

  return {
    id: `D-SCAN-${parsed.area}-${parsed.line}-${parsed.device}-${Date.now().toString(36)}`,
    name: `${mfgName} (${pa})`,
    manufacturer: mfgName,
    orderNumber: entry.hardwareTypeHex
      ? `HW ${entry.hardwareTypeHex.replace(/\s+/g, '')}`
      : entry.maskVersion
        ? `MV-${entry.maskVersion}`
        : 'BUS-SCAN',
    description: [
      entry.maskLabel || (entry.maskVersion ? `Maske ${entry.maskVersion}` : 'Per Bus-Scan erkannt'),
      entry.serialNumberHex ? `SN ${entry.serialNumberHex}` : null,
      entry.manufacturerId ? `Hersteller-ID ${entry.manufacturerId}` : null,
    ]
      .filter(Boolean)
      .join(' · '),
    areaAddress: parsed.area,
    lineAddress: parsed.line,
    deviceAddress: parsed.device,
    medium,
    isCoupler,
    comObjects: [],
    parameters: [],
    programming: {
      Adr: true,
      Prg: entry.loadStates?.applicationProgram === 2,
      Par: entry.loadStates?.applicationProgram === 2,
      Grp: entry.loadStates?.addressTable === 2 && entry.loadStates?.associationTable === 2,
      Cfg: entry.loadStates?.applicationProgram === 2,
    },
    lastModified: new Date().toISOString().slice(0, 10),
  };
}
