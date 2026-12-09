import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Binary,
  CheckCircle2,
  Cpu,
  Download,
  FolderOpen,
  Network,
  Radio,
  Search,
  Wrench,
  X,
  XCircle,
} from 'lucide-react';
import type {
  KnxBusDeviceInfo,
  KnxBusMemoryReadResult,
  KnxBusProgramResult,
  KnxDevice,
  KnxOpenKnxFileTransferInfo,
  KnxProject,
} from '../types/knx';
import { resolveKnxManufacturerName, resolveKnxMaskLabel } from '../utils/knxManufacturers';
import {
  buildMemoryDiffLines,
  compileDetailedMemoryPreview,
  summarizeMemoryDiff,
} from '../utils/knxMemoryImage';
import {
  BusConnectionInfo,
  RuntimeEnvironment,
  programBusDevice,
  queryBusOpenKnxFileTransfer,
  readBusDeviceInfo,
  readBusMemoryRange,
  scanBusProgrammingMode,
  writeBusIndividualAddress,
} from '../utils/knxTransportBridge';

interface DeviceProgrammingModalProps {
  isOpen: boolean;
  onClose: () => void;
  device: KnxDevice | null;
  project: KnxProject;
  runtimeEnv: RuntimeEnvironment;
  busStatus: BusConnectionInfo;
  onOpenIpInterface: () => void;
  onApplyProgramResult: (deviceId: string, result: KnxBusProgramResult) => void;
}

type ModalTab = 'program' | 'memory';

