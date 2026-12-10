import JSZip from 'jszip';
import {
  CatalogItem,
  ComObject,
  DeviceParameter,
  KnxComObjectMemorySpec,
  KnxLoadStepSpec,
  KnxMemoryMap,
  KnxMemorySegmentSpec,
  KnxParameterMemoryRef,
  KnxTableLayoutSpec,
  ParamCondition,
} from '../types/knx';
import { normalizeDptFromEts } from './knxDpt';
import { evaluateEtsWhenTest } from './parameterConditions';
import { XmlNode, parseXmlString } from './knxprojParser';

const MAX_IMPORTED_PARAMS = 5000;
const MAX_IMPORTED_COS = 1500;

const MANUFACTURER_BY_ID: Record<string, string> = {
  'M-0001': 'Siemens',
  'M-0002': 'ABB',
  'M-0004': 'Jung',
  'M-0007': 'Busch-Jaeger',
  'M-0008': 'Gira',
  'M-000C': 'Hager',
  'M-0024': 'Berker',
  'M-0048': 'Schneider Electric',
  'M-006C': 'Hager',
  'M-0076': 'Elsner Elektronik',
  'M-007C': 'Weinzierl',
  'M-0083': 'MDT technologies',
  'M-0085': 'Eltako',
  'M-00A6': 'Steinel',
  'M-00AF': 'Theben',
  'M-00C8': 'Zennio',
  'M-00FA': 'OpenKNX / Selfbus',
};

function findAllTags(node: XmlNode, tagName: string): XmlNode[] {
  const out: XmlNode[] = [];
  if (node.tag === tagName) out.push(node);
  for (const ch of node.children) {
    out.push(...findAllTags(ch, tagName));
  }
  return out;
}

function guessCategory(name: string, desc: string): CatalogItem['category'] {
  const text = `${name} ${desc}`.toLowerCase();
  if (/jalousie|rollladen|raffstore|shutter|blind/i.test(text)) return 'Jalousieaktor';
  if (/dimm/i.test(text)) return 'Dimmaktor';
  if (/heiz|thermostat|stellantrieb|valve|hvac/i.test(text)) return 'Heizungsaktor';
  if (/präsenz|bewegung|presence|motion|lux/i.test(text)) return 'Präsenzmelder';
  if (/taster|glastaster|tastsensor|push button|sensor|bediengerät|raumcontroller/i.test(text)) {
    return 'Tastsensor';
  }
  if (/ip|netzteil|versorgung|koppler|coupler|router|interface/i.test(text)) return 'Systemgerät';
  return 'Schaltaktor';
}

function mapEtsTimeUnit(rawUnit?: string): string | undefined {
  if (!rawUnit) return undefined;
  switch (rawUnit.toLowerCase()) {
    case 'milliseconds':
      return 'ms';
    case 'seconds':
      return 's';
    case 'minutes':
      return 'min';
    case 'hours':
      return 'h';
    default:
      return rawUnit;
  }
}

function mapEtsUiHint(rawHint?: string): DeviceParameter['uiHint'] | undefined {
  if (!rawHint) return undefined;
  switch (rawHint.trim().toLowerCase()) {
    case 'radiobutton':
    case 'radio':
      return 'radio';
    case 'checkbox':
      return 'checkbox';
    case 'slider':
      return 'slider';
    case 'dropdown':
      return 'dropdown';
    default:
      return undefined;
  }
}

function languagePriority(langId: string): number {
  const norm = langId.trim().toLowerCase();
  if (norm === 'de-de') return 40;
  if (norm.startsWith('de')) return 35;
  if (norm === 'en-us' || norm === 'en-gb') return 25;
  if (norm.startsWith('en')) return 20;
  return 10;
}

type TranslationLookup = Map<string, { priority: number; attrs: Record<string, string> }>;

function collectTranslations(parsedDocs: { name: string; doc: XmlNode }[]): {
  map: TranslationLookup;
  hasGermanLang: boolean;
  hasNonGermanLang: boolean;
} {
  const map: TranslationLookup = new Map();
  let hasGermanLang = false;
  let hasNonGermanLang = false;

  for (const { doc } of parsedDocs) {
    for (const langNode of findAllTags(doc, 'Language')) {
      const langId = (langNode.attrs['Identifier'] || '').trim();
      const prio = languagePriority(langId);
      if (prio >= 35) hasGermanLang = true;
      else if (langId) hasNonGermanLang = true;

      for (const te of findAllTags(langNode, 'TranslationElement')) {
        const refId = te.attrs['RefId'];
        if (!refId) continue;

        const existing = map.get(refId);
        if (existing && existing.priority > prio) continue;

        const attrs: Record<string, string> = existing ? { ...existing.attrs } : {};
        for (const tr of te.children) {
          if (tr.tag !== 'Translation') continue;
          const attrName = tr.attrs['AttributeName'];
          const textVal = tr.attrs['Text'];
          if (attrName && textVal !== undefined && textVal !== '') {
            if (!existing || prio > existing.priority || !attrs[attrName]) {
              attrs[attrName] = textVal;
            }
          }
        }
        map.set(refId, { priority: prio, attrs });
      }
    }
  }

  return { map, hasGermanLang, hasNonGermanLang };
}

function looksGermanText(txt: string): boolean {
  return /[äöüßÄÖÜ]|\b(taster|taste|tasten|schalten|dimmen|jalousie|rollladen|temperatur|helligkeit|anzeige|allgemein|farb|farbsteuerung|szene|verzögerung|sperre|ausgang|eingang|status)\b/i.test(
    txt
  );
}

function trAttrWithPrio(
  translations: TranslationLookup,
  id: string | undefined,
  attrName: string,
  fallback?: string,
  defaultLangPriority = 25,
  secondaryAttrName?: string
): { value: string; priority: number } {
  const fb = (fallback ?? '').trim();
  if (id) {
    const entry = translations.get(id);
    const val =
      entry?.attrs[attrName] ??
      (secondaryAttrName ? entry?.attrs[secondaryAttrName] : undefined);
    if (val && val.trim()) {
      const fbIsGerman = fb ? looksGermanText(fb) : false;
      // Never overwrite German base XML text with lower-priority (e.g. en-US) translations!
      if (
        !fb ||
        entry!.priority >= 35 ||
        (entry!.priority >= defaultLangPriority && !fbIsGerman)
      ) {
        return { value: val.trim(), priority: entry!.priority };
      }
    }
  }
  return { value: fb, priority: fb ? defaultLangPriority : 0 };
}

function trAttr(
  translations: TranslationLookup,
  id: string | undefined,
  attrName: string,
  fallback?: string,
  defaultLangPriority = 25,
  secondaryAttrName?: string
): string {
  return trAttrWithPrio(
    translations,
    id,
    attrName,
    fallback,
    defaultLangPriority,
    secondaryAttrName
  ).value;
}

function cleanEtsDynamicText(
  raw: string,
  textParamVal?: string
): string {
  if (!raw) return '';
  const replaced = raw.replace(/\{\{(\d+)(?::([^}]*))?\}\}/g, (_m, _idx, fallbackPart) => {
    const fb = typeof fallbackPart === 'string' ? fallbackPart.trim() : '';
    if (textParamVal && textParamVal.trim()) {
      return textParamVal.trim();
    }
    return fb;
  });
  return replaced
    .replace(/\s+/g, ' ')
    .replace(/^[\s\-–·:]+(?=\S)/, (prefix) => (prefix.includes('-') || prefix.includes(':') ? '' : prefix))
    .replace(/[\s\-–·:]+$/, '')
    .trim();
}

function humanizeFallbackName(raw: string): string {
  if (!raw) return '';
  // Replace snake_case underscores on internal names with spaces while preserving dashes/numbers
  return raw.replace(/_/g, ' ').replace(/\s+/g, ' ').trim();
}

export interface ParsedKnxprodResult {
  manufacturer: string;
  items: CatalogItem[];
  xmlFilesRead: string[];
  warnings: string[];
}

/**
 * Parses a local ETS `.knxprod` ZIP archive (or extracted manufacturer XML) into CatalogItems
 * including `<Languages>` translations, ParameterTypes, ParameterRefs, ComObjects, and `<Dynamic>` trees.
 */
export async function parseKnxprodBuffer(
  buffer: ArrayBuffer | Uint8Array,
  fileName = 'catalog.knxprod'
): Promise<ParsedKnxprodResult> {
  const bytes = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);
  const headText = new TextDecoder().decode(bytes.slice(0, 64)).trimStart();

  const xmlFiles: Record<string, string> = {};

  if (headText.startsWith('<?xml') || headText.startsWith('<KNX')) {
    xmlFiles[fileName] = new TextDecoder().decode(bytes);
  } else {
    let zip: JSZip;
    try {
      zip = await JSZip.loadAsync(bytes);
    } catch {
      throw new Error(
        'Die Datei konnte nicht als .knxprod ZIP-Archiv oder XML gelesen werden.'
      );
    }

    const entries = Object.keys(zip.files).filter((n) => !zip.files[n].dir);
    if (entries.length === 0) {
      throw new Error('Das .knxprod Archiv ist leer.');
    }

    const nestedKnxprod = entries.find((e) => /\.knxprod$/i.test(e));
    if (nestedKnxprod && !fileName.toLowerCase().endsWith('.knxprod')) {
      const innerBytes = await zip.files[nestedKnxprod].async('uint8array');
      return parseKnxprodBuffer(innerBytes, nestedKnxprod.split(/[/\\]/).pop() || fileName);
    }

    // Check for encrypted/protected inner archives used in some signed ETS5/6 products
    const encryptedEntries = entries.filter((e) => /\.zip$/i.test(e));

    for (const entry of entries) {
      if (entry.toLowerCase().endsWith('.xml')) {
        try {
          xmlFiles[entry] = await zip.files[entry].async('string');
        } catch {
          // Ignore encrypted/unreadable entry
        }
      }
    }

    if (Object.keys(xmlFiles).length === 0) {
      if (nestedKnxprod) {
        const innerBytes = await zip.files[nestedKnxprod].async('uint8array');
        return parseKnxprodBuffer(innerBytes, nestedKnxprod.split(/[/\\]/).pop() || fileName);
      }
      if (encryptedEntries.length > 0) {
        throw new Error(
          `Dieses .knxprod enthält signierte/verschlüsselte Daten (${encryptedEntries[0]}). Tipp: Exportiere das konfigurierte Gerät über ein unverschlüsseltes ETS .knxproj oder nutze offene Produkt-XMLs (z. B. OpenKNX).`
        );
      }
      throw new Error('Keine lesbaren XML-Produktdaten im .knxprod Archiv gefunden.');
    }
  }

  return parseKnxprodXmlFiles(xmlFiles, fileName);
}

