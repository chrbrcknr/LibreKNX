import test from 'node:test';
import assert from 'node:assert/strict';
import { KnxDevice } from '../types/knx';
import {
  formatComObjectSummaryHeadline,
  summarizeDeviceComObjects,
} from './comObjectSummary';

function makeDevice(overrides: Partial<KnxDevice> = {}): KnxDevice {
  return {
    id: 'D-TEST',
    name: 'Test Aktor',
    manufacturer: 'MDT',
    orderNumber: 'AKS-0416.03',
    description: '',
    areaAddress: 1,
    lineAddress: 1,
    deviceAddress: 10,
    medium: 'TP',
    lastModified: '2026-11-23',
    programming: { Adr: true, Prg: true, Par: true, Grp: false, Cfg: true },
    comObjects: [],
    parameters: [],
    ...overrides,
  };
}

test('summarizeDeviceComObjects detects incomplete, pendingDownload, complete, and empty states', () => {
  const emptyDev = makeDevice({ comObjects: [] });
  assert.equal(summarizeDeviceComObjects(emptyDev).state, 'empty');
  assert.equal(
    formatComObjectSummaryHeadline(summarizeDeviceComObjects(emptyDev), 'de'),
    'Keine Kommunikationsobjekte'
  );

  const partialDev = makeDevice({
    comObjects: [
      {
        id: 'CO-0',
        number: 0,
        name: 'Kanal A',
        functionText: 'Schalten',
        objectSize: '1 Bit',
        dpt: '1.001',
        flags: { C: true, R: false, W: true, T: false, U: false, I: false },
        groupAddressIds: ['GA-1'],
      },
      {
        id: 'CO-1',
        number: 1,
        name: 'Kanal A Status',
        functionText: 'Status',
        objectSize: '1 Bit',
        dpt: '1.001',
        flags: { C: true, R: true, W: false, T: true, U: false, I: false },
        groupAddressIds: [],
      },
      {
        id: 'CO-2',
        number: 2,
        name: 'Sperren',
        functionText: 'Sperre',
        objectSize: '1 Bit',
        dpt: '1.001',
        flags: { C: false, R: false, W: true, T: false, U: false, I: false },
        groupAddressIds: [],
      },
    ],
  });

  const partialSummary = summarizeDeviceComObjects(partialDev);
  assert.equal(partialSummary.state, 'incomplete');
  assert.equal(partialSummary.total, 3);
  assert.equal(partialSummary.linkedCount, 1);
  assert.equal(partialSummary.unlinkedCount, 2);
  assert.equal(partialSummary.inactiveCount, 1);
  assert.equal(partialSummary.linkedPercent, 33);
  assert.deepEqual(
    partialSummary.unlinkedComObjects.map((c) => c.number),
    [1, 2]
  );

  const allLinkedPending = makeDevice({
    programming: { Adr: true, Prg: true, Par: true, Grp: false, Cfg: true },
    comObjects: [
      {
        id: 'CO-0',
        number: 0,
        name: 'Kanal A',
        functionText: 'Schalten',
        objectSize: '1 Bit',
        dpt: '1.001',
        flags: { C: true, R: false, W: true, T: false, U: false, I: false },
        groupAddressIds: ['GA-1'],
      },
    ],
  });
  const pendingSummary = summarizeDeviceComObjects(allLinkedPending);
  assert.equal(pendingSummary.state, 'pendingDownload');
  assert.equal(pendingSummary.grpProgrammed, false);
  assert.equal(formatComObjectSummaryHeadline(pendingSummary, 'en'), '1/1 linked (100%)');

  const completeDev = makeDevice({
    programming: { Adr: true, Prg: true, Par: true, Grp: true, Cfg: true },
    comObjects: allLinkedPending.comObjects,
  });
  assert.equal(summarizeDeviceComObjects(completeDev).state, 'complete');
});
