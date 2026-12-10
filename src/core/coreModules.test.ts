import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createHistoryStack,
  pushHistoryState,
  pushNavHistory,
  redoHistoryState,
  undoHistoryState,
} from './history';
import { needsCatalogAssignment, suggestCatalogMatches } from './catalogMatching';
import {
  addSpaceToProject,
  deleteSpaceFromProject,
  formatSpaceWithFloor,
  updateGroupAddressInProject,
} from './projectCommands';
import {
  decodeParametersFromMemoryRanges,
  getReadableParameterMemoryRanges,
  unpackValueFromBuffer,
  compileDeviceMemoryImage,
} from '../utils/knxMemoryImage';
import { applyBusScanMerge, computeBusScanDeviations, ExtendedBusDeviceInfo } from './busScanMerge';
import { DEMO_PROJECTS } from '../utils/starterData';
import type { CatalogItem, KnxDevice } from '../types/knx';

test('HistoryStack supports push, undo, redo, and clearing redo branch on new edits', () => {
  let stack = createHistoryStack('v0');
  stack = pushHistoryState(stack, 'v1', 'Erster Schritt');
  stack = pushHistoryState(stack, 'v2', 'Zweiter Schritt');
  assert.equal(stack.present, 'v2');
  assert.equal(stack.past.length, 2);

  const u1 = undoHistoryState(stack);
  stack = u1.stack;
  assert.equal(stack.present, 'v1');
  assert.equal(u1.appliedLabel, 'Zweiter Schritt');
  assert.equal(stack.future.length, 1);

  const r1 = redoHistoryState(stack);
  stack = r1.stack;
  assert.equal(stack.present, 'v2');
  assert.equal(stack.future.length, 0);

  // Undo then branch with new edit clears future
  stack = undoHistoryState(stack).stack;
  stack = pushHistoryState(stack, 'v1b', 'Alternativer Schritt');
  assert.equal(stack.future.length, 0);
  assert.equal(stack.present, 'v1b');
});

test('pushNavHistory deduplicates consecutive identical entries', () => {
  let nav = pushNavHistory<string>([], { tab: 'topology', deviceId: 'D1', gaId: null, spaceId: null });
  nav = pushNavHistory(nav, { tab: 'topology', deviceId: 'D1', gaId: null, spaceId: null });
  assert.equal(nav.length, 1);

  nav = pushNavHistory(nav, { tab: 'groupAddresses', deviceId: 'D1', gaId: 'GA-1', spaceId: null });
  assert.equal(nav.length, 2);
});

test('needsCatalogAssignment & suggestCatalogMatches rank designation matches accurately', () => {
  const unlinkedGlastaster: KnxDevice = {
    id: 'D-UNLINKED-GT',
    name: 'Glastaster 2 Flur',
    manufacturer: 'MDT',
    orderNumber: 'BUS-SCAN',
    description: 'Erkannt auf dem Bus',
    areaAddress: 1,
    lineAddress: 1,
    deviceAddress: 12,
    medium: 'TP',
    roomId: '',
    comObjects: [],
    parameters: [],
    programming: { Adr: true, Prg: false, Par: false, Grp: false, Cfg: false },
    lastModified: '2026-01-01',
  };

  assert.equal(needsCatalogAssignment(unlinkedGlastaster), true);

  const catalog: CatalogItem[] = [
    {
      id: 'CAT-AKS',
      manufacturer: 'MDT technologies',
      name: 'MDT Schaltaktor 16-fach AKS-1616.03',
      orderNumber: 'AKS-1616.03',
      category: 'Schaltaktor',
      medium: 'TP',
      description: 'Schaltaktor',
      defaultComObjects: [],
      defaultParameters: [],
    },
    {
      id: 'CAT-GT2',
      manufacturer: 'MDT technologies',
      name: 'MDT Glastaster II Smart',
      orderNumber: 'BE-GT2TW.01',
      category: 'Tastsensor',
      medium: 'TP',
      description: 'Tastsensor mit Display',
      defaultComObjects: [],
      defaultParameters: [],
    },
  ];

  const suggestions = suggestCatalogMatches(unlinkedGlastaster, catalog);
  assert.ok(suggestions.length >= 1);
  assert.equal(suggestions[0].item.id, 'CAT-GT2');
});

