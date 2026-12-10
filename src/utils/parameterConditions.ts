import { CatalogItem, ComObject, DeviceParameter, KnxDevice, ParamCondition } from '../types/knx';

function matchSingleTestToken(actualStr: string, actualNum: number, token: string): boolean {
  const expr = token.trim();
  if (!expr) return false;

  const opMatch = expr.match(/^(>=|<=|!=|<>|=|>|<)(.+)$/);
  if (opMatch) {
    const op = opMatch[1];
    const rhsRaw = opMatch[2].trim();
    const rhsNum = Number(rhsRaw);
    const bothNumeric = Number.isFinite(actualNum) && Number.isFinite(rhsNum) && actualStr !== '';

    switch (op) {
      case '!=':
      case '<>':
        return bothNumeric ? actualNum !== rhsNum : actualStr !== rhsRaw;
      case '=':
        return bothNumeric ? actualNum === rhsNum : actualStr === rhsRaw;
      case '>':
        return bothNumeric ? actualNum > rhsNum : actualStr > rhsRaw;
      case '>=':
        return bothNumeric ? actualNum >= rhsNum : actualStr >= rhsRaw;
      case '<':
        return bothNumeric ? actualNum < rhsNum : actualStr < rhsRaw;
      case '<=':
        return bothNumeric ? actualNum <= rhsNum : actualStr <= rhsRaw;
      default:
        return false;
    }
  }

  const exprNum = Number(expr);
  if (Number.isFinite(actualNum) && Number.isFinite(exprNum) && actualStr !== '') {
    return actualNum === exprNum;
  }
  return actualStr === expr;
}

/**
 * Evaluates an ETS `<when test="...">` or `<when default="true">` condition against a parameter value.
 */
export function evaluateEtsWhenTest(
  actualValue: string | number | boolean | undefined,
  testExpr: string,
  siblingTests?: string[]
): boolean {
  const normalizedVal =
    typeof actualValue === 'boolean'
      ? actualValue
        ? '1'
        : '0'
      : actualValue === undefined || actualValue === null
      ? ''
      : String(actualValue).trim();
  const actualNum = normalizedVal === '' ? NaN : Number(normalizedVal);

  if (testExpr === '__DEFAULT__') {
    if (!siblingTests || siblingTests.length === 0) return true;
    return !siblingTests.some((sib) => evaluateEtsWhenTest(actualValue, sib));
  }

  const tokens = testExpr.trim().split(/\s+/).filter(Boolean);
  if (tokens.length === 0) return true;

  return tokens.some((tok) => matchSingleTestToken(normalizedVal, actualNum, tok));
}

export function buildParameterValueMap(
  parameters: DeviceParameter[]
): Map<string, string | number | boolean> {
  const map = new Map<string, string | number | boolean>();
  for (const p of parameters) {
    map.set(p.id, p.value);
  }
  return map;
}

export function isConditionsSatisfied(
  conditions: ParamCondition[] | undefined,
  valueMap: Map<string, string | number | boolean>
): boolean {
  if (!conditions || conditions.length === 0) return true;

  return conditions.every((cond) => {
    if (!valueMap.has(cond.paramId)) return true;
    const val = valueMap.get(cond.paramId);
    return evaluateEtsWhenTest(val, cond.test, cond.siblingTests);
  });
}

export function getVisibleParameters(parameters: DeviceParameter[]): DeviceParameter[] {
  if (parameters.length === 0) return parameters;
  const hasAnyCond = parameters.some((p) => p.visibleWhen && p.visibleWhen.length > 0);
  if (!hasAnyCond) return parameters;

  const valueMap = buildParameterValueMap(parameters);
  return parameters.filter((p) => isConditionsSatisfied(p.visibleWhen, valueMap));
}

export function getVisibleComObjects(
  comObjects: ComObject[],
  parameters: DeviceParameter[]
): ComObject[] {
  if (comObjects.length === 0) return comObjects;
  const hasAnyCond = comObjects.some((co) => co.visibleWhen && co.visibleWhen.length > 0);
  if (!hasAnyCond) return comObjects;

  const valueMap = buildParameterValueMap(parameters);
  return comObjects.filter((co) => isConditionsSatisfied(co.visibleWhen, valueMap));
}