interface ParsedParamTypeInfo {
  kind: 'select' | 'number' | 'text';
  options?: { value: string; label: string }[];
  min?: number;
  max?: number;
  unit?: string;
  uiHint?: DeviceParameter['uiHint'];
  bitSize?: number;
  signed?: boolean;
}

interface ResolvedParamRef {
  param: DeviceParameter;
  accessNone: boolean;
  rawDefault: string;
  textParamRefId?: string;
  memorySpec?: Omit<KnxParameterMemoryRef, 'paramId'>;
}

interface ResolvedComObjectRef {
  comObject: Omit<ComObject, 'id' | 'groupAddressIds'>;
  rawTemplateName: string;
  rawTemplateFunc: string;
  hasExplicitTextParam: boolean;
}

export function parseKnxprodXmlFiles(
  xmlFiles: Record<string, string>,
  fallbackFileName: string
): ParsedKnxprodResult {
  const warnings: string[] = [];
  const fileNames = Object.keys(xmlFiles);

  // Determine manufacturer ID from paths or XML attributes (e.g. M-0083 for MDT)
  let manufacturerId = '';
  for (const f of fileNames) {
    const m = f.match(/(M-[0-9A-Fa-f]{4})/);
    if (m) {
      manufacturerId = m[1].toUpperCase();
      break;
    }
  }

  const allParsedDocs = fileNames.map((f) => ({ name: f, doc: parseXmlString(xmlFiles[f]) }));
  const knxDocs = allParsedDocs.filter((d) => findAllTags(d.doc, 'KNX').length > 0);
  const parsedDocs = knxDocs.length > 0 ? knxDocs : allParsedDocs;

  let manufacturerNameFromXml = '';
  for (const { doc } of parsedDocs) {
    const mNode = findAllTags(doc, 'Manufacturer')[0];
    if (!manufacturerId) {
      if (mNode?.attrs['RefId']) {
        manufacturerId = mNode.attrs['RefId'].toUpperCase();
      } else if (mNode?.attrs['Id']) {
        manufacturerId = mNode.attrs['Id'].toUpperCase();
      }
    }
    if (mNode?.attrs['Name'] && !manufacturerNameFromXml) {
      manufacturerNameFromXml = mNode.attrs['Name'].trim();
    }
  }

  const manufacturer =
    MANUFACTURER_BY_ID[manufacturerId] ||
    manufacturerNameFromXml ||
    (manufacturerId ? `Hersteller ${manufacturerId}` : 'Importierter Katalog');

  const { map: translations, hasGermanLang, hasNonGermanLang } = collectTranslations(parsedDocs);

  // Detect default language hint from CatalogItem / Manufacturer / Language layout
  let globalDefaultLang = '';
  for (const { doc } of parsedDocs) {
    for (const ci of findAllTags(doc, 'CatalogItem')) {
      if (ci.attrs['DefaultLanguage']) {
        globalDefaultLang = ci.attrs['DefaultLanguage'];
        break;
      }
    }
    if (globalDefaultLang) break;
  }

  // Collect ParameterTypes across XML docs (Restriction, Number, Float, Time, Text)
  const paramTypes = new Map<string, ParsedParamTypeInfo>();
  const globalDefaultPrio = globalDefaultLang
    ? languagePriority(globalDefaultLang)
    : !hasGermanLang && hasNonGermanLang
    ? 40
    : 25;

  for (const { doc } of parsedDocs) {
    for (const pt of findAllTags(doc, 'ParameterType')) {
      const id = pt.attrs['Id'];
      if (!id) continue;

      const restriction = findAllTags(pt, 'TypeRestriction')[0];
      const numType = findAllTags(pt, 'TypeNumber')[0];
      const floatType = findAllTags(pt, 'TypeFloat')[0];
      const timeType = findAllTags(pt, 'TypeTime')[0];
      const colorType = findAllTags(pt, 'TypeColor')[0];

      const ptUiHint = mapEtsUiHint(pt.attrs['UIHint']);

      const parseSizeBits = (raw?: string): number | undefined => {
        if (!raw) return undefined;
        const n = Number(raw);
        return Number.isFinite(n) && n > 0 ? n : undefined;
      };

      if (restriction) {
        const enums = findAllTags(restriction, 'Enumeration').map((en) => {
          const enId = en.attrs['Id'];
          const fallback = en.attrs['Text'] || humanizeFallbackName(en.attrs['Name'] || '') || en.attrs['Value'] || 'Option';
          return {
            value: en.attrs['Value'] ?? '0',
            label: cleanEtsDynamicText(trAttr(translations, enId, 'Text', fallback, globalDefaultPrio)),
          };
        });
        if (enums.length > 0) {
          paramTypes.set(id, {
            kind: 'select',
            options: enums,
            uiHint: mapEtsUiHint(restriction.attrs['UIHint']) ?? ptUiHint,
            bitSize: parseSizeBits(restriction.attrs['SizeInBit']) ?? 8,
          });
          continue;
        }
      }

      if (numType) {
        const minNum =
          numType.attrs['minInclusive'] !== undefined ? Number(numType.attrs['minInclusive']) : undefined;
        const maxNum =
          numType.attrs['maxInclusive'] !== undefined ? Number(numType.attrs['maxInclusive']) : undefined;
        paramTypes.set(id, {
          kind: 'number',
          min: minNum !== undefined && Number.isFinite(minNum) ? minNum : undefined,
          max: maxNum !== undefined && Number.isFinite(maxNum) ? maxNum : undefined,
          uiHint: mapEtsUiHint(numType.attrs['UIHint']) ?? ptUiHint,
          bitSize: parseSizeBits(numType.attrs['SizeInBit']) ?? 8,
          signed: (numType.attrs['Type'] || '').toLowerCase() === 'signedint',
        });
        continue;
      }

      if (floatType) {
        const minNum =
          floatType.attrs['minInclusive'] !== undefined
            ? Number(floatType.attrs['minInclusive'])
            : undefined;
        const maxNum =
          floatType.attrs['maxInclusive'] !== undefined
            ? Number(floatType.attrs['maxInclusive'])
            : undefined;
        paramTypes.set(id, {
          kind: 'number',
          min: minNum !== undefined && Number.isFinite(minNum) ? minNum : undefined,
          max: maxNum !== undefined && Number.isFinite(maxNum) ? maxNum : undefined,
          uiHint: mapEtsUiHint(floatType.attrs['UIHint']) ?? ptUiHint,
          bitSize: (floatType.attrs['Encoding'] || '').includes('IEEE-754 Single') ? 32 : 16,
          signed: true,
        });
        continue;
      }

      if (timeType) {
        const minNum =
          timeType.attrs['minInclusive'] !== undefined
            ? Number(timeType.attrs['minInclusive'])
            : undefined;
        const maxNum =
          timeType.attrs['maxInclusive'] !== undefined
            ? Number(timeType.attrs['maxInclusive'])
            : undefined;
        paramTypes.set(id, {
          kind: 'number',
          min: minNum !== undefined && Number.isFinite(minNum) ? minNum : undefined,
          max: maxNum !== undefined && Number.isFinite(maxNum) ? maxNum : undefined,
          unit: mapEtsTimeUnit(timeType.attrs['Unit']),
          uiHint: mapEtsUiHint(timeType.attrs['UIHint']) ?? ptUiHint,
          bitSize: parseSizeBits(timeType.attrs['SizeInBit']) ?? 16,
        });
        continue;
      }

      if (colorType) {
        const space = (colorType.attrs['Space'] || 'RGB').toUpperCase();
        paramTypes.set(id, {
          kind: 'text',
          unit: space,
          uiHint: ptUiHint,
          bitSize: 24,
        });
        continue;
      }

      const textType = findAllTags(pt, 'TypeText')[0];
      paramTypes.set(id, {
        kind: 'text',
        uiHint: ptUiHint,
        bitSize: parseSizeBits(textType?.attrs['SizeInBit']) ?? 112,
      });
    }
  }

  // Collect ApplicationPrograms (Static + Dynamic)
  const appPrograms = new Map<
    string,
    {
      name: string;
      comObjects: Omit<ComObject, 'id' | 'groupAddressIds'>[];
      parameters: DeviceParameter[];
      memoryMap?: KnxMemoryMap;
    }
  >();

  for (const { doc } of parsedDocs) {
    for (const app of findAllTags(doc, 'ApplicationProgram')) {
      const appId = app.attrs['Id'] || 'APP-1';
      const appLangAttr = app.attrs['DefaultLanguage'] || globalDefaultLang;
      const appHasGermanChildLang = findAllTags(app, 'Language').some(
        (l) => languagePriority(l.attrs['Identifier'] || '') >= 35
      );
      const appHasOtherChildLang = findAllTags(app, 'Language').some(
        (l) => Boolean(l.attrs['Identifier']) && languagePriority(l.attrs['Identifier'] || '') < 35
      );
      const appDefaultPrio = appLangAttr
        ? languagePriority(appLangAttr)
        : !appHasGermanChildLang && (appHasOtherChildLang || (!hasGermanLang && hasNonGermanLang))
        ? 40
        : 25;

      const decodeBase64ToHex = (rawText: string): string | undefined => {
        const clean = rawText.replace(/\s+/g, '');
        if (!clean) return undefined;
        try {
          const binary = atob(clean);
          const hexParts: string[] = [];
          for (let i = 0; i < binary.length; i++) {
            hexParts.push(binary.charCodeAt(i).toString(16).toUpperCase().padStart(2, '0'));
          }
          return hexParts.join(' ');
        } catch {
          return undefined;
        }
      };

      const segments: KnxMemorySegmentSpec[] = [];
      for (const seg of findAllTags(app, 'RelativeSegment')) {
        const segId = seg.attrs['Id'];
        if (!segId) continue;
        const size = Number(seg.attrs['Size'] || '0');
        const offset = Number(seg.attrs['Offset'] || '0');
        const lsm = seg.attrs['LoadStateMachine'] ? Number(seg.attrs['LoadStateMachine']) : undefined;
        const dataNode = findAllTags(seg, 'Data')[0];
        segments.push({
          id: segId,
          name: seg.attrs['Name'],
          size: Number.isFinite(size) ? size : 0,
          offset: Number.isFinite(offset) ? offset : 0,
          loadStateMachine: lsm !== undefined && Number.isFinite(lsm) ? lsm : undefined,
          isRelative: true,
          initialDataHex: dataNode?.text ? decodeBase64ToHex(dataNode.text) : undefined,
        });
      }
      for (const seg of findAllTags(app, 'AbsoluteSegment')) {
        const segId = seg.attrs['Id'];
        if (!segId) continue;
        const size = Number(seg.attrs['Size'] || '0');
        const address = Number(seg.attrs['Address'] || '0');
        const dataNode = findAllTags(seg, 'Data')[0];
        segments.push({
          id: segId,
          name: seg.attrs['Name'],
          size: Number.isFinite(size) ? size : 0,
          offset: 0,
          address: Number.isFinite(address) ? address : 0,
          isRelative: false,
          initialDataHex: dataNode?.text ? decodeBase64ToHex(dataNode.text) : undefined,
        });
      }

      const parseTableLayout = (tagName: string): KnxTableLayoutSpec | undefined => {
        const tNode = findAllTags(app, tagName)[0];
        if (!tNode) return undefined;
        const offset = Number(tNode.attrs['Offset'] || '0');
        const maxEntries = tNode.attrs['MaxEntries'] ? Number(tNode.attrs['MaxEntries']) : undefined;
        if (!tNode.attrs['CodeSegment'] && tNode.attrs['Offset'] === undefined) return undefined;
        return {
          codeSegmentId: tNode.attrs['CodeSegment'],
          offset: Number.isFinite(offset) ? offset : 0,
          maxEntries: maxEntries !== undefined && Number.isFinite(maxEntries) ? maxEntries : undefined,
        };
      };

      const addressTableSpec = parseTableLayout('AddressTable');
      const associationTableSpec = parseTableLayout('AssociationTable');
      const comObjectTableSpec = parseTableLayout('ComObjectTable');

      const loadProcedures: KnxLoadStepSpec[] = [];
      for (const lp of findAllTags(app, 'LoadProcedures')) {
        for (const proc of lp.children) {
          for (const step of proc.children) {
            const lsmIdx = Number(step.attrs['LsmIdx'] || '0') || 0;
            if (step.tag === 'LdCtrlUnload') {
              loadProcedures.push({ type: 'Unload', lsmIdx });
            } else if (step.tag === 'LdCtrlLoad') {
              loadProcedures.push({ type: 'Load', lsmIdx });
            } else if (step.tag === 'LdCtrlRelSegment') {
              loadProcedures.push({
                type: 'RelSegment',
                lsmIdx,
                size: Number(step.attrs['Size'] || '0') || 0,
              });
            } else if (step.tag === 'LdCtrlWriteRelMem') {
              loadProcedures.push({
                type: 'WriteRelMem',
                lsmIdx,
                size: Number(step.attrs['Size'] || '0') || 0,
                address: Number(step.attrs['Offset'] || '0') || 0,
              });
            } else if (step.tag === 'LdCtrlWriteProp') {
              loadProcedures.push({
                type: 'WriteProp',
                lsmIdx,
                objType: Number(step.attrs['ObjType'] || '0') || 0,
                propId: Number(step.attrs['PropId'] || '0') || 0,
                dataHex: step.attrs['InlineData'],
              });
            } else if (step.tag === 'LdCtrlLoadCompleted') {
              loadProcedures.push({ type: 'LoadCompleted', lsmIdx });
            } else if (step.tag === 'LdCtrlRestart') {
              loadProcedures.push({ type: 'Restart', lsmIdx: 0 });
            }
          }
        }
      }

      // 1. Parse base <Parameter> (including inside <Union> and <ModuleDef>)
      const baseParams = new Map<
        string,
        {
          id: string;
          name: string;
          rawText: string;
          label: string;
          labelPriority: number;
          typeRef: string;
          rawVal: string;
          suffixText: string;
          accessNone: boolean;
          readOnly: boolean;
          uiHint?: DeviceParameter['uiHint'];
          memorySpec?: Omit<KnxParameterMemoryRef, 'paramId'>;
        }
      >();

      const unionMemByParamNode = new Map<
        XmlNode,
        { codeSegmentId: string; baseOffset: number; baseBitOffset: number }
      >();
      for (const uNode of findAllTags(app, 'Union')) {
        const memNode = uNode.children.find((ch) => ch.tag === 'Memory');
        if (!memNode?.attrs['CodeSegment']) continue;
        const baseOffset = Number(memNode.attrs['Offset'] || '0') || 0;
        const baseBitOffset = Number(memNode.attrs['BitOffset'] || '0') || 0;
        for (const pChild of findAllTags(uNode, 'Parameter')) {
          unionMemByParamNode.set(pChild, {
            codeSegmentId: memNode.attrs['CodeSegment'],
            baseOffset,
            baseBitOffset,
          });
        }
      }

      for (const pNode of findAllTags(app, 'Parameter')) {
        const pId = pNode.attrs['Id'];
        if (!pId) continue;
        const rawTextAttr = pNode.attrs['Text'] || '';
        const fallbackLabel = rawTextAttr || humanizeFallbackName(pNode.attrs['Name'] || '') || 'Parameter';
        const resolvedLabel = trAttrWithPrio(translations, pId, 'Text', fallbackLabel, appDefaultPrio);
        const typeRef = pNode.attrs['ParameterType'] || '';
        const ptInfo = paramTypes.get(typeRef);
        const directMem = pNode.children.find((ch) => ch.tag === 'Memory');
        const unionMem = unionMemByParamNode.get(pNode);
        let memorySpec: Omit<KnxParameterMemoryRef, 'paramId'> | undefined;
        if (directMem?.attrs['CodeSegment']) {
          memorySpec = {
            codeSegmentId: directMem.attrs['CodeSegment'],
            offset: Number(directMem.attrs['Offset'] || '0') || 0,
            bitOffset: Number(directMem.attrs['BitOffset'] || '0') || 0,
            bitSize: ptInfo?.bitSize ?? 8,
            signed: ptInfo?.signed,
          };
        } else if (unionMem) {
          const relByte = Number(pNode.attrs['Offset'] || '0') || 0;
          const relBit = Number(pNode.attrs['BitOffset'] || '0') || 0;
          const totalBits = unionMem.baseBitOffset + relBit;
          memorySpec = {
            codeSegmentId: unionMem.codeSegmentId,
            offset: unionMem.baseOffset + relByte + Math.floor(totalBits / 8),
            bitOffset: totalBits % 8,
            bitSize: ptInfo?.bitSize ?? 8,
            signed: ptInfo?.signed,
          };
        }
        baseParams.set(pId, {
          id: pId,
          name: pNode.attrs['Name'] || pId,
          rawText: rawTextAttr,
          label: resolvedLabel.value,
          labelPriority: resolvedLabel.priority,
          typeRef,
          rawVal: pNode.attrs['Value'] ?? '',
          suffixText: trAttr(translations, pId, 'SuffixText', pNode.attrs['SuffixText'], appDefaultPrio),
          accessNone: pNode.attrs['Access'] === 'None',
          readOnly: pNode.attrs['Access'] === 'ReadOnly',
          uiHint: mapEtsUiHint(pNode.attrs['UIHint']),
          memorySpec,
        });
      }

      const buildParameterObject = (
        id: string,
        name: string,
        label: string,
        typeRef: string,
        rawVal: string,
        suffixText: string,
        paramUiHint?: DeviceParameter['uiHint'],
        readOnly?: boolean
      ): DeviceParameter => {
        const ptInfo = paramTypes.get(typeRef);
        const unit = suffixText || ptInfo?.unit || undefined;
        const uiHint = paramUiHint ?? ptInfo?.uiHint;

        if (ptInfo?.kind === 'select' && ptInfo.options) {
          const val = rawVal !== '' ? rawVal : ptInfo.options[0].value;
          return {
            id,
            name,
            label,
            type: 'select',
            value: val,
            defaultValue: val,
            unit,
            uiHint,
            readOnly: readOnly || undefined,
            options: ptInfo.options,
          };
        }
        if (ptInfo?.kind === 'number') {
          const parsedNum = rawVal !== '' ? Number(rawVal) : NaN;
          const val = Number.isFinite(parsedNum) ? parsedNum : ptInfo.min ?? 0;
          return {
            id,
            name,
            label,
            type: 'number',
            value: val,
            defaultValue: val,
            unit,
            uiHint,
            readOnly: readOnly || undefined,
            min: ptInfo.min,
            max: ptInfo.max,
          };
        }
        return {
          id,
          name,
          label,
          type: 'text',
          value: rawVal,
          defaultValue: rawVal,
          unit,
          uiHint,
          readOnly: readOnly || undefined,
        };
      };

      // 2. Parse <ParameterRef> keyed by ParameterRef/@Id (preserving multiple refs per base Parameter!)
      const paramRefMap = new Map<string, ResolvedParamRef>();
      const staticRefOrder: ResolvedParamRef[] = [];

      for (const pRef of findAllTags(app, 'ParameterRef')) {
        const pRefId = pRef.attrs['Id'];
        const refId = pRef.attrs['RefId'];
        const base = refId ? baseParams.get(refId) : undefined;
        if (!pRefId || !base) continue;

        const refRawText = pRef.attrs['Text'];
        const hasOwnRefText = Boolean(refRawText && refRawText !== base.rawText);
        const fallbackLabel = hasOwnRefText ? refRawText! : base.label;
        const minRefPrio = hasOwnRefText
          ? appDefaultPrio
          : Math.max(appDefaultPrio, base.labelPriority);
        const label = trAttr(translations, pRefId, 'Text', fallbackLabel, minRefPrio);
        const suffixText = trAttr(
          translations,
          pRefId,
          'SuffixText',
          pRef.attrs['SuffixText'] || base.suffixText,
          appDefaultPrio
        );
        const typeRef = pRef.attrs['ParameterType'] || base.typeRef;
        const rawVal = pRef.attrs['Value'] !== undefined ? pRef.attrs['Value'] : base.rawVal;
        const accessNone =
          pRef.attrs['Access'] === 'None' ||
          (pRef.attrs['Access'] === undefined && base.accessNone);
        const readOnly =
          pRef.attrs['Access'] === 'ReadOnly' ||
          (pRef.attrs['Access'] === undefined && base.readOnly);
        const refUiHint = mapEtsUiHint(pRef.attrs['UIHint']) ?? base.uiHint;

        const param = buildParameterObject(
          pRefId,
          pRef.attrs['Name'] || base.name,
          label,
          typeRef,
          rawVal,
          suffixText,
          refUiHint,
          readOnly
        );
        const resolved: ResolvedParamRef = {
          param,
          accessNone,
          rawDefault: rawVal,
          textParamRefId: pRef.attrs['TextParameterRefId'],
          memorySpec: base.memorySpec,
        };
        paramRefMap.set(pRefId, resolved);
        staticRefOrder.push(resolved);
      }

      const resolveTextParamHint = (textParamRefId?: string): string | undefined => {
        if (!textParamRefId) return undefined;
        const ref = paramRefMap.get(textParamRefId);
        if (!ref) return undefined;
        if (ref.param.type === 'text') {
          const v = String(ref.param.value ?? '').trim();
          if (v) return v;
        } else if (ref.param.type === 'select' && ref.param.options) {
          const opt = ref.param.options.find((o) => o.value === String(ref.param.value));
          if (opt?.label) return opt.label;
        }
        return undefined;
      };

      // 3. Parse <ComObject> & <ComObjectRef> keyed by ComObjectRef/@Id
      const coMap = new Map<
        string,
        Omit<ComObject, 'id' | 'groupAddressIds'> & {
          rawText: string;
          rawFunctionText: string;
          namePriority: number;
          funcPriority: number;
        }
      >();
      for (const coNode of findAllTags(app, 'ComObject')) {
        const coId = coNode.attrs['Id'];
        if (!coId) continue;
        const dpt = normalizeDptFromEts(coNode.attrs['DatapointType']);
        const rawTextAttr = coNode.attrs['Text'] || '';
        const rawFuncAttr = coNode.attrs['FunctionText'] || '';
        const nameFallback = rawTextAttr || humanizeFallbackName(coNode.attrs['Name'] || '') || `KO ${coMap.size}`;
        const resolvedName = trAttrWithPrio(translations, coId, 'Text', nameFallback, appDefaultPrio);
        const resolvedFunc = trAttrWithPrio(
          translations,
          coId,
          'FunctionText',
          rawFuncAttr || 'Funktion',
          appDefaultPrio
        );
        coMap.set(coId, {
          number: Number(coNode.attrs['Number'] ?? coMap.size),
          name: resolvedName.value,
          functionText: resolvedFunc.value,
          objectSize: coNode.attrs['ObjectSize'] || '1 Bit',
          dpt,
          rawText: rawTextAttr,
          rawFunctionText: rawFuncAttr,
          namePriority: resolvedName.priority,
          funcPriority: resolvedFunc.priority,
          flags: {
            C: coNode.attrs['CommunicationFlag'] !== 'Disabled',
            R: coNode.attrs['ReadFlag'] === 'Enabled',
            W: coNode.attrs['WriteFlag'] !== 'Disabled',
            T: coNode.attrs['TransmitFlag'] === 'Enabled',
            U: coNode.attrs['UpdateFlag'] === 'Enabled',
            I: coNode.attrs['ReadOnInitFlag'] === 'Enabled',
          },
        });
      }

      const coRefMap = new Map<string, ResolvedComObjectRef>();
      const staticCoRefOrder: Omit<ComObject, 'id' | 'groupAddressIds'>[] = [];
      for (const coRef of findAllTags(app, 'ComObjectRef')) {
        const coRefId = coRef.attrs['Id'];
        const refId = coRef.attrs['RefId'];
        const base = refId ? coMap.get(refId) : undefined;
        if (!coRefId || !base) continue;

        const textParamHint = resolveTextParamHint(coRef.attrs['TextParameterRefId']);
        const refRawText = coRef.attrs['Text'];
        const hasOwnRefText = Boolean(refRawText && refRawText !== base.rawText);
        const nameFallback = hasOwnRefText ? refRawText! : base.name;
        const minNamePrio = hasOwnRefText
          ? appDefaultPrio
          : Math.max(appDefaultPrio, base.namePriority);
        const rawTemplateName = trAttr(translations, coRefId, 'Text', nameFallback, minNamePrio);
        const name = cleanEtsDynamicText(rawTemplateName, textParamHint);

        const refRawFunc = coRef.attrs['FunctionText'];
        const hasOwnRefFunc = Boolean(refRawFunc && refRawFunc !== base.rawFunctionText);
        const funcFallback = hasOwnRefFunc ? refRawFunc! : base.functionText;
        const minFuncPrio = hasOwnRefFunc
          ? appDefaultPrio
          : Math.max(appDefaultPrio, base.funcPriority);
        const rawTemplateFunc = trAttr(
          translations,
          coRefId,
          'FunctionText',
          funcFallback,
          minFuncPrio
        );
        const functionText = cleanEtsDynamicText(rawTemplateFunc, textParamHint);

        const {
          rawText: _rt,
          rawFunctionText: _rf,
          namePriority: _np,
          funcPriority: _fp,
          ...cleanBase
        } = base;
        const coObj: Omit<ComObject, 'id' | 'groupAddressIds'> = {
          ...cleanBase,
          name,
          functionText,
          objectSize: coRef.attrs['ObjectSize'] || cleanBase.objectSize,
          dpt: coRef.attrs['DatapointType']
            ? normalizeDptFromEts(coRef.attrs['DatapointType'])
            : cleanBase.dpt,
          flags: {
            C:
              coRef.attrs['CommunicationFlag'] !== undefined
                ? coRef.attrs['CommunicationFlag'] !== 'Disabled'
                : cleanBase.flags.C,
            R:
              coRef.attrs['ReadFlag'] !== undefined
                ? coRef.attrs['ReadFlag'] === 'Enabled'
                : cleanBase.flags.R,
            W:
              coRef.attrs['WriteFlag'] !== undefined
                ? coRef.attrs['WriteFlag'] !== 'Disabled'
                : cleanBase.flags.W,
            T:
              coRef.attrs['TransmitFlag'] !== undefined
                ? coRef.attrs['TransmitFlag'] === 'Enabled'
                : cleanBase.flags.T,
            U:
              coRef.attrs['UpdateFlag'] !== undefined
                ? coRef.attrs['UpdateFlag'] === 'Enabled'
                : cleanBase.flags.U,
            I:
              coRef.attrs['ReadOnInitFlag'] !== undefined
                ? coRef.attrs['ReadOnInitFlag'] === 'Enabled'
                : cleanBase.flags.I,
          },
        };
        coRefMap.set(coRefId, {
          comObject: coObj,
          rawTemplateName,
          rawTemplateFunc,
          hasExplicitTextParam: Boolean(textParamHint),
        });
        staticCoRefOrder.push(coObj);
      }

      // 4. Index <ModuleDef> definitions for reusable ETS5/6 modules (e.g. multi-button / logic channels)
      const moduleDefMap = new Map<string, XmlNode>();
      for (const md of findAllTags(app, 'ModuleDef')) {
        const mdId = md.attrs['Id'];
        if (mdId) moduleDefMap.set(mdId, md);
      }

      // Traverse top-level <Dynamic> tree (NOT raw <ModuleDef>/<Dynamic> templates)
      const directDynamics = app.children.filter((c) => c.tag === 'Dynamic');
      const dynamicNodes = directDynamics.length > 0 ? directDynamics : findAllTags(app, 'Dynamic');
      const dynamicParams: DeviceParameter[] = [];
      const dynamicCos: Omit<ComObject, 'id' | 'groupAddressIds'>[] = [];
      const seenDynamicParamKeys = new Set<string>();
      const seenDynamicCoKeys = new Set<string>();

      const condKey = (conds: ParamCondition[]) =>
        conds.map((c) => `${c.paramId}=${c.test}`).join('&');

      const isInternalIdLabel = (txt: string) => {
        const t = txt.trim();
        if (!t) return true;
        return (
          /^(PB|CH|PS|MD|BLK|GRP|PAGE)[-_ ]?\d+$/i.test(t) ||
          /^(pb|blk|wrapper|container|internal)[-_ ]/i.test(t) ||
          /^[-_=*·\s]+$/.test(t)
        );
      };

      const resolveNodeTitle = (node: XmlNode, textHint?: string): string => {
        const nodeId = node.attrs['Id'];
        // Explicit Text="" in ETS means an invisible layout block
        if (node.attrs['Text'] !== undefined && node.attrs['Text'].trim() === '') {
          const translatedBlank = trAttr(translations, nodeId, 'Text', '', appDefaultPrio);
          if (!translatedBlank) return '';
        }
        const translatedText = trAttr(
          translations,
          nodeId,
          'Text',
          node.attrs['Text'],
          appDefaultPrio
        );
        if (translatedText) {
          return cleanEtsDynamicText(translatedText, textHint);
        }
        if (node.attrs['ParamRefId']) {
          const pr = paramRefMap.get(node.attrs['ParamRefId']);
          if (pr?.param.label) return cleanEtsDynamicText(pr.param.label, textHint);
        }
        if (node.attrs['TextParameterRefId']) {
          const tpHint = resolveTextParamHint(node.attrs['TextParameterRefId']);
          if (tpHint) return tpHint;
        }
        const rawName = node.attrs['Name'] || '';
        const translatedName = trAttr(
          translations,
          nodeId,
          'Name',
          humanizeFallbackName(rawName),
          appDefaultPrio
        );
        if (translatedName && !isInternalIdLabel(translatedName) && !isInternalIdLabel(rawName)) {
          return cleanEtsDynamicText(translatedName, textHint);
        }
        return textHint ? textHint.trim() : '';
      };

      const buildClusterFields = (
        channelTitle: string | undefined,
        blockTrail: string[],
        separatorTitle: string | undefined
      ): { section?: string; subSection?: string; menuPath?: string[] } => {
        const cleanSeg = (s?: string) => s?.trim() || '';
        const sameSeg = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

        const section = cleanSeg(channelTitle) || cleanSeg(blockTrail[0]) || undefined;
        const subParts: string[] = [];
        const menuParts: string[] = section ? [section] : [];
        const rawBlocks = channelTitle ? blockTrail : blockTrail.slice(1);
        for (const rawB of rawBlocks) {
          const b = cleanSeg(rawB);
          if (!b) continue;
          if (section && subParts.length === 0 && sameSeg(b, section)) continue;
          if (subParts.length > 0 && sameSeg(subParts[subParts.length - 1], b)) continue;
          subParts.push(b);
          menuParts.push(b);
        }
        const sep = cleanSeg(separatorTitle);
        if (
          sep &&
          (!section || !sameSeg(sep, section)) &&
          (subParts.length === 0 || !sameSeg(subParts[subParts.length - 1], sep))
        ) {
          subParts.push(sep);
        }
        return {
          section,
          subSection: subParts.length > 0 ? subParts.join(' · ') : undefined,
          menuPath: menuParts.length > 0 ? menuParts : undefined,
        };
      };

      interface ModuleContext {
        instanceKey: string;
        textHint?: string;
        coOffset: number;
        paramIdMap: Map<string, string>;
      }

      const dynamicParamMemoryRefs: KnxParameterMemoryRef[] = [];
      const reservedParamIds = new Set<string>();
      const globalActiveParamIds = new Map<string, string>();

      const allocateParamId = (
        refId: string,
        res: ResolvedParamRef,
        modCtx?: ModuleContext,
        preferredId?: string
      ): string => {
        const baseCandidate = preferredId ?? res.param.id;
        let assignedId = baseCandidate;
        if (reservedParamIds.has(assignedId)) {
          assignedId = `${res.param.id}__${reservedParamIds.size}_${dynamicParams.length}`;
        }
        reservedParamIds.add(assignedId);
        globalActiveParamIds.set(refId, assignedId);
        if (modCtx) {
          modCtx.paramIdMap.set(refId, assignedId);
        }
        return assignedId;
      };

      const walkDynamic = (
        node: XmlNode,
        channelTitle: string | undefined,
        blockTrail: string[],
        separatorRef: { current: string | undefined },
        condStack: ParamCondition[],
        modCtx?: ModuleContext,
        scopeParamIds: Map<string, string> = new Map()
      ) => {
        if (dynamicParams.length >= MAX_IMPORTED_PARAMS && dynamicCos.length >= MAX_IMPORTED_COS) {
          return;
        }

        if (node.tag === 'ChannelIndependentBlock') {
          const nextSep = { current: undefined as string | undefined };
          const nextScope = new Map(scopeParamIds);
          for (const ch of node.children) {
            walkDynamic(ch, channelTitle, blockTrail, nextSep, condStack, modCtx, nextScope);
          }
          return;
        }

        if (node.tag === 'Channel') {
          if (node.attrs['Access'] === 'None') return;
          const textParamHint =
            resolveTextParamHint(node.attrs['TextParameterRefId']) ?? modCtx?.textHint;
          const resolvedTitle = resolveNodeTitle(node, textParamHint);
          const nextChannel =
            resolvedTitle && !isInternalIdLabel(resolvedTitle) ? resolvedTitle : channelTitle;
          const nextSep = { current: undefined as string | undefined };
          const nextScope = new Map(scopeParamIds);

          for (const ch of node.children) {
            walkDynamic(ch, nextChannel, [], nextSep, condStack, modCtx, nextScope);
          }
          return;
        }

        if (node.tag === 'ParameterBlock' || node.tag === 'ComObjectParameterBlock') {
          if (node.attrs['Access'] === 'None') return;
          const textParamHint =
            resolveTextParamHint(node.attrs['TextParameterRefId']) ?? modCtx?.textHint;
          const blockTitle = resolveNodeTitle(node, textParamHint);
          const isInline = node.attrs['Inline'] === 'true';

          // Pre-register direct ParameterRefRefs in this block so forward <choose> stays bound locally
          const nextScope = new Map(scopeParamIds);
          for (const ch of node.children) {
            if (ch.tag === 'ParameterRefRef') {
              const refId = ch.attrs['RefId'];
              const res = refId ? paramRefMap.get(refId) : undefined;
              if (!refId || !res || res.accessNone) continue;
              const modPre = modCtx?.paramIdMap.get(refId);
              if (modPre) {
                nextScope.set(refId, modPre);
              } else if (!nextScope.has(refId) || reservedParamIds.has(res.param.id)) {
                const preId = allocateParamId(refId, res, modCtx);
                nextScope.set(refId, preId);
              }
            }
          }

          if (isInline) {
            const nextSep = {
              current:
                blockTitle &&
                !isInternalIdLabel(blockTitle) &&
                blockTitle.toLowerCase() !== (channelTitle ?? '').toLowerCase()
                  ? blockTitle
                  : separatorRef.current,
            };
            for (const ch of node.children) {
              walkDynamic(ch, channelTitle, blockTrail, nextSep, condStack, modCtx, nextScope);
            }
            return;
          }

          const lastBlock = blockTrail[blockTrail.length - 1] ?? '';
          const shouldPushBlock =
            Boolean(blockTitle) &&
            !isInternalIdLabel(blockTitle) &&
            blockTitle.toLowerCase() !== (channelTitle ?? '').toLowerCase() &&
            blockTitle.toLowerCase() !== lastBlock.toLowerCase();
          const nextBlocks = shouldPushBlock ? [...blockTrail, blockTitle] : blockTrail;
          const nextSep = { current: undefined as string | undefined };

          for (const ch of node.children) {
            walkDynamic(ch, channelTitle, nextBlocks, nextSep, condStack, modCtx, nextScope);
          }
          return;
        }

        if (node.tag === 'ParameterSeparator') {
          if (node.attrs['Access'] === 'None') return;
          const sepId = node.attrs['Id'];
          const sepUiHint = (node.attrs['UIHint'] || '').trim().toLowerCase();
          if (sepUiHint === 'horizontalruler') {
            separatorRef.current = undefined;
            pendingInfoRef.current = undefined;
            return;
          }
          const textParamHint =
            resolveTextParamHint(node.attrs['TextParameterRefId']) ?? modCtx?.textHint;
          const rawSep = node.attrs['Text'] || '';
          const sepTitle = cleanEtsDynamicText(
            trAttr(translations, sepId, 'Text', rawSep, appDefaultPrio),
            textParamHint
          );
          if (sepTitle && !isInternalIdLabel(sepTitle)) {
            if (sepUiHint === 'information' || sepUiHint === 'warning' || sepUiHint === 'error') {
              pendingInfoRef.current = sepTitle;
            } else {
              separatorRef.current = sepTitle;
              pendingInfoRef.current = undefined;
            }
          }
          return;
        }

        if (node.tag === 'Repeat') {
          const rawCount = Number(node.attrs['Count'] ?? '1');
          const count =
            Number.isFinite(rawCount) && rawCount > 1 ? Math.min(32, Math.floor(rawCount)) : 1;
          if (count <= 1) {
            for (const ch of node.children) {
              walkDynamic(
                ch,
                channelTitle,
                blockTrail,
                separatorRef,
                condStack,
                modCtx,
                scopeParamIds
              );
            }
            return;
          }
          for (let repIdx = 1; repIdx <= count; repIdx++) {
            const repHint = modCtx?.textHint ? `${modCtx.textHint} ${repIdx}` : `${repIdx}`;
            const repKey = `${modCtx?.instanceKey ?? ''}::REP-${node.attrs['Id'] || 'r'}-${repIdx}`;
            const repParamMap = new Map<string, string>();
            let repPreIdx = dynamicParams.length;
            for (const prRef of findAllTags(node, 'ParameterRefRef')) {
              const refId = prRef.attrs['RefId'];
              const res = refId ? paramRefMap.get(refId) : undefined;
              if (!refId || !res || res.accessNone || repParamMap.has(refId)) continue;
              const inUse =
                reservedParamIds.has(res.param.id) ||
                Array.from(repParamMap.values()).includes(res.param.id);
              const assigned = inUse ? `${res.param.id}__r${repIdx}_${repPreIdx}` : res.param.id;
              repParamMap.set(refId, assigned);
              reservedParamIds.add(assigned);
              repPreIdx += 1;
            }
            const repCtx: ModuleContext = {
              instanceKey: repKey,
              textHint: repHint,
              coOffset: modCtx?.coOffset ?? 0,
              paramIdMap: repParamMap,
            };
            const repScope = new Map(scopeParamIds);
            repParamMap.forEach((v, k) => repScope.set(k, v));
            for (const ch of node.children) {
              walkDynamic(ch, channelTitle, blockTrail, separatorRef, condStack, repCtx, repScope);
            }
          }
          return;
        }

        if (node.tag === 'Module') {
          const defId = node.attrs['RefId'];
          const modDef = defId ? moduleDefMap.get(defId) : undefined;
          if (!modDef) return;
          const modDyn = modDef.children.find((c) => c.tag === 'Dynamic');
          if (!modDyn) return;

          const argDefs = new Map<string, XmlNode>();
          for (const a of findAllTags(modDef, 'Argument')) {
            if (a.attrs['Id']) argDefs.set(a.attrs['Id'], a);
          }
          const modStaticBaseArgIds = new Set<string>();
          for (const tag of [...findAllTags(modDef, 'ComObject'), ...findAllTags(modDef, 'ComObjectRef')]) {
            if (tag.attrs['BaseNumber']) modStaticBaseArgIds.add(tag.attrs['BaseNumber']);
          }

          let ownTextHint: string | undefined;
          let coOffset = modCtx?.coOffset ?? 0;
          for (const arg of node.children) {
            if (arg.tag === 'TextArg' && arg.attrs['Value'] && !ownTextHint) {
              ownTextHint = arg.attrs['Value'].trim();
            } else if (arg.tag === 'NumericArg') {
              const refIdAttr = arg.attrs['RefId'] || '';
              const argDef = refIdAttr ? argDefs.get(refIdAttr) : undefined;
              const argName = `${argDef?.attrs['Name'] || ''} ${refIdAttr}`.toLowerCase();
              const numVal = Number(arg.attrs['Value']);
              const isParamOrMemOffset =
                argName.includes('param') || argName.includes('mem') || argName.includes('byte');
              const isKoOffset =
                modStaticBaseArgIds.has(refIdAttr) ||
                (!isParamOrMemOffset &&
                  (argName.includes('comobject') ||
                    argName.includes('obj') ||
                    argName.includes('basenumber') ||
                    argName.includes('ko') ||
                    argName.includes('offset')));
              if (Number.isFinite(numVal) && isKoOffset) {
                coOffset += numVal;
              }
            }
          }
          const textHint = ownTextHint ?? modCtx?.textHint;

          const instanceKey = node.attrs['Id'] || `${defId}_${dynamicParams.length}`;
          // Pre-assign unique per-module parameter IDs before traversal so forward-ordered <choose> always maps locally
          const preParamIdMap = new Map<string, string>();
          let preIdx = dynamicParams.length;
          for (const prRef of findAllTags(modDyn, 'ParameterRefRef')) {
            const refId = prRef.attrs['RefId'];
            const res = refId ? paramRefMap.get(refId) : undefined;
            if (!refId || !res || res.accessNone || preParamIdMap.has(refId)) continue;
            const inUse =
              reservedParamIds.has(res.param.id) ||
              Array.from(preParamIdMap.values()).includes(res.param.id);
            const assigned = inUse ? `${res.param.id}__${preIdx}` : res.param.id;
            preParamIdMap.set(refId, assigned);
            reservedParamIds.add(assigned);
            preIdx += 1;
          }

          const nextCtx: ModuleContext = {
            instanceKey,
            textHint,
            coOffset,
            paramIdMap: preParamIdMap,
          };
          const nextScope = new Map(scopeParamIds);
          preParamIdMap.forEach((v, k) => nextScope.set(k, v));
          for (const ch of modDyn.children) {
            walkDynamic(ch, channelTitle, blockTrail, separatorRef, condStack, nextCtx, nextScope);
          }
          return;
        }

        if (node.tag === 'Assign') {
          const targetRef = node.attrs['TargetParamRefRef'];
          const sourceRef = node.attrs['SourceParamRefRef'];
          const targetResolved = targetRef ? paramRefMap.get(targetRef) : undefined;
          if (targetResolved) {
            let nextVal: string | undefined = node.attrs['Value'];
            if (nextVal === undefined && sourceRef) {
              const sourceResolved = paramRefMap.get(sourceRef);
              if (sourceResolved) nextVal = String(sourceResolved.param.value);
            }
            if (nextVal !== undefined) {
              targetResolved.param = { ...targetResolved.param, value: nextVal, defaultValue: nextVal };
            }
          }
          return;
        }

        if (node.tag === 'choose') {
          const rawParamRefId = node.attrs['ParamRefId'];
          const mappedParamRefId = rawParamRefId
            ? modCtx?.paramIdMap.get(rawParamRefId) ??
              scopeParamIds.get(rawParamRefId) ??
              globalActiveParamIds.get(rawParamRefId) ??
              rawParamRefId
            : undefined;
          const resolvedParam = rawParamRefId ? paramRefMap.get(rawParamRefId) : undefined;
          const explicitWhenTests = node.children
            .filter((c) => c.tag === 'when' && c.attrs['test'] !== undefined)
            .map((c) => c.attrs['test']);

          for (const child of node.children) {
            if (child.tag !== 'when') continue;
            const isDefault = child.attrs['default'] === 'true';
            const testExpr = isDefault ? '__DEFAULT__' : child.attrs['test'] ?? '';

            if (!mappedParamRefId) {
              const branchScope = new Map(scopeParamIds);
              for (const grand of child.children) {
                walkDynamic(
                  grand,
                  channelTitle,
                  blockTrail,
                  separatorRef,
                  condStack,
                  modCtx,
                  branchScope
                );
              }
              continue;
            }

            // If the condition depends on an internal Access="None" parameter, evaluate statically now
            if (resolvedParam?.accessNone) {
              const passes = evaluateEtsWhenTest(
                resolvedParam.param.value,
                testExpr,
                isDefault ? explicitWhenTests : undefined
              );
              if (!passes) continue;
              const branchScope = new Map(scopeParamIds);
              for (const grand of child.children) {
                walkDynamic(
                  grand,
                  channelTitle,
                  blockTrail,
                  separatorRef,
                  condStack,
                  modCtx,
                  branchScope
                );
              }
              continue;
            }

            const nextCond: ParamCondition = isDefault
              ? { paramId: mappedParamRefId, test: '__DEFAULT__', siblingTests: explicitWhenTests }
              : { paramId: mappedParamRefId, test: testExpr };

            const nextCondStack = [...condStack, nextCond];
            const branchSep = { current: separatorRef.current };
            const branchScope = new Map(scopeParamIds);
            for (const grand of child.children) {
              walkDynamic(
                grand,
                channelTitle,
                blockTrail,
                branchSep,
                nextCondStack,
                modCtx,
                branchScope
              );
            }
          }
          return;
        }

        if (node.tag === 'ParameterRefRef') {
          const refId = node.attrs['RefId'];
          const resolved = refId ? paramRefMap.get(refId) : undefined;
          if (
            resolved &&
            !resolved.accessNone &&
            node.attrs['Access'] !== 'None' &&
            dynamicParams.length < MAX_IMPORTED_PARAMS
          ) {
            const scopePathKey = `${channelTitle ?? ''}::${blockTrail.join('>')}`;
            const key = `${modCtx?.instanceKey ?? scopePathKey}::${refId}::${condKey(condStack)}`;
            if (!seenDynamicParamKeys.has(key)) {
              seenDynamicParamKeys.add(key);
              const { section, subSection, menuPath } = buildClusterFields(
                channelTitle,
                blockTrail,
                separatorRef.current
              );
              const scopedAssigned = refId
                ? modCtx?.paramIdMap.get(refId) ?? scopeParamIds.get(refId)
                : undefined;
              const alreadyEmitted = scopedAssigned
                ? dynamicParams.some((p) => p.id === scopedAssigned)
                : false;
              const assignedId =
                scopedAssigned && !alreadyEmitted
                  ? scopedAssigned
                  : allocateParamId(refId!, resolved, modCtx);
              if (refId) {
                scopeParamIds.set(refId, assignedId);
              }
              const explicitTextHint =
                resolveTextParamHint(node.attrs['TextParameterRefId']) ??
                resolveTextParamHint(resolved.textParamRefId);
              const labelWithHint = cleanEtsDynamicText(
                resolved.param.label,
                explicitTextHint ?? modCtx?.textHint
              );
              const refRefUiHint = mapEtsUiHint(node.attrs['UIHint']) ?? resolved.param.uiHint;
              const refRefReadOnly =
                node.attrs['Access'] === 'ReadOnly' ? true : resolved.param.readOnly;
              const separatorInfo = pendingInfoRef.current;
              pendingInfoRef.current = undefined;
              dynamicParams.push({
                ...resolved.param,
                id: assignedId,
                label: labelWithHint,
                uiHint: refRefUiHint,
                readOnly: refRefReadOnly || undefined,
                separatorInfo,
                section,
                subSection,
                menuPath,
                visibleWhen: condStack.length > 0 ? [...condStack] : undefined,
              });
              if (resolved.memorySpec) {
                dynamicParamMemoryRefs.push({
                  ...resolved.memorySpec,
                  paramId: assignedId,
                });
              }
            }
          }
          return;
        }

        if (node.tag === 'ComObjectRefRef') {
          const refId = node.attrs['RefId'];
          const resolved = refId ? coRefMap.get(refId) : undefined;
          if (resolved && dynamicCos.length < MAX_IMPORTED_COS) {
            const scopePathKey = `${channelTitle ?? ''}::${blockTrail.join('>')}`;
            const key = `${modCtx?.instanceKey ?? scopePathKey}::${refId}::${condKey(condStack)}`;
            if (!seenDynamicCoKeys.has(key)) {
              seenDynamicCoKeys.add(key);
              const { section, subSection } = buildClusterFields(
                channelTitle,
                blockTrail,
                separatorRef.current
              );
              const coHint = resolved.hasExplicitTextParam ? undefined : modCtx?.textHint;
              const coName = coHint
                ? cleanEtsDynamicText(resolved.rawTemplateName, coHint)
                : resolved.comObject.name;
              const coFunc = coHint
                ? cleanEtsDynamicText(resolved.rawTemplateFunc, coHint)
                : resolved.comObject.functionText;
              dynamicCos.push({
                ...resolved.comObject,
                name: coName,
                functionText: coFunc,
                number: resolved.comObject.number + (modCtx?.coOffset ?? 0),
                section,
                subSection,
                visibleWhen: condStack.length > 0 ? [...condStack] : undefined,
              });
            }
          }
          return;
        }

        for (const ch of node.children) {
          walkDynamic(
            ch,
            channelTitle,
            blockTrail,
            separatorRef,
            condStack,
            modCtx,
            scopeParamIds
          );
        }
      };

      const pendingInfoRef = { current: undefined as string | undefined };
      for (const dyn of dynamicNodes) {
        pendingInfoRef.current = undefined;
        walkDynamic(dyn, undefined, [], { current: undefined }, [], undefined, new Map());
      }

      // Fallbacks when XML omits <Dynamic> or <ParameterRef>
      const visibleStaticParams = staticRefOrder
        .filter((r) => !r.accessNone)
        .map((r) => ({ ...r.param, label: cleanEtsDynamicText(r.param.label) }));
      const baseFallbackParams = Array.from(baseParams.values())
        .filter((b) => !b.accessNone)
        .map((b) =>
          buildParameterObject(
            b.id,
            b.name,
            cleanEtsDynamicText(b.label),
            b.typeRef,
            b.rawVal,
            b.suffixText
          )
        );

      const finalParams = (
        dynamicParams.length > 0
          ? dynamicParams
          : visibleStaticParams.length > 0
          ? visibleStaticParams
          : baseFallbackParams
      ).slice(0, MAX_IMPORTED_PARAMS);

      const finalCos = (
        dynamicCos.length > 0
          ? dynamicCos
          : staticCoRefOrder.length > 0
          ? staticCoRefOrder
          : Array.from(coMap.values()).map(
              ({ rawText: _rt, rawFunctionText: _rf, namePriority: _np, funcPriority: _fp, ...co }) => ({
                ...co,
                name: cleanEtsDynamicText(co.name),
                functionText: cleanEtsDynamicText(co.functionText),
              })
            )
      ).slice(0, MAX_IMPORTED_COS);

      const effectiveParamMemRefs: KnxParameterMemoryRef[] =
        dynamicParamMemoryRefs.length > 0
          ? dynamicParamMemoryRefs
          : staticRefOrder
              .filter((r) => r.memorySpec)
              .map((r) => ({ ...r.memorySpec!, paramId: r.param.id }));

      const comObjectSpecs: KnxComObjectMemorySpec[] = finalCos.map((co) => {
        const sizeMatch = co.objectSize.match(/(\d+)\s*(Bit|Byte)/i);
        const bits = sizeMatch
          ? sizeMatch[2].toLowerCase() === 'byte'
            ? Number(sizeMatch[1]) * 8
            : Number(sizeMatch[1])
          : 1;
        const flagsByte =
          (co.flags.C ? 0x04 : 0) |
          (co.flags.R ? 0x08 : 0) |
          (co.flags.W ? 0x10 : 0) |
          (co.flags.T ? 0x40 : 0) |
          (co.flags.U ? 0x80 : 0) |
          0x01;
        return {
          number: co.number,
          objectSizeBits: bits,
          priority: 1,
          flagsByte,
        };
      });

      const hasMemLayout =
        segments.length > 0 ||
        Boolean(addressTableSpec) ||
        Boolean(associationTableSpec) ||
        effectiveParamMemRefs.length > 0;

      const memoryMap: KnxMemoryMap | undefined = hasMemLayout
        ? {
            maskVersion: app.attrs['MaskVersion'],
            applicationId: appId,
            applicationNumber: app.attrs['ApplicationNumber']
              ? Number(app.attrs['ApplicationNumber'])
              : undefined,
            applicationVersion: app.attrs['ApplicationVersion']
              ? Number(app.attrs['ApplicationVersion'])
              : undefined,
            manufacturerCode: manufacturerId
              ? Number.parseInt(manufacturerId.replace(/^M-/i, ''), 16)
              : undefined,
            segments,
            addressTable: addressTableSpec,
            associationTable: associationTableSpec,
            comObjectTable: comObjectTableSpec,
            comObjectSpecs,
            parameterRefs: effectiveParamMemRefs,
            loadProcedures,
          }
        : undefined;

      appPrograms.set(appId, {
        name: cleanEtsDynamicText(trAttr(translations, appId, 'Name', app.attrs['Name'] || appId, appDefaultPrio)),
        comObjects: finalCos,
        parameters: finalParams,
        memoryMap,
      });
    }
  }

  // Index <CatalogItem> entries by ProductRefId and Hardware2ProgramRefId so German Catalog.xml titles enrich Hardware products
  const catalogByProductRef = new Map<string, { name: string; desc: string }>();
  const catalogByH2pRef = new Map<string, { name: string; desc: string }>();
  for (const { doc } of parsedDocs) {
    for (const ci of findAllTags(doc, 'CatalogItem')) {
      const ciId = ci.attrs['Id'];
      const ciDefaultPrio = ci.attrs['DefaultLanguage']
        ? languagePriority(ci.attrs['DefaultLanguage'])
        : globalDefaultPrio;
      const ciName = cleanEtsDynamicText(
        trAttr(translations, ciId, 'Name', ci.attrs['Name'], ciDefaultPrio)
      );
      const ciDesc = cleanEtsDynamicText(
        trAttr(translations, ciId, 'VisibleDescription', ci.attrs['VisibleDescription'], ciDefaultPrio)
      );
      if (ciName && ci.attrs['ProductRefId']) {
        catalogByProductRef.set(ci.attrs['ProductRefId'], { name: ciName, desc: ciDesc });
      }
      if (ciName && ci.attrs['Hardware2ProgramRefId']) {
        catalogByH2pRef.set(ci.attrs['Hardware2ProgramRefId'], { name: ciName, desc: ciDesc });
      }
    }
  }

  // Match each <Product> to its enclosing <Hardware>'s <Hardware2Program> -> <ApplicationProgramRef>
  const items: CatalogItem[] = [];
  const defaultApp = Array.from(appPrograms.values())[0];

  for (const { doc } of parsedDocs) {
    const hwNodes = findAllTags(doc, 'Hardware').filter((hw) =>
      hw.children.some((ch) => ch.tag === 'Products' || ch.tag === 'Hardware2Programs')
    );

    if (hwNodes.length > 0) {
      for (const hw of hwNodes) {
        // Resolve the matching ApplicationProgram specifically for THIS <Hardware>
        let matchedApp: typeof defaultApp | undefined;
        let matchedH2pId = '';
        const h2pNodes = findAllTags(hw, 'Hardware2Program');
        for (const h2p of h2pNodes) {
          const appRefNodes = findAllTags(h2p, 'ApplicationProgramRef');
          for (const appRefNode of appRefNodes) {
            const foundApp = appRefNode.attrs['RefId']
              ? appPrograms.get(appRefNode.attrs['RefId'])
              : undefined;
            if (foundApp) {
              matchedApp = foundApp;
              matchedH2pId = h2p.attrs['Id'] || matchedH2pId;
            }
          }
          if (matchedApp && (h2p.attrs['MediumTypes'] || '').includes('MT-0')) {
            break;
          }
        }
        if (!matchedApp) matchedApp = defaultApp;

        for (const prod of findAllTags(hw, 'Product')) {
          const prodId = prod.attrs['Id'];
          const catEntry =
            (prodId ? catalogByProductRef.get(prodId) : undefined) ??
            (matchedH2pId ? catalogByH2pRef.get(matchedH2pId) : undefined);
          const rawName = prod.attrs['Text'] || prod.attrs['Name'];
          const translatedProdName = cleanEtsDynamicText(
            trAttr(translations, prodId, 'Text', rawName, globalDefaultPrio)
          );
          const name =
            catEntry?.name && (!translatedProdName || catEntry.name.length > translatedProdName.length)
              ? catEntry.name
              : translatedProdName || catEntry?.name || '';
          if (!name) continue;
          const orderNum = prod.attrs['OrderNumber'] || prodId || 'KNXPROD';
          const rawDesc =
            prod.attrs['VisibleDescription'] || prod.attrs['Description'] || catEntry?.desc || name;
          const desc = cleanEtsDynamicText(
            trAttr(translations, prodId, 'VisibleDescription', rawDesc, globalDefaultPrio)
          );

          items.push({
            id: `IMP-${orderNum}-${items.length + 1}`,
            manufacturer,
            name,
            orderNumber: orderNum,
            category: guessCategory(name, desc),
            medium: 'TP',
            description: desc,
            defaultComObjects: matchedApp?.comObjects ?? [],
            defaultParameters: matchedApp?.parameters ?? [],
            memoryMap: matchedApp?.memoryMap,
          });
        }
      }
    } else {
      // Fallback if <Product> appears outside a <Hardware> node
      for (const prod of findAllTags(doc, 'Product')) {
        const prodId = prod.attrs['Id'];
        const name = trAttr(
          translations,
          prodId,
          'Text',
          prod.attrs['Text'] || prod.attrs['Name']
        );
        if (!name) continue;
        const orderNum = prod.attrs['OrderNumber'] || prodId || 'KNXPROD';
        const desc = trAttr(
          translations,
          prodId,
          'VisibleDescription',
          prod.attrs['VisibleDescription'] || prod.attrs['Description'] || name
        );

        items.push({
          id: `IMP-${orderNum}-${items.length + 1}`,
          manufacturer,
          name,
          orderNumber: orderNum,
          category: guessCategory(name, desc),
          medium: 'TP',
          description: desc,
          defaultComObjects: defaultApp?.comObjects ?? [],
          defaultParameters: defaultApp?.parameters ?? [],
          memoryMap: defaultApp?.memoryMap,
        });
      }
    }
  }

  // Fallback if XML only had ApplicationProgram without <Product> wrapper
  if (items.length === 0 && defaultApp) {
    items.push({
      id: `IMP-APP-${Date.now().toString(36)}`,
      manufacturer,
      name: defaultApp.name || fallbackFileName.replace(/\.(knxprod|xml)$/i, ''),
      orderNumber: fallbackFileName.replace(/\.(knxprod|xml)$/i, ''),
      category: guessCategory(defaultApp.name, ''),
      medium: 'TP',
      description: `Aus ${fallbackFileName} importiertes Applikationsprogramm`,
      defaultComObjects: defaultApp.comObjects,
      defaultParameters: defaultApp.parameters,
      memoryMap: defaultApp.memoryMap,
    });
  }

  if (items.length === 0) {
    warnings.push(
      'Keine Produkt- oder Applikationsdefinitionen im XML gefunden. Prüfe, ob das .knxprod unverschlüsselte XMLs enthält.'
    );
  }

  return {
    manufacturer,
    items,
    xmlFilesRead: fileNames,
    warnings,
  };
}

