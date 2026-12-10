import React, { useMemo, useState } from 'react';
import { AlertTriangle, BookOpen, Download, Loader2, Network, Plus, Search, UploadCloud } from 'lucide-react';
import { CatalogItem, KnxProject } from '../types/knx';
import { formatPhysicalAddress } from '../utils/knxDpt';
import { needsCatalogAssignment, suggestCatalogMatches } from '../core/catalogMatching';
import { useResizableColumns } from '../hooks/useResizableColumns';
import { ColumnResizeHandle, ResizableSplitHandle } from './ResizableDivider';

interface TopologyViewProps {
  project: KnxProject;
  catalog?: CatalogItem[];
  selectedDeviceId: string | null;
  searchQuery: string;
  isReadingAllBus?: boolean;
  onSelectDevice: (id: string) => void;
  onOpenDeviceParameters: (id: string) => void;
  onProgramDevice: (id: string) => void;
  onProgramAllLine: (areaAddr: number, lineAddr: number) => void;
  onAddLine: (areaId: string, address: number, name: string, medium: 'TP' | 'IP' | 'RF') => void;
  onOpenCatalog: () => void;
  onOpenBusScan: () => void;
  onReadAllBusDevices?: () => void;
  onBindSuggestedCatalog?: (deviceId: string, item: CatalogItem) => void;
  onOpenCatalogForDevice?: (deviceId: string) => void;
}

