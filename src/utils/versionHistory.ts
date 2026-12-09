import { KnxProject, Language } from '../types/knx';

export const STORAGE_KEY_PROJECT_HISTORY = 'libreknx_project_history_v1';
export const DEFAULT_MAX_HISTORY_VERSIONS = 25;

export interface ProjectVersionSnapshot {
  id: string;
  projectId: string;
  lastModified: string;
  label: string;
  deviceCount: number;
  groupAddressCount: number;
  snapshot: KnxProject;
}

export type ProjectHistoryMap = Record<string, ProjectVersionSnapshot[]>;

function getDefaultStorage(): Storage | undefined {
  try {
    return typeof localStorage !== 'undefined' ? localStorage : undefined;
  } catch {
    return undefined;
  }
}

export function loadProjectHistory(storage: Storage | undefined = getDefaultStorage()): ProjectHistoryMap {
  if (!storage) return {};
  try {
    const raw = storage.getItem(STORAGE_KEY_PROJECT_HISTORY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return {};
    }
    const clean: ProjectHistoryMap = {};
    for (const [projectId, entries] of Object.entries(parsed)) {
      if (!Array.isArray(entries)) continue;
      const valid = entries.filter(
        (e): e is ProjectVersionSnapshot =>
          Boolean(e) &&
          typeof e === 'object' &&
          typeof e.id === 'string' &&
          typeof e.lastModified === 'string' &&
          Boolean(e.snapshot) &&
          typeof e.snapshot === 'object'
      );
      if (valid.length > 0) {
        clean[projectId] = valid;
      }
    }
    return clean;
  } catch {
    return {};
  }
}

export function saveProjectHistory(
  history: ProjectHistoryMap,
  storage: Storage | undefined = getDefaultStorage()
): void {
  if (!storage) return;
  try {
    storage.setItem(STORAGE_KEY_PROJECT_HISTORY, JSON.stringify(history));
  } catch {
    // Ignore storage quota errors
  }
}

function projectContentFingerprint(project: KnxProject): string {
  const { lastModified: _ignored, ...rest } = project;
  return JSON.stringify(rest);
}

export function createProjectSnapshot(
  project: KnxProject,
  label: string
): ProjectVersionSnapshot {
  const cloned = structuredClone(project);
  return {
    id: `VER-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
    projectId: project.id,
    lastModified: cloned.lastModified,
    label,
    deviceCount: cloned.devices.length,
    groupAddressCount: cloned.groupAddresses.length,
    snapshot: cloned,
  };
}

export function ensureBaselineSnapshots(
  history: ProjectHistoryMap,
  projects: KnxProject[],
  defaultLabel = 'Ausgangsstand geladen'
): ProjectHistoryMap {
  let changed = false;
  const next: ProjectHistoryMap = { ...history };
  for (const project of projects) {
    if (!next[project.id] || next[project.id].length === 0) {
      next[project.id] = [createProjectSnapshot(project, defaultLabel)];
      changed = true;
    }
  }
  return changed ? next : history;
}

export function recordProjectSnapshot(
  history: ProjectHistoryMap,
  project: KnxProject,
  label: string,
  options?: { force?: boolean; maxVersions?: number }
): ProjectHistoryMap {
  const maxVersions = options?.maxVersions ?? DEFAULT_MAX_HISTORY_VERSIONS;
  const existing = history[project.id] ?? [];

  if (!options?.force && existing.length > 0) {
    const latest = existing[0];
    if (
      latest.lastModified === project.lastModified &&
      projectContentFingerprint(latest.snapshot) === projectContentFingerprint(project)
    ) {
      return history;
    }
  }

  const entry = createProjectSnapshot(project, label);
  const updated = [entry, ...existing].slice(0, maxVersions);

  return {
    ...history,
    [project.id]: updated,
  };
}

export function removeProjectHistory(
  history: ProjectHistoryMap,
  projectId: string
): ProjectHistoryMap {
  if (!(projectId in history)) return history;
  const next = { ...history };
  delete next[projectId];
  return next;
}

export function clearProjectHistoryExceptCurrent(
  history: ProjectHistoryMap,
  currentProject: KnxProject,
  label = 'Aktueller Stand'
): ProjectHistoryMap {
  return {
    ...history,
    [currentProject.id]: [createProjectSnapshot(currentProject, label)],
  };
}

export function formatLastModified(value: string, language: Language = 'de'): string {
  if (!value) return '—';
  // Date-only format YYYY-MM-DD
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    const [y, m, d] = value.split('-');
    return language === 'de' ? `${d}.${m}.${y}` : value;
  }

  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) {
    return value;
  }

  const pad = (n: number) => String(n).padStart(2, '0');
  const y = parsed.getFullYear();
  const m = pad(parsed.getMonth() + 1);
  const d = pad(parsed.getDate());
  const hh = pad(parsed.getHours());
  const mm = pad(parsed.getMinutes());
  const ss = pad(parsed.getSeconds());

  return language === 'de'
    ? `${d}.${m}.${y}, ${hh}:${mm}:${ss}`
    : `${y}-${m}-${d} ${hh}:${mm}:${ss}`;
}
