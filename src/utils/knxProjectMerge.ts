import {
  BuildingSpace,
  ComObject,
  DeviceParameter,
  GroupAddress,
  GroupRange,
  KnxArea,
  KnxDevice,
  KnxLine,
  KnxProject,
} from '../types/knx';
import { formatPhysicalAddress } from './knxDpt';

export type PaConflictStrategy = 'auto-reassign' | 'keep-existing' | 'replace-existing';
export type GaConflictStrategy = 'merge-by-address' | 'keep-first' | 'overwrite-latest';

export interface MergeProjectSource {
  id: string;
  label: string;
  project: KnxProject;
  targetAreaAddress?: number;
  targetLineAddress?: number;
}

export interface MergeProjectOptions {
  mergedName?: string;
  mergedProjectNumber?: string;
  paConflictStrategy?: PaConflictStrategy;
  gaConflictStrategy?: GaConflictStrategy;
}

export interface ReassignedPaEntry {
  sourceLabel: string;
  deviceName: string;
  fromPa: string;
  toPa: string;
}

export interface MergeProjectSummary {
  sourcesMerged: number;
  devicesTotal: number;
  devicesReassigned: number;
  devicesSkippedDuplicate: number;
  reassignedDetails: ReassignedPaEntry[];
  groupAddressesUnified: number;
  groupAddressesAdded: number;
  spacesMerged: number;
  linksPreserved: number;
  paCollisionsDetected: number;
  gaOverlapsDetected: number;
  warnings: string[];
}

export interface MergeProjectResult {
  project: KnxProject;
  summary: MergeProjectSummary;
}

function cloneParametersWithIds(params: DeviceParameter[], idPrefix: string): DeviceParameter[] {
  const idMap = new Map<string, string>();
  const cloned = params.map((p, idx) => {
    const nextId = `${idPrefix}-P-${idx}-${p.id}`;
    idMap.set(p.id, nextId);
    return {
      ...p,
      id: nextId,
      options: p.options ? p.options.map((o) => ({ ...o })) : undefined,
      menuPath: p.menuPath ? [...p.menuPath] : undefined,
    };
  });

  return cloned.map((p) =>
    p.visibleWhen
      ? {
          ...p,
          visibleWhen: p.visibleWhen.map((cond) => ({
            ...cond,
            paramId: idMap.get(cond.paramId) ?? cond.paramId,
            siblingTests: cond.siblingTests ? [...cond.siblingTests] : undefined,
          })),
        }
      : p
  );
}

function findNextFreeDeviceAddress(
  areaAddr: number,
  lineAddr: number,
  preferredAddr: number,
  usedPaSet: Set<string>
): { area: number; line: number; device: number } {
  const preferredKey = formatPhysicalAddress(areaAddr, lineAddr, preferredAddr);
  if (!usedPaSet.has(preferredKey)) {
    return { area: areaAddr, line: lineAddr, device: preferredAddr };
  }

  for (let dev = 1; dev <= 63; dev++) {
    const key = formatPhysicalAddress(areaAddr, lineAddr, dev);
    if (!usedPaSet.has(key)) {
      return { area: areaAddr, line: lineAddr, device: dev };
    }
  }

  for (let dev = 64; dev <= 255; dev++) {
    const key = formatPhysicalAddress(areaAddr, lineAddr, dev);
    if (!usedPaSet.has(key)) {
      return { area: areaAddr, line: lineAddr, device: dev };
    }
  }

  for (let nextLine = 1; nextLine <= 15; nextLine++) {
    for (let dev = 1; dev <= 63; dev++) {
      const key = formatPhysicalAddress(areaAddr, nextLine, dev);
      if (!usedPaSet.has(key)) {
        return { area: areaAddr, line: nextLine, device: dev };
      }
    }
  }

  return { area: areaAddr, line: lineAddr, device: preferredAddr };
}

function resolveSpaceTopoOrder(spaces: BuildingSpace[]): BuildingSpace[] {
  const remaining = [...spaces];
  const ordered: BuildingSpace[] = [];
  const placedIds = new Set<string>();

  let guard = remaining.length * 2 + 5;
  while (remaining.length > 0 && guard > 0) {
    guard -= 1;
    let progressed = false;
    for (let i = 0; i < remaining.length; ) {
      const sp = remaining[i];
      if (!sp.parentId || placedIds.has(sp.parentId) || !spaces.some((s) => s.id === sp.parentId)) {
        ordered.push(sp);
        placedIds.add(sp.id);
        remaining.splice(i, 1);
        progressed = true;
      } else {
        i += 1;
      }
    }
    if (!progressed && remaining.length > 0) {
      ordered.push(remaining.shift()!);
    }
  }
  return ordered;
}

