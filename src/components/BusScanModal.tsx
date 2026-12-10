import React, { useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Cpu,
  Download,
  FolderPlus,
  GitMerge,
  Network,
  Radio,
  Search,
  Square,
  X,
  XCircle,
} from 'lucide-react';
import type {
  CatalogItem,
  KnxBusDeviceInfo,
  KnxDevice,
  KnxProject,
} from '../types/knx';
import {
  BusMergeAction,
  BusScanMergeDecision,
  ExtendedBusDeviceInfo,
  computeBusScanDeviations,
} from '../core/busScanMerge';
import {
  buildProjectDeviceFromBusInfo,
  reconcileScannedBusDevice,
} from '../utils/knxManufacturers';
import {
  BusConnectionInfo,
  BusScanProgress,
  RuntimeEnvironment,
  readAllBusDevicesAndParameters,
  recoverBusLine,
  scanBusLine,
  scanBusProgrammingMode,
} from '../utils/knxTransportBridge';

interface BusScanModalProps {
  isOpen: boolean;
  onClose: () => void;
  project: KnxProject;
  customCatalog?: CatalogItem[];
  runtimeEnv: RuntimeEnvironment;
  busStatus: BusConnectionInfo;
  onOpenIpInterface: () => void;
  onImportScannedDevices: (devices: KnxDevice[]) => void;
  onRecoverIntoProject?: (entries: KnxBusDeviceInfo[]) => void;
  onApplyBusScanMerge?: (decisions: BusScanMergeDecision[], summaryLabel: string) => void;
  onCreateRecoveredProject?: (entries: KnxBusDeviceInfo[], projectName?: string) => void;
}

