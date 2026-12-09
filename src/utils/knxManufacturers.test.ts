import assert from 'node:assert/strict';
import test from 'node:test';
import type { KnxBusDeviceInfo, KnxProject } from '../types/knx.ts';
import {
  buildProjectDeviceFromBusInfo,
  normalizeManufacturerCode,
  reconcileScannedBusDevice,
  resolveKnxManufacturerName,
  resolveKnxMaskLabel,
} from './knxManufacturers.ts';
import { buildMemoryDiffLines, summarizeMemoryDiff } from './knxMemoryImage.ts';

test('normalizeManufacturerCode, resolveKnxManufacturerName, and resolveKnxMaskLabel decode KNX IDs cleanly', () => {
  assert.equal(normalizeManufacturerCode('83'), 'M-0083');
  assert.equal(normalizeManufacturerCode('m-00fa'), 'M-00FA');
  assert.equal(resolveKnxManufacturerName('M-00FA'), 'OpenKNX / TAPKO');
  assert.equal(resolveKnxManufacturerName('0083'), 'MDT technologies');
  assert.equal(resolveKnxManufacturerName('M-0100'), 'Selfbus');
  assert.equal(resolveKnxManufacturerName('M-DEAD'), 'M-DEAD');

  assert.equal(resolveKnxMaskLabel('07B0'), 'System B (TP1)');
  assert.equal(resolveKnxMaskLabel('MV-57B0'), 'KNXnet/IP (System B)');
  assert.equal(resolveKnxMaskLabel('0012'), 'System 1 (BCU 1 · TP1)');
  assert.equal(resolveKnxMaskLabel('ABCD'), 'Maske 0xABCD');
});

test('reconcileScannedBusDevice identifies matched, mismatch, and new devices against project', () => {
  const project: KnxProject = {
    id: 'P-SCAN',
    name: 'Scan Test',
    projectNumber: 'ST1',
    etsVersion: 'KNX XML v21',
    groupAddressStyle: 'ThreeLevel',
    comment: '',
    lastModified: '2026-12-01',
    sourceFormat: 'demo',
    areas: [],
    lines: [],
    devices: [
      {
        id: 'D-EXIST-MDT',
        name: 'Flur Schaltaktor',
        manufacturer: 'MDT technologies',
        orderNumber: 'AKS-0816.03',
        description: '',
        areaAddress: 1,
        lineAddress: 1,
        deviceAddress: 4,
        medium: 'TP',
        comObjects: [],
        parameters: [],
        programming: { Adr: true, Prg: true, Par: true, Grp: true, Cfg: true },
        lastModified: '2026-12-01',
      },
    ],
    spaces: [],
    groupRanges: [],
    groupAddresses: [],
  };

  const matchedInfo: KnxBusDeviceInfo = {
    physicalAddress: '1.1.4',
    reachable: true,
    manufacturerId: 'M-0083',
    maskVersion: '07B0',
  };
  const matchedRes = reconcileScannedBusDevice(matchedInfo, project);
  assert.equal(matchedRes.status, 'matched');
  assert.equal(matchedRes.manufacturerName, 'MDT technologies');
  assert.equal(matchedRes.matchingProjectDeviceId, 'D-EXIST-MDT');

  const mismatchInfo: KnxBusDeviceInfo = {
    physicalAddress: '1.1.4',
    reachable: true,
    manufacturerId: 'M-00FA',
    maskVersion: '07B0',
  };
  const mismatchRes = reconcileScannedBusDevice(mismatchInfo, project);
  assert.equal(mismatchRes.status, 'mismatch');
  assert.equal(mismatchRes.manufacturerName, 'OpenKNX / TAPKO');

  const newInfo: KnxBusDeviceInfo = {
    physicalAddress: '1.1.19',
    reachable: true,
    manufacturerId: 'M-00FA',
    maskVersion: '57B0',
    serialNumberHex: '00 FA 11 22 33 44',
    loadStates: { addressTable: 2, associationTable: 2, applicationProgram: 2 },
  };
  const newRes = reconcileScannedBusDevice(newInfo, project);
  assert.equal(newRes.status, 'new');
  assert.equal(newRes.maskLabel, 'KNXnet/IP (System B)');

  const importedDev = buildProjectDeviceFromBusInfo(newRes);
  assert.equal(importedDev.areaAddress, 1);
  assert.equal(importedDev.lineAddress, 1);
  assert.equal(importedDev.deviceAddress, 19);
  assert.equal(importedDev.medium, 'IP');
  assert.equal(importedDev.isCoupler, true);
  assert.equal(importedDev.programming.Adr, true);
  assert.equal(importedDev.programming.Prg, true);
  assert.equal(importedDev.programming.Grp, true);
});

test('buildMemoryDiffLines and summarizeMemoryDiff classify matching, differing, and partial bytes', () => {
  const expected = [0x00, 0x02, 0x11, 0x04, 0xaa, 0xbb];
  const actual = [0x00, 0x02, 0x11, 0x05, 0xaa];

  const rows = buildMemoryDiffLines(0x4000, expected, actual);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].rowAddress, 0x4000);
  assert.equal(rows[0].cells[0].status, 'match');
  assert.equal(rows[0].cells[3].status, 'diff');
  assert.equal(rows[0].cells[3].expected, 0x04);
  assert.equal(rows[0].cells[3].actual, 0x05);
  assert.equal(rows[0].cells[5].status, 'expected-only');

  const summary = summarizeMemoryDiff(rows);
  assert.equal(summary.matched, 4);
  assert.equal(summary.diff, 1);
  assert.equal(summary.expectedOnly, 1);
  assert.equal(summary.actualOnly, 0);
  assert.equal(summary.total, 6);
});
