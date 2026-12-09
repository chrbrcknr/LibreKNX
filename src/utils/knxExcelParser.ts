import * as XLSX from 'xlsx';
import {
  BuildingSpace,
  ComObject,
  ComObjectFlags,
  DeviceParameter,
  DptCode,
  GroupAddress,
  GroupRange,
  KnxArea,
  KnxDevice,
  KnxLine,
  KnxProject,
} from '../types/knx';
import {
  DPT_DEFINITIONS,
  formatPhysicalAddress,
  normalizeDptFromEts,
  parseGroupAddress,
  parsePhysicalAddress,
} from './knxDpt';

export type ExcelColumnRole =
  | 'pa'
  | 'area'
  | 'line'
  | 'deviceAddr'
  | 'deviceName'
  | 'manufacturer'
  | 'orderNumber'
  | 'medium'
  | 'room'
  | 'floor'
  | 'ga'
  | 'gaMain'
  | 'gaMiddle'
  | 'gaSub'
  | 'gaName'
  | 'dpt'
  | 'description'
  | 'coNumber'
  | 'coName'
  | 'coFunction'
  | 'flags'
  | 'paramName'
  | 'paramValue'
  | 'paramUnit'
  | 'paramSection';

export type ExcelSheetKind =
  | 'combined'
  | 'groupAddresses'
  | 'devices'
  | 'links'
  | 'parameters'
  | 'ignore';

export interface ParsedExcelSheetPreview {
  sheetName: string;
  kind: ExcelSheetKind;
  headers: string[];
  headerRowIndex: number;
  rowCount: number;
  columnMap: Partial<Record<ExcelColumnRole, string>>;
  sampleRows: Record<string, string>[];
}

export interface ParsedExcelResult {
  project: KnxProject;
  sheets: ParsedExcelSheetPreview[];
  diagnostics: {
    fileName: string;
    sheetsRead: number;
    devicesImported: number;
    groupAddressesImported: number;
    comObjectsImported: number;
    parametersImported: number;
    linksImported: number;
    roomsImported: number;
    warnings: string[];
  };
}

export interface ParseKnxExcelOptions {
  projectName?: string;
  projectNumber?: string;
  sheetKindOverrides?: Record<string, ExcelSheetKind>;
  columnOverrides?: Record<string, Partial<Record<ExcelColumnRole, string>>>;
}

export const EXCEL_ROLE_LABELS: Record<ExcelColumnRole, string> = {
  pa: 'Phys. Adresse (PA)',
  area: 'Bereich',
  line: 'Linie',
  deviceAddr: 'Teilnehmer-Nr.',
  deviceName: 'Gerätename',
  manufacturer: 'Hersteller',
  orderNumber: 'Bestellnummer / Typ',
  medium: 'Bus-Medium',
  room: 'Raum / Verteiler',
  floor: 'Etage / Bereich',
  ga: 'Gruppenadresse (GA)',
  gaMain: 'Hauptgruppe (HG)',
  gaMiddle: 'Mittelgruppe (MG)',
  gaSub: 'Untergruppe (UG)',
  gaName: 'GA-Bezeichnung / Funktion',
  dpt: 'Datentyp (DPT)',
  description: 'Beschreibung / Kommentar',
  coNumber: 'KO-Nummer',
  coName: 'KO- / Kanalname',
  coFunction: 'KO-Funktion',
  flags: 'Flags (KLSÜAI)',
  paramName: 'Parameter',
  paramValue: 'Parameter-Wert',
  paramUnit: 'Einheit',
  paramSection: 'Funktionsmenü / Kanal',
};

