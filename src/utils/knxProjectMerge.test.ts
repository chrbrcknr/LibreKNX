import test from 'node:test';
import assert from 'node:assert/strict';
import { KnxProject } from '../types/knx';
import { mergeKnxProjects } from './knxProjectMerge';

function makeTestProject(opts: {
  id: string;
  name: string;
  paList: Array<{ addr: number; line?: number; devName: string; gaIds: string[] }>;
  gas: Array<{ id: string; address: string; name: string; dpt?: '1.001' | '5.001' }>;
  roomName?: string;
}): KnxProject {
  const buildingId = `${opts.id}-SP-B`;
  const floorId = `${opts.id}-SP-F`;
  const roomId = `${opts.id}-SP-R`;

  return {
    id: opts.id,
    name: opts.name,
    projectNumber: opts.id,
    etsVersion: 'KNX XML v21',
    groupAddressStyle: 'ThreeLevel',
    comment: '',
    lastModified: '2026-01-01',
    sourceFormat: 'knxproj',
    areas: [{ id: `${opts.id}-A1`, address: 1, name: 'Bereich 1' }],
    lines: [{ id: `${opts.id}-L1`, address: 1, name: 'Linie 1.1', medium: 'TP', areaId: `${opts.id}-A1` }],
    spaces: [
      { id: buildingId, name: 'Haus', type: 'Building', parentId: null },
      { id: floorId, name: 'EG', type: 'Floor', parentId: buildingId },
      { id: roomId, name: opts.roomName ?? 'Wohnzimmer', type: 'Room', parentId: floorId },
    ],
    groupRanges: [],
    groupAddresses: opts.gas.map((g) => {
      const [main, middle, sub] = g.address.split('/').map(Number);
      return {
        id: g.id,
        address: g.address,
        main,
        middle,
        sub,
        name: g.name,
        dpt: g.dpt ?? '1.001',
        description: '',
      };
    }),
    devices: opts.paList.map((item, idx) => ({
      id: `${opts.id}-D-${idx}`,
      name: item.devName,
      manufacturer: 'MDT',
      orderNumber: 'BE-GT2TW.01',
      areaAddress: 1,
      lineAddress: item.line ?? 1,
      deviceAddress: item.addr,
      medium: 'TP',
      roomId,
      description: '',
      lastModified: '2026-01-01',
      programming: { Adr: true, Prg: true, Par: true, Grp: true, Cfg: true },
      comObjects: [
        {
          id: `${opts.id}-CO-${idx}`,
          number: 0,
          name: 'Schalten',
          functionText: 'Ein/Aus',
          objectSize: '1 Bit',
          dpt: '1.001',
          flags: { C: true, R: false, W: true, T: true, U: false, I: false },
          groupAddressIds: item.gaIds,
          sendingGroupAddressId: item.gaIds[0],
        },
      ],
      parameters: [
        {
          id: 'P-MODE',
          name: 'Mode',
          label: 'Betriebsart',
          type: 'select',
          value: 'switch',
          defaultValue: 'switch',
          options: [{ value: 'switch', label: 'Schalten' }],
        },
        {
          id: 'P-CHILD',
          name: 'Child',
          label: 'Schaltbefehl',
          type: 'select',
          value: 'toggle',
          defaultValue: 'toggle',
          visibleWhen: [{ paramId: 'P-MODE', test: 'switch' }],
        },
      ],
    })),
  };
}

