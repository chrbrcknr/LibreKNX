import { DptCode } from '../types/knx';

export interface DptDefinition {
  code: DptCode;
  etsId: string; // e.g., DPST-1-1
  nameDe: string;
  nameEn: string;
  size: string;
  unit?: string;
}

export const DPT_DEFINITIONS: Record<DptCode, DptDefinition> = {
  '1.001': {
    code: '1.001',
    etsId: 'DPST-1-1',
    nameDe: 'Schalten (Ein/Aus)',
    nameEn: 'Switch (On/Off)',
    size: '1 Bit',
  },
  '1.008': {
    code: '1.008',
    etsId: 'DPST-1-8',
    nameDe: 'Auf / Ab',
    nameEn: 'Up / Down',
    size: '1 Bit',
  },
  '1.010': {
    code: '1.010',
    etsId: 'DPST-1-10',
    nameDe: 'Start / Stopp',
    nameEn: 'Start / Stop',
    size: '1 Bit',
  },
  '3.007': {
    code: '3.007',
    etsId: 'DPST-3-7',
    nameDe: 'Dimmen (relativ)',
    nameEn: 'Dimming control',
    size: '4 Bit',
  },
  '5.001': {
    code: '5.001',
    etsId: 'DPST-5-1',
    nameDe: 'Prozentwert (0–100 %)',
    nameEn: 'Scaling (0–100%)',
    size: '1 Byte',
    unit: '%',
  },
  '5.010': {
    code: '5.010',
    etsId: 'DPST-5-10',
    nameDe: 'Zählwert (0–255)',
    nameEn: 'Counter pulses (0–255)',
    size: '1 Byte',
  },
  '9.001': {
    code: '9.001',
    etsId: 'DPST-9-1',
    nameDe: 'Temperatur (°C)',
    nameEn: 'Temperature (°C)',
    size: '2 Byte',
    unit: '°C',
  },
  '9.004': {
    code: '9.004',
    etsId: 'DPST-9-4',
    nameDe: 'Beleuchtungsstärke (lx)',
    nameEn: 'Illuminance (lx)',
    size: '2 Byte',
    unit: 'lx',
  },
  '14.056': {
    code: '14.056',
    etsId: 'DPST-14-56',
    nameDe: 'Wirkleistung (W)',
    nameEn: 'Power (W)',
    size: '4 Byte',
    unit: 'W',
  },
  '16.001': {
    code: '16.001',
    etsId: 'DPST-16-1',
    nameDe: 'Zeichenkette (ASCII)',
    nameEn: 'Character string (ASCII)',
    size: '14 Byte',
  },
};

export function normalizeDptFromEts(raw?: string): DptCode {
  if (!raw) return '1.001';
  const tokens = raw.trim().split(/\s+/).filter(Boolean);
  const cleaned = tokens[0] ?? '';
  // Match DPST-1-1, DPT-1, 1.001, etc.
  for (const def of Object.values(DPT_DEFINITIONS)) {
    if (cleaned === def.code || cleaned === def.etsId) {
      return def.code;
    }
  }
  const dpstMatch = cleaned.match(/^DPST?-(\d+)(?:-(\d+))?$/i);
  if (dpstMatch) {
    const main = Number(dpstMatch[1]);
    const sub = Number(dpstMatch[2] ?? '1');
    const candidate = `${main}.${String(sub).padStart(3, '0')}` as DptCode;
    if (candidate in DPT_DEFINITIONS) {
      return candidate;
    }
    if (main === 1) return '1.001';
    if (main === 3) return '3.007';
    if (main === 5) return '5.001';
    if (main === 9) return '9.001';
    if (main === 14) return '14.056';
    if (main === 16) return '16.001';
  }
  return '1.001';
}

export interface DptCompatibilityResult {
  compatible: boolean;
  reason?: string;
  coSize: string;
  gaSize: string;
}

/**
 * Checks whether a Communication Object DPT and a Group Address DPT are compatible
 * before creating a link. Blocks mismatched bit sizes or incompatible DPT subtypes.
 */