const ROLE_PATTERNS: Array<{ role: ExcelColumnRole; patterns: RegExp[] }> = [
  {
    role: 'pa',
    patterns: [
      /^pa$/i,
      /phys(\.|ikalische)?\s*(adresse|adr\.?)/i,
      /physical\s*address/i,
      /individual\s*address/i,
      /geräteadresse/i,
      /teilnehmeradresse/i,
    ],
  },
  { role: 'area', patterns: [/^bereich$/i, /^area$/i] },
  { role: 'line', patterns: [/^linie$/i, /^line$/i] },
  { role: 'deviceAddr', patterns: [/^(teilnehmer|gerät(e)?-?nr|device\s*(addr|nr))$/i] },
  {
    role: 'deviceName',
    patterns: [
      /^gerät(ename)?$/i,
      /^device(\s*name)?$/i,
      /^komponente$/i,
      /^aktor$/i,
      /^sensor$/i,
      /^modul$/i,
      /^hardware$/i,
      /^betriebsmittel$/i,
    ],
  },
  {
    role: 'manufacturer',
    patterns: [/^hersteller$/i, /^manufacturer$/i, /^fabrikat$/i, /^marke$/i],
  },
  {
    role: 'orderNumber',
    patterns: [
      /bestelln(ummer|r)/i,
      /artikeln(ummer|r)/i,
      /order\s*(number|no)/i,
      /^(typ|modell|model)$/i,
    ],
  },
  { role: 'medium', patterns: [/^medium$/i, /^bus-?medium$/i] },
  {
    role: 'room',
    patterns: [/^raum$/i, /^room$/i, /^ort$/i, /installationsort/i, /^verteiler$/i, /^uv$/i],
  },
  { role: 'floor', patterns: [/^etage$/i, /^geschoss$/i, /^stockwerk$/i, /^floor$/i] },
  {
    role: 'ga',
    patterns: [
      /^ga$/i,
      /gruppenadresse/i,
      /group\s*address/i,
      /^zieladresse$/i,
      /^grp$/i,
      /^adresse$/i,
    ],
  },
  { role: 'gaMain', patterns: [/^(hauptgruppe|hg|main(\s*group)?)$/i] },
  { role: 'gaMiddle', patterns: [/^(mittelgruppe|mg|middle(\s*group)?)$/i] },
  { role: 'gaSub', patterns: [/^(untergruppe|ug|sub(\s*group)?)$/i] },
  {
    role: 'gaName',
    patterns: [
      /^ga[-_\s]?(name|bezeichnung|funktion)$/i,
      /^bezeichnung$/i,
      /^name$/i,
      /^funktion$/i,
      /^funktionsname$/i,
      /^object\s*name$/i,
      /^titel$/i,
    ],
  },
  {
    role: 'dpt',
    patterns: [/^dpt$/i, /datentyp/i, /datapoint(\s*type)?/i, /^dpst$/i, /^datenpunkt$/i],
  },
  {
    role: 'description',
    patterns: [/^beschreibung$/i, /^kommentar$/i, /^bemerkung$/i, /^notiz$/i, /^description$/i, /^comment$/i],
  },
  {
    role: 'coNumber',
    patterns: [/^ko[-_\s]?(nr|nummer)?$/i, /^objekt[-_\s]?(nr|nummer)$/i, /^comobject$/i, /^kanal[-_\s]?nr$/i],
  },
  {
    role: 'coName',
    patterns: [/^ko[-_\s]?name$/i, /^objektname$/i, /^kanal$/i, /^kanalname$/i, /^kanal\s*\/\s*ko$/i, /^communication\s*object$/i],
  },
  {
    role: 'coFunction',
    patterns: [/^ko[-_\s]?funktion$/i, /^objektfunktion$/i, /^function\s*text$/i],
  },
  {
    role: 'flags',
    patterns: [/^flags$/i, /^klsüai$/i, /^crwtui$/i],
  },
  {
    role: 'paramName',
    patterns: [/^parameter(name)?$/i, /^param$/i, /^einstellung$/i, /^konfiguration$/i],
  },
  {
    role: 'paramValue',
    patterns: [/^(parameter)?wert$/i, /^value$/i, /^einstellwert$/i, /^sollwert$/i],
  },
  { role: 'paramUnit', patterns: [/^einheit$/i, /^unit$/i] },
  {
    role: 'paramSection',
    patterns: [/^menü$/i, /funktionsmenü/i, /^rubrik$/i, /^sektion$/i, /^section$/i, /^kategorie$/i],
  },
];

function matchHeaderToRole(header: string): ExcelColumnRole | null {
  const clean = header.trim();
  if (!clean) return null;
  for (const { role, patterns } of ROLE_PATTERNS) {
    if (patterns.some((re) => re.test(clean))) {
      return role;
    }
  }
  return null;
}

function detectHeaderRowIndex(rows: string[][]): number {
  let bestIdx = 0;
  let bestScore = -1;
  const maxScan = Math.min(rows.length, 10);
  for (let i = 0; i < maxScan; i++) {
    const row = rows[i] ?? [];
    let score = 0;
    const seenRoles = new Set<ExcelColumnRole>();
    for (const cell of row) {
      const role = matchHeaderToRole(String(cell ?? ''));
      if (role && !seenRoles.has(role)) {
        seenRoles.add(role);
        score += 2;
      } else if (String(cell ?? '').trim()) {
        score += 0.1;
      }
    }
    if (score > bestScore && seenRoles.size >= 1) {
      bestScore = score;
      bestIdx = i;
    }
  }
  return bestIdx;
}

function detectSheetKind(
  sheetName: string,
  colMap: Partial<Record<ExcelColumnRole, string>>
): ExcelSheetKind {
  const lowerName = sheetName.toLowerCase();
  const hasGa = Boolean(colMap.ga || (colMap.gaMain && colMap.gaMiddle && colMap.gaSub));
  const hasPaOrDev = Boolean(colMap.pa || colMap.deviceName);
  const hasParam = Boolean(colMap.paramName && colMap.paramValue);
  const hasCo = Boolean(colMap.coNumber || colMap.coName);

  if (hasParam && !hasGa) return 'parameters';
  if (lowerName.includes('param') && colMap.paramName) return 'parameters';
  if (hasGa && hasPaOrDev) return 'combined';
  if (hasGa && hasCo) return 'links';
  if (hasGa) return 'groupAddresses';
  if (hasPaOrDev) return 'devices';
  if (lowerName.includes('gruppe') || lowerName.includes('ga')) return 'groupAddresses';
  if (lowerName.includes('gerät') || lowerName.includes('device') || lowerName.includes('topo')) {
    return 'devices';
  }
  return 'ignore';
}