test('formatSpaceWithFloor disambiguates identical room names and deleteSpaceFromProject cleans devices', () => {
  const base = structuredClone(DEMO_PROJECTS[0]);
  const bld = base.spaces.find((s) => s.type === 'Building')!;
  const eg = base.spaces.find((s) => s.name === 'Erdgeschoss')!;
  const og = base.spaces.find((s) => s.name === 'Obergeschoss')!;

  const resEg = addSpaceToProject(base, 'Flur', 'Room', eg.id, 'SP-FLUR-EG');
  const resOg = addSpaceToProject(resEg.project, 'Flur', 'Room', og.id, 'SP-FLUR-OG');
  assert.equal(bld.type, 'Building');

  const labelEg = formatSpaceWithFloor('SP-FLUR-EG', resOg.project.spaces);
  const labelOg = formatSpaceWithFloor('SP-FLUR-OG', resOg.project.spaces);
  assert.equal(labelEg, 'Erdgeschoss › Flur');
  assert.equal(labelOg, 'Obergeschoss › Flur');

  // Assign a device to SP-FLUR-OG and then delete it
  const withDevice = {
    ...resOg.project,
    devices: resOg.project.devices.map((d, idx) =>
      idx === 0 ? { ...d, roomId: 'SP-FLUR-OG' } : d
    ),
  };
  const deleted = deleteSpaceFromProject(withDevice, 'SP-FLUR-OG');
  assert.equal(deleted.removedSpaceIds.includes('SP-FLUR-OG'), true);
  assert.equal(deleted.unassignedDeviceCount, 1);
  assert.equal(deleted.project.devices[0].roomId, undefined);
});

test('updateGroupAddressInProject updates GA metadata cleanly', () => {
  const base = structuredClone(DEMO_PROJECTS[0]);
  const targetGa = base.groupAddresses[0];
  const next = updateGroupAddressInProject(base, targetGa.id, {
    name: 'Foyer Licht Neu',
    dpt: '1.001',
    description: 'Aktualisiert',
  });
  assert.equal(next.groupAddresses[0].name, 'Foyer Licht Neu');
  assert.equal(next.groupAddresses[0].description, 'Aktualisiert');
});

