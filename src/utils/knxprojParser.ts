import JSZip from 'jszip';
import {
  BuildingSpace,
  ComObject,
  GroupAddress,
  GroupRange,
  KnxArea,
  KnxDevice,
  KnxLine,
  KnxProject,
  KnxprojImportDiagnostics,
} from '../types/knx';
import { normalizeDptFromEts, uint16ToGroupAddress } from './knxDpt';

export interface XmlNode {
  tag: string;
  attrs: Record<string, string>;
  children: XmlNode[];
  text: string;
}

function unescapeXml(str: string): string {
  return str
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&');
}

function escapeXml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

/**
 * Pure, dependency-free, quote-aware XML parser that runs identically in Browser and Node.js.
 * Handles large .knxprod files and '>' characters inside quoted attribute values (e.g. test=">2").
 */
export function parseXmlString(xml: string): XmlNode {
  const root: XmlNode = { tag: '__root__', attrs: {}, children: [], text: '' };
  const stack: XmlNode[] = [root];

  const src = xml.charCodeAt(0) === 0xfeff ? xml.slice(1) : xml;
  const len = src.length;
  let pos = 0;

  while (pos < len) {
    const lt = src.indexOf('<', pos);
    if (lt === -1) {
      const trailing = src.slice(pos).trim();
      if (trailing && stack.length > 0) {
        stack[stack.length - 1].text += unescapeXml(trailing);
      }
      break;
    }

    if (lt > pos) {
      const textBetween = src.slice(pos, lt).trim();
      if (textBetween && stack.length > 0) {
        stack[stack.length - 1].text += unescapeXml(textBetween);
      }
    }

    // Processing instruction <?...?>
    if (src.startsWith('<?', lt)) {
      const endPi = src.indexOf('?>', lt + 2);
      pos = endPi === -1 ? len : endPi + 2;
      continue;
    }

    // Comment <!--...-->
    if (src.startsWith('<!--', lt)) {
      const endComment = src.indexOf('-->', lt + 4);
      pos = endComment === -1 ? len : endComment + 3;
      continue;
    }

    // CDATA <![CDATA[...]]>
    if (src.startsWith('<![CDATA[', lt)) {
      const endCdata = src.indexOf(']]>', lt + 9);
      const cdataText = endCdata === -1 ? src.slice(lt + 9) : src.slice(lt + 9, endCdata);
      if (cdataText && stack.length > 0) {
        stack[stack.length - 1].text += cdataText;
      }
      pos = endCdata === -1 ? len : endCdata + 3;
      continue;
    }

    // DOCTYPE or other declaration <!...>
    if (src.startsWith('<!', lt)) {
      const endDecl = src.indexOf('>', lt + 2);
      pos = endDecl === -1 ? len : endDecl + 1;
      continue;
    }

    // Scan tag until unquoted '>'
    let cursor = lt + 1;
    let quoteChar: string | null = null;
    while (cursor < len) {
      const ch = src[cursor];
      if (quoteChar) {
        if (ch === quoteChar) quoteChar = null;
      } else if (ch === '"' || ch === "'") {
        quoteChar = ch;
      } else if (ch === '>') {
        break;
      }
      cursor++;
    }

    if (cursor >= len) break;

    let rawTag = src.slice(lt + 1, cursor).trim();
    pos = cursor + 1;
    if (!rawTag) continue;

    if (rawTag.startsWith('/')) {
      const closeTag = rawTag.slice(1).trim().split(/\s+/)[0];
      for (let i = stack.length - 1; i >= 1; i--) {
        if (stack[i].tag === closeTag) {
          stack.length = i;
          break;
        }
      }
      continue;
    }

    let isSelfClosing = false;
    if (rawTag.endsWith('/')) {
      isSelfClosing = true;
      rawTag = rawTag.slice(0, -1).trimEnd();
    }

    const spaceIdx = rawTag.search(/\s/);
    const tagName = spaceIdx === -1 ? rawTag : rawTag.slice(0, spaceIdx);
    const rawAttrs = spaceIdx === -1 ? '' : rawTag.slice(spaceIdx + 1);

    const attrs: Record<string, string> = {};
    if (rawAttrs) {
      const attrRegex = /([^\s=]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
      let attrMatch: RegExpExecArray | null;
      while ((attrMatch = attrRegex.exec(rawAttrs)) !== null) {
        attrs[attrMatch[1]] = unescapeXml(attrMatch[2] ?? attrMatch[3] ?? '');
      }
    }

    const node: XmlNode = { tag: tagName, attrs, children: [], text: '' };
    stack[stack.length - 1].children.push(node);

    if (!isSelfClosing) {
      stack.push(node);
    }
  }

  return root.children[0] ?? root;
}

function findAll(node: XmlNode, tagName: string): XmlNode[] {
  const result: XmlNode[] = [];
  if (node.tag === tagName) {
    result.push(node);
  }
  for (const child of node.children) {
    result.push(...findAll(child, tagName));
  }
  return result;
}

function findFirst(node: XmlNode, tagName: string): XmlNode | undefined {
  if (node.tag === tagName) return node;
  for (const child of node.children) {
    const found = findFirst(child, tagName);
    if (found) return found;
  }
  return undefined;
}

function parseGroupAddressAttr(raw?: string): { main: number; middle: number; sub: number; address: string } {
  const trimmed = (raw ?? '').trim();
  const slashMatch = trimmed.match(/^(\d{1,2})\/(\d{1,2})\/(\d{1,3})$/);
  if (slashMatch) {
    const main = Number(slashMatch[1]);
    const middle = Number(slashMatch[2]);
    const sub = Number(slashMatch[3]);
    return { main, middle, sub, address: `${main}/${middle}/${sub}` };
  }
  const twoLevelMatch = trimmed.match(/^(\d{1,2})\/(\d{1,4})$/);
  if (twoLevelMatch) {
    const main = Number(twoLevelMatch[1]);
    const combined = Number(twoLevelMatch[2]);
    const middle = (combined >> 8) & 0x07;
    const sub = combined & 0xff;
    return { main, middle, sub, address: `${main}/${middle}/${sub}` };
  }
  const numeric = Number(trimmed);
  return uint16ToGroupAddress(Number.isFinite(numeric) ? numeric : 0);
}

function normalizeEtsObjectSize(rawSize?: string, fallbackDpt?: string): string {
  if (rawSize) {
    const m = rawSize.trim().match(/^(\d+)\s*(Bit|Byte)s?$/i);
    if (m) {
      return `${m[1]} ${m[2].toLowerCase() === 'bit' ? 'Bit' : 'Byte'}`;
    }
  }
  if (fallbackDpt) {
    if (fallbackDpt.startsWith('1.')) return '1 Bit';
    if (fallbackDpt.startsWith('3.')) return '4 Bit';
    if (fallbackDpt.startsWith('9.')) return '2 Byte';
    if (fallbackDpt.startsWith('14.')) return '4 Byte';
    if (fallbackDpt.startsWith('16.')) return '14 Byte';
  }
  return '1 Byte';
}

export interface ParsedKnxprojResult {
  project: KnxProject;
  diagnostics: KnxprojImportDiagnostics;
}

/**
 * Parses a real ETS4 / ETS5 / ETS6 `.knxproj` ZIP buffer or plain ETS XML export.
 */
export async function parseKnxprojBuffer(
  buffer: ArrayBuffer | Uint8Array,
  fileName = 'project.knxproj'
): Promise<ParsedKnxprojResult> {
  // Check if plain XML file
  const bytes = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);
  const headText = new TextDecoder().decode(bytes.slice(0, 64)).trimStart();
  if (headText.startsWith('<?xml') || headText.startsWith('<KNX')) {
    const xmlStr = new TextDecoder().decode(bytes);
    return parseEtsXmlStrings(
      { '0.xml': xmlStr },
      fileName.replace(/\.(xml|knxproj)$/i, ''),
      'xml'
    );
  }

  let zip: JSZip;
  try {
    zip = await JSZip.loadAsync(bytes);
  } catch {
    throw new Error(
      'Die Datei ist kein gültiges .knxproj ZIP-Archiv oder ETS XML. Bitte eine unverschlüsselte ETS5/ETS6-Projektdatei auswählen.'
    );
  }

  const fileNames = Object.keys(zip.files).filter((name) => !zip.files[name].dir);
  if (fileNames.length === 0) {
    throw new Error('Das .knxproj Archiv enthält keine Dateien.');
  }

  // Detect ETS password protection (ETS5/6 encrypts project data into P-XXXX.zip with AES)
  const encryptedInnerZip = fileNames.find((f) => /^P-[^/]+\.zip$/i.test(f));
  if (encryptedInnerZip && !fileNames.some((f) => /\/0\.xml$/i.test(f))) {
    throw new Error(
      `Passwortgeschütztes ETS-Projekt erkannt (${encryptedInnerZip}). Bitte entferne in ETS6 vor dem Export das Projektpasswort, damit die XML-Daten frei lesbar sind.`
    );
  }

  const xmlContents: Record<string, string> = {};
  for (const name of fileNames) {
    if (name.toLowerCase().endsWith('.xml')) {
      try {
        xmlContents[name] = await zip.files[name].async('string');
      } catch {
        // Ignore unreadable binary/encrypted entries
      }
    }
  }

  if (Object.keys(xmlContents).length === 0) {
    throw new Error('Keine XML-Projektdateien im .knxproj Archiv gefunden.');
  }

  return parseEtsXmlStrings(xmlContents, fileName.replace(/\.knxproj$/i, ''), 'knxproj');
}