export function inferDptFromExcelValue(rawDpt?: string, contextText = ''): DptCode {
  const raw = (rawDpt ?? '').trim();
  if (raw) {
    // Check explicit code inside text like "DPT 9.001 (°C)" or "5.001"
    const codeMatch = raw.match(/\b(\d{1,2}\.\d{3})\b/);
    if (codeMatch) {
      const code = codeMatch[1] as DptCode;
      if (code in DPT_DEFINITIONS) return code;
    }
    if (/DPST?-\d+/i.test(raw)) {
      return normalizeDptFromEts(raw.match(/DPST?-\d+(?:-\d+)?/i)?.[0]);
    }
  }

  const combined = `${raw} ${contextText}`.toLowerCase();
  if (/auf\/ab|auf \/ ab|jalousie|rollladen|raffstore|lamelle|langzeit/.test(combined)) {
    return '1.008';
  }
  if (/start\/stopp|stopp/.test(combined)) return '1.010';
  if (/relativ|heller|dunkler|3\.007/.test(combined)) return '3.007';
  if (/prozent|behanghöhe|position|dimmwert|stellgröße|0–100|0-100|%/.test(combined)) {
    return '5.001';
  }
  if (/szene|zähler|puls|5\.010/.test(combined)) return '5.010';
  if (/temp|°c|sollwert|istwert/.test(combined)) return '9.001';
  if (/lux|lx|helligkeit|beleuchtungsstärke/.test(combined)) return '9.004';
  if (/watt|leistung|energie|14\.056/.test(combined)) return '14.056';
  if (/ascii|text|zeichen/.test(combined)) return '16.001';
  return '1.001';
}

function parseFlagsString(raw?: string, dpt?: DptCode): ComObjectFlags {
  const s = (raw ?? '').trim().toUpperCase();
  if (s) {
    return {
      C: s.includes('K') || s.includes('C'),
      R: s.includes('L') || s.includes('R'),
      W: s.includes('S') || s.includes('W'),
      T: s.includes('Ü') || s.includes('T') || s.includes('U_T'),
      U: s.includes('A') || (s.includes('U') && !s.includes('Ü')),
      I: s.includes('I'),
    };
  }
  // Sensible default flags by DPT
  if (dpt === '9.001' || dpt === '9.004' || dpt === '14.056') {
    return { C: true, R: true, W: false, T: true, U: false, I: false };
  }
  return { C: true, R: false, W: true, T: false, U: false, I: false };
}

function extractGaFromText(raw: string): string | null {
  const m = raw.match(/\b(\d{1,2}\/\d{1,2}\/\d{1,3})\b/);
  return m ? m[1] : null;
}

function extractPaFromText(raw: string): string | null {
  const m = raw.match(/\b(\d{1,2}\.\d{1,2}\.\d{1,3})\b/);
  return m ? m[1] : null;
}

function inferParamType(rawValue: string): {
  type: DeviceParameter['type'];
  value: string | number | boolean;
} {
  const trimmed = rawValue.trim();
  const lower = trimmed.toLowerCase();
  if (lower === 'true' || lower === 'wahr' || lower === 'ja' || lower === 'ein' || lower === 'aktiv') {
    return { type: 'boolean', value: true };
  }
  if (lower === 'false' || lower === 'falsch' || lower === 'nein' || lower === 'aus' || lower === 'inaktiv') {
    return { type: 'boolean', value: false };
  }
  if (trimmed !== '' && /^-?\d+([.,]\d+)?$/.test(trimmed)) {
    const num = Number(trimmed.replace(',', '.'));
    if (Number.isFinite(num)) return { type: 'number', value: num };
  }
  return { type: 'text', value: trimmed };
}

/**
 * Parses an Excel (.xlsx / .xls / .xlsm / .ods) or CSV file describing KNX programming
 * into a structured KnxProject with preview diagnostics and optional sheet/column overrides.
 */