export const DeviceProgrammingModal: React.FC<DeviceProgrammingModalProps> = ({
  isOpen,
  onClose,
  device,
  project,
  runtimeEnv,
  busStatus,
  onOpenIpInterface,
  onApplyProgramResult,
}) => {
  const [activeTab, setActiveTab] = useState<ModalTab>('program');
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [progModeDevices, setProgModeDevices] = useState<string[] | null>(null);
  const [deviceInfo, setDeviceInfo] = useState<KnxBusDeviceInfo | null>(null);
  const [programResult, setProgramResult] = useState<KnxBusProgramResult | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const [selectedSegIdx, setSelectedSegIdx] = useState(0);
  const [customAddrHex, setCustomAddrHex] = useState('4000');
  const [customLen, setCustomLen] = useState(64);
  const [busMemRead, setBusMemRead] = useState<KnxBusMemoryReadResult | null>(null);
  const [ofmInfo, setOfmInfo] = useState<KnxOpenKnxFileTransferInfo | null>(null);

  const compiled = useMemo(() => {
    if (!device) return null;
    return compileDetailedMemoryPreview(device, project);
  }, [device, project]);

  useEffect(() => {
    setActiveTab('program');
    setBusyAction(null);
    setProgModeDevices(null);
    setDeviceInfo(null);
    setProgramResult(null);
    setErrorMsg(null);
    setSelectedSegIdx(0);
    setBusMemRead(null);
    setOfmInfo(null);
  }, [device?.id, isOpen]);

  useEffect(() => {
    const seg = compiled?.segmentPreviews[selectedSegIdx];
    if (seg) {
      setCustomAddrHex(seg.baseAddress.toString(16).toUpperCase().padStart(4, '0'));
      setCustomLen(Math.max(1, Math.min(256, seg.bytes.length)));
    } else {
      setCustomAddrHex('4000');
      setCustomLen(64);
    }
    setBusMemRead(null);
  }, [selectedSegIdx, compiled]);

  const activeSegment = compiled?.segmentPreviews[selectedSegIdx] ?? null;
  const parsedAddr = Number.parseInt(customAddrHex.replace(/^0x/i, ''), 16);
  const effectiveAddr = Number.isFinite(parsedAddr)
    ? Math.max(0, Math.min(0xffff, parsedAddr))
    : activeSegment?.baseAddress ?? 0x4000;
  const effectiveLen = Math.max(1, Math.min(256, Number(customLen) || 64));

  const expectedSlice = useMemo(() => {
    if (!activeSegment) return [];
    const relOffset = effectiveAddr - activeSegment.baseAddress;
    if (relOffset < 0 || relOffset >= activeSegment.bytes.length) return [];
    return activeSegment.bytes.slice(relOffset, relOffset + effectiveLen);
  }, [activeSegment, effectiveAddr, effectiveLen]);

  const diffRows = useMemo(() => {
    const actualMatchesAddr =
      busMemRead && busMemRead.address === effectiveAddr && busMemRead.bytes.length > 0
        ? busMemRead.bytes
        : undefined;
    return buildMemoryDiffLines(effectiveAddr, expectedSlice, actualMatchesAddr);
  }, [effectiveAddr, expectedSlice, busMemRead]);

  const diffSummary = useMemo(() => summarizeMemoryDiff(diffRows), [diffRows]);

  if (!isOpen || !device || !compiled) return null;

  const pa = `${device.areaAddress}.${device.lineAddress}.${device.deviceAddress}`;
  const isBusLive =
    (runtimeEnv === 'home-assistant' || runtimeEnv === 'standalone-server') &&
    busStatus.connected;

  const handleScanProgMode = async () => {
    setBusyAction('scan');
    setErrorMsg(null);
    try {
      const addrs = await scanBusProgrammingMode(runtimeEnv, 1800);
      setProgModeDevices(addrs);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Scan fehlgeschlagen.');
    } finally {
      setBusyAction(null);
    }
  };

  const handleReadInfo = async () => {
    setBusyAction('verify');
    setErrorMsg(null);
    try {
      const info = await readBusDeviceInfo(runtimeEnv, pa);
      setDeviceInfo(info);
      if (!info.reachable && info.error) {
        setErrorMsg(info.error);
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Geräteabfrage fehlgeschlagen.');
    } finally {
      setBusyAction(null);
    }
  };

  const handleWritePa = async () => {
    setBusyAction('pa');
    setErrorMsg(null);
    try {
      const res = await writeBusIndividualAddress(runtimeEnv, pa);
      const wrapped: KnxBusProgramResult = {
        ok: res.ok,
        physicalAddress: pa,
        mode: 'pa-only',
        updatedProgramming: res.ok ? { Adr: true } : {},
        steps: res.steps,
        summary: res.ok
          ? `Physikalische Adresse ${pa} erfolgreich auf das Gerät geschrieben.`
          : `PA-Zuweisung für ${pa} fehlgeschlagen (siehe Schritte).`,
      };
      setProgramResult(wrapped);
      if (res.ok) {
        onApplyProgramResult(device.id, wrapped);
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'PA-Zuweisung fehlgeschlagen.');
    } finally {
      setBusyAction(null);
    }
  };

  const handleProgram = async (mode: 'full' | 'partial') => {
    setBusyAction(mode);
    setErrorMsg(null);
    try {
      const res = await programBusDevice(runtimeEnv, busStatus, device, project, mode);
      setProgramResult(res);
      if (res.deviceInfo) {
        setDeviceInfo(res.deviceInfo);
      }
      onApplyProgramResult(device.id, res);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Download fehlgeschlagen.');
    } finally {
      setBusyAction(null);
    }
  };

  const handleReadMemoryDiff = async () => {
    setBusyAction('mem-read');
    setErrorMsg(null);
    try {
      const result = await readBusMemoryRange(runtimeEnv, pa, effectiveAddr, effectiveLen);
      setBusMemRead(result);
      if (result.error) {
        setErrorMsg(result.error);
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Speicher-Lesevorgang fehlgeschlagen.');
    } finally {
      setBusyAction(null);
    }
  };

  const handleQueryOfm = async () => {
    setBusyAction('ofm');
    setErrorMsg(null);
    try {
      const info = await queryBusOpenKnxFileTransfer(runtimeEnv, pa);
      setOfmInfo(info);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'OpenKNX OFM-Abfrage fehlgeschlagen.');
    } finally {
      setBusyAction(null);
    }
  };

  const formatByteHex = (b?: number) =>
    b === undefined ? '··' : b.toString(16).toUpperCase().padStart(2, '0');

  const formatAscii = (cells: { expected?: number; actual?: number }[]) =>
    cells
      .map((c) => {
        const val = c.actual ?? c.expected;
        if (val === undefined) return ' ';
        return val >= 0x20 && val <= 0x7e ? String.fromCharCode(val) : '.';
      })
      .join('');

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 backdrop-blur-xs p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="knx-prog-modal-title"
    >
      <div className="w-full max-w-4xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl shadow-2xl overflow-hidden flex flex-col max-h-[92vh]">
        {/* Header */}
        <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <div className="p-2 rounded-lg bg-sky-50 dark:bg-sky-950/60 text-sky-700 dark:text-sky-300 shrink-0">
              <Cpu className="w-5 h-5" aria-hidden="true" />
            </div>
            <div className="min-w-0">
              <h2
                id="knx-prog-modal-title"
                className="text-base font-semibold text-slate-900 dark:text-slate-100 truncate"
              >
                KNX Bus-Programmierung · PA {pa}
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400 truncate">
                {device.name} ({device.manufacturer} · {device.orderNumber})
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Dialog schließen"
            className="p-1.5 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 rounded-md"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Modal Sub-Tabs */}
        <div
          role="tablist"
          aria-label="Programmier- und Speicheransichten"
          className="px-5 border-b border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/40 flex items-center gap-2"
        >
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'program'}
            onClick={() => setActiveTab('program')}
            className={`inline-flex items-center gap-1.5 px-3 py-2.5 text-xs font-semibold border-b-2 transition-colors ${
              activeTab === 'program'
                ? 'border-sky-700 text-sky-700 dark:text-sky-300 dark:border-sky-400'
                : 'border-transparent text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
            }`}
          >
            <Download className="w-3.5 h-3.5" aria-hidden="true" />
            Programmierung
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'memory'}
            onClick={() => setActiveTab('memory')}
            className={`inline-flex items-center gap-1.5 px-3 py-2.5 text-xs font-semibold border-b-2 transition-colors ${
              activeTab === 'memory'
                ? 'border-sky-700 text-sky-700 dark:text-sky-300 dark:border-sky-400'
                : 'border-transparent text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
            }`}
          >
            <Binary className="w-3.5 h-3.5" aria-hidden="true" />
            Speicher &amp; Bus-Diff
            {compiled.segmentPreviews.length > 0 && (
              <span className="font-mono text-[11px] text-slate-500 dark:text-slate-400">
                ({compiled.totalBytes} B)
              </span>
            )}
          </button>
        </div>

        {/* Body */}
        <div className="p-5 overflow-y-auto space-y-4">
          {/* Active Bus Bridge Status */}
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
                      ? 'Geräte-Management läuft direkt über Home Assistant KNX (xknx) ohne zweiten Tunnel.'
                      : 'Direkte Punkt-zu-Punkt KNX-Verbindung (TPCI/APCI) über Server-Gateway bereit.'
                    : 'Kein aktives KNX-Gateway verbunden. Für echte Bus-Programmierung zuerst Gateway verbinden.'}
                </div>
              </div>
            </div>
            {runtimeEnv !== 'home-assistant' && (
              <button
                type="button"
                onClick={onOpenIpInterface}
                className="px-3 py-1.5 text-xs font-medium bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-md hover:bg-slate-50 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-200 whitespace-nowrap"
              >
                IP-Interface einstellen
              </button>
            )}
          </div>

          {activeTab === 'program' ? (
            <>
              {/* Memory-Image Readiness */}
              <div
                className={`p-3 rounded-lg border text-xs ${
                  compiled.canWriteApplicationMemory
                    ? 'bg-sky-50/60 dark:bg-sky-950/30 border-sky-200 dark:border-sky-800 text-sky-900 dark:text-sky-200'
                    : 'bg-slate-50 dark:bg-slate-800/50 border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300'
                }`}
              >
                {compiled.canWriteApplicationMemory ? (
                  <div className="flex items-start gap-2">
                    <CheckCircle2 className="w-4 h-4 text-sky-700 dark:text-sky-400 shrink-0 mt-0.5" />
                    <div>
                      <span className="font-semibold">.knxprod Speicher-Image kompiliert:</span>{' '}
                      {compiled.totalBytes} Bytes ({compiled.parameterCount} Parameter-Refs,{' '}
                      {compiled.addressTableCount} Gruppenadressen, {compiled.associationCount}{' '}
                      Assoziationen) bereit für <code className="font-mono">A_Memory_Write</code>.
                    </div>
                  </div>
                ) : (
                  <div className="flex items-start gap-2">
                    <AlertTriangle className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
                    <div>{compiled.reasonIfUnavailable}</div>
                  </div>
                )}
              </div>

              {/* Action Buttons */}
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2">
                <button
                  type="button"
                  disabled={!isBusLive || busyAction !== null}
                  onClick={handleScanProgMode}
                  className="flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700 disabled:opacity-50 text-slate-800 dark:text-slate-200"
                >
                  <Radio className="w-3.5 h-3.5 text-rose-600" aria-hidden="true" />
                  {busyAction === 'scan' ? 'Scanne Bus...' : 'Programmier-LED scannen'}
                </button>

                <button
                  type="button"
                  disabled={!isBusLive || busyAction !== null}
                  onClick={handleReadInfo}
                  className="flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700 disabled:opacity-50 text-slate-800 dark:text-slate-200"
                >
                  <Search className="w-3.5 h-3.5 text-sky-600" aria-hidden="true" />
                  {busyAction === 'verify' ? 'Lese Gerät...' : 'Gerät auf Bus prüfen'}
                </button>

                <button
                  type="button"
                  disabled={!isBusLive || busyAction !== null}
                  onClick={handleWritePa}
                  className="flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700 disabled:opacity-50 text-slate-800 dark:text-slate-200"
                >
                  <Wrench className="w-3.5 h-3.5 text-indigo-600" aria-hidden="true" />
                  {busyAction === 'pa' ? 'Schreibe PA...' : `PA ${pa} schreiben`}
                </button>

                <button
                  type="button"
                  disabled={busyAction !== null}
                  onClick={() => handleProgram('full')}
                  className="flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-semibold rounded-lg bg-sky-700 hover:bg-sky-800 disabled:opacity-50 text-white"
                >
                  <Download className="w-3.5 h-3.5" aria-hidden="true" />
                  {busyAction === 'full'
                    ? 'Programmiere...'
                    : isBusLive
                    ? 'Auf Bus programmieren'
                    : 'Lokal vormerken (Sim)'}
                </button>
              </div>

              {/* Scan Result */}
              {progModeDevices !== null && (
                <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 text-xs">
                  <span className="font-semibold text-slate-800 dark:text-slate-200">
                    Geräte im Programmiermodus:
                  </span>{' '}
                  {progModeDevices.length > 0 ? (
                    <span className="font-mono text-emerald-700 dark:text-emerald-400">
                      {progModeDevices.join(', ')}
                    </span>
                  ) : (
                    <span className="text-slate-500 dark:text-slate-400">
                      Keines gefunden (drücke die rote Programmier-Taste am KNX-Gerät).
                    </span>
                  )}
                </div>
              )}

              {/* Device Info with Decoded Manufacturer & MaskVersion */}
              {deviceInfo && (
                <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 text-xs grid grid-cols-2 sm:grid-cols-4 gap-3">
                  <div>
                    <div className="text-slate-500">Erreichbarkeit</div>
                    <div
                      className={`font-semibold ${
                        deviceInfo.reachable ? 'text-emerald-700 dark:text-emerald-400' : 'text-rose-600'
                      }`}
                    >
                      {deviceInfo.reachable ? 'Online auf Bus' : 'Nicht erreichbar'}
                    </div>
                  </div>
                  <div>
                    <div className="text-slate-500">Maskenversion</div>
                    <div className="font-mono font-semibold text-slate-900 dark:text-slate-100">
                      {deviceInfo.maskVersion ?? '—'}
                    </div>
                    {deviceInfo.maskVersion && (
                      <div className="text-[11px] text-slate-500 truncate">
                        {resolveKnxMaskLabel(deviceInfo.maskVersion)}
                      </div>
                    )}
                  </div>
                  <div>
                    <div className="text-slate-500">Hersteller</div>
                    <div className="font-semibold text-slate-900 dark:text-slate-100 truncate">
                      {deviceInfo.manufacturerId
                        ? resolveKnxManufacturerName(deviceInfo.manufacturerId)
                        : '—'}
                    </div>
                    <div className="text-[11px] font-mono text-slate-500">
                      {deviceInfo.manufacturerId ?? '—'}
                    </div>
                  </div>
                  <div>
                    <div className="text-slate-500">Seriennummer</div>
                    <div className="font-mono font-semibold text-slate-900 dark:text-slate-100 truncate">
                      {deviceInfo.serialNumberHex ?? '—'}
                    </div>
                    {deviceInfo.hardwareTypeHex && (
                      <div className="text-[11px] font-mono text-slate-500 truncate">
                        HW: {deviceInfo.hardwareTypeHex}
                      </div>
                    )}
                  </div>
                </div>
              )}

              {/* Error Notice */}
              {errorMsg && (
                <div className="p-3 rounded-lg bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 text-xs text-rose-800 dark:text-rose-200 flex items-start gap-2">
                  <XCircle className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>{errorMsg}</span>
                </div>
              )}

              {/* Step Log */}
              {programResult && (
                <div className="space-y-2">
                  <div
                    className={`text-xs font-medium px-3 py-2 rounded-md ${
                      programResult.ok
                        ? 'bg-emerald-50 dark:bg-emerald-950/40 text-emerald-800 dark:text-emerald-200'
                        : 'bg-amber-50 dark:bg-amber-950/40 text-amber-800 dark:text-amber-200'
                    }`}
                  >
                    {programResult.summary}
                  </div>
                  <div className="border border-slate-200 dark:border-slate-800 rounded-lg overflow-hidden">
                    <table className="w-full text-left text-xs border-collapse">
                      <thead>
                        <tr className="bg-slate-50 dark:bg-slate-950/60 border-b border-slate-200 dark:border-slate-800 text-slate-500">
                          <th className="py-2 px-3">#</th>
                          <th className="py-2 px-3">KNX-Dienst</th>
                          <th className="py-2 px-3">Ergebnis</th>
                          <th className="py-2 px-3">Antwort (Hex)</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                        {programResult.steps.map((st) => (
                          <tr key={st.order}>
                            <td className="py-2 px-3 font-mono text-slate-500">{st.order}</td>
                            <td className="py-2 px-3 font-mono text-sky-700 dark:text-sky-400 whitespace-nowrap">
                              {st.service}
                            </td>
                            <td className="py-2 px-3 text-slate-700 dark:text-slate-300">
                              <span className="inline-flex items-center gap-1.5">
                                {st.ok ? (
                                  <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                                ) : (
                                  <XCircle className="w-3.5 h-3.5 text-rose-600 shrink-0" />
                                )}
                                {st.detail}
                              </span>
                            </td>
                            <td className="py-2 px-3 font-mono text-[11px] text-slate-500">
                              {st.responseHex ?? '—'}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}
            </>
          ) : (
            <div className="space-y-4">
              {/* Memory Segment Picker & Bus Read Controls */}
              <div className="p-3.5 rounded-lg bg-slate-50 dark:bg-slate-950/40 border border-slate-200 dark:border-slate-800 space-y-3">
                <div className="flex flex-wrap items-end gap-3">
                  <div className="flex-1 min-w-[200px]">
                    <label
                      htmlFor="mem-segment-select"
                      className="block text-[11px] font-medium text-slate-500 mb-1"
                    >
                      Kompiliertes Segment / Tabelle
                    </label>
                    <select
                      id="mem-segment-select"
                      value={selectedSegIdx}
                      onChange={(e) => setSelectedSegIdx(Number(e.target.value) || 0)}
                      disabled={compiled.segmentPreviews.length === 0}
                      className="w-full px-2.5 py-1.5 text-xs bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded"
                    >
                      {compiled.segmentPreviews.length === 0 ? (
                        <option value={0}>Kein .knxprod Speicherabbild hinterlegt (manuell lesen)</option>
                      ) : (
                        compiled.segmentPreviews.map((seg, idx) => (
                          <option key={`${seg.label}-${seg.baseAddress}`} value={idx}>
                            {seg.label} @ 0x{seg.baseAddress.toString(16).toUpperCase().padStart(4, '0')} ({seg.description})
                          </option>
                        ))
                      )}
                    </select>
                  </div>

                  <div className="w-28">
                    <label
                      htmlFor="mem-addr-input"
                      className="block text-[11px] font-medium text-slate-500 mb-1"
                    >
                      Start-Adresse (Hex)
                    </label>
                    <input
                      id="mem-addr-input"
                      type="text"
                      value={customAddrHex}
                      onChange={(e) => setCustomAddrHex(e.target.value.toUpperCase())}
                      placeholder="4000"
                      className="w-full px-2.5 py-1.5 text-xs font-mono bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded"
                    />
                  </div>

                  <div className="w-24">
                    <label
                      htmlFor="mem-len-input"
                      className="block text-[11px] font-medium text-slate-500 mb-1"
                    >
                      Länge (1–256 B)
                    </label>
                    <input
                      id="mem-len-input"
                      type="number"
                      min={1}
                      max={256}
                      value={customLen}
                      onChange={(e) => setCustomLen(Math.max(1, Math.min(256, Number(e.target.value) || 1)))}
                      className="w-full px-2.5 py-1.5 text-xs font-mono bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded"
                    />
                  </div>

                  <button
                    type="button"
                    disabled={!isBusLive || busyAction !== null}
                    onClick={handleReadMemoryDiff}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold bg-sky-700 hover:bg-sky-800 disabled:opacity-50 text-white rounded-md whitespace-nowrap"
                  >
                    <Search className="w-3.5 h-3.5" aria-hidden="true" />
                    {busyAction === 'mem-read' ? 'Lese Bus-Speicher...' : 'Vom Bus lesen & vergleichen'}
                  </button>
                </div>

                {busMemRead && busMemRead.address === effectiveAddr && busMemRead.bytes.length > 0 && (
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs pt-2 border-t border-slate-200 dark:border-slate-800">
                    <span className="font-medium text-slate-800 dark:text-slate-200">
                      Bus-Vergleich ab 0x{effectiveAddr.toString(16).toUpperCase().padStart(4, '0')}:
                    </span>
                    <span className="font-mono tabular-nums">
                      <span className="text-emerald-700 dark:text-emerald-400 font-semibold">
                        {diffSummary.matched} identisch
                      </span>
                      {' · '}
                      <span
                        className={
                          diffSummary.diff > 0
                            ? 'text-rose-600 dark:text-rose-400 font-semibold'
                            : 'text-slate-500'
                        }
                      >
                        {diffSummary.diff} Abweichungen
                      </span>
                    </span>
                  </div>
                )}
              </div>

              {errorMsg && (
                <div className="p-3 rounded-lg bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 text-xs text-rose-800 dark:text-rose-200 flex items-start gap-2">
                  <XCircle className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>{errorMsg}</span>
                </div>
              )}

              {/* 16-Byte Hex Dump Table */}
              {diffRows.length > 0 ? (
                <div className="border border-slate-200 dark:border-slate-800 rounded-lg overflow-x-auto bg-slate-950 text-slate-100">
                  <table className="w-full text-left font-mono text-[11px] border-collapse">
                    <thead>
                      <tr className="border-b border-slate-800 text-slate-400 bg-slate-900/80">
                        <th className="py-1.5 px-3">Adresse</th>
                        <th className="py-1.5 px-2">00 01 02 03 04 05 06 07 · 08 09 0A 0B 0C 0D 0E 0F (Soll / Ist)</th>
                        <th className="py-1.5 px-3">ASCII</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-800/70">
                      {diffRows.map((row) => (
                        <tr key={row.rowAddress} className="hover:bg-slate-900/50">
                          <td className="py-1.5 px-3 text-sky-400 whitespace-nowrap">
                            0x{row.rowAddress.toString(16).toUpperCase().padStart(4, '0')}
                          </td>
                          <td className="py-1.5 px-2">
                            <div className="flex flex-wrap gap-1 items-center">
                              {row.cells.map((cell, idx) => (
                                <React.Fragment key={cell.address}>
                                  {idx === 8 && <span className="text-slate-600 mx-0.5">·</span>}
                                  <span
                                    title={`0x${cell.address.toString(16).toUpperCase().padStart(4, '0')} | Soll: ${formatByteHex(cell.expected)} | Ist: ${formatByteHex(cell.actual)}`}
                                    className={`px-1 py-0.5 rounded-xs ${
                                      cell.status === 'diff'
                                        ? 'bg-rose-600/80 text-white font-semibold'
                                        : cell.status === 'match'
                                        ? 'bg-emerald-900/70 text-emerald-300'
                                        : cell.status === 'actual-only'
                                        ? 'bg-sky-900/60 text-sky-200'
                                        : 'text-slate-200'
                                    }`}
                                  >
                                    {cell.status === 'diff'
                                      ? `${formatByteHex(cell.expected)}>${formatByteHex(cell.actual)}`
                                      : formatByteHex(cell.actual ?? cell.expected)}
                                  </span>
                                </React.Fragment>
                              ))}
                            </div>
                          </td>
                          <td className="py-1.5 px-3 text-slate-400 whitespace-pre">
                            {formatAscii(row.cells)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : (
                <div className="p-5 rounded-lg border border-dashed border-slate-300 dark:border-slate-700 text-center text-xs text-slate-500 dark:text-slate-400">
                  Kein lokales .knxprod Memory-Image kompiliert. Verbinde ein KNX-Gateway und klicke auf „Vom Bus lesen &amp; vergleichen“, um Live-EEPROM-Bytes auszulesen.
                </div>
              )}

              {/* OpenKNX OFM-FileTransferModule Diagnostics */}
              <div className="p-3.5 rounded-lg bg-slate-50 dark:bg-slate-800/50 border border-slate-200 dark:border-slate-800 space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="text-xs">
                    <div className="font-semibold text-slate-900 dark:text-slate-100 flex items-center gap-1.5">
                      <FolderOpen className="w-3.5 h-3.5 text-sky-600" aria-hidden="true" />
                      OpenKNX OFM-FileTransferModule (Interface-Objekt 159)
                    </div>
                    <div className="text-[11px] text-slate-500 dark:text-slate-400">
                      Fragt per KNX FunctionProperty (<span className="font-mono">0x02C7</span>) Modulversion &amp; Dateisystem auf OpenKNX-Hardware ab.
                    </div>
                  </div>
                  <button
                    type="button"
                    disabled={!isBusLive || busyAction !== null}
                    onClick={handleQueryOfm}
                    className="px-3 py-1.5 text-xs font-medium bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-md hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-50 text-slate-800 dark:text-slate-200 whitespace-nowrap"
                  >
                    {busyAction === 'ofm' ? 'Frage OFM ab...' : 'OpenKNX OFM prüfen (Obj. 159)'}
                  </button>
                </div>

                {ofmInfo && (
                  <div className="p-2.5 rounded bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-xs">
                    {ofmInfo.supported ? (
                      <div className="space-y-1">
                        <div className="text-emerald-700 dark:text-emerald-400 font-semibold">
                          OFM erkannt: {ofmInfo.versionString || ofmInfo.versionHex || 'Aktiv'}
                        </div>
                        {ofmInfo.listing && ofmInfo.listing.length > 0 && (
                          <div className="font-mono text-[11px] text-slate-600 dark:text-slate-300">
                            Dateien: {ofmInfo.listing.join(', ')}
                          </div>
                        )}
                      </div>
                    ) : (
                      <div className="text-slate-600 dark:text-slate-400">
                        {ofmInfo.error || 'Kein OpenKNX OFM-Modul auf diesem Gerät geantwortet.'}
                      </div>
                    )}
                  </div>
                )}
              </div>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="px-5 py-3 border-t border-slate-200 dark:border-slate-800 flex items-center justify-between bg-slate-50/60 dark:bg-slate-950/40">
          <span className="text-xs text-slate-500 dark:text-slate-400">
            Status: Adr {device.programming.Adr ? '✓' : '—'} · Prg{' '}
            {device.programming.Prg ? '✓' : '—'} · Par {device.programming.Par ? '✓' : '—'} · Grp{' '}
            {device.programming.Grp ? '✓' : '—'}
          </span>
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
  );
};