/**
 * Creates a realistic sample MDT `.knxprod` ZIP archive in memory so users can test
 * real `.knxprod` catalog parsing (Hardware + ApplicationProgram + ParameterTypes + ComObjects).
 */
export async function createSampleMdtKnxprodBytes(): Promise<Uint8Array> {
  const zip = new JSZip();

  const hardwareXml = `<?xml version="1.0" encoding="utf-8"?>
<KNX xmlns="http://knx.org/xml/project/21">
  <ManufacturerData>
    <Manufacturer RefId="M-0083">
      <Hardware>
        <Hardware Id="M-0083_H-AKS0816" Name="AKS-0816.03" SerialNumber="AKS0816" VersionNumber="3">
          <Products>
            <Product Id="M-0083_H-AKS0816-P-AKS0816.03" Text="MDT Schaltaktor AKS-0816.03 (16A, Strommessung)" OrderNumber="AKS-0816.03" VisibleDescription="8-fach Schaltaktor 16A mit integrierter Strommessung und Handbedienung" />
            <Product Id="M-0083_H-AKK0816-P-AKK0816.03" Text="MDT Kompakt-Schaltaktor AKK-0816.03 (8-fach)" OrderNumber="AKK-0816.03" VisibleDescription="8-fach Kompakt-Schaltaktor 16A, 4TE, Treppenlicht &amp; Logik" />
          </Products>
          <Hardware2Programs>
            <Hardware2Program Id="M-0083_H-AKS0816-HP-30">
              <ApplicationProgramRef RefId="M-0083_A-0030-31-1A2B" />
            </Hardware2Program>
          </Hardware2Programs>
        </Hardware>
      </Hardware>
    </Manufacturer>
  </ManufacturerData>
</KNX>`;

  const appXml = `<?xml version="1.0" encoding="utf-8"?>
<KNX xmlns="http://knx.org/xml/project/21">
  <ManufacturerData>
    <Manufacturer RefId="M-0083">
      <ApplicationPrograms>
        <ApplicationProgram Id="M-0083_A-0030-31-1A2B" Name="MDT Schaltaktor 8/16-fach v3.1" ApplicationNumber="48" ApplicationVersion="49">
          <Static>
            <ParameterTypes>
              <ParameterType Id="PT-OPMODE" Name="Betriebsart">
                <TypeRestriction Base="Value" SizeInBit="8">
                  <Enumeration Value="0" Text="Schließer (Normalbetrieb)" />
                  <Enumeration Value="1" Text="Öffner" />
                  <Enumeration Value="2" Text="Treppenlichtfunktion" />
                </TypeRestriction>
              </ParameterType>
              <ParameterType Id="PT-DELAY" Name="Verzögerungszeit">
                <TypeNumber SizeInBit="16" Type="unsignedInt" minInclusive="0" maxInclusive="3600" />
              </ParameterType>
              <ParameterType Id="PT-RECOVERY" Name="Buswiederkehr">
                <TypeRestriction Base="Value" SizeInBit="8">
                  <Enumeration Value="0" Text="Ausschalten" />
                  <Enumeration Value="1" Text="Einschalten" />
                  <Enumeration Value="2" Text="Zustand wie vor Ausfall" />
                </TypeRestriction>
              </ParameterType>
            </ParameterTypes>
            <Parameters>
              <Parameter Id="P-1" Name="KanalA_Betriebsart" ParameterType="PT-OPMODE" Text="Kanal A: Betriebsart" Value="0" />
              <Parameter Id="P-2" Name="KanalA_Nachlauf" ParameterType="PT-DELAY" Text="Kanal A: Nachlaufzeit (s)" Value="120" />
              <Parameter Id="P-3" Name="KanalA_Buswiederkehr" ParameterType="PT-RECOVERY" Text="Verhalten bei Busspannungswiederkehr" Value="2" />
            </Parameters>
            <ComObjectTable>
              <ComObject Id="O-0" Name="KanalA_Schalten" Text="Kanal A: Schalten" FunctionText="Ein / Aus" Number="0" ObjectSize="1 Bit" DatapointType="DPST-1-1" CommunicationFlag="Enabled" ReadFlag="Disabled" WriteFlag="Enabled" TransmitFlag="Disabled" UpdateFlag="Disabled" />
              <ComObject Id="O-1" Name="KanalA_Status" Text="Kanal A: Status" FunctionText="Rückmeldung" Number="1" ObjectSize="1 Bit" DatapointType="DPST-1-1" CommunicationFlag="Enabled" ReadFlag="Enabled" WriteFlag="Disabled" TransmitFlag="Enabled" UpdateFlag="Disabled" />
              <ComObject Id="O-2" Name="KanalA_Strom" Text="Kanal A: Strommessung (mA)" FunctionText="Wirkleistung / Strom" Number="2" ObjectSize="4 Byte" DatapointType="DPST-14-56" CommunicationFlag="Enabled" ReadFlag="Enabled" WriteFlag="Disabled" TransmitFlag="Enabled" UpdateFlag="Disabled" />
            </ComObjectTable>
          </Static>
        </ApplicationProgram>
      </ApplicationPrograms>
    </Manufacturer>
  </ManufacturerData>
</KNX>`;

  zip.file('M-0083/Hardware.xml', hardwareXml);
  zip.file('M-0083/M-0083_A-0030-31-1A2B.xml', appXml);

  return zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });
}