test('mergeKnxProjects resolves colliding PAs across ETS test-version split projects and unifies GAs', () => {
  const projA = makeTestProject({
    id: 'TEST-1',
    name: 'Testprojekt EG',
    paList: [
      { addr: 1, devName: 'Schaltaktor EG', gaIds: ['GA-A-1'] },
      { addr: 2, devName: 'Taster Flur', gaIds: ['GA-A-1', 'GA-A-2'] },
    ],
    gas: [
      { id: 'GA-A-1', address: '1/0/1', name: 'Flur Licht Schalten' },
      { id: 'GA-A-2', address: '1/0/2', name: 'Wohnen Decke' },
    ],
    roomName: 'Wohnzimmer',
  });

  const projB = makeTestProject({
    id: 'TEST-2',
    name: 'Testprojekt Jalousie',
    paList: [
      { addr: 1, devName: 'Jalousieaktor', gaIds: ['GA-B-1', 'GA-B-2'] },
      { addr: 2, devName: 'Glastaster Wohnzimmer', gaIds: ['GA-B-1'] },
    ],
    gas: [
      // Same GA 1/0/1 with a different internal ID — must unify!
      { id: 'GA-B-1', address: '1/0/1', name: 'Flur Licht Zentral' },
      { id: 'GA-B-2', address: '2/0/1', name: 'Raffstore Auf/Ab' },
    ],
    roomName: 'Wohnzimmer',
  });

  const projC = makeTestProject({
    id: 'TEST-3',
    name: 'Testprojekt Heizung',
    paList: [{ addr: 1, devName: 'Heizungsaktor', gaIds: ['GA-C-1'] }],
    gas: [{ id: 'GA-C-1', address: '3/0/1', name: 'Heizung Ventil', dpt: '5.001' }],
    roomName: 'Technikraum',
  });

  const res = mergeKnxProjects([
    { id: 's1', label: 'Teil_1.knxproj', project: projA },
    { id: 's2', label: 'Teil_2.knxproj', project: projB },
    { id: 's3', label: 'Teil_3.knxproj', project: projC },
  ]);

  assert.equal(res.summary.sourcesMerged, 3);
  assert.equal(res.project.devices.length, 5);
  assert.equal(res.summary.paCollisionsDetected, 3);
  assert.equal(res.summary.devicesReassigned, 3);

  // All resulting physical addresses must be unique
  const pas = res.project.devices.map((d) => `${d.areaAddress}.${d.lineAddress}.${d.deviceAddress}`);
  assert.equal(new Set(pas).size, 5);
  assert.deepEqual(pas, ['1.1.1', '1.1.2', '1.1.3', '1.1.4', '1.1.5']);

  // Reassigned devices must have Adr=false so ETS/LibreKNX knows PA needs programming
  const jalousie = res.project.devices.find((d) => d.name === 'Jalousieaktor')!;
  assert.equal(jalousie.deviceAddress, 3);
  assert.equal(jalousie.programming.Adr, false);

  // Original devices keep Adr=true
  const schaltaktor = res.project.devices.find((d) => d.name === 'Schaltaktor EG')!;
  assert.equal(schaltaktor.programming.Adr, true);

  // GA 1/0/1 appears only once and Glastaster from projB links to the unified GA id
  const ga101List = res.project.groupAddresses.filter((g) => g.address === '1/0/1');
  assert.equal(ga101List.length, 1);
  assert.equal(res.project.groupAddresses.length, 4); // 1/0/1, 1/0/2, 2/0/1, 3/0/1

  const glastaster = res.project.devices.find((d) => d.name === 'Glastaster Wohnzimmer')!;
  assert.deepEqual(glastaster.comObjects[0].groupAddressIds, [ga101List[0].id]);

  // BuildingSpaces: Haus, EG, Wohnzimmer deduplicated; Technikraum added -> 4 spaces total
  assert.equal(res.project.spaces.length, 4);
  assert.equal(jalousie.roomId, schaltaktor.roomId);

  // Conditional parameter IDs remapped cleanly
  const childParam = glastaster.parameters.find((p) => p.name === 'Child')!;
  const modeParam = glastaster.parameters.find((p) => p.name === 'Mode')!;
  assert.equal(childParam.visibleWhen?.[0].paramId, modeParam.id);
});

