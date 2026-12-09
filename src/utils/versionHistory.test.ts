import test from 'node:test';
import assert from 'node:assert/strict';
import { DEMO_PROJECTS } from './starterData';
import {
  STORAGE_KEY_PROJECT_HISTORY,
  clearProjectHistoryExceptCurrent,
  ensureBaselineSnapshots,
  formatLastModified,
  loadProjectHistory,
  recordProjectSnapshot,
  removeProjectHistory,
  saveProjectHistory,
} from './versionHistory';

function createMemoryStorage(): Storage {
  const store = new Map<string, string>();
  return {
    get length() {
      return store.size;
    },
    clear() {
      store.clear();
    },
    getItem(key: string) {
      return store.get(key) ?? null;
    },
    key(index: number) {
      return Array.from(store.keys())[index] ?? null;
    },
    removeItem(key: string) {
      store.delete(key);
    },
    setItem(key: string, value: string) {
      store.set(key, value);
    },
  };
}

test('loadProjectHistory and saveProjectHistory roundtrip valid snapshots and handle corrupt JSON', () => {
  const storage = createMemoryStorage();
  const baseProject = structuredClone(DEMO_PROJECTS[0]);
  const history = recordProjectSnapshot({}, baseProject, 'Initial');

  saveProjectHistory(history, storage);
  assert.ok(storage.getItem(STORAGE_KEY_PROJECT_HISTORY));

  const loaded = loadProjectHistory(storage);
  assert.equal(loaded[baseProject.id].length, 1);
  assert.equal(loaded[baseProject.id][0].lastModified, baseProject.lastModified);
  assert.equal(loaded[baseProject.id][0].label, 'Initial');

  storage.setItem(STORAGE_KEY_PROJECT_HISTORY, '{not-valid-json');
  assert.deepEqual(loadProjectHistory(storage), {});
});

test('recordProjectSnapshot preserves newest-first order, deep-clones, deduplicates, and caps maxVersions', () => {
  const projV1 = structuredClone(DEMO_PROJECTS[0]);
  projV1.lastModified = '2026-11-20T10:00:00.000Z';

  let history = ensureBaselineSnapshots({}, [projV1], 'Ausgangsstand');
  assert.equal(history[projV1.id].length, 1);

  // Deduplicates identical state + identical lastModified when not forced
  history = recordProjectSnapshot(history, projV1, 'Duplikat');
  assert.equal(history[projV1.id].length, 1);

  // Mutating projV2 and updating lastModified creates a new revision
  const projV2 = structuredClone(projV1);
  projV2.lastModified = '2026-11-20T10:05:00.000Z';
  projV2.devices[0].name = 'Geändertes Interface';
  history = recordProjectSnapshot(history, projV2, 'Gerät umbenannt');
  assert.equal(history[projV1.id].length, 2);
  assert.equal(history[projV1.id][0].lastModified, '2026-11-20T10:05:00.000Z');
  assert.equal(history[projV1.id][1].lastModified, '2026-11-20T10:00:00.000Z');
  assert.notEqual(
    history[projV1.id][1].snapshot.devices[0].name,
    'Geändertes Interface'
  );

  // Enforces maxVersions cap
  for (let i = 0; i < 6; i++) {
    const nextProj = structuredClone(projV2);
    nextProj.lastModified = `2026-11-20T10:1${i}:00.000Z`;
    history = recordProjectSnapshot(history, nextProj, `Schritt ${i}`, {
      force: true,
      maxVersions: 4,
    });
  }
  assert.equal(history[projV1.id].length, 4);
  assert.equal(history[projV1.id][0].label, 'Schritt 5');
});

test('clearProjectHistoryExceptCurrent and removeProjectHistory clean project entries', () => {
  const proj = structuredClone(DEMO_PROJECTS[0]);
  let history = recordProjectSnapshot({}, proj, 'V1');
  const proj2 = { ...structuredClone(proj), lastModified: '2026-11-20T12:00:00.000Z' };
  history = recordProjectSnapshot(history, proj2, 'V2', { force: true });
  assert.equal(history[proj.id].length, 2);

  history = clearProjectHistoryExceptCurrent(history, proj2, 'Bereinigt');
  assert.equal(history[proj.id].length, 1);
  assert.equal(history[proj.id][0].label, 'Bereinigt');

  history = removeProjectHistory(history, proj.id);
  assert.equal(history[proj.id], undefined);
});

test('formatLastModified formats date-only and full ISO timestamps in DE and EN', () => {
  assert.equal(formatLastModified('2026-11-18', 'de'), '18.11.2026');
  assert.equal(formatLastModified('2026-11-18', 'en'), '2026-11-18');

  const formattedDe = formatLastModified('2026-11-20T15:05:09.000Z', 'de');
  assert.match(formattedDe, /^\d{2}\.\d{2}\.\d{4}, \d{2}:\d{2}:\d{2}$/);

  const formattedEn = formatLastModified('2026-11-20T15:05:09.000Z', 'en');
  assert.match(formattedEn, /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/);
});