/**
 * Instantiates a CatalogItem into a KnxDevice with unique per-device IDs while
 * remapping `visibleWhen.paramId` references to the instantiated parameter IDs.
 */
export function instantiateCatalogDevice(
  item: CatalogItem,
  newDeviceId: string,
  areaAddress: number,
  lineAddress: number,
  deviceAddress: number,
  roomId?: string
): KnxDevice {
  const paramIdMap = new Map<string, string>();
  const parameters: DeviceParameter[] = item.defaultParameters.map((p, idx) => {
    const newParamId = `${newDeviceId}-P-${idx}`;
    if (!paramIdMap.has(p.id)) {
      paramIdMap.set(p.id, newParamId);
    }
    return {
      ...p,
      id: newParamId,
    };
  });

  const remapConditions = (conds?: ParamCondition[]): ParamCondition[] | undefined => {
    if (!conds || conds.length === 0) return undefined;
    return conds.map((c) => ({
      ...c,
      paramId: paramIdMap.get(c.paramId) ?? c.paramId,
    }));
  };

  for (const p of parameters) {
    if (p.visibleWhen) {
      p.visibleWhen = remapConditions(p.visibleWhen);
    }
  }

  const comObjects: ComObject[] = item.defaultComObjects.map((co, idx) => ({
    ...co,
    id: `${newDeviceId}-CO-${idx}`,
    groupAddressIds: [],
    visibleWhen: remapConditions(co.visibleWhen),
  }));

  const remappedMemoryMap = item.memoryMap
    ? {
        ...item.memoryMap,
        parameterRefs: item.memoryMap.parameterRefs.map((ref) => ({
          ...ref,
          paramId: paramIdMap.get(ref.paramId) ?? ref.paramId,
        })),
      }
    : undefined;

  return {
    id: newDeviceId,
    name: item.name,
    manufacturer: item.manufacturer,
    orderNumber: item.orderNumber,
    description: item.description,
    areaAddress,
    lineAddress,
    deviceAddress,
    medium: item.medium,
    roomId,
    lastModified: new Date().toISOString(),
    programming: { Adr: false, Prg: false, Par: false, Grp: false, Cfg: false },
    comObjects,
    parameters,
    memoryMap: remappedMemoryMap,
  };
}

export interface ApplyCatalogProductOptions {
  replaceName?: boolean;
  preserveGroupLinks?: boolean;
  preserveParameterValues?: boolean;
}

export function isGenericDeviceName(device: KnxDevice): boolean {
  const trimmed = (device.name || '').trim();
  if (!trimmed) return true;
  const pa = `${device.areaAddress}.${device.lineAddress}.${device.deviceAddress}`;
  if (trimmed.endsWith(`(${pa})`)) return true;
  if (/^(Neues Gerät|Unbekannt|KNX Gerät\s+\d+\.\d+\.\d+|Gerät\s+\d+\.\d+\.\d+)/i.test(trimmed)) {
    return true;
  }
  return false;
}

/**
 * Applies a catalog / imported `.knxprod` product definition onto an existing topology device,
 * replacing cryptic/empty parameters and ComObjects while preserving PA, room, custom name,
 * and existing GroupAddress links matched by communication object number.
 */
