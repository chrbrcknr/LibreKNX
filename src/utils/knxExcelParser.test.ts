import test from 'node:test';
import assert from 'node:assert/strict';
import * as XLSX from 'xlsx';
import {
  createSampleKnxExcelBytes,
  exportProjectToExcelBytes,
  parseKnxExcelBuffer,
} from './knxExcelParser';
import { DEMO_PROJECTS } from './starterData';

test('createSampleKnxExcelBytes roundtrips through parseKnxExcelBuffer with devices, GAs, links, and parameters', () => {
  const bytes = createSampleKnxExcelBytes();
  const parsed = parseKnxExcelBuffer(bytes, 'KNX_Programmierung_Beispiel.xlsx');

  assert.equal(parsed.sheets.length, 2);
  assert.equal(parsed.diagnostics.devicesImported, 3);
  assert.equal(parsed.diagnostics.groupAddressesImported, 2);
  assert.equal(parsed.diagnostics.linksImported, 3);
  assert.equal(parsed.diagnostics.parametersImported, 2);
  assert.equal(parsed.diagnostics.warnings.length, 0);

  const glastaster = parsed.project.devices.find(
    (d) => `${d.areaAddress}.${d.lineAddress}.${d.deviceAddress}` === '1.1.11'
  );
  assert.ok(glastaster);
  assert.equal(glastaster.name, 'MDT Glastaster II Smart');
  assert.equal(glastaster.comObjects.length, 1);
  assert.equal(glastaster.parameters.length, 1);

  // Room hierarchy was created (Building -> Floor -> Room)
  assert.ok(parsed.project.spaces.some((s) => s.type === 'Room' && s.name === 'Wohnzimmer'));
  assert.ok(glastaster.roomId);
});

test('parseKnxExcelBuffer parses banner-offset headers, split HG/MG/UG GA columns, and column overrides', () => {
  const wb = XLSX.utils.book_new();
  const sheetData = [
    ['Projektplanung EFH Musterstadt', '', '', '', '', '', ''],
    ['Stand: 2026-03', '', '', '', '', '', ''],
    ['PA', 'Teilnehmer', 'Raum', 'HG', 'MG', 'UG', 'Funktion', 'DPT', 'Flags'],
    ['1.1.10', 'MDT Schaltaktor 16-fach', 'Technikraum', '1', '0', '5', 'Küche Decke Schalten', 'DPST-1-1', 'KLSÜ'],
    ['1.1.11', 'MDT Glastaster 2 Smart', 'Küche', '1', '0', '5', 'Küche Decke Taster', '1.001', 'KSÜ'],
    ['1.1.11', 'MDT Glastaster 2 Smart', 'Küche', '1', '2', '3', 'Küche Dimmen relativ', '3.007', 'KS'],
  ];
  const ws = XLSX.utils.aoa_to_sheet(sheetData);
  XLSX.utils.book_append_sheet(wb, ws, 'Übersicht');

  const buf = new Uint8Array(XLSX.write(wb, { type: 'array', bookType: 'xlsx' }));
  const parsed = parseKnxExcelBuffer(buf, 'Musterstadt.xlsx', {
    projectName: 'EFH Musterstadt',
    columnOverrides: {
      Übersicht: {
        deviceName: 'Teilnehmer',
        gaName: 'Funktion',
      },
    },
  });

  assert.equal(parsed.project.name, 'EFH Musterstadt');
  assert.equal(parsed.sheets[0].headerRowIndex, 2);
  assert.equal(parsed.diagnostics.devicesImported, 2);
  assert.equal(parsed.diagnostics.groupAddressesImported, 2);

  const ga105 = parsed.project.groupAddresses.find((g) => g.address === '1/0/5');
  assert.ok(ga105);
  assert.equal(ga105.dpt, '1.001');

  const ga123 = parsed.project.groupAddresses.find((g) => g.address === '1/2/3');
  assert.ok(ga123);
  assert.equal(ga123.dpt, '3.007');

  const akt = parsed.project.devices.find((d) => d.deviceAddress === 10)!;
  assert.equal(akt.comObjects[0].flags.W, true); // L -> W
  assert.equal(akt.comObjects[0].flags.T, true); // Ü -> T
});

test('parseKnxExcelBuffer supports CSV semicolon/comma import and exportProjectToExcelBytes roundtrip', () => {
  const csv = [
    'Phys. Adresse;Gerätename;Raum;Gruppenadresse;GA-Name;DPT',
    '1.1.20;Dimmer Wohnzimmer;Wohnzimmer;1/2/10;Stehlampe Wert;5.001',
    '1.1.21;Temperaturfühler;Wohnzimmer;4/0/1;Ist-Temperatur;9.001',
  ].join('\n');

  const csvBytes = new TextEncoder().encode(csv);
  const parsedCsv = parseKnxExcelBuffer(csvBytes, 'knx_liste.csv');
  assert.equal(parsedCsv.diagnostics.devicesImported, 2);
  assert.equal(parsedCsv.diagnostics.groupAddressesImported, 2);
  assert.equal(
    parsedCsv.project.groupAddresses.find((g) => g.address === '4/0/1')?.dpt,
    '9.001'
  );

  // Full export -> re-import roundtrip on demo project
  const demo = DEMO_PROJECTS[0];
  const xlsxBytes = exportProjectToExcelBytes(demo);
  const reimported = parseKnxExcelBuffer(xlsxBytes, `${demo.projectNumber}.xlsx`);

  assert.equal(reimported.diagnostics.devicesImported, demo.devices.length);
  assert.ok(reimported.diagnostics.groupAddressesImported >= demo.groupAddresses.length);
});
