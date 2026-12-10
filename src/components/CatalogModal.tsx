import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Download,
  ExternalLink,
  FileUp,
  FlaskConical,
  GitBranch,
  Globe,
  Link2,
  Loader2,
  Plus,
  RefreshCw,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { formatPhysicalAddress } from '../utils/knxDpt';
import { formatSpaceWithFloor } from '../core/projectCommands';
import { suggestCatalogMatches } from '../core/catalogMatching';
import { isGenericDeviceName } from '../utils/parameterConditions';
import { CatalogItem, KnxProject } from '../types/knx';
import {
  createSampleMdtKnxprodBytes,
  createSampleOpenKnxSensorBytes,
  parseKnxprodBuffer,
} from '../utils/knxprodParser';
import {
  MANUFACTURER_CATALOG_SOURCES,
  exportCustomCatalogToJson,
  parseCustomCatalogBackupJson,
} from '../utils/catalogBackup';
import {
  OpenKnxReleaseSummary,
  OpenKnxRepoSummary,
  downloadOpenKnxReleaseAsset,
  fetchOpenKnxRepoReleases,
  fetchOpenKnxRepositories,
} from '../utils/knxTransportBridge';

interface CatalogModalProps {
  isOpen: boolean;
  project: KnxProject;
  defaultRoomId?: string;
  defaultTargetDeviceId?: string | null;
  customCatalog: CatalogItem[];
  onImportCatalogItems: (items: CatalogItem[], sourceLabel?: string) => void;
  onDeleteCatalogItem: (itemId: string) => void;
  onClose: () => void;
  onAddDevice: (item: CatalogItem, areaAddr: number, lineAddr: number, roomId?: string) => void;
  onBindDevice?: (
    deviceId: string,
    item: CatalogItem,
    opts?: { replaceName?: boolean }
  ) => void;
}