export function applyCatalogProductToDevice(
  existing: KnxDevice,
  item: CatalogItem,
  opts?: ApplyCatalogProductOptions
): KnxDevice {
  const fresh = instantiateCatalogDevice(
    item,
    existing.id,
    existing.areaAddress,
    existing.lineAddress,
    existing.deviceAddress,
    existing.roomId
  );

  // Carry over compatible existing parameter values (matched by name or label)
  let nextParameters = fresh.parameters;
  if (opts?.preserveParameterValues !== false && existing.parameters.length > 0) {
    const byName = new Map<string, DeviceParameter>();
    const byLabel = new Map<string, DeviceParameter>();
    for (const ep of existing.parameters) {
      if (ep.name) byName.set(ep.name.trim().toLowerCase(), ep);
      if (ep.label) byLabel.set(ep.label.trim().toLowerCase(), ep);
    }

    nextParameters = fresh.parameters.map((np) => {
      const match =
        byName.get(np.name.trim().toLowerCase()) ??
        byLabel.get(np.label.trim().toLowerCase());
      if (!match || match.value === '' || match.value === undefined) return np;

      if (np.type === 'number') {
        const num = Number(match.value);
        return Number.isFinite(num) ? { ...np, value: num } : np;
      }
      if (np.type === 'boolean') {
        const raw = String(match.value).trim().toLowerCase();
        if (match.value === true || raw === '1' || raw === 'true') return { ...np, value: true };
        if (match.value === false || raw === '0' || raw === 'false') return { ...np, value: false };
        return np;
      }
      if (np.type === 'select' && np.options) {
        const strVal = String(match.value);
        if (np.options.some((o) => o.value === strVal)) {
          return { ...np, value: strVal };
        }
        return np;
      }
      return { ...np, value: String(match.value) };
    });
  }

  // Carry over existing GroupAddress links matched by CO number, keeping unmatched linked COs intact
  let nextComObjects = fresh.comObjects;
  if (opts?.preserveGroupLinks !== false && existing.comObjects.length > 0) {
    const existingByNumber = new Map<number, ComObject>();
    for (const eco of existing.comObjects) {
      if (!existingByNumber.has(eco.number)) {
        existingByNumber.set(eco.number, eco);
      }
    }

    const matchedNumbers = new Set<number>();
    nextComObjects = fresh.comObjects.map((nco) => {
      const match = existingByNumber.get(nco.number);
      if (!match || match.groupAddressIds.length === 0) return nco;
      matchedNumbers.add(nco.number);
      return {
        ...nco,
        groupAddressIds: [...match.groupAddressIds],
        sendingGroupAddressId: match.sendingGroupAddressId ?? match.groupAddressIds[0],
      };
    });

    for (const eco of existing.comObjects) {
      if (eco.groupAddressIds.length > 0 && !matchedNumbers.has(eco.number)) {
        nextComObjects.push({
          ...eco,
          groupAddressIds: [...eco.groupAddressIds],
        });
      }
    }
  }

  const shouldReplaceName =
    opts?.replaceName === true ||
    (opts?.replaceName === undefined && isGenericDeviceName(existing));

  return {
    ...fresh,
    name: shouldReplaceName ? item.name : existing.name,
    isCoupler: existing.isCoupler ?? fresh.isCoupler,
    comObjects: nextComObjects,
    parameters: nextParameters,
    programming: {
      ...existing.programming,
      Par: false,
      Cfg: false,
    },
    lastModified: new Date().toISOString().slice(0, 10),
  };
}

function formatSingleTestToken(
  token: string,
  parent: DeviceParameter | undefined
): string {
  const expr = token.trim();
  if (!expr) return '';

  const lookupOptionLabel = (rawVal: string): string => {
    if (!parent) return rawVal;
    if (parent.type === 'select' && parent.options) {
      const opt = parent.options.find((o) => o.value === rawVal);
      if (opt) return opt.label;
    }
    if (parent.type === 'boolean') {
      if (rawVal === '1' || rawVal === 'true') return 'Ein';
      if (rawVal === '0' || rawVal === 'false') return 'Aus';
    }
    return parent.unit ? `${rawVal} ${parent.unit}` : rawVal;
  };

  const opMatch = expr.match(/^(>=|<=|!=|<>|=|>|<)(.+)$/);
  if (opMatch) {
    const op = opMatch[1];
    const rhs = opMatch[2].trim();
    const rhsLabel = lookupOptionLabel(rhs);
    switch (op) {
      case '!=':
      case '<>':
        return `≠ ${rhsLabel}`;
      case '=':
        return `= ${rhsLabel}`;
      default:
        return `${op} ${rhsLabel}`;
    }
  }

  return `= ${lookupOptionLabel(expr)}`;
}

/**
 * Formats a `visibleWhen` condition array into readable German text using parent labels & option names.
 */