export function checkDptCompatibility(
  coDpt: DptCode,
  gaDpt: DptCode,
  coSize?: string,
  gaAddress?: string
): DptCompatibilityResult {
  const coDef = DPT_DEFINITIONS[coDpt];
  const gaDef = DPT_DEFINITIONS[gaDpt];
  const resolvedCoSize = coSize || coDef?.size || '';
  const resolvedGaSize = gaDef?.size || '';

  if (coDpt === gaDpt) {
    return {
      compatible: true,
      coSize: resolvedCoSize,
      gaSize: resolvedGaSize,
    };
  }

  const gaLabel = gaAddress ? `GA ${gaAddress}` : 'die gewählte Gruppenadresse';
  if (coDef?.size && gaDef?.size && coDef.size !== gaDef.size) {
    return {
      compatible: false,
      coSize: resolvedCoSize,
      gaSize: resolvedGaSize,
      reason: `Inkompatible Bit-/Byte-Größe: KO erwartet DPT ${coDpt} (${coDef.size} · ${coDef.nameDe}), ${gaLabel} verwendet jedoch DPT ${gaDpt} (${gaDef.size} · ${gaDef.nameDe}). Verknüpfung verhindert.`,
    };
  }

  return {
    compatible: false,
    coSize: resolvedCoSize,
    gaSize: resolvedGaSize,
    reason: `Inkompatibler Datentyp: KO erwartet DPT ${coDpt} (${coDef?.nameDe ?? coDpt}), ${gaLabel} verwendet jedoch DPT ${gaDpt} (${gaDef?.nameDe ?? gaDpt}). Verknüpfung verhindert.`,
  };
}

export function formatPhysicalAddress(area: number, line: number, device: number): string {
  return `${area}.${line}.${device}`;
}

export function parsePhysicalAddress(addr: string): { area: number; line: number; device: number } | null {
  const m = addr.trim().match(/^(\d{1,2})\.(\d{1,2})\.(\d{1,3})$/);
  if (!m) return null;
  const area = Number(m[1]);
  const line = Number(m[2]);
  const device = Number(m[3]);
  if (area < 0 || area > 15 || line < 0 || line > 15 || device < 0 || device > 255) {
    return null;
  }
  return { area, line, device };
}

export function parseGroupAddress(addr: string): { main: number; middle: number; sub: number } | null {
  const m = addr.trim().match(/^(\d{1,2})\/(\d{1,2})\/(\d{1,3})$/);
  if (!m) return null;
  const main = Number(m[1]);
  const middle = Number(m[2]);
  const sub = Number(m[3]);
  if (main < 0 || main > 31 || middle < 0 || middle > 7 || sub < 0 || sub > 255) {
    return null;
  }
  return { main, middle, sub };
}

/**
 * Encodes a 3-level Group Address (main/middle/sub) to its 16-bit KNX integer representation.
 * Bits: MMMMM (5) | MMM (3) | SSSSSSSS (8)
 */
export function groupAddressToUint16(main: number, middle: number, sub: number): number {
  return ((main & 0x1f) << 11) | ((middle & 0x07) << 8) | (sub & 0xff);
}

/**
 * Decodes a 16-bit integer (used in ETS XML Address="2305") to 3-level Group Address components.
 */
export function uint16ToGroupAddress(val: number): { main: number; middle: number; sub: number; address: string } {
  const main = (val >> 11) & 0x1f;
  const middle = (val >> 8) & 0x07;
  const sub = val & 0xff;
  return { main, middle, sub, address: `${main}/${middle}/${sub}` };
}

/**
 * Encodes a human-friendly value into KNX payload hex bytes and formatted display string.
 */
