import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Download,
  FileSpreadsheet,
  FileUp,
  GitMerge,
  Plus,
  Trash2,
  X,
} from 'lucide-react';
import { KnxProject, KnxprojImportDiagnostics } from '../types/knx';
import {
  exportProjectToKnxprojBytes,
  parseKnxprojBuffer,
} from '../utils/knxprojParser';
import {
  MergeProjectSource,
  PaConflictStrategy,
  mergeKnxProjects,
} from '../utils/knxProjectMerge';
import {
  EXCEL_ROLE_LABELS,
  ExcelColumnRole,
  ExcelSheetKind,
  ParsedExcelResult,
  createSampleKnxExcelBytes,
  exportProjectToExcelBytes,
  parseKnxExcelBuffer,
} from '../utils/knxExcelParser';

export type ImportModalTab = 'knxproj' | 'merge' | 'excel';

interface ImportExportModalProps {
  isOpen: boolean;
  initialTab?: ImportModalTab;
  currentProject: KnxProject;
  allProjects: KnxProject[];
  initialMergeProjectIds?: string[];
  onClose: () => void;
  onImportProject: (project: KnxProject, diagnostics: KnxprojImportDiagnostics) => void;
  onApplyMergedProject: (
    project: KnxProject,
    mode: 'new' | 'replace-active',
    notice: string
  ) => void;
}

interface MergeFileEntry {
  id: string;
  label: string;
  sourceType: 'file' | 'project';
  project: KnxProject;
  targetLineOverride: string; // '' = original, otherwise 'area.line' e.g. '1.2'
}

const SHEET_KIND_LABELS: Record<ExcelSheetKind, string> = {
  combined: 'Programmierung (kombiniert)',
  groupAddresses: 'Gruppenadressen',
  devices: 'Geräte / Topologie',
  links: 'KO-Verknüpfungen',
  parameters: 'Parameter',
  ignore: 'Ignorieren',
};

const MAPPABLE_ROLES: ExcelColumnRole[] = [
  'pa',
  'deviceName',
  'manufacturer',
  'orderNumber',
  'room',
  'floor',
  'coNumber',
  'coName',
  'ga',
  'gaName',
  'dpt',
  'flags',
  'paramName',
  'paramValue',
  'paramUnit',
  'paramSection',
  'description',
];