/**
 * Merges multiple KNX projects (e.g. from ETS Demo/Lite 5-device split files or mixed .knxproj/Excel sources)
 * into one consistent KnxProject with unified Group Addresses, deduplicated Building Spaces,
 * and automatic Physical Address conflict resolution.
 */
export function mergeKnxProjects(
  sources: MergeProjectSource[],
  options: MergeProjectOptions = {}
): MergeProjectResult {
  const validSources = sources.filter((s) => s && s.project);
  if (validSources.length === 0) {
    throw new Error('Mindestens ein KNX-Projekt zum Zusammenführen erforderlich.');
  }

  const paStrategy: PaConflictStrategy = options.paConflictStrategy ?? 'auto-reassign';
  const gaStrategy: GaConflictStrategy = options.gaConflictStrategy ?? 'merge-by-address';

  const mergedAreas: KnxArea[] = [];
  const areaByAddr = new Map<number, KnxArea>();

  const mergedLines: KnxLine[] = [];
  const lineByKey = new Map<string, KnxLine>();

  const mergedSpaces: BuildingSpace[] = [];
  const spaceByNaturalKey = new Map<string, BuildingSpace>();

  const mergedGroupRanges: GroupRange[] = [];
  const groupRangeByKey = new Map<string, GroupRange>();

  const mergedGroupAddresses: GroupAddress[] = [];
  const gaByCanonicalAddr = new Map<string, GroupAddress>();

  const mergedDevices: KnxDevice[] = [];
  const usedPaSet = new Set<string>();

  const reassignedDetails: ReassignedPaEntry[] = [];
  const warnings: string[] = [];

  let devicesSkippedDuplicate = 0;
  let groupAddressesUnified = 0;
  let groupAddressesAdded = 0;
  let spacesMerged = 0;
  let linksPreserved = 0;
  let paCollisionsDetected = 0;
  let gaOverlapsDetected = 0;

  const ensureArea = (addr: number, name?: string): KnxArea => {
    const existing = areaByAddr.get(addr);
    if (existing) return existing;
    const created: KnxArea = {
      id: `A-${addr}`,
      address: addr,
      name: name || `Bereich ${addr}`,
    };
    areaByAddr.set(addr, created);
    mergedAreas.push(created);
    return created;
  };

  const ensureLine = (
    areaAddr: number,
    lineAddr: number,
    medium: KnxLine['medium'] = 'TP',
    name?: string
  ): KnxLine => {
    const area = ensureArea(areaAddr);
    const key = `${areaAddr}.${lineAddr}`;
    const existing = lineByKey.get(key);
    if (existing) return existing;
    const created: KnxLine = {
      id: `L-${areaAddr}-${lineAddr}`,
      address: lineAddr,
      name: name || `Linie ${areaAddr}.${lineAddr}`,
      medium,
      areaId: area.id,
    };
    lineByKey.set(key, created);
    mergedLines.push(created);
    return created;
  };

  const primary = validSources[0].project;
  const mergedName =
    options.mergedName?.trim() ||
    (validSources.length > 1
      ? `${primary.name} (Zusammengeführt)`
      : primary.name);
  const mergedProjectNumber =
    options.mergedProjectNumber?.trim() || `${primary.projectNumber || 'KNX'}-MRG`;

  let canonicalRootBuilding: BuildingSpace | null = null;

  validSources.forEach((src, srcIdx) => {
    const proj = src.project;
    const sourcePrefix = `M${srcIdx + 1}`;

    // 1. Merge GroupRanges
    for (const gr of proj.groupRanges ?? []) {
      const key = `${gr.level}:${gr.mainNumber}:${gr.middleNumber ?? ''}`;
      if (!groupRangeByKey.has(key)) {
        const cloned: GroupRange = {
          ...gr,
          id: `${sourcePrefix}-${gr.id}`,
        };
        groupRangeByKey.set(key, cloned);
        mergedGroupRanges.push(cloned);
      }
    }

    // 2. Unify GroupAddresses by canonical main/middle/sub address and build GA ID remap
    const sourceGaIdToMergedId = new Map<string, string>();
    const sourceGaById = new Map<string, GroupAddress>();
    for (const ga of proj.groupAddresses ?? []) {
      sourceGaById.set(ga.id, ga);
      const canonical = `${ga.main}/${ga.middle}/${ga.sub}`;
      const existingGa = gaByCanonicalAddr.get(canonical);

      if (existingGa) {
        gaOverlapsDetected += 1;
        groupAddressesUnified += 1;
        if (gaStrategy === 'overwrite-latest') {
          existingGa.name = ga.name || existingGa.name;
          existingGa.description = ga.description || existingGa.description;
          existingGa.dpt = ga.dpt;
        } else if (gaStrategy === 'merge-by-address') {
          if ((!existingGa.description || existingGa.description.trim() === '') && ga.description) {
            existingGa.description = ga.description;
          }
          if ((!existingGa.name || existingGa.name.startsWith('GA ')) && ga.name) {
            existingGa.name = ga.name;
          }
        }
        sourceGaIdToMergedId.set(ga.id, existingGa.id);
      } else {
        const safeId = mergedGroupAddresses.some((g) => g.id === ga.id)
          ? `${sourcePrefix}-${ga.id}`
          : ga.id;
        const clonedGa: GroupAddress = {
          ...ga,
          id: safeId,
          address: canonical,
        };
        gaByCanonicalAddr.set(canonical, clonedGa);
        mergedGroupAddresses.push(clonedGa);
        sourceGaIdToMergedId.set(ga.id, clonedGa.id);
        groupAddressesAdded += 1;
      }
    }

    // 3. Merge BuildingSpaces: unify all root Building nodes across merged sub-projects into ONE Building,
    // and deduplicate child spaces (Floors, Rooms, DistributionBoards) by mappedParent + type + normalized name.
    const sourceSpaceIdToMergedId = new Map<string, string>();
    const orderedSpaces = resolveSpaceTopoOrder(proj.spaces ?? []);
    for (const sp of orderedSpaces) {
      const hasParent = Boolean(sp.parentId && sp.parentId.trim() !== '');
      const isRootBuilding = !hasParent && sp.type === 'Building';

      if (isRootBuilding && validSources.length > 1) {
        if (canonicalRootBuilding) {
          spacesMerged += 1;
          sourceSpaceIdToMergedId.set(sp.id, canonicalRootBuilding.id);
          continue;
        }
        const safeSpId = mergedSpaces.some((s) => s.id === sp.id)
          ? `${sourcePrefix}-${sp.id}`
          : sp.id;
        const unifiedBuilding: BuildingSpace = {
          ...sp,
          id: safeSpId,
          name: options.mergedName?.trim() || sp.name || mergedName,
          parentId: null,
        };
        canonicalRootBuilding = unifiedBuilding;
        spaceByNaturalKey.set(`ROOT::Building::${unifiedBuilding.name.trim().toLowerCase()}`, unifiedBuilding);
        mergedSpaces.push(unifiedBuilding);
        sourceSpaceIdToMergedId.set(sp.id, unifiedBuilding.id);
        continue;
      }

      const mappedParent = hasParent && sp.parentId ? (sourceSpaceIdToMergedId.get(sp.parentId) ?? null) : null;
      const natKey = `${mappedParent ?? 'ROOT'}::${sp.type}::${sp.name.trim().toLowerCase()}`;
      const existingSp = spaceByNaturalKey.get(natKey);
      if (existingSp) {
        spacesMerged += 1;
        sourceSpaceIdToMergedId.set(sp.id, existingSp.id);
      } else {
        const safeSpId = mergedSpaces.some((s) => s.id === sp.id)
          ? `${sourcePrefix}-${sp.id}`
          : sp.id;
        const clonedSp: BuildingSpace = {
          ...sp,
          id: safeSpId,
          parentId: mappedParent,
        };
        spaceByNaturalKey.set(natKey, clonedSp);
        mergedSpaces.push(clonedSp);
        sourceSpaceIdToMergedId.set(sp.id, clonedSp.id);
      }
    }

    // 4. Register explicit Areas & Lines from source (applying optional target line override)
    for (const area of proj.areas ?? []) {
      const effectiveAreaAddr =
        src.targetAreaAddress !== undefined ? src.targetAreaAddress : area.address;
      ensureArea(effectiveAreaAddr, area.name);
    }
    for (const line of proj.lines ?? []) {
      const srcArea = proj.areas.find((a) => a.id === line.areaId);
      const effectiveAreaAddr =
        src.targetAreaAddress !== undefined ? src.targetAreaAddress : (srcArea?.address ?? 1);
      const effectiveLineAddr =
        src.targetLineAddress !== undefined ? src.targetLineAddress : line.address;
      ensureLine(effectiveAreaAddr, effectiveLineAddr, line.medium, line.name);
    }

    // 5. Merge Devices & remap ComObjects -> unified GA IDs
    proj.devices.forEach((dev, devIdx) => {
      const desiredArea =
        src.targetAreaAddress !== undefined ? src.targetAreaAddress : dev.areaAddress;
      const desiredLine =
        src.targetLineAddress !== undefined ? src.targetLineAddress : dev.lineAddress;
      const originalPa = formatPhysicalAddress(dev.areaAddress, dev.lineAddress, dev.deviceAddress);
      const desiredPa = formatPhysicalAddress(desiredArea, desiredLine, dev.deviceAddress);

      let finalArea = desiredArea;
      let finalLine = desiredLine;
      let finalDevAddr = dev.deviceAddress;

      const hasCollision = usedPaSet.has(desiredPa);
      if (hasCollision) {
        paCollisionsDetected += 1;
        if (paStrategy === 'keep-existing') {
          devicesSkippedDuplicate += 1;
          warnings.push(
            `Gerät "${dev.name}" (${originalPa}) aus "${src.label}" übersprungen (PA ${desiredPa} bereits belegt).`
          );
          return;
        }
        if (paStrategy === 'replace-existing') {
          const idx = mergedDevices.findIndex(
            (d) =>
              d.areaAddress === finalArea &&
              d.lineAddress === finalLine &&
              d.deviceAddress === finalDevAddr
          );
          if (idx >= 0) {
            mergedDevices.splice(idx, 1);
          }
          usedPaSet.delete(desiredPa);
        } else {
          const nextFree = findNextFreeDeviceAddress(
            desiredArea,
            desiredLine,
            dev.deviceAddress,
            usedPaSet
          );
          finalArea = nextFree.area;
          finalLine = nextFree.line;
          finalDevAddr = nextFree.device;
          const nextPa = formatPhysicalAddress(finalArea, finalLine, finalDevAddr);
          reassignedDetails.push({
            sourceLabel: src.label,
            deviceName: dev.name,
            fromPa: originalPa,
            toPa: nextPa,
          });
        }
      } else if (desiredPa !== originalPa) {
        reassignedDetails.push({
          sourceLabel: src.label,
          deviceName: dev.name,
          fromPa: originalPa,
          toPa: desiredPa,
        });
      }

      const finalPa = formatPhysicalAddress(finalArea, finalLine, finalDevAddr);
      usedPaSet.add(finalPa);
      ensureLine(finalArea, finalLine, dev.medium);

      const safeDeviceId = `${sourcePrefix}-D-${devIdx}-${finalArea}-${finalLine}-${finalDevAddr}`;
      const clonedParams = cloneParametersWithIds(dev.parameters ?? [], safeDeviceId);
      const paramIdMap = new Map<string, string>();
      (dev.parameters ?? []).forEach((oldP, idx) => {
        if (clonedParams[idx]) paramIdMap.set(oldP.id, clonedParams[idx].id);
      });

      const clonedCos: ComObject[] = (dev.comObjects ?? []).map((co, coIdx) => {
        const remappedGaIds: string[] = [];
        for (const oldGaId of co.groupAddressIds ?? []) {
          let resolvedId = sourceGaIdToMergedId.get(oldGaId);
          if (!resolvedId) {
            const srcGa = sourceGaById.get(oldGaId);
            if (srcGa) {
              resolvedId = gaByCanonicalAddr.get(`${srcGa.main}/${srcGa.middle}/${srcGa.sub}`)?.id;
            } else if (gaByCanonicalAddr.has(oldGaId)) {
              resolvedId = gaByCanonicalAddr.get(oldGaId)!.id;
            }
          }
          if (resolvedId && !remappedGaIds.includes(resolvedId)) {
            remappedGaIds.push(resolvedId);
            linksPreserved += 1;
          }
        }
        const mappedSending = co.sendingGroupAddressId
          ? (sourceGaIdToMergedId.get(co.sendingGroupAddressId) ?? remappedGaIds[0])
          : remappedGaIds[0];

        return {
          ...co,
          id: `${safeDeviceId}-CO-${coIdx}`,
          flags: { ...co.flags },
          groupAddressIds: remappedGaIds,
          sendingGroupAddressId: mappedSending,
          visibleWhen: co.visibleWhen
            ? co.visibleWhen.map((cond) => ({
                ...cond,
                paramId: paramIdMap.get(cond.paramId) ?? cond.paramId,
                siblingTests: cond.siblingTests ? [...cond.siblingTests] : undefined,
              }))
            : undefined,
        };
      });

      const wasReassigned = finalPa !== originalPa;
      mergedDevices.push({
        ...dev,
        id: safeDeviceId,
        areaAddress: finalArea,
        lineAddress: finalLine,
        deviceAddress: finalDevAddr,
        roomId: dev.roomId ? sourceSpaceIdToMergedId.get(dev.roomId) : undefined,
        comObjects: clonedCos,
        parameters: clonedParams,
        programming: {
          ...dev.programming,
          Adr: wasReassigned ? false : dev.programming.Adr,
        },
      });
    });
  });

  if (mergedAreas.length === 0) {
    ensureLine(1, 1, 'TP', 'Hauptlinie 1.1');
  }

  // Ensure GroupRanges exist for all merged GAs
  for (const ga of mergedGroupAddresses) {
    const mainKey = `main:${ga.main}:`;
    if (!groupRangeByKey.has(mainKey)) {
      const mr: GroupRange = {
        id: `GR-M-${ga.main}`,
        level: 'main',
        start: ga.main << 11,
        end: (ga.main << 11) + 2047,
        mainNumber: ga.main,
        name: `Hauptgruppe ${ga.main}`,
      };
      groupRangeByKey.set(mainKey, mr);
      mergedGroupRanges.push(mr);
    }
    const midKey = `middle:${ga.main}:${ga.middle}`;
    if (!groupRangeByKey.has(midKey)) {
      const start = (ga.main << 11) | (ga.middle << 8);
      const midR: GroupRange = {
        id: `GR-MID-${ga.main}-${ga.middle}`,
        level: 'middle',
        start,
        end: start + 255,
        mainNumber: ga.main,
        middleNumber: ga.middle,
        name: `Mittelgruppe ${ga.main}/${ga.middle}`,
      };
      groupRangeByKey.set(midKey, midR);
      mergedGroupRanges.push(midR);
    }
  }

  mergedAreas.sort((a, b) => a.address - b.address);
  mergedLines.sort((a, b) => a.address - b.address);
  mergedDevices.sort(
    (a, b) =>
      a.areaAddress - b.areaAddress ||
      a.lineAddress - b.lineAddress ||
      a.deviceAddress - b.deviceAddress
  );
  mergedGroupAddresses.sort((a, b) => a.main - b.main || a.middle - b.middle || a.sub - b.sub);

  const mergedProject: KnxProject = {
    id: `P-MRG-${Date.now().toString(16).toUpperCase()}`,
    name: mergedName,
    projectNumber: mergedProjectNumber,
    etsVersion: primary.etsVersion || 'KNX XML v21',
    groupAddressStyle: primary.groupAddressStyle || 'ThreeLevel',
    comment: `Zusammengeführt aus ${validSources.length} KNX-Projekten: ${validSources
      .map((s) => s.label)
      .join(', ')}`,
    lastModified: new Date().toISOString().slice(0, 10),
    sourceFormat: primary.sourceFormat === 'demo' ? 'knxproj' : primary.sourceFormat,
    areas: mergedAreas,
    lines: mergedLines,
    devices: mergedDevices,
    spaces: mergedSpaces,
    groupRanges: mergedGroupRanges,
    groupAddresses: mergedGroupAddresses,
  };

  return {
    project: mergedProject,
    summary: {
      sourcesMerged: validSources.length,
      devicesTotal: mergedDevices.length,
      devicesReassigned: reassignedDetails.length,
      devicesSkippedDuplicate,
      reassignedDetails,
      groupAddressesUnified,
      groupAddressesAdded,
      spacesMerged,
      linksPreserved,
      paCollisionsDetected,
      gaOverlapsDetected,
      warnings,
    },
  };
}
