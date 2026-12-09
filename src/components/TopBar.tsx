import React from 'react';
import { Language, WorkspaceTab } from '../types/knx';
import { UI_TEXT } from '../i18n/translations';

interface TopBarProps {
  activeTab: WorkspaceTab;
  onSelectTab: (tab: WorkspaceTab) => void;
  onOpenImport: () => void;
  language: Language;
}

export const TopBar: React.FC<TopBarProps> = ({
  activeTab,
  onSelectTab,
  onOpenImport,
  language,
}) => {
  const t = UI_TEXT[language];
  const navItems: { id: WorkspaceTab; label: string }[] = [
    { id: 'projects', label: t.tabs.projects },
    { id: 'buildings', label: t.tabs.buildings },
    { id: 'topology', label: t.tabs.topology },
    { id: 'parameters', label: t.tabs.parameters },
    { id: 'groupAddresses', label: t.tabs.groupAddresses },
    { id: 'busMonitor', label: t.tabs.busMonitor },
  ];

  return (
    <header className="flex items-center justify-between gap-8 px-6 py-3 bg-white dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800">
      {/* Zone 1: Single text element wordmark */}
      <button
        type="button"
        onClick={() => onSelectTab('topology')}
        className="text-lg font-bold tracking-tight text-slate-900 dark:text-slate-100 whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-sky-600 rounded"
      >
        LibreKNX
      </button>

      {/* Zone 2: Concise single-line navigation tabs */}
      <nav aria-label="Arbeitsbereiche" className="hidden lg:flex items-center gap-6">
        {navItems.map((item) => {
          const isActive = activeTab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => onSelectTab(item.id)}
              aria-current={isActive ? 'page' : undefined}
              className={`py-1.5 text-sm font-medium transition-colors whitespace-nowrap shrink-0 border-b-2 focus-visible:outline-2 focus-visible:outline-sky-600 ${
                isActive
                  ? 'border-sky-600 text-sky-700 dark:border-sky-400 dark:text-sky-300'
                  : 'border-transparent text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              {item.label}
            </button>
          );
        })}
      </nav>

      {/* Zone 3: 1 primary action */}
      <div className="shrink-0">
        <button
          type="button"
          onClick={onOpenImport}
          className="px-4 py-2 text-xs font-semibold text-white bg-sky-700 hover:bg-sky-800 dark:bg-sky-600 dark:hover:bg-sky-500 rounded-md transition-colors whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-600"
        >
          {t.actions.etsImport}
        </button>
      </div>
    </header>
  );
};