export const ImportExportModal: React.FC<ImportExportModalProps> = ({
  isOpen,
  initialTab = 'knxproj',
  currentProject,
  allProjects,
  initialMergeProjectIds,
  onClose,
  onImportProject,
  onApplyMergedProject,
}) => {
  const [activeTab, setActiveTab] = useState<ImportModalTab>(initialTab);

  // --- Tab 1: Single .knxproj / .xml ---
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [isDragging, setIsDragging] = useState(false);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [previewResult, setPreviewResult] = useState<{
    project: KnxProject;
    diagnostics: KnxprojImportDiagnostics;
  } | null>(null);

  // --- Tab 2: Multi-Project Merge ---
  const mergeFileInputRef = useRef<HTMLInputElement>(null);
  const [mergeEntries, setMergeEntries] = useState<MergeFileEntry[]>([]);
  const [mergeError, setMergeError] = useState<string | null>(null);
  const [mergeLoading, setMergeLoading] = useState(false);
  const [paStrategy, setPaStrategy] = useState<PaConflictStrategy>('auto-reassign');
  const [mergedName, setMergedName] = useState('');
  const [mergedNumber, setMergedNumber] = useState('');
  const [selectedExistingId, setSelectedExistingId] = useState('');

  // --- Tab 3: Excel / CSV Import ---
  const excelInputRef = useRef<HTMLInputElement>(null);
  const [excelBuffer, setExcelBuffer] = useState<Uint8Array | null>(null);
  const [excelFileName, setExcelFileName] = useState('');
  const [excelProjectName, setExcelProjectName] = useState('');
  const [sheetKindOverrides, setSheetKindOverrides] = useState<Record<string, ExcelSheetKind>>({});
  const [columnOverrides, setColumnOverrides] = useState<
    Record<string, Partial<Record<ExcelColumnRole, string>>>
  >({});
  const [excelError, setExcelError] = useState<string | null>(null);
  const [expandedMappingSheet, setExpandedMappingSheet] = useState<string | null>(null);

  useEffect(() => {
    if (!isOpen) return;
    setActiveTab(initialTab);
    setError(null);
    setMergeError(null);
    setExcelError(null);
    if (initialMergeProjectIds && initialMergeProjectIds.length > 0) {
      const preselected = initialMergeProjectIds
        .map((id) => allProjects.find((p) => p.id === id))
        .filter((p): p is KnxProject => Boolean(p))
        .map((p) => ({
          id: `proj-${p.id}`,
          label: `${p.name} (${p.projectNumber})`,
          sourceType: 'project' as const,
          project: p,
          targetLineOverride: '',
        }));
      if (preselected.length > 0) {
        setMergeEntries(preselected);
        setMergedName(`${preselected[0].project.name} (Zusammengeführt)`);
        setMergedNumber(`${preselected[0].project.projectNumber}-MRG`);
      }
    }
  }, [isOpen, initialTab, initialMergeProjectIds, allProjects]);

  const parsedExcel: ParsedExcelResult | null = useMemo(() => {
    if (!excelBuffer) return null;
    try {
      return parseKnxExcelBuffer(excelBuffer, excelFileName, {
        projectName: excelProjectName || undefined,
        sheetKindOverrides,
        columnOverrides,
      });
    } catch {
      return null;
    }
  }, [excelBuffer, excelFileName, excelProjectName, sheetKindOverrides, columnOverrides]);

  const mergePreview = useMemo(() => {
    if (mergeEntries.length === 0) return null;
    try {
      const sources: MergeProjectSource[] = mergeEntries.map((entry) => {
        let targetAreaAddress: number | undefined;
        let targetLineAddress: number | undefined;
        if (entry.targetLineOverride) {
          const [a, l] = entry.targetLineOverride.split('.').map(Number);
          if (Number.isFinite(a) && Number.isFinite(l)) {
            targetAreaAddress = a;
            targetLineAddress = l;
          }
        }
        return {
          id: entry.id,
          label: entry.label,
          project: entry.project,
          targetAreaAddress,
          targetLineAddress,
        };
      });
      return mergeKnxProjects(sources, {
        mergedName: mergedName || undefined,
        mergedProjectNumber: mergedNumber || undefined,
        paConflictStrategy: paStrategy,
      });
    } catch {
      return null;
    }
  }, [mergeEntries, mergedName, mergedNumber, paStrategy]);

  if (!isOpen) return null;

  // --- Single .knxproj handlers ---
  const processFile = async (file: File) => {
    setError(null);
    setIsLoading(true);
    try {
      const buf = await file.arrayBuffer();
      const result = await parseKnxprojBuffer(buf, file.name);
      setPreviewResult(result);
    } catch (err) {
      setPreviewResult(null);
      setError(
        err instanceof Error
          ? err.message
          : 'Unbekannter Fehler beim Einlesen der KNX-Projektdatei.'
      );
    } finally {
      setIsLoading(false);
    }
  };

  const handleRoundtripTest = async () => {
    setError(null);
    setIsLoading(true);
    try {
      const bytes = await exportProjectToKnxprojBytes(currentProject);
      const result = await parseKnxprojBuffer(
        bytes,
        `${currentProject.name.replace(/\s+/g, '_')}.knxproj`
      );
      setPreviewResult(result);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Fehler beim Roundtrip-Test.');
    } finally {
      setIsLoading(false);
    }
  };

  const handleDownloadSampleKnxproj = async () => {
    const bytes = await exportProjectToKnxprojBytes(currentProject);
    const blob = new Blob([bytes.buffer as ArrayBuffer], { type: 'application/zip' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${currentProject.projectNumber || 'libreknx'}.knxproj`;
    a.click();
    URL.revokeObjectURL(url);
  };

  // --- Multi-project merge handlers ---
  const handleAddMergeFiles = async (files: FileList | File[]) => {
    setMergeError(null);
    setMergeLoading(true);
    const added: MergeFileEntry[] = [];
    const errors: string[] = [];

    for (const file of Array.from(files)) {
      try {
        const lower = file.name.toLowerCase();
        if (lower.endsWith('.xlsx') || lower.endsWith('.xls') || lower.endsWith('.csv')) {
          const buf = new Uint8Array(await file.arrayBuffer());
          const res = parseKnxExcelBuffer(buf, file.name);
          added.push({
            id: `file-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
            label: file.name,
            sourceType: 'file',
            project: res.project,
            targetLineOverride: '',
          });
        } else {
          const buf = await file.arrayBuffer();
          const res = await parseKnxprojBuffer(buf, file.name);
          added.push({
            id: `file-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
            label: `${file.name} (${res.project.name})`,
            sourceType: 'file',
            project: res.project,
            targetLineOverride: '',
          });
        }
      } catch (err) {
        errors.push(`${file.name}: ${err instanceof Error ? err.message : 'Fehler beim Lesen'}`);
      }
    }

    if (added.length > 0) {
      setMergeEntries((prev) => {
        const next = [...prev, ...added];
        if (!mergedName && next[0]) {
          setMergedName(`${next[0].project.name} (Zusammengeführt)`);
          setMergedNumber(`${next[0].project.projectNumber || 'KNX'}-MRG`);
        }
        return next;
      });
    }
    if (errors.length > 0) {
      setMergeError(errors.join(' | '));
    }
    setMergeLoading(false);
  };

  const handleAddWorkbenchProjectToMerge = (projId: string) => {
    const proj = allProjects.find((p) => p.id === projId);
    if (!proj) return;
    if (mergeEntries.some((e) => e.id === `proj-${proj.id}`)) return;
    setMergeEntries((prev) => {
      const next = [
        ...prev,
        {
          id: `proj-${proj.id}`,
          label: `${proj.name} (${proj.projectNumber})`,
          sourceType: 'project' as const,
          project: proj,
          targetLineOverride: '',
        },
      ];
      if (!mergedName && next[0]) {
        setMergedName(`${next[0].project.name} (Zusammengeführt)`);
        setMergedNumber(`${next[0].project.projectNumber || 'KNX'}-MRG`);
      }
      return next;
    });
    setSelectedExistingId('');
  };

  const handleExecuteMerge = (mode: 'new' | 'replace-active') => {
    if (!mergePreview) return;
    if (mode === 'replace-active') {
      const combined = mergeKnxProjects(
        [
          {
            id: `active-${currentProject.id}`,
            label: currentProject.name,
            project: currentProject,
          },
          ...mergeEntries
            .filter((e) => e.project.id !== currentProject.id)
            .map((e) => {
              let targetAreaAddress: number | undefined;
              let targetLineAddress: number | undefined;
              if (e.targetLineOverride) {
                const [a, l] = e.targetLineOverride.split('.').map(Number);
                if (Number.isFinite(a) && Number.isFinite(l)) {
                  targetAreaAddress = a;
                  targetLineAddress = l;
                }
              }
              return {
                id: e.id,
                label: e.label,
                project: e.project,
                targetAreaAddress,
                targetLineAddress,
              };
            }),
        ],
        {
          mergedName: currentProject.name,
          mergedProjectNumber: currentProject.projectNumber,
          paConflictStrategy: paStrategy,
        }
      );
      onApplyMergedProject(
        { ...combined.project, id: currentProject.id },
        'replace-active',
        `${mergeEntries.length} Quelle(n) in "${currentProject.name}" eingepflegt (${combined.summary.devicesTotal} Geräte, ${combined.summary.groupAddressesAdded + combined.summary.groupAddressesUnified} GAs).`
      );
    } else {
      onApplyMergedProject(
        mergePreview.project,
        'new',
        `Projekt "${mergePreview.project.name}" aus ${mergePreview.summary.sourcesMerged} Quellen zusammengeführt (${mergePreview.summary.devicesTotal} Geräte, ${mergePreview.summary.devicesReassigned} PAs angepasst).`
      );
    }
    onClose();
  };

  // --- Excel / CSV handlers ---
  const processExcelFile = async (file: File) => {
    setExcelError(null);
    try {
      const bytes = new Uint8Array(await file.arrayBuffer());
      const testParse = parseKnxExcelBuffer(bytes, file.name);
      setExcelBuffer(bytes);
      setExcelFileName(file.name);
      setExcelProjectName(testParse.project.name);
      setSheetKindOverrides({});
      setColumnOverrides({});
      setExpandedMappingSheet(testParse.sheets[0]?.sheetName ?? null);
    } catch (err) {
      setExcelBuffer(null);
      setExcelError(
        err instanceof Error ? err.message : 'Excel-/CSV-Datei konnte nicht verarbeitet werden.'
      );
    }
  };

  const handleLoadSampleExcel = () => {
    setExcelError(null);
    const bytes = createSampleKnxExcelBytes();
    const testParse = parseKnxExcelBuffer(bytes, 'KNX_Programmierung_Beispiel.xlsx');
    setExcelBuffer(bytes);
    setExcelFileName('KNX_Programmierung_Beispiel.xlsx');
    setExcelProjectName('Einfamilienhaus Excel-Import');
    setSheetKindOverrides({});
    setColumnOverrides({});
    setExpandedMappingSheet(testParse.sheets[0]?.sheetName ?? null);
  };

  const handleDownloadCurrentAsExcel = () => {
    const bytes = exportProjectToExcelBytes(currentProject);
    const blob = new Blob([bytes.buffer as ArrayBuffer], {
      type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${currentProject.projectNumber || 'libreknx'}_programmierung.xlsx`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleImportExcelResult = (mode: 'new' | 'merge-active') => {
    if (!parsedExcel) return;
    if (mode === 'new') {
      onApplyMergedProject(
        parsedExcel.project,
        'new',
        `Excel-Datei "${excelFileName}" als Projekt "${parsedExcel.project.name}" importiert (${parsedExcel.diagnostics.devicesImported} Geräte, ${parsedExcel.diagnostics.groupAddressesImported} GAs).`
      );
    } else {
      const merged = mergeKnxProjects(
        [
          {
            id: `active-${currentProject.id}`,
            label: currentProject.name,
            project: currentProject,
          },
          {
            id: `excel-${excelFileName}`,
            label: excelFileName,
            project: parsedExcel.project,
          },
        ],
        {
          mergedName: currentProject.name,
          mergedProjectNumber: currentProject.projectNumber,
          paConflictStrategy: 'auto-reassign',
        }
      );
      onApplyMergedProject(
        { ...merged.project, id: currentProject.id },
        'replace-active',
        `Excel-Daten aus "${excelFileName}" in "${currentProject.name}" übernommen (+${parsedExcel.diagnostics.devicesImported} Geräte, ${parsedExcel.diagnostics.groupAddressesImported} GAs).`
      );
    }
    onClose();
  };

  const availableProjectsToAdd = allProjects.filter(
    (p) => !mergeEntries.some((e) => e.id === `proj-${p.id}`)
  );

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="ets-import-title"
      className="fixed inset-0 z-50 bg-slate-950/60 flex items-center justify-center p-4"
    >
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg max-w-4xl w-full max-h-[92vh] flex flex-col overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-4">
          <h2 id="ets-import-title" className="text-sm font-bold text-slate-900 dark:text-slate-100">
            KNX-Projekte &amp; Excel-Programmierung importieren oder zusammenführen
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Import-Dialog schließen"
            className="p-1 text-slate-500 hover:text-slate-900 dark:hover:text-white rounded"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Mode Tabs */}
        <div
          role="tablist"
          aria-label="Import- und Merge-Modi"
          className="px-5 pt-2.5 border-b border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/40 flex flex-wrap gap-2"
        >
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'knxproj'}
            onClick={() => setActiveTab('knxproj')}
            className={`inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold border-b-2 transition-colors ${
              activeTab === 'knxproj'
                ? 'border-sky-600 text-sky-700 dark:text-sky-300'
                : 'border-transparent text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
            }`}
          >
            <FileUp className="w-3.5 h-3.5" aria-hidden="true" />
            Projekt (.knxproj / .xml)
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'merge'}
            onClick={() => setActiveTab('merge')}
            className={`inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold border-b-2 transition-colors ${
              activeTab === 'merge'
                ? 'border-sky-600 text-sky-700 dark:text-sky-300'
                : 'border-transparent text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
            }`}
          >
            <GitMerge className="w-3.5 h-3.5" aria-hidden="true" />
            Mehrere Projekte mergen
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'excel'}
            onClick={() => setActiveTab('excel')}
            className={`inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold border-b-2 transition-colors ${
              activeTab === 'excel'
                ? 'border-sky-600 text-sky-700 dark:text-sky-300'
                : 'border-transparent text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
            }`}
          >
            <FileSpreadsheet className="w-3.5 h-3.5" aria-hidden="true" />
            Excel / CSV einlesen (.xlsx)
          </button>
        </div>

        <div className="p-5 overflow-y-auto space-y-4">
          {/* TAB 1: SINGLE .KNXPROJ */}
          {activeTab === 'knxproj' && (
            <>
              <div
                onDragOver={(e) => {
                  e.preventDefault();
                  setIsDragging(true);
                }}
                onDragLeave={() => setIsDragging(false)}
                onDrop={(e) => {
                  e.preventDefault();
                  setIsDragging(false);
                  const file = e.dataTransfer.files[0];
                  if (file) processFile(file);
                }}
                className={`border-2 border-dashed rounded-lg p-6 text-center transition-colors ${
                  isDragging
                    ? 'border-sky-600 bg-sky-50 dark:bg-sky-950/40'
                    : 'border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950/40'
                }`}
              >
                <FileUp className="w-8 h-8 text-sky-700 dark:text-sky-400 mx-auto mb-2" aria-hidden="true" />
                <p className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  KNX-Projektdatei (.knxproj / .xml) hier ablegen
                </p>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-1 mb-4">
                  Liest unverschlüsselte .knxproj Archive (P-XXXX/0.xml, project.xml) sowie KNX-XML-Exporte direkt lokal im Browser.
                </p>
                <input
                  ref={fileInputRef}
                  type="file"
                  accept=".knxproj,.xml,.zip"
                  className="hidden"
                  onChange={(e) => {
                    const file = e.target.files?.[0];
                    if (file) processFile(file);
                  }}
                />
                <div className="flex flex-wrap items-center justify-center gap-2">
                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    className="px-4 py-2 text-xs font-semibold bg-sky-700 hover:bg-sky-800 text-white rounded-md transition-colors"
                  >
                    Datei auswählen (.knxproj)
                  </button>
                  <button
                    type="button"
                    onClick={handleRoundtripTest}
                    className="px-3.5 py-2 text-xs font-medium bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 rounded-md"
                  >
                    .knxproj Roundtrip testen
                  </button>
                  <button
                    type="button"
                    onClick={handleDownloadSampleKnxproj}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 rounded-md"
                  >
                    <Download className="w-3.5 h-3.5" aria-hidden="true" />
                    Beispiel-.knxproj laden
                  </button>
                </div>
              </div>

              {isLoading && (
                <p className="text-xs text-slate-600 dark:text-slate-300 text-center py-2">
                  Entpacke ZIP-Archiv und analysiere KNX-XML-Struktur...
                </p>
              )}

              {error && (
                <div className="p-3.5 bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-900 rounded-md flex items-start gap-2.5 text-xs text-rose-800 dark:text-rose-200">
                  <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
                  <div>{error}</div>
                </div>
              )}

              {previewResult && (
                <div className="bg-slate-50 dark:bg-slate-950/60 border border-slate-200 dark:border-slate-800 rounded-lg p-4 space-y-3">
                  <div className="flex items-center gap-2 text-xs font-semibold text-emerald-700 dark:text-emerald-400">
                    <CheckCircle2 className="w-4 h-4 shrink-0" aria-hidden="true" />
                    <span>KNX-Projekt erfolgreich analysiert: {previewResult.project.name}</span>
                  </div>

                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
                    <div>
                      <div className="text-slate-500 dark:text-slate-400">Format</div>
                      <div className="font-semibold text-slate-900 dark:text-slate-100">
                        {previewResult.diagnostics.etsSchemaVersion}
                      </div>
                    </div>
                    <div>
                      <div className="text-slate-500 dark:text-slate-400">Geräte</div>
                      <div className="font-mono font-semibold tabular-nums">
                        {previewResult.diagnostics.devicesImported}
                      </div>
                    </div>
                    <div>
                      <div className="text-slate-500 dark:text-slate-400">Gruppenadressen</div>
                      <div className="font-mono font-semibold tabular-nums">
                        {previewResult.diagnostics.groupAddressesImported}
                      </div>
                    </div>
                    <div>
                      <div className="text-slate-500 dark:text-slate-400">KO-Verknüpfungen</div>
                      <div className="font-mono font-semibold tabular-nums">
                        {previewResult.diagnostics.linksImported}
                      </div>
                    </div>
                  </div>

                  <div className="text-[11px] font-mono text-slate-500 dark:text-slate-400">
                    Enthaltene XML-Dateien: {previewResult.diagnostics.xmlFilesFound.join(', ')}
                  </div>

                  <div className="flex justify-end gap-2 pt-2">
                    <button
                      type="button"
                      onClick={() => {
                        onImportProject(previewResult.project, previewResult.diagnostics);
                        onClose();
                      }}
                      className="px-4 py-2 text-xs font-semibold bg-emerald-700 hover:bg-emerald-800 text-white rounded-md"
                    >
                      Projekt in Workbench übernehmen
                    </button>
                  </div>
                </div>
              )}
            </>
          )}

          {/* TAB 2: MERGE MULTIPLE PROJECTS */}
          {activeTab === 'merge' && (
            <div className="space-y-4">
              <div className="border border-slate-200 dark:border-slate-800 rounded-lg p-4 bg-slate-50/70 dark:bg-slate-950/40 space-y-3">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <h3 className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                      Mehrere Teilprojekte zusammenführen (z. B. aus Demo- oder Teil-Dateien)
                    </h3>
                    <p className="text-xs text-slate-600 dark:text-slate-400 mt-0.5">
                      Fügt mehrere .knxproj-, .xml- oder Excel-Dateien sowie offene Projekte zusammen, vereinheitlicht Gruppenadressen und löst PA-Kollisionen automatisch auf.
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <input
                      ref={mergeFileInputRef}
                      type="file"
                      multiple
                      accept=".knxproj,.xml,.zip,.xlsx,.xls,.csv"
                      className="hidden"
                      onChange={(e) => {
                        if (e.target.files && e.target.files.length > 0) {
                          handleAddMergeFiles(e.target.files);
                          e.target.value = '';
                        }
                      }}
                    />
                    <button
                      type="button"
                      onClick={() => mergeFileInputRef.current?.click()}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold bg-sky-700 hover:bg-sky-800 text-white rounded-md"
                    >
                      <Plus className="w-3.5 h-3.5" aria-hidden="true" />
                      Dateien hinzufügen (.knxproj / .xlsx)
                    </button>
                  </div>
                </div>

                {availableProjectsToAdd.length > 0 && (
                  <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-slate-200 dark:border-slate-800">
                    <label
                      htmlFor="merge-add-existing-select"
                      className="text-xs text-slate-600 dark:text-slate-400"
                    >
                      Projekt aus Workbench hinzufügen:
                    </label>
                    <select
                      id="merge-add-existing-select"
                      value={selectedExistingId}
                      onChange={(e) => setSelectedExistingId(e.target.value)}
                      className="px-2.5 py-1.5 text-xs bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-md"
                    >
                      <option value="">Projekt auswählen...</option>
                      {availableProjectsToAdd.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.name} ({p.projectNumber} · {p.devices.length} Geräte)
                        </option>
                      ))}
                    </select>
                    <button
                      type="button"
                      disabled={!selectedExistingId}
                      onClick={() => handleAddWorkbenchProjectToMerge(selectedExistingId)}
                      className="px-3 py-1.5 text-xs font-medium bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-md hover:bg-slate-100 disabled:opacity-50"
                    >
                      Hinzufügen
                    </button>
                  </div>
                )}
              </div>

              {mergeLoading && (
                <p className="text-xs text-slate-600 dark:text-slate-300">
                  Lese ausgewählte Projektdateien ein...
                </p>
              )}

              {mergeError && (
                <div className="p-3 bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-900 rounded-md flex items-start gap-2 text-xs text-rose-800 dark:text-rose-200">
                  <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
                  <div>{mergeError}</div>
                </div>
              )}

              {/* Source list */}
              {mergeEntries.length > 0 ? (
                <div className="border border-slate-200 dark:border-slate-800 rounded-lg overflow-hidden">
                  <table className="w-full text-left border-collapse text-xs">
                    <thead>
                      <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/40 text-slate-500 dark:text-slate-400 font-medium">
                        <th className="py-2 px-3">Quelle</th>
                        <th className="py-2 px-3 text-right">Geräte</th>
                        <th className="py-2 px-3 text-right">GAs</th>
                        <th className="py-2 px-3">Ziel-Linie (optional)</th>
                        <th className="py-2 px-3 text-right">Entfernen</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                      {mergeEntries.map((entry) => (
                        <tr key={entry.id}>
                          <td className="py-2 px-3 font-medium text-slate-900 dark:text-slate-100">
                            {entry.label}
                          </td>
                          <td className="py-2 px-3 text-right font-mono tabular-nums">
                            {entry.project.devices.length}
                          </td>
                          <td className="py-2 px-3 text-right font-mono tabular-nums">
                            {entry.project.groupAddresses.length}
                          </td>
                          <td className="py-2 px-3">
                            <select
                              aria-label={`Ziel-Linie für ${entry.label}`}
                              value={entry.targetLineOverride}
                              onChange={(e) =>
                                setMergeEntries((prev) =>
                                  prev.map((item) =>
                                    item.id === entry.id
                                      ? { ...item, targetLineOverride: e.target.value }
                                      : item
                                  )
                                )
                              }
                              className="px-2 py-1 text-xs bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded"
                            >
                              <option value="">Original-Linie beibehalten</option>
                              <option value="1.1">Linie 1.1 (EG / Hauptlinie)</option>
                              <option value="1.2">Linie 1.2 (OG / Erweiterung)</option>
                              <option value="1.3">Linie 1.3 (Außen / Nebengebäude)</option>
                              <option value="1.4">Linie 1.4</option>
                              <option value="2.1">Bereich 2 · Linie 2.1</option>
                            </select>
                          </td>
                          <td className="py-2 px-3 text-right">
                            <button
                              type="button"
                              aria-label={`${entry.label} entfernen`}
                              onClick={() =>
                                setMergeEntries((prev) => prev.filter((item) => item.id !== entry.id))
                              }
                              className="p-1 text-slate-400 hover:text-rose-600 rounded"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : (
                <div className="border border-dashed border-slate-300 dark:border-slate-700 rounded-lg p-6 text-center text-xs text-slate-500 dark:text-slate-400">
                  Noch keine Teilprojekte ausgewählt. Füge oben mindestens 2 Dateien oder Workbench-Projekte hinzu.
                </div>
              )}

              {/* Conflict settings & target metadata */}
              {mergeEntries.length > 0 && (
                <div className="grid grid-cols-1 md:grid-cols-3 gap-3 bg-slate-50 dark:bg-slate-950/40 border border-slate-200 dark:border-slate-800 rounded-lg p-3.5">
                  <div>
                    <label
                      htmlFor="merge-pa-strategy"
                      className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1"
                    >
                      Bei PA-Kollision (z. B. 2× PA 1.1.1)
                    </label>
                    <select
                      id="merge-pa-strategy"
                      value={paStrategy}
                      onChange={(e) => setPaStrategy(e.target.value as PaConflictStrategy)}
                      className="w-full px-2.5 py-1.5 text-xs bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-md"
                    >
                      <option value="auto-reassign">Nächste freie PA zuweisen (empfohlen)</option>
                      <option value="keep-existing">Duplikat überspringen (Erstes behalten)</option>
                      <option value="replace-existing">Späteres Gerät überschreibt erstes</option>
                    </select>
                  </div>
                  <div>
                    <label
                      htmlFor="merge-project-name"
                      className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1"
                    >
                      Name des Gesamtprojekts
                    </label>
                    <input
                      id="merge-project-name"
                      type="text"
                      value={mergedName}
                      onChange={(e) => setMergedName(e.target.value)}
                      placeholder="Gesamtprojekt Haus"
                      className="w-full px-2.5 py-1.5 text-xs bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-md"
                    />
                  </div>
                  <div>
                    <label
                      htmlFor="merge-project-num"
                      className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1"
                    >
                      Projektnummer
                    </label>
                    <input
                      id="merge-project-num"
                      type="text"
                      value={mergedNumber}
                      onChange={(e) => setMergedNumber(e.target.value)}
                      placeholder="KNX-GESAMT"
                      className="w-full px-2.5 py-1.5 text-xs font-mono bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-md"
                    />
                  </div>
                </div>
              )}

              {/* Live Merge Preview */}
              {mergePreview && (
                <div className="border border-slate-200 dark:border-slate-800 rounded-lg p-4 space-y-3 bg-white dark:bg-slate-900">
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                    <span className="font-semibold text-emerald-700 dark:text-emerald-400 inline-flex items-center gap-1.5">
                      <CheckCircle2 className="w-4 h-4" aria-hidden="true" />
                      Merge-Vorschau bereit
                    </span>
                    <span className="text-slate-600 dark:text-slate-400 tabular-nums">
                      {mergePreview.summary.devicesTotal} Geräte ·{' '}
                      {mergePreview.project.groupAddresses.length} GAs (
                      {mergePreview.summary.groupAddressesUnified} vereinheitlicht) ·{' '}
                      {mergePreview.summary.linksPreserved} KO-Verknüpfungen
                    </span>
                  </div>

                  {mergePreview.summary.reassignedDetails.length > 0 && (
                    <div className="text-xs bg-amber-50/70 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-900 rounded-md p-2.5 space-y-1">
                      <div className="font-semibold text-amber-900 dark:text-amber-200">
                        Automatisch angepasste Physikalische Adressen ({mergePreview.summary.reassignedDetails.length}):
                      </div>
                      <ul className="space-y-0.5 text-[11px] font-mono text-amber-900 dark:text-amber-300 max-h-28 overflow-y-auto">
                        {mergePreview.summary.reassignedDetails.map((d, i) => (
                          <li key={i}>
                            {d.deviceName}: PA {d.fromPa} → PA {d.toPa} ({d.sourceLabel})
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}

                  <div className="flex flex-wrap justify-end gap-2 pt-1">
                    <button
                      type="button"
                      onClick={() => handleExecuteMerge('replace-active')}
                      className="px-3.5 py-2 text-xs font-medium bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-100 rounded-md"
                    >
                      In aktives Projekt „{currentProject.name}“ mergen
                    </button>
                    <button
                      type="button"
                      onClick={() => handleExecuteMerge('new')}
                      className="px-4 py-2 text-xs font-semibold bg-emerald-700 hover:bg-emerald-800 text-white rounded-md"
                    >
                      Zusammengeführtes Projekt erstellen
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}

          {/* TAB 3: EXCEL / CSV IMPORT */}
          {activeTab === 'excel' && (
            <div className="space-y-4">
              <div className="border-2 border-dashed border-slate-300 dark:border-slate-700 rounded-lg p-5 text-center bg-slate-50 dark:bg-slate-950/40">
                <FileSpreadsheet
                  className="w-8 h-8 text-emerald-700 dark:text-emerald-400 mx-auto mb-2"
                  aria-hidden="true"
                />
                <p className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  Excel- oder CSV-Tabelle mit KNX-Programmierung einlesen
                </p>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-1 mb-4 max-w-xl mx-auto">
                  Erkennt automatisch Spalten für PA (1.1.4), Geräte, Räume, Gruppenadressen (1/0/1), DPTs, KO-Kanäle, Flags und Parameter — auch über mehrere Tabellenblätter.
                </p>
                <input
                  ref={excelInputRef}
                  type="file"
                  accept=".xlsx,.xls,.xlsm,.ods,.csv,.tsv"
                  className="hidden"
                  onChange={(e) => {
                    const file = e.target.files?.[0];
                    if (file) processExcelFile(file);
                    e.target.value = '';
                  }}
                />
                <div className="flex flex-wrap items-center justify-center gap-2">
                  <button
                    type="button"
                    onClick={() => excelInputRef.current?.click()}
                    className="px-4 py-2 text-xs font-semibold bg-sky-700 hover:bg-sky-800 text-white rounded-md"
                  >
                    Excel / CSV auswählen (.xlsx)
                  </button>
                  <button
                    type="button"
                    onClick={handleLoadSampleExcel}
                    className="px-3.5 py-2 text-xs font-medium bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 rounded-md"
                  >
                    Beispiel-Excel testen
                  </button>
                  <button
                    type="button"
                    onClick={handleDownloadCurrentAsExcel}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 rounded-md"
                  >
                    <Download className="w-3.5 h-3.5" aria-hidden="true" />
                    Vorlage / Projekt als .xlsx laden
                  </button>
                </div>
              </div>

              {excelError && (
                <div className="p-3 bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-900 rounded-md flex items-start gap-2 text-xs text-rose-800 dark:text-rose-200">
                  <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
                  <div>{excelError}</div>
                </div>
              )}

              {parsedExcel && (
                <div className="border border-slate-200 dark:border-slate-800 rounded-lg p-4 space-y-4 bg-white dark:bg-slate-900">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="flex items-center gap-2 text-xs font-semibold text-emerald-700 dark:text-emerald-400">
                      <CheckCircle2 className="w-4 h-4 shrink-0" aria-hidden="true" />
                      <span>
                        {excelFileName} · {parsedExcel.diagnostics.sheetsRead} Tabellenblatt/-blätter erkannt
                      </span>
                    </div>
                    <div className="text-xs text-slate-600 dark:text-slate-300 tabular-nums">
                      {parsedExcel.diagnostics.devicesImported} Geräte ·{' '}
                      {parsedExcel.diagnostics.groupAddressesImported} GAs ·{' '}
                      {parsedExcel.diagnostics.linksImported} KO-Links ·{' '}
                      {parsedExcel.diagnostics.parametersImported} Parameter
                    </div>
                  </div>

                  <div>
                    <label
                      htmlFor="excel-project-name"
                      className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1"
                    >
                      Projektname für neuen Import
                    </label>
                    <input
                      id="excel-project-name"
                      type="text"
                      value={excelProjectName}
                      onChange={(e) => setExcelProjectName(e.target.value)}
                      className="w-full sm:w-80 px-2.5 py-1.5 text-xs bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded-md"
                    />
                  </div>

                  {/* Sheet list + Column Mapping */}
                  <div className="space-y-2.5">
                    {parsedExcel.sheets.map((sheet) => {
                      const isExpanded = expandedMappingSheet === sheet.sheetName;
                      return (
                        <div
                          key={sheet.sheetName}
                          className="border border-slate-200 dark:border-slate-800 rounded-md overflow-hidden"
                        >
                          <div className="px-3 py-2 bg-slate-50 dark:bg-slate-950/40 flex flex-wrap items-center justify-between gap-2 text-xs">
                            <div className="flex items-center gap-2 min-w-0">
                              <span className="font-semibold text-slate-900 dark:text-slate-100">
                                Blatt: {sheet.sheetName}
                              </span>
                              <span className="text-slate-500 dark:text-slate-400 tabular-nums">
                                ({sheet.rowCount} Zeilen)
                              </span>
                            </div>
                            <div className="flex items-center gap-2">
                              <select
                                aria-label={`Typ für Tabellenblatt ${sheet.sheetName}`}
                                value={sheet.kind}
                                onChange={(e) =>
                                  setSheetKindOverrides((prev) => ({
                                    ...prev,
                                    [sheet.sheetName]: e.target.value as ExcelSheetKind,
                                  }))
                                }
                                className="px-2 py-1 text-xs bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded"
                              >
                                {(Object.keys(SHEET_KIND_LABELS) as ExcelSheetKind[]).map((k) => (
                                  <option key={k} value={k}>
                                    {SHEET_KIND_LABELS[k]}
                                  </option>
                                ))}
                              </select>
                              <button
                                type="button"
                                onClick={() =>
                                  setExpandedMappingSheet(isExpanded ? null : sheet.sheetName)
                                }
                                className="text-xs font-medium text-sky-700 dark:text-sky-400 hover:underline whitespace-nowrap"
                              >
                                {isExpanded ? 'Spalten ausblenden' : 'Spalten zuordnen'}
                              </button>
                            </div>
                          </div>

                          {isExpanded && (
                            <div className="p-3 space-y-3 border-t border-slate-200 dark:border-slate-800">
                              <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-2">
                                {MAPPABLE_ROLES.map((role) => (
                                  <div key={role}>
                                    <label
                                      htmlFor={`map-${sheet.sheetName}-${role}`}
                                      className="block text-[11px] text-slate-500 dark:text-slate-400 mb-0.5 truncate"
                                    >
                                      {EXCEL_ROLE_LABELS[role]}
                                    </label>
                                    <select
                                      id={`map-${sheet.sheetName}-${role}`}
                                      value={sheet.columnMap[role] ?? ''}
                                      onChange={(e) =>
                                        setColumnOverrides((prev) => ({
                                          ...prev,
                                          [sheet.sheetName]: {
                                            ...(prev[sheet.sheetName] ?? {}),
                                            [role]: e.target.value,
                                          },
                                        }))
                                      }
                                      className="w-full px-2 py-1 text-[11px] bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded"
                                    >
                                      <option value="">— nicht zugeordnet —</option>
                                      {sheet.headers.map((h) => (
                                        <option key={h} value={h}>
                                          {h}
                                        </option>
                                      ))}
                                    </select>
                                  </div>
                                ))}
                              </div>

                              {sheet.sampleRows.length > 0 && (
                                <div className="overflow-x-auto border border-slate-200 dark:border-slate-800 rounded">
                                  <table className="w-full text-left border-collapse text-[11px]">
                                    <thead>
                                      <tr className="bg-slate-50 dark:bg-slate-950/60 border-b border-slate-200 dark:border-slate-800 text-slate-500">
                                        {sheet.headers.slice(0, 8).map((h) => (
                                          <th key={h} className="py-1.5 px-2 font-medium truncate max-w-[140px]">
                                            {h}
                                          </th>
                                        ))}
                                      </tr>
                                    </thead>
                                    <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                                      {sheet.sampleRows.slice(0, 3).map((row, rIdx) => (
                                        <tr key={rIdx}>
                                          {sheet.headers.slice(0, 8).map((h) => (
                                            <td
                                              key={h}
                                              className="py-1 px-2 text-slate-700 dark:text-slate-300 truncate max-w-[140px]"
                                            >
                                              {row[h] || '—'}
                                            </td>
                                          ))}
                                        </tr>
                                      ))}
                                    </tbody>
                                  </table>
                                </div>
                              )}
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>

                  {parsedExcel.diagnostics.warnings.length > 0 && (
                    <div className="p-2.5 bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-900 rounded text-xs text-amber-900 dark:text-amber-200">
                      {parsedExcel.diagnostics.warnings.join(' ')}
                    </div>
                  )}

                  <div className="flex flex-wrap justify-end gap-2 pt-1">
                    <button
                      type="button"
                      onClick={() => handleImportExcelResult('merge-active')}
                      className="px-3.5 py-2 text-xs font-medium bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-100 rounded-md"
                    >
                      In aktives Projekt „{currentProject.name}“ einpflegen
                    </button>
                    <button
                      type="button"
                      onClick={() => handleImportExcelResult('new')}
                      className="px-4 py-2 text-xs font-semibold bg-emerald-700 hover:bg-emerald-800 text-white rounded-md"
                    >
                      Als neues Projekt übernehmen
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
