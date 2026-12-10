import type { KnxBusDeviceInfo, KnxBusScanEntry, KnxDevice, KnxProject } from '../types/knx.ts';
import { formatPhysicalAddress } from '../utils/knxDpt.ts';
import {
  buildRecoveredDevice,
  mergeRecoveredIntoProject,
} from '../utils/knxBusRecovery.ts';
import {
  buildProjectDeviceFromBusInfo,
  reconcileScannedBusDevice,
} from '../utils/knxManufacturers.ts';

export type BusMergeAction = 'add-new' | 'merge-bus' | 'overwrite-from-bus' | 'skip';

export interface BusDeviceDeviationReport {
  physicalAddress: string;
  entry: KnxBusScanEntry;
  projectDevice: KnxDevice | null;
  status: 'new' | 'matched' | 'mismatch';
  deviations: string[];
  busOnlyGas: string[];
  projectOnlyGas: string[];
  sharedGas: string[];
  decodedParameterCount: number;
  parameterDiffCount: number;
  defaultAction: BusMergeAction;
}

export interface ExtendedBusDeviceInfo extends KnxBusDeviceInfo {
  decodedParameters?: Array<{ paramId: string; label: string; value: string | number | boolean }>;
}

/**
 * Compares all devices discovered/read on the KNX bus against the active project,
 * computing exact differences for PA, manufacturer, mask/load states, Group Addresses, and parameters.
 */
export function computeBusScanDeviations(
  busDevices: ExtendedBusDeviceInfo[],
  project: KnxProject
): {
  reports: BusDeviceDeviationReport[];
  projectOnlyDevices: KnxDevice[];
  summary: {
    busCount: number;
    matchedCount: number;
    mismatchCount: number;
    newOnBusCount: number;
    projectOnlyCount: number;
  };
} {
  const gaById = new Map(project.groupAddresses.map((g) => [g.id, g]));
  const seenProjectDeviceIds = new Set<string>();
  const reports: BusDeviceDeviationReport[] = [];

  for (const info of busDevices) {
    if (!info.reachable) continue;
    const entry = reconcileScannedBusDevice(info, project);
    const projectDevice = entry.matchingProjectDeviceId
      ? project.devices.find((d) => d.id === entry.matchingProjectDeviceId) ?? null
      : null;

    if (projectDevice) {
      seenProjectDeviceIds.add(projectDevice.id);
    }

    const busGas = Array.from(new Set(info.recoveredGroupAddresses ?? [])).sort();
    const projGasSet = new Set<string>();
    if (projectDevice) {
      for (const co of projectDevice.comObjects) {
        for (const gaId of co.groupAddressIds) {
          const ga = gaById.get(gaId);
          if (ga) projGasSet.add(ga.address);
        }
      }
    }
    const projGas = Array.from(projGasSet).sort();

    const busOnlyGas = busGas.filter((ga) => !projGasSet.has(ga));
    const projectOnlyGas = projGas.filter((ga) => !busGas.includes(ga));
    const sharedGas = busGas.filter((ga) => projGasSet.has(ga));

    const deviations: string[] = [];
    if (!projectDevice) {
      deviations.push('Gerät existiert nur auf dem Bus (nicht im Projekt)');
    } else {
      if (entry.status === 'mismatch') {
        deviations.push(
          `Hersteller abweichend (Projekt: ${projectDevice.manufacturer}, Bus: ${entry.manufacturerName ?? entry.manufacturerId ?? '—'})`
        );
      }
      if (
        projectDevice.memoryMap?.maskVersion &&
        info.maskVersion &&
        projectDevice.memoryMap.maskVersion.toUpperCase() !== info.maskVersion.toUpperCase()
      ) {
        deviations.push(
          `Maskenversion abweichend (Projekt: ${projectDevice.memoryMap.maskVersion}, Bus: ${info.maskVersion})`
        );
      }
      if (info.loadStates?.applicationProgram !== undefined && info.loadStates.applicationProgram !== 2) {
        deviations.push(`Applikationsprogramm auf Bus nicht geladen (Status ${info.loadStates.applicationProgram})`);
      }
      if (busOnlyGas.length > 0) {
        deviations.push(`${busOnlyGas.length} GA(s) nur auf Bus: ${busOnlyGas.slice(0, 3).join(', ')}`);
      }
      if (projectOnlyGas.length > 0) {
        deviations.push(`${projectOnlyGas.length} GA(s) nur im Projekt: ${projectOnlyGas.slice(0, 3).join(', ')}`);
      }
    }

    let parameterDiffCount = 0;
    const decodedList = info.decodedParameters ?? [];
    if (projectDevice && decodedList.length > 0) {
      const paramById = new Map(projectDevice.parameters.map((p) => [p.id, p]));
      for (const dec of decodedList) {
        const cur = paramById.get(dec.paramId);
        if (cur && cur.value !== dec.value) {
          parameterDiffCount += 1;
        }
      }
      if (parameterDiffCount > 0) {
        deviations.push(`${parameterDiffCount} Parameterwert(e) weichen vom Bus-Speicher ab`);
      }
    }

    const effectiveStatus: 'new' | 'matched' | 'mismatch' = !projectDevice
      ? 'new'
      : deviations.length > 0
      ? 'mismatch'
      : 'matched';

    const defaultAction: BusMergeAction = !projectDevice
      ? 'add-new'
      : deviations.length > 0
      ? 'merge-bus'
      : 'skip';

    reports.push({
      physicalAddress: info.physicalAddress,
      entry,
      projectDevice,
      status: effectiveStatus,
      deviations,
      busOnlyGas,
      projectOnlyGas,
      sharedGas,
      decodedParameterCount: decodedList.length,
      parameterDiffCount,
      defaultAction,
    });
  }

  const projectOnlyDevices = project.devices.filter((d) => !seenProjectDeviceIds.has(d.id));

  return {
    reports,
    projectOnlyDevices,
    summary: {
      busCount: reports.length,
      matchedCount: reports.filter((r) => r.status === 'matched').length,
      mismatchCount: reports.filter((r) => r.status === 'mismatch').length,
      newOnBusCount: reports.filter((r) => r.status === 'new').length,
      projectOnlyCount: projectOnlyDevices.length,
    },
  };
}

