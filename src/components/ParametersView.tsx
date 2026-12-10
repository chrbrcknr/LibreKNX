import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  ChevronsDownUp,
  ChevronsUpDown,
  Copy,
  Download,
  Link2,
  Network,
  PanelLeftClose,
  PanelLeftOpen,
  Plus,
  RotateCcw,
  Terminal,
  Trash2,
  Unlink,
} from 'lucide-react';
import {
  CatalogItem,
  ComObjectFlags,
  DeviceParameter,
  KnxDevice,
  KnxIpInterfaceConfig,
  KnxProject,
} from '../types/knx';
import { checkDptCompatibility, formatPhysicalAddress } from '../utils/knxDpt';
import { formatSpaceWithFloor } from '../core/projectCommands';
import {
  CommissioningPlan,
  copyCompatibleParameters,
  generateCommissioningPlan,
  resetDeviceParametersToDefaults,
  validateDeviceParameters,
} from '../utils/knxCommissioning';
import {
  buildClusterParameterTree,
  buildParameterMenuTree,
  describeConditions,
  findFunctionSuggestions,
  formatRelativeSubSection,
  FunctionActivationSuggestion,
  getVisibleComObjects,
  getVisibleParameters,
  groupClusterNodesForDisplay,
  normalizeParameterMenuPath,
  ParameterDisplayBranch,
  ParameterDisplayItem,
  ParameterMenuTreeNode,
} from '../utils/parameterConditions';
import { useResizableColumns } from '../hooks/useResizableColumns';
import { ParameterControl } from './ParameterControl';
import { ColumnResizeHandle, ResizableSplitHandle } from './ResizableDivider';

interface ParametersViewProps {
  project: KnxProject;
  catalog: CatalogItem[];
  ipInterface: KnxIpInterfaceConfig;
  selectedDeviceId: string | null;
  searchQuery: string;
  onSelectDevice: (id: string) => void;
  onUpdateDevice: (updated: KnxDevice) => void;
  onProgramDevice: (deviceId: string, mode?: 'full' | 'partial') => CommissioningPlan | null;
  onLinkGroupAddress: (deviceId: string, comObjectId: string, groupAddressId: string) => boolean | void;
  onUnlinkGroupAddress: (deviceId: string, comObjectId: string, groupAddressId: string) => void;
  onToggleComFlag: (
    deviceId: string,
    comObjectId: string,
    flag: keyof ComObjectFlags
  ) => void;
  onOpenIpInterface: () => void;
  onOpenCatalogForDevice?: (deviceId: string) => void;
  onNotify: (msg: string) => void;
}

