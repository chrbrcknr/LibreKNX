import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  BookOpen,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Link2,
  PackageCheck,
  RotateCcw,
  Trash2,
  Unlink,
} from 'lucide-react';
import type {
  BuildingSpace,
  CatalogItem,
  ComObjectFlags,
  DeviceParameter,
  GroupAddress,
  KnxDevice,
  KnxProject,
  Language,
  WorkspaceTab,
} from '../types/knx';
import {
  checkDptCompatibility,
  formatPhysicalAddress,
  parsePhysicalAddress,
} from '../utils/knxDpt';
import {
  formatComObjectSummaryHeadline,
  summarizeDeviceComObjects,
} from '../utils/comObjectSummary';
import {
  buildClusterParameterTree,
  describeConditions,
  getVisibleComObjects,
  getVisibleParameters,
  groupClusterNodesForDisplay,
  isGenericDeviceName,
  ParameterDisplayBranch,
  ParameterDisplayItem,
} from '../utils/parameterConditions';
import { formatSpaceWithFloor } from '../core/projectCommands';
import { suggestCatalogMatches } from '../core/catalogMatching';
import { UI_TEXT } from '../i18n/translations';
import { ProjectVersionSnapshot } from '../utils/versionHistory';
import { ParameterControl } from './ParameterControl';
import { VersionHistory } from './VersionHistory';
import { GroupAddressInspector } from './GroupAddressInspector';
import { SpaceInspector } from './SpaceInspector';

interface PropertiesInspectorProps {
  activeTab: WorkspaceTab;
  device: KnxDevice | null;
  selectedGaId?: string | null;
  selectedSpaceId?: string | null;
  activeProject: KnxProject;
  projectHistory: ProjectVersionSnapshot[];
  groupAddresses: GroupAddress[];
  spaces: BuildingSpace[];
  customCatalog?: CatalogItem[];
  language: Language;
  width?: number;
  onUpdateDevice: (updated: KnxDevice) => void;
  onDeleteDevice: (deviceId: string) => void;
  onProgramDevice: (deviceId: string) => void;
  onLinkGroupAddress: (deviceId: string, comObjectId: string, groupAddressId: string) => boolean | void;
  onUnlinkGroupAddress: (deviceId: string, comObjectId: string, groupAddressId: string) => void;
  onToggleComFlag: (
    deviceId: string,
    comObjectId: string,
    flag: keyof ComObjectFlags
  ) => void;
  onUpdateGroupAddress?: (
    gaId: string,
    patch: Partial<Pick<GroupAddress, 'name' | 'dpt' | 'description'>>
  ) => void;
  onDeleteGroupAddress?: (gaId: string) => void;
  onDeleteSpace?: (spaceId: string) => void;
  onSelectDevice?: (deviceId: string) => void;
  onOpenDeviceParameters?: (deviceId: string) => void;
  onOpenParametersPage?: () => void;
  onBindCatalogProduct?: (
    deviceId: string,
    item: CatalogItem,
    opts?: { replaceName?: boolean }
  ) => void;
  onOpenCatalogForDevice?: (deviceId: string) => void;
  onRevertVersion: (entry: ProjectVersionSnapshot) => void;
  onSaveSnapshot: (label?: string) => void;
  onClearHistory: () => void;
}

