import type {
  BuildingSpace,
  CatalogItem,
  ComObjectFlags,
  DptCode,
  GroupAddress,
  KnxDevice,
  KnxProject,
} from '../types/knx.ts';
import { checkDptCompatibility, parseGroupAddress } from '../utils/knxDpt.ts';
import {
  applyCatalogProductToDevice,
  instantiateCatalogDevice,
} from '../utils/parameterConditions.ts';

/**
 * Formats a Room or DistributionBoard together with its ancestor Floor (and optionally Building)
 * so identically named rooms on different floors (e.g. "Flur" in EG vs OG) stay unambiguous.
 */
export function formatSpaceWithFloor(
  spaceId: string | undefined | null,
  spaces: BuildingSpace[],
  opts?: { includeBuilding?: boolean }
): string {
  if (!spaceId) return 'Nicht zugewiesen';
  const spaceById = new Map(spaces.map((s) => [s.id, s]));
  const target = spaceById.get(spaceId);
  if (!target) return 'Nicht zugewiesen';

  const chain: BuildingSpace[] = [];
  let cursor: BuildingSpace | undefined = target;
  let guard = 10;
  while (cursor && guard > 0) {
    guard -= 1;
    chain.unshift(cursor);
    cursor = cursor.parentId ? spaceById.get(cursor.parentId) : undefined;
  }

  const relevant = chain.filter((sp) => {
    if (sp.id === target.id) return true;
    if (sp.type === 'Floor') return true;
    if (opts?.includeBuilding && sp.type === 'Building') return true;
    return false;
  });

  if (relevant.length <= 1) return target.name;
  return relevant.map((s) => s.name).join(' › ');
}

export function getAssignableSpaces(spaces: BuildingSpace[]): BuildingSpace[] {
  return spaces.filter((s) => s.type === 'Room' || s.type === 'DistributionBoard');
}

export function addSpaceToProject(
  project: KnxProject,
  name: string,
  type: BuildingSpace['type'],
  parentId: string | null,
  customId?: string
): { project: KnxProject; createdSpace: BuildingSpace } {
  const cleanName = name.trim();
  let effectiveParentId: string | null = type === 'Building' ? null : parentId;
  if (type !== 'Building' && !effectiveParentId) {
    const fallbackParent =
      type === 'Floor'
        ? project.spaces.find((s) => s.type === 'Building')
        : project.spaces.find((s) => s.type === 'Floor') ??
          project.spaces.find((s) => s.type === 'Building');
    effectiveParentId = fallbackParent?.id ?? null;
  }

  const createdSpace: BuildingSpace = {
    id: customId ?? `SP-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 5)}`,
    name: cleanName,
    type,
    parentId: effectiveParentId,
  };

  return {
    project: {
      ...project,
      spaces: [...project.spaces, createdSpace],
    },
    createdSpace,
  };
}

/**
 * Deletes a BuildingSpace (and any nested child spaces) while cleanly unassigning devices
 * whose `roomId` pointed to one of the removed spaces.
 */
export function deleteSpaceFromProject(
  project: KnxProject,
  spaceId: string
): { project: KnxProject; removedSpaceIds: string[]; unassignedDeviceCount: number } {
  const exists = project.spaces.some((s) => s.id === spaceId);
  if (!exists) {
    return { project, removedSpaceIds: [], unassignedDeviceCount: 0 };
  }

  const toRemove = new Set<string>([spaceId]);
  let expanded = true;
  while (expanded) {
    expanded = false;
    for (const sp of project.spaces) {
      if (sp.parentId && toRemove.has(sp.parentId) && !toRemove.has(sp.id)) {
        toRemove.add(sp.id);
        expanded = true;
      }
    }
  }

  let unassignedDeviceCount = 0;
  const nextDevices = project.devices.map((dev) => {
    if (dev.roomId && toRemove.has(dev.roomId)) {
      unassignedDeviceCount += 1;
      return { ...dev, roomId: undefined };
    }
    return dev;
  });

  return {
    project: {
      ...project,
      spaces: project.spaces.filter((s) => !toRemove.has(s.id)),
      devices: nextDevices,
    },
    removedSpaceIds: Array.from(toRemove),
    unassignedDeviceCount,
  };
}

