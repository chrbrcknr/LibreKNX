import React, { useMemo, useState } from 'react';
import { Building2, ChevronRight, Cpu, Layers, Plus, Trash2 } from 'lucide-react';
import { BuildingSpace, KnxDevice, KnxProject } from '../types/knx';
import { formatPhysicalAddress } from '../utils/knxDpt';
import { formatSpaceWithFloor } from '../core/projectCommands';
import { useResizableColumns } from '../hooks/useResizableColumns';
import { ColumnResizeHandle, ResizableSplitHandle } from './ResizableDivider';

interface BuildingsViewProps {
  project: KnxProject;
  selectedDeviceId: string | null;
  selectedSpaceId: string | null;
  searchQuery: string;
  onSelectDevice: (id: string) => void;
  onSelectSpace: (id: string | null) => void;
  onOpenDeviceParameters: (id: string) => void;
  onAddSpace: (name: string, type: BuildingSpace['type'], parentId: string | null) => void;
  onDeleteSpace: (spaceId: string) => void;
  onOpenCatalog: (defaultRoomId?: string) => void;
}

export const BuildingsView: React.FC<BuildingsViewProps> = ({
  project,
  selectedDeviceId,
  selectedSpaceId,
  searchQuery,
  onSelectDevice,
  onSelectSpace,
  onOpenDeviceParameters,
  onAddSpace,
  onDeleteSpace,
  onOpenCatalog,
}) => {
  const [newRoomName, setNewRoomName] = useState('');
  const [newRoomType, setNewRoomType] = useState<BuildingSpace['type']>('Room');
  const [roomError, setRoomError] = useState('');
  const [sidebarWidth, setSidebarWidth] = useState<number>(() => {
    try {
      const saved = Number(localStorage.getItem('libreknx_bld_sidebar_w_v1'));
      if (Number.isFinite(saved) && saved >= 210 && saved <= 420) return saved;
    } catch {
      // Ignore
    }
    return 270;
  });

  const handleSidebarResize = (next: number) => {
    setSidebarWidth(next);
    try {
      localStorage.setItem('libreknx_bld_sidebar_w_v1', String(next));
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
    'libreknx_bld_cols_v1',
    {
      addr: 110,
      name: 210,
      vendor: 210,
      room: 165,
      cos: 70,
      prog: 135,
    },
    56,
    560
  );

  // Collect selected space and all descendant space IDs
  const matchingSpaceIds = useMemo(() => {
    if (!selectedSpaceId) return new Set(project.spaces.map((s) => s.id));
    const ids = new Set<string>([selectedSpaceId]);
    let added = true;
    while (added) {
      added = false;
      for (const s of project.spaces) {
        if (s.parentId && ids.has(s.parentId) && !ids.has(s.id)) {
          ids.add(s.id);
          added = true;
        }
      }
    }
    return ids;
  }, [project.spaces, selectedSpaceId]);

  const filteredDevices = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return project.devices.filter((d) => {
      const inSpace = selectedSpaceId ? Boolean(d.roomId && matchingSpaceIds.has(d.roomId)) : true;
      if (!inSpace) return false;
      if (!q) return true;
      const addr = formatPhysicalAddress(d.areaAddress, d.lineAddress, d.deviceAddress);
      return (
        d.name.toLowerCase().includes(q) ||
        d.manufacturer.toLowerCase().includes(q) ||
        addr.includes(q)
      );
    });
  }, [project.devices, selectedSpaceId, matchingSpaceIds, searchQuery]);

  const selectedSpace = project.spaces.find((s) => s.id === selectedSpaceId);

  const handleCreateRoom = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newRoomName.trim()) {
      setRoomError('Bitte einen Raum- oder Etagennamen eingeben.');
      return;
    }
    setRoomError('');
    onAddSpace(newRoomName.trim(), newRoomType, selectedSpaceId);
    setNewRoomName('');
  };

  function renderTree(parentId: string | null, depth = 0): React.ReactNode {
    const children = project.spaces.filter((s) => s.parentId === parentId);
    return children.map((space) => {
      const isSelected = space.id === selectedSpaceId;
      const devCount = project.devices.filter((d) => d.roomId === space.id).length;
      const canDelete = space.type !== 'Building';
      return (
        <div key={space.id}>
          <div
            className={`group flex items-center justify-between gap-1 rounded-md transition-colors ${
              isSelected
                ? 'bg-sky-50 dark:bg-sky-950/50 text-sky-800 dark:text-sky-200 font-semibold'
                : 'text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800/60'
            }`}
          >
            <button
              type="button"
              onClick={() => onSelectSpace(space.id)}
              style={{ paddingLeft: `${12 + depth * 14}px` }}
              className="flex-1 flex items-center justify-between gap-2 py-1.5 pr-1 text-left text-xs min-w-0"
            >
              <span className="flex items-center gap-1.5 truncate">
                {space.type === 'Building' ? (
                  <Building2 className="w-3.5 h-3.5 shrink-0 text-slate-400" aria-hidden="true" />
                ) : space.type === 'Floor' ? (
                  <Layers className="w-3.5 h-3.5 shrink-0 text-slate-400" aria-hidden="true" />
                ) : (
                  <ChevronRight className="w-3 h-3 shrink-0 text-slate-400" aria-hidden="true" />
                )}
                <span className="truncate">{space.name}</span>
              </span>
              {devCount > 0 && (
                <span className="font-mono tabular-nums text-[11px] text-slate-400 shrink-0">
                  {devCount}
                </span>
              )}
            </button>
            {canDelete && (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  onDeleteSpace(space.id);
                }}
                aria-label={`${space.name} löschen`}
                title={`${space.name} löschen`}
                className="p-1 mr-1 text-slate-400 hover:text-rose-600 dark:hover:text-rose-400 rounded shrink-0"
              >
                <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
              </button>
            )}
          </div>
          {renderTree(space.id, depth + 1)}
        </div>
      );
    });
  }

  const sidebarStyle = { ['--bld-sidebar-w' as string]: `${sidebarWidth}px` } as React.CSSProperties;

  return (
    <div className="flex-1 flex flex-col lg:flex-row min-h-0 overflow-hidden">
      {/* Left Sidebar: Building Hierarchy */}
      <aside
        aria-label="Gebäudestruktur"
        style={sidebarStyle}
        className="w-full lg:w-[var(--bld-sidebar-w)] shrink-0 bg-white dark:bg-slate-900 border-b lg:border-b-0 lg:border-r border-slate-200 dark:border-slate-800 flex flex-col max-h-[360px] lg:max-h-full"
      >
        <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
          <h2 className="text-xs font-semibold text-slate-700 dark:text-slate-200">
            Gebäudestruktur
          </h2>
          <span className="text-[11px] font-mono text-slate-400 tabular-nums">
            {project.spaces.length}
          </span>
        </div>

        {/* Always-visible Create Building/Floor/Room/DistributionBoard Form */}
        <form
          onSubmit={handleCreateRoom}
          aria-label="Bereich oder Raum anlegen"
          className="p-3 border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/40 space-y-2"
        >
          <div className="flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-400">
            <span className="font-medium text-slate-700 dark:text-slate-300">Neuen Bereich anlegen</span>
            <span className="truncate max-w-[140px]" title={selectedSpace?.name ?? 'Automatisch'}>
              {newRoomType === 'Building' ? 'Oberste Ebene' : `in: ${selectedSpace?.name ?? 'Auto'}`}
            </span>
          </div>
          <label htmlFor="new-space-name" className="sr-only">
            Name des Raums
          </label>
          <input
            id="new-space-name"
            type="text"
            value={newRoomName}
            onChange={(e) => setNewRoomName(e.target.value)}
            placeholder="z. B. Flur, UV-OG, Besprechung"
            className="w-full px-2.5 py-1.5 text-xs bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded"
          />
          <div className="flex items-center gap-2">
            <label htmlFor="new-space-type" className="sr-only">
              Raumtyp
            </label>
            <select
              id="new-space-type"
              value={newRoomType}
              onChange={(e) => setNewRoomType(e.target.value as BuildingSpace['type'])}
              className="flex-1 px-2 py-1 text-xs bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded"
            >
              <option value="Room">Raum</option>
              <option value="DistributionBoard">Verteiler / UV</option>
              <option value="Floor">Etage</option>
              <option value="Building">Gebäude</option>
            </select>
            <button
              type="submit"
              className="px-2.5 py-1 text-xs font-semibold bg-sky-700 text-white rounded hover:bg-sky-800 whitespace-nowrap shrink-0"
            >
              Anlegen
            </button>
          </div>
          {roomError && <p className="text-[11px] text-rose-600">{roomError}</p>}
        </form>

        <div className="flex-1 overflow-y-auto p-2 space-y-0.5">
          <button
            type="button"
            onClick={() => onSelectSpace(null)}
            className={`w-full flex items-center justify-between px-3 py-1.5 text-xs rounded-md transition-colors ${
              selectedSpaceId === null
                ? 'bg-sky-50 dark:bg-sky-950/50 text-sky-800 dark:text-sky-200 font-semibold'
                : 'text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800/60'
            }`}
          >
            <span>Alle Gebäudebereiche</span>
            <span className="font-mono tabular-nums text-[11px] text-slate-400">
              {project.devices.length}
            </span>
          </button>
          {renderTree(null)}
        </div>
      </aside>

      <ResizableSplitHandle
        label="Breite der Gebäudestruktur anpassen"
        width={sidebarWidth}
        defaultWidth={270}
        minWidth={210}
        maxWidth={420}
        side="left"
        onResize={handleSidebarResize}
      />

      {/* Center Content: Devices in Selected Building/Room */}
      <main className="flex-1 overflow-y-auto p-5 bg-slate-50 dark:bg-slate-950">
        <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
          <div>
            <h1 className="text-lg font-bold text-slate-900 dark:text-slate-100">
              {selectedSpace
                ? formatSpaceWithFloor(selectedSpace.id, project.spaces, { includeBuilding: true })
                : 'Gesamtes Gebäude'}
            </h1>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 tabular-nums">
              {filteredDevices.length} zugeordnete KNX-Teilnehmer
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {selectedSpace && selectedSpace.type !== 'Building' && (
              <button
                type="button"
                onClick={() => onDeleteSpace(selectedSpace.id)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-rose-700 dark:text-rose-400 bg-white dark:bg-slate-900 border border-rose-200 dark:border-rose-900 hover:bg-rose-50 dark:hover:bg-rose-950/40 rounded-md transition-colors whitespace-nowrap"
              >
                <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                {selectedSpace.type === 'Floor'
                  ? 'Etage löschen'
                  : selectedSpace.type === 'DistributionBoard'
                  ? 'Verteiler löschen'
                  : 'Raum löschen'}
              </button>
            )}
            <button
              type="button"
              onClick={() => onOpenCatalog(selectedSpace?.id)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold bg-sky-700 hover:bg-sky-800 text-white rounded-md transition-colors whitespace-nowrap"
            >
              <Plus className="w-3.5 h-3.5" aria-hidden="true" />
              Gerät in Raum einfügen
            </button>
          </div>
        </div>

        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg overflow-hidden">
          {filteredDevices.length === 0 ? (
            <div className="p-10 text-center">
              <Cpu className="w-8 h-8 text-slate-300 dark:text-slate-600 mx-auto mb-2" aria-hidden="true" />
              <p className="text-sm font-medium text-slate-700 dark:text-slate-300">
                Keine Geräte in diesem Bereich gefunden
              </p>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-1 mb-4">
                Füge ein neues KNX-Gerät aus dem Katalog hinzu oder wähle eine übergeordnete Etage.
              </p>
              <button
                type="button"
                onClick={() => onOpenCatalog(selectedSpace?.id)}
                className="px-3.5 py-1.5 text-xs font-semibold bg-sky-700 text-white rounded-md hover:bg-sky-800"
              >
                Gerät aus Katalog hinzufügen
              </button>
            </div>
          ) : (
            <>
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
                    <col style={{ width: colWidths.room }} />
                    <col style={{ width: colWidths.cos }} />
                    <col style={{ width: colWidths.prog }} />
                  </colgroup>
                  <thead>
                    <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/40 text-xs font-medium text-slate-500 dark:text-slate-400">
                      <th className="relative py-2.5 px-4 select-none truncate">
                        Phys. Adr.
                        <ColumnResizeHandle
                          columnLabel="Physikalische Adresse"
                          currentWidth={colWidths.addr}
                          onPointerDown={(e) => startColResize('addr', e)}
                          onNudge={(d) => nudgeCol('addr', d)}
                          onReset={() => resetCol('addr')}
                        />
                      </th>
                      <th className="relative py-2.5 px-4 select-none truncate">
                        Gerät
                        <ColumnResizeHandle
                          columnLabel="Gerät"
                          currentWidth={colWidths.name}
                          onPointerDown={(e) => startColResize('name', e)}
                          onNudge={(d) => nudgeCol('name', d)}
                          onReset={() => resetCol('name')}
                        />
                      </th>
                      <th className="relative py-2.5 px-4 select-none truncate">
                        Hersteller
                        <ColumnResizeHandle
                          columnLabel="Hersteller"
                          currentWidth={colWidths.vendor}
                          onPointerDown={(e) => startColResize('vendor', e)}
                          onNudge={(d) => nudgeCol('vendor', d)}
                          onReset={() => resetCol('vendor')}
                        />
                      </th>
                      <th className="relative py-2.5 px-4 select-none truncate">
                        Raum
                        <ColumnResizeHandle
                          columnLabel="Raum"
                          currentWidth={colWidths.room}
                          onPointerDown={(e) => startColResize('room', e)}
                          onNudge={(d) => nudgeCol('room', d)}
                          onReset={() => resetCol('room')}
                        />
                      </th>
                      <th className="relative py-2.5 px-4 text-right select-none truncate">
                        KOs
                        <ColumnResizeHandle
                          columnLabel="KOs"
                          currentWidth={colWidths.cos}
                          onPointerDown={(e) => startColResize('cos', e)}
                          onNudge={(d) => nudgeCol('cos', d)}
                          onReset={() => resetCol('cos')}
                        />
                      </th>
                      <th className="relative py-2.5 px-4 select-none truncate">
                        Programmierung
                        <ColumnResizeHandle
                          columnLabel="Programmierung"
                          currentWidth={colWidths.prog}
                          onPointerDown={(e) => startColResize('prog', e)}
                          onNudge={(d) => nudgeCol('prog', d)}
                          onReset={() => resetCol('prog')}
                        />
                      </th>
                    </tr>
                  </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800 text-xs">
                  {filteredDevices.map((dev: KnxDevice) => {
                    const addr = formatPhysicalAddress(
                      dev.areaAddress,
                      dev.lineAddress,
                      dev.deviceAddress
                    );
                    const roomName = formatSpaceWithFloor(dev.roomId, project.spaces);
                    const isSelected = dev.id === selectedDeviceId;
                    const isSynced =
                      dev.programming.Adr &&
                      dev.programming.Prg &&
                      dev.programming.Par &&
                      dev.programming.Grp;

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
                        <td className="py-2.5 px-4 font-mono font-semibold text-indigo-700 dark:text-indigo-400 tabular-nums whitespace-nowrap">
                          PA {addr}
                        </td>
                        <td className="py-2.5 px-4">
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
                            className="font-semibold text-slate-900 dark:text-slate-100 hover:text-sky-700 dark:hover:text-sky-300 text-left"
                          >
                            {dev.name}
                          </button>
                        </td>
                        <td className="py-2.5 px-4 text-slate-600 dark:text-slate-300">
                          {dev.manufacturer} · <span className="font-mono">{dev.orderNumber}</span>
                        </td>
                        <td className="py-2.5 px-4 text-slate-600 dark:text-slate-300">
                          {roomName}
                        </td>
                        <td className="py-2.5 px-4 text-right font-mono tabular-nums">
                          {dev.comObjects.length}
                        </td>
                        <td className="py-2.5 px-4 font-mono tabular-nums">
                          <span
                            className={
                              isSynced
                                ? 'text-emerald-700 dark:text-emerald-400'
                                : 'text-amber-600 dark:text-amber-400'
                            }
                          >
                            {isSynced ? 'Programmiert' : 'Download nötig'}
                          </span>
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
      </main>
    </div>
  );
};