export function describeConditions(
  conditions: ParamCondition[] | undefined,
  paramById: Map<string, DeviceParameter>
): string {
  if (!conditions || conditions.length === 0) return '';

  const parts: string[] = [];
  for (const cond of conditions) {
    const parent = paramById.get(cond.paramId);
    const parentName = parent?.label || cond.paramId;

    if (cond.test === '__DEFAULT__') {
      parts.push(`${parentName} (Standardzweig)`);
      continue;
    }

    const tokens = cond.test.trim().split(/\s+/).filter(Boolean);
    if (tokens.length === 0) continue;

    // Group plain value tokens cleanly: "Schalten oder Dimmen"
    const allPlain = tokens.every((t) => !/^(>=|<=|!=|<>|=|>|<)/.test(t));
    if (allPlain) {
      const valLabels = tokens.map((tok) => {
        if (parent?.type === 'select' && parent.options) {
          return parent.options.find((o) => o.value === tok)?.label ?? tok;
        }
        if (parent?.type === 'boolean') {
          return tok === '1' || tok === 'true' ? 'Ein' : 'Aus';
        }
        return parent?.unit ? `${tok} ${parent.unit}` : tok;
      });
      parts.push(`${parentName} = ${valLabels.join(' / ')}`);
    } else {
      const exprText = tokens.map((t) => formatSingleTestToken(t, parent)).join(' oder ');
      parts.push(`${parentName} ${exprText}`);
    }
  }

  return parts.join(' · ');
}

export interface ClusteredParameterNode {
  param: DeviceParameter;
  depth: number;
  immediateParentId?: string;
  conditionText?: string;
  activeDependentParamCount: number;
  activeDependentCoCount: number;
  totalDependentParamCount: number;
  totalDependentCoCount: number;
}

/**
 * Orders parameters inside a cluster/sub-cluster in parent -> children DFS tree order
 * so dependent parameters appear immediately beneath the setting that controls them.
 */
export function buildClusterParameterTree(
  clusterVisibleParams: DeviceParameter[],
  allDeviceParams: DeviceParameter[],
  visibleComObjects: ComObject[],
  allDeviceComObjects: ComObject[]
): ClusteredParameterNode[] {
  const allParamById = new Map<string, DeviceParameter>();
  for (const p of allDeviceParams) {
    allParamById.set(p.id, p);
  }

  const visibleIdSet = new Set(clusterVisibleParams.map((p) => p.id));

  // Count how many params & KOs depend directly or transitively on each param
  const activeDepParams = new Map<string, number>();
  const totalDepParams = new Map<string, number>();
  const activeDepCos = new Map<string, number>();
  const totalDepCos = new Map<string, number>();

  const allVisibleParamIds = new Set(getVisibleParameters(allDeviceParams).map((p) => p.id));
  for (const p of allDeviceParams) {
    if (!p.visibleWhen) continue;
    const seenParents = new Set<string>();
    for (const cond of p.visibleWhen) {
      if (seenParents.has(cond.paramId)) continue;
      seenParents.add(cond.paramId);
      totalDepParams.set(cond.paramId, (totalDepParams.get(cond.paramId) ?? 0) + 1);
      if (allVisibleParamIds.has(p.id)) {
        activeDepParams.set(cond.paramId, (activeDepParams.get(cond.paramId) ?? 0) + 1);
      }
    }
  }

  const visibleCoSet = new Set(visibleComObjects);
  for (const co of allDeviceComObjects) {
    if (!co.visibleWhen) continue;
    const seenParents = new Set<string>();
    for (const cond of co.visibleWhen) {
      if (seenParents.has(cond.paramId)) continue;
      seenParents.add(cond.paramId);
      totalDepCos.set(cond.paramId, (totalDepCos.get(cond.paramId) ?? 0) + 1);
      if (visibleCoSet.has(co)) {
        activeDepCos.set(cond.paramId, (activeDepCos.get(cond.paramId) ?? 0) + 1);
      }
    }
  }

  // Build parent -> child adjacency within this cluster using the deepest local visible parent
  const childrenByParent = new Map<string, DeviceParameter[]>();
  const roots: DeviceParameter[] = [];

  for (const p of clusterVisibleParams) {
    const conds = p.visibleWhen ?? [];
    // Prefer the most specific (last) condition whose paramId is present in this cluster
    let localParentId: string | undefined;
    for (let i = conds.length - 1; i >= 0; i--) {
      if (visibleIdSet.has(conds[i].paramId) && conds[i].paramId !== p.id) {
        localParentId = conds[i].paramId;
        break;
      }
    }
    if (localParentId) {
      const bucket = childrenByParent.get(localParentId);
      if (bucket) bucket.push(p);
      else childrenByParent.set(localParentId, [p]);
    } else {
      roots.push(p);
    }
  }

  const result: ClusteredParameterNode[] = [];
  const visited = new Set<string>();

  const visit = (p: DeviceParameter, localDepth: number, immediateParentId?: string) => {
    if (visited.has(p.id)) return;
    visited.add(p.id);

    const conds = p.visibleWhen ?? [];
    const effectiveDepth = Math.max(localDepth, conds.length > 0 ? 1 : 0);
    // Show immediate condition if parent is in cluster, else full condition chain
    const condToDescribe = immediateParentId
      ? conds.filter((c) => c.paramId === immediateParentId)
      : conds;
    const conditionText =
      conds.length > 0
        ? describeConditions(condToDescribe.length > 0 ? condToDescribe : conds, allParamById)
        : undefined;

    result.push({
      param: p,
      depth: effectiveDepth,
      immediateParentId,
      conditionText,
      activeDependentParamCount: activeDepParams.get(p.id) ?? 0,
      activeDependentCoCount: activeDepCos.get(p.id) ?? 0,
      totalDependentParamCount: totalDepParams.get(p.id) ?? 0,
      totalDependentCoCount: totalDepCos.get(p.id) ?? 0,
    });

    const kids = childrenByParent.get(p.id) ?? [];
    for (const kid of kids) {
      visit(kid, effectiveDepth + 1, p.id);
    }
  };

  for (const r of roots) {
    visit(r, 0);
  }
  for (const p of clusterVisibleParams) {
    if (!visited.has(p.id)) {
      visit(p, p.visibleWhen?.length ? 1 : 0);
    }
  }

  return result;
}