export function parseEtsXmlStrings(
  xmlFiles: Record<string, string>,
  fallbackName: string,
  sourceFormat: 'knxproj' | 'xml'
): ParsedKnxprojResult {
  const warnings: string[] = [];
  const fileNames = Object.keys(xmlFiles);

  // Locate project.xml and 0.xml
  const projectXmlPath = fileNames.find((f) => /(^|\/)project\.xml$/i.test(f));
  const zeroXmlPath =
    fileNames.find((f) => /(^|\/)0\.xml$/i.test(f)) ??
    fileNames.find((f) => /P-[^/]+\/.*\.xml$/i.test(f)) ??
    fileNames[0];

  if (!zeroXmlPath) {
    throw new Error('Keine ETS-Topologiedatei (0.xml) im Projekt gefunden.');
  }

  const zeroDoc = parseXmlString(xmlFiles[zeroXmlPath]);
  const projectXmlDoc = projectXmlPath ? parseXmlString(xmlFiles[projectXmlPath]) : undefined;

  // Schema version from <KNX xmlns="http://knx.org/xml/project/21">
  const knxRoot = findFirst(zeroDoc, 'KNX') ?? zeroDoc;
  const xmlns = knxRoot.attrs['xmlns'] ?? '';
  const schemaMatch = xmlns.match(/project\/(\d+)/);
  const schemaNum = schemaMatch ? schemaMatch[1] : '21';
  const knxFormatMap: Record<string, string> = {
    '11': 'KNX XML v11',
    '12': 'KNX XML v12',
    '13': 'KNX XML v13',
    '14': 'KNX XML v14',
    '20': 'KNX XML v20',
    '21': 'KNX XML v21',
    '22': 'KNX XML v22',
  };
  const etsSchemaVersion = knxFormatMap[schemaNum] ?? `KNX XML v${schemaNum}`;

  const projectNode =
    (projectXmlDoc ? findFirst(projectXmlDoc, 'Project') : undefined) ??
    findFirst(zeroDoc, 'Project');
  const projectInfoNode =
    (projectXmlDoc ? findFirst(projectXmlDoc, 'ProjectInformation') : undefined) ??
    findFirst(zeroDoc, 'ProjectInformation');

  const projectGuid = projectNode?.attrs['Id'] ?? `P-${Date.now().toString(16).toUpperCase()}`;
  const projectName = projectInfoNode?.attrs['Name'] || fallbackName || 'Importiertes ETS-Projekt';
  const projectNumber = projectInfoNode?.attrs['Code'] || projectInfoNode?.attrs['ProjectNumber'] || 'ETS-IMP';
  const comment = projectInfoNode?.attrs['Comment'] || '';
  const lastModified =
    projectInfoNode?.attrs['LastModified']?.slice(0, 10) || new Date().toISOString().slice(0, 10);
  const groupAddressStyle =
    projectInfoNode?.attrs['GroupAddressStyle'] === 'TwoLevel' ? 'TwoLevel' : 'ThreeLevel';

  // 1. Parse GroupAddresses & GroupRanges (supports 3-level, 2-level, or nested free GroupRanges)
  const groupRanges: GroupRange[] = [];
  const groupAddresses: GroupAddress[] = [];
  const seenGaIds = new Set<string>();
  const gaContainer = findFirst(zeroDoc, 'GroupAddresses');

  const pushGroupAddressNode = (gaNode: XmlNode) => {
    const decoded = parseGroupAddressAttr(gaNode.attrs['Address']);
    const id = gaNode.attrs['Id'] || `GA-${decoded.address}`;
    if (seenGaIds.has(id)) return;
    seenGaIds.add(id);
    groupAddresses.push({
      id,
      main: decoded.main,
      middle: decoded.middle,
      sub: decoded.sub,
      address: decoded.address,
      name: gaNode.attrs['Name'] || `GA ${decoded.address}`,
      dpt: normalizeDptFromEts(gaNode.attrs['DatapointType']),
      description: gaNode.attrs['Description'] || '',
      central: gaNode.attrs['Central'] === 'true',
      unfiltered: gaNode.attrs['Unfiltered'] === 'true',
    });
  };

  const walkGroupRange = (rangeNode: XmlNode, depth: number, parentMain?: number) => {
    const rangeStart = Number(rangeNode.attrs['RangeStart'] ?? 0);
    const rangeEnd = Number(rangeNode.attrs['RangeEnd'] ?? rangeStart + (depth === 0 ? 2047 : 255));
    const mainNum = depth === 0 ? (rangeStart >> 11) & 0x1f : parentMain ?? ((rangeStart >> 11) & 0x1f);
    const midNum = (rangeStart >> 8) & 0x07;

    if (depth === 0) {
      groupRanges.push({
        id: rangeNode.attrs['Id'] || `GR-M-${mainNum}`,
        level: 'main',
        start: rangeStart,
        end: rangeEnd,
        mainNumber: mainNum,
        name: rangeNode.attrs['Name'] || `Hauptgruppe ${mainNum}`,
      });
    } else if (depth === 1) {
      groupRanges.push({
        id: rangeNode.attrs['Id'] || `GR-MID-${mainNum}-${midNum}`,
        level: 'middle',
        start: rangeStart,
        end: rangeEnd,
        mainNumber: mainNum,
        middleNumber: midNum,
        name: rangeNode.attrs['Name'] || `Mittelgruppe ${mainNum}/${midNum}`,
      });
    }

    for (const child of rangeNode.children) {
      if (child.tag === 'GroupRange') {
        walkGroupRange(child, depth + 1, mainNum);
      } else if (child.tag === 'GroupAddress') {
        pushGroupAddressNode(child);
      }
    }
  };

  if (gaContainer) {
    const mainRanges = gaContainer.children
      .filter((c) => c.tag === 'GroupRanges')
      .flatMap((gr) => gr.children.filter((c) => c.tag === 'GroupRange'));
    const directRanges = gaContainer.children.filter((c) => c.tag === 'GroupRange');
    const topRanges = mainRanges.length > 0 ? mainRanges : directRanges;

    for (const topRange of topRanges) {
      walkGroupRange(topRange, 0);
    }

    // Direct GroupAddresses directly inside GroupAddresses or GroupRanges
    for (const gaNode of findAll(gaContainer, 'GroupAddress')) {
      pushGroupAddressNode(gaNode);
    }
  }

  // Fallback if GroupAddresses are nested outside <GroupAddresses>
  if (groupAddresses.length === 0) {
    for (const gaNode of findAll(zeroDoc, 'GroupAddress')) {
      pushGroupAddressNode(gaNode);
    }
  }

  // Build GA lookup map resolving full IDs (P-05C3-0_GA-12), short ETS Links tokens (GA-12), and addresses ("1/0/1")
  const gaById = new Map<string, GroupAddress>();
  const gaIdLookup = new Map<string, string>();
  for (const ga of groupAddresses) {
    gaById.set(ga.id, ga);
    gaIdLookup.set(ga.id, ga.id);
  }
  for (const ga of groupAddresses) {
    const strippedProjectPrefix = ga.id.replace(/^P-[^_]+_/, '');
    if (strippedProjectPrefix !== ga.id && !gaIdLookup.has(strippedProjectPrefix)) {
      gaIdLookup.set(strippedProjectPrefix, ga.id);
    }
    const lastSegment = ga.id.split('_').pop();
    if (lastSegment && !gaIdLookup.has(lastSegment)) {
      gaIdLookup.set(lastSegment, ga.id);
    }
    if (!gaIdLookup.has(ga.address)) {
      gaIdLookup.set(ga.address, ga.id);
    }
  }
  const resolveGaRef = (rawToken: string): string => {
    const trimmed = rawToken.trim();
    if (!trimmed) return '';
    return gaIdLookup.get(trimmed) ?? gaIdLookup.get(trimmed.split('_').pop() ?? '') ?? trimmed;
  };

  // 2. Parse Locations / Spaces (Gebäudestruktur)
  const spaces: BuildingSpace[] = [];
  const deviceSpaceMap = new Map<string, string>();
  const locationsNode = findFirst(zeroDoc, 'Locations');

  function walkSpace(node: XmlNode, parentId: string | null) {
    if (node.tag === 'Space') {
      const spaceId = node.attrs['Id'] || `SP-${spaces.length + 1}`;
      const rawType = node.attrs['Type'] || 'Room';
      const mappedType: BuildingSpace['type'] =
        rawType === 'Building' ||
        rawType === 'BuildingPart' ||
        rawType === 'Floor' ||
        rawType === 'DistributionBoard'
          ? rawType
          : 'Room';

      spaces.push({
        id: spaceId,
        name: node.attrs['Name'] || 'Bereich',
        type: mappedType,
        parentId,
        number: node.attrs['Number'],
      });

      for (const child of node.children) {
        if (child.tag === 'Space') {
          walkSpace(child, spaceId);
        } else if (child.tag === 'DeviceInstanceRef') {
          const refId = child.attrs['RefId'];
          if (refId) deviceSpaceMap.set(refId, spaceId);
        }
      }
    } else {
      for (const child of node.children) {
        walkSpace(child, parentId);
      }
    }
  }

  if (locationsNode) {
    walkSpace(locationsNode, null);
  }

  // 2.5 Index bundled manufacturer/catalog XMLs inside the .knxproj archive (M-XXXX/*.xml)
  const productInfoById = new Map<string, { name?: string; orderNumber?: string; description?: string }>();
  const coBaseById = new Map<string, Record<string, string>>();
  const coRefById = new Map<string, Record<string, string>>();
  const paramBaseById = new Map<string, Record<string, string>>();
  const paramRefById = new Map<string, Record<string, string>>();
  const bundledMfgNames = new Map<string, string>();

  const walkMfgNode = (node: XmlNode) => {
    const id = node.attrs['Id'];
    if (node.tag === 'Manufacturer' && id && node.attrs['Name']) {
      bundledMfgNames.set(id, node.attrs['Name']);
    } else if (node.tag === 'Product' && id) {
      productInfoById.set(id, {
        name: node.attrs['Text'] || node.attrs['Name'],
        orderNumber: node.attrs['OrderNumber'],
        description: node.attrs['VisibleDescription'],
      });
    } else if (node.tag === 'ComObject' && id) {
      coBaseById.set(id, node.attrs);
    } else if (node.tag === 'ComObjectRef' && id) {
      coRefById.set(id, node.attrs);
    } else if (node.tag === 'Parameter' && id) {
      paramBaseById.set(id, node.attrs);
    } else if (node.tag === 'ParameterRef' && id) {
      paramRefById.set(id, node.attrs);
    }
    for (const ch of node.children) {
      walkMfgNode(ch);
    }
  };

  for (const path of fileNames) {
    if (path === zeroXmlPath || path === projectXmlPath) continue;
    if (/(^|\/)(M-[^/]+\/|knx_master\.xml$|Hardware\.xml$)/i.test(path)) {
      try {
        walkMfgNode(parseXmlString(xmlFiles[path]));
      } catch {
        // Ignore non-critical supplemental XML parse failures
      }
    }
  }

  // 3. Parse Topology (Areas, Lines, DeviceInstances)
  const areas: KnxArea[] = [];
  const lines: KnxLine[] = [];
  const devices: KnxDevice[] = [];
  let linksImported = 0;

  const topologyNode = findFirst(zeroDoc, 'Topology');
  if (topologyNode) {
    for (const areaNode of topologyNode.children.filter((c) => c.tag === 'Area')) {
      const areaAddr = Number(areaNode.attrs['Address'] ?? 1);
      const areaId = areaNode.attrs['Id'] || `A-${areaAddr}`;
      areas.push({
        id: areaId,
        address: areaAddr,
        name: areaNode.attrs['Name'] || `Bereich ${areaAddr}`,
      });

      for (const lineNode of areaNode.children.filter((c) => c.tag === 'Line')) {
        const lineAddr = Number(lineNode.attrs['Address'] ?? 1);
        const lineId = lineNode.attrs['Id'] || `L-${areaAddr}-${lineAddr}`;
        const mediumRef = lineNode.attrs['MediumTypeRefId'] ?? '';
        const medium: KnxLine['medium'] = mediumRef.includes('IP')
          ? 'IP'
          : mediumRef.includes('RF')
            ? 'RF'
            : 'TP';

        lines.push({
          id: lineId,
          address: lineAddr,
          name: lineNode.attrs['Name'] || `Linie ${areaAddr}.${lineAddr}`,
          medium,
          areaId,
        });

        for (const devNode of lineNode.children.filter((c) => c.tag === 'DeviceInstance')) {
          const devId = devNode.attrs['Id'] || `D-${devices.length + 1}`;
          const devAddr = Number(devNode.attrs['Address'] ?? devices.length + 1);
          const productRef = devNode.attrs['ProductRefId'] ?? '';
          const hwRef = devNode.attrs['Hardware2ProgramRefId'] ?? '';
          const manufacturerCode =
            productRef.match(/^(M-[0-9A-Fa-f]+)/)?.[1] ??
            hwRef.match(/^(M-[0-9A-Fa-f]+)/)?.[1];
          const manufacturerMap: Record<string, string> = {
            'M-0001': 'Siemens',
            'M-0002': 'ABB',
            'M-0004': 'Albrecht Jung',
            'M-0007': 'Busch-Jaeger',
            'M-0008': 'Gira',
            'M-0009': 'Berker',
            'M-000A': 'Hager',
            'M-000C': 'Merten',
            'M-0024': 'Schneider Electric',
            'M-0048': 'Theben',
            'M-0064': 'Elsner Elektronik',
            'M-006B': 'Zennio',
            'M-006C': 'Hager',
            'M-007C': 'Enertex Bayern',
            'M-0083': 'MDT technologies',
            'M-00C5': 'Weinzierl',
            'M-00C8': 'Zennio',
            'M-00FA': 'OpenKNX',
          };
          const bundledProduct = productInfoById.get(productRef);

          const comObjects: ComObject[] = [];
          const coRefNodes = findAll(devNode, 'ComObjectInstanceRef');
          coRefNodes.forEach((coNode, idx) => {
            const coRefId = coNode.attrs['RefId'] ?? '';
            const coRefDef = coRefId ? coRefById.get(coRefId) : undefined;
            const coBaseId = coRefDef?.['RefId'] ?? coRefId.replace(/_R-[^_]+$/, '');
            const coBaseDef = coBaseId ? coBaseById.get(coBaseId) : undefined;

            const linksAttr = coNode.attrs['Links'] ?? '';
            const gaIds: string[] = [];

            if (linksAttr.trim()) {
              for (const rawToken of linksAttr.trim().split(/\s+/)) {
                const resolvedId = resolveGaRef(rawToken);
                if (resolvedId && !gaIds.includes(resolvedId)) {
                  gaIds.push(resolvedId);
                  linksImported += 1;
                }
              }
            }

            // ETS4/5/6 Connectors -> Send / Receive
            const connectors = findFirst(coNode, 'Connectors');
            let sendingId: string | undefined;
            if (connectors) {
              for (const sendNode of connectors.children.filter((c) => c.tag === 'Send')) {
                const gaRef = sendNode.attrs['GroupAddressRefId'];
                if (gaRef) {
                  const resolvedId = resolveGaRef(gaRef);
                  if (resolvedId && !gaIds.includes(resolvedId)) {
                    gaIds.push(resolvedId);
                    linksImported += 1;
                  }
                  if (resolvedId) sendingId = resolvedId;
                }
              }
              for (const recvNode of connectors.children.filter((c) => c.tag === 'Receive')) {
                const gaRef = recvNode.attrs['GroupAddressRefId'];
                if (gaRef) {
                  const resolvedId = resolveGaRef(gaRef);
                  if (resolvedId && !gaIds.includes(resolvedId)) {
                    gaIds.push(resolvedId);
                    linksImported += 1;
                  }
                }
              }
            }

            const firstLinkedGa = gaIds.length > 0 ? gaById.get(gaIds[0]) : undefined;
            const rawDpt =
              coNode.attrs['DatapointType'] ||
              coRefDef?.['DatapointType'] ||
              coBaseDef?.['DatapointType'];
            const dpt = rawDpt ? normalizeDptFromEts(rawDpt) : firstLinkedGa?.dpt ?? '1.001';
            const rawObjSize =
              coNode.attrs['ObjectSize'] ||
              coRefDef?.['ObjectSize'] ||
              coBaseDef?.['ObjectSize'];
            const refNumMatch = coRefId.match(/(?:^|_)O-(\d+)(?:_|$)/);
            const parsedNumber =
              coNode.attrs['Number'] !== undefined
                ? Number(coNode.attrs['Number'])
                : coBaseDef?.['Number'] !== undefined
                ? Number(coBaseDef['Number'])
                : refNumMatch
                ? Number(refNumMatch[1])
                : idx;

            const flagAttr = (attrName: string): string | undefined =>
              coNode.attrs[attrName] ?? coRefDef?.[attrName] ?? coBaseDef?.[attrName];

            const coNumber = Number.isFinite(parsedNumber) ? parsedNumber : idx;
            const resolvedCoName =
              coNode.attrs['Text'] ||
              coNode.attrs['Name'] ||
              coRefDef?.['Text'] ||
              coRefDef?.['Name'] ||
              coBaseDef?.['Text'] ||
              coBaseDef?.['Name'] ||
              firstLinkedGa?.name ||
              `KO ${coNumber}`;
            const resolvedFnText =
              coNode.attrs['FunctionText'] ||
              coRefDef?.['FunctionText'] ||
              coBaseDef?.['FunctionText'] ||
              'Kommunikationsobjekt';

            comObjects.push({
              id: coNode.attrs['Id'] || `${devId}-CO-${idx + 1}`,
              number: coNumber,
              name: resolvedCoName,
              functionText: resolvedFnText,
              objectSize: normalizeEtsObjectSize(rawObjSize, dpt),
              dpt,
              flags: {
                C: flagAttr('CommunicationFlag') !== 'Disabled',
                R: flagAttr('ReadFlag') === 'Enabled',
                W: flagAttr('WriteFlag') !== 'Disabled',
                T: flagAttr('TransmitFlag') === 'Enabled',
                U: flagAttr('UpdateFlag') === 'Enabled',
                I: flagAttr('ReadOnInitFlag') === 'Enabled',
              },
              groupAddressIds: gaIds,
              sendingGroupAddressId: sendingId ?? gaIds[0],
            });
          });

          const paramNodes = findAll(devNode, 'ParameterInstanceRef');
          const parameters = paramNodes.map((p, idx) => {
            const refId = p.attrs['RefId'] ?? '';
            const pRef = refId ? paramRefById.get(refId) : undefined;
            const pBase = pRef?.['RefId'] ? paramBaseById.get(pRef['RefId']) : undefined;
            return {
              id: p.attrs['Id'] || `${devId}-P-${idx}`,
              name: pRef?.['Name'] || pBase?.['Name'] || refId || `Param_${idx}`,
              label:
                p.attrs['Name'] ||
                pRef?.['Text'] ||
                pBase?.['Text'] ||
                pRef?.['Name'] ||
                pBase?.['Name'] ||
                refId ||
                `Parameter ${idx + 1}`,
              type: 'text' as const,
              value: p.attrs['Value'] ?? pRef?.['Value'] ?? pBase?.['Value'] ?? '',
            };
          });

          devices.push({
            id: devId,
            name:
              devNode.attrs['Name'] ||
              bundledProduct?.name ||
              `KNX Gerät ${areaAddr}.${lineAddr}.${devAddr}`,
            manufacturer:
              (manufacturerCode &&
                (bundledMfgNames.get(manufacturerCode) || manufacturerMap[manufacturerCode])) ||
              devNode.attrs['Manufacturer'] ||
              manufacturerCode ||
              'KNX Standard',
            orderNumber:
              devNode.attrs['OrderNumber'] ||
              bundledProduct?.orderNumber ||
              productRef.split('_').pop() ||
              'ETS-DEV',
            description:
              devNode.attrs['Description'] ||
              devNode.attrs['Comment'] ||
              bundledProduct?.description ||
              '',
            areaAddress: areaAddr,
            lineAddress: lineAddr,
            deviceAddress: devAddr,
            medium,
            roomId: deviceSpaceMap.get(devId),
            comObjects,
            parameters,
            programming: {
              Adr: devNode.attrs['IndividualAddressLoaded'] === 'true',
              Prg: devNode.attrs['ApplicationProgramLoaded'] === 'true',
              Par: devNode.attrs['ParametersLoaded'] === 'true',
              Grp: devNode.attrs['CommunicationPartLoaded'] === 'true',
              Cfg: devNode.attrs['MediumConfigLoaded'] === 'true',
            },
            lastModified,
          });
        }
      }
    }
  }

  if (areas.length === 0) {
    warnings.push('Keine Topologie-Bereiche gefunden — Standardbereich 1 wurde angelegt.');
    areas.push({ id: 'A-1', address: 1, name: 'Bereich 1' });
    lines.push({ id: 'L-1-1', address: 1, name: 'Hauptlinie 1.1', medium: 'TP', areaId: 'A-1' });
  }

  const project: KnxProject = {
    id: projectGuid,
    name: projectName,
    projectNumber,
    etsVersion: etsSchemaVersion,
    groupAddressStyle,
    comment,
    lastModified,
    sourceFormat,
    areas,
    lines,
    devices,
    spaces,
    groupRanges,
    groupAddresses,
  };

  return {
    project,
    diagnostics: {
      etsSchemaVersion,
      projectGuid,
      xmlFilesFound: fileNames,
      areasImported: areas.length,
      linesImported: lines.length,
      devicesImported: devices.length,
      groupAddressesImported: groupAddresses.length,
      spacesImported: spaces.length,
      linksImported,
      warnings,
    },
  };
}

