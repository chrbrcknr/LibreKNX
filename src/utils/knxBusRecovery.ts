import type {
  ComObject,
  GroupAddress,
  GroupRange,
  KnxArea,
  KnxBusDeviceInfo,
  KnxBusRecoveredAssociation,
  KnxDevice,
  KnxLine,
  KnxProject,
} from '../types/knx.ts';
import { formatPhysicalAddress, parseGroupAddress, parsePhysicalAddress, uint16ToGroupAddress } from './knxDpt.ts';
import {
  buildProjectDeviceFromBusInfo,
  resolveKnxManufacturerName,
  resolveKnxMaskLabel,
} from './knxManufacturers.ts';

export function isSystemBMaskVersion(maskHex?: string): boolean {
  return /^(MV-)?(07B0|17B0|27B0|57B0|0705|0AF0)$/i.test((maskHex || '').trim());
}

/**
 * Decodes a raw KNX AddressTable memory slice into own PA + group addresses.
 * System B: [count_hi, count_lo, ownPa_hi, ownPa_lo, ga1_hi, ga1_lo, ...]
 * System 1/7: [count, ownPa_hi, ownPa_lo, ga1_hi, ga1_lo, ...]
 */
export function parseAddressTableBytes(
  bytes: number[],
  systemB = true
): { ownPa?: string; groupAddresses: string[] } {
  const headerLen = systemB ? 2 : 1;
  if (bytes.length < headerLen) return { groupAddresses: [] };

  const rawCount = systemB ? ((bytes[0] & 0xff) << 8) | (bytes[1] & 0xff) : bytes[0] & 0xff;
  if (rawCount === 0 || rawCount === 0xffff || (headerLen === 1 && rawCount === 0xff)) {
    return { groupAddresses: [] };
  }

  const maxPossible = Math.floor((bytes.length - headerLen) / 2);
  const entryCount = Math.min(rawCount, maxPossible);
  if (entryCount <= 0) return { groupAddresses: [] };

  const paVal = ((bytes[headerLen] & 0xff) << 8) | (bytes[headerLen + 1] & 0xff);
  const ownPa = `${(paVal >> 12) & 0x0f}.${(paVal >> 8) & 0x0f}.${paVal & 0xff}`;

  const groupAddresses: string[] = [];
  const seen = new Set<string>();
  for (let i = 1; i < entryCount; i++) {
    const pos = headerLen + i * 2;
    const gaVal = ((bytes[pos] & 0xff) << 8) | (bytes[pos + 1] & 0xff);
    if (gaVal === 0) continue;
    const ga = uint16ToGroupAddress(gaVal).address;
    if (!seen.has(ga)) {
      seen.add(ga);
      groupAddresses.push(ga);
    }
  }

  return { ownPa, groupAddresses };
}

/**
 * Decodes a raw KNX AssociationTable memory slice into TSAP -> ASAP (ComObject number) links.
 * System B: [count_hi, count_lo, tsap_hi, tsap_lo, asap_hi, asap_lo, ...]
 * System 1/7: [count, tsap, asap, ...]
 */
export function parseAssociationTableBytes(
  bytes: number[],
  systemB = true
): KnxBusRecoveredAssociation[] {
  const headerLen = systemB ? 2 : 1;
  const entryLen = systemB ? 4 : 2;
  if (bytes.length < headerLen) return [];

  const rawCount = systemB ? ((bytes[0] & 0xff) << 8) | (bytes[1] & 0xff) : bytes[0] & 0xff;
  if (rawCount === 0 || rawCount === 0xffff || (headerLen === 1 && rawCount === 0xff)) {
    return [];
  }

  const maxPossible = Math.floor((bytes.length - headerLen) / entryLen);
  const count = Math.min(rawCount, maxPossible);
  const out: KnxBusRecoveredAssociation[] = [];

  for (let i = 0; i < count; i++) {
    const pos = headerLen + i * entryLen;
    const tsap = systemB
      ? ((bytes[pos] & 0xff) << 8) | (bytes[pos + 1] & 0xff)
      : bytes[pos] & 0xff;
    const asap = systemB
      ? ((bytes[pos + 2] & 0xff) << 8) | (bytes[pos + 3] & 0xff)
      : bytes[pos + 1] & 0xff;
    if (tsap === 0) continue;
    out.push({ tsap, asap });
  }

  return out;
}

