import type { CatalogItem, KnxDevice } from '../types/knx.ts';

export interface CatalogMatchSuggestion {
  item: CatalogItem;
  score: number;
  reason: string;
}

const TOKEN_SYNONYMS: Record<string, string[]> = {
  '1': ['i', '1fach', 'einfach'],
  '2': ['ii', '2fach', 'zweifach'],
  '4': ['iv', '4fach', 'vierfach'],
  '6': ['vi', '6fach', 'sechsfach'],
  '8': ['viii', '8fach', 'achtfach'],
  '12': ['12fach', 'zwoelffach'],
  '16': ['16fach', 'sechzehnfach'],
  taster: ['tastsensor', 'glastaster', 'bediengeraet', 'sensor'],
  glastaster: ['tastsensor', 'taster', 'begt2', 'gt2'],
  schaltaktor: ['aktor', 'switch', 'aks', 'ami', 'schalten'],
  jalousieaktor: ['jalousie', 'rollladen', 'jra', 'jal'],
  dimmaktor: ['dimmer', 'dimmen', 'akd'],
  praesenzmelder: ['praesenz', 'bewegungsmelder', 'melder', 'pmm'],
  heizungsaktor: ['heizung', 'hlk', 'akh', 'ventil'],
};

function normalizeText(raw: string): string {
  return raw
    .toLowerCase()
    .replace(/ä/g, 'ae')
    .replace(/ö/g, 'oe')
    .replace(/ü/g, 'ue')
    .replace(/ß/g, 'ss')
    .replace(/\bii\b/g, ' 2 ')
    .replace(/\biii\b/g, ' 3 ')
    .replace(/\biv\b/g, ' 4 ')
    .replace(/\bvi\b/g, ' 6 ')
    .replace(/\bviii\b/g, ' 8 ')
    .replace(/([a-z])(\d+)/g, '$1 $2')
    .replace(/(\d+)([a-z])/g, '$1 $2')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function tokenize(raw: string): string[] {
  const norm = normalizeText(raw);
  if (!norm) return [];
  return Array.from(new Set(norm.split(/\s+/).filter((t) => t.length >= 1)));
}

/**
 * Determines whether a device in the project lacks an assigned product database / catalog definition.
 */
export function needsCatalogAssignment(device: KnxDevice): boolean {
  const orderUpper = (device.orderNumber || '').trim().toUpperCase();
  const isRawBusPlaceholder =
    orderUpper === 'BUS-SCAN' ||
    orderUpper.startsWith('MV-') ||
    orderUpper.startsWith('HW ');
  if (isRawBusPlaceholder) {
    return true;
  }
  if (device.isPowerSupply || device.isCoupler) {
    return false;
  }
  if (device.parameters.length === 0) return true;
  const hasOnlyRecoveredPlaceholders =
    device.comObjects.length > 0 &&
    device.comObjects.every((co) => co.functionText.includes('Bus-Recovery'));
  if (hasOnlyRecoveredPlaceholders && device.parameters.length === 0) {
    return true;
  }
  return false;
}

/**
 * Ranks available catalog items against an unlinked device's designation, order number, and manufacturer.
 */
export function suggestCatalogMatches(
  device: KnxDevice,
  catalog: CatalogItem[],
  limit = 3
): CatalogMatchSuggestion[] {
  if (catalog.length === 0) return [];

  const devOrderClean = (device.orderNumber || '').replace(/[^a-z0-9]/gi, '').toLowerCase();
  const devNameNorm = normalizeText(device.name);
  const devMfgNorm = normalizeText(device.manufacturer);
  const devTokens = tokenize(`${device.name} ${device.description} ${device.orderNumber}`);

  const devExpanded = new Set<string>(devTokens);
  for (const tok of devTokens) {
    const syns = TOKEN_SYNONYMS[tok];
    if (syns) {
      for (const s of syns) devExpanded.add(s);
    }
  }

  const scored: CatalogMatchSuggestion[] = [];

  for (const item of catalog) {
    let score = 0;
    const reasons: string[] = [];

    const itemOrderClean = (item.orderNumber || '').replace(/[^a-z0-9]/gi, '').toLowerCase();
    if (
      devOrderClean.length >= 4 &&
      itemOrderClean.length >= 4 &&
      (devOrderClean === itemOrderClean ||
        devOrderClean.includes(itemOrderClean) ||
        itemOrderClean.includes(devOrderClean))
    ) {
      score += 65;
      reasons.push(`Bestellnr. ${item.orderNumber}`);
    }

    const itemNameNorm = normalizeText(item.name);
    if (devNameNorm && itemNameNorm && (itemNameNorm.includes(devNameNorm) || devNameNorm.includes(itemNameNorm))) {
      score += 40;
      reasons.push('Direkte Namensübereinstimmung');
    }

    const itemTokens = tokenize(`${item.name} ${item.category} ${item.orderNumber} ${item.description}`);
    const matchedTokens: string[] = [];
    for (const tok of itemTokens) {
      if (devExpanded.has(tok)) {
        matchedTokens.push(tok);
      } else if (tok.length >= 4) {
        const prefixHit = devTokens.some((dt) => dt.length >= 4 && (tok.includes(dt) || dt.includes(tok)));
        if (prefixHit) matchedTokens.push(tok);
      }
    }

    const uniqueMatched = Array.from(new Set(matchedTokens));
    if (uniqueMatched.length > 0) {
      const meaningfulMatches = uniqueMatched.filter((t) => t.length >= 2);
      const numericMatches = uniqueMatched.filter((t) => /^\d+$/.test(t));
      score += meaningfulMatches.length * 14 + numericMatches.length * 10;
      if (reasons.length === 0) {
        reasons.push(`Bezeichnung: ${uniqueMatched.slice(0, 3).join(', ')}`);
      }
    }

    const itemMfgNorm = normalizeText(item.manufacturer);
    const mfgWords = itemMfgNorm.split(/\s+/).filter((w) => w.length >= 3);
    if (
      devMfgNorm &&
      !devMfgNorm.includes('unbekannt') &&
      mfgWords.some((w) => devMfgNorm.includes(w))
    ) {
      score += 12;
      reasons.push(item.manufacturer);
    }

    if (device.medium && item.medium === device.medium) {
      score += 3;
    }

    if (score >= 16) {
      scored.push({
        item,
        score,
        reason: reasons.slice(0, 2).join(' · ') || 'Ähnliche Geräteklasse',
      });
    }
  }

  return scored.sort((a, b) => b.score - a.score).slice(0, limit);
}