export function normalizeParameterMenuPath(p: {
  section?: string;
  subSection?: string;
  menuPath?: string[];
}): string[] {
  const dedupe = (arr: string[]) => {
    const out: string[] = [];
    for (const raw of arr) {
      const seg = raw.trim();
      if (!seg) continue;
      if (out.length > 0 && out[out.length - 1].toLowerCase() === seg.toLowerCase()) continue;
      out.push(seg);
    }
    return out;
  };

  if (p.menuPath && p.menuPath.length > 0) {
    const cleaned = dedupe(p.menuPath);
    if (cleaned.length > 0) return cleaned;
  }
  const sec = p.section?.trim() || 'Allgemein';
  const rawSub = p.subSection?.trim() || '';
  if (!rawSub) return [sec];
  const subSegs = rawSub
    .split(' · ')
    .map((s) => s.trim())
    .filter(Boolean);
  return dedupe([sec, ...subSegs.slice(0, 1)]);
}

export function formatRelativeSubSection(
  subSection: string | undefined,
  activeMenuFilter: string[],
  groupSection: string
): string {
  const raw = subSection?.trim() || '';
  if (!raw) return '';
  const parts = raw
    .split(' · ')
    .map((s) => s.trim())
    .filter(Boolean);
  if (parts.length === 0) return '';

  // Strip prefix already displayed in the active menu filter breadcrumb (after groupSection)
  const filterTail =
    activeMenuFilter.length > 1 &&
    (!groupSection || activeMenuFilter[0].toLowerCase() === groupSection.toLowerCase())
      ? activeMenuFilter.slice(1)
      : [];

  let dropCount = 0;
  while (
    dropCount < filterTail.length &&
    dropCount < parts.length &&
    parts[dropCount].toLowerCase() === filterTail[dropCount].toLowerCase()
  ) {
    dropCount += 1;
  }
  return parts.slice(dropCount).join(' · ');
}