/**
 * Builds a reconstructed KnxDevice with placeholder ComObjects derived from recovered bus associations & GAs.
 */
export function buildRecoveredDevice(
  info: KnxBusDeviceInfo,
  gaIdByAddress: Map<string, string>
): KnxDevice {
  const mfgName = resolveKnxManufacturerName(info.manufacturerId);
  const maskLabel = info.maskVersion ? resolveKnxMaskLabel(info.maskVersion) : undefined;
  const baseDevice = buildProjectDeviceFromBusInfo({
    ...info,
    manufacturerName: mfgName,
    maskLabel,
    status: 'new',
  });

  if (info.recoveredProductName) {
    baseDevice.name = info.recoveredProductName;
  }

  const comObjectsByAsap = new Map<number, ComObject>();
  const associations = info.recoveredAssociations ?? [];
  const gaList = info.recoveredGroupAddresses ?? [];

  for (const assoc of associations) {
    const resolvedGa =
      assoc.groupAddress ||
      (assoc.tsap >= 1 && assoc.tsap <= gaList.length ? gaList[assoc.tsap - 1] : undefined);
    const gaId = resolvedGa ? gaIdByAddress.get(resolvedGa) : undefined;

    let co = comObjectsByAsap.get(assoc.asap);
    if (!co) {
      co = {
        id: `CO-REC-${baseDevice.areaAddress}-${baseDevice.lineAddress}-${baseDevice.deviceAddress}-${assoc.asap}`,
        number: assoc.asap,
        name: `KO ${assoc.asap}`,
        functionText: 'Aus Bus-Recovery rekonstruiert',
        objectSize: '1 Bit',
        dpt: '1.001',
        flags: { C: true, R: true, W: true, T: true, U: false, I: false },
        groupAddressIds: [],
      };
      comObjectsByAsap.set(assoc.asap, co);
    }

    if (gaId && !co.groupAddressIds.includes(gaId)) {
      co.groupAddressIds.push(gaId);
      if (!co.sendingGroupAddressId) {
        co.sendingGroupAddressId = gaId;
      }
    }
  }

  // Fallback if AddressTable was read without an AssociationTable
  if (comObjectsByAsap.size === 0 && gaList.length > 0) {
    gaList.forEach((gaAddr, idx) => {
      const gaId = gaIdByAddress.get(gaAddr);
      comObjectsByAsap.set(idx, {
        id: `CO-REC-${baseDevice.areaAddress}-${baseDevice.lineAddress}-${baseDevice.deviceAddress}-${idx}`,
        number: idx,
        name: `KO ${idx}`,
        functionText: `GA ${gaAddr} (Bus-Recovery)`,
        objectSize: '1 Bit',
        dpt: '1.001',
        flags: { C: true, R: true, W: true, T: true, U: false, I: false },
        groupAddressIds: gaId ? [gaId] : [],
        sendingGroupAddressId: gaId,
      });
    });
  }

  baseDevice.comObjects = Array.from(comObjectsByAsap.values()).sort((a, b) => a.number - b.number);
  if (info.hasOpenKnxOfm) {
    baseDevice.description = `${baseDevice.description ? `${baseDevice.description} · ` : ''}OpenKNX OFM (Obj. 159)`;
  }

  return baseDevice;
}

function ensureGroupRangesForAddress(
  ga: { main: number; middle: number },
  ranges: GroupRange[]
): void {
  if (!ranges.some((r) => r.level === 'main' && r.mainNumber === ga.main)) {
    ranges.push({
      id: `GR-M-${ga.main}`,
      level: 'main',
      start: ga.main * 2048,
      end: ga.main * 2048 + 2047,
      mainNumber: ga.main,
      name: `Hauptgruppe ${ga.main}`,
    });
  }
  if (!ranges.some((r) => r.level === 'middle' && r.mainNumber === ga.main && r.middleNumber === ga.middle)) {
    ranges.push({
      id: `GR-MID-${ga.main}-${ga.middle}`,
      level: 'middle',
      start: ga.main * 2048 + ga.middle * 256,
      end: ga.main * 2048 + ga.middle * 256 + 255,
      mainNumber: ga.main,
      middleNumber: ga.middle,
      name: `Mittelgruppe ${ga.main}/${ga.middle}`,
    });
  }
}