export function encodeDptValue(dpt: DptCode, input: string | number | boolean): { hex: string; display: string } {
  if (dpt === '1.001' || dpt === '1.008' || dpt === '1.010') {
    const str = String(input).trim().toLowerCase();
    const isOn =
      input === true ||
      input === 1 ||
      str === '1' ||
      str === 'true' ||
      str === 'on' ||
      str === 'ein' ||
      str === 'ab' ||
      str === 'down' ||
      str === 'start';
    const bit = isOn ? 1 : 0;
    const hex = bit === 1 ? '01' : '00';
    if (dpt === '1.008') return { hex, display: bit ? 'Ab (1)' : 'Auf (0)' };
    if (dpt === '1.010') return { hex, display: bit ? 'Start (1)' : 'Stopp (0)' };
    return { hex, display: bit ? 'EIN (1)' : 'AUS (0)' };
  }

  if (dpt === '5.001') {
    const pct = Math.max(0, Math.min(100, Number(input) || 0));
    const byteVal = Math.round((pct / 100) * 255);
    const hex = byteVal.toString(16).toUpperCase().padStart(2, '0');
    return { hex, display: `${Math.round((byteVal / 255) * 100)} %` };
  }

  if (dpt === '5.010') {
    const num = Math.max(0, Math.min(255, Math.round(Number(input) || 0)));
    const hex = num.toString(16).toUpperCase().padStart(2, '0');
    return { hex, display: `${num}` };
  }

  if (dpt === '3.007') {
    const num = Number(input);
    const up = num >= 0;
    const step = Math.min(7, Math.max(1, Math.abs(Math.round(num)) || 4));
    const byteVal = (up ? 0x08 : 0x00) | (step & 0x07);
    return {
      hex: byteVal.toString(16).toUpperCase().padStart(2, '0'),
      display: `${up ? 'Heller' : 'Dunkler'} (Schritt ${step})`,
    };
  }

  if (dpt === '9.001' || dpt === '9.004') {
    const val = Number(input) || 0;
    // KNX 2-byte float: MEEE EMMM MMMM MMMM -> value = (0.01 * M) * 2^E
    let exp = 0;
    let mantissa = Math.round(val * 100);
    while (mantissa < -2048 || mantissa > 2047) {
      mantissa = Math.round(mantissa / 2);
      exp += 1;
      if (exp >= 15) break;
    }
    const sign = mantissa < 0 ? 1 : 0;
    const m11 = mantissa < 0 ? (mantissa + 2048) & 0x7ff : mantissa & 0x7ff;
    const raw = (sign << 15) | ((exp & 0x0f) << 11) | m11;
    const hi = ((raw >> 8) & 0xff).toString(16).toUpperCase().padStart(2, '0');
    const lo = (raw & 0xff).toString(16).toUpperCase().padStart(2, '0');
    const unit = dpt === '9.001' ? '°C' : 'lx';
    return { hex: `${hi} ${lo}`, display: `${val.toFixed(1)} ${unit}` };
  }

  if (dpt === '14.056') {
    const val = Number(input) || 0;
    const buf = new ArrayBuffer(4);
    new DataView(buf).setFloat32(0, val, false);
    const bytes = Array.from(new Uint8Array(buf)).map((b) =>
      b.toString(16).toUpperCase().padStart(2, '0')
    );
    return { hex: bytes.join(' '), display: `${val.toFixed(1)} W` };
  }

  // 16.001 ASCII string
  const text = String(input).slice(0, 14);
  const bytes: string[] = [];
  for (let i = 0; i < 14; i++) {
    const code = i < text.length ? text.charCodeAt(i) & 0x7f : 0;
    bytes.push(code.toString(16).toUpperCase().padStart(2, '0'));
  }
  return { hex: bytes.join(' '), display: text || '""' };
}

/**
 * Decodes raw KNX payload bytes into a human-friendly display string for the specified DPT.
 */