export interface ParameterMenuTreeNode {
  name: string;
  key: string;
  path: string[];
  count: number;
  children: ParameterMenuTreeNode[];
}

export function buildParameterMenuTree(
  visibleParameters: DeviceParameter[]
): ParameterMenuTreeNode[] {
  if (visibleParameters.length === 0) return [];
  const rootNodes: ParameterMenuTreeNode[] = [];
  const nodeByKey = new Map<string, ParameterMenuTreeNode>();

  for (const p of visibleParameters) {
    const path = normalizeParameterMenuPath(p);
    let parentChildren = rootNodes;
    let prefix: string[] = [];

    for (const segment of path) {
      prefix = [...prefix, segment];
      const key = prefix.join('::');
      let node = nodeByKey.get(key);
      if (!node) {
        node = {
          name: segment,
          key,
          path: prefix,
          count: 0,
          children: [],
        };
        nodeByKey.set(key, node);
        parentChildren.push(node);
      }
      node.count += 1;
      parentChildren = node.children;
    }
  }

  return rootNodes;
}

export interface ParameterDisplayBranch {
  key: string;
  conditionText: string;
  parentParamId?: string;
  depth: number;
  items: ParameterDisplayItem[];
}

export type ParameterDisplayItem = {
  kind: 'param';
  node: ClusteredParameterNode;
  nestedBranches: ParameterDisplayBranch[];
} | {
  kind: 'branch';
  branch: ParameterDisplayBranch;
};

/**
 * Groups flat DFS `ClusteredParameterNode[]` into hierarchical branch blocks so:
 * 1) Children controlled by an in-cluster parent render directly in a collapsible/clean branch under that parent.
 * 2) Consecutive siblings sharing an external condition share ONE concise branch header instead of repeating `↳ ...` on every row.
 */
export function groupClusterNodesForDisplay(
  nodes: ClusteredParameterNode[]
): ParameterDisplayItem[] {
  if (nodes.length === 0) return [];

  let cursor = 0;

  const parseParamNode = (node: ClusteredParameterNode): ParameterDisplayItem => {
    const nestedBranches: ParameterDisplayBranch[] = [];
    while (cursor < nodes.length && nodes[cursor].depth > node.depth) {
      const child = nodes[cursor];
      if (child.immediateParentId !== node.param.id) {
        break;
      }
      const condText = child.conditionText || 'Aktivierte Option';
      const branchKey = `${node.param.id}::${condText}::${cursor}`;
      const branchItems: ParameterDisplayItem[] = [];
      while (
        cursor < nodes.length &&
        nodes[cursor].depth === child.depth &&
        nodes[cursor].immediateParentId === node.param.id &&
        (nodes[cursor].conditionText || 'Aktivierte Option') === condText
      ) {
        const cur = nodes[cursor++];
        branchItems.push(parseParamNode(cur));
      }
      nestedBranches.push({
        key: branchKey,
        conditionText: condText,
        parentParamId: node.param.id,
        depth: child.depth,
        items: branchItems,
      });
    }
    return {
      kind: 'param',
      node,
      nestedBranches,
    };
  };

  const result: ParameterDisplayItem[] = [];
  while (cursor < nodes.length) {
    const first = nodes[cursor];
    if (first.depth > 0 && !first.immediateParentId && first.conditionText) {
      const condText = first.conditionText;
      const baseDepth = first.depth;
      const branchKey = `ext::${condText}::${cursor}`;
      const branchItems: ParameterDisplayItem[] = [];
      while (
        cursor < nodes.length &&
        nodes[cursor].depth === baseDepth &&
        !nodes[cursor].immediateParentId &&
        nodes[cursor].conditionText === condText
      ) {
        const cur = nodes[cursor++];
        branchItems.push(parseParamNode(cur));
      }
      result.push({
        kind: 'branch',
        branch: {
          key: branchKey,
          conditionText: condText,
          depth: baseDepth,
          items: branchItems,
        },
      });
    } else {
      cursor += 1;
      result.push(parseParamNode(first));
    }
  }

  return result;
}

export interface FunctionActivationStep {
  paramId: string;
  paramLabel: string;
  targetValue: string | number | boolean;
  targetValueLabel: string;
}