export interface BusScanMergeDecision {
  info: ExtendedBusDeviceInfo;
  action: BusMergeAction;
}

/**
 * Applies selected Bus-Scan merge actions (adding new devices, merging missing GAs,
 * overwriting metadata/GAs from bus, and adopting decoded parameter values) into the project.
 */
export function applyBusScanMerge(
  project: KnxProject,
  decisions: BusScanMergeDecision[]
): {
  project: KnxProject;
  addedDevices: number;
  updatedDevices: number;
  addedGroupAddresses: number;
  linkedObjects: number;
  adoptedParameters: number;
} {
  const activeDecisions = decisions.filter((d) => d.action !== 'skip' && d.info.reachable);
  if (activeDecisions.length === 0) {
    return {
      project,
      addedDevices: 0,
      updatedDevices: 0,
      addedGroupAddresses: 0,
      linkedObjects: 0,
      adoptedParameters: 0,
    };
  }

  const pasToRecover = activeDecisions
    .filter((d) => d.action === 'add-new' || d.action === 'merge-bus' || d.action === 'overwrite-from-bus')
    .map((d) => d.info.physicalAddress);

  const recoveredMerge = mergeRecoveredIntoProject(
    project,
    activeDecisions.map((d) => d.info),
    pasToRecover
  );

  let nextProject = recoveredMerge.project;
  let adoptedParameters = 0;

  // Apply overwrite-from-bus and decoded parameter values per decision
  const decisionByPa = new Map(activeDecisions.map((d) => [d.info.physicalAddress, d]));
  const gaIdByAddress = new Map(nextProject.groupAddresses.map((g) => [g.address, g.id]));

  const nextDevices = nextProject.devices.map((dev) => {
    const pa = formatPhysicalAddress(dev.areaAddress, dev.lineAddress, dev.deviceAddress);
    const dec = decisionByPa.get(pa);
    if (!dec) return dev;

    let updated = dev;

    if (dec.action === 'overwrite-from-bus') {
      const rebuilt = buildRecoveredDevice(dec.info, gaIdByAddress);
      const busBase = buildProjectDeviceFromBusInfo(reconcileScannedBusDevice(dec.info, nextProject));
      updated = {
        ...updated,
        name: dec.info.recoveredProductName || updated.name || busBase.name,
        manufacturer: busBase.manufacturer || updated.manufacturer,
        programming: busBase.programming,
        // Keep existing product parameters/KOs if device already has a catalog template; otherwise take recovered KOs
        comObjects: updated.parameters.length > 0 ? updated.comObjects : rebuilt.comObjects,
      };
    } else {
      // Update programming Adr/Prg/Grp flags based on reachable bus info
      updated = {
        ...updated,
        programming: {
          ...updated.programming,
          Adr: true,
          Prg:
            dec.info.loadStates?.applicationProgram !== undefined
              ? dec.info.loadStates.applicationProgram === 2
              : updated.programming.Prg,
          Grp:
            dec.info.loadStates?.addressTable === 2 && dec.info.loadStates?.associationTable === 2
              ? true
              : updated.programming.Grp,
        },
      };
    }

    if (dec.info.decodedParameters && dec.info.decodedParameters.length > 0) {
      const decodedMap = new Map(dec.info.decodedParameters.map((p) => [p.paramId, p.value]));
      updated = {
        ...updated,
        programming: { ...updated.programming, Par: true },
        parameters: updated.parameters.map((p) => {
          const val = decodedMap.get(p.id);
          if (val === undefined) return p;
          adoptedParameters += 1;
          return { ...p, value: val };
        }),
      };
    }

    return updated;
  });

  nextProject = {
    ...nextProject,
    devices: nextDevices,
  };

  return {
    project: nextProject,
    addedDevices: recoveredMerge.addedDevices,
    updatedDevices: recoveredMerge.updatedDevices,
    addedGroupAddresses: recoveredMerge.addedGroupAddresses,
    linkedObjects: recoveredMerge.linkedObjects,
    adoptedParameters,
  };
}
