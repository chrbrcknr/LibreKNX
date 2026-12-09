import { parsePhysicalAddress } from './knxDpt.ts';

// TPCI control constants (KNX Vol 3/3/4)
export const TPCI_DATA_BROADCAST = 0x00; // T_Data_Broadcast / Unconnected
export const TPCI_CONNECT = 0x80; // UCD T_Connect
export const TPCI_DISCONNECT = 0x81; // UCD T_Disconnect
export const TPCI_ACK_BASE = 0xc2; // NCD T_ACK | (seq << 2)
export const TPCI_NAK_BASE = 0xc3; // NCD T_NAK | (seq << 2)

// APCI Management opcodes (10-bit APCI: top 2 bits in tpci[1:0], bottom 8 bits in apciByte)
export const APCI_INDIVIDUAL_ADDR_WRITE = 0x00c0;
export const APCI_INDIVIDUAL_ADDR_READ = 0x0100;
export const APCI_INDIVIDUAL_ADDR_RESPONSE = 0x0140;
export const APCI_MEMORY_READ = 0x0200; // low 4 bits = byte count (1..12)
export const APCI_MEMORY_RESPONSE = 0x0240;
export const APCI_MEMORY_WRITE = 0x0280; // low 4 bits = byte count (1..12)
export const APCI_DEVICE_DESCRIPTOR_READ = 0x0300;
export const APCI_DEVICE_DESCRIPTOR_RESPONSE = 0x0340;
export const APCI_RESTART = 0x0380;
export const APCI_PROPERTY_VALUE_READ = 0x03d5;
export const APCI_PROPERTY_VALUE_RESPONSE = 0x03d6;
export const APCI_PROPERTY_VALUE_WRITE = 0x03d7;
export const APCI_FUNCTION_PROPERTY_COMMAND = 0x02c7;
export const APCI_FUNCTION_PROPERTY_STATE_READ = 0x02c8;
export const APCI_FUNCTION_PROPERTY_STATE_RESPONSE = 0x02c9;

export function paToUint16(pa: string): number {
  const p = parsePhysicalAddress(pa);
  if (!p) throw new Error(`Ungültige physikalische Adresse: ${pa}`);
  return ((p.area & 0x0f) << 12) | ((p.line & 0x0f) << 8) | (p.device & 0xff);
}

export function uint16ToPa(val: number): string {
  return `${(val >> 12) & 0x0f}.${(val >> 8) & 0x0f}.${val & 0xff}`;
}

export interface DecodedManagementCemi {
  msgCode: number;
  srcPa: string;
  dstAddrUint16: number;
  isGroup: boolean;
  tpciByte: number;
  isControl: boolean; // T_Connect / T_Disconnect / T_ACK / T_NAK
  isConnectedData: boolean;
  seq: number;
  apci10: number;
  apciLow6: number;
  data: Buffer;
}

/**
 * Builds a raw cEMI L_Data.req frame for KNX Device Management (TPCI + optional APCI + payload).
 */
export function buildManagementCemiFrame(opts: {
  srcPa: string;
  dstUint16: number;
  isGroupDestination: boolean;
  tpciByte: number;
  apci10?: number;
  apciLowData?: number; // 0..63 low bits embedded in apci byte (e.g. count for MemoryRead/Write)
  payload?: Uint8Array;
  prioritySystem?: boolean;
}): Buffer {
  const srcUint16 = paToUint16(opts.srcPa);
  const payloadLen = opts.payload?.length ?? 0;
  const isControlOnly = opts.apci10 === undefined;
  const npduLen = isControlOnly ? 0 : 1 + payloadLen;

  const buf = Buffer.alloc(10 + npduLen);
  buf[0] = 0x11; // L_Data.req
  buf[1] = 0x00; // AddIL = 0
  buf[2] = opts.prioritySystem === false ? 0xbc : 0xb0; // System priority (0xB0) for management
  buf[3] = opts.isGroupDestination ? 0xe0 : 0x60; // Bit 7: 1=GA, 0=PA; Hop count=6
  buf.writeUInt16BE(srcUint16, 4);
  buf.writeUInt16BE(opts.dstUint16 & 0xffff, 6);
  buf[8] = npduLen;

  if (isControlOnly) {
    buf[9] = opts.tpciByte & 0xff;
  } else {
    const apci = opts.apci10!;
    const tpciHi = (opts.tpciByte & 0xfc) | ((apci >> 8) & 0x03);
    const apciByte =
      (apci & 0xc0) === 0xc0
        ? apci & 0xff
        : (apci & 0xc0) | ((opts.apciLowData ?? 0) & 0x3f);
    buf[9] = tpciHi;
    buf[10] = apciByte;
    if (opts.payload && payloadLen > 0) {
      Buffer.from(opts.payload).copy(buf, 11);
    }
  }
  return buf;
}

/**
 * Decodes an incoming cEMI frame into management TPCI/APCI fields.
 */
export function parseManagementCemiFrame(buf: Buffer): DecodedManagementCemi | null {
  if (buf.length < 10) return null;
  const msgCode = buf[0];
  const addIl = buf[1];
  const base = 2 + addIl;
  if (buf.length < base + 8) return null;

  const ctrl2 = buf[base + 1];
  const isGroup = (ctrl2 & 0x80) !== 0;
  const srcUint16 = buf.readUInt16BE(base + 2);
  const dstAddrUint16 = buf.readUInt16BE(base + 4);
  const npduLen = buf[base + 6];
  const tpciByte = buf[base + 7];

  const isControl = (tpciByte & 0x80) !== 0;
  const isConnectedData = (tpciByte & 0xc0) === 0x40;
  const seq = (tpciByte >> 2) & 0x0f;

  if (npduLen === 0 || buf.length < base + 9) {
    return {
      msgCode,
      srcPa: uint16ToPa(srcUint16),
      dstAddrUint16,
      isGroup,
      tpciByte,
      isControl,
      isConnectedData,
      seq,
      apci10: 0,
      apciLow6: 0,
      data: Buffer.alloc(0),
    };
  }

  const apciByte = buf[base + 8];
  const hi2 = tpciByte & 0x03;
  const rawFull10 = (hi2 << 8) | apciByte;
  const apci10 =
    hi2 >= 2 && (apciByte & 0xc0) === 0xc0 ? rawFull10 : (hi2 << 8) | (apciByte & 0xc0);
  const apciLow6 = apciByte & 0x3f;
  const dataLen = Math.max(0, Math.min(npduLen - 1, buf.length - (base + 9)));
  const data = buf.subarray(base + 9, base + 9 + dataLen);

  return {
    msgCode,
    srcPa: uint16ToPa(srcUint16),
    dstAddrUint16,
    isGroup,
    tpciByte,
    isControl,
    isConnectedData,
    seq,
    apci10,
    apciLow6,
    data,
  };
}