/**
 * Merges recovered bus devices, Group Addresses, and ComObject links into an existing project.
 */
export function mergeRecoveredIntoProject(
  project: KnxProject,
  recoveredList: KnxBusDeviceInfo[],
  selectedPas?: string[]
): {
  project: KnxProject;
  addedDevices: number;
  updatedDevices: number;
  addedGroupAddresses: number;
  linkedObjects: number;
} {
  const filterSet = selectedPas ? new Set(selectedPas) : null;
  const chosen = recoveredList.filter(
    (d) => d.reachable && (!filterSet || filterSet.has(d.physicalAddress))
  );

  const nextAreas: KnxArea[] = [...project.areas];
  const nextLines: KnxLine[] = [...project.lines];
  const nextDevices: KnxDevice[] = project.devices.map((d) => ({
    ...d,
    comObjects: d.comObjects.map((co) => ({ ...co, groupAddressIds: [...co.groupAddressIds] })),
  }));
  const nextGroupAddresses: GroupAddress[] = [...project.groupAddresses];
  const nextGroupRanges: GroupRange[] = [...project.groupRanges];

  const gaIdByAddress = new Map<string, string>(
    nextGroupAddresses.map((g) => [g.address, g.id])
  );

  let addedGroupAddresses = 0;
  for (const info of chosen) {
    const rawGas = [
      ...(info.recoveredGroupAddresses ?? []),
      ...(info.recoveredAssociations ?? [])
        .map((a) => a.groupAddress)
        .filter((x): x is string => Boolean(x)),
    ];
    for (const addr of rawGas) {
      const parsedGa = parseGroupAddress(addr);
      if (!parsedGa) continue;
      const gaAddr = `${parsedGa.main}/${parsedGa.middle}/${parsedGa.sub}`;
      if (gaIdByAddress.has(gaAddr)) continue;
      const gaId = `GA-REC-${parsedGa.main}-${parsedGa.middle}-${parsedGa.sub}`;
      nextGroupAddresses.push({
        id: gaId,
        main: parsedGa.main,
        middle: parsedGa.middle,
        sub: parsedGa.sub,
        address: gaAddr,
        name: `Bus-GA ${gaAddr}`,
        dpt: '1.001',
        description: `Per Bus-Recovery wiederhergestellt (${info.physicalAddress})`,
      });
      ensureGroupRangesForAddress(parsedGa, nextGroupRanges);
      gaIdByAddress.set(gaAddr, gaId);
      addedGroupAddresses += 1;
    }
  }

  let addedDevices = 0;
  let updatedDevices = 0;
  let linkedObjects = 0;

  for (const info of chosen) {
    const parsedPa = parsePhysicalAddress(info.physicalAddress);
    if (!parsedPa) continue;

    let areaObj = nextAreas.find((a) => a.address === parsedPa.area);
    if (!areaObj) {
      areaObj = {
        id: `A-REC-${parsedPa.area}`,
        address: parsedPa.area,
        name: `Bereich ${parsedPa.area}`,
      };
      nextAreas.push(areaObj);
    }

    const maskClean = (info.maskVersion || '').toUpperCase();
    const medium: KnxDevice['medium'] =
      maskClean === '57B0' ? 'IP' : maskClean === '27B0' ? 'RF' : 'TP';

    if (!nextLines.some((l) => l.areaId === areaObj!.id && l.address === parsedPa.line)) {
      nextLines.push({
        id: `L-REC-${parsedPa.area}-${parsedPa.line}`,
        areaId: areaObj.id,
        address: parsedPa.line,
        name: `Linie ${parsedPa.area}.${parsedPa.line}`,
        medium,
      });
    }

    const existingIdx = nextDevices.findIndex(
      (d) =>
        d.areaAddress === parsedPa.area &&
        d.lineAddress === parsedPa.line &&
        d.deviceAddress === parsedPa.device
    );

    const rebuilt = buildRecoveredDevice(info, gaIdByAddress);

    if (existingIdx === -1) {
      nextDevices.push(rebuilt);
      addedDevices += 1;
      linkedObjects += rebuilt.comObjects.reduce((s, co) => s + co.groupAddressIds.length, 0);
    } else {
      const existing = nextDevices[existingIdx];
      // Enrich existing device's ComObjects if it has missing links from recovered associations
      let didUpdate = false;
      const mergedCos = [...existing.comObjects];
      for (const recCo of rebuilt.comObjects) {
        const matchCo = mergedCos.find((c) => c.number === recCo.number);
        if (matchCo) {
          for (const gaId of recCo.groupAddressIds) {
            if (!matchCo.groupAddressIds.includes(gaId)) {
              matchCo.groupAddressIds.push(gaId);
              linkedObjects += 1;
              didUpdate = true;
            }
          }
        } else {
          mergedCos.push(recCo);
          linkedObjects += recCo.groupAddressIds.length;
          didUpdate = true;
        }
      }
      if (didUpdate) {
        nextDevices[existingIdx] = {
          ...existing,
          comObjects: mergedCos.sort((a, b) => a.number - b.number),
          lastModified: new Date().toISOString().slice(0, 10),
        };
        updatedDevices += 1;
      }
    }
  }

  return {
    project: {
      ...project,
      areas: nextAreas,
      lines: nextLines,
      devices: nextDevices,
      groupAddresses: nextGroupAddresses,
      groupRanges: nextGroupRanges,
      lastModified: new Date().toISOString().slice(0, 10),
    },
    addedDevices,
    updatedDevices,
    addedGroupAddresses,
    linkedObjects,
  };
}