export function parseKnxExcelBuffer(
  buffer: ArrayBuffer | Uint8Array,
  fileName = 'knx_programmierung.xlsx',
  options: ParseKnxExcelOptions = {}
): ParsedExcelResult {
  const bytes = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);
  let workbook: XLSX.WorkBook;
  try {
    workbook = XLSX.read(bytes, { type: 'array' });
  } catch {
    throw new Error(
      'Die Excel-/CSV-Datei konnte nicht gelesen werden. Bitte eine gültige .xlsx, .xls oder .csv Datei wählen.'
    );
  }

  if (!workbook.SheetNames || workbook.SheetNames.length === 0) {
    throw new Error('Die Excel-Arbeitsmappe enthält keine Tabellenblätter.');
  }

  const warnings: string[] = [];
  const sheets: ParsedExcelSheetPreview[] = [];

  const areasMap = new Map<number, KnxArea>();
  const linesMap = new Map<string, KnxLine>();
  const spacesMap = new Map<string, BuildingSpace>();
  const devicesByPa = new Map<string, KnxDevice>();
  const devicesByName = new Map<string, KnxDevice>();
  const gaByAddress = new Map<string, GroupAddress>();
  const groupRangeMap = new Map<string, GroupRange>();

  let totalComObjects = 0;
  let totalParams = 0;
  let totalLinks = 0;
  let autoDevCounter = 1;

  const ensureAreaLine = (areaAddr: number, lineAddr: number, medium: KnxLine['medium'] = 'TP') => {
    if (!areasMap.has(areaAddr)) {
      areasMap.set(areaAddr, {
        id: `A-${areaAddr}`,
        address: areaAddr,
        name: `Bereich ${areaAddr}`,
      });
    }
    const lineKey = `${areaAddr}.${lineAddr}`;
    if (!linesMap.has(lineKey)) {
      linesMap.set(lineKey, {
        id: `L-${areaAddr}-${lineAddr}`,
        address: lineAddr,
        name: `Linie ${areaAddr}.${lineAddr}`,
        medium,
        areaId: `A-${areaAddr}`,
      });
    }
  };

  const ensureBuildingHierarchy = (roomName?: string, floorName?: string): string | undefined => {
    const cleanRoom = roomName?.trim();
    const cleanFloor = floorName?.trim();
    if (!cleanRoom && !cleanFloor) return undefined;

    const rootId = 'SP-XL-BLD';
    if (!spacesMap.has('ROOT::Gebäude')) {
      spacesMap.set('ROOT::Gebäude', {
        id: rootId,
        name: options.projectName?.trim() || 'Gebäude',
        type: 'Building',
        parentId: null,
      });
    }

    let parentId = rootId;
    if (cleanFloor) {
      const floorKey = `FL::${cleanFloor.toLowerCase()}`;
      if (!spacesMap.has(floorKey)) {
        spacesMap.set(floorKey, {
          id: `SP-XL-F-${spacesMap.size + 1}`,
          name: cleanFloor,
          type: 'Floor',
          parentId: rootId,
        });
      }
      parentId = spacesMap.get(floorKey)!.id;
    }

    if (cleanRoom) {
      const isBoard = /uv|verteiler|technik|schaltschrank/i.test(cleanRoom);
      const roomKey = `RM::${parentId}::${cleanRoom.toLowerCase()}`;
      if (!spacesMap.has(roomKey)) {
        spacesMap.set(roomKey, {
          id: `SP-XL-R-${spacesMap.size + 1}`,
          name: cleanRoom,
          type: isBoard ? 'DistributionBoard' : 'Room',
          parentId,
        });
      }
      return spacesMap.get(roomKey)!.id;
    }

    return parentId;
  };

  const ensureGroupAddress = (
    gaAddrStr: string,
    nameHint?: string,
    dptHint?: DptCode,
    descHint?: string
  ): GroupAddress | null => {
    const parsed = parseGroupAddress(gaAddrStr);
    if (!parsed) return null;
    const canonical = `${parsed.main}/${parsed.middle}/${parsed.sub}`;
    const existing = gaByAddress.get(canonical);
    if (existing) {
      if (nameHint && existing.name.startsWith('GA ')) existing.name = nameHint;
      if (descHint && !existing.description) existing.description = descHint;
      return existing;
    }

    const ga: GroupAddress = {
      id: `GA-${parsed.main}-${parsed.middle}-${parsed.sub}`,
      main: parsed.main,
      middle: parsed.middle,
      sub: parsed.sub,
      address: canonical,
      name: nameHint?.trim() || `GA ${canonical}`,
      dpt: dptHint ?? '1.001',
      description: descHint?.trim() || '',
    };
    gaByAddress.set(canonical, ga);

    const mainKey = `main:${parsed.main}`;
    if (!groupRangeMap.has(mainKey)) {
      groupRangeMap.set(mainKey, {
        id: `GR-M-${parsed.main}`,
        level: 'main',
        start: parsed.main << 11,
        end: (parsed.main << 11) + 2047,
        mainNumber: parsed.main,
        name: `Hauptgruppe ${parsed.main}`,
      });
    }
    const midKey = `mid:${parsed.main}:${parsed.middle}`;
    if (!groupRangeMap.has(midKey)) {
      const start = (parsed.main << 11) | (parsed.middle << 8);
      groupRangeMap.set(midKey, {
        id: `GR-MID-${parsed.main}-${parsed.middle}`,
        level: 'middle',
        start,
        end: start + 255,
        mainNumber: parsed.main,
        middleNumber: parsed.middle,
        name: `Mittelgruppe ${parsed.main}/${parsed.middle}`,
      });
    }

    return ga;
  };

  const ensureDevice = (opts: {
    paStr?: string;
    area?: number;
    line?: number;
    devAddr?: number;
    name?: string;
    manufacturer?: string;
    orderNumber?: string;
    medium?: string;
    roomId?: string;
    description?: string;
  }): KnxDevice | null => {
    let parsedPa = opts.paStr ? parsePhysicalAddress(opts.paStr) : null;
    if (!parsedPa && opts.area !== undefined && opts.line !== undefined && opts.devAddr !== undefined) {
      parsedPa = { area: opts.area, line: opts.line, device: opts.devAddr };
    }

    const cleanName = opts.name?.trim();
    if (!parsedPa && cleanName && devicesByName.has(cleanName.toLowerCase())) {
      return devicesByName.get(cleanName.toLowerCase())!;
    }
    if (!parsedPa && !cleanName) return null;

    if (!parsedPa) {
      while (devicesByPa.has(formatPhysicalAddress(1, 1, autoDevCounter))) {
        autoDevCounter += 1;
      }
      parsedPa = { area: 1, line: 1, device: autoDevCounter };
      autoDevCounter += 1;
    }

    const paKey = formatPhysicalAddress(parsedPa.area, parsedPa.line, parsedPa.device);
    const existing = devicesByPa.get(paKey);
    if (existing) {
      if (cleanName && existing.name.startsWith('KNX Gerät ')) existing.name = cleanName;
      if (opts.manufacturer && existing.manufacturer === 'KNX Standard') {
        existing.manufacturer = opts.manufacturer.trim();
      }
      if (opts.orderNumber && existing.orderNumber === 'XLS-DEV') {
        existing.orderNumber = opts.orderNumber.trim();
      }
      if (opts.roomId && !existing.roomId) existing.roomId = opts.roomId;
      if (opts.description && !existing.description) existing.description = opts.description.trim();
      return existing;
    }

    const medUpper = (opts.medium ?? '').trim().toUpperCase();
    const medium: KnxDevice['medium'] = medUpper === 'IP' ? 'IP' : medUpper === 'RF' ? 'RF' : 'TP';
    ensureAreaLine(parsedPa.area, parsedPa.line, medium);

    const created: KnxDevice = {
      id: `D-XL-${parsedPa.area}-${parsedPa.line}-${parsedPa.device}`,
      name: cleanName || `KNX Gerät ${paKey}`,
      manufacturer: opts.manufacturer?.trim() || 'KNX Standard',
      orderNumber: opts.orderNumber?.trim() || 'XLS-DEV',
      description: opts.description?.trim() || '',
      areaAddress: parsedPa.area,
      lineAddress: parsedPa.line,
      deviceAddress: parsedPa.device,
      medium,
      roomId: opts.roomId,
      comObjects: [],
      parameters: [],
      programming: { Adr: true, Prg: true, Par: false, Grp: false, Cfg: true },
      lastModified: new Date().toISOString().slice(0, 10),
    };
    devicesByPa.set(paKey, created);
    if (cleanName) {
      devicesByName.set(cleanName.toLowerCase(), created);
    }
    return created;
  };

  // Two-pass processing: devices & groupAddresses & combined first, then parameters/links
  interface SheetPrepared {
    sheetName: string;
    kind: ExcelSheetKind;
    headers: string[];
    colMap: Partial<Record<ExcelColumnRole, string>>;
    records: Record<string, string>[];
  }
  const preparedSheets: SheetPrepared[] = [];

  for (const sheetName of workbook.SheetNames) {
    const ws = workbook.Sheets[sheetName];
    if (!ws) continue;
    const rawRows = XLSX.utils.sheet_to_json<unknown[]>(ws, {
      header: 1,
      raw: false,
      defval: '',
    });
    const matrix: string[][] = rawRows
      .map((r) => (Array.isArray(r) ? r.map((c) => String(c ?? '').trim()) : []))
      .filter((r) => r.some((cell) => cell !== ''));

    if (matrix.length === 0) continue;

    const headerRowIdx = detectHeaderRowIndex(matrix);
    const rawHeaders = matrix[headerRowIdx] ?? [];
    const headers: string[] = rawHeaders.map((h, i) => h || `Spalte ${i + 1}`);

    const autoColMap: Partial<Record<ExcelColumnRole, string>> = {};
    for (const h of headers) {
      const role = matchHeaderToRole(h);
      if (role && !autoColMap[role]) {
        autoColMap[role] = h;
      }
    }

    const overrides = options.columnOverrides?.[sheetName] ?? {};
    const colMap: Partial<Record<ExcelColumnRole, string>> = {
      ...autoColMap,
      ...overrides,
    };
    // Allow clearing an override via empty string
    for (const k of Object.keys(colMap) as ExcelColumnRole[]) {
      if (!colMap[k]) delete colMap[k];
    }

    const kind =
      options.sheetKindOverrides?.[sheetName] ?? detectSheetKind(sheetName, colMap);

    const dataRows = matrix.slice(headerRowIdx + 1);
    const records: Record<string, string>[] = [];
    for (const r of dataRows) {
      if (!r.some((c) => c !== '')) continue;
      const obj: Record<string, string> = {};
      headers.forEach((h, idx) => {
        obj[h] = r[idx] ?? '';
      });
      records.push(obj);
    }

    sheets.push({
      sheetName,
      kind,
      headers,
      headerRowIndex: headerRowIdx,
      rowCount: records.length,
      columnMap: colMap,
      sampleRows: records.slice(0, 5),
    });

    preparedSheets.push({ sheetName, kind, headers, colMap, records });
  }

  const sheetPriority: Record<ExcelSheetKind, number> = {
    devices: 1,
    groupAddresses: 2,
    combined: 3,
    links: 4,
    parameters: 5,
    ignore: 99,
  };
  preparedSheets.sort((a, b) => sheetPriority[a.kind] - sheetPriority[b.kind]);

  const cell = (rec: Record<string, string>, map: Partial<Record<ExcelColumnRole, string>>, role: ExcelColumnRole): string => {
    const col = map[role];
    return col ? (rec[col] ?? '').trim() : '';
  };

  for (const sheet of preparedSheets) {
    if (sheet.kind === 'ignore') continue;
    const { colMap, records } = sheet;

    for (let rowIdx = 0; rowIdx < records.length; rowIdx++) {
      const rec = records[rowIdx];

      // Resolve GA if present in row
      let gaStr = extractGaFromText(cell(rec, colMap, 'ga'));
      if (!gaStr) {
        const hg = cell(rec, colMap, 'gaMain');
        const mg = cell(rec, colMap, 'gaMiddle');
        const ug = cell(rec, colMap, 'gaSub');
        if (hg !== '' && mg !== '' && ug !== '') {
          gaStr = `${hg}/${mg}/${ug}`;
        }
      }

      // Resolve PA if present in row
      let paStr = extractPaFromText(cell(rec, colMap, 'pa'));
      const areaNum = cell(rec, colMap, 'area');
      const lineNum = cell(rec, colMap, 'line');
      const devNum = cell(rec, colMap, 'deviceAddr');
      if (!paStr && areaNum !== '' && lineNum !== '' && devNum !== '') {
        paStr = `${areaNum}.${lineNum}.${devNum}`;
      }

      const devName = cell(rec, colMap, 'deviceName');
      const manufacturer = cell(rec, colMap, 'manufacturer');
      const orderNumber = cell(rec, colMap, 'orderNumber');
      const medium = cell(rec, colMap, 'medium');
      const roomName = cell(rec, colMap, 'room');
      const floorName = cell(rec, colMap, 'floor');
      const gaName = cell(rec, colMap, 'gaName');
      const desc = cell(rec, colMap, 'description');
      const rawDpt = cell(rec, colMap, 'dpt');
      const coName = cell(rec, colMap, 'coName');
      const coFunction = cell(rec, colMap, 'coFunction');
      const coNumRaw = cell(rec, colMap, 'coNumber');
      const flagsRaw = cell(rec, colMap, 'flags');
      const paramName = cell(rec, colMap, 'paramName');
      const paramValue = cell(rec, colMap, 'paramValue');
      const paramUnit = cell(rec, colMap, 'paramUnit');
      const paramSection = cell(rec, colMap, 'paramSection');

      const dpt = inferDptFromExcelValue(rawDpt, `${gaName} ${coName} ${coFunction} ${desc}`);
      const roomId = ensureBuildingHierarchy(roomName, floorName);

      if (sheet.kind === 'groupAddresses') {
        if (gaStr) {
          ensureGroupAddress(gaStr, gaName || desc, dpt, desc);
        }
        continue;
      }

      if (sheet.kind === 'devices') {
        ensureDevice({
          paStr: paStr ?? undefined,
          name: devName,
          manufacturer,
          orderNumber,
          medium,
          roomId,
          description: desc,
        });
        continue;
      }

      // Combined, Links, or Parameters sheet: resolve device first
      const device = ensureDevice({
        paStr: paStr ?? undefined,
        name: devName,
        manufacturer,
        orderNumber,
        medium,
        roomId,
        description: sheet.kind === 'combined' ? desc : undefined,
      });

      if (gaStr) {
        const ga = ensureGroupAddress(gaStr, gaName || coName || desc, dpt, desc);
        if (ga && device) {
          const parsedCoNum = coNumRaw !== '' && /^\d+$/.test(coNumRaw) ? Number(coNumRaw) : undefined;
          const resolvedCoName =
            coName || gaName || `Kanal ${device.comObjects.length + 1}`;
          let co: ComObject | undefined =
            parsedCoNum !== undefined
              ? device.comObjects.find((c) => c.number === parsedCoNum)
              : device.comObjects.find(
                  (c) => c.name.toLowerCase() === resolvedCoName.toLowerCase() && c.dpt === ga.dpt
                );

          if (!co) {
            const nextNum =
              parsedCoNum !== undefined
                ? parsedCoNum
                : device.comObjects.reduce((m, c) => Math.max(m, c.number), -1) + 1;
            co = {
              id: `${device.id}-CO-${device.comObjects.length}`,
              number: nextNum,
              name: resolvedCoName,
              functionText: coFunction || ga.name || 'Schalten / Status',
              objectSize: DPT_DEFINITIONS[ga.dpt]?.size || '1 Bit',
              dpt: ga.dpt,
              section: paramSection || roomName || undefined,
              flags: parseFlagsString(flagsRaw, ga.dpt),
              groupAddressIds: [],
            };
            device.comObjects.push(co);
            totalComObjects += 1;
          }

          if (!co.groupAddressIds.includes(ga.id)) {
            co.groupAddressIds.push(ga.id);
            if (!co.sendingGroupAddressId) co.sendingGroupAddressId = ga.id;
            totalLinks += 1;
            device.programming.Grp = true;
          }
        }
      }

      if (paramName && device) {
        const parsedVal = inferParamType(paramValue);
        const existingParam = device.parameters.find(
          (p) =>
            p.label.toLowerCase() === paramName.toLowerCase() &&
            (p.section || '') === (paramSection || '')
        );
        if (!existingParam) {
          device.parameters.push({
            id: `${device.id}-P-${device.parameters.length}`,
            name: paramName.replace(/\s+/g, '_'),
            label: paramName,
            type: parsedVal.type,
            value: parsedVal.value,
            defaultValue: parsedVal.value,
            unit: paramUnit || undefined,
            section: paramSection || 'Allgemein',
            menuPath: paramSection
              ? paramSection.split(/[›>/]/).map((s) => s.trim()).filter(Boolean)
              : ['Allgemein'],
          });
          totalParams += 1;
        }
      }
    }
  }

  if (areasMap.size === 0) {
    ensureAreaLine(1, 1, 'TP');
  }

  const devices = Array.from(devicesByPa.values()).sort(
    (a, b) =>
      a.areaAddress - b.areaAddress ||
      a.lineAddress - b.lineAddress ||
      a.deviceAddress - b.deviceAddress
  );
  const groupAddresses = Array.from(gaByAddress.values()).sort(
    (a, b) => a.main - b.main || a.middle - b.middle || a.sub - b.sub
  );

  if (devices.length === 0 && groupAddresses.length === 0) {
    warnings.push(
      'Keine gültigen Geräte (PA) oder Gruppenadressen (z. B. 1/0/1) erkannt. Bitte Spaltenzuordnung prüfen.'
    );
  }

  const baseName = fileName.replace(/\.(xlsx|xls|xlsm|ods|csv|tsv)$/i, '').replace(/[_-]+/g, ' ').trim();
  const project: KnxProject = {
    id: `P-XL-${Date.now().toString(16).toUpperCase()}`,
    name: options.projectName?.trim() || baseName || 'Excel-KNX-Projekt',
    projectNumber: options.projectNumber?.trim() || 'XLS-IMP',
    etsVersion: 'KNX XML v21',
    groupAddressStyle: 'ThreeLevel',
    comment: `Aus Excel/CSV importiert (${fileName})`,
    lastModified: new Date().toISOString().slice(0, 10),
    sourceFormat: 'xml',
    areas: Array.from(areasMap.values()).sort((a, b) => a.address - b.address),
    lines: Array.from(linesMap.values()).sort((a, b) => a.address - b.address),
    devices,
    spaces: Array.from(spacesMap.values()),
    groupRanges: Array.from(groupRangeMap.values()),
    groupAddresses,
  };

  return {
    project,
    sheets,
    diagnostics: {
      fileName,
      sheetsRead: sheets.length,
      devicesImported: devices.length,
      groupAddressesImported: groupAddresses.length,
      comObjectsImported: totalComObjects,
      parametersImported: totalParams,
      linksImported: totalLinks,
      roomsImported: spacesMap.size,
      warnings,
    },
  };
}

