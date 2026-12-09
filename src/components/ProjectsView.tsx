import React, { useState } from 'react';
import {
  Copy,
  FileSpreadsheet,
  FileUp,
  FolderOpen,
  GitMerge,
  Plus,
  Trash2,
} from 'lucide-react';
import { KnxProject } from '../types/knx';
import { formatLastModified } from '../utils/versionHistory';
import { ImportModalTab } from './ImportExportModal';

interface ProjectsViewProps {
  projects: KnxProject[];
  activeProjectId: string;
  onSelectProject: (id: string) => void;
  onCreateProject: (name: string, projectNumber: string) => void;
  onDuplicateProject: (id: string) => void;
  onDeleteProject: (id: string) => void;
  onOpenImportTab: (tab: ImportModalTab, preselectedIds?: string[]) => void;
}

export const ProjectsView: React.FC<ProjectsViewProps> = ({
  projects,
  activeProjectId,
  onSelectProject,
  onCreateProject,
  onDuplicateProject,
  onDeleteProject,
  onOpenImportTab,
}) => {
  const [newName, setNewName] = useState('');
  const [newNum, setNewNum] = useState('');
  const [error, setError] = useState('');
  const [selectedIds, setSelectedIds] = useState<string[]>([]);

  const validSelectedIds = selectedIds.filter((id) => projects.some((p) => p.id === id));
  const allSelected =
    projects.length > 0 && validSelectedIds.length === projects.length;

  const toggleProjectSelection = (id: string) => {
    setSelectedIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]
    );
  };

  const toggleAllSelection = () => {
    if (allSelected) {
      setSelectedIds([]);
    } else {
      setSelectedIds(projects.map((p) => p.id));
    }
  };

  const handleCreate = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newName.trim()) {
      setError('Bitte einen Projektnamen eingeben.');
      return;
    }
    setError('');
    onCreateProject(newName.trim(), newNum.trim() || `PRJ-${projects.length + 1}`);
    setNewName('');
    setNewNum('');
  };

  return (
    <div className="flex-1 overflow-y-auto p-6 max-w-6xl mx-auto w-full space-y-8">
      <div className="flex flex-wrap items-end justify-between gap-4 border-b border-slate-200 dark:border-slate-800 pb-4">
        <div>
          <h1 className="text-2xl font-bold text-slate-900 dark:text-slate-100">
            KNX Projektverwaltung
          </h1>
          <p className="text-sm text-slate-600 dark:text-slate-400 mt-1">
            Projekte erstellen, Teilprojekte zusammenführen (.knxproj / Testversion-Dateien) oder Excel-Planungen einlesen.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() =>
              onOpenImportTab(
                'merge',
                validSelectedIds.length > 0 ? validSelectedIds : undefined
              )
            }
            className={`inline-flex items-center gap-2 px-3.5 py-2 text-xs font-semibold rounded-md border transition-colors whitespace-nowrap ${
              validSelectedIds.length >= 2
                ? 'bg-emerald-700 hover:bg-emerald-800 border-emerald-700 text-white'
                : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800'
            }`}
          >
            <GitMerge className="w-4 h-4" aria-hidden="true" />
            {validSelectedIds.length >= 2
              ? `Ausgewählte mergen (${validSelectedIds.length})`
              : 'Projekte mergen'}
          </button>

          <button
            type="button"
            onClick={() => onOpenImportTab('excel')}
            className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-semibold bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 rounded-md transition-colors whitespace-nowrap"
          >
            <FileSpreadsheet className="w-4 h-4 text-emerald-700 dark:text-emerald-400" aria-hidden="true" />
            Excel (.xlsx) importieren
          </button>

          <button
            type="button"
            onClick={() => onOpenImportTab('knxproj')}
            className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold bg-sky-700 hover:bg-sky-800 text-white rounded-md transition-colors whitespace-nowrap"
          >
            <FileUp className="w-4 h-4" aria-hidden="true" />
            ETS-Projekt (.knxproj) importieren
          </button>
        </div>
      </div>

      {/* Create New Project Form */}
      <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-5">
        <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100 mb-3">
          Neues KNX-Projekt anlegen
        </h2>
        <form onSubmit={handleCreate} className="flex flex-wrap items-end gap-3">
          <div className="flex-1 min-w-[220px]">
            <label
              htmlFor="new-project-name"
              className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1"
            >
              Projektname
            </label>
            <input
              id="new-project-name"
              type="text"
              value={newName}
              onChange={(e) => setNewName(e.target.value)}
              placeholder="z. B. Einfamilienhaus Musterstadt"
              className="w-full px-3 py-2 text-xs bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded-md text-slate-900 dark:text-slate-100"
            />
          </div>
          <div className="w-44">
            <label
              htmlFor="new-project-num"
              className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1"
            >
              Projektnummer
            </label>
            <input
              id="new-project-num"
              type="text"
              value={newNum}
              onChange={(e) => setNewNum(e.target.value)}
              placeholder="z. B. EFH-2026-04"
              className="w-full px-3 py-2 text-xs font-mono bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded-md text-slate-900 dark:text-slate-100"
            />
          </div>
          <button
            type="submit"
            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 hover:bg-slate-800 dark:hover:bg-white rounded-md transition-colors whitespace-nowrap"
          >
            <Plus className="w-4 h-4" aria-hidden="true" />
            Projekt erstellen
          </button>
        </form>
        {error && <p className="text-xs text-rose-600 mt-2">{error}</p>}
      </section>

      {/* Project Table */}
      <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg overflow-hidden">
        {validSelectedIds.length > 0 && (
          <div className="px-4 py-2.5 bg-slate-50 dark:bg-slate-950/60 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2 text-xs">
            <span className="text-slate-700 dark:text-slate-300 font-medium">
              {validSelectedIds.length} Projekt{validSelectedIds.length === 1 ? '' : 'e'} für Merge markiert
            </span>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setSelectedIds([])}
                className="text-slate-500 hover:text-slate-800 dark:hover:text-slate-200"
              >
                Auswahl aufheben
              </button>
              <button
                type="button"
                onClick={() => onOpenImportTab('merge', validSelectedIds)}
                className="inline-flex items-center gap-1.5 px-3 py-1 font-semibold bg-sky-700 hover:bg-sky-800 text-white rounded"
              >
                <GitMerge className="w-3.5 h-3.5" aria-hidden="true" />
                In Merge-Dialog übernehmen
              </button>
            </div>
          </div>
        )}
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/40 text-xs font-medium text-slate-500 dark:text-slate-400">
                <th className="py-2.5 pl-4 pr-2 w-9">
                  <input
                    type="checkbox"
                    checked={allSelected}
                    onChange={toggleAllSelection}
                    aria-label="Alle Projekte für Merge auswählen"
                    className="rounded border-slate-300 dark:border-slate-700 text-sky-700 focus:ring-sky-600"
                  />
                </th>
                <th className="py-2.5 px-3">Projektname</th>
                <th className="py-2.5 px-4">Nummer</th>
                <th className="py-2.5 px-4">Format / Quelle</th>
                <th className="py-2.5 px-4 text-right">Geräte</th>
                <th className="py-2.5 px-4 text-right">Gruppenadressen</th>
                <th className="py-2.5 px-4">Geändert</th>
                <th className="py-2.5 px-4 text-right">Aktionen</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800 text-xs">
              {projects.map((p) => {
                const isActive = p.id === activeProjectId;
                const isChecked = validSelectedIds.includes(p.id);
                return (
                  <tr
                    key={p.id}
                    onDoubleClick={() => onSelectProject(p.id)}
                    title="Doppelklick: Projekt öffnen"
                    className={`cursor-pointer transition-colors ${
                      isActive
                        ? 'bg-sky-50/70 dark:bg-sky-950/30'
                        : 'hover:bg-slate-50 dark:hover:bg-slate-800/40'
                    }`}
                  >
                    <td
                      className="py-3 pl-4 pr-2"
                      onClick={(e) => e.stopPropagation()}
                      onDoubleClick={(e) => e.stopPropagation()}
                    >
                      <input
                        type="checkbox"
                        checked={isChecked}
                        onChange={() => toggleProjectSelection(p.id)}
                        aria-label={`Projekt ${p.name} für Merge auswählen`}
                        className="rounded border-slate-300 dark:border-slate-700 text-sky-700 focus:ring-sky-600"
                      />
                    </td>
                    <td className="py-3 px-3 font-semibold text-slate-900 dark:text-slate-100">
                      {p.name}
                      {isActive && (
                        <span className="ml-2 text-[11px] font-medium text-sky-700 dark:text-sky-400">
                          · Aktiv
                        </span>
                      )}
                    </td>
                    <td className="py-3 px-4 font-mono tabular-nums text-slate-600 dark:text-slate-300">
                      {p.projectNumber}
                    </td>
                    <td className="py-3 px-4 text-slate-600 dark:text-slate-300">
                      {p.etsVersion} · {p.sourceFormat.toUpperCase()}
                    </td>
                    <td className="py-3 px-4 text-right font-mono tabular-nums">
                      {p.devices.length}
                    </td>
                    <td className="py-3 px-4 text-right font-mono tabular-nums">
                      {p.groupAddresses.length}
                    </td>
                    <td
                      title={p.lastModified}
                      className="py-3 px-4 font-mono tabular-nums text-slate-500 whitespace-nowrap"
                    >
                      {formatLastModified(p.lastModified, 'de')}
                    </td>
                    <td
                      className="py-3 px-4 text-right"
                      onDoubleClick={(e) => e.stopPropagation()}
                    >
                      <div className="inline-flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => onSelectProject(p.id)}
                          className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded hover:bg-slate-50 dark:hover:bg-slate-700"
                        >
                          <FolderOpen className="w-3.5 h-3.5" aria-hidden="true" />
                          Öffnen
                        </button>
                        <button
                          type="button"
                          aria-label={`Projekt ${p.name} duplizieren`}
                          onClick={() => onDuplicateProject(p.id)}
                          className="p-1.5 text-slate-500 hover:text-slate-900 dark:hover:text-white rounded hover:bg-slate-100 dark:hover:bg-slate-800"
                        >
                          <Copy className="w-3.5 h-3.5" />
                        </button>
                        {projects.length > 1 && (
                          <button
                            type="button"
                            aria-label={`Projekt ${p.name} löschen`}
                            onClick={() => onDeleteProject(p.id)}
                            className="p-1.5 text-slate-500 hover:text-rose-600 rounded hover:bg-rose-50 dark:hover:bg-rose-950/40"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
};
