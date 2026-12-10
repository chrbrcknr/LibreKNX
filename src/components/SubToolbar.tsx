import React from 'react';
import {
  ArrowLeft,
  Download,
  FileSpreadsheet,
  Moon,
  Network,
  Redo2,
  Search,
  Sun,
  Terminal,
  Undo2,
} from 'lucide-react';
import { KnxProject, Language, WorkspaceTab } from '../types/knx';
import { UI_TEXT } from '../i18n/translations';

interface SubToolbarProps {
  project: KnxProject;
  activeTab: WorkspaceTab;
  onSelectTab: (tab: WorkspaceTab) => void;
  searchQuery: string;
  onSearchChange: (q: string) => void;
  canGoBack?: boolean;
  onGoBack?: () => void;
  canUndo?: boolean;
  undoLabel?: string | null;
  onUndo?: () => void;
  canRedo?: boolean;
  redoLabel?: string | null;
  onRedo?: () => void;
  onExportKnxproj: () => void;
  onExportEsf: () => void;
  onOpenLinuxGuide: () => void;
  onOpenIpInterface: () => void;
  ipInterfaceSummary: string;
  language: Language;
  onLanguageChange: (lang: Language) => void;
  isDark: boolean;
  onToggleDark: () => void;
}

export const SubToolbar: React.FC<SubToolbarProps> = ({
  project,
  activeTab,
  onSelectTab,
  searchQuery,
  onSearchChange,
  canGoBack = false,
  onGoBack,
  canUndo = false,
  undoLabel,
  onUndo,
  canRedo = false,
  redoLabel,
  onRedo,
  onExportKnxproj,
  onExportEsf,
  onOpenLinuxGuide,
  onOpenIpInterface,
  ipInterfaceSummary,
  language,
  onLanguageChange,
  isDark,
  onToggleDark,
}) => {
  const t = UI_TEXT[language];
  const mobileTabs: { id: WorkspaceTab; label: string }[] = [
    { id: 'projects', label: t.tabs.projects },
    { id: 'buildings', label: t.tabs.buildings },
    { id: 'topology', label: t.tabs.topology },
    { id: 'parameters', label: t.tabs.parameters },
    { id: 'groupAddresses', label: t.tabs.groupAddresses },
    { id: 'busMonitor', label: t.tabs.busMonitor },
  ];

  return (
    <div className="bg-slate-100/80 dark:bg-slate-900/60 border-b border-slate-200 dark:border-slate-800 px-6 py-2.5 flex flex-wrap items-center justify-between gap-3">
      {/* Navigation Back / Undo / Redo + Breadcrumb */}
      <div className="flex items-center gap-2 text-xs text-slate-600 dark:text-slate-300 min-w-0">
        <div className="inline-flex items-center gap-1 shrink-0 mr-1" role="group" aria-label="Verlauf & Navigation">
          <button
            type="button"
            disabled={!canGoBack}
            onClick={onGoBack}
            title="Zurück zur vorherigen Ansicht"
            className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700 disabled:opacity-40 disabled:cursor-not-allowed rounded-md transition-colors whitespace-nowrap shrink-0"
          >
            <ArrowLeft className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Zurück</span>
          </button>
          <button
            type="button"
            disabled={!canUndo}
            onClick={onUndo}
            aria-label={undoLabel ? `Rückgängig: ${undoLabel}` : 'Rückgängig'}
            title={undoLabel ? `Rückgängig: ${undoLabel} (Strg+Z)` : 'Rückgängig (Strg+Z)'}
            className="inline-flex items-center gap-1 px-2 py-1.5 text-xs font-medium bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700 disabled:opacity-40 disabled:cursor-not-allowed rounded-md transition-colors whitespace-nowrap shrink-0"
          >
            <Undo2 className="w-3.5 h-3.5" aria-hidden="true" />
            <span className="hidden xl:inline">Undo</span>
          </button>
          <button
            type="button"
            disabled={!canRedo}
            onClick={onRedo}
            aria-label={redoLabel ? `Wiederholen: ${redoLabel}` : 'Wiederholen'}
            title={redoLabel ? `Wiederholen: ${redoLabel} (Strg+Y)` : 'Wiederholen (Strg+Y)'}
            className="inline-flex items-center gap-1 px-2 py-1.5 text-xs font-medium bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700 disabled:opacity-40 disabled:cursor-not-allowed rounded-md transition-colors whitespace-nowrap shrink-0"
          >
            <Redo2 className="w-3.5 h-3.5" aria-hidden="true" />
            <span className="hidden xl:inline">Redo</span>
          </button>
        </div>

        <span className="font-semibold text-slate-900 dark:text-slate-100 truncate max-w-[220px]">
          {project.name}
        </span>
        <span aria-hidden="true" className="text-slate-400">
          /
        </span>
        <span className="font-mono tabular-nums whitespace-nowrap">{project.projectNumber}</span>
        <span aria-hidden="true" className="text-slate-400">
          ·
        </span>
        <span className="whitespace-nowrap hidden sm:inline">{project.etsVersion}</span>
        <span aria-hidden="true" className="text-slate-400 hidden lg:inline">
          ·
        </span>
        <span className="whitespace-nowrap hidden lg:inline tabular-nums">
          {project.devices.length} {t.labels.devices} · {project.groupAddresses.length} GA
        </span>
      </div>

      {/* Mobile & tablet navigation strip */}
      <div className="flex lg:hidden items-center gap-1 overflow-x-auto w-full pb-1">
        {mobileTabs.map((item) => (
          <button
            key={item.id}
            type="button"
            onClick={() => onSelectTab(item.id)}
            className={`px-2.5 py-1.5 text-xs font-medium rounded whitespace-nowrap shrink-0 ${
              activeTab === item.id
                ? 'bg-sky-700 text-white'
                : 'bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 border border-slate-200 dark:border-slate-700'
            }`}
          >
            {item.label}
          </button>
        ))}
      </div>

      {/* Search & Engineering Actions */}
      <div className="flex items-center gap-2 flex-wrap">
        <div className="relative">
          <label htmlFor="global-knx-search" className="sr-only">
            {t.labels.searchPlaceholder}
          </label>
          <Search
            className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none"
            aria-hidden="true"
          />
          <input
            id="global-knx-search"
            type="search"
            value={searchQuery}
            onChange={(e) => onSearchChange(e.target.value)}
            placeholder={t.labels.searchPlaceholder}
            className="pl-8 pr-3 py-1.5 w-52 sm:w-64 text-xs bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded-md text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-sky-600"
          />
        </div>

        <button
          type="button"
          onClick={onExportKnxproj}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700 rounded-md transition-colors whitespace-nowrap shrink-0"
        >
          <Download className="w-3.5 h-3.5" aria-hidden="true" />
          {t.actions.exportKnxproj}
        </button>

        <button
          type="button"
          onClick={onExportEsf}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700 rounded-md transition-colors whitespace-nowrap shrink-0"
        >
          <FileSpreadsheet className="w-3.5 h-3.5" aria-hidden="true" />
          {t.actions.exportEsf}
        </button>

        <button
          type="button"
          onClick={onOpenIpInterface}
          title={ipInterfaceSummary}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700 rounded-md transition-colors whitespace-nowrap shrink-0"
        >
          <Network className="w-3.5 h-3.5 text-sky-700 dark:text-sky-400" aria-hidden="true" />
          {t.actions.ipInterface}
        </button>

        <button
          type="button"
          onClick={onOpenLinuxGuide}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700 rounded-md transition-colors whitespace-nowrap shrink-0"
        >
          <Terminal className="w-3.5 h-3.5" aria-hidden="true" />
          {t.actions.linuxGuide}
        </button>

        <div
          role="group"
          aria-label="Sprache wählen"
          className="flex items-center p-0.5 bg-slate-200/80 dark:bg-slate-800 rounded-md"
        >
          <button
            type="button"
            onClick={() => onLanguageChange('de')}
            className={`px-2 py-1 text-xs font-medium rounded transition-colors ${
              language === 'de'
                ? 'bg-white dark:bg-slate-700 text-slate-900 dark:text-white shadow-xs'
                : 'text-slate-600 dark:text-slate-400'
            }`}
          >
            DE
          </button>
          <button
            type="button"
            onClick={() => onLanguageChange('en')}
            className={`px-2 py-1 text-xs font-medium rounded transition-colors ${
              language === 'en'
                ? 'bg-white dark:bg-slate-700 text-slate-900 dark:text-white shadow-xs'
                : 'text-slate-600 dark:text-slate-400'
            }`}
          >
            EN
          </button>
        </div>

        <button
          type="button"
          onClick={onToggleDark}
          aria-label={isDark ? 'Helles Design aktivieren' : 'Dunkles Design aktivieren'}
          className="p-1.5 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700 rounded-md transition-colors"
        >
          {isDark ? <Sun className="w-3.5 h-3.5" /> : <Moon className="w-3.5 h-3.5" />}
        </button>
      </div>
    </div>
  );
};
