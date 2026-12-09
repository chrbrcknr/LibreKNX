import React, { useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Cpu,
  FolderPlus,
  History,
  Network,
  Plus,
  Radio,
  Search,
  Square,
  X,
  XCircle,
} from 'lucide-react';
import type { KnxBusDeviceInfo, KnxBusScanEntry, KnxDevice, KnxProject } from '../types/knx';
import {
  buildProjectDeviceFromBusInfo,
  reconcileScannedBusDevice,
} from '../utils/knxManufacturers';
import {
  BusConnectionInfo,
  BusScanProgress,
  RuntimeEnvironment,
  recoverBusLine,
  scanBusLine,
  scanBusProgrammingMode,
} from '../utils/knxTransportBridge';

interface BusScanModalProps {
  isOpen: boolean;
  onClose: () => void;
  project: KnxProject;
  runtimeEnv: RuntimeEnvironment;
  busStatus: BusConnectionInfo;
  onOpenIpInterface: () => void;
  onImportScannedDevices: (devices: KnxDevice[]) => void;
  onRecoverIntoProject?: (entries: KnxBusDeviceInfo[]) => void;
  onCreateRecoveredProject?: (entries: KnxBusDeviceInfo[], projectName?: string) => void;
}

export const BusScanModal: React.FC<BusScanModalProps> = ({
  isOpen,
  onClose,
  project,
  runtimeEnv,
  busStatus,
  onOpenIpInterface,
  onImportScannedDevices,
  onRecoverIntoProject,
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
  const [scanEntries, setScanEntries] = useState<KnxBusScanEntry[] | null>(null);
  const [progModePas, setProgModePas] = useState<string[] | null>(null);
  const [selectedPas, setSelectedPas] = useState<Record<string, boolean>>({});
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const scanAbortRef = useRef<AbortController | null>(null);

  const isBusLive =
    (runtimeEnv === 'home-assistant' || runtimeEnv === 'standalone-server') &&
    busStatus.connected;

  const reconciledEntries = useMemo(() => {
    if (!scanEntries) return null;
    return scanEntries.map((entry) => reconcileScannedBusDevice(entry, project));
  }, [scanEntries, project]);

  if (!isOpen) return null;

  const rangeCount = endDevice - startDevice + 1;
  const rangeInvalid = endDevice < startDevice || rangeCount < 1 || rangeCount > 256;

  const handleAbortScan = () => {
    scanAbortRef.current?.abort();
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
            const partialReconciled = devicesSoFar.map((info) =>
              reconcileScannedBusDevice(info, project)
            );
            setScanEntries(partialReconciled);
          }
        },
      };
      const rawDevices = recoveryMode
        ? await recoverBusLine(runtimeEnv, opts)
        : await scanBusLine(runtimeEnv, opts);
      const reconciled = rawDevices.map((info) => reconcileScannedBusDevice(info, project));
      setScanEntries(reconciled);
      setScanAborted(controller.signal.aborted);
      const nextSelected: Record<string, boolean> = {};
      for (const entry of reconciled) {
        if (recoveryMode) {
          nextSelected[entry.physicalAddress] = true;
        } else if (entry.status === 'new') {
          nextSelected[entry.physicalAddress] = true;
        }
      }
      setSelectedPas(nextSelected);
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

  const entriesList = reconciledEntries ?? [];
  const newEntries = entriesList.filter((e) => e.status === 'new');
  const chosenEntries = entriesList.filter((e) => selectedPas[e.physicalAddress]);
  const selectedNewCount = newEntries.filter((e) => selectedPas[e.physicalAddress]).length;
  const allSelected = entriesList.length > 0 && chosenEntries.length === entriesList.length;

  const handleToggleAll = () => {
    if (allSelected) {
      setSelectedPas({});
      return;
    }
    const next: Record<string, boolean> = {};
    for (const entry of entriesList) {
      next[entry.physicalAddress] = true;
    }
    setSelectedPas(next);
  };

  const handleImportSelectedNewOnly = () => {
    const chosen = newEntries.filter((e) => selectedPas[e.physicalAddress]);
    if (chosen.length === 0) return;
    const devices = chosen.map((entry) => buildProjectDeviceFromBusInfo(entry));
    onImportScannedDevices(devices);
    onClose();
  };

  const handleRecoverIntoActive = () => {
    if (chosenEntries.length === 0 || !onRecoverIntoProject) return;
    onRecoverIntoProject(chosenEntries);
    onClose();
  };

  const handleCreateNewRecovered = () => {
    if (chosenEntries.length === 0 || !onCreateRecoveredProject) return;
    onCreateRecoveredProject(chosenEntries, `Bus-Recovery Linie ${area}.${line}`);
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
      <div className="w-full max-w-5xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl shadow-2xl overflow-hidden flex flex-col max-h-[90vh]">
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
                KNX Linien-Scan &amp; Bus-Recovery
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400 truncate">
                Erkennt Geräte, Adress-/Assoziationstabellen, Gruppenadressen &amp; OpenKNX-OFM direkt vom Bus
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
                      : 'Scan nutzt direkte Punkt-zu-Punkt cEMI-Management-Abfragen über den Standalone-Server (inkl. Virtueller Rest-Bus).'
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
                    {recoveryMode ? 'Linie scannen & wiederherstellen' : 'Linie scannen'}
                  </button>
                )}
              </div>
            </div>

            {isScanning && scanProgress && (
              <div className="pt-2 border-t border-slate-200 dark:border-slate-800 space-y-1.5">
                <div className="flex items-center justify-between text-[11px] text-slate-600 dark:text-slate-300 font-mono tabular-nums">
                  <span>Scanne Block {scanProgress.currentRange} …</span>
                  <span>
                    {scanProgress.scanned}/{scanProgress.total} Adressen · {scanProgress.found} gefunden
                  </span>
                </div>
                <div className="h-1.5 w-full bg-slate-200 dark:bg-slate-800 rounded-full overflow-hidden">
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

          {/* Results Table */}
          {reconciledEntries === null ? (
            <div className="p-6 text-center rounded-lg border border-dashed border-slate-300 dark:border-slate-700 text-xs text-slate-500 dark:text-slate-400 space-y-1">
              <Cpu className="w-6 h-6 mx-auto text-slate-400 mb-1" aria-hidden="true" />
              <div className="font-medium text-slate-700 dark:text-slate-300">
                Noch kein Linien-Scan ausgeführt
              </div>
              <div>
                Wähle oben den Adressbereich (z. B. <span className="font-mono">1.1.0 – 1.1.31</span>) und starte den Scan. Mit aktiver Bus-Recovery werden Adress- und Assoziationstabellen direkt rekonstruiert.
              </div>
            </div>
          ) : reconciledEntries.length === 0 ? (
            <div className="p-6 text-center rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/30 text-xs text-slate-500 dark:text-slate-400 space-y-1.5">
              <div>
                {scanAborted ? 'Scan abgebrochen — bis zum Abbruch hat kein Teilnehmer geantwortet.' : (
                  <>
                    Im gescannten Bereich <span className="font-mono">{area}.{line}.{startDevice}–{endDevice}</span> hat kein Teilnehmer geantwortet.
                  </>
                )}
              </div>
              {runtimeEnv === 'home-assistant' && (
                <div className="text-[11px] text-slate-400 dark:text-slate-500 max-w-xl mx-auto">
                  Hinweis für Home Assistant: Prüfe, ob die aktuelle Integration <span className="font-mono">custom_components/libreknx_ha</span> installiert und Home Assistant danach neu gestartet wurde, und ob Bereich/Linie (z. B. <span className="font-mono">1.1</span>) zum KNX-Tunnel passt.
                </div>
              )}
            </div>
          ) : (
            <div className="border border-slate-200 dark:border-slate-800 rounded-lg overflow-hidden">
              <table className="w-full text-left text-xs border-collapse">
                <thead>
                  <tr className="bg-slate-50 dark:bg-slate-950/60 border-b border-slate-200 dark:border-slate-800 text-slate-500">
                    <th className="py-2 px-3 w-10 text-center">
                      <input
                        type="checkbox"
                        aria-label="Alle erkannten Geräte auswählen"
                        checked={allSelected}
                        onChange={handleToggleAll}
                      />
                    </th>
                    <th className="py-2 px-3">PA</th>
                    <th className="py-2 px-3">Hersteller / Gerät</th>
                    <th className="py-2 px-3">Maske / Stack</th>
                    <th className="py-2 px-3">GAs &amp; Verknüpfungen (Recovery)</th>
                    <th className="py-2 px-3">Projekt-Abgleich</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {reconciledEntries.map((entry) => {
                    const gaList = entry.recoveredGroupAddresses ?? [];
                    const assocCount = entry.recoveredAssociations?.length ?? 0;
                    return (
                      <tr key={entry.physicalAddress} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                        <td className="py-2 px-3 text-center">
                          <input
                            type="checkbox"
                            aria-label={`PA ${entry.physicalAddress} auswählen`}
                            checked={Boolean(selectedPas[entry.physicalAddress])}
                            onChange={(e) =>
                              setSelectedPas((prev) => ({
                                ...prev,
                                [entry.physicalAddress]: e.target.checked,
                              }))
                            }
                          />
                        </td>
                        <td className="py-2 px-3 font-mono font-semibold text-indigo-700 dark:text-indigo-400 whitespace-nowrap">
                          {entry.physicalAddress}
                        </td>
                        <td className="py-2 px-3">
                          <div className="font-medium text-slate-900 dark:text-slate-100 flex items-center gap-1.5 flex-wrap">
                            <span>{entry.recoveredProductName ?? entry.manufacturerName ?? 'Unbekannt'}</span>
                            {entry.hasOpenKnxOfm && (
                              <span className="px-1.5 py-0.5 text-[10px] font-mono bg-emerald-50 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800 rounded">
                                OFM
                              </span>
                            )}
                          </div>
                          <div className="text-[11px] font-mono text-slate-500">
                            {entry.manufacturerName ?? '—'} ({entry.manufacturerId ?? '—'}) · {entry.serialNumberHex ?? '—'}
                          </div>
                        </td>
                        <td className="py-2 px-3">
                          <div className="text-slate-800 dark:text-slate-200">
                            {entry.maskLabel ?? '—'}
                          </div>
                          <div className="text-[11px] font-mono text-slate-500">
                            {entry.maskVersion ?? '—'} · {renderLoadState(entry.loadStates?.applicationProgram)}
                          </div>
                        </td>
                        <td className="py-2 px-3">
                          {gaList.length > 0 ? (
                            <div className="space-y-0.5">
                              <div className="font-mono text-[11px] text-teal-700 dark:text-teal-400">
                                {gaList.slice(0, 4).join(', ')}
                                {gaList.length > 4 ? ` (+${gaList.length - 4})` : ''}
                              </div>
                              <div className="text-[10px] text-slate-500 tabular-nums">
                                {gaList.length} GAs · {assocCount} KO-Verknüpfungen
                              </div>
                            </div>
                          ) : (
                            <span className="text-slate-400 text-[11px]">
                              {recoveryMode ? 'Keine GAs programmiert' : '—'}
                            </span>
                          )}
                        </td>
                        <td className="py-2 px-3">
                          {entry.status === 'matched' && (
                            <span className="inline-flex items-center gap-1 text-emerald-700 dark:text-emerald-400 font-medium">
                              <CheckCircle2 className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                              Im Projekt ({entry.matchingProjectDeviceName})
                            </span>
                          )}
                          {entry.status === 'mismatch' && (
                            <span className="inline-flex items-center gap-1 text-amber-700 dark:text-amber-400 font-medium">
                              <AlertTriangle className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                              Abweichung ({entry.matchingProjectDeviceName})
                            </span>
                          )}
                          {entry.status === 'new' && (
                            <span className="text-sky-700 dark:text-sky-400 font-medium">
                              Neu auf Bus
                            </span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="px-5 py-3 border-t border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3 bg-slate-50/60 dark:bg-slate-950/40">
          <span className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
            {reconciledEntries
              ? `${reconciledEntries.length} erkannt · ${newEntries.length} neu · ${chosenEntries.length} ausgewählt`
              : 'Bereit für Bus-Scan'}
          </span>
          <div className="flex flex-wrap items-center gap-2">
            {chosenEntries.length > 0 && recoveryMode && onRecoverIntoProject && (
              <button
                type="button"
                onClick={handleRecoverIntoActive}
                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold bg-sky-700 hover:bg-sky-800 text-white rounded-md whitespace-nowrap"
              >
                <History className="w-3.5 h-3.5" aria-hidden="true" />
                In aktives Projekt wiederherstellen ({chosenEntries.length})
              </button>
            )}
            {chosenEntries.length > 0 && recoveryMode && onCreateRecoveredProject && (
              <button
                type="button"
                onClick={handleCreateNewRecovered}
                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold bg-emerald-700 hover:bg-emerald-800 text-white rounded-md whitespace-nowrap"
              >
                <FolderPlus className="w-3.5 h-3.5" aria-hidden="true" />
                Als neues Projekt wiederherstellen
              </button>
            )}
            {newEntries.length > 0 && !recoveryMode && (
              <button
                type="button"
                disabled={selectedNewCount === 0}
                onClick={handleImportSelectedNewOnly}
                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold bg-sky-700 hover:bg-sky-800 disabled:opacity-50 text-white rounded-md whitespace-nowrap"
              >
                <Plus className="w-3.5 h-3.5" aria-hidden="true" />
                {selectedNewCount} in Projekt übernehmen
              </button>
            )}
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