export function decodeDptPayload(dpt: DptCode, bytes: Uint8Array): string {
  if (bytes.length === 0) return '—';

  if (dpt === '1.001' || dpt === '1.008' || dpt === '1.010') {
    const bit = (bytes[0] & 0x01) === 1;
    if (dpt === '1.008') return bit ? 'Ab (1)' : 'Auf (0)';
    if (dpt === '1.010') return bit ? 'Start (1)' : 'Stopp (0)';
    return bit ? 'EIN (1)' : 'AUS (0)';
  }

  if (dpt === '3.007') {
    const up = (bytes[0] & 0x08) !== 0;
    const step = bytes[0] & 0x07;
    return step === 0 ? 'Stopp' : `${up ? 'Heller' : 'Dunkler'} (Schritt ${step})`;
  }

  if (dpt === '5.001') {
    const pct = Math.round((bytes[0] / 255) * 100);
    return `${pct} %`;
  }

  if (dpt === '5.010') {
    return `${bytes[0]}`;
  }

  if ((dpt === '9.001' || dpt === '9.004') && bytes.length >= 2) {
    const raw = (bytes[0] << 8) | bytes[1];
    const sign = (raw >> 15) & 0x01;
    const exp = (raw >> 11) & 0x0f;
    let mantissa = raw & 0x7ff;
    if (sign === 1) {
      mantissa = mantissa - 2048;
    }
    const val = 0.01 * mantissa * Math.pow(2, exp);
    const unit = dpt === '9.001' ? '°C' : 'lx';
    return `${val.toFixed(1)} ${unit}`;
  }

  if (dpt === '14.056' && bytes.length >= 4) {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const val = view.getFloat32(0, false);
    return `${val.toFixed(1)} W`;
  }

  if (dpt === '16.001') {
    let out = '';
    for (let i = 0; i < bytes.length; i++) {
      if (bytes[i] === 0) break;
      out += String.fromCharCode(bytes[i]);
    }
    return out || '""';
  }

  return Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, '0').toUpperCase())
    .join(' ');
}

/**
 * Builds a realistic KNX CEMI L_Data frame hex dump for the Bus Monitor.
 */
export function buildCemiFrame(
  source: string,
  destination: string,
  apci: 'GroupValueWrite' | 'GroupValueRead' | 'GroupValueResponse',
  payloadHex: string
): string {
  const src = parsePhysicalAddress(source) ?? { area: 1, line: 1, device: 1 };
  const dst = parseGroupAddress(destination) ?? { main: 0, middle: 0, sub: 1 };

  const srcInt = ((src.area & 0x0f) << 12) | ((src.line & 0x0f) << 8) | (src.device & 0xff);
  const dstInt = groupAddressToUint16(dst.main, dst.middle, dst.sub);

  const srcHex = `${((srcInt >> 8) & 0xff).toString(16).toUpperCase().padStart(2, '0')} ${(srcInt & 0xff).toString(16).toUpperCase().padStart(2, '0')}`;
  const dstHex = `${((dstInt >> 8) & 0xff).toString(16).toUpperCase().padStart(2, '0')} ${(dstInt & 0xff).toString(16).toUpperCase().padStart(2, '0')}`;

  const payloadParts = payloadHex.trim() ? payloadHex.trim().split(/\s+/) : [];
  const apciCode = apci === 'GroupValueRead' ? 0x00 : apci === 'GroupValueResponse' ? 0x40 : 0x80;

  if (apci === 'GroupValueRead') {
    // MessageCode 29 (L_Data.ind), AddInfoLen 00, Ctrl1 BC, Ctrl2 E0, Src, Dst, Len 01, TPCI/APCI 00 00
    return `29 00 BC E0 ${srcHex} ${dstHex} 01 00 00`;
  }

  if (payloadParts.length === 1 && parseInt(payloadParts[0], 16) <= 0x3f) {
    const val = parseInt(payloadParts[0], 16) & 0x3f;
    const apciByte = (apciCode | val).toString(16).toUpperCase().padStart(2, '0');
    return `29 00 BC E0 ${srcHex} ${dstHex} 01 00 ${apciByte}`;
  }

  const len = (1 + payloadParts.length).toString(16).toUpperCase().padStart(2, '0');
  const apciByte = apciCode.toString(16).toUpperCase().padStart(2, '0');
  return `29 00 BC E0 ${srcHex} ${dstHex} ${len} 00 ${apciByte} ${payloadParts.join(' ')}`.trim();
}
