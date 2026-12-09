import React, { useMemo, useState } from 'react';
import { FolderTree, Plus, Trash2 } from 'lucide-react';
import { DptCode, KnxProject } from '../types/knx';
import { DPT_DEFINITIONS, formatPhysicalAddress, parseGroupAddress } from '../utils/knxDpt';
import { useResizableColumns } from '../hooks/useResizableColumns';
import { ColumnResizeHandle, ResizableSplitHandle } from './ResizableDivider';

interface GroupAddressesViewProps {
  project: KnxProject;
  searchQuery: string;
  onAddGroupAddress: (address: string, name: string, dpt: DptCode, description: string) => void;
  onDeleteGroupAddress: (gaId: string) => void;
  onSelectDevice: (deviceId: string) => void;
  onOpenDeviceParameters: (deviceId: string) => void;
}

export const GroupAddressesView: React.FC<GroupAddressesViewProps> = ({
  project,
  searchQuery,
  onAddGroupAddress,
  onDeleteGroupAddress,
  onSelectDevice,
  onOpenDeviceParameters,
}) => {
  const [selectedMain, setSelectedMain] = useState<number | null>(null);
  const [selectedMiddle, setSelectedMiddle] = useState<number | null>(null);
  const [selectedGaId, setSelectedGaId] = useState<string | null>(
    project.groupAddresses[0]?.id ?? null
  );
  const [showCreateForm, setShowCreateForm] = useState(false);

  const [newAddress, setNewAddress] = useState('');
  const [newName, setNewName] = useState('');
  const [newDpt, setNewDpt] = useState<DptCode>('1.001');
  const [newDesc, setNewDesc] = useState('');
  const [formError, setFormError] = useState('');
  const [sidebarWidth, setSidebarWidth] = useState<number>(() => {
    try {
      const saved = Number(localStorage.getItem('libreknx_ga_sidebar_w_v1'));
      if (Number.isFinite(saved) && saved >= 210 && saved <= 420) return saved;
    } catch {
      // Ignore
    }
    return 270;
  });

  const handleSidebarResize = (next: number) => {
    setSidebarWidth(next);
    try {
      localStorage.setItem('libreknx_ga_sidebar_w_v1', String(next));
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
    'libreknx_ga_cols_v1',
    {
      addr: 130,
      name: 210,
      dpt: 210,
      desc: 220,
      links: 115,
      action: 72,
    },
    56,
    560
  );

  const mainRanges = project.groupRanges.filter((r) => r.level === 'main');

  const filteredGas = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return project.groupAddresses
      .filter((ga) => {
        if (selectedMain !== null && ga.main !== selectedMain) return false;
        if (selectedMiddle !== null && ga.middle !== selectedMiddle) return false;
        if (!q) return true;
        return (
          ga.address.includes(q) ||
          ga.name.toLowerCase().includes(q) ||
          ga.dpt.includes(q) ||
          ga.description.toLowerCase().includes(q)
        );
      })
      .sort((a, b) => a.main - b.main || a.middle - b.middle || a.sub - b.sub);
  }, [project.groupAddresses, selectedMain, selectedMiddle, searchQuery]);

  const linkedConnections = useMemo(() => {
    if (!selectedGaId) return [];
    const results: Array<{
      deviceId: string;
      deviceAddr: string;
      deviceName: string;
      coNumber: number;
      coName: string;
      flags: string;
    }> = [];

    for (const dev of project.devices) {
      for (const co of dev.comObjects) {
        if (co.groupAddressIds.includes(selectedGaId)) {
          const flags = [
            co.flags.C ? 'K' : '-',
            co.flags.R ? 'L' : '-',
            co.flags.W ? 'S' : '-',
            co.flags.T ? 'Ü' : '-',
            co.flags.U ? 'A' : '-',
          ].join('');
          results.push({
            deviceId: dev.id,
            deviceAddr: formatPhysicalAddress(dev.areaAddress, dev.lineAddress, dev.deviceAddress),
            deviceName: dev.name,
            coNumber: co.number,
            coName: co.name,
            flags,
          });
        }
      }
    }
    return results;
  }, [project.devices, selectedGaId]);

  const selectedGa = project.groupAddresses.find((g) => g.id === selectedGaId) ?? null;

  const handleCreateGa = (e: React.FormEvent) => {
    e.preventDefault();
    const parsed = parseGroupAddress(newAddress);
    if (!parsed) {
      setFormError('Ungültige Gruppenadresse (erwartet z. B. 1/2/10, Haupt 0–31, Mittel 0–7, Unter 0–255).');
      return;
    }
    if (!newName.trim()) {
      setFormError('Bitte eine Bezeichnung für die Gruppenadresse angeben.');
      return;
    }
    const formatted = `${parsed.main}/${parsed.middle}/${parsed.sub}`;
    if (project.groupAddresses.some((g) => g.address === formatted)) {
      setFormError(`Gruppenadresse ${formatted} existiert bereits im Projekt.`);
      return;
    }
    setFormError('');
    onAddGroupAddress(formatted, newName.trim(), newDpt, newDesc.trim());
    setNewAddress('');
    setNewName('');
    setNewDesc('');
    setShowCreateForm(false);
  };

  const sidebarStyle = { ['--ga-sidebar-w' as string]: `${sidebarWidth}px` } as React.CSSProperties;

  return (
    <div className="flex-1 flex flex-col lg:flex-row min-h-0 overflow-hidden">
      {/* Left Sidebar: 3-Level Group Address Ranges */}
      <aside
        aria-label="Gruppenadress-Struktur"
        style={sidebarStyle}
        className="w-full lg:w-[var(--ga-sidebar-w)] shrink-0 bg-white dark:bg-slate-900 border-b lg:border-b-0 lg:border-r border-slate-200 dark:border-slate-800 flex flex-col max-h-[280px] lg:max-h-full"
      >
        <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
          <h2 className="text-xs font-semibold text-slate-700 dark:text-slate-200">
            Gruppenstruktur (3-stufig)
          </h2>
          <button
            type="button"
            onClick={() => setShowCreateForm((v) => !v)}
            aria-label="Neue Gruppenadresse erstellen"
            className="p-1 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 rounded"
          >
            <Plus className="w-3.5 h-3.5" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-2 space-y-1">
          <button
            type="button"
            onClick={() => {
              setSelectedMain(null);
              setSelectedMiddle(null);
            }}
            className={`w-full flex items-center justify-between px-3 py-1.5 text-xs rounded-md transition-colors ${
              selectedMain === null
                ? 'bg-sky-50 dark:bg-sky-950/50 text-sky-800 dark:text-sky-200 font-semibold'
                : 'text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800/60'
            }`}
          >
            <span>Alle Gruppenadressen</span>
            <span className="font-mono tabular-nums text-[11px] text-slate-400">
              {project.groupAddresses.length}
            </span>
          </button>

          {mainRanges.map((mr) => {
            const mids = project.groupRanges.filter(
              (r) => r.level === 'middle' && r.mainNumber === mr.mainNumber
            );
            const isMainActive = selectedMain === mr.mainNumber && selectedMiddle === null;
            return (
              <div key={mr.id} className="space-y-0.5">
                <button
                  type="button"
                  onClick={() => {
                    setSelectedMain(mr.mainNumber);
                    setSelectedMiddle(null);
                  }}
                  className={`w-full flex items-center justify-between px-3 py-1.5 text-xs rounded-md transition-colors ${
                    isMainActive
                      ? 'bg-sky-50 dark:bg-sky-950/50 text-sky-800 dark:text-sky-200 font-semibold'
                      : 'text-slate-800 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800/60 font-medium'
                  }`}
                >
                  <span className="flex items-center gap-1.5 truncate">
                    <FolderTree className="w-3.5 h-3.5 text-slate-400 shrink-0" aria-hidden="true" />
                    <span className="font-mono tabular-nums">{mr.mainNumber}/-</span>
                    <span className="truncate">{mr.name}</span>
                  </span>
                </button>

                {mids.map((mid) => {
                  const isMidActive =
                    selectedMain === mr.mainNumber && selectedMiddle === mid.middleNumber;
                  const count = project.groupAddresses.filter(
                    (g) => g.main === mr.mainNumber && g.middle === mid.middleNumber
                  ).length;
                  return (
                    <button
                      key={mid.id}
                      type="button"
                      onClick={() => {
                        setSelectedMain(mr.mainNumber);
                        setSelectedMiddle(mid.middleNumber ?? 0);
                      }}
                      className={`w-full flex items-center justify-between pl-7 pr-3 py-1.5 text-xs rounded-md transition-colors ${
                        isMidActive
                          ? 'bg-sky-50 dark:bg-sky-950/50 text-sky-800 dark:text-sky-200 font-semibold'
                          : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800/60'
                      }`}
                    >
                      <span className="truncate">
                        <span className="font-mono tabular-nums mr-1.5">
                          {mr.mainNumber}/{mid.middleNumber}/-
                        </span>
                        {mid.name}
                      </span>
                      <span className="font-mono tabular-nums text-[11px] text-slate-400 shrink-0 ml-2">
                        {count}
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
        label="Breite der Gruppenstruktur anpassen"
        width={sidebarWidth}
        defaultWidth={270}
        minWidth={210}
        maxWidth={420}
        side="left"
        onResize={handleSidebarResize}
      />

      {/* Center Content: GA Table & Linked KOs */}
      <main className="flex-1 overflow-y-auto p-5 bg-slate-50 dark:bg-slate-950 space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-lg font-bold text-slate-900 dark:text-slate-100">
              Gruppenadressen
            </h1>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 tabular-nums">
              {filteredGas.length} Einträge ·{' '}
              <span className="text-teal-700 dark:text-teal-400 font-medium">
                Gruppenadresse (GA: Haupt/Mittel/Unter)
              </span>{' '}
              verknüpft logische Funktionen zwischen Geräten
            </p>
          </div>
          <button
            type="button"
            onClick={() => setShowCreateForm((v) => !v)}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold bg-sky-700 hover:bg-sky-800 text-white rounded-md transition-colors"
          >
            <Plus className="w-3.5 h-3.5" aria-hidden="true" />
            Neue Gruppenadresse
          </button>
        </div>

        {/* Add GA Form */}
        {showCreateForm && (
          <form
            onSubmit={handleCreateGa}
            className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-4 space-y-3"
          >
            <h2 className="text-xs font-semibold text-slate-900 dark:text-slate-100">
              Gruppenadresse anlegen
            </h2>
            <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
              <div>
                <label
                  htmlFor="ga-addr-input"
                  className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1"
                >
                  Adresse (z. B. 1/2/10)
                </label>
                <input
                  id="ga-addr-input"
                  type="text"
                  value={newAddress}
                  onChange={(e) => setNewAddress(e.target.value)}
                  placeholder="1/2/10"
                  className="w-full px-2.5 py-1.5 text-xs font-mono bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded"
                />
              </div>
              <div className="sm:col-span-2">
                <label
                  htmlFor="ga-name-input"
                  className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1"
                >
                  Bezeichnung
                </label>
                <input
                  id="ga-name-input"
                  type="text"
                  value={newName}
                  onChange={(e) => setNewName(e.target.value)}
                  placeholder="z. B. Flur Licht Schalten"
                  className="w-full px-2.5 py-1.5 text-xs bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded"
                />
              </div>
              <div>
                <label
                  htmlFor="ga-dpt-select"
                  className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1"
                >
                  Datenpunkttyp (DPT)
                </label>
                <select
                  id="ga-dpt-select"
                  value={newDpt}
                  onChange={(e) => setNewDpt(e.target.value as DptCode)}
                  className="w-full px-2.5 py-1.5 text-xs bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded"
                >
                  {Object.values(DPT_DEFINITIONS).map((d) => (
                    <option key={d.code} value={d.code}>
                      {d.code} · {d.nameDe}
                    </option>
                  ))}
                </select>
              </div>
            </div>
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex-1 min-w-[200px]">
                <label htmlFor="ga-desc-input" className="sr-only">
                  Beschreibung
                </label>
                <input
                  id="ga-desc-input"
                  type="text"
                  value={newDesc}
                  onChange={(e) => setNewDesc(e.target.value)}
                  placeholder="Optionale Beschreibung..."
                  className="w-full px-2.5 py-1.5 text-xs bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded"
                />
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setShowCreateForm(false)}
                  className="px-3 py-1.5 text-xs font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 rounded"
                >
                  Abbrechen
                </button>
                <button
                  type="submit"
                  className="px-3.5 py-1.5 text-xs font-semibold bg-sky-700 text-white rounded hover:bg-sky-800"
                >
                  Speichern
                </button>
              </div>
            </div>
            {formError && <p className="text-xs text-rose-600">{formError}</p>}
          </form>
        )}

        {/* Group Address Table */}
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
                <col style={{ width: colWidths.dpt }} />
                <col style={{ width: colWidths.desc }} />
                <col style={{ width: colWidths.links }} />
                <col style={{ width: colWidths.action }} />
              </colgroup>
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/40 text-xs font-medium text-slate-500 dark:text-slate-400">
                  <th className="relative py-2.5 px-4 select-none truncate">
                    Gruppenadresse (GA)
                    <ColumnResizeHandle
                      columnLabel="Gruppenadresse"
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
                    Datenpunkttyp
                    <ColumnResizeHandle
                      columnLabel="Datenpunkttyp"
                      currentWidth={colWidths.dpt}
                      onPointerDown={(e) => startColResize('dpt', e)}
                      onNudge={(d) => nudgeCol('dpt', d)}
                      onReset={() => resetCol('dpt')}
                    />
                  </th>
                  <th className="relative py-2.5 px-4 select-none truncate">
                    Beschreibung
                    <ColumnResizeHandle
                      columnLabel="Beschreibung"
                      currentWidth={colWidths.desc}
                      onPointerDown={(e) => startColResize('desc', e)}
                      onNudge={(d) => nudgeCol('desc', d)}
                      onReset={() => resetCol('desc')}
                    />
                  </th>
                  <th className="relative py-2.5 px-4 text-right select-none truncate">
                    Verknüpfungen
                    <ColumnResizeHandle
                      columnLabel="Verknüpfungen"
                      currentWidth={colWidths.links}
                      onPointerDown={(e) => startColResize('links', e)}
                      onNudge={(d) => nudgeCol('links', d)}
                      onReset={() => resetCol('links')}
                    />
                  </th>
                  <th className="relative py-2.5 px-4 text-right select-none truncate">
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
                {filteredGas.map((ga) => {
                  const linkCount = project.devices.reduce(
                    (acc, dev) =>
                      acc + dev.comObjects.filter((c) => c.groupAddressIds.includes(ga.id)).length,
                    0
                  );
                  const isSelected = ga.id === selectedGaId;
                  return (
                    <tr
                      key={ga.id}
                      className={`transition-colors ${
                        isSelected
                          ? 'bg-sky-50/80 dark:bg-sky-950/40'
                          : 'hover:bg-slate-50 dark:hover:bg-slate-800/40'
                      }`}
                    >
                      <td className="py-2.5 px-4 font-mono font-semibold text-teal-700 dark:text-teal-400 tabular-nums whitespace-nowrap">
                        GA {ga.address}
                      </td>
                      <td className="py-2.5 px-4">
                        <button
                          type="button"
                          onClick={() => setSelectedGaId(ga.id)}
                          className="font-semibold text-slate-900 dark:text-slate-100 hover:text-sky-700 text-left"
                        >
                          {ga.name}
                        </button>
                      </td>
                      <td className="py-2.5 px-4 text-slate-600 dark:text-slate-300">
                        <span className="font-mono">{ga.dpt}</span> · {DPT_DEFINITIONS[ga.dpt]?.nameDe}
                      </td>
                      <td className="py-2.5 px-4 text-slate-500 dark:text-slate-400">
                        {ga.description || '—'}
                      </td>
                      <td className="py-2.5 px-4 text-right font-mono tabular-nums">
                        {linkCount}
                      </td>
                      <td className="py-2.5 px-4 text-right">
                        <button
                          type="button"
                          aria-label={`Gruppenadresse ${ga.address} löschen`}
                          onClick={() => onDeleteGroupAddress(ga.id)}
                          className="p-1 text-slate-400 hover:text-rose-600 rounded"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>

        {/* Linked Communication Objects for Selected Group Address */}
        {selectedGa && (
          <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-4">
            <h2 className="text-xs font-semibold text-slate-900 dark:text-slate-100 mb-3">
              Verknüpfte Hardware-Geräte (PA) für Funktion{' '}
              <span className="font-mono text-teal-700 dark:text-teal-400">
                GA {selectedGa.address}
              </span>{' '}
              ({selectedGa.name})
            </h2>
            {linkedConnections.length === 0 ? (
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Noch kein Kommunikationsobjekt mit dieser Gruppenadresse verknüpft. Wähle rechts im
                Eigenschaften-Inspektor ein Gerät und verknüpfe ein KO.
              </p>
            ) : (
              <div className="divide-y divide-slate-100 dark:divide-slate-800 text-xs">
                {linkedConnections.map((conn, i) => (
                  <div
                    key={`${conn.deviceId}-${conn.coNumber}-${i}`}
                    onClick={() => onSelectDevice(conn.deviceId)}
                    onDoubleClick={() => onOpenDeviceParameters(conn.deviceId)}
                    title="Doppelklick: Parameter öffnen"
                    className="py-2 px-2 -mx-2 rounded cursor-pointer hover:bg-slate-50 dark:hover:bg-slate-800/40 flex items-center justify-between gap-3 transition-colors"
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <span className="font-mono font-semibold text-indigo-700 dark:text-indigo-400 tabular-nums shrink-0">
                        PA {conn.deviceAddr}
                      </span>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          onSelectDevice(conn.deviceId);
                        }}
                        onDoubleClick={(e) => {
                          e.stopPropagation();
                          onOpenDeviceParameters(conn.deviceId);
                        }}
                        className="font-medium text-slate-900 dark:text-slate-100 hover:underline truncate"
                      >
                        {conn.deviceName}
                      </button>
                      <span className="text-slate-500 dark:text-slate-400 truncate">
                        KO #{conn.coNumber}: {conn.coName}
                      </span>
                    </div>
                    <span className="font-mono text-slate-500 dark:text-slate-400 shrink-0">
                      {conn.flags}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </section>
        )}
      </main>
    </div>
  );
};
