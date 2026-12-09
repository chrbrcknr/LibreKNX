import { CatalogItem } from '../types/knx';

export interface ManufacturerCatalogSource {
  id: string;
  manufacturer: string;
  url: string;
  focus: string;
  formatHint: string;
  compatibility: 'open-xml' | 'ets-knxprod';
}

export const MANUFACTURER_CATALOG_SOURCES: ManufacturerCatalogSource[] = [
  {
    id: 'openknx',
    manufacturer: 'OpenKNX (OAM & OpenKNXproducer)',
    url: 'https://github.com/OpenKNX',
    focus: 'Offene RP2040/ESP32-Module, Präsenz, Logik, Sensorik & OFM',
    formatHint: 'Unverschlüsselte Produkt-XML / .knxprod inkl. Memory-Layout direkt ladbar',
    compatibility: 'open-xml',
  },
  {
    id: 'selfbus',
    manufacturer: 'Selfbus (DIY KNX Hardware & sblib)',
    url: 'https://selfbus.org/wiki/',
    focus: 'LPC1115 Aktoren/Sensoren, Bootloader & Firmware-Updater',
    formatHint: '.knxprod Produktdaten via Kaenx-Creator; Firmware-Flash erfolgt über Selfbus Updater',
    compatibility: 'open-xml',
  },
  {
    id: 'kaenx-creator',
    manufacturer: 'Kaenx-Creator (Open-Source Tool)',
    url: 'https://github.com/OpenKNX/Kaenx-Creator',
    focus: 'Visueller Editor für unverschlüsselte .knxprod Produktdatenbanken',
    formatHint: 'Exportiert direkte .knxprod-Dateien mit Speicherabbild für ETS & LibreKNX',
    compatibility: 'open-xml',
  },
  {
    id: 'knx-catalog',
    manufacturer: 'KNX Online-Katalog',
    url: 'https://catalog.knx.org',
    focus: 'Zentrales Herstellerverzeichnis aller zertifizierten KNX-Geräte',
    formatHint: 'Hersteller-Archive (.knxprod); ETS6-signierte Pakete ggf. via .knxproj importieren',
    compatibility: 'ets-knxprod',
  },
  {
    id: 'mdt',
    manufacturer: 'MDT technologies',
    url: 'https://www.mdt.de/service/downloads.html',
    focus: 'Schalt-, Dimm-, Jalousie-, Heizungsaktoren & Glastaster',
    formatHint: '.knxprod Produktdatenbank; bei Signatur-Schutz Export über unverschlüsseltes .knxproj',
    compatibility: 'ets-knxprod',
  },
  {
    id: 'gira',
    manufacturer: 'Gira',
    url: 'https://partner.gira.de/service/download/index.html',
    focus: 'Tastsensoren, Gira S1/X1, Schalt- & Dimmaktoren',
    formatHint: '.knxprod Produktdatenbank; bei Signatur-Schutz Export über unverschlüsseltes .knxproj',
    compatibility: 'ets-knxprod',
  },
  {
    id: 'jung',
    manufacturer: 'JUNG',
    url: 'https://www.jung-group.com/de-DE/Service/Downloads/KNX-Produktdatenbanken/',
    focus: 'Präsenzmelder, F-40/F-50 Taster, Raumcontroller & Aktoren',
    formatHint: '.knxprod Produktdatenbank; bei Signatur-Schutz Export über unverschlüsseltes .knxproj',
    compatibility: 'ets-knxprod',
  },
  {
    id: 'abb',
    manufacturer: 'ABB i-bus KNX',
    url: 'https://new.abb.com/low-voltage/de/produkte/gebaeudeautomation/knx',
    focus: 'Schalt-/Jalousieaktoren, Spannungsversorgungen & Koppler',
    formatHint: '.knxprod Produktdatenbank; bei Signatur-Schutz Export über unverschlüsseltes .knxproj',
    compatibility: 'ets-knxprod',
  },
  {
    id: 'weinzierl',
    manufacturer: 'Weinzierl',
    url: 'https://weinzierl.de/de/products/',
    focus: 'KNX IP Interfaces, IP Router, Line Coupler & BAOS',
    formatHint: '.knxprod Produktdatenbank; bei Signatur-Schutz Export über unverschlüsseltes .knxproj',
    compatibility: 'ets-knxprod',
  },
];

export interface CatalogBackupEnvelope {
  format: 'libreknx-catalog-v1' | 'buscraft-catalog-v1';
  exportedAt: string;
  count: number;
  items: CatalogItem[];
}