/**
 * Reconstructs a brand-new standalone KnxProject purely from scanned & recovered bus data.
 */
export function reconstructProjectFromBusRecovery(
  recoveredList: KnxBusDeviceInfo[],
  opts?: { projectName?: string; selectedPas?: string[] }
): KnxProject {
  const emptyProject: KnxProject = {
    id: `PRJ-REC-${Date.now().toString(36)}`,
    name: opts?.projectName?.trim() || `Bus-Recovery ${new Date().toISOString().slice(0, 10)}`,
    projectNumber: `REC-${new Date().toISOString().slice(2, 10).replace(/-/g, '')}`,
    etsVersion: 'KNX Bus Recovery',
    groupAddressStyle: 'ThreeLevel',
    comment: 'Automatisch aus Live-/Test-Bus via Adress- und Assoziationstabellen rekonstruiert.',
    lastModified: new Date().toISOString().slice(0, 10),
    sourceFormat: 'xml',
    areas: [],
    lines: [],
    devices: [],
    spaces: [
      {
        id: 'S-REC-BLD',
        name: 'Gebäude (Bus-Recovery)',
        type: 'Building',
        parentId: null,
      },
      {
        id: 'S-REC-DIST',
        name: 'Hauptverteiler (Rekonstruiert)',
        type: 'DistributionBoard',
        parentId: 'S-REC-BLD',
      },
    ],
    groupRanges: [],
    groupAddresses: [],
  };

  const merged = mergeRecoveredIntoProject(emptyProject, recoveredList, opts?.selectedPas);
  // Assign newly recovered devices to reconstructed distribution board by default
  const distId = 'S-REC-DIST';
  const devices = merged.project.devices.map((d) => ({
    ...d,
    roomId: d.roomId ?? distId,
  }));

  if (merged.project.areas.length === 0) {
    merged.project.areas.push({ id: 'A-REC-1', address: 1, name: 'Bereich 1' });
    merged.project.lines.push({ id: 'L-REC-1-1', areaId: 'A-REC-1', address: 1, name: 'Linie 1.1', medium: 'TP' });
  }

  return {
    ...merged.project,
    devices: devices.map((d) => ({
      ...d,
      description: `${d.description} (${formatPhysicalAddress(d.areaAddress, d.lineAddress, d.deviceAddress)})`,
    })),
  };
}