/**
 * Exports a KnxProject as a multi-sheet Excel (.xlsx) workbook compatible with LibreKNX Excel import.
 */
export function exportProjectToExcelBytes(project: KnxProject): Uint8Array {
  const wb = XLSX.utils.book_new();
  const gaMap = new Map(project.groupAddresses.map((g) => [g.id, g]));
  const spaceMap = new Map(project.spaces.map((s) => [s.id, s]));

  // Sheet 1: Combined Programmierung (Übersicht)
  const combinedRows: Record<string, string | number>[] = [];
  for (const dev of project.devices) {
    const pa = formatPhysicalAddress(dev.areaAddress, dev.lineAddress, dev.deviceAddress);
    const room = dev.roomId ? spaceMap.get(dev.roomId)?.name ?? '' : '';
    if (dev.comObjects.length === 0) {
      combinedRows.push({
        'Phys. Adresse': pa,
        Gerät: dev.name,
        Hersteller: dev.manufacturer,
        Bestellnummer: dev.orderNumber,
        Raum: room,
        'KO-Nr': '',
        'KO-Name': '',
        Gruppenadresse: '',
        'GA-Bezeichnung': '',
        DPT: '',
        Flags: '',
      });
      continue;
    }
    for (const co of dev.comObjects) {
      const flags = [
        co.flags.C ? 'K' : '',
        co.flags.R ? 'L' : '',
        co.flags.W ? 'S' : '',
        co.flags.T ? 'Ü' : '',
        co.flags.U ? 'A' : '',
        co.flags.I ? 'I' : '',
      ].join('');
      const linkedGas =
        co.groupAddressIds.length > 0
          ? co.groupAddressIds.map((id) => gaMap.get(id)).filter((g): g is GroupAddress => Boolean(g))
          : [undefined];
      for (const ga of linkedGas) {
        combinedRows.push({
          'Phys. Adresse': pa,
          Gerät: dev.name,
          Hersteller: dev.manufacturer,
          Bestellnummer: dev.orderNumber,
          Raum: room,
          'KO-Nr': co.number,
          'KO-Name': co.name,
          Gruppenadresse: ga?.address ?? '',
          'GA-Bezeichnung': ga?.name ?? co.functionText,
          DPT: ga?.dpt ?? co.dpt,
          Flags: flags,
        });
      }
    }
  }
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(combinedRows), 'Programmierung');

  // Sheet 2: Geräte
  const deviceRows = project.devices.map((dev) => ({
    'Phys. Adresse': formatPhysicalAddress(dev.areaAddress, dev.lineAddress, dev.deviceAddress),
    Gerät: dev.name,
    Hersteller: dev.manufacturer,
    Bestellnummer: dev.orderNumber,
    Medium: dev.medium,
    Raum: dev.roomId ? spaceMap.get(dev.roomId)?.name ?? '' : '',
    Beschreibung: dev.description,
  }));
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(deviceRows), 'Geräte');

  // Sheet 3: Gruppenadressen
  const gaRows = project.groupAddresses.map((ga) => ({
    Gruppenadresse: ga.address,
    Bezeichnung: ga.name,
    DPT: ga.dpt,
    Beschreibung: ga.description,
  }));
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(gaRows), 'Gruppenadressen');

  // Sheet 4: Parameter
  const paramRows: Record<string, string | number | boolean>[] = [];
  for (const dev of project.devices) {
    const pa = formatPhysicalAddress(dev.areaAddress, dev.lineAddress, dev.deviceAddress);
    for (const p of dev.parameters) {
      paramRows.push({
        'Phys. Adresse': pa,
        Gerät: dev.name,
        Funktionsmenü: (p.menuPath && p.menuPath.join(' › ')) || p.section || 'Allgemein',
        Parameter: p.label,
        Wert: String(p.value),
        Einheit: p.unit ?? '',
      });
    }
  }
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(paramRows), 'Parameter');

  const out = XLSX.write(wb, { type: 'array', bookType: 'xlsx' });
  return new Uint8Array(out);
}