export interface FunctionActivationSuggestion {
  key: string;
  title: string;
  section?: string;
  subSection?: string;
  menuPath?: string[];
  matchedText: string;
  isCurrentlyActive: boolean;
  steps: FunctionActivationStep[];
  unlockedParamCount: number;
  unlockedCoCount: number;
}

function resolveConditionTargetOption(
  parent: DeviceParameter,
  cond: ParamCondition
): { value: string | number | boolean; label: string } | null {
  if (cond.test === '__DEFAULT__') {
    if (parent.type === 'select' && parent.options) {
      const fallbackOpt = parent.options.find(
        (opt) =>
          !(cond.siblingTests ?? []).some((sib) => evaluateEtsWhenTest(opt.value, sib))
      );
      if (fallbackOpt) return { value: fallbackOpt.value, label: fallbackOpt.label };
    }
    return null;
  }

  const tokens = cond.test.trim().split(/\s+/).filter(Boolean);
  for (const tok of tokens) {
    if (parent.type === 'select' && parent.options) {
      const opt = parent.options.find((o) => evaluateEtsWhenTest(o.value, tok));
      if (opt) return { value: opt.value, label: opt.label };
    }
    if (parent.type === 'boolean') {
      if (evaluateEtsWhenTest(true, tok)) return { value: true, label: 'Aktiviert (Ein)' };
      if (evaluateEtsWhenTest(false, tok)) return { value: false, label: 'Deaktiviert (Aus)' };
    }
    if (parent.type === 'number') {
      const gtMatch = tok.match(/^>\s*(-?\d+(?:\.\d+)?)$/);
      if (gtMatch) {
        const candidate = Number(gtMatch[1]) + 1;
        return {
          value: parent.max !== undefined ? Math.min(parent.max, candidate) : candidate,
          label: parent.unit ? `${candidate} ${parent.unit}` : String(candidate),
        };
      }
      const exactNum = Number(tok.replace(/^=/, ''));
      if (Number.isFinite(exactNum)) {
        return {
          value: exactNum,
          label: parent.unit ? `${exactNum} ${parent.unit}` : String(exactNum),
        };
      }
    }
  }
  return null;
}

function collectActivationStepsRecursive(
  targetConditions: ParamCondition[] | undefined,
  paramById: Map<string, DeviceParameter>,
  simulatedMap: Map<string, string | number | boolean>,
  steps: FunctionActivationStep[],
  visiting = new Set<string>()
): boolean {
  if (!targetConditions || targetConditions.length === 0) return true;
  for (const cond of targetConditions) {
    const parent = paramById.get(cond.paramId);
    if (!parent) return false;
    if (visiting.has(parent.id)) continue;
    visiting.add(parent.id);
    if (parent.visibleWhen && parent.visibleWhen.length > 0) {
      const ancestorsOk = collectActivationStepsRecursive(
        parent.visibleWhen,
        paramById,
        simulatedMap,
        steps,
        visiting
      );
      if (!ancestorsOk) return false;
    }
    if (!evaluateEtsWhenTest(simulatedMap.get(cond.paramId), cond.test, cond.siblingTests)) {
      const resolved = resolveConditionTargetOption(parent, cond);
      if (!resolved) return false;
      simulatedMap.set(parent.id, resolved.value);
      const existingIdx = steps.findIndex((s) => s.paramId === parent.id);
      const step: FunctionActivationStep = {
        paramId: parent.id,
        paramLabel: parent.label,
        targetValue: resolved.value,
        targetValueLabel: resolved.label,
      };
      if (existingIdx >= 0) steps[existingIdx] = step;
      else steps.push(step);
    }
  }
  return true;
}

/**
 * Finds parameters, dropdown options, and hidden conditional branches matching a search query
 * (e.g. "Rollladen", "Licht", "Dimmen", "Farbsteuerung", "Szene") and returns activation paths.
 */
