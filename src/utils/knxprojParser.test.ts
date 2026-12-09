import test from 'node:test';
import assert from 'node:assert/strict';
import JSZip from 'jszip';
import {
  buildCemiFrame,
  checkDptCompatibility,
  encodeDptValue,
  groupAddressToUint16,
  normalizeDptFromEts,
  parseGroupAddress,
  parsePhysicalAddress,
  uint16ToGroupAddress,
} from './knxDpt';
import {
  exportGroupAddressesToEsf,
  exportProjectToKnxprojBytes,
  parseKnxprojBuffer,
} from './knxprojParser';
import { DEMO_PROJECTS } from './starterData';

test('KNX 3-level group address 16-bit encoding/decoding roundtrip', () => {
  const encoded = groupAddressToUint16(3, 2, 15);
  const decoded = uint16ToGroupAddress(encoded);
  assert.equal(decoded.main, 3);
  assert.equal(decoded.middle, 2);
  assert.equal(decoded.sub, 15);
  assert.equal(decoded.address, '3/2/15');
});

test('Physical and group address validation rejects out-of-bounds values', () => {
  assert.deepEqual(parsePhysicalAddress('1.1.12'), { area: 1, line: 1, device: 12 });
  assert.equal(parsePhysicalAddress('16.1.1'), null);
  assert.equal(parsePhysicalAddress('1.1.300'), null);

  assert.deepEqual(parseGroupAddress('1/2/10'), { main: 1, middle: 2, sub: 10 });
  assert.equal(parseGroupAddress('32/0/1'), null);
  assert.equal(parseGroupAddress('1/8/1'), null);
});

test('DPT encoding produces valid KNX hex payloads and CEMI frames', () => {
  assert.deepEqual(encodeDptValue('1.001', true), { hex: '01', display: 'EIN (1)' });
  assert.deepEqual(encodeDptValue('1.001', 0), { hex: '00', display: 'AUS (0)' });
  assert.deepEqual(encodeDptValue('5.001', 100), { hex: 'FF', display: '100 %' });
  assert.equal(normalizeDptFromEts('DPST-9-1'), '9.001');

  const frame = buildCemiFrame('1.1.4', '1/0/2', 'GroupValueWrite', '01');
  assert.equal(frame, '29 00 BC E0 11 04 08 02 01 00 81');
});

test('ETS6 .knxproj export -> parse roundtrip preserves devices, GAs, spaces, and KO links', async () => {
  const source = DEMO_PROJECTS[0];
  const bytes = await exportProjectToKnxprojBytes(source);
  const { project: imported, diagnostics } = await parseKnxprojBuffer(bytes, 'SmartOffice.knxproj');

  assert.equal(imported.name, source.name);
  assert.equal(imported.areas.length, source.areas.length);
  assert.equal(imported.lines.length, source.lines.length);
  assert.equal(imported.devices.length, source.devices.length);
  assert.equal(imported.groupAddresses.length, source.groupAddresses.length);
  assert.equal(imported.spaces.length, source.spaces.length);
  assert.ok(diagnostics.linksImported >= 8);

  const actor = imported.devices.find((d) => d.deviceAddress === 2 && d.lineAddress === 1);
  assert.ok(actor);
  assert.equal(actor.comObjects[0].groupAddressIds.includes('GA-1-0-1'), true);
});

test('Parser rejects password-protected .knxproj with clear German error', async () => {
  const zip = new JSZip();
  zip.file('P-0123.zip', new Uint8Array([1, 2, 3, 4]));
  const bytes = await zip.generateAsync({ type: 'uint8array' });

  await assert.rejects(
    () => parseKnxprojBuffer(bytes, 'locked.knxproj'),
    /Passwortgeschütztes ETS-Projekt/
  );
});

test('ESF export outputs valid ETS OPC group address lines', () => {
  const esf = exportGroupAddressesToEsf(DEMO_PROJECTS[0]);
  assert.ok(esf.includes('1/0/1\tFoyer Deckenlicht Schalten'));
  assert.ok(esf.includes('DPT 9.001'));
});

test('checkDptCompatibility allows exact DPT matches and blocks mismatched sizes or subtypes', () => {
  const exact = checkDptCompatibility('1.001', '1.001', '1 Bit', '1/0/1');
  assert.equal(exact.compatible, true);

  const sizeMismatch = checkDptCompatibility('1.001', '9.001', '1 Bit', '3/0/1');
  assert.equal(sizeMismatch.compatible, false);
  assert.match(sizeMismatch.reason ?? '', /Inkompatible Bit-\/Byte-Größe/);

  const subtypeMismatch1 = checkDptCompatibility('1.001', '1.008', '1 Bit', '2/0/1');
  assert.equal(subtypeMismatch1.compatible, false);
  assert.match(subtypeMismatch1.reason ?? '', /Inkompatibler Datentyp/);

  const subtypeMismatch5 = checkDptCompatibility('5.001', '5.010', '1 Byte', '1/1/1');
  assert.equal(subtypeMismatch5.compatible, false);
  assert.match(subtypeMismatch5.reason ?? '', /5\.001.*5\.010/);
});