/**
 * Generates a realistic multi-sheet sample KNX programming .xlsx file for quick testing & templates.
 */
export function createSampleKnxExcelBytes(): Uint8Array {
  const wb = XLSX.utils.book_new();
  const progRows = [
    {
      Etage: 'Erdgeschoss',
      Raum: 'Wohnzimmer',
      'Phys. Adresse': '1.1.10',
      Gerät: 'MDT Schaltaktor 8-fach',
      Hersteller: 'MDT technologies',
      Bestellnummer: 'AKS-0816.03',
      'KO-Nr': 0,
      'KO-Name': 'Kanal A: Wohnzimmer Decke',
      Gruppenadresse: '1/0/10',
      'GA-Bezeichnung': 'Wohnzimmer Deckenlicht Schalten',
      DPT: '1.001',
      Flags: 'KS',
    },
    {
      Etage: 'Erdgeschoss',
      Raum: 'Wohnzimmer',
      'Phys. Adresse': '1.1.11',
      Gerät: 'MDT Glastaster II Smart',
      Hersteller: 'MDT technologies',
      Bestellnummer: 'BE-GT2TW.01',
      'KO-Nr': 1,
      'KO-Name': 'Taste 1: Schalten',
      Gruppenadresse: '1/0/10',
      'GA-Bezeichnung': 'Wohnzimmer Deckenlicht Schalten',
      DPT: '1.001',
      Flags: 'KÜ',
    },
    {
      Etage: 'Erdgeschoss',
      Raum: 'Wohnzimmer',
      'Phys. Adresse': '1.1.12',
      Gerät: 'ABB Jalousieaktor JRA/S 4.230',
      Hersteller: 'ABB',
      Bestellnummer: '2CDG110121R0011',
      'KO-Nr': 0,
      'KO-Name': 'Kanal A: Raffstore Auf/Ab',
      Gruppenadresse: '2/0/10',
      'GA-Bezeichnung': 'Wohnzimmer Raffstore Auf/Ab',
      DPT: '1.008',
      Flags: 'KS',
    },
  ];
  const paramRows = [
    {
      'Phys. Adresse': '1.1.10',
      Gerät: 'MDT Schaltaktor 8-fach',
      Funktionsmenü: 'Kanal A · Wohnzimmer',
      Parameter: 'Treppenlicht-Nachlaufzeit',
      Wert: '180',
      Einheit: 's',
    },
    {
      'Phys. Adresse': '1.1.11',
      Gerät: 'MDT Glastaster II Smart',
      Funktionsmenü: 'Tastenfunktionen › Taste 1',
      Parameter: 'Tastenfunktion',
      Wert: 'Schalten',
      Einheit: '',
    },
  ];
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(progRows), 'Programmierung');
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(paramRows), 'Parameter');
  return new Uint8Array(XLSX.write(wb, { type: 'array', bookType: 'xlsx' }));
}