export const PropertiesInspector: React.FC<PropertiesInspectorProps> = ({
  activeTab,
  device,
  selectedGaId = null,
  selectedSpaceId = null,
  activeProject,
  projectHistory,
  groupAddresses,
  spaces,
  customCatalog = [],
  language,
  width = 348,
  onUpdateDevice,
  onDeleteDevice,
  onProgramDevice,
  onLinkGroupAddress,
  onUnlinkGroupAddress,
  onToggleComFlag,
  onUpdateGroupAddress,
  onDeleteGroupAddress,
  onDeleteSpace,
  onSelectDevice,
  onOpenDeviceParameters,
  onOpenParametersPage,
  onBindCatalogProduct,
  onOpenCatalogForDevice,
  onRevertVersion,
  onSaveSnapshot,
  onClearHistory,
}) => {
  const t = UI_TEXT[language];
  const [inspectorTab, setInspectorTab] = useState<
    'comObjects' | 'parameters' | 'general' | 'history'
  >('comObjects');
  const [buildingsScope, setBuildingsScope] = useState<'space' | 'device'>('space');
  const [selectedGaByCo, setSelectedGaByCo] = useState<Record<string, string>>({});
  const [linkWarningByCo, setLinkWarningByCo] = useState<Record<string, string>>({});
  const [coFilter, setCoFilter] = useState<'all' | 'unlinked'>('all');
  const [addrInput, setAddrInput] = useState<string>('');
  const [addrError, setAddrError] = useState<string>('');
  const [bindCatalogId, setBindCatalogId] = useState<string>('');
  const [replaceBoundName, setReplaceBoundName] = useState<boolean>(false);
  const [collapsedParamBranches, setCollapsedParamBranches] = useState<Record<string, boolean>>({});

  const allCatalogItems = customCatalog;

  useEffect(() => {
    setBuildingsScope('space');
  }, [selectedSpaceId]);

  useEffect(() => {
    setCoFilter('all');
    if (!device) {
      setBindCatalogId('');
      setReplaceBoundName(false);
      return;
    }
    setReplaceBoundName(isGenericDeviceName(device));
    const matches = suggestCatalogMatches(device, customCatalog, 1);
    const best = matches[0]?.item ?? customCatalog[0];
    setBindCatalogId(best?.id ?? '');
  }, [device?.id, customCatalog]);

  const paneStyle = { ['--inspector-w' as string]: `${width}px` } as React.CSSProperties;

  if (activeTab === 'groupAddresses') {
    const selectedGa = groupAddresses.find((g) => g.id === selectedGaId) ?? null;
    return (
      <aside
        aria-label="Eigenschaften Gruppenadresse"
        style={paneStyle}
        className="w-full xl:w-[var(--inspector-w)] shrink-0 bg-white dark:bg-slate-900 border-t xl:border-t-0 xl:border-l border-slate-200 dark:border-slate-800 flex flex-col max-h-full overflow-hidden"
      >
        <div
          role="tablist"
          aria-label="Inspektor Gruppenadresse"
          className="flex border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/40 px-2"
        >
          <button
            type="button"
            role="tab"
            aria-selected={inspectorTab !== 'history'}
            onClick={() => setInspectorTab('comObjects')}
            className={`px-3 py-2 text-xs font-medium border-b-2 transition-colors whitespace-nowrap ${
              inspectorTab !== 'history'
                ? 'border-sky-600 text-sky-700 dark:text-sky-300'
                : 'border-transparent text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
            }`}
          >
            Gruppenadresse
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={inspectorTab === 'history'}
            onClick={() => setInspectorTab('history')}
            className={`px-3 py-2 text-xs font-medium border-b-2 transition-colors whitespace-nowrap ${
              inspectorTab === 'history'
                ? 'border-sky-600 text-sky-700 dark:text-sky-300'
                : 'border-transparent text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
            }`}
          >
            {t.labels.history} ({projectHistory.length})
          </button>
        </div>

        {inspectorTab === 'history' ? (
          <div className="flex-1 overflow-y-auto p-4">
            <VersionHistory
              project={activeProject}
              entries={projectHistory}
              language={language}
              onRevertVersion={onRevertVersion}
              onSaveSnapshot={onSaveSnapshot}
              onClearHistory={onClearHistory}
            />
          </div>
        ) : (
          <GroupAddressInspector
            project={activeProject}
            groupAddress={selectedGa}
            onUpdateGroupAddress={onUpdateGroupAddress}
            onDeleteGroupAddress={onDeleteGroupAddress}
            onSelectDevice={(id) => onSelectDevice?.(id)}
            onOpenDeviceParameters={(id) => onOpenDeviceParameters?.(id)}
          />
        )}
      </aside>
    );
  }

  if (activeTab === 'buildings' && (buildingsScope === 'space' || !device)) {
    const selectedSpace = spaces.find((s) => s.id === selectedSpaceId) ?? null;
    return (
      <aside
        aria-label="Eigenschaften Gebäude & Raum"
        style={paneStyle}
        className="w-full xl:w-[var(--inspector-w)] shrink-0 bg-white dark:bg-slate-900 border-t xl:border-t-0 xl:border-l border-slate-200 dark:border-slate-800 flex flex-col max-h-full overflow-hidden"
      >
        <div
          role="tablist"
          aria-label="Inspektor Gebäude"
          className="flex border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/40 px-2 overflow-x-auto"
        >
          <button
            type="button"
            role="tab"
            aria-selected={inspectorTab !== 'history'}
            onClick={() => setInspectorTab('comObjects')}
            className={`px-3 py-2 text-xs font-medium border-b-2 transition-colors whitespace-nowrap ${
              inspectorTab !== 'history'
                ? 'border-sky-600 text-sky-700 dark:text-sky-300'
                : 'border-transparent text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
            }`}
          >
            Raum / Bereich
          </button>
          {device && (
            <button
              type="button"
              role="tab"
              aria-selected={false}
              onClick={() => {
                setBuildingsScope('device');
                setInspectorTab('general');
              }}
              className="px-3 py-2 text-xs font-medium border-b-2 border-transparent text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200 whitespace-nowrap"
            >
              Gerät ({formatPhysicalAddress(device.areaAddress, device.lineAddress, device.deviceAddress)})
            </button>
          )}
          <button
            type="button"
            role="tab"
            aria-selected={inspectorTab === 'history'}
            onClick={() => setInspectorTab('history')}
            className={`px-3 py-2 text-xs font-medium border-b-2 transition-colors whitespace-nowrap ${
              inspectorTab === 'history'
                ? 'border-sky-600 text-sky-700 dark:text-sky-300'
                : 'border-transparent text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
            }`}
          >
            {t.labels.history} ({projectHistory.length})
          </button>
        </div>

        {inspectorTab === 'history' ? (
          <div className="flex-1 overflow-y-auto p-4">
            <VersionHistory
              project={activeProject}
              entries={projectHistory}
              language={language}
              onRevertVersion={onRevertVersion}
              onSaveSnapshot={onSaveSnapshot}
              onClearHistory={onClearHistory}
            />
          </div>
        ) : (
          <SpaceInspector
            project={activeProject}
            space={selectedSpace}
            onSelectDevice={(id) => {
              onSelectDevice?.(id);
              setBuildingsScope('device');
              setInspectorTab('general');
            }}
            onOpenDeviceParameters={(id) => onOpenDeviceParameters?.(id)}
            onDeleteSpace={onDeleteSpace}
          />
        )}
      </aside>
    );
  }

  if (!device) {
    return (
      <aside
        aria-label={t.labels.properties}
        style={paneStyle}
        className="w-full xl:w-[var(--inspector-w)] shrink-0 bg-white dark:bg-slate-900 border-t xl:border-t-0 xl:border-l border-slate-200 dark:border-slate-800 flex flex-col max-h-full overflow-hidden"
      >
        <div
          role="tablist"
          aria-label="Inspektor ohne Geräteauswahl"
          className="flex border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/40 px-2"
        >
          <button
            type="button"
            role="tab"
            aria-selected={inspectorTab !== 'history'}
            onClick={() => setInspectorTab('comObjects')}
            className={`px-3 py-2 text-xs font-medium border-b-2 transition-colors whitespace-nowrap ${
              inspectorTab !== 'history'
                ? 'border-sky-600 text-sky-700 dark:text-sky-300'
                : 'border-transparent text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
            }`}
          >
            {t.labels.properties}
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={inspectorTab === 'history'}
            onClick={() => setInspectorTab('history')}
            className={`px-3 py-2 text-xs font-medium border-b-2 transition-colors whitespace-nowrap ${
              inspectorTab === 'history'
                ? 'border-sky-600 text-sky-700 dark:text-sky-300'
                : 'border-transparent text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
            }`}
          >
            {t.labels.history} ({projectHistory.length})
          </button>
        </div>

        {inspectorTab === 'history' ? (
          <div className="flex-1 overflow-y-auto p-4">
            <VersionHistory
              project={activeProject}
              entries={projectHistory}
              language={language}
              onRevertVersion={onRevertVersion}
              onSaveSnapshot={onSaveSnapshot}
              onClearHistory={onClearHistory}
            />
          </div>
        ) : (
          <div className="flex-1 p-6 flex flex-col justify-center items-center text-center">
            <p className="text-sm font-semibold text-slate-800 dark:text-slate-200 mb-1">
              {t.labels.properties}
            </p>
            <p className="text-xs text-slate-500 dark:text-slate-400 max-w-[260px] leading-relaxed">
              {t.labels.noDeviceSelected}
            </p>
          </div>
        )}
      </aside>
    );
  }

  const physAddr = formatPhysicalAddress(
    device.areaAddress,
    device.lineAddress,
    device.deviceAddress
  );
  const activeComObjects = getVisibleComObjects(device.comObjects, device.parameters);
  const activeParameters = getVisibleParameters(device.parameters);
  const allParamById = new Map<string, DeviceParameter>();
  for (const p of device.parameters) {
    allParamById.set(p.id, p);
  }
  const needsDownload =
    !device.programming.Adr ||
    !device.programming.Prg ||
    !device.programming.Par ||
    !device.programming.Grp;

  const rooms = spaces.filter((s) => s.type === 'Room' || s.type === 'DistributionBoard');

  const handlePhysicalAddressApply = () => {
    const parsed = parsePhysicalAddress(addrInput || physAddr);
    if (!parsed) {
      setAddrError('Ungültiges Format (erwartet z. B. 1.1.12, Bereich 0–15, Gerät 0–255).');
      return;
    }
    setAddrError('');
    onUpdateDevice({
      ...device,
      areaAddress: parsed.area,
      lineAddress: parsed.line,
      deviceAddress: parsed.device,
      programming: { ...device.programming, Adr: false },
    });
  };

  const flagOrder: { key: keyof ComObjectFlags; labelDe: string; title: string }[] = [
    { key: 'C', labelDe: 'K', title: 'Kommunikation (Communication)' },
    { key: 'R', labelDe: 'L', title: 'Lesen (Read)' },
    { key: 'W', labelDe: 'S', title: 'Schreiben (Write)' },
    { key: 'T', labelDe: 'Ü', title: 'Übertragen (Transmit)' },
    { key: 'U', labelDe: 'A', title: 'Aktualisieren (Update)' },
    { key: 'I', labelDe: 'I', title: 'Initialisieren (Init)' },
  ];

  return (
    <aside
      aria-label={t.labels.properties}
      style={paneStyle}
      className="w-full xl:w-[var(--inspector-w)] shrink-0 bg-white dark:bg-slate-900 border-t xl:border-t-0 xl:border-l border-slate-200 dark:border-slate-800 flex flex-col max-h-full overflow-hidden"
    >
      {/* Device Header */}
      <div className="p-4 border-b border-slate-200 dark:border-slate-800">
        <div className="flex items-start justify-between gap-3">
          <div
            className={`min-w-0 ${onOpenParametersPage ? 'cursor-pointer' : ''}`}
            onDoubleClick={() => onOpenParametersPage?.()}
            title={onOpenParametersPage ? 'Doppelklick: Parameter öffnen' : undefined}
          >
            <div className="flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400 mb-0.5">
              <span
                title="Physikalische Adresse (Hardware: Bereich.Linie.Gerät)"
                className="font-mono font-semibold text-indigo-700 dark:text-indigo-400 tabular-nums"
              >
                PA {physAddr}
              </span>
              <span aria-hidden="true">·</span>
              <span className="truncate">{device.manufacturer}</span>
              <span aria-hidden="true">·</span>
              <span className="font-mono">{device.medium}</span>
            </div>
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100 truncate">
              {device.name}
            </h2>
          </div>

          <button
            type="button"
            onClick={() => onProgramDevice(device.id)}
            className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors whitespace-nowrap shrink-0 ${
              needsDownload
                ? 'bg-amber-600 hover:bg-amber-700 text-white'
                : 'bg-emerald-700 hover:bg-emerald-800 text-white'
            }`}
          >
            {needsDownload ? t.actions.programDevice : 'Aktuell'}
          </button>
        </div>

        {/* Programming status row */}
        <div className="mt-3 pt-2.5 border-t border-slate-100 dark:border-slate-800 flex items-center justify-between gap-2 text-xs">
          <span className="text-slate-500 dark:text-slate-400 shrink-0">Status:</span>
          <div className="flex flex-wrap items-center justify-end gap-x-2.5 gap-y-1 font-mono tabular-nums">
            {(['Adr', 'Prg', 'Par', 'Grp', 'Cfg'] as const).map((flag) => (
              <span
                key={flag}
                className={`inline-flex items-center gap-0.5 ${
                  device.programming[flag]
                    ? 'text-emerald-700 dark:text-emerald-400 font-semibold'
                    : 'text-amber-600 dark:text-amber-400 font-medium'
                }`}
              >
                <span>{flag}</span>
                <span aria-hidden="true">{device.programming[flag] ? '✓' : '○'}</span>
              </span>
            ))}
          </div>
        </div>
      </div>

      {/* Inspector Tabs */}
      <div
        role="tablist"
        aria-label="Geräteinspektor"
        className="flex overflow-x-auto border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/40 px-2 gap-0.5"
      >
        {activeTab === 'buildings' && (
          <button
            type="button"
            role="tab"
            aria-selected={false}
            onClick={() => setBuildingsScope('space')}
            className="px-2 py-2 text-xs font-medium border-b-2 border-transparent text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200 whitespace-nowrap"
          >
            Raum / Bereich
          </button>
        )}
        <button
          type="button"
          role="tab"
          aria-selected={inspectorTab === 'comObjects'}
          aria-label={`${t.labels.comObjects} (${activeComObjects.length})`}
          title={t.labels.comObjects}
          onClick={() => setInspectorTab('comObjects')}
          className={`px-2 py-2 text-xs font-medium border-b-2 transition-colors whitespace-nowrap ${
            inspectorTab === 'comObjects'
              ? 'border-sky-600 text-sky-700 dark:text-sky-300'
              : 'border-transparent text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
          }`}
        >
          {language === 'en' ? 'Comm. Obj.' : 'Komm.-Obj.'} ({activeComObjects.length})
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={inspectorTab === 'parameters'}
          onClick={() => setInspectorTab('parameters')}
          className={`px-2 py-2 text-xs font-medium border-b-2 transition-colors whitespace-nowrap ${
            inspectorTab === 'parameters'
              ? 'border-sky-600 text-sky-700 dark:text-sky-300'
              : 'border-transparent text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
          }`}
        >
          {t.labels.parameters} ({activeParameters.length})
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={inspectorTab === 'general'}
          onClick={() => {
            setAddrInput(physAddr);
            setAddrError('');
            setInspectorTab('general');
          }}
          className={`px-2 py-2 text-xs font-medium border-b-2 transition-colors whitespace-nowrap ${
            inspectorTab === 'general'
              ? 'border-sky-600 text-sky-700 dark:text-sky-300'
              : 'border-transparent text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
          }`}
        >
          {language === 'en' ? 'Device' : 'Gerät'}
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={inspectorTab === 'history'}
          onClick={() => setInspectorTab('history')}
          className={`px-2 py-2 text-xs font-medium border-b-2 transition-colors whitespace-nowrap ${
            inspectorTab === 'history'
              ? 'border-sky-600 text-sky-700 dark:text-sky-300'
              : 'border-transparent text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
          }`}
        >
          {t.labels.history} ({projectHistory.length})
        </button>
      </div>

      {/* Tab Body */}
      <div className="flex-1 overflow-y-auto p-4 space-y-4">
        {inspectorTab === 'comObjects' && (() => {
          const coSummary = summarizeDeviceComObjects(device);
          const isEn = language === 'en';
          const visibleComObjects =
            coFilter === 'unlinked'
              ? coSummary.unlinkedComObjects
              : activeComObjects;

          return (
            <>
              {activeComObjects.length === 0 ? (
                <p className="text-xs text-slate-500 dark:text-slate-400 py-6 text-center">
                  {isEn
                    ? 'This device has no communication objects (e.g. IP interface or bus coupler).'
                    : 'Dieses Gerät besitzt keine Kommunikationsobjekte (z. B. IP-Schnittstelle oder Buskoppler).'}
                </p>
              ) : (
                <>
                  {/* Communication Object Linking & Programming Status Summary */}
                  <section
                    aria-label={
                      isEn
                        ? 'Communication Object Programming Summary'
                        : 'Programmierstatus der Kommunikationsobjekte'
                    }
                    className="p-3 rounded-md border border-slate-200 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-950/50 space-y-2.5"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                          {isEn
                            ? 'CO Linking & Programming Status'
                            : 'KO-Verknüpfung & Programmierstatus'}
                        </div>
                        <div className="text-[11px] text-slate-600 dark:text-slate-400 font-mono tabular-nums mt-0.5">
                          {formatComObjectSummaryHeadline(coSummary, language)}
                        </div>
                      </div>
                      <span
                        className={`text-[11px] font-mono font-semibold tabular-nums whitespace-nowrap shrink-0 ${
                          coSummary.grpProgrammed
                            ? 'text-emerald-700 dark:text-emerald-400'
                            : 'text-amber-700 dark:text-amber-400'
                        }`}
                      >
                        {coSummary.grpProgrammed
                          ? isEn
                            ? 'Grp✓ synced'
                            : 'Grp✓ aktuell'
                          : isEn
                          ? 'Grp○ pending'
                          : 'Grp○ offen'}
                      </span>
                    </div>

                    {/* Progress bar */}
                    <div
                      aria-hidden="true"
                      className="h-1.5 w-full bg-slate-200 dark:bg-slate-800 rounded-full overflow-hidden"
                    >
                      <div
                        className={`h-full transition-all duration-200 ${
                          coSummary.unlinkedCount === 0
                            ? 'bg-emerald-600 dark:bg-emerald-500'
                            : 'bg-amber-500 dark:bg-amber-400'
                        }`}
                        style={{ width: `${coSummary.linkedPercent}%` }}
                      />
                    </div>

                    {/* Filter toggle (All vs Unlinked) */}
                    <div className="flex items-center justify-between gap-2 pt-0.5">
                      <div
                        role="group"
                        aria-label={isEn ? 'Filter communication objects' : 'Kommunikationsobjekte filtern'}
                        className="inline-flex items-center p-0.5 bg-slate-200/80 dark:bg-slate-800 rounded-md"
                      >
                        <button
                          type="button"
                          onClick={() => setCoFilter('all')}
                          aria-pressed={coFilter === 'all'}
                          className={`px-2 py-1 text-[11px] font-medium rounded transition-colors whitespace-nowrap tabular-nums ${
                            coFilter === 'all'
                              ? 'bg-white dark:bg-slate-700 text-slate-900 dark:text-white'
                              : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                          }`}
                        >
                          {isEn ? 'All' : 'Alle'} ({coSummary.total})
                        </button>
                        <button
                          type="button"
                          onClick={() => setCoFilter('unlinked')}
                          aria-pressed={coFilter === 'unlinked'}
                          className={`px-2 py-1 text-[11px] font-medium rounded transition-colors whitespace-nowrap tabular-nums ${
                            coFilter === 'unlinked'
                              ? 'bg-white dark:bg-slate-700 text-slate-900 dark:text-white'
                              : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                          }`}
                        >
                          {isEn ? 'Unlinked' : 'Ohne GA'} ({coSummary.unlinkedCount})
                        </button>
                      </div>

                      {!coSummary.grpProgrammed && (
                        <button
                          type="button"
                          onClick={() => onProgramDevice(device.id)}
                          className="text-[11px] font-semibold text-amber-700 dark:text-amber-400 hover:underline whitespace-nowrap shrink-0"
                        >
                          {isEn ? 'Program Grp' : 'Grp programmieren'}
                        </button>
                      )}
                    </div>

                    {/* Quick summary of unlinked KOs or complete confirmation */}
                    {coSummary.unlinkedCount > 0 ? (
                      <div className="pt-2 border-t border-slate-200/80 dark:border-slate-800 space-y-1">
                        <div className="flex items-center gap-1.5 text-[11px] font-medium text-amber-800 dark:text-amber-300">
                          <AlertTriangle className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                          <span>
                            {isEn
                              ? `${coSummary.unlinkedCount} object(s) not yet linked to a group address:`
                              : `${coSummary.unlinkedCount} Objekt${coSummary.unlinkedCount === 1 ? '' : 'e'} noch ohne Gruppenadresse:`}
                          </span>
                        </div>
                        <ul className="space-y-1">
                          {coSummary.unlinkedComObjects.map((unlinkedCo) => (
                            <li key={unlinkedCo.id}>
                              <button
                                type="button"
                                onClick={() => {
                                  const el = document.getElementById(`co-card-${unlinkedCo.id}`);
                                  el?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
                                  const selectEl = document.getElementById(`ga-link-${unlinkedCo.id}`);
                                  selectEl?.focus();
                                }}
                                className="w-full text-left flex items-center justify-between gap-2 px-2 py-1 rounded text-[11px] bg-white dark:bg-slate-900 border border-amber-200/90 dark:border-amber-900/70 hover:border-amber-400 dark:hover:border-amber-700 text-slate-800 dark:text-slate-200 transition-colors"
                              >
                                <span className="truncate">
                                  <span className="font-mono font-semibold text-amber-700 dark:text-amber-400 tabular-nums mr-1.5">
                                    KO {unlinkedCo.number}
                                  </span>
                                  {unlinkedCo.name}
                                </span>
                                <span className="font-mono text-[10px] text-slate-500 dark:text-slate-400 shrink-0 tabular-nums">
                                  DPT {unlinkedCo.dpt}
                                </span>
                              </button>
                            </li>
                          ))}
                        </ul>
                      </div>
                    ) : (
                      <div className="pt-2 border-t border-slate-200/80 dark:border-slate-800 flex items-center gap-1.5 text-[11px] text-emerald-700 dark:text-emerald-400">
                        <CheckCircle2 className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                        <span>
                          {coSummary.grpProgrammed
                            ? isEn
                              ? 'All communication objects linked and programmed (Grp✓).'
                              : 'Alle Kommunikationsobjekte verknüpft und programmiert (Grp✓).'
                            : isEn
                            ? 'All objects linked — download required to update association table (Grp○).'
                            : 'Alle Objekte verknüpft — Download für Assoziationstabelle erforderlich (Grp○).'}
                        </span>
                      </div>
                    )}
                  </section>

                  {visibleComObjects.length === 0 ? (
                    <p className="text-xs text-slate-500 dark:text-slate-400 py-4 text-center">
                      {isEn
                        ? 'Every communication object on this device is already linked.'
                        : 'Alle Kommunikationsobjekte dieses Geräts sind bereits mit Gruppenadressen verknüpft.'}
                    </p>
                  ) : (
                    visibleComObjects.map((co) => {
                      const candidateGaId =
                        selectedGaByCo[co.id] ||
                        groupAddresses.find(
                          (g) => !co.groupAddressIds.includes(g.id) && g.dpt === co.dpt
                        )?.id ||
                        groupAddresses.find((g) => !co.groupAddressIds.includes(g.id))?.id ||
                        '';
                      const candidateGa = groupAddresses.find((g) => g.id === candidateGaId);
                      const candidateCompat = candidateGa
                        ? checkDptCompatibility(co.dpt, candidateGa.dpt, co.objectSize, candidateGa.address)
                        : null;
                      const activeWarning = linkWarningByCo[co.id];
                      const isLinked = co.groupAddressIds.length > 0;

                      return (
                        <div
                          key={co.id}
                          id={`co-card-${co.id}`}
                          className="pb-4 border-b border-slate-200 dark:border-slate-800 last:border-b-0"
                        >
                          <div className="flex items-start justify-between gap-2">
                            <div className="min-w-0">
                              {(co.section || co.subSection) && (
                                <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                                  {[co.section, co.subSection].filter(Boolean).join(' · ')}
                                </div>
                              )}
                              <div className="text-xs text-slate-500 dark:text-slate-400 font-mono tabular-nums">
                                KO {co.number} · {co.objectSize} · DPT {co.dpt}
                              </div>
                              <div className="text-sm font-medium text-slate-900 dark:text-slate-100">
                                {co.name}
                              </div>
                              <div className="text-xs text-slate-500 dark:text-slate-400">
                                {co.functionText}
                              </div>
                              {co.visibleWhen && co.visibleWhen.length > 0 && (
                                <div className="text-[11px] text-sky-700 dark:text-sky-400 mt-0.5">
                                  ↳ {isEn ? 'Requires:' : 'Bedingt durch:'}{' '}
                                  {describeConditions(co.visibleWhen, allParamById)}
                                </div>
                              )}
                            </div>
                            <span
                              className={`text-[11px] font-medium whitespace-nowrap shrink-0 tabular-nums ${
                                isLinked
                                  ? coSummary.grpProgrammed
                                    ? 'text-emerald-700 dark:text-emerald-400'
                                    : 'text-sky-700 dark:text-sky-400'
                                  : 'text-amber-700 dark:text-amber-400'
                              }`}
                            >
                              {isLinked
                                ? coSummary.grpProgrammed
                                  ? isEn
                                    ? `${co.groupAddressIds.length} GA · Grp✓`
                                    : `${co.groupAddressIds.length} GA · Grp✓`
                                  : isEn
                                  ? `${co.groupAddressIds.length} GA · Grp○`
                                  : `${co.groupAddressIds.length} GA · Grp○`
                                : isEn
                                ? 'Unlinked ○'
                                : 'Keine GA ○'}
                            </span>
                          </div>

                    {/* ETS Flags (K L S Ü A I) */}
                    <div className="mt-2 flex items-center gap-1">
                      <span className="text-[11px] text-slate-500 dark:text-slate-400 mr-1">
                        Flags:
                      </span>
                      {flagOrder.map((fl) => {
                        const active = co.flags[fl.key];
                        return (
                          <button
                            key={fl.key}
                            type="button"
                            title={fl.title}
                            aria-label={`${co.name} Flag ${fl.title}`}
                            aria-pressed={active}
                            onClick={() => onToggleComFlag(device.id, co.id, fl.key)}
                            className={`w-6 h-6 text-[11px] font-mono font-semibold rounded border transition-colors ${
                              active
                                ? 'bg-sky-700 text-white border-sky-700 dark:bg-sky-600 dark:border-sky-600'
                                : 'bg-slate-50 dark:bg-slate-800 text-slate-400 border-slate-200 dark:border-slate-700'
                            }`}
                          >
                            {language === 'de' ? fl.labelDe : fl.key}
                          </button>
                        );
                      })}
                    </div>

                    {/* Linked Group Addresses */}
                    <div className="mt-2.5 space-y-1">
                      {co.groupAddressIds.map((gaId) => {
                        const ga = groupAddresses.find((g) => g.id === gaId);
                        if (!ga) return null;
                        return (
                          <div
                            key={gaId}
                            className="flex items-center justify-between gap-2 px-2 py-1 bg-slate-50 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700 rounded text-xs"
                          >
                            <div className="truncate">
                              <span className="font-mono font-semibold text-teal-700 dark:text-teal-400 mr-2 tabular-nums">
                                GA {ga.address}
                              </span>
                              <span className="text-slate-700 dark:text-slate-200">{ga.name}</span>
                            </div>
                            <button
                              type="button"
                              aria-label={`Verknüpfung ${ga.address} entfernen`}
                              onClick={() => onUnlinkGroupAddress(device.id, co.id, gaId)}
                              className="text-slate-400 hover:text-rose-600 p-0.5 shrink-0"
                            >
                              <Unlink className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        );
                      })}
                    </div>

                    {/* Link new GA control with DPT check */}
                    {groupAddresses.length > 0 && (
                      <div className="mt-2 space-y-1.5">
                        <div className="flex items-center gap-1.5">
                          <label htmlFor={`ga-link-${co.id}`} className="sr-only">
                            Gruppenadresse für {co.name} auswählen
                          </label>
                          <select
                            id={`ga-link-${co.id}`}
                            value={candidateGaId}
                            onChange={(e) => {
                              const nextId = e.target.value;
                              setSelectedGaByCo((prev) => ({ ...prev, [co.id]: nextId }));
                              const nextGa = groupAddresses.find((g) => g.id === nextId);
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
                            className={`flex-1 min-w-0 px-2 py-1 text-xs bg-white dark:bg-slate-950 border rounded text-slate-800 dark:text-slate-200 ${
                              candidateCompat && !candidateCompat.compatible
                                ? 'border-amber-400 dark:border-amber-700'
                                : 'border-slate-200 dark:border-slate-700'
                            }`}
                          >
                            {groupAddresses.map((ga) => {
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
                              onLinkGroupAddress(device.id, co.id, candidateGaId);
                            }}
                            className={`inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium border rounded shrink-0 transition-colors ${
                              candidateCompat && !candidateCompat.compatible
                                ? 'bg-amber-50 dark:bg-amber-950/40 border-amber-300 dark:border-amber-800 text-amber-800 dark:text-amber-300'
                                : 'bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 border-slate-200 dark:border-slate-700 text-slate-800 dark:text-slate-100'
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
                      </div>
                    );
                  })
                  )}
                </>
              )}
            </>
          );
        })()}

        {inspectorTab === 'parameters' && (() => {
          const isParamChanged = (p: DeviceParameter): boolean => {
            if (p.defaultValue === undefined) return false;
            if (p.type === 'boolean') return Boolean(p.value) !== Boolean(p.defaultValue);
            if (p.type === 'number') return Number(p.value) !== Number(p.defaultValue);
            return String(p.value) !== String(p.defaultValue);
          };

          const updateParamVal = (paramId: string, nextVal: string | number | boolean) => {
            const updatedParams = device.parameters.map((p) =>
              p.id === paramId ? { ...p, value: nextVal } : p
            );
            onUpdateDevice({
              ...device,
              parameters: updatedParams,
              programming: { ...device.programming, Par: false },
            });
          };

          const sectionMap = new Map<string, DeviceParameter[]>();
          for (const p of activeParameters) {
            const secName = p.section?.trim() || 'Allgemein';
            const list = sectionMap.get(secName);
            if (list) list.push(p);
            else sectionMap.set(secName, [p]);
          }
          const sectionGroups = Array.from(sectionMap.entries()).map(([section, items]) => {
            const subMap = new Map<string, DeviceParameter[]>();
            for (const p of items) {
              const sub = p.subSection?.trim() || '';
              const bucket = subMap.get(sub);
              if (bucket) bucket.push(p);
              else subMap.set(sub, [p]);
            }
            const subClusters = Array.from(subMap.entries()).map(([subSection, subItems]) => {
              const nodes = buildClusterParameterTree(
                subItems,
                device.parameters,
                activeComObjects,
                device.comObjects
              );
              return {
                subSection,
                displayItems: groupClusterNodesForDisplay(nodes),
              };
            });
            return {
              section,
              totalCount: items.length,
              subClusters,
            };
          });
          const modifiedCount = activeParameters.filter(isParamChanged).length;

          const renderInspectorParam = (
            item: Extract<ParameterDisplayItem, { kind: 'param' }>,
            hideConditionCaption: boolean
          ): React.ReactNode => {
            const { node, nestedBranches } = item;
            const { param, conditionText } = node;
            const modified = isParamChanged(param);
            const inputId = `param-${param.id}`;

            return (
              <div
                key={param.id}
                className={`transition-colors ${
                  modified ? 'bg-amber-50/55 dark:bg-amber-950/20' : ''
                }`}
              >
                {param.separatorInfo && (
                  <div className="px-3 py-1.5 bg-sky-50/70 dark:bg-sky-950/30 border-b border-sky-100 dark:border-sky-900/50 text-[11px] text-sky-900 dark:text-sky-200">
                    {param.separatorInfo}
                  </div>
                )}
                <div className="px-3 py-2.5 space-y-2">
                  <div className="space-y-0.5">
                    {!hideConditionCaption && conditionText && (
                      <div className="text-[11px] font-medium text-sky-700 dark:text-sky-400 leading-snug">
                        ↳ {conditionText}
                      </div>
                    )}
                    <div className="flex items-start justify-between gap-2">
                      <label
                        htmlFor={param.uiHint === 'radio' ? `${inputId}-0` : inputId}
                        className="text-xs font-medium text-slate-800 dark:text-slate-200 leading-snug"
                      >
                        {param.label}
                        {param.readOnly && (
                          <span className="ml-1.5 text-[10px] font-mono text-slate-400 dark:text-slate-500">
                            (nur Lesen)
                          </span>
                        )}
                      </label>
                      <div className="flex items-center gap-1 shrink-0">
                        {modified && (
                          <span className="px-1.5 py-0.5 rounded border border-amber-300/80 dark:border-amber-800 bg-amber-100/70 dark:bg-amber-900/40 text-[10px] font-semibold text-amber-800 dark:text-amber-200">
                            Geändert
                          </span>
                        )}
                        {modified && param.defaultValue !== undefined && !param.readOnly && (
                          <button
                            type="button"
                            onClick={() => updateParamVal(param.id, param.defaultValue!)}
                            title={`Standard: ${String(param.defaultValue)}`}
                            aria-label={`Parameter ${param.label} zurücksetzen`}
                            className="p-0.5 text-amber-600 hover:text-amber-800 dark:text-amber-400 dark:hover:text-amber-200 rounded"
                          >
                            <RotateCcw className="w-3 h-3" aria-hidden="true" />
                          </button>
                        )}
                      </div>
                    </div>
                  </div>

                  <ParameterControl
                    param={param}
                    inputId={inputId}
                    compact
                    onChange={(val) => updateParamVal(param.id, val)}
                  />
                </div>

                {nestedBranches.length > 0 && (
                  <div className="mx-2.5 mb-2.5 space-y-2">
                    {nestedBranches.map((br) => renderInspectorBranch(br))}
                  </div>
                )}
              </div>
            );
          };

          const renderInspectorBranch = (branch: ParameterDisplayBranch): React.ReactNode => {
            const branchKey = `${device.id}::${branch.key}`;
            const isCollapsed = collapsedParamBranches[branchKey] ?? false;
            return (
              <div
                key={branch.key}
                className="rounded-md border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/35 overflow-hidden"
              >
                <button
                  type="button"
                  onClick={() =>
                    setCollapsedParamBranches((prev) => ({
                      ...prev,
                      [branchKey]: !isCollapsed,
                    }))
                  }
                  aria-expanded={!isCollapsed}
                  className="w-full px-2.5 py-1.5 flex items-center justify-between gap-2 text-left bg-slate-100/80 dark:bg-slate-900/70 border-b border-slate-200/80 dark:border-slate-800 hover:bg-slate-100 dark:hover:bg-slate-800/80 transition-colors"
                >
                  <span className="flex items-center gap-1.5 min-w-0 text-[11px] font-semibold text-slate-700 dark:text-slate-300">
                    {isCollapsed ? (
                      <ChevronRight className="w-3.5 h-3.5 text-slate-400 shrink-0" aria-hidden="true" />
                    ) : (
                      <ChevronDown className="w-3.5 h-3.5 text-slate-400 shrink-0" aria-hidden="true" />
                    )}
                    <span className="truncate">{branch.conditionText}</span>
                  </span>
                  <span className="text-[10px] font-mono tabular-nums text-slate-400 shrink-0">
                    {branch.items.length}
                  </span>
                </button>
                {!isCollapsed && (
                  <div className="divide-y divide-slate-100 dark:divide-slate-800/80 bg-white dark:bg-slate-900">
                    {branch.items.map((child) => renderInspectorItem(child, true))}
                  </div>
                )}
              </div>
            );
          };

          const renderInspectorItem = (
            item: ParameterDisplayItem,
            hideConditionCaption: boolean
          ): React.ReactNode =>
            item.kind === 'branch'
              ? renderInspectorBranch(item.branch)
              : renderInspectorParam(item, hideConditionCaption);

          return (
            <div className="space-y-3.5">
              <div className="flex items-center justify-between gap-2 pb-2 border-b border-slate-100 dark:border-slate-800 text-[11px]">
                <span className="text-slate-500 dark:text-slate-400 tabular-nums">
                  {activeParameters.length} aktiv
                  {modifiedCount > 0 && (
                    <span className="ml-1.5 text-amber-700 dark:text-amber-400 font-semibold">
                      · {modifiedCount} geändert
                    </span>
                  )}
                </span>
                {onOpenParametersPage && (
                  <button
                    type="button"
                    onClick={onOpenParametersPage}
                    className="text-xs font-semibold text-sky-700 dark:text-sky-400 hover:underline whitespace-nowrap"
                  >
                    Vollansicht öffnen →
                  </button>
                )}
              </div>

              {activeParameters.length === 0 ? (
                <div className="py-6 px-3 text-center space-y-2.5 rounded-lg border border-dashed border-slate-200 dark:border-slate-800">
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    Keine Geräteparameter im Applikationsprogramm hinterlegt.
                  </p>
                  {onOpenCatalogForDevice && (
                    <button
                      type="button"
                      onClick={() => onOpenCatalogForDevice(device.id)}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold bg-sky-700 hover:bg-sky-800 text-white rounded-md transition-colors"
                    >
                      <BookOpen className="w-3.5 h-3.5" aria-hidden="true" />
                      Produktdatenbank / .knxprod verknüpfen
                    </button>
                  )}
                </div>
              ) : (
                sectionGroups.map((group) => (
                  <section
                    key={group.section}
                    className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden"
                  >
                    <header className="px-3 py-2 bg-slate-50/90 dark:bg-slate-950/50 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2">
                      <h3 className="text-[11px] font-semibold uppercase tracking-wide text-slate-600 dark:text-slate-300 truncate">
                        {group.section}
                      </h3>
                      <span className="text-[11px] font-mono tabular-nums text-slate-400 dark:text-slate-500 shrink-0">
                        {group.totalCount}
                      </span>
                    </header>

                    <div className="divide-y divide-slate-200/80 dark:divide-slate-800">
                      {group.subClusters.map((sub, subIdx) => (
                        <div key={sub.subSection || subIdx}>
                          {sub.subSection && (
                            <div className="px-3 py-1.5 bg-slate-50/70 dark:bg-slate-950/35 border-b border-slate-100 dark:border-slate-800 text-[11px] font-semibold text-slate-600 dark:text-slate-300 truncate">
                              {sub.subSection}
                            </div>
                          )}
                          <div className="divide-y divide-slate-100 dark:divide-slate-800/80">
                            {sub.displayItems.map((item) => renderInspectorItem(item, false))}
                          </div>
                        </div>
                      ))}
                    </div>
                  </section>
                ))
              )}
            </div>
          );
        })()}

        {inspectorTab === 'general' && (
          <div className="space-y-4">
            <div className="space-y-1">
              <label
                htmlFor="dev-name-input"
                className="block text-xs font-medium text-slate-700 dark:text-slate-300"
              >
                Gerätename
              </label>
              <input
                id="dev-name-input"
                type="text"
                value={device.name}
                onChange={(e) => onUpdateDevice({ ...device, name: e.target.value })}
                className="w-full px-2.5 py-1.5 text-xs bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded text-slate-900 dark:text-slate-100"
              />
            </div>

            <div className="space-y-1">
              <label
                htmlFor="dev-phys-addr"
                className="block text-xs font-medium text-indigo-700 dark:text-indigo-400"
              >
                Physikalische Adresse (Hardware · Bereich.Linie.Gerät)
              </label>
              <div className="flex items-center gap-2">
                <input
                  id="dev-phys-addr"
                  type="text"
                  value={addrInput}
                  onChange={(e) => setAddrInput(e.target.value)}
                  placeholder={physAddr}
                  className="flex-1 px-2.5 py-1.5 text-xs font-mono bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded text-slate-900 dark:text-slate-100"
                />
                <button
                  type="button"
                  onClick={handlePhysicalAddressApply}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium bg-sky-700 text-white rounded hover:bg-sky-800"
                >
                  <Check className="w-3.5 h-3.5" aria-hidden="true" />
                  Übernehmen
                </button>
              </div>
              {addrError && <p className="text-xs text-rose-600">{addrError}</p>}
            </div>

            <div className="space-y-1">
              <label
                htmlFor="dev-room-select"
                className="block text-xs font-medium text-slate-700 dark:text-slate-300"
              >
                Zugewiesener Raum / Verteiler
              </label>
              <select
                id="dev-room-select"
                value={device.roomId ?? ''}
                onChange={(e) =>
                  onUpdateDevice({ ...device, roomId: e.target.value || undefined })
                }
                className="w-full px-2.5 py-1.5 text-xs bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded text-slate-900 dark:text-slate-100"
              >
                <option value="">Nicht zugewiesen</option>
                {rooms.map((rm) => (
                  <option key={rm.id} value={rm.id}>
                    {formatSpaceWithFloor(rm.id, spaces)}
                  </option>
                ))}
              </select>
            </div>

            <dl className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/40 divide-y divide-slate-200/70 dark:divide-slate-800 text-xs">
              <div className="px-3 py-2 flex items-center justify-between gap-2">
                <dt className="text-slate-500 dark:text-slate-400">Bestellnummer</dt>
                <dd className="font-mono text-slate-800 dark:text-slate-200">{device.orderNumber}</dd>
              </div>
              <div className="px-3 py-2 flex items-center justify-between gap-2">
                <dt className="text-slate-500 dark:text-slate-400">Bus-Medium</dt>
                <dd className="font-mono text-slate-800 dark:text-slate-200">{device.medium}</dd>
              </div>
              <div className="px-3 py-2 space-y-0.5">
                <dt className="text-slate-500 dark:text-slate-400">Beschreibung</dt>
                <dd className="text-slate-700 dark:text-slate-300 leading-relaxed">
                  {device.description || '—'}
                </dd>
              </div>
            </dl>

            {onBindCatalogProduct && (
              <div className="rounded-lg border border-sky-200 dark:border-sky-900/70 bg-sky-50/50 dark:bg-sky-950/20 p-3 space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5 text-xs font-semibold text-sky-950 dark:text-sky-100">
                    <PackageCheck className="w-4 h-4 text-sky-700 dark:text-sky-400 shrink-0" aria-hidden="true" />
                    <span>Produktdatenbank verknüpfen</span>
                  </div>
                  {onOpenCatalogForDevice && (
                    <button
                      type="button"
                      onClick={() => onOpenCatalogForDevice(device.id)}
                      className="text-[11px] font-semibold text-sky-700 dark:text-sky-400 hover:underline whitespace-nowrap"
                    >
                      Katalog / .knxprod…
                    </button>
                  )}
                </div>

                <p className="text-[11px] text-slate-600 dark:text-slate-300 leading-snug">
                  Überträgt Klartext-Parameter &amp; KOs aus geladenen Produktdatenbanken auf PA{' '}
                  <span className="font-mono font-semibold">{physAddr}</span> (PA, Raum &amp; GA-Links bleiben erhalten).
                </p>

                {allCatalogItems.length === 0 ? (
                  <div className="text-[11px] text-slate-600 dark:text-slate-300 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded p-2.5 space-y-2">
                    <div>Noch keine Produktdatenbanken (.knxprod / XML) geladen.</div>
                    {onOpenCatalogForDevice && (
                      <button
                        type="button"
                        onClick={() => onOpenCatalogForDevice(device.id)}
                        className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-1.5 text-xs font-semibold bg-sky-700 hover:bg-sky-800 text-white rounded-md transition-colors"
                      >
                        <BookOpen className="w-3.5 h-3.5" aria-hidden="true" />
                        Produktdatenbank importieren…
                      </button>
                    )}
                  </div>
                ) : (
                  <div className="space-y-2">
                    <label htmlFor="dev-catalog-bind" className="sr-only">
                      Produktdatenbank auswählen
                    </label>
                    <select
                      id="dev-catalog-bind"
                      value={bindCatalogId}
                      onChange={(e) => setBindCatalogId(e.target.value)}
                      className="w-full px-2.5 py-1.5 text-xs bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded text-slate-900 dark:text-slate-100"
                    >
                      {allCatalogItems.map((item) => (
                        <option key={item.id} value={item.id}>
                          {item.manufacturer} · {item.name} ({item.defaultParameters.length} Param)
                        </option>
                      ))}
                    </select>

                  <label className="inline-flex items-center gap-2 text-[11px] text-slate-700 dark:text-slate-300 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={replaceBoundName}
                      onChange={(e) => setReplaceBoundName(e.target.checked)}
                      className="rounded border-slate-300 text-sky-700 focus:ring-sky-600"
                    />
                    <span>Gerätenamen aus Produktdatenbank übernehmen</span>
                  </label>

                    <button
                      type="button"
                      disabled={!bindCatalogId}
                      onClick={() => {
                        const chosen = allCatalogItems.find((c) => c.id === bindCatalogId);
                        if (chosen) {
                          onBindCatalogProduct(device.id, chosen, {
                            replaceName: replaceBoundName,
                          });
                        }
                      }}
                      className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-1.5 text-xs font-semibold bg-sky-700 hover:bg-sky-800 disabled:opacity-50 text-white rounded-md transition-colors"
                    >
                      <Link2 className="w-3.5 h-3.5" aria-hidden="true" />
                      Mit diesem Gerät verknüpfen
                    </button>
                  </div>
                )}
              </div>
            )}

            <div className="pt-3 border-t border-slate-200 dark:border-slate-800">
              <button
                type="button"
                onClick={() => onDeleteDevice(device.id)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-rose-700 dark:text-rose-400 bg-rose-50 dark:bg-rose-950/40 hover:bg-rose-100 dark:hover:bg-rose-950/70 border border-rose-200 dark:border-rose-900 rounded-md transition-colors"
              >
                <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                Gerät aus Projekt entfernen
              </button>
            </div>
          </div>
        )}

        {inspectorTab === 'history' && (
          <VersionHistory
            project={activeProject}
            entries={projectHistory}
            language={language}
            onRevertVersion={onRevertVersion}
            onSaveSnapshot={onSaveSnapshot}
            onClearHistory={onClearHistory}
          />
        )}
      </div>
    </aside>
  );
};
