import type { KnxDevice, KnxProject } from '../types/knx.ts';
import { groupAddressToUint16, parseGroupAddress } from './knxDpt.ts';
import { getVisibleComObjects, getVisibleParameters } from './parameterConditions.ts';

export interface KnxMemoryWriteOp {
  address: number;
  dataHex: string;
  label: string;
}

export interface MemorySegmentBuffer {
  label: string;
  baseAddress: number;
  bytes: number[];
  description: string;
}

export interface CompiledKnxMemoryImage {
  canWriteApplicationMemory: boolean;
  reasonIfUnavailable?: string;
  maskVersion?: string;
  physicalAddress: string;
  writes: KnxMemoryWriteOp[];
  totalBytes: number;
  addressTableCount: number;
  associationCount: number;
  parameterCount: number;
}

export interface DetailedCompiledKnxMemoryImage extends CompiledKnxMemoryImage {
  segmentPreviews: MemorySegmentBuffer[];
}

export type MemoryByteDiffStatus = 'match' | 'diff' | 'expected-only' | 'actual-only';

export interface MemoryDiffByteCell {
  offset: number;
  address: number;
  expected?: number;
  actual?: number;
  status: MemoryByteDiffStatus;
}

export interface MemoryDiffRow {
  rowAddress: number;
  cells: MemoryDiffByteCell[];
}

function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, '0').toUpperCase())
    .join(' ');
}