export const CatalogModal: React.FC<CatalogModalProps> = ({
  isOpen,
  project,
  defaultRoomId,
  defaultTargetDeviceId,
  customCatalog,
  onImportCatalogItems,
  onDeleteCatalogItem,
  onClose,
  onAddDevice,
  onBindDevice,
}) => {
  const [selectedLineId, setSelectedLineId] = useState<string>(
    project.lines.find((l) => l.address > 0)?.id ?? project.lines[0]?.id ?? ''
  );
  const [roomId, setRoomId] = useState<string>(defaultRoomId ?? '');
  const [targetMode, setTargetMode] = useState<'new' | 'bind'>('new');
  const [targetDeviceId, setTargetDeviceId] = useState<string>('');
  const [replaceBoundName, setReplaceBoundName] = useState<boolean>(false);
  const [categoryFilter, setCategoryFilter] = useState<string>('ALL');
  const [searchTerm, setSearchTerm] = useState<string>('');
  const [isLoadingFile, setIsLoadingFile] = useState(false);
  const [showSources, setShowSources] = useState(false);
  const [showGithubImport, setShowGithubImport] = useState(false);
  const [githubRepos, setGithubRepos] = useState<OpenKnxRepoSummary[]>([]);
  const [githubReposSource, setGithubReposSource] = useState<string>('');
  const [githubWarning, setGithubWarning] = useState<string | null>(null);
  const [selectedGithubRepo, setSelectedGithubRepo] = useState<{ owner: string; repo: string } | null>(null);
  const [customRepoSlug, setCustomRepoSlug] = useState<string>('OpenKNX/OAM-LogicModule');
  const [githubReleases, setGithubReleases] = useState<OpenKnxReleaseSummary[]>([]);
  const [isLoadingGithub, setIsLoadingGithub] = useState(false);
  const [importingAssetUrl, setImportingAssetUrl] = useState<string | null>(null);
  const [importError, setImportError] = useState<string | null>(null);
  const [importSuccess, setImportSuccess] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const backupInputRef = useRef<HTMLInputElement>(null);

  const sortedProjectDevices = useMemo(
    () =>
      [...project.devices].sort(
        (a, b) =>
          a.areaAddress - b.areaAddress ||
          a.lineAddress - b.lineAddress ||
          a.deviceAddress - b.deviceAddress
      ),
    [project.devices]
  );

  useEffect(() => {
    if (isOpen) {
      setRoomId(defaultRoomId ?? '');
      setImportError(null);
      setImportSuccess(null);
      if (defaultTargetDeviceId && onBindDevice) {
        const matched = project.devices.find((d) => d.id === defaultTargetDeviceId);
        if (matched) {
          setTargetMode('bind');
          setTargetDeviceId(matched.id);
          setReplaceBoundName(isGenericDeviceName(matched));
          return;
        }
      }
      setTargetMode('new');
      const firstDev = sortedProjectDevices[0];
      setTargetDeviceId(firstDev?.id ?? '');
      setReplaceBoundName(firstDev ? isGenericDeviceName(firstDev) : false);
    }
  }, [isOpen, defaultRoomId, defaultTargetDeviceId]);

  const loadGithubRepos = async () => {
    setIsLoadingGithub(true);
    setImportError(null);
    try {
      const res = await fetchOpenKnxRepositories();
      setGithubRepos(res.repos);
      setGithubReposSource(res.source);
      setGithubWarning(res.warning ?? null);
    } catch (err) {
      setImportError(
        err instanceof Error ? err.message : 'OpenKNX-Repositories konnten nicht geladen werden.'
      );
    } finally {
      setIsLoadingGithub(false);
    }
  };

  const handleToggleGithubImport = () => {
    const next = !showGithubImport;
    setShowGithubImport(next);
    if (next && githubRepos.length === 0) {
      void loadGithubRepos();
    }
  };

  const handleSelectGithubRepo = async (owner: string, repo: string) => {
    setSelectedGithubRepo({ owner, repo });
    setCustomRepoSlug(`${owner}/${repo}`);
    setIsLoadingGithub(true);
    setImportError(null);
    setGithubReleases([]);
    try {
      const releases = await fetchOpenKnxRepoReleases(owner, repo);
      setGithubReleases(releases);
      if (releases.length === 0) {
        setGithubWarning(`Keine GitHub-Releases für ${owner}/${repo} gefunden.`);
      } else {
        setGithubWarning(null);
      }
    } catch (err) {
      setImportError(
        err instanceof Error ? err.message : `Releases für ${owner}/${repo} konnten nicht geladen werden.`
      );
    } finally {
      setIsLoadingGithub(false);
    }
  };

  const handleLoadCustomRepo = async (e: React.FormEvent) => {
    e.preventDefault();
    const clean = customRepoSlug.trim().replace(/^https?:\/\/github\.com\//i, '').replace(/\/+$/, '');
    const parts = clean.split('/').filter(Boolean);
    if (parts.length !== 2) {
      setImportError('Bitte Repository im Format Owner/Repository angeben (z. B. OpenKNX/OAM-LogicModule).');
      return;
    }
    await handleSelectGithubRepo(parts[0], parts[1]);
  };

  const handleImportGithubAsset = async (downloadUrl: string, fileName: string) => {
    setImportingAssetUrl(downloadUrl);
    setImportError(null);
    setImportSuccess(null);
    try {
      const downloaded = await downloadOpenKnxReleaseAsset(downloadUrl, fileName);
      await handleLoadBuffer(downloaded.bytes, downloaded.fileName);
    } catch (err) {
      setImportError(
        err instanceof Error ? err.message : 'OpenKNX-Release-Asset konnte nicht importiert werden.'
      );
    } finally {
      setImportingAssetUrl(null);
    }
  };

  const combinedCatalog = customCatalog;
  const targetBindDevice =
    targetMode === 'bind' && targetDeviceId
      ? project.devices.find((d) => d.id === targetDeviceId) ?? null
      : null;

  const suggestedMatchesById = useMemo(() => {
    const map = new Map<string, { score: number; reason: string }>();
    if (!targetBindDevice) return map;
    for (const s of suggestCatalogMatches(targetBindDevice, combinedCatalog, 12)) {
      map.set(s.item.id, { score: s.score, reason: s.reason });
    }
    return map;
  }, [targetBindDevice, combinedCatalog]);

  if (!isOpen) return null;

  const customIds = new Set(customCatalog.map((c) => c.id));

  const categories = ['ALL', ...Array.from(new Set(combinedCatalog.map((c) => c.category)))];
  const rooms = project.spaces.filter((s) => s.type === 'Room' || s.type === 'DistributionBoard');
  const q = searchTerm.trim().toLowerCase();
  const filtered = combinedCatalog
    .filter((item) => {
      const matchesCat = categoryFilter === 'ALL' ? true : item.category === categoryFilter;
      const matchesQuery =
        !q ||
        item.name.toLowerCase().includes(q) ||
        item.manufacturer.toLowerCase().includes(q) ||
        item.orderNumber.toLowerCase().includes(q) ||
        item.description.toLowerCase().includes(q);
      return matchesCat && matchesQuery;
    })
    .sort((a, b) => {
      const sa = suggestedMatchesById.get(a.id)?.score ?? 0;
      const sb = suggestedMatchesById.get(b.id)?.score ?? 0;
      return sb - sa;
    });

  const selectedLine = project.lines.find((l) => l.id === selectedLineId) ?? project.lines[0];
  const selectedArea = project.areas.find((a) => a.id === selectedLine?.areaId) ?? project.areas[0];

  const handleLoadBuffer = async (buffer: ArrayBuffer | Uint8Array, fileName: string) => {
    setIsLoadingFile(true);
    setImportError(null);
    setImportSuccess(null);
    try {
      const result = await parseKnxprodBuffer(buffer, fileName);
      if (result.items.length === 0) {
        setImportError(
          result.warnings[0] ?? 'Es konnten keine Produktdefinitionen aus der Datei gelesen werden.'
        );
      } else {
        onImportCatalogItems(result.items, result.manufacturer);
        setCategoryFilter('ALL');
        setImportSuccess(
          `${result.manufacturer}: ${result.items.length} Produkt${
            result.items.length === 1 ? '' : 'e'
          } inklusive Parameter & Kommunikationsobjekte lokal geladen.`
        );
      }
    } catch (err) {
      setImportError(
        err instanceof Error ? err.message : 'Unbekannter Fehler beim Lesen der .knxprod Datei.'
      );
    } finally {
      setIsLoadingFile(false);
    }
  };

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const buffer = await file.arrayBuffer();
    await handleLoadBuffer(buffer, file.name);
    e.target.value = '';
  };

  const handleLoadSampleMdt = async () => {
    const sampleBytes = await createSampleMdtKnxprodBytes();
    await handleLoadBuffer(sampleBytes, 'MDT_AKS_AKK_0816_03.knxprod');
  };

  const handleLoadSampleOpenKnx = async () => {
    const sampleBytes = await createSampleOpenKnxSensorBytes();
    await handleLoadBuffer(sampleBytes, 'OpenKNX_OAM_Presence_OFM.knxprod');
  };

  const handleExportCatalogBackup = () => {
    if (customCatalog.length === 0) return;
    setImportError(null);
    const json = exportCustomCatalogToJson(customCatalog);
    const blob = new Blob([json], { type: 'application/json;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const dateStamp = new Date().toISOString().slice(0, 10);
    const a = document.createElement('a');
    a.href = url;
    a.download = `libreknx-katalog-${dateStamp}.json`;
    a.click();
    URL.revokeObjectURL(url);
    setImportSuccess(
      `Lokaler Katalog (${customCatalog.length} Produkt${
        customCatalog.length === 1 ? '' : 'e'
      }) als JSON-Backup exportiert.`
    );
  };

  const handleBackupFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setIsLoadingFile(true);
    setImportError(null);
    setImportSuccess(null);
    try {
      const text = await file.text();
      const parsed = parseCustomCatalogBackupJson(text);
      onImportCatalogItems(parsed.items, 'Katalog-Backup');
      setCategoryFilter('ALL');
      setImportSuccess(
        `${parsed.items.length} Produkt${
          parsed.items.length === 1 ? '' : 'e'
        } aus Backup wiederhergestellt${
          parsed.skippedCount > 0 ? ` (${parsed.skippedCount} ungültige übersprungen)` : ''
        }.`
      );
    } catch (err) {
      setImportError(
        err instanceof Error ? err.message : 'Fehler beim Laden des Katalog-Backups (.json).'
      );
    } finally {
      setIsLoadingFile(false);
      e.target.value = '';
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="catalog-modal-title"
      className="fixed inset-0 z-50 bg-slate-950/60 flex items-center justify-center p-4"
    >
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg max-w-4xl w-full max-h-[90vh] flex flex-col overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
          <div>
            <h2 id="catalog-modal-title" className="text-sm font-bold text-slate-900 dark:text-slate-100">
              LibreKNX Produktkatalog &amp; Herstellerimport (.knxprod)
            </h2>
            <p className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
              {combinedCatalog.length} Geräte verfügbar · {customCatalog.length} lokal im Browser gespeichert
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Katalog schließen"
            className="p-1 text-slate-500 hover:text-slate-900 dark:hover:text-white rounded"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Local Manufacturer Catalog (.knxprod / XML) & JSON Backup Section */}
        <div className="px-5 py-3 bg-sky-50/70 dark:bg-sky-950/25 border-b border-slate-200 dark:border-slate-800 space-y-2.5">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="min-w-0 flex-1">
              <div className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                Eigene Hersteller-Kataloge lokal laden (z. B. MDT, Gira, ABB, Jung, OpenKNX)
              </div>
              <p className="text-[11px] text-slate-600 dark:text-slate-400 leading-relaxed">
                Geladene <span className="font-mono">.knxprod</span> / XML-Dateien verbleiben ausschließlich lokal im Browser (kein Upload, keine Weitergabe im Open-Source-Repo).
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2 shrink-0">
              <input
                ref={fileInputRef}
                type="file"
                accept=".knxprod,.xml,.zip"
                onChange={handleFileChange}
                className="hidden"
              />
              <input
                ref={backupInputRef}
                type="file"
                accept=".json,application/json"
                onChange={handleBackupFileChange}
                className="hidden"
              />
              <button
                type="button"
                disabled={isLoadingFile}
                onClick={() => fileInputRef.current?.click()}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold bg-sky-700 hover:bg-sky-800 disabled:opacity-50 text-white rounded-md whitespace-nowrap"
              >
                <FileUp className="w-3.5 h-3.5" aria-hidden="true" />
                Hersteller-.knxprod laden
              </button>
              <button
                type="button"
                disabled={isLoadingFile}
                onClick={handleLoadSampleMdt}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-white dark:bg-slate-900 hover:bg-slate-100 dark:hover:bg-slate-800 border border-slate-300 dark:border-slate-700 text-slate-800 dark:text-slate-200 rounded-md whitespace-nowrap"
              >
                <FlaskConical className="w-3.5 h-3.5 text-sky-700 dark:text-sky-400" aria-hidden="true" />
                MDT Beispiel-.knxprod testen
              </button>
              <button
                type="button"
                disabled={isLoadingFile}
                onClick={handleLoadSampleOpenKnx}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-white dark:bg-slate-900 hover:bg-slate-100 dark:hover:bg-slate-800 border border-slate-300 dark:border-slate-700 text-slate-800 dark:text-slate-200 rounded-md whitespace-nowrap"
              >
                <FlaskConical className="w-3.5 h-3.5 text-emerald-700 dark:text-emerald-400" aria-hidden="true" />
                OpenKNX Beispiel-XML testen
              </button>
            </div>
          </div>

          {/* Secondary Utility Bar: Manufacturer Sources, OpenKNX GitHub & JSON Backup/Restore */}
          <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-sky-200/70 dark:border-slate-800">
            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                aria-expanded={showGithubImport}
                onClick={handleToggleGithubImport}
                className="inline-flex items-center gap-1.5 px-2.5 py-1 text-[11px] font-semibold text-emerald-800 dark:text-emerald-300 bg-emerald-100/70 dark:bg-emerald-950/50 hover:bg-emerald-200/70 dark:hover:bg-emerald-900/50 rounded transition-colors whitespace-nowrap"
              >
                <GitBranch className="w-3.5 h-3.5" aria-hidden="true" />
                OpenKNX GitHub Import
                {showGithubImport ? (
                  <ChevronUp className="w-3.5 h-3.5" aria-hidden="true" />
                ) : (
                  <ChevronDown className="w-3.5 h-3.5" aria-hidden="true" />
                )}
              </button>
              <button
                type="button"
                aria-expanded={showSources}
                onClick={() => setShowSources((prev) => !prev)}
                className="inline-flex items-center gap-1.5 px-2.5 py-1 text-[11px] font-medium text-sky-800 dark:text-sky-300 hover:bg-sky-100/80 dark:hover:bg-slate-800 rounded transition-colors whitespace-nowrap"
              >
                <Globe className="w-3.5 h-3.5" aria-hidden="true" />
                Hersteller-Quellen &amp; Download-Übersicht ({MANUFACTURER_CATALOG_SOURCES.length})
                {showSources ? (
                  <ChevronUp className="w-3.5 h-3.5" aria-hidden="true" />
                ) : (
                  <ChevronDown className="w-3.5 h-3.5" aria-hidden="true" />
                )}
              </button>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={customCatalog.length === 0 || isLoadingFile}
                onClick={handleExportCatalogBackup}
                title={
                  customCatalog.length === 0
                    ? 'Zuerst eigene Produkte laden, um ein Katalog-Backup zu exportieren'
                    : 'Lokal importierte Katalog-Einträge als JSON-Datei sichern'
                }
                className="inline-flex items-center gap-1.5 px-2.5 py-1 text-[11px] font-medium bg-white dark:bg-slate-900 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-50 border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 rounded whitespace-nowrap"
              >
                <Download className="w-3 h-3" aria-hidden="true" />
                Backup (.json) exportieren
              </button>
              <button
                type="button"
                disabled={isLoadingFile}
                onClick={() => backupInputRef.current?.click()}
                className="inline-flex items-center gap-1.5 px-2.5 py-1 text-[11px] font-medium bg-white dark:bg-slate-900 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-50 border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 rounded whitespace-nowrap"
              >
                <Upload className="w-3 h-3" aria-hidden="true" />
                Backup (.json) laden
              </button>
            </div>
          </div>

          {/* Collapsible OpenKNX GitHub Release Importer */}
          {showGithubImport && (
            <section
              aria-label="OpenKNX GitHub Import"
              className="pt-2.5 border-t border-sky-200/70 dark:border-slate-800 space-y-2.5"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="text-[11px] text-slate-600 dark:text-slate-300">
                  Lädt OpenKNX-Releases (<span className="font-mono">.knxprod</span>,{' '}
                  <span className="font-mono">.xml</span>, <span className="font-mono">.zip</span>) direkt über den Server-Proxy in deinen lokalen Katalog.
                  {githubReposSource === 'github-live' ? ' · GitHub Live' : ''}
                </div>
                <form onSubmit={handleLoadCustomRepo} className="flex items-center gap-1.5">
                  <input
                    type="text"
                    aria-label="GitHub Repository (Owner/Repo)"
                    value={customRepoSlug}
                    onChange={(e) => setCustomRepoSlug(e.target.value)}
                    placeholder="OpenKNX/OAM-LogicModule"
                    className="px-2 py-1 text-[11px] font-mono bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded w-48"
                  />
                  <button
                    type="submit"
                    disabled={isLoadingGithub}
                    className="px-2.5 py-1 text-[11px] font-medium bg-emerald-700 hover:bg-emerald-800 disabled:opacity-50 text-white rounded whitespace-nowrap"
                  >
                    Releases laden
                  </button>
                  <button
                    type="button"
                    onClick={() => void loadGithubRepos()}
                    disabled={isLoadingGithub}
                    aria-label="OpenKNX Repositories aktualisieren"
                    className="p-1 bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded hover:bg-slate-100 dark:hover:bg-slate-800"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${isLoadingGithub ? 'animate-spin' : ''}`} aria-hidden="true" />
                  </button>
                </form>
              </div>

              {githubWarning && (
                <div className="text-[11px] text-amber-700 dark:text-amber-300 bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800 rounded px-2.5 py-1.5">
                  {githubWarning}
                </div>
              )}

              <div className="flex flex-wrap gap-1.5 max-h-24 overflow-y-auto">
                {githubRepos.map((repo) => {
                  const isActive =
                    selectedGithubRepo?.owner === repo.owner && selectedGithubRepo?.repo === repo.repo;
                  return (
                    <button
                      key={`${repo.owner}/${repo.repo}`}
                      type="button"
                      onClick={() => void handleSelectGithubRepo(repo.owner, repo.repo)}
                      title={repo.description}
                      className={`px-2.5 py-1 text-[11px] font-mono rounded border transition-colors whitespace-nowrap ${
                        isActive
                          ? 'bg-emerald-700 text-white border-emerald-700'
                          : 'bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 border-slate-200 dark:border-slate-700 hover:border-emerald-400'
                      }`}
                    >
                      {repo.repo}
                    </button>
                  );
                })}
              </div>

              {isLoadingGithub && (
                <div className="flex items-center gap-2 text-[11px] text-slate-500">
                  <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                  Frage GitHub API ab...
                </div>
              )}

              {githubReleases.length > 0 && (
                <div className="space-y-1.5 max-h-40 overflow-y-auto pr-1">
                  {githubReleases.map((rel) => (
                    <div
                      key={rel.tagName}
                      className="p-2.5 rounded border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 flex flex-col gap-1.5"
                    >
                      <div className="flex items-center justify-between gap-2 text-[11px]">
                        <span className="font-semibold text-slate-900 dark:text-slate-100">
                          {rel.name} <span className="font-mono text-slate-500">({rel.tagName})</span>
                        </span>
                        <a
                          href={rel.htmlUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1 text-sky-700 dark:text-sky-400 hover:underline"
                        >
                          GitHub <ExternalLink className="w-3 h-3" aria-hidden="true" />
                        </a>
                      </div>
                      {rel.assets.length === 0 ? (
                        <div className="text-[10px] text-slate-400">
                          Keine .knxprod/.xml/.zip-Assets in diesem Release gefunden.
                        </div>
                      ) : (
                        <div className="flex flex-wrap gap-1.5">
                          {rel.assets.map((asset) => (
                            <button
                              key={asset.downloadUrl}
                              type="button"
                              disabled={Boolean(importingAssetUrl) || isLoadingFile}
                              onClick={() => void handleImportGithubAsset(asset.downloadUrl, asset.name)}
                              className="inline-flex items-center gap-1.5 px-2.5 py-1 text-[11px] font-mono bg-emerald-50 dark:bg-emerald-950/40 hover:bg-emerald-100 dark:hover:bg-emerald-900/50 border border-emerald-200 dark:border-emerald-800 text-emerald-800 dark:text-emerald-200 rounded disabled:opacity-50"
                            >
                              {importingAssetUrl === asset.downloadUrl ? (
                                <Loader2 className="w-3 h-3 animate-spin" aria-hidden="true" />
                              ) : (
                                <Download className="w-3 h-3" aria-hidden="true" />
                              )}
                              {asset.name} ({Math.max(1, Math.round(asset.size / 1024))} KB)
                            </button>
                          ))}
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </section>
          )}

          {/* Collapsible Manufacturer Download Directory */}
          {showSources && (
            <section
              aria-label="Hersteller-Download-Quellen"
              className="pt-2 border-t border-sky-200/70 dark:border-slate-800 space-y-2"
            >
              <p className="text-[11px] text-slate-600 dark:text-slate-400">
                Offizielle Portale für Produktdatenbanken: Offene XMLs lassen sich direkt laden; bei ETS6-signierten{' '}
                <span className="font-mono">.knxprod</span>-Archiven hilft ein unverschlüsselter Projekt-Export via{' '}
                <span className="font-mono">.knxproj</span> über „ETS Import“.
              </p>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 max-h-48 overflow-y-auto pr-1">
                {MANUFACTURER_CATALOG_SOURCES.map((src) => (
                  <a
                    key={src.id}
                    href={src.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="block px-3 py-2 rounded border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 hover:border-sky-400 dark:hover:border-sky-600 transition-colors"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-semibold text-slate-900 dark:text-slate-100 truncate">
                        {src.manufacturer}
                      </span>
                      <span className="inline-flex items-center gap-1 text-[11px] font-medium text-sky-700 dark:text-sky-400 shrink-0 whitespace-nowrap">
                        {src.compatibility === 'open-xml' ? 'Offene XML' : 'Portal'}
                        <ExternalLink className="w-3 h-3" aria-hidden="true" />
                      </span>
                    </div>
                    <div className="text-[11px] text-slate-600 dark:text-slate-300 mt-0.5 truncate">
                      {src.focus}
                    </div>
                    <div className="text-[10px] text-slate-500 dark:text-slate-400 mt-0.5 leading-snug">
                      {src.formatHint}
                    </div>
                  </a>
                ))}
              </div>
            </section>
          )}

          {importError && (
            <div
              role="alert"
              className="flex items-start gap-2 px-3 py-2 rounded bg-rose-50 dark:bg-rose-950/50 border border-rose-200 dark:border-rose-900 text-xs text-rose-800 dark:text-rose-200"
            >
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
              <span>{importError}</span>
            </div>
          )}

          {importSuccess && (
            <div
              role="status"
              className="flex items-start gap-2 px-3 py-2 rounded bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-900 text-xs text-emerald-900 dark:text-emerald-200"
            >
              <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
              <span>{importSuccess}</span>
            </div>
          )}
        </div>

        {/* Target Mode (New Device vs Bind Existing Device), Line/Device & Search */}
        <div className="px-5 py-3 bg-slate-50 dark:bg-slate-950/40 border-b border-slate-200 dark:border-slate-800 space-y-2.5">
          {onBindDevice && sortedProjectDevices.length > 0 && (
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="inline-flex rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 p-0.5">
                <button
                  type="button"
                  aria-pressed={targetMode === 'new'}
                  onClick={() => setTargetMode('new')}
                  className={`px-2.5 py-1 text-xs font-medium rounded transition-colors ${
                    targetMode === 'new'
                      ? 'bg-sky-700 text-white'
                      : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                  }`}
                >
                  + Neues Gerät in Linie anlegen
                </button>
                <button
                  type="button"
                  aria-pressed={targetMode === 'bind'}
                  onClick={() => {
                    setTargetMode('bind');
                    if (!targetDeviceId && sortedProjectDevices[0]) {
                      setTargetDeviceId(sortedProjectDevices[0].id);
                      setReplaceBoundName(isGenericDeviceName(sortedProjectDevices[0]));
                    }
                  }}
                  className={`inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium rounded transition-colors ${
                    targetMode === 'bind'
                      ? 'bg-sky-700 text-white'
                      : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                  }`}
                >
                  <Link2 className="w-3.5 h-3.5" aria-hidden="true" />
                  Bestehendem Gerät zuweisen
                </button>
              </div>
              {targetMode === 'bind' && (
                <label className="inline-flex items-center gap-1.5 text-xs text-slate-700 dark:text-slate-300 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={replaceBoundName}
                    onChange={(e) => setReplaceBoundName(e.target.checked)}
                    className="rounded border-slate-300 text-sky-700 focus:ring-sky-600"
                  />
                  <span>Gerätenamen übernehmen</span>
                </label>
              )}
            </div>
          )}

          {targetMode === 'bind' && onBindDevice && sortedProjectDevices.length > 0 ? (
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div className="sm:col-span-2">
                <label htmlFor="cat-target-device-select" className="block text-[11px] font-medium text-slate-500 mb-1">
                  Ziel-Gerät in Topologie (PA &amp; GA-Links bleiben erhalten)
                </label>
                <select
                  id="cat-target-device-select"
                  value={targetDeviceId}
                  onChange={(e) => {
                    const nextId = e.target.value;
                    setTargetDeviceId(nextId);
                    const matched = project.devices.find((d) => d.id === nextId);
                    if (matched) setReplaceBoundName(isGenericDeviceName(matched));
                  }}
                  className="w-full px-2.5 py-1.5 text-xs bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded"
                >
                  {sortedProjectDevices.map((d) => {
                    const pa = formatPhysicalAddress(d.areaAddress, d.lineAddress, d.deviceAddress);
                    return (
                      <option key={d.id} value={d.id}>
                        {pa} · {d.name} ({d.parameters.length} Param · {d.comObjects.length} KOs)
                      </option>
                    );
                  })}
                </select>
              </div>
              <div>
                <label htmlFor="cat-search-input" className="block text-[11px] font-medium text-slate-500 mb-1">
                  Katalog durchsuchen
                </label>
                <input
                  id="cat-search-input"
                  type="text"
                  value={searchTerm}
                  onChange={(e) => setSearchTerm(e.target.value)}
                  placeholder="Hersteller, Artikel, Bestellnr..."
                  className="w-full px-2.5 py-1.5 text-xs bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded"
                />
              </div>
            </div>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label htmlFor="cat-line-select" className="block text-[11px] font-medium text-slate-500 mb-1">
                  Ziel-Buslinie
                </label>
                <select
                  id="cat-line-select"
                  value={selectedLineId}
                  onChange={(e) => setSelectedLineId(e.target.value)}
                  className="w-full px-2.5 py-1.5 text-xs bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded"
                >
                  {project.lines.map((l) => {
                    const ar = project.areas.find((a) => a.id === l.areaId);
                    return (
                      <option key={l.id} value={l.id}>
                        {ar?.address ?? 1}.{l.address} · {l.name}
                      </option>
                    );
                  })}
                </select>
              </div>
              <div>
                <label htmlFor="cat-room-select" className="block text-[11px] font-medium text-slate-500 mb-1">
                  Ziel-Raum / Verteiler
                </label>
                <select
                  id="cat-room-select"
                  value={roomId}
                  onChange={(e) => setRoomId(e.target.value)}
                  className="w-full px-2.5 py-1.5 text-xs bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded"
                >
                  <option value="">Ohne Raumzuweisung</option>
                  {rooms.map((rm) => (
                    <option key={rm.id} value={rm.id}>
                      {formatSpaceWithFloor(rm.id, project.spaces)}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label htmlFor="cat-search-input" className="block text-[11px] font-medium text-slate-500 mb-1">
                  Katalog durchsuchen
                </label>
                <input
                  id="cat-search-input"
                  type="text"
                  value={searchTerm}
                  onChange={(e) => setSearchTerm(e.target.value)}
                  placeholder="Hersteller, Artikel, Bestellnr..."
                  className="w-full px-2.5 py-1.5 text-xs bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded"
                />
              </div>
            </div>
          )}
        </div>

        {/* Category Filter */}
        <div className="px-5 py-2.5 border-b border-slate-200 dark:border-slate-800 flex items-center gap-1.5 overflow-x-auto">
          {categories.map((cat) => (
            <button
              key={cat}
              type="button"
              onClick={() => setCategoryFilter(cat)}
              className={`px-2.5 py-1 text-xs font-medium rounded whitespace-nowrap shrink-0 ${
                categoryFilter === cat
                  ? 'bg-sky-700 text-white'
                  : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300'
              }`}
            >
              {cat === 'ALL' ? 'Alle Typen' : cat}
            </button>
          ))}
        </div>

        {/* Catalog Rows */}
        <div className="flex-1 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800">
          {filtered.length === 0 ? (
            <div className="px-5 py-10 text-center text-xs text-slate-500 dark:text-slate-400 space-y-1.5">
              <div className="font-semibold text-slate-700 dark:text-slate-200">
                {combinedCatalog.length === 0
                  ? 'Noch keine Produktdatenbank geladen'
                  : 'Keine passenden Produkte im Katalog gefunden.'}
              </div>
              {combinedCatalog.length === 0 && (
                <p className="max-w-md mx-auto">
                  Importiere oben eigene <span className="font-mono">.knxprod</span>- / Hersteller-XML-Dateien, lade OpenKNX-Releases von GitHub oder stelle ein JSON-Katalog-Backup wieder her.
                </p>
              )}
            </div>
          ) : (
            filtered.map((item) => {
              const isImported = customIds.has(item.id);
              const matchInfo = suggestedMatchesById.get(item.id);
              return (
                <div
                  key={item.id}
                  className="px-5 py-3.5 flex items-center justify-between gap-4 hover:bg-slate-50 dark:hover:bg-slate-800/40"
                >
                  <div className="min-w-0">
                    <div className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                      <span className={isImported ? 'font-semibold text-sky-700 dark:text-sky-400' : ''}>
                        {item.manufacturer}
                      </span>
                      {' · '}
                      <span className="font-mono">{item.orderNumber}</span>
                      {' · '}
                      {item.category}
                      {' · '}
                      {item.defaultParameters.length} Parameter
                      {' · '}
                      {item.defaultComObjects.length} KOs
                      {matchInfo ? (
                        <span className="text-sky-700 dark:text-sky-400 font-semibold">
                          {' · Vorschlag ('}
                          {matchInfo.reason}
                          {')'}
                        </span>
                      ) : null}
                      {item.memoryMap ? (
                        <span className="text-emerald-700 dark:text-emerald-400 font-medium">
                          {' · Bus-Memory ✓'}
                        </span>
                      ) : null}
                    </div>
                    <div className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                      {item.name}
                    </div>
                    <div className="text-xs text-slate-600 dark:text-slate-400 mt-0.5">
                      {item.description}
                    </div>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    {isImported && (
                      <button
                        type="button"
                        onClick={() => onDeleteCatalogItem(item.id)}
                        aria-label={`${item.name} aus lokalem Katalog entfernen`}
                        className="p-1.5 text-slate-400 hover:text-rose-600 rounded border border-transparent hover:border-rose-200 dark:hover:border-rose-900"
                      >
                        <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                      </button>
                    )}
                    {targetMode === 'bind' && onBindDevice && targetDeviceId ? (() => {
                      const boundDev = project.devices.find((d) => d.id === targetDeviceId);
                      const boundPa = boundDev
                        ? formatPhysicalAddress(
                            boundDev.areaAddress,
                            boundDev.lineAddress,
                            boundDev.deviceAddress
                          )
                        : 'Gerät';
                      return (
                        <button
                          type="button"
                          onClick={() => {
                            onBindDevice(targetDeviceId, item, { replaceName: replaceBoundName });
                            onClose();
                          }}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold bg-sky-700 hover:bg-sky-800 text-white rounded-md whitespace-nowrap"
                        >
                          <Link2 className="w-3.5 h-3.5" aria-hidden="true" />
                          Mit PA {boundPa} verknüpfen
                        </button>
                      );
                    })() : (
                      <button
                        type="button"
                        onClick={() => {
                          onAddDevice(
                            item,
                            selectedArea?.address ?? 1,
                            selectedLine?.address ?? 1,
                            roomId || undefined
                          );
                          onClose();
                        }}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold bg-sky-700 hover:bg-sky-800 text-white rounded-md whitespace-nowrap"
                      >
                        <Plus className="w-3.5 h-3.5" aria-hidden="true" />
                        Einfügen
                      </button>
                    )}
                  </div>
                </div>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
};