export function updateDeviceInProject(project: KnxProject, updated: KnxDevice): KnxProject {
  return {
    ...project,
    devices: project.devices.map((d) => (d.id === updated.id ? updated : d)),
  };
}

export function deleteDeviceFromProject(project: KnxProject, deviceId: string): KnxProject {
  return {
    ...project,
    devices: project.devices.filter((d) => d.id !== deviceId),
  };
}

export function linkGroupAddressOnDevice(
  project: KnxProject,
  deviceId: string,
  comObjectId: string,
  groupAddressId: string
): { project: KnxProject; ok: boolean; error?: string } {
  const dev = project.devices.find((d) => d.id === deviceId);
  const co = dev?.comObjects.find((c) => c.id === comObjectId);
  const ga = project.groupAddresses.find((g) => g.id === groupAddressId);
  if (!dev || !co || !ga) {
    return { project, ok: false, error: 'Gerät, Kommunikationsobjekt oder Gruppenadresse nicht gefunden.' };
  }

  const compat = checkDptCompatibility(co.dpt, ga.dpt, co.objectSize, ga.address);
  if (!compat.compatible) {
    return {
      project,
      ok: false,
      error: compat.reason ?? 'Inkompatibler Datentyp (DPT) — Verknüpfung verhindert.',
    };
  }

  return {
    ok: true,
    project: {
      ...project,
      devices: project.devices.map((d) => {
        if (d.id !== deviceId) return d;
        return {
          ...d,
          programming: { ...d.programming, Grp: false },
          comObjects: d.comObjects.map((item) => {
            if (item.id !== comObjectId || item.groupAddressIds.includes(groupAddressId)) {
              return item;
            }
            return {
              ...item,
              groupAddressIds: [...item.groupAddressIds, groupAddressId],
              sendingGroupAddressId: item.sendingGroupAddressId ?? groupAddressId,
            };
          }),
        };
      }),
    },
  };
}

export function unlinkGroupAddressOnDevice(
  project: KnxProject,
  deviceId: string,
  comObjectId: string,
  groupAddressId: string
): KnxProject {
  return {
    ...project,
    devices: project.devices.map((dev) => {
      if (dev.id !== deviceId) return dev;
      return {
        ...dev,
        programming: { ...dev.programming, Grp: false },
        comObjects: dev.comObjects.map((co) => {
          if (co.id !== comObjectId) return co;
          const remaining = co.groupAddressIds.filter((id) => id !== groupAddressId);
          return {
            ...co,
            groupAddressIds: remaining,
            sendingGroupAddressId:
              co.sendingGroupAddressId === groupAddressId
                ? remaining[0]
                : co.sendingGroupAddressId,
          };
        }),
      };
    }),
  };
}

export function toggleComFlagOnDevice(
  project: KnxProject,
  deviceId: string,
  comObjectId: string,
  flag: keyof ComObjectFlags
): KnxProject {
  return {
    ...project,
    devices: project.devices.map((dev) => {
      if (dev.id !== deviceId) return dev;
      return {
        ...dev,
        programming: { ...dev.programming, Par: false },
        comObjects: dev.comObjects.map((co) => {
          if (co.id !== comObjectId) return co;
          return {
            ...co,
            flags: { ...co.flags, [flag]: !co.flags[flag] },
          };
        }),
      };
    }),
  };
}

