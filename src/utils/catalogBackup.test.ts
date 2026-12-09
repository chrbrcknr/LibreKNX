import test from 'node:test';
import assert from 'node:assert/strict';
import { CatalogItem } from '../types/knx';
import {
  MANUFACTURER_CATALOG_SOURCES,
  exportCustomCatalogToJson,
  mergeCatalogItems,
  parseCustomCatalogBackupJson,
} from './catalogBackup';

const SAMPLE_ITEM: CatalogItem = {
  id: 'CAT-TEST-1',
  manufacturer: 'MDT technologies',
  name: 'Schaltaktor 8-fach',
  orderNumber: 'AKS-0816.03',
  category: 'Schaltaktor',
  medium: 'TP',
  description: 'Testaktor',
  defaultComObjects: [
    {
      number: 0,
      name: 'Kanal A',
      functionText: 'Schalten',
      objectSize: '1 Bit',
      dpt: '1.001',
      flags: { C: true, R: false, W: true, T: false, U: false, I: false },
    },
  ],
  defaultParameters: [],
};

test('exportCustomCatalogToJson and parseCustomCatalogBackupJson roundtrip catalog items', () => {
  const json = exportCustomCatalogToJson([SAMPLE_ITEM], '2026-11-24T10:00:00.000Z');
  const envelope = JSON.parse(json);
  assert.equal(envelope.format, 'libreknx-catalog-v1');
  assert.equal(envelope.count, 1);

  const parsed = parseCustomCatalogBackupJson(json);
  assert.equal(parsed.skippedCount, 0);
  assert.equal(parsed.items.length, 1);
  assert.equal(parsed.items[0].orderNumber, 'AKS-0816.03');
});

test('parseCustomCatalogBackupJson skips malformed rows and rejects invalid JSON', () => {
  assert.throws(() => parseCustomCatalogBackupJson('{not-json'), /kein gültiges JSON/);
  assert.throws(() => parseCustomCatalogBackupJson('{"items":[]}'), /keine gültigen Katalog-Einträge/);

  const rawArray = JSON.stringify([SAMPLE_ITEM, { broken: true }]);
  const parsed = parseCustomCatalogBackupJson(rawArray);
  assert.equal(parsed.items.length, 1);
  assert.equal(parsed.skippedCount, 1);
});

test('mergeCatalogItems deduplicates by manufacturer and orderNumber while updating existing entries', () => {
  const updatedSample: CatalogItem = {
    ...SAMPLE_ITEM,
    id: 'CAT-NEW',
    name: 'Schaltaktor 8-fach (Neu)',
  };
  const secondItem: CatalogItem = {
    ...SAMPLE_ITEM,
    id: 'CAT-OPENKNX-1',
    manufacturer: 'OpenKNX / Selfbus',
    name: 'PresenceModule v2',
    orderNumber: 'OKNX-PM-2',
    category: 'Präsenzmelder',
  };

  const result = mergeCatalogItems([SAMPLE_ITEM], [updatedSample, secondItem]);
  assert.equal(result.merged.length, 2);
  assert.equal(result.updatedCount, 1);
  assert.equal(result.addedCount, 1);
  assert.equal(result.merged[0].name, 'Schaltaktor 8-fach (Neu)');
});

test('MANUFACTURER_CATALOG_SOURCES provides curated HTTPS manufacturer entries', () => {
  assert.ok(MANUFACTURER_CATALOG_SOURCES.length >= 6);
  for (const src of MANUFACTURER_CATALOG_SOURCES) {
    assert.ok(src.url.startsWith('https://'));
    assert.ok(src.manufacturer.length > 0);
  }
});