/**
 * Serializes a KnxProject into an ETS6-compatible `.knxproj` ZIP archive (Blob/Uint8Array).
 */
export async function exportProjectToKnxprojBytes(project: KnxProject): Promise<Uint8Array> {
  const zip = new JSZip();
  const folder = project.id.startsWith('P-') ? project.id : `P-${project.id}`;

  const projectXml = `<?xml version="1.0" encoding="utf-8"?>
<KNX xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xmlns="http://knx.org/xml/project/21" CreatedBy="LibreKNX" ToolVersion="1.0.0">
  <Project Id="${escapeXml(folder)}">
    <ProjectInformation Name="${escapeXml(project.name)}" Code="${escapeXml(project.projectNumber)}" GroupAddressStyle="${project.groupAddressStyle}" LastModified="${escapeXml(project.lastModified)}" Comment="${escapeXml(project.comment)}" />
  </Project>
</KNX>`;

  const areasXml = project.areas
    .map((area) => {
      const areaLines = project.lines.filter((l) => l.areaId === area.id);
      const linesXml = areaLines
        .map((line) => {
          const lineDevs = project.devices.filter(
            (d) => d.areaAddress === area.address && d.lineAddress === line.address
          );
          const devsXml = lineDevs
            .map((dev) => {
              const cosXml = dev.comObjects
                .map((co) => {
                  const sends = co.sendingGroupAddressId
                    ? `<Send GroupAddressRefId="${escapeXml(co.sendingGroupAddressId)}" />`
                    : '';
                  const recvs = co.groupAddressIds
                    .filter((gid) => gid !== co.sendingGroupAddressId)
                    .map((gid) => `<Receive GroupAddressRefId="${escapeXml(gid)}" />`)
                    .join('');
                  const connectors = sends || recvs ? `<Connectors>${sends}${recvs}</Connectors>` : '';
                  return `<ComObjectInstanceRef Id="${escapeXml(co.id)}" Number="${co.number}" Text="${escapeXml(co.name)}" FunctionText="${escapeXml(co.functionText)}" DatapointType="DPST-${co.dpt.replace('.', '-')}" CommunicationFlag="${co.flags.C ? 'Enabled' : 'Disabled'}" ReadFlag="${co.flags.R ? 'Enabled' : 'Disabled'}" WriteFlag="${co.flags.W ? 'Enabled' : 'Disabled'}" TransmitFlag="${co.flags.T ? 'Enabled' : 'Disabled'}" UpdateFlag="${co.flags.U ? 'Enabled' : 'Disabled'}" ReadOnInitFlag="${co.flags.I ? 'Enabled' : 'Disabled'}" Links="${escapeXml(co.groupAddressIds.join(' '))}">${connectors}</ComObjectInstanceRef>`;
                })
                .join('\n              ');

              const paramsXml = dev.parameters
                .map(
                  (p) =>
                    `<ParameterInstanceRef Id="${escapeXml(p.id)}" RefId="${escapeXml(p.name)}" Name="${escapeXml(p.label)}" Value="${escapeXml(String(p.value))}" />`
                )
                .join('\n              ');

              return `<DeviceInstance Id="${escapeXml(dev.id)}" Name="${escapeXml(dev.name)}" Address="${dev.deviceAddress}" Manufacturer="${escapeXml(dev.manufacturer)}" OrderNumber="${escapeXml(dev.orderNumber)}" Description="${escapeXml(dev.description)}" IndividualAddressLoaded="${dev.programming.Adr}" ApplicationProgramLoaded="${dev.programming.Prg}" ParametersLoaded="${dev.programming.Par}" CommunicationPartLoaded="${dev.programming.Grp}" MediumConfigLoaded="${dev.programming.Cfg}">
              <ComObjectInstanceRefs>${cosXml}</ComObjectInstanceRefs>
              <ParameterInstanceRefs>${paramsXml}</ParameterInstanceRefs>
            </DeviceInstance>`;
            })
            .join('\n          ');

          return `<Line Id="${escapeXml(line.id)}" Address="${line.address}" Name="${escapeXml(line.name)}" MediumTypeRefId="MT-${line.medium}">
          ${devsXml}
        </Line>`;
        })
        .join('\n      ');

      return `<Area Id="${escapeXml(area.id)}" Address="${area.address}" Name="${escapeXml(area.name)}">
      ${linesXml}
    </Area>`;
    })
    .join('\n    ');

  const mainRanges = project.groupRanges.filter((r) => r.level === 'main');
  const gaRangesXml = mainRanges
    .map((mr) => {
      const midRanges = project.groupRanges.filter(
        (r) => r.level === 'middle' && r.mainNumber === mr.mainNumber
      );
      const midXml = midRanges
        .map((mid) => {
          const gas = project.groupAddresses.filter(
            (ga) => ga.main === mid.mainNumber && ga.middle === mid.middleNumber
          );
          const gasXml = gas
            .map((ga) => {
              const intAddr = ((ga.main & 0x1f) << 11) | ((ga.middle & 0x07) << 8) | (ga.sub & 0xff);
              return `<GroupAddress Id="${escapeXml(ga.id)}" Address="${intAddr}" Name="${escapeXml(ga.name)}" DatapointType="DPST-${ga.dpt.replace('.', '-')}" Description="${escapeXml(ga.description)}" />`;
            })
            .join('\n          ');
          return `<GroupRange Id="${escapeXml(mid.id)}" RangeStart="${mid.start}" RangeEnd="${mid.end}" Name="${escapeXml(mid.name)}">
          ${gasXml}
        </GroupRange>`;
        })
        .join('\n        ');
      return `<GroupRange Id="${escapeXml(mr.id)}" RangeStart="${mr.start}" RangeEnd="${mr.end}" Name="${escapeXml(mr.name)}">
        ${midXml}
      </GroupRange>`;
    })
    .join('\n      ');

  function renderSpace(space: BuildingSpace): string {
    const children = project.spaces.filter((s) => s.parentId === space.id);
    const devRefs = project.devices
      .filter((d) => d.roomId === space.id)
      .map((d) => `<DeviceInstanceRef RefId="${escapeXml(d.id)}" />`)
      .join('\n      ');
    const childXml = children.map(renderSpace).join('\n      ');
    return `<Space Id="${escapeXml(space.id)}" Name="${escapeXml(space.name)}" Type="${space.type}"${space.number ? ` Number="${escapeXml(space.number)}"` : ''}>
      ${devRefs}
      ${childXml}
    </Space>`;
  }

  const rootSpaces = project.spaces.filter((s) => s.parentId === null);
  const locationsXml = rootSpaces.map(renderSpace).join('\n    ');

  const zeroXml = `<?xml version="1.0" encoding="utf-8"?>
<KNX xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xmlns="http://knx.org/xml/project/21" CreatedBy="LibreKNX" ToolVersion="1.0.0">
  <Project Id="${escapeXml(folder)}">
    <Installations>
      <Installation Name="Hauptinstallation">
        <Topology>
          ${areasXml}
        </Topology>
        <Locations>
          ${locationsXml}
        </Locations>
        <GroupAddresses>
          <GroupRanges>
            ${gaRangesXml}
          </GroupRanges>
        </GroupAddresses>
      </Installation>
    </Installations>
  </Project>
</KNX>`;

  zip.file(`${folder}/project.xml`, projectXml);
  zip.file(`${folder}/0.xml`, zeroXml);

  return zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });
}

/**
 * Exports group addresses in ETS `.esf` (OPC Export) format for Home Assistant / knxd / openHAB / Node-RED.
 */
export function exportGroupAddressesToEsf(project: KnxProject): string {
  const lines = [`${project.name}.GroupAddresses`];
  for (const ga of project.groupAddresses) {
    const mainName =
      project.groupRanges.find((r) => r.level === 'main' && r.mainNumber === ga.main)?.name ??
      `Hauptgruppe ${ga.main}`;
    const midName =
      project.groupRanges.find(
        (r) => r.level === 'middle' && r.mainNumber === ga.main && r.middleNumber === ga.middle
      )?.name ?? `Mittelgruppe ${ga.main}/${ga.middle}`;
    lines.push(`${mainName}.${midName}.${ga.address}\t${ga.name}\tEIS 1\tDPT ${ga.dpt}`);
  }
  return lines.join('\n');
}