export const ParametersView: React.FC<ParametersViewProps> = ({
  project,
  catalog,
  ipInterface,
  selectedDeviceId,
  searchQuery,
  onSelectDevice,
  onUpdateDevice,
  onProgramDevice,
  onLinkGroupAddress,
  onUnlinkGroupAddress,
  onToggleComFlag,
  onOpenIpInterface,
  onOpenCatalogForDevice,
  onNotify,
}) => {
  const [sidebarFilter, setSidebarFilter] = useState<'all' | 'pending'>('all');
  const [localSearch, setLocalSearch] = useState('');
  const [activeSubTab, setActiveSubTab] = useState<'params' | 'cos' | 'commissioning'>('params');
  const [showAddParam, setShowAddParam] = useState(false);
  const [newParamLabel, setNewParamLabel] = useState('');
  const [newParamType, setNewParamType] = useState<DeviceParameter['type']>('number');
  const [newParamValue, setNewParamValue] = useState('10');
  const [newParamUnit, setNewParamUnit] = useState('s');
  const [newParamMin, setNewParamMin] = useState('0');
  const [newParamMax, setNewParamMax] = useState('3600');
  const [newParamOptions, setNewParamOptions] = useState('0:Aus,1:Ein');
  const [copyTargetId, setCopyTargetId] = useState<string>('');
  const [selectedGaByCo, setSelectedGaByCo] = useState<Record<string, string>>({});
  const [linkWarningByCo, setLinkWarningByCo] = useState<Record<string, string>>({});
  const [downloadMode, setDownloadMode] = useState<'partial' | 'full'>('partial');
  const [copiedBlock, setCopiedBlock] = useState<'linux' | 'ha' | null>(null);
  const [lastExecutedPlan, setLastExecutedPlan] = useState<CommissioningPlan | null>(null);
  const [paramMenuPathFilter, setParamMenuPathFilter] = useState<string[]>([]);
  const [menuNodeExpanded, setMenuNodeExpanded] = useState<Record<string, boolean>>({});
  const [menuFilterQuery, setMenuFilterQuery] = useState<string>('');
  const [collapsedSubBlocks, setCollapsedSubBlocks] = useState<Record<string, boolean>>({});
  const [collapsedBranches, setCollapsedBranches] = useState<Record<string, boolean>>({});
  const [isSidebarCollapsed, setIsSidebarCollapsed] = useState<boolean>(false);
  const [highlightChanges, setHighlightChanges] = useState<boolean>(true);
  const [koSectionFilter, setKoSectionFilter] = useState<string>('ALL');
  const [paramSearch, setParamSearch] = useState<string>('');
  const [quickFunctionKey, setQuickFunctionKey] = useState<string | null>(null);
  const [sidebarWidth, setSidebarWidth] = useState<number>(() => {
    try {
      const saved = Number(localStorage.getItem('libreknx_param_sidebar_w_v1'));
      if (Number.isFinite(saved) && saved >= 210 && saved <= 420) return saved;
    } catch {
      // Ignore
    }
    return 256;
  });

  const handleSidebarResize = (next: number) => {
    setSidebarWidth(next);
    try {
      localStorage.setItem('libreknx_param_sidebar_w_v1', String(next));
    } catch {
      // Ignore
    }
  };

  const {
    widths: koColWidths,
    startResize: startKoResize,
    nudgeColumn: nudgeKoCol,
    resetColumn: resetKoCol,
    resetWidths: resetKoWidths,
    isModified: isKoColsModified,
  } = useResizableColumns(
    'libreknx_param_ko_cols_v1',
    {
      ko: 64,
      object: 230,
      dpt: 150,
      flags: 190,
      links: 340,
    },
    52,
    620
  );

  const sortedDevices = useMemo(() => {
    const q = (localSearch || searchQuery).trim().toLowerCase();
    return [...project.devices]
      .sort(
        (a, b) =>
          a.areaAddress - b.areaAddress ||
          a.lineAddress - b.lineAddress ||
          a.deviceAddress - b.deviceAddress
      )
      .filter((d) => {
        const pending =
          !d.programming.Adr ||
          !d.programming.Prg ||
          !d.programming.Par ||
          !d.programming.Grp;
        if (sidebarFilter === 'pending' && !pending) return false;
        if (!q) return true;
        const addr = formatPhysicalAddress(d.areaAddress, d.lineAddress, d.deviceAddress);
        return (
          addr.includes(q) ||
          d.name.toLowerCase().includes(q) ||
          d.manufacturer.toLowerCase().includes(q) ||
          d.orderNumber.toLowerCase().includes(q)
        );
      });
  }, [project.devices, localSearch, searchQuery, sidebarFilter]);

  const activeDevice =
    project.devices.find((d) => d.id === selectedDeviceId) ?? sortedDevices[0] ?? null;

  const allParamById = useMemo(() => {
    const map = new Map<string, DeviceParameter>();
    for (const p of activeDevice?.parameters ?? []) {
      map.set(p.id, p);
    }
    return map;
  }, [activeDevice?.parameters]);

  const visibleParameters = useMemo(
    () => (activeDevice ? getVisibleParameters(activeDevice.parameters) : []),
    [activeDevice]
  );

  const visibleComObjects = useMemo(
    () =>
      activeDevice
        ? getVisibleComObjects(activeDevice.comObjects, activeDevice.parameters)
        : [],
    [activeDevice]
  );

  const hiddenParameterCount = activeDevice
    ? Math.max(0, activeDevice.parameters.length - visibleParameters.length)
    : 0;

  const hiddenComObjectCount = activeDevice
    ? Math.max(0, activeDevice.comObjects.length - visibleComObjects.length)
    : 0;

  const parameterSections = useMemo(() => {
    const seen = new Set<string>();
    const list: string[] = [];
    for (const p of visibleParameters) {
      const sec = normalizeParameterMenuPath(p)[0];
      if (sec && !seen.has(sec)) {
        seen.add(sec);
        list.push(sec);
      }
    }
    return list;
  }, [visibleParameters]);

  const parameterMenuTree = useMemo(
    () => buildParameterMenuTree(visibleParameters),
    [visibleParameters]
  );

  const totalMenuTreeNodes = useMemo(() => {
    const countNodes = (nodes: ParameterMenuTreeNode[]): number =>
      nodes.reduce((sum, n) => sum + 1 + countNodes(n.children), 0);
    return countNodes(parameterMenuTree);
  }, [parameterMenuTree]);

  const activeMenuTreeNode = useMemo((): ParameterMenuTreeNode | null => {
    if (paramMenuPathFilter.length === 0) return null;
    let currentList = parameterMenuTree;
    let found: ParameterMenuTreeNode | null = null;
    for (const seg of paramMenuPathFilter) {
      const match = currentList.find((n) => n.name === seg) ?? null;
      if (!match) return null;
      found = match;
      currentList = match.children;
    }
    return found;
  }, [parameterMenuTree, paramMenuPathFilter]);

  const isParamModified = (p: DeviceParameter): boolean => {
    if (p.defaultValue === undefined) return false;
    if (p.type === 'boolean') {
      return Boolean(p.value) !== Boolean(p.defaultValue);
    }
    if (p.type === 'number') {
      return Number(p.value) !== Number(p.defaultValue);
    }
    return String(p.value) !== String(p.defaultValue);
  };

  const modifiedVisibleParamCount = useMemo(
    () => visibleParameters.filter((p) => isParamModified(p)).length,
    [visibleParameters]
  );

  useEffect(() => {
    const firstParam = activeDevice?.parameters[0];
    const firstSec = firstParam ? normalizeParameterMenuPath(firstParam)[0] : '';
    const hasNestedMenus =
      (activeDevice?.parameters.length ?? 0) > 8 ||
      (activeDevice?.parameters.some(
        (p) => (p.menuPath?.length ?? 0) > 1 || Boolean(p.subSection?.trim())
      ) ??
        false);
    setParamMenuPathFilter(hasNestedMenus && firstSec ? [firstSec] : []);
    setMenuNodeExpanded({});
    setMenuFilterQuery('');
    setCollapsedSubBlocks({});
    setCollapsedBranches({});
    setKoSectionFilter('ALL');
    setParamSearch('');
    setQuickFunctionKey(null);
  }, [activeDevice?.id]);

  const koSections = useMemo(() => {
    const seen = new Set<string>();
    const list: string[] = [];
    for (const co of visibleComObjects) {
      const sec = co.section?.trim();
      if (sec && !seen.has(sec)) {
        seen.add(sec);
        list.push(sec);
      }
    }
    return list;
  }, [visibleComObjects]);

  useEffect(() => {
    if (paramMenuPathFilter.length === 0) return;
    const existsInVisible = visibleParameters.some((p) => {
      const path = normalizeParameterMenuPath(p);
      return paramMenuPathFilter.every((seg, idx) => path[idx] === seg);
    });
    if (!existsInVisible) {
      if (
        paramMenuPathFilter.length > 1 &&
        visibleParameters.some((p) => normalizeParameterMenuPath(p)[0] === paramMenuPathFilter[0])
      ) {
        setParamMenuPathFilter([paramMenuPathFilter[0]]);
      } else {
        setParamMenuPathFilter(parameterSections[0] ? [parameterSections[0]] : []);
      }
    }
  }, [paramMenuPathFilter, parameterSections, visibleParameters]);

  useEffect(() => {
    if (
      koSectionFilter !== 'ALL' &&
      koSectionFilter !== 'Allgemein' &&
      !koSections.includes(koSectionFilter)
    ) {
      setKoSectionFilter('ALL');
    }
  }, [koSectionFilter, koSections]);

  const filteredVisibleParameters = useMemo(() => {
    const qTokens = paramSearch
      .trim()
      .toLowerCase()
      .split(/[\s,/]+/)
      .filter((t) => t.length >= 2 || paramSearch.trim().length < 2)
      .filter(Boolean);
    return visibleParameters.filter((p) => {
      // When searching, search across all sections so matches in other menus are immediately visible
      if (qTokens.length === 0 && paramMenuPathFilter.length > 0) {
        const path = normalizeParameterMenuPath(p);
        if (!paramMenuPathFilter.every((seg, idx) => path[idx] === seg)) {
          return false;
        }
      }
      if (qTokens.length === 0) return true;
      const optionLabels = p.options ? p.options.map((o) => o.label).join(' ') : '';
      const haystack = `${p.label} ${p.name} ${p.section ?? ''} ${p.subSection ?? ''} ${optionLabels}`.toLowerCase();
      return qTokens.some((tok) => haystack.includes(tok));
    });
  }, [visibleParameters, paramMenuPathFilter, paramSearch]);

  const functionSuggestions = useMemo(() => {
    if (!activeDevice || !paramSearch.trim()) return [];
    return findFunctionSuggestions(activeDevice.parameters, activeDevice.comObjects, paramSearch);
  }, [activeDevice, paramSearch]);

  const quickFunctionPresets = useMemo(() => {
    if (!activeDevice) return [];
    const allPresets = [
      { key: 'light', label: 'Licht / Schalten', query: 'Schalten Licht' },
      { key: 'dim', label: 'Dimmen', query: 'Dimmen Heller Nacht' },
      { key: 'blind', label: 'Rollladen / Jalousie', query: 'Rollladen Jalousie Beschattung Behang Lamelle' },
      { key: 'color', label: 'Farbsteuerung', query: 'Farb RGB HSV Tunable' },
      { key: 'scene', label: 'Szene', query: 'Szene' },
      { key: 'time', label: 'Zeit / Verzögerung', query: 'Nachlauf Verzögerung Zeit Fahrzeit' },
      { key: 'hvac', label: 'Heizung / Temp.', query: 'Temperatur Sollwert Ventil Heiz' },
      { key: 'safety', label: 'Sperre / Alarm', query: 'Sperre Wind Alarm Sicherheit Wiederkehr' },
    ];
    const corpus = [
      ...activeDevice.parameters.map(
        (p) =>
          `${p.label} ${p.name} ${p.section ?? ''} ${p.subSection ?? ''} ${
            p.options?.map((o) => o.label).join(' ') ?? ''
          }`
      ),
      ...activeDevice.comObjects.map((co) => `${co.name} ${co.functionText}`),
    ]
      .join(' ')
      .toLowerCase();

    const matched = allPresets.filter((preset) =>
      preset.query
        .toLowerCase()
        .split(/\s+/)
        .some((tok) => corpus.includes(tok))
    );
    return matched.slice(0, 6);
  }, [activeDevice]);

  const showQuickFunctionBar = Boolean(
    activeDevice &&
      quickFunctionPresets.length > 0 &&
      (activeDevice.parameters.length > 8 || Boolean(paramSearch.trim()))
  );

  const filteredVisibleComObjects = useMemo(() => {
    if (koSectionFilter === 'ALL') return visibleComObjects;
    return visibleComObjects.filter(
      (co) => (co.section?.trim() || 'Allgemein') === koSectionFilter
    );
  }, [visibleComObjects, koSectionFilter]);

  const groupedParameters = useMemo(() => {
    const allParams = activeDevice?.parameters ?? [];
    const allComObjects = activeDevice?.comObjects ?? [];
    const hasNamedSections =
      parameterSections.length > 0 || visibleComObjects.some((co) => Boolean(co.section?.trim()));
    const q = paramSearch.trim();

    const buildGroup = (section: string, items: DeviceParameter[]) => {
      const subMap = new Map<string, DeviceParameter[]>();
      for (const p of items) {
        const sub = p.subSection?.trim() || '';
        const bucket = subMap.get(sub);
        if (bucket) {
          bucket.push(p);
        } else {
          subMap.set(sub, [p]);
        }
      }

      const subClusters = Array.from(subMap.entries()).map(([subSection, subItems]) => {
        const nodes = buildClusterParameterTree(
          subItems,
          allParams,
          visibleComObjects,
          allComObjects
        );
        return {
          subSection,
          displaySubSection: q
            ? subSection
            : formatRelativeSubSection(subSection, paramMenuPathFilter, section),
          nodes,
          displayItems: groupClusterNodesForDisplay(nodes),
        };
      });

      let clusterCos =
        section && hasNamedSections
          ? visibleComObjects.filter((co) => (co.section?.trim() || 'Allgemein') === section)
          : visibleComObjects;

      if (!q && paramMenuPathFilter.length > 1 && section === paramMenuPathFilter[0] && clusterCos.length > 0) {
        const filterSegs = paramMenuPathFilter.slice(1).map((s) => s.toLowerCase());
        const subCos = clusterCos.filter((co) => {
          const coSubParts = (co.subSection?.trim() || '')
            .split(' · ')
            .map((s) => s.trim().toLowerCase())
            .filter(Boolean);
          return filterSegs.every((seg, i) => coSubParts[i] === seg);
        });
        if (subCos.length > 0) {
          clusterCos = subCos;
        }
      }

      return {
        section,
        totalCount: items.length,
        subClusters,
        clusterCos,
      };
    };

    if (parameterSections.length === 0) {
      return [buildGroup('', filteredVisibleParameters)];
    }

    const groups = new Map<string, DeviceParameter[]>();
    for (const p of filteredVisibleParameters) {
      const sec = normalizeParameterMenuPath(p)[0] || 'Allgemein';
      const bucket = groups.get(sec);
      if (bucket) {
        bucket.push(p);
      } else {
        groups.set(sec, [p]);
      }
    }
    return Array.from(groups.entries()).map(([section, items]) => buildGroup(section, items));
  }, [
    activeDevice?.comObjects,
    activeDevice?.parameters,
    filteredVisibleParameters,
    paramSearch,
    paramMenuPathFilter,
    parameterSections.length,
    visibleComObjects,
  ]);

  const validationIssues = useMemo(
    () => (activeDevice ? validateDeviceParameters(activeDevice, project) : []),
    [activeDevice, project]
  );

  const errorIssues = validationIssues.filter((i) => i.severity === 'error');
  const warningIssues = validationIssues.filter((i) => i.severity === 'warning');

  const livePlan = useMemo(
    () =>
      activeDevice
        ? generateCommissioningPlan(activeDevice, project, downloadMode, 1, ipInterface)
        : null,
    [activeDevice, project, downloadMode, ipInterface]
  );

  const handleUpdateParameterValue = (
    paramId: string,
    nextVal: string | number | boolean
  ) => {
    if (!activeDevice) return;
    onUpdateDevice({
      ...activeDevice,
      parameters: activeDevice.parameters.map((p) =>
        p.id === paramId ? { ...p, value: nextVal } : p
      ),
      programming: { ...activeDevice.programming, Par: false },
    });
  };

  const handleActivateFunctionSuggestion = (sugg: FunctionActivationSuggestion) => {
    if (!activeDevice) return;
    if (sugg.steps.length > 0) {
      const stepValueById = new Map<string, string | number | boolean>();
      for (const st of sugg.steps) {
        stepValueById.set(st.paramId, st.targetValue);
      }
      onUpdateDevice({
        ...activeDevice,
        parameters: activeDevice.parameters.map((p) =>
          stepValueById.has(p.id) ? { ...p, value: stepValueById.get(p.id)! } : p
        ),
        programming: { ...activeDevice.programming, Par: false },
      });
      onNotify(`„${sugg.title}“ aktiviert.`);
    }
    const targetPath =
      sugg.menuPath && sugg.menuPath.length > 0
        ? sugg.menuPath
        : [
            sugg.section || 'Allgemein',
            ...(sugg.subSection ? [sugg.subSection.split(' · ')[0].trim()] : []),
          ].filter(Boolean);
    setParamMenuPathFilter(targetPath);
    if (targetPath.length > 0) {
      const updates: Record<string, boolean> = {};
      for (let i = 0; i < targetPath.length; i++) {
        updates[targetPath.slice(0, i + 1).join('::')] = true;
      }
      setMenuNodeExpanded((prev) => ({ ...prev, ...updates }));
    }
    setParamSearch('');
    setQuickFunctionKey(null);
  };

  const handleResetParameters = () => {
    if (!activeDevice) return;
    const resetDev = resetDeviceParametersToDefaults(activeDevice, catalog);
    onUpdateDevice(resetDev);
    onNotify(`Parameter von „${activeDevice.name}“ auf Standardwerte zurückgesetzt.`);
  };

  const handleAddCustomParameter = (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeDevice || !newParamLabel.trim()) return;

    const id = `P-CUSTOM-${Date.now().toString(36)}`;
    const cleanName = newParamLabel
      .trim()
      .replace(/[^a-zA-Z0-9]+/g, '_')
      .slice(0, 28);

    let newParam: DeviceParameter;
    if (newParamType === 'number') {
      newParam = {
        id,
        name: cleanName || id,
        label: newParamLabel.trim(),
        type: 'number',
        value: Number(newParamValue) || 0,
        unit: newParamUnit.trim() || undefined,
        min: newParamMin !== '' ? Number(newParamMin) : undefined,
        max: newParamMax !== '' ? Number(newParamMax) : undefined,
      };
    } else if (newParamType === 'boolean') {
      newParam = {
        id,
        name: cleanName || id,
        label: newParamLabel.trim(),
        type: 'boolean',
        value: newParamValue === 'true' || newParamValue === '1',
      };
    } else if (newParamType === 'select') {
      const parsedOpts = newParamOptions
        .split(',')
        .map((pair) => pair.trim())
        .filter(Boolean)
        .map((pair, idx) => {
          const [val, lbl] = pair.includes(':') ? pair.split(':') : [String(idx), pair];
          return { value: val.trim(), label: (lbl ?? val).trim() };
        });
      const safeOpts =
        parsedOpts.length > 0
          ? parsedOpts
          : [
              { value: '0', label: 'Deaktiviert' },
              { value: '1', label: 'Aktiviert' },
            ];
      newParam = {
        id,
        name: cleanName || id,
        label: newParamLabel.trim(),
        type: 'select',
        value: safeOpts[0].value,
        options: safeOpts,
      };
    } else {
      newParam = {
        id,
        name: cleanName || id,
        label: newParamLabel.trim(),
        type: 'text',
        value: newParamValue,
      };
    }

    onUpdateDevice({
      ...activeDevice,
      parameters: [...activeDevice.parameters, newParam],
      programming: { ...activeDevice.programming, Par: false },
    });
    setNewParamLabel('');
    setShowAddParam(false);
    onNotify(`Parameter „${newParam.label}“ zu ${activeDevice.name} hinzugefügt.`);
  };

  const handleDeleteParameter = (paramId: string) => {
    if (!activeDevice) return;
    onUpdateDevice({
      ...activeDevice,
      parameters: activeDevice.parameters.filter((p) => p.id !== paramId),
      programming: { ...activeDevice.programming, Par: false },
    });
  };

  const handleCopyParametersToTarget = () => {
    if (!activeDevice) return;
    const otherDevices = project.devices.filter((d) => d.id !== activeDevice.id);
    const targetId = copyTargetId || otherDevices[0]?.id;
    const target = project.devices.find((d) => d.id === targetId);
    if (!target) return;

    const { updated, copiedCount } = copyCompatibleParameters(activeDevice, target);
    if (copiedCount === 0) {
      onNotify(
        `Keine kompatiblen Parameter zwischen „${activeDevice.name}“ und „${target.name}“ gefunden.`
      );
      return;
    }
    onUpdateDevice(updated);
    onNotify(
      `${copiedCount} kompatible Parameter von ${activeDevice.name} auf ${target.name} übertragen.`
    );
  };

  const handleExecuteProgramming = (mode: 'full' | 'partial') => {
    if (!activeDevice) return;
    if (errorIssues.length > 0) {
      onNotify(`Programmierung blockiert: ${errorIssues[0].message}`);
      return;
    }
    const executed = onProgramDevice(activeDevice.id, mode);
    if (executed) {
      setLastExecutedPlan(executed);
    }
  };

  const handleCopyText = async (text: string, which: 'linux' | 'ha') => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedBlock(which);
      window.setTimeout(() => setCopiedBlock(null), 2000);
    } catch {
      // Ignore clipboard failure
    }
  };

  const flagOrder: { key: keyof ComObjectFlags; labelDe: string; title: string }[] = [
    { key: 'C', labelDe: 'K', title: 'Kommunikation (Communication)' },
    { key: 'R', labelDe: 'L', title: 'Lesen (Read)' },
    { key: 'W', labelDe: 'S', title: 'Schreiben (Write)' },
    { key: 'T', labelDe: 'Ü', title: 'Übertragen (Transmit)' },
    { key: 'U', labelDe: 'A', title: 'Aktualisieren (Update)' },
    { key: 'I', labelDe: 'I', title: 'Initialisieren (Init)' },
  ];

  const otherDevices = activeDevice
    ? project.devices.filter((d) => d.id !== activeDevice.id)
    : [];

  const sidebarStyle = { ['--param-sidebar-w' as string]: `${sidebarWidth}px` } as React.CSSProperties;

  return (
    <div className="flex-1 flex flex-col lg:flex-row min-h-0 overflow-hidden">
      {/* Left Device Sidebar */}
      {!isSidebarCollapsed && (
        <>
          <aside
            aria-label="Komponentenauswahl zur Parametrierung"
            style={sidebarStyle}
            className="w-full lg:w-[var(--param-sidebar-w)] shrink-0 bg-white dark:bg-slate-900 border-b lg:border-b-0 lg:border-r border-slate-200 dark:border-slate-800 flex flex-col max-h-64 lg:max-h-none overflow-hidden"
          >
            <div className="p-3 border-b border-slate-200 dark:border-slate-800 space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <h2 className="text-xs font-semibold text-slate-700 dark:text-slate-300 truncate">
                  Komponenten ({project.devices.length})
                </h2>
                <div className="flex items-center gap-1 shrink-0">
                  <div className="flex items-center p-0.5 bg-slate-100 dark:bg-slate-800 rounded">
                    <button
                      type="button"
                      onClick={() => setSidebarFilter('all')}
                      className={`px-2 py-0.5 text-[11px] font-medium rounded whitespace-nowrap ${
                        sidebarFilter === 'all'
                          ? 'bg-white dark:bg-slate-700 text-slate-900 dark:text-white'
                          : 'text-slate-600 dark:text-slate-400'
                      }`}
                    >
                      Alle
                    </button>
                    <button
                      type="button"
                      onClick={() => setSidebarFilter('pending')}
                      className={`px-2 py-0.5 text-[11px] font-medium rounded whitespace-nowrap ${
                        sidebarFilter === 'pending'
                          ? 'bg-white dark:bg-slate-700 text-slate-900 dark:text-white'
                          : 'text-slate-600 dark:text-slate-400'
                      }`}
                    >
                      Offen
                    </button>
                  </div>
                  <button
                    type="button"
                    onClick={() => setIsSidebarCollapsed(true)}
                    title="Komponentenliste einklappen (mehr Platz für Parameter)"
                    aria-label="Komponentenliste einklappen"
                    className="hidden lg:inline-flex p-1 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 rounded hover:bg-slate-100 dark:hover:bg-slate-800"
                  >
                    <PanelLeftClose className="w-3.5 h-3.5" aria-hidden="true" />
                  </button>
                </div>
              </div>
              <div>
                <label htmlFor="param-device-filter" className="sr-only">
                  Gerät suchen
                </label>
            <input
              id="param-device-filter"
              type="search"
              value={localSearch}
              onChange={(e) => setLocalSearch(e.target.value)}
              placeholder="Gerät, Adresse, Hersteller..."
              className="w-full px-2.5 py-1.5 text-xs bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded text-slate-900 dark:text-slate-100"
            />
          </div>
        </div>

        <div className="flex-1 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800">
          {sortedDevices.length === 0 ? (
            <div className="p-4 text-xs text-slate-500 dark:text-slate-400 text-center">
              Keine passenden Komponenten gefunden.
            </div>
          ) : (
            sortedDevices.map((dev) => {
              const addr = formatPhysicalAddress(
                dev.areaAddress,
                dev.lineAddress,
                dev.deviceAddress
              );
              const isSelected = activeDevice?.id === dev.id;
              const synced =
                dev.programming.Adr &&
                dev.programming.Prg &&
                dev.programming.Par &&
                dev.programming.Grp;
              return (
                <button
                  key={dev.id}
                  type="button"
                  onClick={() => {
                    onSelectDevice(dev.id);
                    setLastExecutedPlan(null);
                    setLinkWarningByCo({});
                  }}
                  className={`w-full text-left px-3.5 py-2.5 transition-colors ${
                    isSelected
                      ? 'bg-sky-50 dark:bg-sky-950/50 text-sky-950 dark:text-sky-100'
                      : 'hover:bg-slate-50 dark:hover:bg-slate-800/50 text-slate-800 dark:text-slate-200'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2 text-[11px] font-mono tabular-nums">
                    <span className="font-semibold text-indigo-700 dark:text-indigo-400">
                      PA {addr}
                    </span>
                    <span
                      className={
                        synced
                          ? 'text-emerald-700 dark:text-emerald-400'
                          : 'text-amber-600 dark:text-amber-400 font-semibold'
                      }
                    >
                      {synced ? 'Aktuell ✓' : 'Download ○'}
                    </span>
                  </div>
                  <div className="text-xs font-medium truncate mt-0.5">{dev.name}</div>
                  <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate tabular-nums">
                    {dev.manufacturer} · {getVisibleParameters(dev.parameters).length} Parameter ·{' '}
                    {getVisibleComObjects(dev.comObjects, dev.parameters).length} KOs
                  </div>
                </button>
              );
            })
          )}
        </div>
          </aside>

          <ResizableSplitHandle
            label="Breite der Komponentenliste anpassen"
            width={sidebarWidth}
            defaultWidth={256}
            minWidth={210}
            maxWidth={420}
            side="left"
            onResize={handleSidebarResize}
          />
        </>
      )}

      {/* Main Parameterization & Commissioning Canvas */}
      <main className="flex-1 overflow-y-auto p-4 sm:p-6 space-y-5 bg-slate-50 dark:bg-slate-950">
        {!activeDevice ? (
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-8 text-center max-w-lg mx-auto">
            <h1 className="text-base font-semibold text-slate-900 dark:text-slate-100 mb-1">
              Keine Komponente ausgewählt
            </h1>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Wähle links eine Komponente aus oder füge in der Topologie neue KNX-Geräte aus dem Produktkatalog hinzu.
            </p>
          </div>
        ) : (
          <>
            {/* Device Header */}
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-5">
              <div className="flex flex-wrap items-start justify-between gap-4">
                <div className="min-w-0 space-y-1">
                  <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                    {isSidebarCollapsed && (
                      <button
                        type="button"
                        onClick={() => setIsSidebarCollapsed(false)}
                        className="inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-medium bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 rounded border border-slate-200 dark:border-slate-700"
                      >
                        <PanelLeftOpen className="w-3.5 h-3.5" aria-hidden="true" />
                        Komponenten ({project.devices.length})
                      </button>
                    )}
                    <span
                      title="Physikalische Adresse (Hardware: Bereich.Linie.Gerät)"
                      className="font-mono font-semibold text-indigo-700 dark:text-indigo-400"
                    >
                      PA {formatPhysicalAddress(
                        activeDevice.areaAddress,
                        activeDevice.lineAddress,
                        activeDevice.deviceAddress
                      )}
                    </span>
                    <span aria-hidden="true">·</span>
                    <span>{activeDevice.manufacturer}</span>
                    <span aria-hidden="true">·</span>
                    <span className="font-mono">{activeDevice.orderNumber}</span>
                    <span aria-hidden="true">·</span>
                    <span>{activeDevice.medium}</span>
                    {activeDevice.roomId && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span>{formatSpaceWithFloor(activeDevice.roomId, project.spaces)}</span>
                      </>
                    )}
                  </div>
                  <h1 className="text-xl font-bold text-slate-900 dark:text-slate-100 text-balance">
                    {activeDevice.name}
                  </h1>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    {activeDevice.description || 'KNX Busteilnehmer'}
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-2 w-full sm:w-auto min-w-0">
                  <button
                    type="button"
                    onClick={handleResetParameters}
                    className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 rounded-md whitespace-nowrap"
                  >
                    <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
                    Standardwerte
                  </button>
                  <button
                    type="button"
                    onClick={() => setShowAddParam((v) => !v)}
                    className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 rounded-md whitespace-nowrap"
                  >
                    <Plus className="w-3.5 h-3.5" aria-hidden="true" />
                    Parameter +
                  </button>
                  <button
                    type="button"
                    onClick={() => handleExecuteProgramming('partial')}
                    disabled={errorIssues.length > 0}
                    title="Nur geänderte Parameter & GAs auf den Bus laden"
                    className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-700 disabled:opacity-50 text-slate-800 dark:text-slate-100 rounded-md whitespace-nowrap"
                  >
                    <Download className="w-3.5 h-3.5 text-sky-700 dark:text-sky-400" aria-hidden="true" />
                    Download (Teil)
                  </button>
                  <button
                    type="button"
                    onClick={() => handleExecuteProgramming('full')}
                    disabled={errorIssues.length > 0}
                    title="Vollständigen Download (PA, Parameter & GAs) auf das Gerät ausführen"
                    className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold bg-sky-700 hover:bg-sky-800 disabled:opacity-50 text-white rounded-md whitespace-nowrap"
                  >
                    <Download className="w-3.5 h-3.5" aria-hidden="true" />
                    Download
                  </button>
                </div>
              </div>

              {/* Status Flags Strip */}
              <div className="mt-4 pt-3 border-t border-slate-100 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3 text-xs">
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1 font-mono tabular-nums">
                  <span className="font-sans text-slate-500 dark:text-slate-400">
                    Programmierstatus:
                  </span>
                  {(['Adr', 'Prg', 'Par', 'Grp', 'Cfg'] as const).map((flag) => (
                    <span
                      key={flag}
                      className={`inline-flex items-center gap-0.5 ${
                        activeDevice.programming[flag]
                          ? 'text-emerald-700 dark:text-emerald-400 font-semibold'
                          : 'text-amber-600 dark:text-amber-400 font-semibold'
                      }`}
                    >
                      <span>{flag}</span>
                      <span aria-hidden="true">{activeDevice.programming[flag] ? '✓' : '○'}</span>
                    </span>
                  ))}
                </div>
                <div className="text-slate-500 dark:text-slate-400 font-mono tabular-nums">
                  Image-Prüfsumme: 0x{livePlan?.parameterImageHex.split(' ').at(-1) ?? '00'}
                </div>
              </div>
            </div>

            {/* Validation Issues */}
            {(errorIssues.length > 0 || warningIssues.length > 0) && (
              <div className="space-y-2">
                {errorIssues.map((issue, i) => (
                  <div
                    key={`err-${i}`}
                    role="alert"
                    className="flex items-start gap-2 px-4 py-2.5 rounded-lg bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-900 text-xs text-rose-800 dark:text-rose-200"
                  >
                    <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
                    <span>{issue.message}</span>
                  </div>
                ))}
                {warningIssues.map((issue, i) => (
                  <div
                    key={`warn-${i}`}
                    className="flex items-start gap-2 px-4 py-2.5 rounded-lg bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-900 text-xs text-amber-800 dark:text-amber-200"
                  >
                    <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
                    <span>{issue.message}</span>
                  </div>
                ))}
              </div>
            )}

            {/* Last Executed Programming Confirmation */}
            {lastExecutedPlan && lastExecutedPlan.deviceId === activeDevice.id && (
              <div
                role="status"
                className="flex items-start gap-2.5 px-4 py-3 rounded-lg bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-900 text-xs text-emerald-900 dark:text-emerald-200"
              >
                <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
                <div>
                  <span className="font-semibold">
                    Inbetriebnahme für {lastExecutedPlan.physicalAddress} abgeschlossen:
                  </span>{' '}
                  {lastExecutedPlan.steps.length} KNX-Management-Schritte ausgeführt,{' '}
                  {lastExecutedPlan.parameterCount} Parameter &amp;{' '}
                  {lastExecutedPlan.linkedComObjectCount} KO-Verknüpfungen geschrieben und in den
                  Bus-Monitor protokolliert.
                </div>
              </div>
            )}

            {/* Add Custom Parameter Inline Form */}
            {showAddParam && (
              <form
                onSubmit={handleAddCustomParameter}
                className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-4 space-y-3"
              >
                <h2 className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                  Neuen Geräteparameter definieren
                </h2>
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                  <div>
                    <label htmlFor="new-param-label" className="block text-[11px] font-medium text-slate-500 mb-1">
                      Bezeichnung
                    </label>
                    <input
                      id="new-param-label"
                      type="text"
                      required
                      value={newParamLabel}
                      onChange={(e) => setNewParamLabel(e.target.value)}
                      placeholder="z. B. Einschaltverzögerung"
                      className="w-full px-2.5 py-1.5 text-xs bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded"
                    />
                  </div>
                  <div>
                    <label htmlFor="new-param-type" className="block text-[11px] font-medium text-slate-500 mb-1">
                      Datentyp
                    </label>
                    <select
                      id="new-param-type"
                      value={newParamType}
                      onChange={(e) =>
                        setNewParamType(e.target.value as DeviceParameter['type'])
                      }
                      className="w-full px-2.5 py-1.5 text-xs bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded"
                    >
                      <option value="number">Zahlenwert (Number)</option>
                      <option value="select">Auswahlliste (Enum)</option>
                      <option value="boolean">Schalter (Ja/Nein)</option>
                      <option value="text">Freitext</option>
                    </select>
                  </div>
                  {newParamType === 'select' ? (
                    <div className="sm:col-span-2">
                      <label htmlFor="new-param-opts" className="block text-[11px] font-medium text-slate-500 mb-1">
                        Optionen (wert:Label, kommagetrennt)
                      </label>
                      <input
                        id="new-param-opts"
                        type="text"
                        value={newParamOptions}
                        onChange={(e) => setNewParamOptions(e.target.value)}
                        className="w-full px-2.5 py-1.5 text-xs font-mono bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded"
                      />
                    </div>
                  ) : (
                    <>
                      <div>
                        <label htmlFor="new-param-val" className="block text-[11px] font-medium text-slate-500 mb-1">
                          Standardwert
                        </label>
                        <input
                          id="new-param-val"
                          type="text"
                          value={newParamValue}
                          onChange={(e) => setNewParamValue(e.target.value)}
                          className="w-full px-2.5 py-1.5 text-xs font-mono bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded"
                        />
                      </div>
                      {newParamType === 'number' && (
                        <div className="grid grid-cols-3 gap-1.5">
                          <div>
                            <label htmlFor="new-param-min" className="block text-[11px] font-medium text-slate-500 mb-1">
                              Min
                            </label>
                            <input
                              id="new-param-min"
                              type="number"
                              value={newParamMin}
                              onChange={(e) => setNewParamMin(e.target.value)}
                              className="w-full px-2 py-1.5 text-xs font-mono bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded"
                            />
                          </div>
                          <div>
                            <label htmlFor="new-param-max" className="block text-[11px] font-medium text-slate-500 mb-1">
                              Max
                            </label>
                            <input
                              id="new-param-max"
                              type="number"
                              value={newParamMax}
                              onChange={(e) => setNewParamMax(e.target.value)}
                              className="w-full px-2 py-1.5 text-xs font-mono bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded"
                            />
                          </div>
                          <div>
                            <label htmlFor="new-param-unit" className="block text-[11px] font-medium text-slate-500 mb-1">
                              Einheit
                            </label>
                            <input
                              id="new-param-unit"
                              type="text"
                              value={newParamUnit}
                              onChange={(e) => setNewParamUnit(e.target.value)}
                              className="w-full px-2 py-1.5 text-xs font-mono bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded"
                            />
                          </div>
                        </div>
                      )}
                    </>
                  )}
                </div>
                <div className="flex items-center justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => setShowAddParam(false)}
                    className="px-3 py-1.5 text-xs font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 rounded"
                  >
                    Abbrechen
                  </button>
                  <button
                    type="submit"
                    className="px-3 py-1.5 text-xs font-semibold bg-sky-700 hover:bg-sky-800 text-white rounded"
                  >
                    Parameter speichern
                  </button>
                </div>
              </form>
            )}

            {/* Sub-Tabs */}
            <div
              role="tablist"
              aria-label="Komponenten-Konfigurationsbereiche"
              className="flex border-b border-slate-200 dark:border-slate-800 gap-6"
            >
              <button
                type="button"
                role="tab"
                aria-selected={activeSubTab === 'params'}
                onClick={() => setActiveSubTab('params')}
                className={`pb-2.5 text-xs font-semibold border-b-2 transition-colors whitespace-nowrap ${
                  activeSubTab === 'params'
                    ? 'border-sky-600 text-sky-700 dark:text-sky-300'
                    : 'border-transparent text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                }`}
              >
                Parameter ({visibleParameters.length})
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={activeSubTab === 'cos'}
                onClick={() => setActiveSubTab('cos')}
                className={`pb-2.5 text-xs font-semibold border-b-2 transition-colors whitespace-nowrap ${
                  activeSubTab === 'cos'
                    ? 'border-sky-600 text-sky-700 dark:text-sky-300'
                    : 'border-transparent text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                }`}
              >
                KOs &amp; Gruppenadressen ({visibleComObjects.length})
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={activeSubTab === 'commissioning'}
                onClick={() => setActiveSubTab('commissioning')}
                className={`pb-2.5 text-xs font-semibold border-b-2 transition-colors whitespace-nowrap ${
                  activeSubTab === 'commissioning'
                    ? 'border-sky-600 text-sky-700 dark:text-sky-300'
                    : 'border-transparent text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                }`}
              >
                Programmierung (Linux knxd &amp; HA)
              </button>
            </div>

            {/* Tab 1: Parameters Sheet */}
            {activeSubTab === 'params' && (
              <div className="space-y-4">
                {activeDevice.parameters.length === 0 ? (
                  <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-8 text-center space-y-3">
                    <p className="text-sm font-medium text-slate-800 dark:text-slate-200">
                      Noch keine Geräteparameter definiert
                    </p>
                    <p className="text-xs text-slate-500 dark:text-slate-400 max-w-md mx-auto">
                      Importiere eine Hersteller-.knxprod Datei im Produktkatalog und verknüpfe sie direkt mit diesem Gerät, oder füge über „Parameter +“ eigene Konfigurationswerte hinzu.
                    </p>
                    {onOpenCatalogForDevice && (
                      <button
                        type="button"
                        onClick={() => onOpenCatalogForDevice(activeDevice.id)}
                        className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold bg-sky-700 hover:bg-sky-800 text-white rounded-md transition-colors"
                      >
                        <Link2 className="w-3.5 h-3.5" aria-hidden="true" />
                        Produktdatenbank / .knxprod mit diesem Gerät verknüpfen
                      </button>
                    )}
                  </div>
                ) : (
                  <>
                    {/* ETS Parameter Toolbar: Status, Änderungen hervorheben, Quick Function Finder & Search */}
                    <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg px-4 py-3 space-y-2.5">
                      <div className="flex flex-wrap items-center justify-between gap-3">
                        <div className="flex flex-wrap items-center gap-3">
                          <div className="text-xs text-slate-600 dark:text-slate-300 tabular-nums">
                            <span className="font-semibold text-slate-900 dark:text-slate-100">
                              {visibleParameters.length} aktive Parameter
                            </span>
                            {hiddenParameterCount > 0 && (
                              <span className="text-slate-500 dark:text-slate-400">
                                {' '}
                                · {hiddenParameterCount} je nach Modus einblendbar
                              </span>
                            )}
                          </div>
                          <button
                            type="button"
                            aria-pressed={highlightChanges}
                            onClick={() => setHighlightChanges((v) => !v)}
                            className={`px-2.5 py-1 text-[11px] font-medium rounded border transition-colors whitespace-nowrap tabular-nums ${
                              highlightChanges
                                ? 'bg-amber-100/90 dark:bg-amber-950/60 border-amber-300 dark:border-amber-700 text-amber-950 dark:text-amber-200'
                                : 'bg-slate-50 dark:bg-slate-950 border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800'
                            }`}
                          >
                            Änderungen hervorheben
                            {modifiedVisibleParamCount > 0 ? ` (${modifiedVisibleParamCount})` : ''}
                          </button>
                        </div>
                        <div className="w-full sm:w-80">
                          <label htmlFor="param-search-input" className="sr-only">
                            Parameter durchsuchen
                          </label>
                          <input
                            id="param-search-input"
                            type="search"
                            value={paramSearch}
                            onChange={(e) => {
                              setParamSearch(e.target.value);
                              setQuickFunctionKey(null);
                            }}
                            placeholder="Funktion suchen (z. B. Rollladen, Licht, Zeit)..."
                            className="w-full px-3 py-1.5 text-xs bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded-md text-slate-900 dark:text-slate-100"
                          />
                        </div>
                      </div>

                      {showQuickFunctionBar && (
                        <div className="flex flex-wrap items-center gap-1.5 pt-2 border-t border-slate-100 dark:border-slate-800">
                          <span className="text-[11px] font-medium text-slate-500 dark:text-slate-400 mr-1">
                            Funktion finden:
                          </span>
                          {quickFunctionPresets.map((preset) => {
                            const isActive = quickFunctionKey === preset.key;
                            return (
                              <button
                                key={preset.key}
                                type="button"
                                aria-pressed={isActive}
                                onClick={() => {
                                  if (isActive) {
                                    setQuickFunctionKey(null);
                                    setParamSearch('');
                                  } else {
                                    setQuickFunctionKey(preset.key);
                                    setParamSearch(preset.query);
                                  }
                                }}
                                className={`px-2.5 py-1 text-[11px] font-medium rounded border transition-colors whitespace-nowrap shrink-0 ${
                                  isActive
                                    ? 'bg-sky-700 text-white border-sky-700 dark:bg-sky-600 dark:border-sky-600'
                                    : 'bg-slate-50 dark:bg-slate-950 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800'
                                }`}
                              >
                                {preset.label}
                              </button>
                            );
                          })}
                          {paramSearch.trim() && (
                            <button
                              type="button"
                              onClick={() => {
                                setParamSearch('');
                                setQuickFunctionKey(null);
                              }}
                              className="px-2 py-1 text-[11px] text-sky-700 dark:text-sky-400 hover:underline whitespace-nowrap shrink-0"
                            >
                              Suche zurücksetzen
                            </button>
                          )}
                        </div>
                      )}
                    </div>

                    <div className="flex flex-col lg:flex-row items-start gap-4">
                      {/* ETS-Style Left Recursive Function & Channel Tree */}
                      {(parameterMenuTree.length > 1 ||
                        (parameterMenuTree[0]?.children.length ?? 0) > 0) && (() => {
                        const menuFilterLower = menuFilterQuery.trim().toLowerCase();
                        const nodeMatchesFilter = (node: ParameterMenuTreeNode): boolean => {
                          if (!menuFilterLower) return true;
                          if (node.name.toLowerCase().includes(menuFilterLower)) return true;
                          return node.children.some((c) => nodeMatchesFilter(c));
                        };
                        const allParentKeys: string[] = [];
                        const collectParentKeys = (nodes: ParameterMenuTreeNode[]) => {
                          for (const n of nodes) {
                            if (n.children.length > 0) {
                              allParentKeys.push(n.key);
                              collectParentKeys(n.children);
                            }
                          }
                        };
                        collectParentKeys(parameterMenuTree);

                        const isMenuNodeOpen = (node: ParameterMenuTreeNode, level: number): boolean => {
                          if (menuFilterLower) return true;
                          const explicit = menuNodeExpanded[node.key];
                          if (explicit !== undefined) return explicit;
                          const onActivePath =
                            !paramSearch.trim() &&
                            paramMenuPathFilter.length >= node.path.length &&
                            node.path.every((seg, i) => paramMenuPathFilter[i] === seg);
                          if (onActivePath) return true;
                          return level === 0 && totalMenuTreeNodes <= 14;
                        };

                        const anyExpanded = allParentKeys.some((k) => {
                          const node = (() => {
                            const walk = (list: ParameterMenuTreeNode[]): ParameterMenuTreeNode | null => {
                              for (const item of list) {
                                if (item.key === k) return item;
                                const sub = walk(item.children);
                                if (sub) return sub;
                              }
                              return null;
                            };
                            return walk(parameterMenuTree);
                          })();
                          return node ? isMenuNodeOpen(node, node.path.length - 1) : false;
                        });

                        const renderMenuNode = (node: ParameterMenuTreeNode, level: number) => {
                          if (!nodeMatchesFilter(node)) return null;
                          const hasChildren = node.children.length > 0;
                          const isOpen = isMenuNodeOpen(node, level);
                          const isExactMatch =
                            !paramSearch.trim() &&
                            paramMenuPathFilter.length === node.path.length &&
                            node.path.every((seg, i) => paramMenuPathFilter[i] === seg);
                          const isAncestorMatch =
                            !paramSearch.trim() &&
                            paramMenuPathFilter.length > node.path.length &&
                            node.path.every((seg, i) => paramMenuPathFilter[i] === seg);
                          // Cap horizontal indent cleanly so depth 4-6 stays legible and never truncates into 4 chars
                          const indentPx = 6 + Math.min(level, 3) * 12;

                          return (
                            <li key={node.key}>
                              <div
                                style={{ paddingLeft: `${indentPx}px` }}
                                className={`flex items-center gap-1 pr-2 rounded-md transition-colors ${
                                  isExactMatch
                                    ? 'bg-sky-700 text-white dark:bg-sky-600'
                                    : isAncestorMatch
                                    ? 'bg-sky-50/80 dark:bg-sky-950/40 text-sky-900 dark:text-sky-100'
                                    : 'text-slate-700 dark:text-slate-300 hover:bg-slate-100/80 dark:hover:bg-slate-800/50'
                                }`}
                              >
                                {hasChildren ? (
                                  <button
                                    type="button"
                                    aria-label={`${node.name} ${isOpen ? 'einklappen' : 'aufklappen'}`}
                                    aria-expanded={isOpen}
                                    onClick={() =>
                                      setMenuNodeExpanded((prev) => ({
                                        ...prev,
                                        [node.key]: !isOpen,
                                      }))
                                    }
                                    className={`p-1 shrink-0 rounded ${
                                      isExactMatch
                                        ? 'text-sky-100 hover:text-white hover:bg-sky-800/60'
                                        : 'text-slate-400 hover:text-slate-700 dark:hover:text-slate-200'
                                    }`}
                                  >
                                    {isOpen ? (
                                      <ChevronDown className="w-3.5 h-3.5" aria-hidden="true" />
                                    ) : (
                                      <ChevronRight className="w-3.5 h-3.5" aria-hidden="true" />
                                    )}
                                  </button>
                                ) : (
                                  <span
                                    className={`w-4 text-center shrink-0 text-[10px] select-none ${
                                      isExactMatch
                                        ? 'text-sky-200'
                                        : 'text-slate-300 dark:text-slate-600'
                                    }`}
                                    aria-hidden="true"
                                  >
                                    ·
                                  </span>
                                )}

                                <button
                                  type="button"
                                  title={node.name}
                                  onClick={() => {
                                    setParamSearch('');
                                    setQuickFunctionKey(null);
                                    setParamMenuPathFilter(node.path);
                                    if (hasChildren && !isOpen) {
                                      setMenuNodeExpanded((prev) => ({
                                        ...prev,
                                        [node.key]: true,
                                      }));
                                    }
                                  }}
                                  aria-current={isExactMatch ? 'page' : undefined}
                                  className={`flex-1 min-w-0 py-1.5 text-left flex items-center justify-between gap-2 ${
                                    level === 0 ? 'text-xs' : 'text-[11px]'
                                  } ${
                                    isExactMatch || isAncestorMatch ? 'font-semibold' : 'font-medium'
                                  }`}
                                >
                                  <span className="truncate leading-snug">{node.name}</span>
                                  <span
                                    className={`text-[11px] font-mono tabular-nums shrink-0 ${
                                      isExactMatch
                                        ? 'text-sky-100'
                                        : 'text-slate-400 dark:text-slate-500'
                                    }`}
                                  >
                                    {node.count}
                                  </span>
                                </button>
                              </div>

                              {hasChildren && isOpen && (
                                <ul className="mt-0.5 space-y-0.5">
                                  {node.children.map((ch) => renderMenuNode(ch, level + 1))}
                                </ul>
                              )}
                            </li>
                          );
                        };

                        return (
                          <nav
                            aria-label="Funktionsmenü der Komponente"
                            className="w-full lg:w-64 xl:w-72 shrink-0 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg overflow-hidden"
                          >
                            <div className="px-3 py-2 border-b border-slate-200 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-950/40 flex items-center justify-between gap-2">
                              <span className="text-xs font-semibold text-slate-800 dark:text-slate-200">
                                Funktionsmenü
                              </span>
                              <div className="flex items-center gap-1 shrink-0">
                                {allParentKeys.length > 0 && (
                                  <button
                                    type="button"
                                    onClick={() => {
                                      const nextState: Record<string, boolean> = {};
                                      for (const k of allParentKeys) {
                                        nextState[k] = !anyExpanded;
                                      }
                                      setMenuNodeExpanded(nextState);
                                    }}
                                    title={
                                      anyExpanded
                                        ? 'Alle Untermenüs einklappen'
                                        : 'Alle Untermenüs aufklappen'
                                    }
                                    aria-label={
                                      anyExpanded
                                        ? 'Alle Untermenüs einklappen'
                                        : 'Alle Untermenüs aufklappen'
                                    }
                                    className="p-1 text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200 hover:bg-slate-200/70 dark:hover:bg-slate-800 rounded"
                                  >
                                    {anyExpanded ? (
                                      <ChevronsDownUp className="w-3.5 h-3.5" aria-hidden="true" />
                                    ) : (
                                      <ChevronsUpDown className="w-3.5 h-3.5" aria-hidden="true" />
                                    )}
                                  </button>
                                )}
                                <button
                                  type="button"
                                  onClick={() => {
                                    setParamMenuPathFilter([]);
                                    setParamSearch('');
                                    setQuickFunctionKey(null);
                                  }}
                                  aria-pressed={paramMenuPathFilter.length === 0 && !paramSearch.trim()}
                                  className={`px-2 py-0.5 text-[11px] font-medium rounded whitespace-nowrap shrink-0 tabular-nums transition-colors ${
                                    paramMenuPathFilter.length === 0 && !paramSearch.trim()
                                      ? 'bg-sky-700 text-white dark:bg-sky-600'
                                      : 'text-slate-600 dark:text-slate-400 hover:bg-slate-200/70 dark:hover:bg-slate-800'
                                  }`}
                                >
                                  Alle ({visibleParameters.length})
                                </button>
                              </div>
                            </div>

                            {totalMenuTreeNodes > 10 && (
                              <div className="p-2 border-b border-slate-100 dark:border-slate-800 bg-slate-50/40 dark:bg-slate-950/20">
                                <label htmlFor="menu-tree-filter" className="sr-only">
                                  Menüzweig filtern
                                </label>
                                <input
                                  id="menu-tree-filter"
                                  type="search"
                                  value={menuFilterQuery}
                                  onChange={(e) => setMenuFilterQuery(e.target.value)}
                                  placeholder="Menüzweig filtern..."
                                  className="w-full px-2.5 py-1 text-[11px] bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded text-slate-900 dark:text-slate-100"
                                />
                              </div>
                            )}

                            <ul className="p-1.5 space-y-0.5 max-h-[26rem] lg:max-h-[calc(100vh-19rem)] overflow-y-auto">
                              {parameterMenuTree.map((rootNode) => renderMenuNode(rootNode, 0))}
                            </ul>
                          </nav>
                        );
                      })()}

                      {/* Center ETS Parameter Sheet */}
                      <div className="flex-1 min-w-0 w-full space-y-4">
                        {/* Breadcrumb + Direct Sub-Channel Quick Navigation */}
                        {!paramSearch.trim() && paramMenuPathFilter.length > 0 && (
                          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg px-4 py-2.5 space-y-2">
                            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                              <nav
                                aria-label="Aktiver Parameterpfad"
                                className="flex flex-wrap items-center gap-1.5 min-w-0"
                              >
                                <button
                                  type="button"
                                  onClick={() => setParamMenuPathFilter([])}
                                  className="text-slate-500 dark:text-slate-400 hover:text-sky-700 dark:hover:text-sky-300 font-medium"
                                >
                                  Alle
                                </button>
                                {paramMenuPathFilter.map((seg, idx) => {
                                  const subPath = paramMenuPathFilter.slice(0, idx + 1);
                                  const isLast = idx === paramMenuPathFilter.length - 1;
                                  return (
                                    <React.Fragment key={subPath.join('::')}>
                                      <span
                                        aria-hidden="true"
                                        className="text-slate-300 dark:text-slate-600"
                                      >
                                        /
                                      </span>
                                      <button
                                        type="button"
                                        onClick={() => setParamMenuPathFilter(subPath)}
                                        className={`truncate max-w-xs ${
                                          isLast
                                            ? 'font-semibold text-sky-700 dark:text-sky-300'
                                            : 'font-medium text-slate-600 dark:text-slate-300 hover:text-sky-700 dark:hover:text-sky-300'
                                        }`}
                                      >
                                        {seg}
                                      </button>
                                    </React.Fragment>
                                  );
                                })}
                              </nav>
                              {paramMenuPathFilter.length > 1 && (
                                <button
                                  type="button"
                                  onClick={() =>
                                    setParamMenuPathFilter(paramMenuPathFilter.slice(0, -1))
                                  }
                                  className="text-[11px] font-medium text-slate-500 dark:text-slate-400 hover:text-sky-700 dark:hover:text-sky-300 whitespace-nowrap"
                                >
                                  ← Ebene höher
                                </button>
                              )}
                            </div>

                            {activeMenuTreeNode && activeMenuTreeNode.children.length > 0 && (
                              <div className="flex flex-wrap items-center gap-1.5 pt-2 border-t border-slate-100 dark:border-slate-800">
                                <span className="text-[11px] font-medium text-slate-500 dark:text-slate-400 mr-0.5">
                                  Untermenüs:
                                </span>
                                {activeMenuTreeNode.children.map((ch) => (
                                  <button
                                    key={ch.key}
                                    type="button"
                                    onClick={() => {
                                      setParamMenuPathFilter(ch.path);
                                      setMenuNodeExpanded((prev) => ({
                                        ...prev,
                                        [activeMenuTreeNode.key]: true,
                                        [ch.key]: true,
                                      }));
                                    }}
                                    className="inline-flex items-center gap-1.5 px-2.5 py-1 text-[11px] font-medium bg-slate-50 dark:bg-slate-950 hover:bg-sky-50 dark:hover:bg-sky-950/40 text-slate-700 dark:text-slate-200 hover:text-sky-800 dark:hover:text-sky-200 border border-slate-200 dark:border-slate-700 rounded-md transition-colors whitespace-nowrap tabular-nums"
                                  >
                                    <span>{ch.name}</span>
                                    <span className="font-mono text-[10px] text-slate-400 dark:text-slate-500">
                                      {ch.count}
                                    </span>
                                  </button>
                                ))}
                              </div>
                            )}
                          </div>
                        )}

                        {paramSearch.trim() && functionSuggestions.length > 0 && (
                          <div className="bg-sky-50/70 dark:bg-sky-950/30 border border-sky-200 dark:border-sky-800 rounded-lg p-3.5 space-y-2.5">
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <div className="text-xs font-semibold text-sky-950 dark:text-sky-100">
                                Passende Taster- &amp; Gerätefunktionen ({functionSuggestions.length})
                              </div>
                              <div className="text-[11px] text-sky-800 dark:text-sky-300">
                                Direkt auswählen, um die zugehörigen Parameter &amp; KOs einzublenden
                              </div>
                            </div>
                            <div className="divide-y divide-sky-200/70 dark:divide-sky-900/60 bg-white dark:bg-slate-900 border border-sky-200/80 dark:border-sky-900 rounded-md">
                              {functionSuggestions.slice(0, 8).map((sugg) => {
                                const pathText = [
                                  sugg.menuPath?.[0] || sugg.section,
                                  sugg.menuPath?.[1] || sugg.subSection?.split(' · ')[0],
                                  sugg.menuPath?.[2],
                                ]
                                  .filter(Boolean)
                                  .join(' › ');
                                return (
                                  <div
                                    key={sugg.key}
                                    className="px-3 py-2 flex flex-wrap items-center justify-between gap-2 text-xs"
                                  >
                                    <div className="min-w-0 flex-1 space-y-0.5">
                                      <div className="font-semibold text-slate-900 dark:text-slate-100 truncate">
                                        {sugg.title}
                                      </div>
                                      <div className="text-[11px] text-slate-500 dark:text-slate-400 flex flex-wrap items-center gap-x-2">
                                        {pathText && <span>Menü: {pathText}</span>}
                                        {(sugg.unlockedParamCount > 0 || sugg.unlockedCoCount > 0) && (
                                          <span className="tabular-nums text-sky-700 dark:text-sky-400">
                                            · Schaltet {sugg.unlockedParamCount} Parameter ·{' '}
                                            {sugg.unlockedCoCount} KOs frei
                                          </span>
                                        )}
                                      </div>
                                    </div>
                                    <button
                                      type="button"
                                      onClick={() => handleActivateFunctionSuggestion(sugg)}
                                      className={`px-2.5 py-1 text-[11px] font-semibold rounded whitespace-nowrap shrink-0 transition-colors ${
                                        sugg.isCurrentlyActive
                                          ? 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-200 dark:hover:bg-slate-700'
                                          : 'bg-sky-700 hover:bg-sky-800 text-white'
                                      }`}
                                    >
                                      {sugg.isCurrentlyActive
                                        ? 'Aktiv · öffnen →'
                                        : 'Auswählen & öffnen →'}
                                    </button>
                                  </div>
                                );
                              })}
                            </div>
                          </div>
                        )}

                        {filteredVisibleParameters.length === 0 && functionSuggestions.length === 0 ? (
                          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-6 text-center space-y-2">
                            <p className="text-xs text-slate-500 dark:text-slate-400">
                              Keine aktiven Parameter für diesen Filter gefunden.
                            </p>
                            <button
                              type="button"
                              onClick={() => {
                                setParamMenuPathFilter([]);
                                setParamSearch('');
                                setQuickFunctionKey(null);
                              }}
                              className="text-xs font-medium text-sky-700 dark:text-sky-400 hover:underline"
                            >
                              Alle Parameter anzeigen
                            </button>
                          </div>
                        ) : (
                          <div className="space-y-4">
                            {groupedParameters.map((group) => {
                              const renderParamRow = (
                                item: Extract<ParameterDisplayItem, { kind: 'param' }>,
                                visualDepth: number,
                                hideConditionCaption: boolean
                              ): React.ReactNode => {
                                const { node, nestedBranches } = item;
                                const { param, conditionText } = node;
                                const paramError = errorIssues.find(
                                  (e) => e.parameterId === param.id
                                );
                                const modified = isParamModified(param);
                                const showAmberRow = highlightChanges && modified;
                                const isCustomParam = param.id.startsWith('P-CUSTOM-');
                                const inputId = `full-param-${param.id}`;

                                const depSummaryParts: string[] = [];
                                if (node.activeDependentParamCount > 0) {
                                  depSummaryParts.push(
                                    `${node.activeDependentParamCount} aktiv`
                                  );
                                }
                                if (node.activeDependentCoCount > 0) {
                                  depSummaryParts.push(
                                    `${node.activeDependentCoCount} ${
                                      node.activeDependentCoCount === 1 ? 'KO' : 'KOs'
                                    }`
                                  );
                                }

                                return (
                                  <div
                                    key={param.id}
                                    className={
                                      showAmberRow
                                        ? 'bg-amber-50/55 dark:bg-amber-950/20'
                                        : 'bg-white dark:bg-slate-900'
                                    }
                                  >
                                    {param.separatorInfo && (
                                      <div className="px-4 py-2 bg-sky-50/60 dark:bg-sky-950/25 border-b border-slate-200 dark:border-slate-800 text-[11px] text-slate-700 dark:text-slate-300">
                                        {param.separatorInfo}
                                      </div>
                                    )}
                                    <div
                                      className={`px-4 py-2.5 transition-colors ${
                                        paramError ? 'bg-rose-50/60 dark:bg-rose-950/20' : ''
                                      }`}
                                    >
                                      <div className="grid grid-cols-1 md:grid-cols-[minmax(0,1fr)_minmax(210px,280px)_auto] items-center gap-2.5 md:gap-4">
                                        <div className="min-w-0 space-y-0.5">
                                          {!hideConditionCaption && conditionText && (
                                            <div className="text-[11px] font-medium text-sky-700 dark:text-sky-400">
                                              ↳ {conditionText}
                                            </div>
                                          )}
                                          <div className="flex flex-wrap items-center gap-2">
                                            <label
                                              htmlFor={
                                                param.uiHint === 'radio'
                                                  ? `${inputId}-0`
                                                  : inputId
                                              }
                                              title={`${param.name}${
                                                param.type === 'number' &&
                                                param.min !== undefined &&
                                                param.max !== undefined
                                                  ? ` (${param.min}–${param.max}${
                                                      param.unit ? ` ${param.unit}` : ''
                                                    })`
                                                  : ''
                                              }`}
                                              className={`text-xs sm:text-[13px] text-slate-900 dark:text-slate-100 leading-snug ${
                                                nestedBranches.length > 0 ||
                                                node.totalDependentParamCount > 0 ||
                                                node.totalDependentCoCount > 0
                                                  ? 'font-semibold'
                                                  : 'font-medium'
                                              }`}
                                            >
                                              {param.label}
                                            </label>
                                            {param.readOnly && (
                                              <span className="text-[10px] font-mono text-slate-400 dark:text-slate-500">
                                                (nur Lesen)
                                              </span>
                                            )}
                                            {showAmberRow && (
                                              <span className="px-1.5 py-0.5 rounded border border-amber-300/80 dark:border-amber-800 bg-amber-100/70 dark:bg-amber-900/40 text-[10px] font-semibold text-amber-900 dark:text-amber-200">
                                                Geändert
                                              </span>
                                            )}
                                          </div>
                                          {depSummaryParts.length > 0 ? (
                                            <div className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                                              Unterparameter: {depSummaryParts.join(' · ')}
                                            </div>
                                          ) : (
                                            (node.totalDependentParamCount > 0 ||
                                              node.totalDependentCoCount > 0) && (
                                              <div className="text-[11px] text-slate-400 dark:text-slate-500 tabular-nums">
                                                Je nach Auswahl:{' '}
                                                {node.totalDependentParamCount > 0 &&
                                                  `${node.totalDependentParamCount} Unterparameter`}
                                                {node.totalDependentParamCount > 0 &&
                                                  node.totalDependentCoCount > 0 &&
                                                  ' · '}
                                                {node.totalDependentCoCount > 0 &&
                                                  `${node.totalDependentCoCount} ${
                                                    node.totalDependentCoCount === 1
                                                      ? 'KO'
                                                      : 'KOs'
                                                  }`}
                                              </div>
                                            )
                                          )}
                                        </div>

                                        <div className="min-w-0">
                                          <ParameterControl
                                            param={param}
                                            inputId={inputId}
                                            onChange={(val) =>
                                              handleUpdateParameterValue(param.id, val)
                                            }
                                          />
                                        </div>

                                        <div className="flex items-center justify-end gap-1 md:w-8 shrink-0">
                                          {modified && param.defaultValue !== undefined && !param.readOnly && (
                                            <button
                                              type="button"
                                              onClick={() =>
                                                handleUpdateParameterValue(
                                                  param.id,
                                                  param.defaultValue!
                                                )
                                              }
                                              title={`Auf Standardwert (${String(
                                                param.defaultValue
                                              )}) zurücksetzen`}
                                              aria-label={`Parameter ${param.label} auf Standardwert zurücksetzen`}
                                              className="p-1 text-amber-600 hover:text-amber-800 dark:text-amber-400 dark:hover:text-amber-200 rounded"
                                            >
                                              <RotateCcw
                                                className="w-3.5 h-3.5"
                                                aria-hidden="true"
                                              />
                                            </button>
                                          )}
                                          {isCustomParam && (
                                            <button
                                              type="button"
                                              onClick={() => handleDeleteParameter(param.id)}
                                              aria-label={`Parameter ${param.label} entfernen`}
                                              className="p-1 text-slate-400 hover:text-rose-600 rounded"
                                            >
                                              <Trash2
                                                className="w-3.5 h-3.5"
                                                aria-hidden="true"
                                              />
                                            </button>
                                          )}
                                        </div>
                                      </div>

                                      {paramError && (
                                        <p className="mt-1.5 text-xs text-rose-600 dark:text-rose-400">
                                          {paramError.message}
                                        </p>
                                      )}
                                    </div>

                                    {nestedBranches.length > 0 && (
                                      <div
                                        className={`${
                                          visualDepth < 2 ? 'mx-3 sm:mx-4 mb-3' : 'mx-2 mb-2.5'
                                        } space-y-2`}
                                      >
                                        {nestedBranches.map((br) =>
                                          renderBranch(br, visualDepth + 1)
                                        )}
                                      </div>
                                    )}
                                  </div>
                                );
                              };

                              const renderBranch = (
                                branch: ParameterDisplayBranch,
                                visualDepth: number
                              ): React.ReactNode => {
                                const isBranchCollapsed = Boolean(collapsedBranches[branch.key]);
                                return (
                                  <div
                                    key={branch.key}
                                    className="rounded-md border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/35 overflow-hidden"
                                  >
                                    <button
                                      type="button"
                                      onClick={() =>
                                        setCollapsedBranches((prev) => ({
                                          ...prev,
                                          [branch.key]: !prev[branch.key],
                                        }))
                                      }
                                      aria-expanded={!isBranchCollapsed}
                                      className="w-full px-3 py-1.5 bg-slate-100/75 dark:bg-slate-900/60 border-b border-slate-200/80 dark:border-slate-800 flex items-center justify-between gap-2 text-left hover:bg-slate-100 dark:hover:bg-slate-800/70 transition-colors"
                                    >
                                      <span className="flex items-center gap-1.5 min-w-0 text-[11px] font-semibold text-sky-800 dark:text-sky-300">
                                        {isBranchCollapsed ? (
                                          <ChevronRight
                                            className="w-3.5 h-3.5 shrink-0 text-slate-400"
                                            aria-hidden="true"
                                          />
                                        ) : (
                                          <ChevronDown
                                            className="w-3.5 h-3.5 shrink-0 text-slate-400"
                                            aria-hidden="true"
                                          />
                                        )}
                                        <span className="truncate">{branch.conditionText}</span>
                                      </span>
                                      <span className="text-[10px] font-mono tabular-nums text-slate-400 dark:text-slate-500 shrink-0">
                                        {branch.items.length}
                                      </span>
                                    </button>
                                    {!isBranchCollapsed && (
                                      <div className="divide-y divide-slate-200/70 dark:divide-slate-800">
                                        {branch.items.map((childItem) =>
                                          renderDisplayItem(childItem, visualDepth, true)
                                        )}
                                      </div>
                                    )}
                                  </div>
                                );
                              };

                              const renderDisplayItem = (
                                item: ParameterDisplayItem,
                                visualDepth: number,
                                hideConditionCaption = false
                              ): React.ReactNode => {
                                if (item.kind === 'branch') {
                                  return (
                                    <div
                                      key={item.branch.key}
                                      className={visualDepth === 0 ? 'p-3' : 'p-2'}
                                    >
                                      {renderBranch(item.branch, visualDepth + 1)}
                                    </div>
                                  );
                                }
                                return renderParamRow(item, visualDepth, hideConditionCaption);
                              };

                              return (
                                <section
                                  key={group.section || 'default'}
                                  className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg overflow-hidden"
                                >
                                  {group.section && (
                                    <div className="px-4 py-2.5 bg-slate-50/80 dark:bg-slate-950/40 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2">
                                      <h2 className="text-xs sm:text-sm font-semibold text-slate-900 dark:text-slate-100">
                                        {group.section}
                                      </h2>
                                      <span className="text-[11px] text-slate-500 dark:text-slate-400 font-mono tabular-nums">
                                        {group.totalCount} Parameter
                                        {group.clusterCos.length > 0 &&
                                          ` · ${group.clusterCos.length} KOs`}
                                      </span>
                                    </div>
                                  )}

                                  <div className="divide-y divide-slate-200/80 dark:divide-slate-800">
                                    {group.subClusters.map((sub, subIdx) => {
                                      const subKey = `${group.section}::${sub.subSection || subIdx}`;
                                      const isSubCollapsed = Boolean(collapsedSubBlocks[subKey]);
                                      const showSubHeader = Boolean(sub.displaySubSection);

                                      return (
                                        <div key={subKey}>
                                          {showSubHeader && (
                                            <button
                                              type="button"
                                              onClick={() =>
                                                setCollapsedSubBlocks((prev) => ({
                                                  ...prev,
                                                  [subKey]: !prev[subKey],
                                                }))
                                              }
                                              aria-expanded={!isSubCollapsed}
                                              className="w-full px-4 py-2 bg-slate-50/75 dark:bg-slate-950/35 border-b border-slate-200/80 dark:border-slate-800 flex items-center justify-between gap-2 text-left hover:bg-slate-100/70 dark:hover:bg-slate-900/60 transition-colors"
                                            >
                                              <h3 className="flex items-center gap-1.5 text-xs font-semibold text-slate-700 dark:text-slate-200 min-w-0">
                                                {isSubCollapsed ? (
                                                  <ChevronRight
                                                    className="w-3.5 h-3.5 shrink-0 text-slate-400"
                                                    aria-hidden="true"
                                                  />
                                                ) : (
                                                  <ChevronDown
                                                    className="w-3.5 h-3.5 shrink-0 text-slate-400"
                                                    aria-hidden="true"
                                                  />
                                                )}
                                                <span className="truncate">
                                                  {sub.displaySubSection}
                                                </span>
                                              </h3>
                                              <span className="text-[11px] text-slate-400 dark:text-slate-500 font-mono tabular-nums shrink-0">
                                                {sub.nodes.length}
                                              </span>
                                            </button>
                                          )}

                                          {(!showSubHeader || !isSubCollapsed) && (
                                            <div className="divide-y divide-slate-100 dark:divide-slate-800/80">
                                              {sub.displayItems.map((item) =>
                                                renderDisplayItem(item, 0, false)
                                              )}
                                            </div>
                                          )}
                                        </div>
                                      );
                                    })}

                              {group.clusterCos.length > 0 && (
                                <div className="p-4 bg-slate-50/40 dark:bg-slate-950/20 space-y-2.5">
                                  <div className="flex flex-wrap items-center justify-between gap-2">
                                    <h3 className="text-xs font-semibold text-slate-700 dark:text-slate-300 tabular-nums">
                                      Zugehörige Kommunikationsobjekte &amp; Gruppenadressen ({group.clusterCos.length})
                                    </h3>
                                    <button
                                      type="button"
                                      onClick={() => {
                                        if (group.section) setKoSectionFilter(group.section);
                                        setActiveSubTab('cos');
                                      }}
                                      className="text-xs font-medium text-sky-700 dark:text-sky-400 hover:underline whitespace-nowrap shrink-0"
                                    >
                                      Alle KOs &amp; Flags öffnen →
                                    </button>
                                  </div>
                                  <div className="border border-slate-200 dark:border-slate-800 rounded-md divide-y divide-slate-100 dark:divide-slate-800">
                                    {group.clusterCos.map((co) => {
                                      const linkedGas = co.groupAddressIds
                                        .map((gaId) =>
                                          project.groupAddresses.find((g) => g.id === gaId)
                                        )
                                        .filter((g): g is NonNullable<typeof g> => Boolean(g));
                                      const coCond = describeConditions(co.visibleWhen, allParamById);
                                      const availableGas = project.groupAddresses.filter(
                                        (g) => !co.groupAddressIds.includes(g.id)
                                      );
                                      const compatibleGas = availableGas.filter(
                                        (g) => checkDptCompatibility(co.dpt, g.dpt).compatible
                                      );
                                      const defaultGaId =
                                        compatibleGas[0]?.id ?? availableGas[0]?.id ?? '';
                                      const chosenGaId = selectedGaByCo[co.id] ?? defaultGaId;

                                      return (
                                        <div
                                          key={co.id}
                                          className="px-3 py-2.5 space-y-2 text-xs"
                                        >
                                          <div className="flex flex-wrap items-start justify-between gap-2">
                                            <div className="min-w-0 flex-1">
                                              <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                                                <span className="font-mono font-semibold text-slate-600 dark:text-slate-300 tabular-nums">
                                                  KO {co.number}
                                                </span>
                                                <span className="font-medium text-slate-900 dark:text-slate-100">
                                                  {co.name}
                                                </span>
                                                {co.functionText && (
                                                  <span className="text-slate-500 dark:text-slate-400">
                                                    · {co.functionText}
                                                  </span>
                                                )}
                                                {co.subSection && (
                                                  <span className="text-[11px] text-slate-400 dark:text-slate-500">
                                                    ({co.subSection})
                                                  </span>
                                                )}
                                              </div>
                                              {coCond && (
                                                <div className="text-[11px] text-sky-700 dark:text-sky-400">
                                                  ↳ Bedingt durch: {coCond}
                                                </div>
                                              )}
                                            </div>
                                            <div className="flex items-center gap-2 font-mono tabular-nums shrink-0 text-[11px]">
                                              <span className="text-slate-500 dark:text-slate-400">
                                                {co.objectSize} · DPT {co.dpt}
                                              </span>
                                            </div>
                                          </div>

                                          <div className="flex flex-wrap items-center justify-between gap-2">
                                            <div className="flex flex-wrap items-center gap-1.5">
                                              {linkedGas.length > 0 ? (
                                                linkedGas.map((ga) => (
                                                  <span
                                                    key={ga.id}
                                                    className="inline-flex items-center gap-1 px-2 py-0.5 text-[11px] bg-teal-50 dark:bg-teal-950/60 border border-teal-200 dark:border-teal-800 rounded text-teal-900 dark:text-teal-200 font-mono tabular-nums"
                                                  >
                                                    <span className="font-semibold">
                                                      GA {ga.address}
                                                    </span>
                                                    <span className="font-sans text-teal-800 dark:text-teal-300">
                                                      {ga.name}
                                                    </span>
                                                    <button
                                                      type="button"
                                                      onClick={() =>
                                                        onUnlinkGroupAddress(
                                                          activeDevice.id,
                                                          co.id,
                                                          ga.id
                                                        )
                                                      }
                                                      aria-label={`Verknüpfung ${ga.address} von ${co.name} entfernen`}
                                                      className="ml-0.5 text-teal-600 hover:text-rose-600 dark:text-teal-300 dark:hover:text-rose-400"
                                                    >
                                                      <Unlink
                                                        className="w-3 h-3"
                                                        aria-hidden="true"
                                                      />
                                                    </button>
                                                  </span>
                                                ))
                                              ) : (
                                                <span className="text-[11px] text-amber-600 dark:text-amber-400">
                                                  Noch keine Gruppenadresse verknüpft
                                                </span>
                                              )}
                                            </div>

                                            {availableGas.length > 0 && (
                                              <div className="flex items-center gap-1.5">
                                                <label
                                                  htmlFor={`inline-co-ga-${co.id}`}
                                                  className="sr-only"
                                                >
                                                  Gruppenadresse für {co.name} verknüpfen
                                                </label>
                                                <select
                                                  id={`inline-co-ga-${co.id}`}
                                                  value={chosenGaId}
                                                  onChange={(e) => {
                                                    setSelectedGaByCo((prev) => ({
                                                      ...prev,
                                                      [co.id]: e.target.value,
                                                    }));
                                                    setLinkWarningByCo((prev) => {
                                                      const next = { ...prev };
                                                      delete next[co.id];
                                                      return next;
                                                    });
                                                  }}
                                                  className="max-w-56 px-2 py-1 text-[11px] bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded text-slate-900 dark:text-slate-100"
                                                >
                                                  {availableGas.map((g) => {
                                                    const compat = checkDptCompatibility(
                                                      co.dpt,
                                                      g.dpt
                                                    );
                                                    return (
                                                      <option key={g.id} value={g.id}>
                                                        {g.address} · {g.name} ({g.dpt}
                                                        {!compat.compatible ? ' · inkompatibel' : ''})
                                                      </option>
                                                    );
                                                  })}
                                                </select>
                                                <button
                                                  type="button"
                                                  onClick={() => {
                                                    if (!chosenGaId) return;
                                                    const gaObj = project.groupAddresses.find(
                                                      (g) => g.id === chosenGaId
                                                    );
                                                    if (gaObj) {
                                                      const compat = checkDptCompatibility(
                                                        co.dpt,
                                                        gaObj.dpt
                                                      );
                                                      if (!compat.compatible) {
                                                        setLinkWarningByCo((prev) => ({
                                                          ...prev,
                                                          [co.id]:
                                                            compat.reason ||
                                                            'Inkompatibler Datenpunkttyp (DPT).',
                                                        }));
                                                        return;
                                                      }
                                                    }
                                                    onLinkGroupAddress(
                                                      activeDevice.id,
                                                      co.id,
                                                      chosenGaId
                                                    );
                                                  }}
                                                  className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium bg-sky-700 hover:bg-sky-800 text-white rounded whitespace-nowrap shrink-0"
                                                >
                                                  <Link2 className="w-3 h-3" aria-hidden="true" />
                                                  Verknüpfen
                                                </button>
                                              </div>
                                            )}
                                          </div>
                                          {linkWarningByCo[co.id] && (
                                            <div className="text-[11px] text-rose-600 dark:text-rose-400">
                                              {linkWarningByCo[co.id]}
                                            </div>
                                          )}
                                        </div>
                                      );
                                    })}
                                  </div>
                                </div>
                              )}
                            </div>
                          </section>
                        );
                      })}
                    </div>
                    )}
                      </div>
                    </div>
                  </>
                )}

                {/* Copy compatible parameters to another device */}
                {otherDevices.length > 0 && activeDevice.parameters.length > 0 && (
                  <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-4 flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <div className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                        Parameter auf anderes Gerät übertragen
                      </div>
                      <div className="text-[11px] text-slate-500 dark:text-slate-400">
                        Kopiert typgleiche Parameterwerte auf eine andere Komponente im Projekt.
                      </div>
                    </div>
                    <div className="flex items-center gap-2">
                      <label htmlFor="copy-param-target" className="sr-only">
                        Zielgerät für Parameterkopie
                      </label>
                      <select
                        id="copy-param-target"
                        value={copyTargetId || otherDevices[0].id}
                        onChange={(e) => setCopyTargetId(e.target.value)}
                        className="px-2.5 py-1.5 text-xs bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded-md"
                      >
                        {otherDevices.map((d) => (
                          <option key={d.id} value={d.id}>
                            {formatPhysicalAddress(
                              d.areaAddress,
                              d.lineAddress,
                              d.deviceAddress
                            )}{' '}
                            · {d.name}
                          </option>
                        ))}
                      </select>
                      <button
                        type="button"
                        onClick={handleCopyParametersToTarget}
                        className="px-3 py-1.5 text-xs font-medium bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 border border-slate-200 dark:border-slate-700 rounded-md whitespace-nowrap"
                      >
                        Übertragen
                      </button>
                    </div>
                  </div>
                )}
              </div>
            )}

            {/* Tab 2: Communication Objects & Group Address Links */}
            {activeSubTab === 'cos' && (
              <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg overflow-hidden">
                {visibleComObjects.length === 0 ? (
                  <p className="p-8 text-center text-xs text-slate-500 dark:text-slate-400">
                    Diese Komponente besitzt aktuell keine aktiven Kommunikationsobjekte (z. B. reiner Buskoppler, IP-Interface oder durch Parameter deaktiviert).
                  </p>
                ) : (
                  <>
                    <div className="px-4 py-2 border-b border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/30 flex items-center justify-between gap-2 text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                      <span>
                        DPT-Typprüfung aktiv: Inkompatible Gruppenadressen können nicht verknüpft werden.
                        {hiddenComObjectCount > 0 &&
                          ` · ${hiddenComObjectCount} weitere KOs je nach Parameterwahl ausgeblendet`}
                      </span>
                      {isKoColsModified && (
                        <button
                          type="button"
                          onClick={resetKoWidths}
                          className="text-sky-700 dark:text-sky-400 hover:underline font-medium whitespace-nowrap"
                        >
                          Spaltenbreite zurücksetzen
                        </button>
                      )}
                    </div>
                    {koSections.length > 0 && (
                      <div
                        role="group"
                        aria-label="Kommunikationsobjekte nach Bereich filtern"
                        className="px-4 py-2.5 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center gap-1.5"
                      >
                        <button
                          type="button"
                          onClick={() => setKoSectionFilter('ALL')}
                          aria-pressed={koSectionFilter === 'ALL'}
                          className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 tabular-nums ${
                            koSectionFilter === 'ALL'
                              ? 'bg-sky-700 text-white dark:bg-sky-600'
                              : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700'
                          }`}
                        >
                          Alle Bereiche ({visibleComObjects.length})
                        </button>
                        {koSections.map((sec) => {
                          const secCount = visibleComObjects.filter(
                            (co) => (co.section?.trim() || 'Allgemein') === sec
                          ).length;
                          const isActiveSec = koSectionFilter === sec;
                          return (
                            <button
                              key={sec}
                              type="button"
                              onClick={() => setKoSectionFilter(sec)}
                              aria-pressed={isActiveSec}
                              className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 tabular-nums ${
                                isActiveSec
                                  ? 'bg-sky-700 text-white dark:bg-sky-600'
                                  : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700'
                              }`}
                            >
                              {sec} ({secCount})
                            </button>
                          );
                        })}
                      </div>
                    )}
                    <div className="overflow-x-auto">
                      <table className="w-full table-fixed text-left border-collapse text-xs">
                        <colgroup>
                          <col style={{ width: koColWidths.ko }} />
                          <col style={{ width: koColWidths.object }} />
                          <col style={{ width: koColWidths.dpt }} />
                          <col style={{ width: koColWidths.flags }} />
                          <col style={{ width: koColWidths.links }} />
                        </colgroup>
                        <thead>
                          <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/50 text-slate-500 dark:text-slate-400">
                            <th className="relative py-2.5 px-4 font-medium select-none">
                              KO
                              <ColumnResizeHandle
                                columnLabel="KO"
                                currentWidth={koColWidths.ko}
                                onPointerDown={(e) => startKoResize('ko', e)}
                                onNudge={(d) => nudgeKoCol('ko', d)}
                                onReset={() => resetKoCol('ko')}
                              />
                            </th>
                            <th className="relative py-2.5 px-4 font-medium select-none">
                              Objekt &amp; Funktion
                              <ColumnResizeHandle
                                columnLabel="Objekt und Funktion"
                                currentWidth={koColWidths.object}
                                onPointerDown={(e) => startKoResize('object', e)}
                                onNudge={(d) => nudgeKoCol('object', d)}
                                onReset={() => resetKoCol('object')}
                              />
                            </th>
                            <th className="relative py-2.5 px-4 font-medium select-none">
                              Größe / DPT
                              <ColumnResizeHandle
                                columnLabel="Größe und DPT"
                                currentWidth={koColWidths.dpt}
                                onPointerDown={(e) => startKoResize('dpt', e)}
                                onNudge={(d) => nudgeKoCol('dpt', d)}
                                onReset={() => resetKoCol('dpt')}
                              />
                            </th>
                            <th className="relative py-2.5 px-4 font-medium select-none">
                              Flags (K L S Ü A I)
                              <ColumnResizeHandle
                                columnLabel="Flags"
                                currentWidth={koColWidths.flags}
                                onPointerDown={(e) => startKoResize('flags', e)}
                                onNudge={(d) => nudgeKoCol('flags', d)}
                                onReset={() => resetKoCol('flags')}
                              />
                            </th>
                            <th className="relative py-2.5 px-4 font-medium select-none">
                              Verknüpfte Gruppenadressen
                              <ColumnResizeHandle
                                columnLabel="Verknüpfte Gruppenadressen"
                                currentWidth={koColWidths.links}
                                onPointerDown={(e) => startKoResize('links', e)}
                                onNudge={(d) => nudgeKoCol('links', d)}
                                onReset={() => resetKoCol('links')}
                              />
                            </th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                          {filteredVisibleComObjects.map((co) => {
                            const candidateGaId =
                              selectedGaByCo[co.id] ||
                              project.groupAddresses.find(
                                (g) => !co.groupAddressIds.includes(g.id) && g.dpt === co.dpt
                              )?.id ||
                              project.groupAddresses.find(
                                (g) => !co.groupAddressIds.includes(g.id)
                              )?.id ||
                              '';
                            const candidateGa = project.groupAddresses.find(
                              (g) => g.id === candidateGaId
                            );
                            const candidateCompat = candidateGa
                              ? checkDptCompatibility(
                                  co.dpt,
                                  candidateGa.dpt,
                                  co.objectSize,
                                  candidateGa.address
                                )
                              : null;
                            const activeWarning = linkWarningByCo[co.id];
                            const coPath = [co.section, co.subSection].filter(Boolean).join(' · ');
                            const coCondition = describeConditions(co.visibleWhen, allParamById);

                            return (
                              <tr
                                key={co.id}
                                className="hover:bg-slate-50/70 dark:hover:bg-slate-800/30 align-top"
                              >
                                <td className="py-3 px-4 font-mono tabular-nums text-slate-500">
                                  {co.number}
                                </td>
                                <td className="py-3 px-4 space-y-0.5">
                                  {coPath && (
                                    <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                                      {coPath}
                                    </div>
                                  )}
                                  <div className="font-semibold text-slate-900 dark:text-slate-100 truncate">
                                    {co.name}
                                  </div>
                                  <div className="text-slate-500 dark:text-slate-400 truncate">
                                    {co.functionText}
                                  </div>
                                  {coCondition && (
                                    <div className="text-[11px] text-sky-700 dark:text-sky-400 truncate">
                                      ↳ Bedingt durch: {coCondition}
                                    </div>
                                  )}
                                </td>
                                <td className="py-3 px-4 font-mono tabular-nums whitespace-nowrap text-slate-600 dark:text-slate-300">
                                  {co.objectSize} · DPT {co.dpt}
                                </td>
                                <td className="py-3 px-4">
                                  <div className="flex items-center gap-1">
                                    {flagOrder.map((fl) => {
                                      const active = co.flags[fl.key];
                                      return (
                                        <button
                                          key={fl.key}
                                          type="button"
                                          title={fl.title}
                                          aria-pressed={active}
                                          onClick={() =>
                                            onToggleComFlag(activeDevice.id, co.id, fl.key)
                                          }
                                          className={`w-6 h-6 text-[11px] font-mono font-semibold rounded border ${
                                            active
                                              ? 'bg-sky-700 text-white border-sky-700 dark:bg-sky-600 dark:border-sky-600'
                                              : 'bg-slate-50 dark:bg-slate-800 text-slate-400 border-slate-200 dark:border-slate-700'
                                          }`}
                                        >
                                          {fl.labelDe}
                                        </button>
                                      );
                                    })}
                                  </div>
                                </td>
                                <td className="py-3 px-4 space-y-1.5">
                                  {co.groupAddressIds.map((gaId) => {
                                    const ga = project.groupAddresses.find((g) => g.id === gaId);
                                    if (!ga) return null;
                                    return (
                                      <div
                                        key={gaId}
                                        className="flex items-center justify-between gap-2 px-2 py-1 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded"
                                      >
                                        <span className="truncate">
                                          <span className="font-mono font-semibold text-teal-700 dark:text-teal-400 mr-1.5 tabular-nums">
                                            GA {ga.address}
                                          </span>
                                          {ga.name}
                                        </span>
                                        <button
                                          type="button"
                                          aria-label={`Verknüpfung ${ga.address} lösen`}
                                          onClick={() =>
                                            onUnlinkGroupAddress(activeDevice.id, co.id, gaId)
                                          }
                                          className="text-slate-400 hover:text-rose-600 shrink-0"
                                        >
                                          <Unlink className="w-3.5 h-3.5" aria-hidden="true" />
                                        </button>
                                      </div>
                                    );
                                  })}
                                  {project.groupAddresses.length > 0 && (
                                    <div className="space-y-1.5">
                                      <div className="flex items-center gap-1.5">
                                        <select
                                          aria-label={`Gruppenadresse für ${co.name} wählen`}
                                          value={candidateGaId}
                                          onChange={(e) => {
                                            const nextId = e.target.value;
                                            setSelectedGaByCo((prev) => ({
                                              ...prev,
                                              [co.id]: nextId,
                                            }));
                                            const nextGa = project.groupAddresses.find(
                                              (g) => g.id === nextId
                                            );
                                            if (nextGa) {
                                              const check = checkDptCompatibility(
                                                co.dpt,
                                                nextGa.dpt,
                                                co.objectSize,
                                                nextGa.address
                                              );
                                              setLinkWarningByCo((prev) => {
                                                const next = { ...prev };
                                                if (!check.compatible && check.reason) {
                                                  next[co.id] = check.reason;
                                                } else {
                                                  delete next[co.id];
                                                }
                                                return next;
                                              });
                                            }
                                          }}
                                          className={`flex-1 min-w-0 px-2 py-1 text-xs bg-white dark:bg-slate-950 border rounded ${
                                            candidateCompat && !candidateCompat.compatible
                                              ? 'border-amber-400 dark:border-amber-700'
                                              : 'border-slate-200 dark:border-slate-700'
                                          }`}
                                        >
                                          {project.groupAddresses.map((ga) => {
                                            const compat = checkDptCompatibility(
                                              co.dpt,
                                              ga.dpt,
                                              co.objectSize,
                                              ga.address
                                            );
                                            return (
                                              <option key={ga.id} value={ga.id}>
                                                {ga.address} · {ga.name} (DPT {ga.dpt}
                                                {compat.compatible ? '' : ' · inkompatibel'})
                                              </option>
                                            );
                                          })}
                                        </select>
                                        <button
                                          type="button"
                                          onClick={() => {
                                            if (!candidateGaId || !candidateGa) return;
                                            const check = checkDptCompatibility(
                                              co.dpt,
                                              candidateGa.dpt,
                                              co.objectSize,
                                              candidateGa.address
                                            );
                                            if (!check.compatible) {
                                              setLinkWarningByCo((prev) => ({
                                                ...prev,
                                                [co.id]:
                                                  check.reason ??
                                                  'Inkompatibler Datentyp (DPT) — Verknüpfung verhindert.',
                                              }));
                                              return;
                                            }
                                            setLinkWarningByCo((prev) => {
                                              const next = { ...prev };
                                              delete next[co.id];
                                              return next;
                                            });
                                            onLinkGroupAddress(activeDevice.id, co.id, candidateGaId);
                                          }}
                                          className={`inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium border rounded shrink-0 transition-colors ${
                                            candidateCompat && !candidateCompat.compatible
                                              ? 'bg-amber-50 dark:bg-amber-950/40 border-amber-300 dark:border-amber-800 text-amber-800 dark:text-amber-300'
                                              : 'bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 border-slate-200 dark:border-slate-700'
                                          }`}
                                        >
                                          <Link2 className="w-3 h-3" aria-hidden="true" />
                                          Verknüpfen
                                        </button>
                                      </div>
                                      {activeWarning && (
                                        <div
                                          role="alert"
                                          className="flex items-start gap-1.5 px-2.5 py-1.5 rounded bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-900 text-[11px] text-amber-900 dark:text-amber-200"
                                        >
                                          <AlertTriangle
                                            className="w-3.5 h-3.5 shrink-0 mt-0.5 text-amber-600 dark:text-amber-400"
                                            aria-hidden="true"
                                          />
                                          <span>{activeWarning}</span>
                                        </div>
                                      )}
                                    </div>
                                  )}
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  </>
                )}
              </div>
            )}

            {/* Tab 3: Programming & Linux / HA Commissioning */}
            {activeSubTab === 'commissioning' && livePlan && (
              <div className="space-y-5">
                <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-5 space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                        KNX-Inbetriebnahme &amp; Download-Sequenz ({livePlan.physicalAddress})
                      </h2>
                      <p className="text-xs text-slate-500 dark:text-slate-400">
                        Serialisiertes Parameter-Image: <code className="font-mono">{livePlan.parameterImageHex}</code>
                      </p>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        onClick={onOpenIpInterface}
                        className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700 rounded-md whitespace-nowrap"
                      >
                        <Network className="w-3.5 h-3.5 text-sky-700 dark:text-sky-400" aria-hidden="true" />
                        {ipInterface.host}:{ipInterface.port}
                      </button>
                      <div className="flex items-center p-0.5 bg-slate-100 dark:bg-slate-800 rounded-md">
                        <button
                          type="button"
                          onClick={() => setDownloadMode('partial')}
                          className={`px-2.5 py-1 text-xs font-medium rounded whitespace-nowrap ${
                            downloadMode === 'partial'
                              ? 'bg-white dark:bg-slate-700 text-slate-900 dark:text-white'
                              : 'text-slate-600 dark:text-slate-400'
                          }`}
                        >
                          Teil-Download (Par/Grp)
                        </button>
                        <button
                          type="button"
                          onClick={() => setDownloadMode('full')}
                          className={`px-2.5 py-1 text-xs font-medium rounded whitespace-nowrap ${
                            downloadMode === 'full'
                              ? 'bg-white dark:bg-slate-700 text-slate-900 dark:text-white'
                              : 'text-slate-600 dark:text-slate-400'
                          }`}
                        >
                          Voll-Download (inkl. Adr)
                        </button>
                      </div>
                      <button
                        type="button"
                        disabled={errorIssues.length > 0}
                        onClick={() => handleExecuteProgramming(downloadMode)}
                        className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold bg-sky-700 hover:bg-sky-800 disabled:opacity-50 text-white rounded-md whitespace-nowrap"
                      >
                        <Download className="w-3.5 h-3.5" aria-hidden="true" />
                        Sequenz ausführen
                      </button>
                    </div>
                  </div>

                  <div className="overflow-x-auto border border-slate-200 dark:border-slate-800 rounded-md">
                    <table className="w-full text-left border-collapse text-xs">
                      <thead>
                        <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60 text-slate-500">
                          <th className="py-2 px-3 font-medium">Schritt</th>
                          <th className="py-2 px-3 font-medium">Dienst</th>
                          <th className="py-2 px-3 font-medium">Aktion</th>
                          <th className="py-2 px-3 font-medium">CEMI-Frame (Hex)</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100 dark:divide-slate-800 font-mono">
                        {livePlan.steps.map((st) => (
                          <tr key={st.order}>
                            <td className="py-2 px-3 tabular-nums text-slate-500">0{st.order}</td>
                            <td className="py-2 px-3 text-sky-700 dark:text-sky-400 whitespace-nowrap">
                              {st.service}
                            </td>
                            <td className="py-2 px-3 font-sans text-slate-700 dark:text-slate-300">
                              {st.description}
                            </td>
                            <td className="py-2 px-3 text-[11px] text-slate-500 whitespace-nowrap tabular-nums">
                              {st.cemiHex}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>

                {/* Linux knxd & Home Assistant Export Blocks */}
                <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
                  <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-4 space-y-2.5">
                    <div className="flex items-center justify-between">
                      <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-900 dark:text-slate-100">
                        <Terminal className="w-3.5 h-3.5 text-sky-700 dark:text-sky-400" aria-hidden="true" />
                        Linux knxd / knxtool Skript
                      </div>
                      <button
                        type="button"
                        onClick={() => handleCopyText(livePlan.linuxKnxdScript, 'linux')}
                        className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 rounded"
                      >
                        {copiedBlock === 'linux' ? (
                          <>
                            <Check className="w-3 h-3 text-emerald-600" aria-hidden="true" />
                            Kopiert
                          </>
                        ) : (
                          <>
                            <Copy className="w-3 h-3" aria-hidden="true" />
                            Skript kopieren
                          </>
                        )}
                      </button>
                    </div>
                    <pre className="p-3 bg-slate-950 text-slate-100 rounded font-mono text-[11px] overflow-x-auto">
                      {livePlan.linuxKnxdScript}
                    </pre>
                  </div>

                  <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-4 space-y-2.5">
                    <div className="flex items-center justify-between">
                      <div className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                        Home Assistant <code className="font-mono">knx.send</code> Dienstaufruf
                      </div>
                      <button
                        type="button"
                        onClick={() => handleCopyText(livePlan.homeAssistantServiceYaml, 'ha')}
                        className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 rounded"
                      >
                        {copiedBlock === 'ha' ? (
                          <>
                            <Check className="w-3 h-3 text-emerald-600" aria-hidden="true" />
                            Kopiert
                          </>
                        ) : (
                          <>
                            <Copy className="w-3 h-3" aria-hidden="true" />
                            YAML kopieren
                          </>
                        )}
                      </button>
                    </div>
                    <pre className="p-3 bg-slate-950 text-slate-100 rounded font-mono text-[11px] overflow-x-auto">
                      {livePlan.homeAssistantServiceYaml}
                    </pre>
                  </div>
                </div>
              </div>
            )}
          </>
        )}
      </main>
    </div>
  );
};
