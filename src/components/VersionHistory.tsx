import React, { useState } from 'react';
import { BookmarkPlus, Clock, RotateCcw, Trash2 } from 'lucide-react';
import { KnxProject, Language } from '../types/knx';
import { ProjectVersionSnapshot, formatLastModified } from '../utils/versionHistory';

interface VersionHistoryProps {
  project: KnxProject;
  entries: ProjectVersionSnapshot[];
  language: Language;
  onRevertVersion: (entry: ProjectVersionSnapshot) => void;
  onSaveSnapshot: (label?: string) => void;
  onClearHistory: () => void;
}

export const VersionHistory: React.FC<VersionHistoryProps> = ({
  project,
  entries,
  language,
  onRevertVersion,
  onSaveSnapshot,
  onClearHistory,
}) => {
  const [note, setNote] = useState('');
  const isDe = language === 'de';

  const handleSave = (e: React.FormEvent) => {
    e.preventDefault();
    onSaveSnapshot(note.trim() || undefined);
    setNote('');
  };

  return (
    <section
      aria-label={isDe ? 'Projekt-Versionshistorie' : 'Project Version History'}
      className="space-y-4"
    >
      {/* Active Project Timestamp & Manual Checkpoint Controls */}
      <div className="pb-3 border-b border-slate-200 dark:border-slate-800 space-y-2.5">
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <div className="text-xs font-semibold text-slate-900 dark:text-slate-100 truncate">
              {project.name}
            </div>
            <div className="text-[11px] text-slate-500 dark:text-slate-400 font-mono tabular-nums mt-0.5">
              {isDe ? 'Zuletzt geändert:' : 'Last modified:'}{' '}
              <span className="text-slate-700 dark:text-slate-200 font-semibold">
                {formatLastModified(project.lastModified, language)}
              </span>
            </div>
          </div>
          {entries.length > 1 && (
            <button
              type="button"
              onClick={onClearHistory}
              title={isDe ? 'Ältere Stände entfernen' : 'Clear older versions'}
              className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium text-slate-500 hover:text-rose-600 dark:text-slate-400 dark:hover:text-rose-400 rounded hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors shrink-0 whitespace-nowrap"
            >
              <Trash2 className="w-3 h-3" aria-hidden="true" />
              {isDe ? 'Leeren' : 'Clear'}
            </button>
          )}
        </div>

        <form onSubmit={handleSave} className="flex items-center gap-1.5">
          <label htmlFor="snapshot-note-input" className="sr-only">
            {isDe ? 'Notiz zum Schnappschuss' : 'Snapshot note'}
          </label>
          <input
            id="snapshot-note-input"
            type="text"
            value={note}
            onChange={(e) => setNote(e.target.value)}
            placeholder={isDe ? 'Notiz (optional)...' : 'Note (optional)...'}
            className="flex-1 min-w-0 px-2.5 py-1.5 text-xs bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded text-slate-900 dark:text-slate-100"
          />
          <button
            type="submit"
            className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold bg-sky-700 hover:bg-sky-800 text-white rounded transition-colors shrink-0 whitespace-nowrap"
          >
            <BookmarkPlus className="w-3.5 h-3.5" aria-hidden="true" />
            {isDe ? 'Stand sichern' : 'Save Snapshot'}
          </button>
        </form>
      </div>

      {/* Saved States List */}
      {entries.length === 0 ? (
        <p className="text-xs text-slate-500 dark:text-slate-400 py-6 text-center">
          {isDe
            ? 'Noch keine gespeicherten Stände in localStorage vorhanden.'
            : 'No saved states in localStorage yet.'}
        </p>
      ) : (
        <div className="divide-y divide-slate-200 dark:divide-slate-800">
          {entries.map((entry, idx) => {
            const isLatest = idx === 0;
            const formattedTs = formatLastModified(entry.lastModified, language);
            return (
              <div key={entry.id} className="py-3 first:pt-0 space-y-1.5">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5 text-xs font-mono tabular-nums text-slate-900 dark:text-slate-100 font-semibold">
                      <Clock className="w-3.5 h-3.5 text-slate-400 shrink-0" aria-hidden="true" />
                      <span>{formattedTs}</span>
                    </div>
                    <div className="text-xs text-slate-700 dark:text-slate-300 mt-0.5 break-words">
                      {entry.label}
                    </div>
                  </div>

                  {isLatest ? (
                    <span className="text-[11px] font-semibold text-emerald-700 dark:text-emerald-400 shrink-0 whitespace-nowrap pt-0.5">
                      {isDe ? 'Aktuell ✓' : 'Current ✓'}
                    </span>
                  ) : (
                    <button
                      type="button"
                      onClick={() => onRevertVersion(entry)}
                      aria-label={
                        isDe
                          ? `Stand vom ${formattedTs} wiederherstellen`
                          : `Revert to state from ${formattedTs}`
                      }
                      className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium bg-slate-100 dark:bg-slate-800 hover:bg-sky-50 dark:hover:bg-sky-950/50 border border-slate-200 dark:border-slate-700 hover:border-sky-400 dark:hover:border-sky-700 text-slate-800 dark:text-slate-100 rounded transition-colors shrink-0 whitespace-nowrap"
                    >
                      <RotateCcw className="w-3 h-3" aria-hidden="true" />
                      {isDe ? 'Wiederherstellen' : 'Revert'}
                    </button>
                  )}
                </div>

                <div className="flex items-center gap-2 text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
                  <span>
                    {entry.deviceCount} {isDe ? 'Geräte' : 'Devices'}
                  </span>
                  <span aria-hidden="true">·</span>
                  <span>
                    {entry.groupAddressCount} {isDe ? 'GAs' : 'GAs'}
                  </span>
                  <span aria-hidden="true">·</span>
                  <span className="truncate" title={entry.lastModified}>
                    {entry.lastModified}
                  </span>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
};