/**
 * Creates a realistic unencrypted OpenKNX (`M-00FA`, `MV-07B0`) `.knxprod` archive matching
 * `OpenKNXproducer` XML output with full RelativeSegment, AddressTable, AssociationTable,
 * ComObjectTable, LoadProcedures, Parameter Memory offsets, and `<Dynamic>` conditions.
 */
export async function createSampleOpenKnxSensorBytes(): Promise<Uint8Array> {
  const zip = new JSZip();

  const hardwareXml = `<?xml version="1.0" encoding="utf-8"?>
<KNX xmlns="http://knx.org/xml/project/21">
  <ManufacturerData>
    <Manufacturer RefId="M-00FA">
      <Hardware>
        <Hardware Id="M-00FA_H-OAMPM01" Name="OpenKNX Presence &amp; Sensor Modul (RP2040)" SerialNumber="OKNX-PM01" VersionNumber="1">
          <Products>
            <Product Id="M-00FA_H-OAMPM01-P-1" Text="OpenKNX Präsenz- &amp; Sensormodul (OAM-PresenceModule · OFM)" OrderNumber="OAM-PM-v1" VisibleDescription="Unverschlüsseltes OpenKNXproducer-Gerät mit RelativeSegment-Speicherabbild und OFM-FileTransferModule (Objekt 159)" />
          </Products>
          <Hardware2Programs>
            <Hardware2Program Id="M-00FA_H-OAMPM01-HP-1" MediumTypes="MT-0">
              <ApplicationProgramRef RefId="M-00FA_A-0001-10-0001" />
            </Hardware2Program>
          </Hardware2Programs>
        </Hardware>
      </Hardware>
    </Manufacturer>
  </ManufacturerData>
</KNX>`;

  const appXml = `<?xml version="1.0" encoding="utf-8"?>
<KNX xmlns="http://knx.org/xml/project/21">
  <ManufacturerData>
    <Manufacturer RefId="M-00FA">
      <ApplicationPrograms>
        <ApplicationProgram Id="M-00FA_A-0001-10-0001" Name="OpenKNX Präsenz &amp; Sensorik v1.0" MaskVersion="MV-07B0" ApplicationNumber="1" ApplicationVersion="16">
          <Static>
            <Code>
              <RelativeSegment Id="M-00FA_RS-04-00000" Name="Parameters" Offset="16384" Size="64" LoadStateMachine="4" />
            </Code>
            <ParameterTypes>
              <ParameterType Id="PT-HEARTBEAT" Name="Lebenszeichen">
                <TypeNumber SizeInBit="16" Type="unsignedInt" minInclusive="0" maxInclusive="3600" />
              </ParameterType>
              <ParameterType Id="PT-MODE" Name="Kanalbetriebsart">
                <TypeRestriction Base="Value" SizeInBit="8">
                  <Enumeration Value="0" Text="Deaktiviert" />
                  <Enumeration Value="1" Text="Präsenzmelder (HF/PIR)" />
                  <Enumeration Value="2" Text="Präsenz + Konstantlicht" />
                </TypeRestriction>
              </ParameterType>
              <ParameterType Id="PT-DELAY" Name="Nachlaufzeit">
                <TypeNumber SizeInBit="16" Type="unsignedInt" minInclusive="1" maxInclusive="1800" />
              </ParameterType>
              <ParameterType Id="PT-LUX" Name="SchwellwertLux">
                <TypeNumber SizeInBit="16" Type="unsignedInt" minInclusive="10" maxInclusive="2000" />
              </ParameterType>
            </ParameterTypes>
            <Parameters>
              <Parameter Id="P-OKNX-1" Name="HeartbeatSec" ParameterType="PT-HEARTBEAT" Text="In-Betrieb-Telegramm Zyklus (s)" Value="300">
                <Memory CodeSegment="M-00FA_RS-04-00000" Offset="44" BitOffset="0" />
              </Parameter>
              <Parameter Id="P-OKNX-2" Name="KanalModus" ParameterType="PT-MODE" Text="Kanal 1 · Betriebsart" Value="1">
                <Memory CodeSegment="M-00FA_RS-04-00000" Offset="46" BitOffset="0" />
              </Parameter>
              <Parameter Id="P-OKNX-3" Name="NachlaufSec" ParameterType="PT-DELAY" Text="Kanal 1 · Nachlaufzeit (s)" Value="60">
                <Memory CodeSegment="M-00FA_RS-04-00000" Offset="47" BitOffset="0" />
              </Parameter>
              <Parameter Id="P-OKNX-4" Name="LuxSchwelle" ParameterType="PT-LUX" Text="Kanal 1 · Helligkeitsschwelle (Lux)" Value="350">
                <Memory CodeSegment="M-00FA_RS-04-00000" Offset="49" BitOffset="0" />
              </Parameter>
            </Parameters>
            <ParameterRefs>
              <ParameterRef Id="PR-OKNX-1" RefId="P-OKNX-1" />
              <ParameterRef Id="PR-OKNX-2" RefId="P-OKNX-2" />
              <ParameterRef Id="PR-OKNX-3" RefId="P-OKNX-3" />
              <ParameterRef Id="PR-OKNX-4" RefId="P-OKNX-4" />
            </ParameterRefs>
            <AddressTable CodeSegment="M-00FA_RS-04-00000" Offset="0" MaxEntries="8" />
            <AssociationTable CodeSegment="M-00FA_RS-04-00000" Offset="18" MaxEntries="6" />
            <ComObjectTable CodeSegment="M-00FA_RS-04-00000" Offset="52" MaxEntries="4">
              <ComObject Id="CO-OKNX-0" Name="Heartbeat" Text="Allgemein: Lebenszeichen (In Betrieb)" FunctionText="Zyklisch 1 Bit" Number="0" ObjectSize="1 Bit" DatapointType="DPST-1-1" CommunicationFlag="Enabled" ReadFlag="Enabled" WriteFlag="Disabled" TransmitFlag="Enabled" UpdateFlag="Disabled" />
              <ComObject Id="CO-OKNX-1" Name="PresenceOut" Text="Kanal 1: Präsenz Ausgang" FunctionText="Schalten bei Präsenz" Number="1" ObjectSize="1 Bit" DatapointType="DPST-1-1" CommunicationFlag="Enabled" ReadFlag="Enabled" WriteFlag="Disabled" TransmitFlag="Enabled" UpdateFlag="Disabled" />
              <ComObject Id="CO-OKNX-2" Name="BrightnessLux" Text="Sensor: Helligkeit (Lux)" FunctionText="Messwert 2 Byte" Number="2" ObjectSize="2 Byte" DatapointType="DPST-9-4" CommunicationFlag="Enabled" ReadFlag="Enabled" WriteFlag="Disabled" TransmitFlag="Enabled" UpdateFlag="Disabled" />
            </ComObjectTable>
            <ComObjectRefs>
              <ComObjectRef Id="COR-OKNX-0" RefId="CO-OKNX-0" />
              <ComObjectRef Id="COR-OKNX-1" RefId="CO-OKNX-1" />
              <ComObjectRef Id="COR-OKNX-2" RefId="CO-OKNX-2" />
            </ComObjectRefs>
            <LoadProcedures>
              <LoadProcedure>
                <LdCtrlUnload LsmIdx="4" />
                <LdCtrlRelSegment LsmIdx="4" Size="64" />
                <LdCtrlWriteRelMem LsmIdx="4" Offset="0" Size="64" />
                <LdCtrlLoadCompleted LsmIdx="4" />
                <LdCtrlRestart />
              </LoadProcedure>
            </LoadProcedures>
          </Static>
          <Dynamic>
            <Channel Id="CH-OKNX-BASE" Text="Allgemein &amp; OFM">
              <ParameterBlock Id="PB-OKNX-BASE" Text="Basis-Diagnose">
                <ParameterRefRef RefId="PR-OKNX-1" />
                <ComObjectRefRef RefId="COR-OKNX-0" />
                <ComObjectRefRef RefId="COR-OKNX-2" />
              </ParameterBlock>
            </Channel>
            <Channel Id="CH-OKNX-PM" Text="Präsenz- &amp; Lichtkanal">
              <ParameterBlock Id="PB-OKNX-PM" Text="Kanal 1">
                <ParameterRefRef RefId="PR-OKNX-2" />
                <choose ParamRefId="PR-OKNX-2">
                  <when test="1 2">
                    <ParameterRefRef RefId="PR-OKNX-3" />
                    <ParameterRefRef RefId="PR-OKNX-4" />
                    <ComObjectRefRef RefId="COR-OKNX-1" />
                  </when>
                </choose>
              </ParameterBlock>
            </Channel>
          </Dynamic>
        </ApplicationProgram>
      </ApplicationPrograms>
    </Manufacturer>
  </ManufacturerData>
</KNX>`;

  zip.file('M-00FA/Hardware.xml', hardwareXml);
  zip.file('M-00FA/M-00FA_A-0001-10-0001.xml', appXml);

  return zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });
}
