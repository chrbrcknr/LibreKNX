import { ComObject, KnxDevice, Language } from '../types/knx';
import { getVisibleComObjects } from './parameterConditions';

export type ComObjectSummaryState = 'empty' | 'incomplete' | 'pendingDownload' | 'complete';

export interface ComObjectStatusSummary {
  total: number;
  linkedCount: number;
  unlinkedCount: number;
  inactiveCount: number;
  linkedPercent: number;
  grpProgrammed: boolean;
  linkedComObjects: ComObject[];
  unlinkedComObjects: ComObject[];
  state: ComObjectSummaryState;
}

/**
 * Summarizes the group-address linking and programming status (Grp flag)
 * of all active communication objects belonging to a KNX device.
 */
export function summarizeDeviceComObjects(device: KnxDevice): ComObjectStatusSummary {
  const activeComObjects = getVisibleComObjects(device.comObjects, device.parameters);
  const total = activeComObjects.length;
  const linkedComObjects = activeComObjects.filter((co) => co.groupAddressIds.length > 0);
  const unlinkedComObjects = activeComObjects.filter((co) => co.groupAddressIds.length === 0);
  const inactiveCount = activeComObjects.filter((co) => !co.flags.C).length;

  const linkedCount = linkedComObjects.length;
  const unlinkedCount = unlinkedComObjects.length;
  const linkedPercent = total === 0 ? 100 : Math.round((linkedCount / total) * 100);
  const grpProgrammed = Boolean(device.programming.Grp);

  let state: ComObjectSummaryState;
  if (total === 0) {
    state = 'empty';
  } else if (unlinkedCount > 0) {
    state = 'incomplete';
  } else if (!grpProgrammed) {
    state = 'pendingDownload';
  } else {
    state = 'complete';
  }

  return {
    total,
    linkedCount,
    unlinkedCount,
    inactiveCount,
    linkedPercent,
    grpProgrammed,
    linkedComObjects,
    unlinkedComObjects,
    state,
  };
}

export function formatComObjectSummaryHeadline(
  summary: ComObjectStatusSummary,
  language: Language = 'de'
): string {
  if (summary.total === 0) {
    return language === 'en' ? 'No communication objects' : 'Keine Kommunikationsobjekte';
  }
  if (language === 'en') {
    return `${summary.linkedCount}/${summary.total} linked (${summary.linkedPercent}%)`;
  }
  return `${summary.linkedCount}/${summary.total} verknüpft (${summary.linkedPercent} %)`;
}