function hexToBytes(hex?: string): Uint8Array {
  if (!hex) return new Uint8Array(0);
  const clean = hex.replace(/[^0-9a-fA-F]/g, '');
  if (!clean || clean.length % 2 !== 0) return new Uint8Array(0);
  const out = new Uint8Array(clean.length / 2);
  for (let i = 0; i < out.length; i++) {
    out[i] = Number.parseInt(clean.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

/**
 * Packs a numeric or text value into a KNX memory buffer at (byteOffset, bitOffset, bitSize).
 * ETS XML bitOffset 0 starts at the MSB of byteOffset (standard ETS Memory layout).
 */
function packValueIntoBuffer(
  buf: Uint8Array,
  byteOffset: number,
  bitOffset: number,
  bitSize: number,
  rawValue: string | number | boolean,
  signed = false
): void {
  if (byteOffset < 0 || byteOffset >= buf.length || bitSize <= 0) return;

  if (typeof rawValue === 'string' && Number.isNaN(Number(rawValue)) && bitSize >= 24) {
    // ASCII text parameter
    const byteCount = Math.min(Math.floor(bitSize / 8), buf.length - byteOffset);
    for (let i = 0; i < byteCount; i++) {
      buf[byteOffset + i] = i < rawValue.length ? rawValue.charCodeAt(i) & 0xff : 0x00;
    }
    return;
  }

  let numVal = 0;
  if (typeof rawValue === 'boolean') {
    numVal = rawValue ? 1 : 0;
  } else {
    const parsed = Number(rawValue);
    numVal = Number.isFinite(parsed) ? Math.round(parsed) : 0;
  }

  if (signed && numVal < 0 && bitSize < 32) {
    numVal = (1 << bitSize) + numVal;
  }

  if (bitOffset === 0 && bitSize % 8 === 0) {
    const byteLen = bitSize / 8;
    for (let i = 0; i < byteLen; i++) {
      if (byteOffset + i >= buf.length) break;
      const shift = (byteLen - 1 - i) * 8;
      buf[byteOffset + i] = (numVal >>> shift) & 0xff;
    }
    return;
  }

  // Sub-byte or cross-byte bitfield packing (MSB-first within each byte, matching ETS)
  const mask = bitSize >= 31 ? 0x7fffffff : (1 << bitSize) - 1;
  const maskedVal = numVal & mask;
  for (let bit = 0; bit < bitSize; bit++) {
    const absBit = byteOffset * 8 + bitOffset + bit;
    const bIdx = Math.floor(absBit / 8);
    const bitInByte = 7 - (absBit % 8);
    if (bIdx < 0 || bIdx >= buf.length) continue;
    const srcBit = (maskedVal >>> (bitSize - 1 - bit)) & 1;
    if (srcBit) {
      buf[bIdx] |= 1 << bitInByte;
    } else {
      buf[bIdx] &= ~(1 << bitInByte) & 0xff;
    }
  }
}

function chunkMemoryWrites(
  baseAddress: number,
  bytes: Uint8Array,
  label: string,
  chunkSize = 12
): KnxMemoryWriteOp[] {
  const ops: KnxMemoryWriteOp[] = [];
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const slice = bytes.subarray(i, Math.min(bytes.length, i + chunkSize));
    if (slice.length === 0) continue;
    ops.push({
      address: (baseAddress + i) & 0xffff,
      dataHex: bytesToHex(slice),
      label: `${label} (+${i}..+${i + slice.length - 1})`,
    });
  }
  return ops;
}

/**
 * Compiles a KnxDevice's parameters, AddressTable, AssociationTable, and Segment buffers
 * including full raw byte previews for the Memory Inspector.
 */
export function compileDetailedMemoryPreview(
  device: KnxDevice,
  project: KnxProject
): DetailedCompiledKnxMemoryImage {
  const physicalAddress = `${device.areaAddress}.${device.lineAddress}.${device.deviceAddress}`;
  const map = device.memoryMap;

  if (!map || (map.segments.length === 0 && !map.addressTable && !map.associationTable)) {
    return {
      canWriteApplicationMemory: false,
      reasonIfUnavailable:
        'Für dieses Gerät liegt kein unverschlüsseltes .knxprod Memory-Layout (CodeSegment / AddressTable / Parameter-Offsets) vor. Physikalische Adresse (PA), Geräte-Prüfung (MaskVersion/Properties) und Restart lassen sich direkt auf dem Bus ausführen; vollständiger Applikations-Download erfordert das unverschlüsselte .knxprod-Layout.',
      physicalAddress,
      writes: [],
      segmentPreviews: [],
      totalBytes: 0,
      addressTableCount: 0,
      associationCount: 0,
      parameterCount: 0,
    };
  }

  const segmentBuffers = new Map<
    string,
    { baseAddr: number; buf: Uint8Array; name: string; paramHits: number; embeddedTables: string[] }
  >();
  for (const seg of map.segments) {
    const size = Math.max(0, Math.min(65535, seg.size || 0));
    if (size === 0) continue;
    const baseAddr = seg.isRelative
      ? seg.offset > 0
        ? seg.offset
        : 0x4000
      : seg.address ?? seg.offset ?? 0x0100;
    const buf = new Uint8Array(size);
    if (seg.initialDataHex) {
      const initBytes = hexToBytes(seg.initialDataHex);
      buf.set(initBytes.subarray(0, Math.min(initBytes.length, size)), 0);
    }
    segmentBuffers.set(seg.id, {
      baseAddr,
      buf,
      name: seg.name || seg.id,
      paramHits: 0,
      embeddedTables: [],
    });
  }

  // Patch live visible parameters into their exact segment offsets
  const visibleParams = getVisibleParameters(device.parameters);
  const paramById = new Map(visibleParams.map((p) => [p.id, p]));
  let patchedParams = 0;

  for (const memRef of map.parameterRefs) {
    const param = paramById.get(memRef.paramId);
    const seg = segmentBuffers.get(memRef.codeSegmentId);
    if (!param || !seg) continue;
    packValueIntoBuffer(
      seg.buf,
      memRef.offset,
      memRef.bitOffset,
      memRef.bitSize,
      param.value,
      memRef.signed
    );
    patchedParams += 1;
    seg.paramHits += 1;
  }

  // Build AddressTable & AssociationTable bytes
  const visibleCos = getVisibleComObjects(device.comObjects, device.parameters);
  const uniqueGaMap = new Map<string, number>();
  const associations: Array<{ tsap: number; asap: number }> = [];

  for (const co of visibleCos) {
    for (const gaId of co.groupAddressIds) {
      const ga = project.groupAddresses.find((g) => g.id === gaId);
      if (!ga) continue;
      let tsap = uniqueGaMap.get(ga.address);
      if (tsap === undefined) {
        tsap = uniqueGaMap.size + 1; // 1-based TSAP (entry 0 is own PA)
        uniqueGaMap.set(ga.address, tsap);
      }
      associations.push({ tsap, asap: co.number });
    }
  }

  const isSystemB = /07B0|17B0|27B0|0705/i.test(map.maskVersion || '');
  const ownPaUint16 =
    ((device.areaAddress & 0x0f) << 12) |
    ((device.lineAddress & 0x0f) << 8) |
    (device.deviceAddress & 0xff);

  const gaUint16List = Array.from(uniqueGaMap.keys())
    .map((addr) => parseGroupAddress(addr))
    .filter((p): p is NonNullable<typeof p> => Boolean(p))
    .map((p) => groupAddressToUint16(p.main, p.middle, p.sub));

  const writes: KnxMemoryWriteOp[] = [];
  const segmentPreviews: MemorySegmentBuffer[] = [];

  if (map.addressTable) {
    const entrySize = 2;
    const headerSize = isSystemB ? 2 : 1;
    const addrBuf = new Uint8Array(headerSize + (1 + gaUint16List.length) * entrySize);
    if (isSystemB) {
      addrBuf[0] = ((1 + gaUint16List.length) >> 8) & 0xff;
      addrBuf[1] = (1 + gaUint16List.length) & 0xff;
    } else {
      addrBuf[0] = (1 + gaUint16List.length) & 0xff;
    }
    addrBuf[headerSize] = (ownPaUint16 >> 8) & 0xff;
    addrBuf[headerSize + 1] = ownPaUint16 & 0xff;
    gaUint16List.forEach((gaVal, idx) => {
      const pos = headerSize + (1 + idx) * 2;
      addrBuf[pos] = (gaVal >> 8) & 0xff;
      addrBuf[pos + 1] = gaVal & 0xff;
    });

    const seg = map.addressTable.codeSegmentId
      ? segmentBuffers.get(map.addressTable.codeSegmentId)
      : undefined;
    const targetAddr = (seg?.baseAddr ?? 0x0116) + map.addressTable.offset;
    if (seg && map.addressTable.offset + addrBuf.length <= seg.buf.length) {
      seg.buf.set(addrBuf, map.addressTable.offset);
      seg.embeddedTables.push(`AddressTable (+0x${map.addressTable.offset.toString(16).toUpperCase()})`);
    } else {
      writes.push(...chunkMemoryWrites(targetAddr, addrBuf, 'AddressTable'));
      segmentPreviews.push({
        label: 'AddressTable',
        baseAddress: targetAddr,
        bytes: Array.from(addrBuf),
        description: `Eigene PA + ${gaUint16List.length} Gruppenadresse${gaUint16List.length === 1 ? '' : 'n'} (${addrBuf.length} Bytes)`,
      });
    }
  }

  if (map.associationTable) {
    const headerSize = isSystemB ? 2 : 1;
    const entrySize = isSystemB ? 4 : 2;
    const assocBuf = new Uint8Array(headerSize + associations.length * entrySize);
    if (isSystemB) {
      assocBuf[0] = (associations.length >> 8) & 0xff;
      assocBuf[1] = associations.length & 0xff;
      associations.forEach((a, idx) => {
        const pos = 2 + idx * 4;
        assocBuf[pos] = (a.tsap >> 8) & 0xff;
        assocBuf[pos + 1] = a.tsap & 0xff;
        assocBuf[pos + 2] = (a.asap >> 8) & 0xff;
        assocBuf[pos + 3] = a.asap & 0xff;
      });
    } else {
      assocBuf[0] = associations.length & 0xff;
      associations.forEach((a, idx) => {
        const pos = 1 + idx * 2;
        assocBuf[pos] = a.tsap & 0xff;
        assocBuf[pos + 1] = a.asap & 0xff;
      });
    }

    const seg = map.associationTable.codeSegmentId
      ? segmentBuffers.get(map.associationTable.codeSegmentId)
      : undefined;
    const targetAddr = (seg?.baseAddr ?? 0x0150) + map.associationTable.offset;
    if (seg && map.associationTable.offset + assocBuf.length <= seg.buf.length) {
      seg.buf.set(assocBuf, map.associationTable.offset);
      seg.embeddedTables.push(`AssociationTable (+0x${map.associationTable.offset.toString(16).toUpperCase()})`);
    } else {
      writes.push(...chunkMemoryWrites(targetAddr, assocBuf, 'AssociationTable'));
      segmentPreviews.push({
        label: 'AssociationTable',
        baseAddress: targetAddr,
        bytes: Array.from(assocBuf),
        description: `${associations.length} TSAP/ASAP-Verknüpfung${associations.length === 1 ? '' : 'en'} (${assocBuf.length} Bytes)`,
      });
    }
  }

  // Emit segment writes & full hex preview buffers
  for (const [, seg] of segmentBuffers) {
    writes.push(...chunkMemoryWrites(seg.baseAddr, seg.buf, `Segment ${seg.name}`));
    const descParts = [`${seg.buf.length} Bytes`];
    if (seg.paramHits > 0) descParts.push(`${seg.paramHits} Parameter`);
    if (seg.embeddedTables.length > 0) descParts.push(seg.embeddedTables.join(', '));
    segmentPreviews.push({
      label: `Segment ${seg.name}`,
      baseAddress: seg.baseAddr,
      bytes: Array.from(seg.buf),
      description: descParts.join(' · '),
    });
  }

  const totalBytes = writes.reduce((sum, op) => sum + hexToBytes(op.dataHex).length, 0);

  return {
    canWriteApplicationMemory: writes.length > 0,
    reasonIfUnavailable:
      writes.length > 0
        ? undefined
        : 'Keine schreibbaren Speichersegmente in dieser Produktbeschreibung gefunden.',
    maskVersion: map.maskVersion,
    physicalAddress,
    writes,
    segmentPreviews,
    totalBytes,
    addressTableCount: gaUint16List.length,
    associationCount: associations.length,
    parameterCount: patchedParams,
  };
}

/**
 * Compiles a KnxDevice's live parameters and linked Group Addresses into binary
 * KNX device memory write operations using the parsed `.knxprod` memoryMap.
 */
export function compileDeviceMemoryImage(
  device: KnxDevice,
  project: KnxProject
): CompiledKnxMemoryImage {
  const { segmentPreviews: _sp, ...compiled } = compileDetailedMemoryPreview(device, project);
  return compiled;
}

/**
 * Formats expected vs optional actual bus memory bytes into 16-byte rows with per-byte diff status.
 */
export function buildMemoryDiffLines(
  baseAddress: number,
  expectedBytes: number[],
  actualBytes?: number[]
): MemoryDiffRow[] {
  const maxLen = Math.max(expectedBytes.length, actualBytes?.length ?? 0);
  if (maxLen === 0) return [];

  const rows: MemoryDiffRow[] = [];
  for (let rowOffset = 0; rowOffset < maxLen; rowOffset += 16) {
    const end = Math.min(maxLen, rowOffset + 16);
    const cells: MemoryDiffByteCell[] = [];
    for (let i = rowOffset; i < end; i++) {
      const exp = i < expectedBytes.length ? expectedBytes[i] & 0xff : undefined;
      const act = actualBytes && i < actualBytes.length ? actualBytes[i] & 0xff : undefined;
      let status: MemoryByteDiffStatus;
      if (exp !== undefined && act !== undefined) {
        status = exp === act ? 'match' : 'diff';
      } else if (exp !== undefined) {
        status = 'expected-only';
      } else {
        status = 'actual-only';
      }
      cells.push({
        offset: i,
        address: (baseAddress + i) & 0xffff,
        expected: exp,
        actual: act,
        status,
      });
    }
    rows.push({
      rowAddress: (baseAddress + rowOffset) & 0xffff,
      cells,
    });
  }
  return rows;
}

export function summarizeMemoryDiff(rows: MemoryDiffRow[]): {
  matched: number;
  diff: number;
  expectedOnly: number;
  actualOnly: number;
  total: number;
} {
  let matched = 0;
  let diff = 0;
  let expectedOnly = 0;
  let actualOnly = 0;
  for (const row of rows) {
    for (const cell of row.cells) {
      if (cell.status === 'match') matched += 1;
      else if (cell.status === 'diff') diff += 1;
      else if (cell.status === 'expected-only') expectedOnly += 1;
      else actualOnly += 1;
    }
  }
  return {
    matched,
    diff,
    expectedOnly,
    actualOnly,
    total: matched + diff + expectedOnly + actualOnly,
  };
}

/**
 * Unpacks a raw numeric, boolean, select, or text value from a byte slice at (byteOffset, bitOffset, bitSize).
 */
export function unpackValueFromBuffer(
  buf: Uint8Array,
  byteOffset: number,
  bitOffset: number,
  bitSize: number,
  param: { type: KnxDevice['parameters'][number]['type']; options?: Array<{ value: string }> },
  signed = false
): string | number | boolean | null {
  if (byteOffset < 0 || byteOffset >= buf.length || bitSize <= 0) return null;

  if (param.type === 'text' && bitSize >= 8) {
    const byteCount = Math.min(Math.floor(bitSize / 8), buf.length - byteOffset);
    let out = '';
    for (let i = 0; i < byteCount; i++) {
      const code = buf[byteOffset + i];
      if (code === 0) break;
      out += String.fromCharCode(code);
    }
    return out;
  }

  let rawVal = 0;
  if (bitOffset === 0 && bitSize % 8 === 0) {
    const byteLen = Math.min(bitSize / 8, buf.length - byteOffset);
    if (byteLen <= 0) return null;
    for (let i = 0; i < byteLen; i++) {
      rawVal = (rawVal << 8) | (buf[byteOffset + i] & 0xff);
    }
  } else {
    for (let bit = 0; bit < bitSize; bit++) {
      const absBit = byteOffset * 8 + bitOffset + bit;
      const bIdx = Math.floor(absBit / 8);
      const bitInByte = 7 - (absBit % 8);
      if (bIdx < 0 || bIdx >= buf.length) return null;
      const bitVal = (buf[bIdx] >>> bitInByte) & 1;
      rawVal = (rawVal << 1) | bitVal;
    }
  }

  let numVal = rawVal >>> 0;
  if (signed && bitSize < 32) {
    const signBit = 1 << (bitSize - 1);
    if ((numVal & signBit) !== 0) {
      numVal = numVal - (1 << bitSize);
    }
  }

  if (param.type === 'boolean') {
    return numVal !== 0;
  }
  if (param.type === 'select') {
    const strNum = String(numVal);
    if (param.options && param.options.length > 0) {
      const exact = param.options.find((o) => o.value === strNum || Number(o.value) === numVal);
      if (exact) return exact.value;
      return param.options[0].value;
    }
    return strNum;
  }
  return numVal;
}

/**
 * Computes minimal contiguous bus memory read ranges covering a device's `.knxprod` parameter offsets.
 */
export function getReadableParameterMemoryRanges(
  device: KnxDevice
): Array<{ address: number; length: number }> {
  const map = device.memoryMap;
  if (!map || map.segments.length === 0 || map.parameterRefs.length === 0) return [];

  const segBaseById = new Map<string, { baseAddr: number; size: number }>();
  for (const seg of map.segments) {
    const size = Math.max(0, Math.min(65535, seg.size || 0));
    if (size === 0) continue;
    const baseAddr = seg.isRelative
      ? seg.offset > 0
        ? seg.offset
        : 0x4000
      : seg.address ?? seg.offset ?? 0x0100;
    segBaseById.set(seg.id, { baseAddr, size });
  }

  const intervals: Array<{ start: number; end: number }> = [];
  for (const ref of map.parameterRefs) {
    const seg = segBaseById.get(ref.codeSegmentId);
    if (!seg) continue;
    const absStart = (seg.baseAddr + ref.offset) & 0xffff;
    const byteLen = Math.max(1, Math.ceil((ref.bitOffset + ref.bitSize) / 8));
    intervals.push({ start: absStart, end: absStart + byteLen });
  }

  if (intervals.length === 0) return [];
  intervals.sort((a, b) => a.start - b.start);

  const merged: Array<{ address: number; length: number }> = [];
  let curStart = intervals[0].start;
  let curEnd = intervals[0].end;

  for (let i = 1; i < intervals.length; i++) {
    const iv = intervals[i];
    if (iv.start <= curEnd + 12 && Math.max(curEnd, iv.end) - curStart <= 128) {
      curEnd = Math.max(curEnd, iv.end);
    } else {
      merged.push({ address: curStart, length: Math.min(256, curEnd - curStart) });
      curStart = iv.start;
      curEnd = iv.end;
    }
  }
  merged.push({ address: curStart, length: Math.min(256, curEnd - curStart) });
  return merged;
}

/**
 * Decodes bus memory ranges back into live parameter values using the device's `.knxprod` memoryMap.
 */
export function decodeParametersFromMemoryRanges(
  device: KnxDevice,
  readRanges: Array<{ address: number; bytes: number[] }>
): { parameters: KnxDevice['parameters']; updatedCount: number } {
  const map = device.memoryMap;
  if (!map || map.segments.length === 0 || map.parameterRefs.length === 0 || readRanges.length === 0) {
    return { parameters: device.parameters, updatedCount: 0 };
  }

  const byteAtAddress = new Map<number, number>();
  for (const range of readRanges) {
    for (let i = 0; i < range.bytes.length; i++) {
      byteAtAddress.set((range.address + i) & 0xffff, range.bytes[i] & 0xff);
    }
  }

  const segById = new Map<string, { baseAddr: number; size: number }>();
  for (const seg of map.segments) {
    const size = Math.max(0, Math.min(65535, seg.size || 0));
    if (size === 0) continue;
    const baseAddr = seg.isRelative
      ? seg.offset > 0
        ? seg.offset
        : 0x4000
      : seg.address ?? seg.offset ?? 0x0100;
    segById.set(seg.id, { baseAddr, size });
  }

  const refByParamId = new Map(map.parameterRefs.map((r) => [r.paramId, r]));
  let updatedCount = 0;

  const nextParams = device.parameters.map((param) => {
    const ref = refByParamId.get(param.id);
    if (!ref) return param;
    const seg = segById.get(ref.codeSegmentId);
    if (!seg) return param;

    const absByteStart = (seg.baseAddr + ref.offset) & 0xffff;
    const byteLen = Math.max(1, Math.ceil((ref.bitOffset + ref.bitSize) / 8));
    const slice = new Uint8Array(byteLen);
    for (let i = 0; i < byteLen; i++) {
      const b = byteAtAddress.get((absByteStart + i) & 0xffff);
      if (b === undefined) return param;
      slice[i] = b;
    }

    const decoded = unpackValueFromBuffer(slice, 0, ref.bitOffset, ref.bitSize, param, ref.signed);
    if (decoded === null) return param;
    if (decoded !== param.value) {
      updatedCount += 1;
    }
    return {
      ...param,
      value: decoded,
    };
  });

  return {
    parameters: nextParams,
    updatedCount,
  };
}