export function findFunctionSuggestions(
  allParameters: DeviceParameter[],
  allComObjects: ComObject[],
  rawQuery: string,
  limit = 16
): FunctionActivationSuggestion[] {
  const tokens = rawQuery
    .toLowerCase()
    .split(/[\s,/]+/)
    .map((t) => t.trim())
    .filter((t) => t.length >= 2);
  if (tokens.length === 0) return [];

  const matchesQuery = (text: string) => {
    const low = text.toLowerCase();
    return tokens.some((tok) => low.includes(tok));
  };

  const paramById = new Map<string, DeviceParameter>();
  for (const p of allParameters) paramById.set(p.id, p);

  const valueMap = buildParameterValueMap(allParameters);
  const visibleParamIds = new Set(getVisibleParameters(allParameters).map((p) => p.id));

  const suggestions: FunctionActivationSuggestion[] = [];
  const seenKeys = new Set<string>();

  // 1. Direct select/boolean option matches on visible or reachable parameters
  for (const p of allParameters) {
    if (p.type !== 'select' || !p.options) continue;
    for (const opt of p.options) {
      if (!matchesQuery(opt.label) && !matchesQuery(`${p.label} ${opt.label}`)) continue;

      const simulatedMap = new Map(valueMap);
      const steps: FunctionActivationStep[] = [];
      const chainOk = collectActivationStepsRecursive(p.visibleWhen, paramById, simulatedMap, steps);
      if (!chainOk) continue;

      const isAlreadySelected =
        visibleParamIds.has(p.id) && String(p.value) === String(opt.value);
      if (!isAlreadySelected) {
        steps.push({
          paramId: p.id,
          paramLabel: p.label,
          targetValue: opt.value,
          targetValueLabel: opt.label,
        });
      }
      simulatedMap.set(p.id, opt.value);

      // Count sub-parameters & KOs directly or transitively enabled by this option
      let unlockedParamCount = 0;
      let unlockedCoCount = 0;
      for (const sub of allParameters) {
        if (
          sub.id !== p.id &&
          sub.visibleWhen?.some((c) => c.paramId === p.id) &&
          isConditionsSatisfied(sub.visibleWhen, simulatedMap)
        ) {
          unlockedParamCount += 1;
        }
      }
      for (const co of allComObjects) {
        if (
          co.visibleWhen?.some((c) => c.paramId === p.id) &&
          isConditionsSatisfied(co.visibleWhen, simulatedMap)
        ) {
          unlockedCoCount += 1;
        }
      }

      const key = `OPT::${p.id}::${opt.value}`;
      if (seenKeys.has(key)) continue;
      seenKeys.add(key);

      suggestions.push({
        key,
        title: `${p.label}: ${opt.label}`,
        section: p.section,
        subSection: p.subSection,
        menuPath: p.menuPath,
        matchedText: opt.label,
        isCurrentlyActive: isAlreadySelected,
        steps,
        unlockedParamCount,
        unlockedCoCount,
      });
    }
  }

  // 2. Hidden conditional parameters whose label/section matches the query
  for (const p of allParameters) {
    if (visibleParamIds.has(p.id)) continue;
    const hay = `${p.label} ${p.name} ${p.subSection || ''} ${
      p.options?.map((o) => o.label).join(' ') || ''
    }`;
    if (!matchesQuery(hay)) continue;

    const simulatedMap = new Map(valueMap);
    const steps: FunctionActivationStep[] = [];
    const validPath = collectActivationStepsRecursive(
      p.visibleWhen,
      paramById,
      simulatedMap,
      steps
    );
    if (!validPath || steps.length === 0) continue;

    const lastStep = steps[steps.length - 1];
    const key = `PARAM::${lastStep.paramId}::${String(lastStep.targetValue)}::${p.id}`;
    if (seenKeys.has(key)) continue;
    seenKeys.add(key);

    suggestions.push({
      key,
      title: p.label,
      section: p.section,
      subSection: p.subSection,
      menuPath: p.menuPath,
      matchedText: `${lastStep.paramLabel} = ${lastStep.targetValueLabel}`,
      isCurrentlyActive: false,
      steps,
      unlockedParamCount: 1,
      unlockedCoCount: allComObjects.filter((co) =>
        co.visibleWhen?.some((c) => c.paramId === lastStep.paramId)
      ).length,
    });
  }

  return suggestions.slice(0, limit);
}