test('mergeKnxProjects supports keep-existing, replace-existing, and targetLineAddress override', () => {
  const base = makeTestProject({
    id: 'BASE',
    name: 'Basis',
    paList: [{ addr: 1, devName: 'Basis Gerät', gaIds: ['GA-1'] }],
    gas: [{ id: 'GA-1', address: '1/0/1', name: 'Licht' }],
  });
  const incoming = makeTestProject({
    id: 'INC',
    name: 'Neu',
    paList: [{ addr: 1, devName: 'Neues Gerät', gaIds: ['GA-2'] }],
    gas: [{ id: 'GA-2', address: '1/0/2', name: 'Steckdose' }],
  });

  // keep-existing skips colliding incoming PA
  const keepRes = mergeKnxProjects(
    [
      { id: '1', label: 'A', project: base },
      { id: '2', label: 'B', project: incoming },
    ],
    { paConflictStrategy: 'keep-existing' }
  );
  assert.equal(keepRes.project.devices.length, 1);
  assert.equal(keepRes.project.devices[0].name, 'Basis Gerät');
  assert.equal(keepRes.summary.devicesSkippedDuplicate, 1);

  // replace-existing overwrites colliding PA
  const replaceRes = mergeKnxProjects(
    [
      { id: '1', label: 'A', project: base },
      { id: '2', label: 'B', project: incoming },
    ],
    { paConflictStrategy: 'replace-existing' }
  );
  assert.equal(replaceRes.project.devices.length, 1);
  assert.equal(replaceRes.project.devices[0].name, 'Neues Gerät');

  // targetLineAddress moves incoming project into line 1.2 without PA collision
  const lineRes = mergeKnxProjects([
    { id: '1', label: 'A', project: base },
    { id: '2', label: 'B', project: incoming, targetAreaAddress: 1, targetLineAddress: 2 },
  ]);
  assert.equal(lineRes.project.devices.length, 2);
  assert.equal(lineRes.summary.paCollisionsDetected, 0);
  const movedDev = lineRes.project.devices.find((d) => d.name === 'Neues Gerät')!;
  assert.equal(movedDev.lineAddress, 2);
  assert.equal(movedDev.deviceAddress, 1);
  assert.ok(lineRes.project.lines.some((l) => l.address === 2));
});

test('mergeKnxProjects unifies distinct root Building nodes into one merged Building', () => {
  const projA = makeTestProject({
    id: 'P-A',
    name: 'Teilprojekt EG',
    paList: [{ addr: 1, devName: 'Aktor EG', gaIds: ['GA-1'] }],
    gas: [{ id: 'GA-1', address: '1/0/1', name: 'Flur EG' }],
    roomName: 'Flur',
  });
  projA.spaces[0].name = 'Projekt EG Gebäude';
  projA.spaces[1].name = 'Erdgeschoss';

  const projB = makeTestProject({
    id: 'P-B',
    name: 'Teilprojekt OG',
    paList: [{ addr: 1, devName: 'Aktor OG', gaIds: ['GA-2'] }],
    gas: [{ id: 'GA-2', address: '1/0/2', name: 'Flur OG' }],
    roomName: 'Flur',
  });
  projB.spaces[0].name = 'Projekt OG Gebäude';
  projB.spaces[1].name = 'Obergeschoss';

  const res = mergeKnxProjects(
    [
      { id: 'a', label: 'EG', project: projA },
      { id: 'b', label: 'OG', project: projB },
    ],
    { mergedName: 'Gesamthaus' }
  );

  const buildings = res.project.spaces.filter((s) => s.type === 'Building');
  assert.equal(buildings.length, 1);
  assert.equal(buildings[0].name, 'Gesamthaus');

  const floors = res.project.spaces.filter((s) => s.type === 'Floor');
  assert.equal(floors.length, 2);
  assert.ok(floors.every((f) => f.parentId === buildings[0].id));

  // Both "Flur" rooms exist under their respective floors (not merged across distinct floors)
  const rooms = res.project.spaces.filter((s) => s.type === 'Room');
  assert.equal(rooms.length, 2);
});