export const BusScanModal: React.FC<BusScanModalProps> = ({
  isOpen,
  onClose,
  project,
  customCatalog = [],
  runtimeEnv,
  busStatus,
  onOpenIpInterface,
  onImportScannedDevices,
  onRecoverIntoProject,
  onApplyBusScanMerge,
  onCreateRecoveredProject,
}) => {
  const defaultLine = project.lines.find((l) => l.address > 0) ?? project.lines[0];
  const defaultArea = project.areas.find((a) => a.id === defaultLine?.areaId) ?? project.areas[0];

  const [area, setArea] = useState<number>(defaultArea?.address ?? 1);
  const [line, setLine] = useState<number>(defaultLine?.address ?? 1);
  const [startDevice, setStartDevice] = useState<number>(0);
  const [endDevice, setEndDevice] = useState<number>(31);
  const [recoveryMode, setRecoveryMode] = useState<boolean>(true);
  const [isScanning, setIsScanning] = useState(false);
  const [scanProgress, setScanProgress] = useState<BusScanProgress | null>(null);
  const [scanAborted, setScanAborted] = useState(false);
  const [rawBusDevices, setRawBusDevices] = useState<ExtendedBusDeviceInfo[] | null>(null);
  const [progModePas, setProgModePas] = useState<string[] | null>(null);
  const [mergeActions, setMergeActions] = useState<Record<string, BusMergeAction>>({});
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const scanAbortRef = useRef<AbortController | null>(null);

  const isBusLive =
    (runtimeEnv === 'home-assistant' || runtimeEnv === 'standalone-server') &&
    busStatus.connected;

  const deviationAnalysis = useMemo(() => {
    if (!rawBusDevices) return null;
    return computeBusScanDeviations(rawBusDevices, project);
  }, [rawBusDevices, project]);

  if (!isOpen) return null;

  const rangeCount = endDevice - startDevice + 1;
  const rangeInvalid = endDevice < startDevice || rangeCount < 1 || rangeCount > 256;

  const handleAbortScan = () => {
    scanAbortRef.current?.abort();
  };

  const applyDefaultMergeActions = (devices: ExtendedBusDeviceInfo[]) => {
    const analysis = computeBusScanDeviations(devices, project);
    const nextActions: Record<string, BusMergeAction> = {};
    for (const r of analysis.reports) {
      nextActions[r.physicalAddress] = r.defaultAction;
    }
    setMergeActions(nextActions);
  };

  const handleStartLineScan = async (e: React.FormEvent) => {
    e.preventDefault();
    if (rangeInvalid) {
      setErrorMsg('Bitte einen gültigen Adressbereich zwischen 0 und 255 wählen.');
      return;
    }
    const controller = new AbortController();
    scanAbortRef.current = controller;
    setIsScanning(true);
    setScanAborted(false);
    setScanProgress({
      scanned: 0,
      total: rangeCount,
      found: 0,
      currentRange: `${area}.${line}.${startDevice}–${Math.min(endDevice, startDevice + 11)}`,
    });
    setErrorMsg(null);
    try {
      const opts = {
        area,
        line,
        startDevice,
        endDevice,
        chunkSize: 12,
        signal: controller.signal,
        onProgress: (progress: BusScanProgress, devicesSoFar: KnxBusDeviceInfo[]) => {
          setScanProgress(progress);
          if (devicesSoFar.length > 0) {
            setRawBusDevices(devicesSoFar);
          }
        },
      };
      const rawDevices = recoveryMode
        ? await recoverBusLine(runtimeEnv, opts)
        : await scanBusLine(runtimeEnv, opts);
      setRawBusDevices(rawDevices);
      setScanAborted(controller.signal.aborted);
      applyDefaultMergeActions(rawDevices);
    } catch (err) {
      if (controller.signal.aborted || (err instanceof Error && err.name === 'AbortError')) {
        setScanAborted(true);
      } else {
        setErrorMsg(err instanceof Error ? err.message : 'Bus-Scan fehlgeschlagen.');
      }
    } finally {
      scanAbortRef.current = null;
      setIsScanning(false);
    }
  };

  const handleReadAllBusAndParams = async () => {
    const controller = new AbortController();
    scanAbortRef.current = controller;
    setIsScanning(true);
    setScanAborted(false);
    setScanProgress({
      scanned: 0,
      total: 64,
      found: 0,
      currentRange: 'Alle Linien & Parameter…',
    });
    setErrorMsg(null);
    try {
      const extended = await readAllBusDevicesAndParameters(runtimeEnv, project, customCatalog, {
        signal: controller.signal,
        onProgress: (p) => {
          setScanProgress({
            scanned: p.scanned,
            total: p.total,
            found: p.found,
            currentRange: `Linie ${p.lineLabel}`,
          });
        },
      });
      setRawBusDevices(extended);
      setRecoveryMode(true);
      applyDefaultMergeActions(extended);
    } catch (err) {
      if (controller.signal.aborted || (err instanceof Error && err.name === 'AbortError')) {
        setScanAborted(true);
      } else {
        setErrorMsg(err instanceof Error ? err.message : 'Bus-Auslesen fehlgeschlagen.');
      }
    } finally {
      scanAbortRef.current = null;
      setIsScanning(false);
    }
  };

  const handleProgScan = async () => {
    setIsScanning(true);
    setErrorMsg(null);
    try {
      const addrs = await scanBusProgrammingMode(runtimeEnv, 1800);
      setProgModePas(addrs);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Programmiermodus-Scan fehlgeschlagen.');
    } finally {
      setIsScanning(false);
    }
  };

  const reports = deviationAnalysis?.reports ?? [];
  const rawByPa = new Map((rawBusDevices ?? []).map((d) => [d.physicalAddress, d]));
  const activeMergeDecisions: BusScanMergeDecision[] = reports
    .map((r) => ({
      info: rawByPa.get(r.physicalAddress)!,
      action: mergeActions[r.physicalAddress] ?? r.defaultAction,
    }))
    .filter((d) => Boolean(d.info) && d.action !== 'skip');

  const handleExecuteMerge = () => {
    if (activeMergeDecisions.length === 0) return;
    if (onApplyBusScanMerge) {
      onApplyBusScanMerge(
        activeMergeDecisions,
        `Bus-Scan Merge (${activeMergeDecisions.length} Gerät(e))`
      );
      onClose();
      return;
    }
    if (onRecoverIntoProject) {
      onRecoverIntoProject(activeMergeDecisions.map((d) => d.info));
      onClose();
      return;
    }
    const devices = activeMergeDecisions
      .filter((d) => d.action === 'add-new')
      .map((d) => buildProjectDeviceFromBusInfo(reconcileScannedBusDevice(d.info, project)));
    if (devices.length > 0) {
      onImportScannedDevices(devices);
    }
    onClose();
  };

  const handleCreateNewRecovered = () => {
    const chosen = activeMergeDecisions.length > 0
      ? activeMergeDecisions.map((d) => d.info)
      : (rawBusDevices ?? []).filter((d) => d.reachable);
    if (chosen.length === 0 || !onCreateRecoveredProject) return;
    onCreateRecoveredProject(chosen, `Bus-Recovery Linie ${area}.${line}`);
    onClose();
  };

  const renderLoadState = (val?: number) => {
    if (val === undefined) return '—';
    if (val === 2) return 'Geladen';
    if (val === 1) return 'Lädt';
    if (val === 0) return 'Unloaded';
    return `State ${val}`;
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 backdrop-blur-xs p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="knx-bus-scan-title"
    >
      <div className="w-full max-w-6xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl shadow-2xl overflow-hidden flex flex-col max-h-[92vh]">
        {/* Header */}
        <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <div className="p-2 rounded-lg bg-sky-50 dark:bg-sky-950/60 text-sky-700 dark:text-sky-300 shrink-0">
              <Search className="w-5 h-5" aria-hidden="true" />
            </div>
            <div className="min-w-0">
              <h2
                id="knx-bus-scan-title"
                className="text-base font-semibold text-slate-900 dark:text-slate-100 truncate"
              >
                KNX Bus-Scan, Abweichungs-Check &amp; Merge
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400 truncate">
                Vergleicht erkannte Busteilnehmer, GAs und Parameter direkt mit dem Projekt vor der Übernahme
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Bus-Scan schließen"
            className="p-1.5 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 rounded-md"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Body */}
        <div className="p-5 overflow-y-auto space-y-4">
          {/* Gateway Connection Banner */}
          <div
            className={`p-3 rounded-lg border flex flex-wrap items-center justify-between gap-3 ${
              isBusLive
                ? 'bg-emerald-50/70 dark:bg-emerald-950/30 border-emerald-200 dark:border-emerald-800'
                : 'bg-amber-50/80 dark:bg-amber-950/30 border-amber-200 dark:border-amber-800'
            }`}
          >
            <div className="flex items-center gap-2.5 min-w-0">
              <Network
                className={`w-4 h-4 shrink-0 ${
                  isBusLive
                    ? 'text-emerald-700 dark:text-emerald-400'
                    : 'text-amber-700 dark:text-amber-400'
                }`}
                aria-hidden="true"
              />
              <div className="text-xs">
                <div className="font-semibold text-slate-900 dark:text-slate-100">
                  {busStatus.label}
                </div>
                <div className="text-slate-600 dark:text-slate-300">
                  {isBusLive
                    ? runtimeEnv === 'home-assistant'
                      ? 'Scan läuft direkt über Home Assistant KNX (xknx).'
                      : 'Scan nutzt direkte Punkt-zu-Punkt cEMI-Management-Abfragen (inkl. Virtueller Test-Bus).'
                    : 'Kein aktives KNX-Gateway verbunden. Verbinde ein IP-Interface oder aktiviere den Virtuellen Test-Bus.'}
                </div>
              </div>
            </div>
            {runtimeEnv !== 'home-assistant' && (
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onOpenIpInterface();
                }}
                className="px-3 py-1.5 text-xs font-medium bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-md hover:bg-slate-50 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-200 whitespace-nowrap"
              >
                IP-Interface / Test-Bus einstellen
              </button>
            )}
          </div>

          {/* Range & Recovery Form */}
          <form
            onSubmit={handleStartLineScan}
            className="p-4 rounded-lg bg-slate-50 dark:bg-slate-950/40 border border-slate-200 dark:border-slate-800 space-y-3"
          >
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
              <div>
                <label htmlFor="scan-area" className="block text-[11px] font-medium text-slate-500 mb-1">
                  Bereich (0–15)
                </label>
                <input
                  id="scan-area"
                  type="number"
                  min={0}
                  max={15}
                  value={area}
                  onChange={(e) => setArea(Math.max(0, Math.min(15, Number(e.target.value) || 0)))}
                  className="w-full px-2.5 py-1.5 text-xs font-mono bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded"
                />
              </div>
              <div>
                <label htmlFor="scan-line" className="block text-[11px] font-medium text-slate-500 mb-1">
                  Linie (0–15)
                </label>
                <input
                  id="scan-line"
                  type="number"
                  min={0}
                  max={15}
                  value={line}
                  onChange={(e) => setLine(Math.max(0, Math.min(15, Number(e.target.value) || 0)))}
                  className="w-full px-2.5 py-1.5 text-xs font-mono bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded"
                />
              </div>
              <div>
                <label htmlFor="scan-start-dev" className="block text-[11px] font-medium text-slate-500 mb-1">
                  Start-PA (0–255)
                </label>
                <input
                  id="scan-start-dev"
                  type="number"
                  min={0}
                  max={255}
                  value={startDevice}
                  onChange={(e) => setStartDevice(Math.max(0, Math.min(255, Number(e.target.value) || 0)))}
                  className="w-full px-2.5 py-1.5 text-xs font-mono bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded"
                />
              </div>
              <div>
                <label htmlFor="scan-end-dev" className="block text-[11px] font-medium text-slate-500 mb-1">
                  End-PA (0–255)
                </label>
                <input
                  id="scan-end-dev"
                  type="number"
                  min={0}
                  max={255}
                  value={endDevice}
                  onChange={(e) => setEndDevice(Math.max(0, Math.min(255, Number(e.target.value) || 0)))}
                  className="w-full px-2.5 py-1.5 text-xs font-mono bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded"
                />
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
              <div className="space-y-1">
                <label className="inline-flex items-center gap-2 text-xs text-slate-700 dark:text-slate-300 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={recoveryMode}
                    onChange={(e) => setRecoveryMode(e.target.checked)}
                    className="rounded border-slate-300 text-sky-700 focus:ring-sky-600"
                  />
                  <span className="font-medium">
                    Tiefe Bus-Recovery (Adress-/Assoziationstabellen &amp; OpenKNX OFM auslesen)
                  </span>
                </label>
                <div className="text-[11px] text-slate-500 dark:text-slate-400 font-mono tabular-nums">
                  Zielbereich: {area}.{line}.{startDevice} – {area}.{line}.{endDevice} (
                  {Math.max(0, rangeCount)} Adressen · 12er-Blöcke)
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  disabled={!isBusLive || isScanning}
                  onClick={handleProgScan}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-50 text-slate-800 dark:text-slate-200 rounded-md whitespace-nowrap"
                >
                  <Radio className="w-3.5 h-3.5 text-rose-600" aria-hidden="true" />
                  Programmier-LED prüfen
                </button>
                <button
                  type="button"
                  disabled={!isBusLive || isScanning}
                  onClick={handleReadAllBusAndParams}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-white dark:bg-slate-900 border border-emerald-300 dark:border-emerald-800 hover:bg-emerald-50 dark:hover:bg-emerald-950/30 disabled:opacity-50 text-emerald-800 dark:text-emerald-300 rounded-md whitespace-nowrap"
                >
                  <Download className="w-3.5 h-3.5" aria-hidden="true" />
                  Kompletten Bus &amp; Parameter auslesen
                </button>
                {isScanning ? (
                  <button
                    type="button"
                    onClick={handleAbortScan}
                    className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold bg-rose-700 hover:bg-rose-800 text-white rounded-md whitespace-nowrap"
                  >
                    <Square className="w-3 h-3 fill-current" aria-hidden="true" />
                    Scan abbrechen
                  </button>
                ) : (
                  <button
                    type="submit"
                    disabled={!isBusLive || rangeInvalid}
                    className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold bg-sky-700 hover:bg-sky-800 disabled:opacity-50 text-white rounded-md whitespace-nowrap"
                  >
                    <Search className="w-3.5 h-3.5" aria-hidden="true" />
                    {recoveryMode ? 'Linie scannen & abgleichen' : 'Linie scannen'}
                  </button>
                )}
              </div>
            </div>

            {isScanning && scanProgress && (
              <div className="pt-2 border-t border-slate-200 dark:border-slate-800 space-y-1.5">
                <div className="flex items-center justify-between text-[11px] text-slate-600 dark:text-slate-300 font-mono tabular-nums">
                  <span>Scanne {scanProgress.currentRange} …</span>
                  <span>
                    {scanProgress.scanned}/{scanProgress.total} Adressen · {scanProgress.found} gefunden
                  </span>
                </div>
                <div className="h-1.5 w-full bg-slate-200 dark:bg-slate-800 overflow-hidden">
                  <div
                    className="h-full bg-sky-600 transition-all duration-200"
                    style={{
                      width: `${Math.max(4, Math.round((scanProgress.scanned / Math.max(1, scanProgress.total)) * 100))}%`,
                    }}
                  />
                </div>
              </div>
            )}
          </form>

          {progModePas !== null && (
            <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 text-xs">
              <span className="font-semibold text-slate-800 dark:text-slate-200">
                Geräte im Programmiermodus:
              </span>{' '}
              {progModePas.length > 0 ? (
                <span className="font-mono text-emerald-700 dark:text-emerald-400">
                  {progModePas.join(', ')}
                </span>
              ) : (
                <span className="text-slate-500 dark:text-slate-400">
                  Keine aktive Programmier-LED erkannt.
                </span>
              )}
            </div>
          )}

          {errorMsg && (
            <div
              role="alert"
              className="p-3 rounded-lg bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 text-xs text-rose-800 dark:text-rose-200 flex items-start gap-2"
            >
              <XCircle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
              <span>{errorMsg}</span>
            </div>
          )}

          {/* Deviation Summary Strip */}
          {deviationAnalysis && (
            <div className="grid grid-cols-2 sm:grid-cols-5 gap-2 text-xs">
              <div className="px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/40">
                <div className="text-[10px] uppercase tracking-wide text-slate-500">Erkannt auf Bus</div>
                <div className="text-base font-bold font-mono tabular-nums text-slate-900 dark:text-slate-100">
                  {deviationAnalysis.summary.busCount}
                </div>
              </div>
              <div className="px-3 py-2 rounded-lg border border-sky-200 dark:border-sky-900 bg-sky-50/60 dark:bg-sky-950/30">
                <div className="text-[10px] uppercase tracking-wide text-sky-700 dark:text-sky-300">Neu auf Bus</div>
                <div className="text-base font-bold font-mono tabular-nums text-sky-900 dark:text-sky-100">
                  {deviationAnalysis.summary.newOnBusCount}
                </div>
              </div>
              <div className="px-3 py-2 rounded-lg border border-amber-200 dark:border-amber-900 bg-amber-50/60 dark:bg-amber-950/30">
                <div className="text-[10px] uppercase tracking-wide text-amber-700 dark:text-amber-300">Abweichungen</div>
                <div className="text-base font-bold font-mono tabular-nums text-amber-900 dark:text-amber-100">
                  {deviationAnalysis.summary.mismatchCount}
                </div>
              </div>
              <div className="px-3 py-2 rounded-lg border border-emerald-200 dark:border-emerald-900 bg-emerald-50/60 dark:bg-emerald-950/30">
                <div className="text-[10px] uppercase tracking-wide text-emerald-700 dark:text-emerald-300">Identisch</div>
                <div className="text-base font-bold font-mono tabular-nums text-emerald-900 dark:text-emerald-100">
                  {deviationAnalysis.summary.matchedCount}
                </div>
              </div>
              <div className="px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/40">
                <div className="text-[10px] uppercase tracking-wide text-slate-500">Nur im Projekt</div>
                <div className="text-base font-bold font-mono tabular-nums text-slate-900 dark:text-slate-100">
                  {deviationAnalysis.summary.projectOnlyCount}
                </div>
              </div>
            </div>
          )}

          {/* Results Table */}
          {deviationAnalysis === null ? (
            <div className="p-6 text-center rounded-lg border border-dashed border-slate-300 dark:border-slate-700 text-xs text-slate-500 dark:text-slate-400 space-y-1">
              <Cpu className="w-6 h-6 mx-auto text-slate-400 mb-1" aria-hidden="true" />
              <div className="font-medium text-slate-700 dark:text-slate-300">
                Noch kein Linien-Scan ausgeführt
              </div>
              <div>
                Wähle oben einen Bereich oder nutze <span className="font-semibold">Kompletten Bus &amp; Parameter auslesen</span>, um Bus-Daten gegen das Projekt abzugleichen.
              </div>
            </div>
          ) : reports.length === 0 ? (
            <div className="p-6 text-center rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/30 text-xs text-slate-500 dark:text-slate-400 space-y-1.5">
              <div>
                {scanAborted
                  ? 'Scan abgebrochen — bis zum Abbruch hat kein Teilnehmer geantwortet.'
                  : `Im gescannten Bereich ${area}.${line}.${startDevice}–${endDevice} hat kein Teilnehmer geantwortet.`}
              </div>
            </div>
          ) : (
            <div className="border border-slate-200 dark:border-slate-800 rounded-lg overflow-hidden">
              <table className="w-full text-left text-xs border-collapse">
                <thead>
                  <tr className="bg-slate-50 dark:bg-slate-950/60 border-b border-slate-200 dark:border-slate-800 text-slate-500">
                    <th className="py-2 px-3">PA</th>
                    <th className="py-2 px-3">Bus-Teilnehmer / Maske</th>
                    <th className="py-2 px-3">GAs &amp; Parameter (Bus)</th>
                    <th className="py-2 px-3">Projekt-Abgleich &amp; Abweichungen</th>
                    <th className="py-2 px-3">Merge-Aktion</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {reports.map((rep) => {
                    const entry = rep.entry;
                    const gaList = entry.recoveredGroupAddresses ?? [];
                    const currentAction = mergeActions[rep.physicalAddress] ?? rep.defaultAction;
                    return (
                      <tr key={rep.physicalAddress} className="hover:bg-slate-50 dark:hover:bg-slate-800/40 align-top">
                        <td className="py-2.5 px-3 font-mono font-semibold text-indigo-700 dark:text-indigo-400 whitespace-nowrap">
                          {rep.physicalAddress}
                        </td>
                        <td className="py-2.5 px-3 space-y-0.5">
                          <div className="font-medium text-slate-900 dark:text-slate-100">
                            {entry.recoveredProductName ?? entry.manufacturerName ?? 'Unbekannt'}
                          </div>
                          <div className="text-[11px] font-mono text-slate-500">
                            {entry.manufacturerName ?? '—'} ({entry.manufacturerId ?? '—'}) · {entry.maskVersion ?? '—'} ·{' '}
                            {renderLoadState(entry.loadStates?.applicationProgram)}
                          </div>
                        </td>
                        <td className="py-2.5 px-3 space-y-0.5">
                          <div className="font-mono text-[11px] text-teal-700 dark:text-teal-400">
                            {gaList.length > 0
                              ? `${gaList.slice(0, 3).join(', ')}${gaList.length > 3 ? ` (+${gaList.length - 3})` : ''}`
                              : 'Keine GAs'}
                          </div>
                          <div className="text-[10px] text-slate-500 tabular-nums">
                            {gaList.length} GAs · {rep.decodedParameterCount} gelesene Parameter
                          </div>
                        </td>
                        <td className="py-2.5 px-3 space-y-1">
                          {rep.status === 'matched' && (
                            <span className="inline-flex items-center gap-1 text-emerald-700 dark:text-emerald-400 font-medium">
                              <CheckCircle2 className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                              Identisch ({rep.projectDevice?.name})
                            </span>
                          )}
                          {rep.status === 'mismatch' && (
                            <div className="space-y-0.5">
                              <span className="inline-flex items-center gap-1 text-amber-700 dark:text-amber-400 font-medium">
                                <AlertTriangle className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                                Abweichung ({rep.projectDevice?.name})
                              </span>
                              <ul className="list-disc pl-4 text-[11px] text-slate-600 dark:text-slate-300 space-y-0.5">
                                {rep.deviations.map((devMsg, i) => (
                                  <li key={i}>{devMsg}</li>
                                ))}
                              </ul>
                            </div>
                          )}
                          {rep.status === 'new' && (
                            <span className="text-sky-700 dark:text-sky-400 font-medium">
                              Neu auf Bus (nicht im Projekt)
                            </span>
                          )}
                        </td>
                        <td className="py-2.5 px-3">
                          <label htmlFor={`merge-act-${rep.physicalAddress}`} className="sr-only">
                            Merge-Aktion für {rep.physicalAddress}
                          </label>
                          <select
                            id={`merge-act-${rep.physicalAddress}`}
                            value={currentAction}
                            onChange={(e) =>
                              setMergeActions((prev) => ({
                                ...prev,
                                [rep.physicalAddress]: e.target.value as BusMergeAction,
                              }))
                            }
                            className="w-full min-w-[165px] px-2 py-1 text-xs bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded text-slate-800 dark:text-slate-200"
                          >
                            {rep.status === 'new' && (
                              <option value="add-new">Neu anlegen &amp; übernehmen</option>
                            )}
                            {rep.status !== 'new' && (
                              <>
                                <option value="merge-bus">Fehlende GAs &amp; Parameter mergen</option>
                                <option value="overwrite-from-bus">Vom Bus überschreiben</option>
                              </>
                            )}
                            <option value="skip">Überspringen</option>
                          </select>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}

          {deviationAnalysis && deviationAnalysis.projectOnlyDevices.length > 0 && (
            <div className="px-3.5 py-2.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/30 text-xs text-slate-600 dark:text-slate-300">
              <span className="font-semibold text-slate-800 dark:text-slate-100">
                Nur im Projekt (nicht auf dem Bus geantwortet):
              </span>{' '}
              {deviationAnalysis.projectOnlyDevices
                .slice(0, 6)
                .map((d) => `${d.areaAddress}.${d.lineAddress}.${d.deviceAddress} (${d.name})`)
                .join(', ')}
              {deviationAnalysis.projectOnlyDevices.length > 6
                ? ` … (+${deviationAnalysis.projectOnlyDevices.length - 6} weitere)`
                : ''}
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="px-5 py-3 border-t border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3 bg-slate-50/60 dark:bg-slate-950/40">
          <span className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
            {deviationAnalysis
              ? `${reports.length} Bus-Gerät(e) geprüft · ${activeMergeDecisions.length} zum Merge ausgewählt`
              : 'Bereit für Bus-Scan'}
          </span>
          <div className="flex flex-wrap items-center gap-2">
            {reports.length > 0 && onCreateRecoveredProject && (
              <button
                type="button"
                onClick={handleCreateNewRecovered}
                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-200 rounded-md whitespace-nowrap"
              >
                <FolderPlus className="w-3.5 h-3.5" aria-hidden="true" />
                Als neues Projekt anlegen
              </button>
            )}
            <button
              type="button"
              disabled={activeMergeDecisions.length === 0}
              onClick={handleExecuteMerge}
              className="inline-flex items-center gap-1.5 px-4 py-1.5 text-xs font-semibold bg-sky-700 hover:bg-sky-800 disabled:opacity-50 text-white rounded-md whitespace-nowrap"
            >
              <GitMerge className="w-3.5 h-3.5" aria-hidden="true" />
              Auswahl mergen &amp; übernehmen ({activeMergeDecisions.length})
            </button>
            <button
              type="button"
              onClick={onClose}
              className="px-3.5 py-1.5 text-xs font-medium bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-md hover:bg-slate-50 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-200"
            >
              Schließen
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};