export const TopologyView: React.FC<TopologyViewProps> = ({
  project,
  catalog = [],
  selectedDeviceId,
  searchQuery,
  isReadingAllBus = false,
  onSelectDevice,
  onOpenDeviceParameters,
  onProgramDevice,
  onProgramAllLine,
  onAddLine,
  onOpenCatalog,
  onOpenBusScan,
  onReadAllBusDevices,
  onBindSuggestedCatalog,
  onOpenCatalogForDevice,
}) => {
  const [selectedAreaId, setSelectedAreaId] = useState<string | null>(null);
  const [selectedLineId, setSelectedLineId] = useState<string | null>(null);
  const [showAddLine, setShowAddLine] = useState(false);
  const [newLineName, setNewLineName] = useState('');
  const [newLineAddr, setNewLineAddr] = useState('3');
  const [newLineMedium, setNewLineMedium] = useState<'TP' | 'IP' | 'RF'>('TP');
  const [sidebarWidth, setSidebarWidth] = useState<number>(() => {
    try {
      const saved = Number(localStorage.getItem('libreknx_topo_sidebar_w_v1'));
      if (Number.isFinite(saved) && saved >= 210 && saved <= 420) return saved;
    } catch {
      // Ignore
    }
    return 270;
  });

  const handleSidebarResize = (next: number) => {
    setSidebarWidth(next);
    try {
      localStorage.setItem('libreknx_topo_sidebar_w_v1', String(next));
    } catch {
      // Ignore
    }
  };

  const {
    widths: colWidths,
    startResize: startColResize,
    nudgeColumn: nudgeCol,
    resetColumn: resetCol,
    resetWidths: resetColWidths,
    isModified: isColsModified,
  } = useResizableColumns(
    'libreknx_topo_cols_v2',
    {
      addr: 106,
      name: 184,
      vendor: 170,
      adr: 38,
      prg: 38,
      par: 38,
      grp: 38,
      cfg: 38,
      action: 96,
    },
    36,
    540
  );

  const activeLine = project.lines.find((l) => l.id === selectedLineId) ?? null;
  const activeArea =
    project.areas.find((a) => a.id === (activeLine?.areaId ?? selectedAreaId)) ?? null;

  const filteredDevices = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return project.devices
      .filter((d) => {
        if (activeLine) {
          const lineArea = project.areas.find((a) => a.id === activeLine.areaId);
          if (d.lineAddress !== activeLine.address || d.areaAddress !== lineArea?.address) {
            return false;
          }
        } else if (activeArea) {
          if (d.areaAddress !== activeArea.address) return false;
        }
        if (!q) return true;
        const addr = formatPhysicalAddress(d.areaAddress, d.lineAddress, d.deviceAddress);
        return (
          d.name.toLowerCase().includes(q) ||
          d.manufacturer.toLowerCase().includes(q) ||
          addr.includes(q)
        );
      })
      .sort(
        (a, b) =>
          a.areaAddress - b.areaAddress ||
          a.lineAddress - b.lineAddress ||
          a.deviceAddress - b.deviceAddress
      );
  }, [project.devices, project.areas, activeLine, activeArea, searchQuery]);

  const handleCreateLine = (e: React.FormEvent) => {
    e.preventDefault();
    const targetAreaId = activeArea?.id ?? project.areas[0]?.id;
    if (!targetAreaId) return;
    const addrNum = Math.max(0, Math.min(15, Number(newLineAddr) || 1));
    onAddLine(
      targetAreaId,
      addrNum,
      newLineName.trim() || `Linie ${addrNum}`,
      newLineMedium
    );
    setNewLineName('');
    setShowAddLine(false);
  };

  const sidebarStyle = { ['--topo-sidebar-w' as string]: `${sidebarWidth}px` } as React.CSSProperties;

  return (
    <div className="flex-1 flex flex-col lg:flex-row min-h-0 overflow-hidden">
      {/* Left Sidebar: Areas & Lines Tree */}
      <aside
        aria-label="KNX Topologiebaum"
        style={sidebarStyle}
        className="w-full lg:w-[var(--topo-sidebar-w)] shrink-0 bg-white dark:bg-slate-900 border-b lg:border-b-0 lg:border-r border-slate-200 dark:border-slate-800 flex flex-col max-h-[280px] lg:max-h-full"
      >
        <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
          <h2 className="text-xs font-semibold text-slate-700 dark:text-slate-200">
            Bus-Topologie
          </h2>
          <button
            type="button"
            onClick={() => setShowAddLine((v) => !v)}
            aria-label="Neue Bus-Linie anlegen"
            className="p-1 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 rounded"
          >
            <Plus className="w-3.5 h-3.5" />
          </button>
        </div>

        {showAddLine && (
          <form
            onSubmit={handleCreateLine}
            className="p-3 border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/40 space-y-2"
          >
            <label htmlFor="new-line-name" className="sr-only">
              Linienname
            </label>
            <input
              id="new-line-name"
              type="text"
              value={newLineName}
              onChange={(e) => setNewLineName(e.target.value)}
              placeholder="Name (z. B. Linie 1.3 Außen)"
              className="w-full px-2.5 py-1.5 text-xs bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded"
            />
            <div className="flex items-center gap-1.5">
              <label htmlFor="new-line-addr" className="sr-only">
                Linienadresse
              </label>
              <input
                id="new-line-addr"
                type="number"
                min={0}
                max={15}
                value={newLineAddr}
                onChange={(e) => setNewLineAddr(e.target.value)}
                className="w-14 px-2 py-1 text-xs font-mono bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded"
              />
              <label htmlFor="new-line-medium" className="sr-only">
                Übertragungsmedium
              </label>
              <select
                id="new-line-medium"
                value={newLineMedium}
                onChange={(e) => setNewLineMedium(e.target.value as 'TP' | 'IP' | 'RF')}
                className="flex-1 px-2 py-1 text-xs bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded"
              >
                <option value="TP">TP (Twisted Pair)</option>
                <option value="IP">KNXnet/IP</option>
                <option value="RF">KNX RF</option>
              </select>
              <button
                type="submit"
                className="px-2.5 py-1 text-xs font-semibold bg-sky-700 text-white rounded hover:bg-sky-800"
              >
                OK
              </button>
            </div>
          </form>
        )}

        <div className="flex-1 overflow-y-auto p-2 space-y-1">
          <button
            type="button"
            onClick={() => {
              setSelectedAreaId(null);
              setSelectedLineId(null);
            }}
            className={`w-full flex items-center justify-between px-3 py-1.5 text-xs rounded-md transition-colors ${
              selectedAreaId === null && selectedLineId === null
                ? 'bg-sky-50 dark:bg-sky-950/50 text-sky-800 dark:text-sky-200 font-semibold'
                : 'text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800/60'
            }`}
          >
            <span>Alle Bereiche & Linien</span>
            <span className="font-mono tabular-nums text-[11px] text-slate-400">
              {project.devices.length}
            </span>
          </button>

          {project.areas.map((area) => {
            const areaLines = project.lines.filter((l) => l.areaId === area.id);
            const isAreaSelected = selectedAreaId === area.id && !selectedLineId;
            return (
              <div key={area.id} className="space-y-0.5">
                <button
                  type="button"
                  onClick={() => {
                    setSelectedAreaId(area.id);
                    setSelectedLineId(null);
                  }}
                  className={`w-full flex items-center justify-between px-3 py-1.5 text-xs rounded-md transition-colors ${
                    isAreaSelected
                      ? 'bg-sky-50 dark:bg-sky-950/50 text-sky-800 dark:text-sky-200 font-semibold'
                      : 'text-slate-800 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800/60 font-medium'
                  }`}
                >
                  <span className="flex items-center gap-1.5 truncate">
                    <Network className="w-3.5 h-3.5 text-slate-400 shrink-0" aria-hidden="true" />
                    <span className="font-mono tabular-nums">{area.address}</span>
                    <span className="truncate">{area.name}</span>
                  </span>
                </button>

                {areaLines.map((line) => {
                  const isLineSelected = selectedLineId === line.id;
                  const count = project.devices.filter(
                    (d) => d.areaAddress === area.address && d.lineAddress === line.address
                  ).length;
                  return (
                    <button
                      key={line.id}
                      type="button"
                      onClick={() => {
                        setSelectedAreaId(area.id);
                        setSelectedLineId(line.id);
                      }}
                      className={`w-full flex items-center justify-between pl-7 pr-3 py-1.5 text-xs rounded-md transition-colors ${
                        isLineSelected
                          ? 'bg-sky-50 dark:bg-sky-950/50 text-sky-800 dark:text-sky-200 font-semibold'
                          : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800/60'
                      }`}
                    >
                      <span className="truncate">
                        <span className="font-mono tabular-nums mr-1.5">
                          {area.address}.{line.address}
                        </span>
                        {line.name}
                      </span>
                      <span className="font-mono tabular-nums text-[11px] text-slate-400 shrink-0 ml-2">
                        {line.medium} · {count}
                      </span>
                    </button>
                  );
                })}
              </div>
            );
          })}
        </div>
      </aside>

      <ResizableSplitHandle
        label="Breite des Topologiebaums anpassen"
        width={sidebarWidth}
        defaultWidth={270}
        minWidth={210}
        maxWidth={420}
        side="left"
        onResize={handleSidebarResize}
      />

      {/* Center Content: Bus Line Schematic & Devices Table */}
      <main className="flex-1 overflow-y-auto p-5 bg-slate-50 dark:bg-slate-950 space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-lg font-bold text-slate-900 dark:text-slate-100">
              {activeLine
                ? `${activeArea?.address ?? 1}.${activeLine.address} · ${activeLine.name}`
                : activeArea
                  ? `${activeArea.address} · ${activeArea.name}`
                  : 'Gesamte KNX Bus-Topologie'}
            </h1>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 tabular-nums">
              {filteredDevices.length} Busteilnehmer · Max. 64 pro TP-Linie ·{' '}
              <span className="text-indigo-700 dark:text-indigo-400 font-medium">
                Physikalische Adresse (PA: Bereich.Linie.Gerät)
              </span>{' '}
              identifiziert die Hardware
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {activeLine && activeArea && (
              <button
                type="button"
                onClick={() => onProgramAllLine(activeArea.address, activeLine.address)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-100 rounded-md transition-colors whitespace-nowrap shrink-0"
              >
                <UploadCloud className="w-3.5 h-3.5" aria-hidden="true" />
                Linie programmieren
              </button>
            )}
            {onReadAllBusDevices && (
              <button
                type="button"
                disabled={isReadingAllBus}
                onClick={onReadAllBusDevices}
                title="Alle erreichbaren Busteilnehmer auslesen, GAs wiederherstellen & Parameterwerte ins Projekt übernehmen"
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-700 disabled:opacity-50 text-slate-800 dark:text-slate-100 rounded-md transition-colors whitespace-nowrap shrink-0"
              >
                {isReadingAllBus ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin text-sky-600" aria-hidden="true" />
                ) : (
                  <Download className="w-3.5 h-3.5 text-emerald-700 dark:text-emerald-400" aria-hidden="true" />
                )}
                {isReadingAllBus ? 'Lese Bus-Geräte…' : 'Alle Bus-Geräte auslesen'}
              </button>
            )}
            <button
              type="button"
              onClick={onOpenBusScan}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-100 rounded-md transition-colors whitespace-nowrap shrink-0"
            >
              <Search className="w-3.5 h-3.5 text-sky-600" aria-hidden="true" />
              Bus scannen &amp; Merge
            </button>
            <button
              type="button"
              onClick={onOpenCatalog}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold bg-sky-700 hover:bg-sky-800 text-white rounded-md transition-colors whitespace-nowrap shrink-0"
            >
              <Plus className="w-3.5 h-3.5" aria-hidden="true" />
              Gerät aus Katalog
            </button>
          </div>
        </div>

        {/* Unlinked Catalog Warning & Suggestions Summary */}
        {(() => {
          const unlinked = filteredDevices.filter((d) => needsCatalogAssignment(d));
          if (unlinked.length === 0) return null;
          return (
            <section
              aria-label="Fehlende Katalogobjekt-Zuweisungen"
              className="rounded-lg border border-amber-200 dark:border-amber-900 bg-amber-50/70 dark:bg-amber-950/30 px-4 py-3 flex flex-wrap items-center justify-between gap-3 text-xs"
            >
              <div className="flex items-start gap-2.5 min-w-0">
                <AlertTriangle className="w-4 h-4 text-amber-700 dark:text-amber-400 shrink-0 mt-0.5" aria-hidden="true" />
                <div className="space-y-0.5">
                  <div className="font-semibold text-amber-950 dark:text-amber-100">
                    {unlinked.length} Gerät{unlinked.length === 1 ? ' hat' : 'e haben'} noch kein verknüpftes Katalogobjekt
                  </div>
                  <div className="text-amber-900/80 dark:text-amber-200/80">
                    {catalog.length === 0
                      ? 'Lade eine Hersteller-Produktdatenbank (.knxprod / XML) in den Katalog, um automatische Zuordnungsvorschläge zu erhalten.'
                      : 'Anhand der Gerätebezeichnung passende Katalogvorschläge werden direkt in der Gerätetabelle angezeigt.'}
                  </div>
                </div>
              </div>
              {onOpenCatalogForDevice && (
                <button
                  type="button"
                  onClick={() => onOpenCatalogForDevice(unlinked[0].id)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-white dark:bg-slate-900 border border-amber-300 dark:border-amber-800 text-amber-900 dark:text-amber-200 hover:bg-amber-100/60 dark:hover:bg-amber-950/60 rounded-md whitespace-nowrap shrink-0"
                >
                  <BookOpen className="w-3.5 h-3.5" aria-hidden="true" />
                  Katalog zuweisen
                </button>
              )}
            </section>
          );
        })()}

        {/* Visual KNX Bus Schematic Bar */}
        <section
          aria-label="Bus-Linien-Übersicht"
          className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-4"
        >
          <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400 mb-3">
            <span>Bus-Segment Visualisierung (TP1 9600 Baud / KNXnet/IP)</span>
            <span className="font-mono tabular-nums">
              Auslastung: {filteredDevices.length}/64 Teilnehmer ({Math.round((filteredDevices.length / 64) * 100)} %)
            </span>
          </div>
          <div className="relative pt-2 pb-1">
            <div className="h-0.5 bg-emerald-600/70 dark:bg-emerald-500/70 w-full mb-3" />
            <div className="flex flex-wrap gap-2">
              {filteredDevices.map((dev) => {
                const addr = formatPhysicalAddress(
                  dev.areaAddress,
                  dev.lineAddress,
                  dev.deviceAddress
                );
                const isSelected = dev.id === selectedDeviceId;
                const allOk =
                  dev.programming.Adr &&
                  dev.programming.Prg &&
                  dev.programming.Par &&
                  dev.programming.Grp;
                const unlinked = needsCatalogAssignment(dev);
                return (
                  <button
                    key={dev.id}
                    type="button"
                    onClick={() => onSelectDevice(dev.id)}
                    onDoubleClick={() => onOpenDeviceParameters(dev.id)}
                    title="Doppelklick: Parameter öffnen"
                    className={`px-3 py-2 rounded-md border text-left transition-colors min-w-[140px] max-w-[200px] ${
                      isSelected
                        ? 'border-sky-600 bg-sky-50 dark:bg-sky-950/50 text-slate-900 dark:text-white'
                        : 'border-slate-200 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-800/50 hover:border-slate-300 dark:hover:border-slate-600'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2 text-[11px] font-mono tabular-nums">
                      <span className="font-semibold text-indigo-700 dark:text-indigo-400">
                        PA {addr}
                      </span>
                      <span className={unlinked ? 'text-amber-700 dark:text-amber-400' : allOk ? 'text-emerald-700 dark:text-emerald-400' : 'text-amber-600'}>
                        {unlinked ? 'KAT?' : allOk ? 'OK' : 'PRG'}
                      </span>
                    </div>
                    <div className="text-xs font-medium text-slate-800 dark:text-slate-100 truncate mt-0.5">
                      {dev.name}
                    </div>
                  </button>
                );
              })}
            </div>
          </div>
        </section>

        {/* High-Density KNX Device Programming Table */}
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg overflow-hidden">
          {isColsModified && (
            <div className="px-4 py-1.5 border-b border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/30 flex justify-end">
              <button
                type="button"
                onClick={resetColWidths}
                className="text-[11px] font-medium text-sky-700 dark:text-sky-400 hover:underline"
              >
                Spaltenbreite zurücksetzen
              </button>
            </div>
          )}
          <div className="overflow-x-auto">
            <table className="w-full table-fixed text-left border-collapse">
              <colgroup>
                <col style={{ width: colWidths.addr }} />
                <col style={{ width: colWidths.name }} />
                <col style={{ width: colWidths.vendor }} />
                <col style={{ width: colWidths.adr }} />
                <col style={{ width: colWidths.prg }} />
                <col style={{ width: colWidths.par }} />
                <col style={{ width: colWidths.grp }} />
                <col style={{ width: colWidths.cfg }} />
                <col style={{ width: colWidths.action }} />
              </colgroup>
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/40 text-xs font-medium text-slate-500 dark:text-slate-400">
                  <th className="relative py-2.5 px-4 select-none truncate">
                    Phys. Adresse (PA)
                    <ColumnResizeHandle
                      columnLabel="Physikalische Adresse"
                      currentWidth={colWidths.addr}
                      onPointerDown={(e) => startColResize('addr', e)}
                      onNudge={(d) => nudgeCol('addr', d)}
                      onReset={() => resetCol('addr')}
                    />
                  </th>
                  <th className="relative py-2.5 px-4 select-none truncate">
                    Bezeichnung
                    <ColumnResizeHandle
                      columnLabel="Bezeichnung"
                      currentWidth={colWidths.name}
                      onPointerDown={(e) => startColResize('name', e)}
                      onNudge={(d) => nudgeCol('name', d)}
                      onReset={() => resetCol('name')}
                    />
                  </th>
                  <th className="relative py-2.5 px-4 select-none truncate">
                    Hersteller / Bestellnr.
                    <ColumnResizeHandle
                      columnLabel="Hersteller"
                      currentWidth={colWidths.vendor}
                      onPointerDown={(e) => startColResize('vendor', e)}
                      onNudge={(d) => nudgeCol('vendor', d)}
                      onReset={() => resetCol('vendor')}
                    />
                  </th>
                  <th className="relative py-2.5 px-2 text-center select-none">
                    Adr
                    <ColumnResizeHandle
                      columnLabel="Adr"
                      currentWidth={colWidths.adr}
                      onPointerDown={(e) => startColResize('adr', e)}
                      onNudge={(d) => nudgeCol('adr', d)}
                      onReset={() => resetCol('adr')}
                    />
                  </th>
                  <th className="relative py-2.5 px-2 text-center select-none">
                    Prg
                    <ColumnResizeHandle
                      columnLabel="Prg"
                      currentWidth={colWidths.prg}
                      onPointerDown={(e) => startColResize('prg', e)}
                      onNudge={(d) => nudgeCol('prg', d)}
                      onReset={() => resetCol('prg')}
                    />
                  </th>
                  <th className="relative py-2.5 px-2 text-center select-none">
                    Par
                    <ColumnResizeHandle
                      columnLabel="Par"
                      currentWidth={colWidths.par}
                      onPointerDown={(e) => startColResize('par', e)}
                      onNudge={(d) => nudgeCol('par', d)}
                      onReset={() => resetCol('par')}
                    />
                  </th>
                  <th className="relative py-2.5 px-2 text-center select-none">
                    Grp
                    <ColumnResizeHandle
                      columnLabel="Grp"
                      currentWidth={colWidths.grp}
                      onPointerDown={(e) => startColResize('grp', e)}
                      onNudge={(d) => nudgeCol('grp', d)}
                      onReset={() => resetCol('grp')}
                    />
                  </th>
                  <th className="relative py-2.5 px-2 text-center select-none">
                    Cfg
                    <ColumnResizeHandle
                      columnLabel="Cfg"
                      currentWidth={colWidths.cfg}
                      onPointerDown={(e) => startColResize('cfg', e)}
                      onNudge={(d) => nudgeCol('cfg', d)}
                      onReset={() => resetCol('cfg')}
                    />
                  </th>
                  <th className="relative py-2.5 px-4 text-right select-none">
                    Aktion
                    <ColumnResizeHandle
                      columnLabel="Aktion"
                      currentWidth={colWidths.action}
                      onPointerDown={(e) => startColResize('action', e)}
                      onNudge={(d) => nudgeCol('action', d)}
                      onReset={() => resetCol('action')}
                    />
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800 text-xs">
                {filteredDevices.map((dev) => {
                  const addr = formatPhysicalAddress(
                    dev.areaAddress,
                    dev.lineAddress,
                    dev.deviceAddress
                  );
                  const isSelected = dev.id === selectedDeviceId;
                  const needsDownload =
                    !dev.programming.Adr ||
                    !dev.programming.Prg ||
                    !dev.programming.Par ||
                    !dev.programming.Grp;
                  const unlinked = needsCatalogAssignment(dev);
                  const topMatch = unlinked ? suggestCatalogMatches(dev, catalog, 1)[0] : undefined;

                  return (
                    <tr
                      key={dev.id}
                      onClick={() => onSelectDevice(dev.id)}
                      onDoubleClick={() => onOpenDeviceParameters(dev.id)}
                      title="Doppelklick: Parameter öffnen"
                      className={`cursor-pointer transition-colors ${
                        isSelected
                          ? 'bg-sky-50/80 dark:bg-sky-950/40'
                          : 'hover:bg-slate-50 dark:hover:bg-slate-800/40'
                      }`}
                    >
                      <td className="py-2.5 px-4 font-mono font-semibold text-indigo-700 dark:text-indigo-400 tabular-nums whitespace-nowrap align-top">
                        PA {addr}
                      </td>
                      <td className="py-2.5 px-4 align-top">
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            onSelectDevice(dev.id);
                          }}
                          onDoubleClick={(e) => {
                            e.stopPropagation();
                            onOpenDeviceParameters(dev.id);
                          }}
                          className="font-semibold text-slate-900 dark:text-slate-100 hover:text-sky-700 dark:hover:text-sky-300 text-left truncate max-w-full block"
                        >
                          {dev.name}
                        </button>
                        {unlinked && (
                          <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[11px] leading-tight">
                            <span className="font-medium text-amber-700 dark:text-amber-400">
                              Kein Katalogobjekt
                            </span>
                            {topMatch ? (
                              <>
                                <span className="text-slate-400">·</span>
                                <span
                                  className="text-sky-800 dark:text-sky-300 truncate max-w-[160px]"
                                  title={`${topMatch.item.name} (${topMatch.reason})`}
                                >
                                  Vorschlag: {topMatch.item.name}
                                </span>
                                {onBindSuggestedCatalog && (
                                  <button
                                    type="button"
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      onBindSuggestedCatalog(dev.id, topMatch.item);
                                    }}
                                    onDoubleClick={(e) => e.stopPropagation()}
                                    className="px-1.5 py-0.5 text-[10px] font-semibold bg-sky-700 hover:bg-sky-800 text-white rounded whitespace-nowrap"
                                  >
                                    Zuordnen
                                  </button>
                                )}
                              </>
                            ) : (
                              onOpenCatalogForDevice && (
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    onOpenCatalogForDevice(dev.id);
                                  }}
                                  onDoubleClick={(e) => e.stopPropagation()}
                                  className="text-[10px] font-semibold text-sky-700 dark:text-sky-400 hover:underline whitespace-nowrap"
                                >
                                  Katalog wählen…
                                </button>
                              )
                            )}
                          </div>
                        )}
                      </td>
                      <td
                        title={`${dev.manufacturer} · ${dev.orderNumber}`}
                        className="py-2.5 px-4 text-slate-600 dark:text-slate-300 truncate"
                      >
                        {dev.manufacturer} · <span className="font-mono">{dev.orderNumber}</span>
                      </td>
                      {(['Adr', 'Prg', 'Par', 'Grp', 'Cfg'] as const).map((flag) => (
                        <td key={flag} className="py-2.5 px-3 text-center font-mono">
                          <span
                            className={
                              dev.programming[flag]
                                ? 'text-emerald-700 dark:text-emerald-400 font-semibold'
                                : 'text-amber-600 dark:text-amber-400'
                            }
                          >
                            {dev.programming[flag] ? '✓' : '—'}
                          </span>
                        </td>
                      ))}
                      <td className="py-2.5 px-4 text-right">
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            onProgramDevice(dev.id);
                          }}
                          onDoubleClick={(e) => e.stopPropagation()}
                          className={`px-2.5 py-1 text-xs font-medium rounded transition-colors ${
                            needsDownload
                              ? 'bg-amber-600 hover:bg-amber-700 text-white'
                              : 'bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200'
                          }`}
                        >
                          {needsDownload ? 'Download' : 'Prüfen'}
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      </main>
    </div>
  );
};