const VALID_CATEGORIES = new Set<CatalogItem['category']>([
  'Schaltaktor',
  'Dimmaktor',
  'Jalousieaktor',
  'Heizungsaktor',
  'Tastsensor',
  'Präsenzmelder',
  'Systemgerät',
]);

const VALID_MEDIUMS = new Set<CatalogItem['medium']>(['TP', 'IP', 'RF']);

function isCatalogItemLike(raw: unknown): raw is CatalogItem {
  if (!raw || typeof raw !== 'object') return false;
  const obj = raw as Record<string, unknown>;
  if (typeof obj.name !== 'string' || !obj.name.trim()) return false;
  if (typeof obj.manufacturer !== 'string' || !obj.manufacturer.trim()) return false;
  if (typeof obj.orderNumber !== 'string' || !obj.orderNumber.trim()) return false;
  if (!Array.isArray(obj.defaultComObjects)) return false;
  if (!Array.isArray(obj.defaultParameters)) return false;
  return true;
}

function normalizeCatalogItem(raw: CatalogItem, index: number): CatalogItem {
  const category = VALID_CATEGORIES.has(raw.category) ? raw.category : 'Schaltaktor';
  const medium = VALID_MEDIUMS.has(raw.medium) ? raw.medium : 'TP';
  const id =
    typeof raw.id === 'string' && raw.id.trim()
      ? raw.id.trim()
      : `CAT-BACKUP-${Date.now().toString(36)}-${index}`;

  return {
    id,
    manufacturer: raw.manufacturer.trim(),
    name: raw.name.trim(),
    orderNumber: raw.orderNumber.trim(),
    category,
    medium,
    description: typeof raw.description === 'string' ? raw.description : '',
    defaultComObjects: raw.defaultComObjects,
    defaultParameters: raw.defaultParameters,
    ...(raw.memoryMap ? { memoryMap: raw.memoryMap } : {}),
  };
}

export function exportCustomCatalogToJson(
  items: CatalogItem[],
  exportedAt: string = new Date().toISOString()
): string {
  const payload: CatalogBackupEnvelope = {
    format: 'libreknx-catalog-v1',
    exportedAt,
    count: items.length,
    items,
  };
  return JSON.stringify(payload, null, 2);
}

export function parseCustomCatalogBackupJson(jsonText: string): {
  items: CatalogItem[];
  skippedCount: number;
} {
  let parsed: unknown;
  try {
    parsed = JSON.parse(jsonText);
  } catch {
    throw new Error('Die Katalog-Backup-Datei enthält kein gültiges JSON.');
  }

  let rawList: unknown[] | null = null;
  if (Array.isArray(parsed)) {
    rawList = parsed;
  } else if (parsed && typeof parsed === 'object') {
    const rec = parsed as Record<string, unknown>;
    if (Array.isArray(rec.items)) {
      rawList = rec.items;
    }
  }

  if (!rawList) {
    throw new Error('Ungültiges Backup-Format: Erwartet wird ein LibreKNX-Katalog-JSON mit "items".');
  }

  const valid: CatalogItem[] = [];
  let skippedCount = 0;

  rawList.forEach((entry, idx) => {
    if (isCatalogItemLike(entry)) {
      valid.push(normalizeCatalogItem(entry, idx));
    } else {
      skippedCount += 1;
    }
  });

  if (valid.length === 0) {
    throw new Error('Die Backup-Datei enthält keine gültigen Katalog-Einträge.');
  }

  return { items: valid, skippedCount };
}

export function mergeCatalogItems(
  existing: CatalogItem[],
  incoming: CatalogItem[]
): { merged: CatalogItem[]; addedCount: number; updatedCount: number } {
  const keyOf = (item: CatalogItem) =>
    `${item.manufacturer.trim().toLowerCase()}::${item.orderNumber.trim().toLowerCase()}`;

  const existingKeys = new Set(existing.map(keyOf));
  let addedCount = 0;
  let updatedCount = 0;

  const incomingByKey = new Map<string, CatalogItem>();
  for (const item of incoming) {
    const key = keyOf(item);
    if (existingKeys.has(key)) {
      updatedCount += 1;
    } else if (!incomingByKey.has(key)) {
      addedCount += 1;
    }
    incomingByKey.set(key, item);
  }

  const merged: CatalogItem[] = [...incomingByKey.values()];
  for (const oldItem of existing) {
    if (!incomingByKey.has(keyOf(oldItem))) {
      merged.push(oldItem);
    }
  }

  return { merged, addedCount, updatedCount };
}