test('Memory pack -> unpack roundtrip recovers boolean, number, and select parameters', () => {
  const device: KnxDevice = {
    id: 'D-MEM-TEST',
    name: 'Testgerät',
    manufacturer: 'MDT',
    orderNumber: 'TEST-1',
    description: '',
    areaAddress: 1,
    lineAddress: 1,
    deviceAddress: 50,
    medium: 'TP',
    roomId: '',
    comObjects: [],
    parameters: [
      { id: 'P-BOOL', name: 'b', label: 'Aktiv', type: 'boolean', value: true, defaultValue: false },
      {
        id: 'P-SEL',
        name: 's',
        label: 'Modus',
        type: 'select',
        value: '2',
        defaultValue: '0',
        options: [
          { value: '0', label: 'Aus' },
          { value: '2', label: 'Automatik' },
        ],
      },
      { id: 'P-NUM', name: 'n', label: 'Zeit', type: 'number', value: 1200, defaultValue: 60 },
    ],
    programming: { Adr: true, Prg: true, Par: true, Grp: true, Cfg: true },
    lastModified: '2026-01-01',
    memoryMap: {
      maskVersion: '0705',
      segments: [{ id: 'SEG-1', name: 'EEPROM', offset: 0x0100, size: 16, address: 0x0100, isRelative: false }],
      comObjectSpecs: [],
      loadProcedures: [],
      parameterRefs: [
        { paramId: 'P-BOOL', codeSegmentId: 'SEG-1', offset: 0, bitOffset: 0, bitSize: 1 },
        { paramId: 'P-SEL', codeSegmentId: 'SEG-1', offset: 0, bitOffset: 2, bitSize: 4 },
        { paramId: 'P-NUM', codeSegmentId: 'SEG-1', offset: 2, bitOffset: 0, bitSize: 16 },
      ],
    },
  };

  const proj = { ...structuredClone(DEMO_PROJECTS[0]), devices: [device] };
  const image = compileDeviceMemoryImage(device, proj);
  assert.equal(image.canWriteApplicationMemory, true);
  assert.ok(image.writes.length >= 1);

  const writeBytes = image.writes[0].dataHex.split(/\s+/).map((h) => parseInt(h, 16));
  const ranges = getReadableParameterMemoryRanges(device);
  assert.equal(ranges.length, 1);

  // Tamper device parameters to defaults before decoding back from bus image
  const tampered: KnxDevice = {
    ...device,
    parameters: device.parameters.map((p) => ({ ...p, value: p.defaultValue ?? false })),
  };
  const decoded = decodeParametersFromMemoryRanges(tampered, [
    { address: image.writes[0].address, bytes: writeBytes },
  ]);

  assert.equal(decoded.updatedCount, 3);
  assert.equal(decoded.parameters.find((p) => p.id === 'P-BOOL')?.value, true);
  assert.equal(decoded.parameters.find((p) => p.id === 'P-SEL')?.value, '2');
  assert.equal(decoded.parameters.find((p) => p.id === 'P-NUM')?.value, 1200);

  // Direct buffer unpack check
  assert.equal(
    unpackValueFromBuffer(new Uint8Array([0x00, 0x2a]), 0, 0, 16, { type: 'number' }),
    42
  );
});

test('computeBusScanDeviations & applyBusScanMerge report deviations and adopt bus parameters', () => {
  const project = structuredClone(DEMO_PROJECTS[0]);
  const existing = project.devices.find((d) => d.deviceAddress === 2)!; // 1.1.2

  const busDevices: ExtendedBusDeviceInfo[] = [
    {
      physicalAddress: '1.1.2',
      reachable: true,
      manufacturerId: '0083',
      recoveredGroupAddresses: ['1/0/1', '1/0/99'], // 1/0/99 is bus-only
      decodedParameters: [
        { paramId: existing.parameters[1].id, label: existing.parameters[1].label, value: 999 },
      ],
    },
    {
      physicalAddress: '1.1.40',
      reachable: true,
      manufacturerId: '0083',
      recoveredProductName: 'Neuer Bus-Teilnehmer 1.1.40',
      recoveredGroupAddresses: ['1/0/99'],
    },
  ];

  const diff = computeBusScanDeviations(busDevices, project);
  assert.equal(diff.summary.busCount, 2);
  assert.equal(diff.summary.mismatchCount, 1);
  assert.equal(diff.summary.newOnBusCount, 1);

  const report112 = diff.reports.find((r) => r.physicalAddress === '1.1.2')!;
  assert.deepEqual(report112.busOnlyGas, ['1/0/99']);
  assert.equal(report112.parameterDiffCount, 1);

  const merged = applyBusScanMerge(
    project,
    diff.reports.map((r) => ({
      info: busDevices.find((b) => b.physicalAddress === r.physicalAddress)!,
      action: r.defaultAction,
    }))
  );

  assert.equal(merged.addedDevices, 1);
  assert.ok(merged.addedGroupAddresses >= 1);
  assert.equal(merged.adoptedParameters, 1);
  const updated112 = merged.project.devices.find((d) => d.deviceAddress === 2)!;
  assert.equal(updated112.parameters[1].value, 999);
});
