import test from 'node:test';
import assert from 'node:assert/strict';
import {
  isSystemBMaskVersion,
  mergeRecoveredIntoProject,
  parseAddressTableBytes,
  parseAssociationTableBytes,
  reconstructProjectFromBusRecovery,
} from './knxBusRecovery';
import type { KnxBusDeviceInfo } from '../types/knx';
import { DEMO_PROJECTS } from './starterData';

test('isSystemBMaskVersion identifies System B vs System 1/7 masks', () => {
  assert.equal(isSystemBMaskVersion('07B0'), true);
  assert.equal(isSystemBMaskVersion('MV-57B0'), true);
  assert.equal(isSystemBMaskVersion('0701'), false);
  assert.equal(isSystemBMaskVersion(undefined), false);
});

test('parseAddressTableBytes decodes System B AddressTable into own PA and Group Addresses', () => {
  // count=4 (ownPA + 3 GAs): ownPA=1.1.1 (0x1101), GAs: 1/0/1 (0x0801), 1/0/2 (0x0802), 1/1/10 (0x090A)
  const bytes = [0x00, 0x04, 0x11, 0x01, 0x08, 0x01, 0x08, 0x02, 0x09, 0x0a];
  const parsed = parseAddressTableBytes(bytes, true);
  assert.equal(parsed.ownPa, '1.1.1');
  assert.deepEqual(parsed.groupAddresses, ['1/0/1', '1/0/2', '1/1/10']);
});

test('parseAddressTableBytes handles empty or erased (0xFFFF) tables safely', () => {
  assert.deepEqual(parseAddressTableBytes([0xff, 0xff], true), { groupAddresses: [] });
  assert.deepEqual(parseAddressTableBytes([0x00, 0x00], true), { groupAddresses: [] });
  assert.deepEqual(parseAddressTableBytes([], true), { groupAddresses: [] });
});

test('parseAssociationTableBytes decodes System B TSAP -> ASAP pairs', () => {
  // count=2: (tsap=1, asap=0), (tsap=2, asap=3)
  const bytes = [0x00, 0x02, 0x00, 0x01, 0x00, 0x00, 0x00, 0x02, 0x00, 0x03];
  const assocs = parseAssociationTableBytes(bytes, true);
  assert.deepEqual(assocs, [
    { tsap: 1, asap: 0 },
    { tsap: 2, asap: 3 },
  ]);
});

test('reconstructProjectFromBusRecovery builds full KnxProject with devices, GAs, and KO links', () => {
  const recovered: KnxBusDeviceInfo[] = [
    {
      physicalAddress: '1.1.1',
      reachable: true,
      manufacturerId: 'M-0083',
      maskVersion: '07B0',
      hasOpenKnxOfm: false,
      recoveredProductName: 'MDT Schaltaktor (Bus-Recovery)',
      recoveredGroupAddresses: ['1/0/1', '1/0/2'],
      recoveredAssociations: [
        { tsap: 1, asap: 0, groupAddress: '1/0/1' },
        { tsap: 2, asap: 1, groupAddress: '1/0/2' },
      ],
    },
    {
      physicalAddress: '1.1.2',
      reachable: true,
      manufacturerId: 'M-00FA',
      maskVersion: '07B0',
      hasOpenKnxOfm: true,
      recoveredProductName: 'OpenKNX Präsenz',
      recoveredGroupAddresses: ['1/0/1', '1/1/10'],
      recoveredAssociations: [
        { tsap: 1, asap: 1, groupAddress: '1/0/1' },
        { tsap: 2, asap: 2, groupAddress: '1/1/10' },
      ],
    },
  ];

  const proj = reconstructProjectFromBusRecovery(recovered, { projectName: 'Wiederhergestellt' });
  assert.equal(proj.name, 'Wiederhergestellt');
  assert.equal(proj.devices.length, 2);
  assert.equal(proj.groupAddresses.length, 3);
  assert.ok(proj.groupAddresses.some((g) => g.address === '1/1/10'));

  const dev2 = proj.devices.find((d) => d.deviceAddress === 2);
  assert.ok(dev2);
  assert.match(dev2.description, /OpenKNX OFM/);
  assert.equal(dev2.comObjects.length, 2);
});

test('mergeRecoveredIntoProject adds missing GAs and devices to an existing project without duplicates', () => {
  const base = DEMO_PROJECTS[0];
  const recovered: KnxBusDeviceInfo[] = [
    {
      physicalAddress: '1.1.99',
      reachable: true,
      manufacturerId: 'M-00FA',
      maskVersion: '07B0',
      recoveredGroupAddresses: ['9/1/5'],
      recoveredAssociations: [{ tsap: 1, asap: 0, groupAddress: '9/1/5' }],
    },
  ];

  const merged = mergeRecoveredIntoProject(base, recovered, ['1.1.99']);
  assert.equal(merged.addedDevices, 1);
  assert.equal(merged.addedGroupAddresses, 1);
  assert.equal(merged.linkedObjects, 1);
  assert.ok(merged.project.devices.some((d) => d.deviceAddress === 99));
  assert.ok(merged.project.groupAddresses.some((g) => g.address === '9/1/5'));
});