export function addGroupAddressToProject(
  project: KnxProject,
  address: string,
  name: string,
  dpt: DptCode,
  description: string
): { project: KnxProject; createdGa: GroupAddress | null } {
  const parsed = parseGroupAddress(address);
  if (!parsed) return { project, createdGa: null };
  const canonical = `${parsed.main}/${parsed.middle}/${parsed.sub}`;
  if (project.groupAddresses.some((g) => g.address === canonical)) {
    return { project, createdGa: null };
  }

  const nextRanges = [...project.groupRanges];
  if (!nextRanges.some((r) => r.level === 'main' && r.mainNumber === parsed.main)) {
    nextRanges.push({
      id: `GR-M-${parsed.main}`,
      level: 'main',
      start: parsed.main << 11,
      end: (parsed.main << 11) + 2047,
      mainNumber: parsed.main,
      name: `Hauptgruppe ${parsed.main}`,
    });
  }
  if (
    !nextRanges.some(
      (r) =>
        r.level === 'middle' &&
        r.mainNumber === parsed.main &&
        r.middleNumber === parsed.middle
    )
  ) {
    nextRanges.push({
      id: `GR-MID-${parsed.main}-${parsed.middle}`,
      level: 'middle',
      start: (parsed.main << 11) | (parsed.middle << 8),
      end: ((parsed.main << 11) | (parsed.middle << 8)) + 255,
      mainNumber: parsed.main,
      middleNumber: parsed.middle,
      name: `Mittelgruppe ${parsed.main}/${parsed.middle}`,
    });
  }

  const createdGa: GroupAddress = {
    id: `GA-${parsed.main}-${parsed.middle}-${parsed.sub}-${Date.now().toString(36)}`,
    main: parsed.main,
    middle: parsed.middle,
    sub: parsed.sub,
    address: canonical,
    name,
    dpt,
    description,
  };

  return {
    createdGa,
    project: {
      ...project,
      groupRanges: nextRanges,
      groupAddresses: [...project.groupAddresses, createdGa],
    },
  };
}

export function updateGroupAddressInProject(
  project: KnxProject,
  gaId: string,
  patch: Partial<Pick<GroupAddress, 'name' | 'dpt' | 'description'>>
): KnxProject {
  return {
    ...project,
    groupAddresses: project.groupAddresses.map((ga) =>
      ga.id === gaId ? { ...ga, ...patch } : ga
    ),
  };
}

export function deleteGroupAddressFromProject(project: KnxProject, gaId: string): KnxProject {
  return {
    ...project,
    groupAddresses: project.groupAddresses.filter((g) => g.id !== gaId),
    devices: project.devices.map((d) => ({
      ...d,
      comObjects: d.comObjects.map((co) => ({
        ...co,
        groupAddressIds: co.groupAddressIds.filter((id) => id !== gaId),
        sendingGroupAddressId:
          co.sendingGroupAddressId === gaId ? undefined : co.sendingGroupAddressId,
      })),
    })),
  };
}

export function addLineToProject(
  project: KnxProject,
  areaId: string,
  address: number,
  name: string,
  medium: 'TP' | 'IP' | 'RF'
): KnxProject {
  return {
    ...project,
    lines: [
      ...project.lines,
      {
        id: `L-${Date.now().toString(36)}`,
        areaId,
        address,
        name,
        medium,
      },
    ],
  };
}

export function addCatalogDeviceToProject(
  project: KnxProject,
  item: CatalogItem,
  areaAddr: number,
  lineAddr: number,
  roomId?: string
): { project: KnxProject; createdDevice: KnxDevice } {
  const usedAddrs = new Set(
    project.devices
      .filter((d) => d.areaAddress === areaAddr && d.lineAddress === lineAddr)
      .map((d) => d.deviceAddress)
  );
  let nextAddr = 1;
  while (usedAddrs.has(nextAddr) && nextAddr < 255) {
    nextAddr += 1;
  }

  const newId = `D-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 5)}`;
  const createdDevice = instantiateCatalogDevice(
    item,
    newId,
    areaAddr,
    lineAddr,
    nextAddr,
    roomId
  );

  return {
    createdDevice,
    project: {
      ...project,
      devices: [...project.devices, createdDevice],
    },
  };
}

export function bindCatalogProductInProject(
  project: KnxProject,
  deviceId: string,
  item: CatalogItem,
  opts?: { replaceName?: boolean }
): { project: KnxProject; updatedDevice: KnxDevice | null } {
  const existing = project.devices.find((d) => d.id === deviceId);
  if (!existing) return { project, updatedDevice: null };

  const updatedDevice = applyCatalogProductToDevice(existing, item, opts);
  return {
    updatedDevice,
    project: {
      ...project,
      devices: project.devices.map((d) => (d.id === deviceId ? updatedDevice : d)),
    },
  };
}
