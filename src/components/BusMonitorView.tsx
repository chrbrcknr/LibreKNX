import React, { useState } from 'react';
import { Network, Play, Send, Square, Trash2 } from 'lucide-react';
import { DptCode, KnxIpInterfaceConfig, KnxProject, KnxTelegram } from '../types/knx';
import {
  DPT_DEFINITIONS,
  buildCemiFrame,
  encodeDptValue,
  formatPhysicalAddress,
} from '../utils/knxDpt';
import { formatInterfaceSummary } from '../utils/ipInterfaceConfig';
import { BusConnectionInfo } from '../utils/knxTransportBridge';
import { useResizableColumns } from '../hooks/useResizableColumns';
import { ColumnResizeHandle } from './ResizableDivider';

interface BusMonitorViewProps {
  project: KnxProject;
  ipInterface: KnxIpInterfaceConfig;
  busConnection?: BusConnectionInfo;
  telegrams: KnxTelegram[];
  isRecording: boolean;
  onToggleRecording: () => void;
  onSendTelegram: (
    telegram: KnxTelegram,
    busRequest?: { dpt: DptCode; value: string }
  ) => void;
  onClearTelegrams: () => void;
  onOpenIpInterface: () => void;
}

export const BusMonitorView: React.FC<BusMonitorViewProps> = ({
  project,
  ipInterface,
  busConnection,
  telegrams,
  isRecording,
  onToggleRecording,
  onSendTelegram,
  onClearTelegrams,
  onOpenIpInterface,
}) => {
  const [sourceDeviceId, setSourceDeviceId] = useState<string>(
    project.devices[0]?.id ?? ''
  );
  const [targetGaId, setTargetGaId] = useState<string>(
    project.groupAddresses[0]?.id ?? ''
  );
  const [apci, setApci] = useState<KnxTelegram['apci']>('GroupValueWrite');
  const [valueInput, setValueInput] = useState<string>('1');
  const [apciFilter, setApciFilter] = useState<'ALL' | KnxTelegram['apci']>('ALL');

  const {
    widths: colWidths,
    startResize: startColResize,
    nudgeColumn: nudgeCol,
    resetColumn: resetCol,
    resetWidths: resetColWidths,
    isModified: isColsModified,
  } = useResizableColumns(
    'libreknx_bm_cols_v1',
    {
      seq: 52,
      ts: 112,
      src: 230,
      dst: 240,
      apci: 150,
      dpt: 74,
      val: 205,
      cemi: 280,
    },
    48,
    560
  );

  const selectedGa =
    project.groupAddresses.find((g) => g.id === targetGaId) ?? project.groupAddresses[0];
  const selectedDevice =
    project.devices.find((d) => d.id === sourceDeviceId) ?? project.devices[0];
  const activeDpt: DptCode = selectedGa?.dpt ?? '1.001';

  const emitTelegram = (overrideVal?: string) => {
    if (!selectedGa) return;
    const srcAddr = selectedDevice
      ? formatPhysicalAddress(
          selectedDevice.areaAddress,
          selectedDevice.lineAddress,
          selectedDevice.deviceAddress
        )
      : '1.1.254';
    const srcName = selectedDevice?.name ?? 'LibreKNX Linux Interface';

    const val = overrideVal ?? valueInput;
    const encoded =
      apci === 'GroupValueRead'
        ? { hex: '', display: 'Leseanforderung (Read)' }
        : encodeDptValue(activeDpt, val);

    const now = new Date();
    const ts = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(
      2,
      '0'
    )}:${String(now.getSeconds()).padStart(2, '0')}.${String(now.getMilliseconds()).padStart(
      3,
      '0'
    )}`;

    const nextSeq =
      telegrams.reduce((max, item) => (item.sequence > max ? item.sequence : max), 0) + 1;

    const telegram: KnxTelegram = {
      id: `TEL-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      timestamp: ts,
      sequence: nextSeq,
      service: 'L_Data.ind',
      priority: 'Low',
      sourceAddress: srcAddr,
      sourceName: srcName,
      destinationAddress: selectedGa.address,
      destinationName: selectedGa.name,
      apci,
      dpt: activeDpt,
      rawHex: encoded.hex || '—',
      decodedValue: encoded.display,
      cemiFrame: buildCemiFrame(srcAddr, selectedGa.address, apci, encoded.hex),
    };
    onSendTelegram(telegram, { dpt: activeDpt, value: val });
  };

  const visibleTelegrams = telegrams.filter((tel) =>
    apciFilter === 'ALL' ? true : tel.apci === apciFilter
  );

  // Derive live bus state from latest GroupValueWrite/Response per GA
  const liveStates = project.groupAddresses.slice(0, 6).map((ga) => {
    const latest = telegrams.find(
      (t) => t.destinationAddress === ga.address && t.apci !== 'GroupValueRead'
    );
    return {
      ga,
      lastValue: latest?.decodedValue ?? '—',
      lastTs: latest?.timestamp ?? '—',
    };
  });

  return (
    <div className="flex-1 overflow-y-auto p-5 bg-slate-50 dark:bg-slate-950 space-y-5">
      {/* Header Controls */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-lg font-bold text-slate-900 dark:text-slate-100">
            KNX Bus- & Gruppenmonitor
          </h1>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 tabular-nums">
            Schnittstelle:{' '}
            {busConnection?.runtime === 'home-assistant' || busConnection?.connected
              ? busConnection.label
              : formatInterfaceSummary(ipInterface, 'de')}{' '}
            ·{' '}
            <span className={isRecording ? 'text-emerald-700 dark:text-emerald-400 font-semibold' : ''}>
              {isRecording ? 'Aufzeichnung aktiv' : 'Pausiert'}
            </span>
          </p>
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          <button
            type="button"
            onClick={onOpenIpInterface}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700 rounded-md whitespace-nowrap"
          >
            <Network className="w-3.5 h-3.5 text-sky-700 dark:text-sky-400" aria-hidden="true" />
            IP-Interface einstellen
          </button>

          <button
            type="button"
            onClick={onToggleRecording}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-md transition-colors whitespace-nowrap ${
              isRecording
                ? 'bg-rose-700 hover:bg-rose-800 text-white'
                : 'bg-emerald-700 hover:bg-emerald-800 text-white'
            }`}
          >
            {isRecording ? (
              <>
                <Square className="w-3.5 h-3.5" aria-hidden="true" />
                Stopp
              </>
            ) : (
              <>
                <Play className="w-3.5 h-3.5" aria-hidden="true" />
                Aufzeichnung starten
              </>
            )}
          </button>

          <button
            type="button"
            onClick={onClearTelegrams}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700 rounded-md whitespace-nowrap"
          >
            <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
            Verlauf leeren
          </button>
        </div>
      </div>

      {/* Telegram Sender & Live Channel State */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
        <section className="lg:col-span-2 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-4 space-y-3">
          <h2 className="text-xs font-semibold text-slate-900 dark:text-slate-100">
            Telegramm senden (GroupValueWrite / GroupValueRead)
          </h2>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label
                htmlFor="bm-src-select"
                className="block text-[11px] font-medium text-indigo-700 dark:text-indigo-400 mb-1"
              >
                Quell-Gerät (Phys. Adresse · B.L.G)
              </label>
              <select
                id="bm-src-select"
                value={sourceDeviceId}
                onChange={(e) => setSourceDeviceId(e.target.value)}
                className="w-full px-2.5 py-1.5 text-xs bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded"
              >
                {project.devices.map((d) => (
                  <option key={d.id} value={d.id}>
                    PA {formatPhysicalAddress(d.areaAddress, d.lineAddress, d.deviceAddress)} · {d.name}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label
                htmlFor="bm-ga-select"
                className="block text-[11px] font-medium text-teal-700 dark:text-teal-400 mb-1"
              >
                Ziel-Funktion (Gruppenadresse · H/M/U)
              </label>
              <select
                id="bm-ga-select"
                value={targetGaId}
                onChange={(e) => setTargetGaId(e.target.value)}
                className="w-full px-2.5 py-1.5 text-xs bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded"
              >
                {project.groupAddresses.map((ga) => (
                  <option key={ga.id} value={ga.id}>
                    {ga.address} · {ga.name} ({ga.dpt})
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label
                htmlFor="bm-apci-select"
                className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1"
              >
                APCI-Dienst
              </label>
              <select
                id="bm-apci-select"
                value={apci}
                onChange={(e) => setApci(e.target.value as KnxTelegram['apci'])}
                className="w-full px-2.5 py-1.5 text-xs bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded"
              >
                <option value="GroupValueWrite">GroupValueWrite (Schreiben)</option>
                <option value="GroupValueRead">GroupValueRead (Lesen)</option>
                <option value="GroupValueResponse">GroupValueResponse (Antwort)</option>
              </select>
            </div>
          </div>

          <div className="flex flex-wrap items-end gap-3 pt-1">
            {apci !== 'GroupValueRead' && (
              <>
                {activeDpt.startsWith('1.') ? (
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        setValueInput('1');
                        emitTelegram('1');
                      }}
                      className="px-3 py-1.5 text-xs font-semibold bg-emerald-700 hover:bg-emerald-800 text-white rounded"
                    >
                      {activeDpt === '1.008' ? 'Ab (1) senden' : 'EIN (1) senden'}
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setValueInput('0');
                        emitTelegram('0');
                      }}
                      className="px-3 py-1.5 text-xs font-semibold bg-slate-700 hover:bg-slate-800 text-white rounded"
                    >
                      {activeDpt === '1.008' ? 'Auf (0) senden' : 'AUS (0) senden'}
                    </button>
                  </div>
                ) : (
                  <div className="w-48">
                    <label
                      htmlFor="bm-value-input"
                      className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1"
                    >
                      Wert ({DPT_DEFINITIONS[activeDpt]?.nameDe})
                    </label>
                    <input
                      id="bm-value-input"
                      type="text"
                      value={valueInput}
                      onChange={(e) => setValueInput(e.target.value)}
                      placeholder="z. B. 50 oder 21.5"
                      className="w-full px-2.5 py-1.5 text-xs font-mono bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded"
                    />
                  </div>
                )}
              </>
            )}

            <button
              type="button"
              onClick={() => emitTelegram()}
              className="inline-flex items-center gap-1.5 px-4 py-1.5 text-xs font-semibold bg-sky-700 hover:bg-sky-800 text-white rounded-md transition-colors"
            >
              <Send className="w-3.5 h-3.5" aria-hidden="true" />
              Telegramm senden
            </button>
          </div>
        </section>

        {/* Live Group Object Cache */}
        <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-4">
          <h2 className="text-xs font-semibold text-slate-900 dark:text-slate-100 mb-2.5">
            Aktuelle Gruppenwerte auf dem Bus
          </h2>
          <div className="divide-y divide-slate-100 dark:divide-slate-800 text-xs">
            {liveStates.map(({ ga, lastValue }) => (
              <div key={ga.id} className="py-1.5 flex items-center justify-between gap-2">
                <div className="truncate">
                  <span className="font-mono font-semibold text-teal-700 dark:text-teal-400 mr-2 tabular-nums">
                    GA {ga.address}
                  </span>
                  <span className="text-slate-700 dark:text-slate-300">{ga.name}</span>
                </div>
                <span className="font-mono font-semibold text-slate-900 dark:text-slate-100 tabular-nums shrink-0">
                  {lastValue}
                </span>
              </div>
            ))}
          </div>
        </section>
      </div>

      {/* Telegram Trace Table */}
      <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg overflow-hidden">
        <div className="px-4 py-2.5 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2 bg-slate-50 dark:bg-slate-950/40">
          <span className="text-xs font-semibold text-slate-700 dark:text-slate-200 tabular-nums">
            Telegramm-Protokoll ({visibleTelegrams.length})
          </span>
          <div className="flex flex-wrap items-center gap-2">
            {isColsModified && (
              <button
                type="button"
                onClick={resetColWidths}
                className="text-[11px] font-medium text-sky-700 dark:text-sky-400 hover:underline mr-2"
              >
                Spalten ↺
              </button>
            )}
            <div className="flex items-center gap-1">
              {(['ALL', 'GroupValueWrite', 'GroupValueRead', 'GroupValueResponse'] as const).map(
                (f) => (
                  <button
                    key={f}
                    type="button"
                    onClick={() => setApciFilter(f)}
                    className={`px-2.5 py-1 text-[11px] font-medium rounded transition-colors ${
                      apciFilter === f
                        ? 'bg-sky-700 text-white'
                        : 'text-slate-600 dark:text-slate-300 hover:bg-slate-200/70 dark:hover:bg-slate-800'
                    }`}
                  >
                    {f === 'ALL' ? 'Alle' : f}
                  </button>
                )
              )}
            </div>
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full table-fixed text-left border-collapse">
            <colgroup>
              <col style={{ width: colWidths.seq }} />
              <col style={{ width: colWidths.ts }} />
              <col style={{ width: colWidths.src }} />
              <col style={{ width: colWidths.dst }} />
              <col style={{ width: colWidths.apci }} />
              <col style={{ width: colWidths.dpt }} />
              <col style={{ width: colWidths.val }} />
              <col style={{ width: colWidths.cemi }} />
            </colgroup>
            <thead>
              <tr className="border-b border-slate-200 dark:border-slate-800 text-[11px] font-medium text-slate-500 dark:text-slate-400">
                <th className="relative py-2 px-3 select-none">
                  #
                  <ColumnResizeHandle
                    columnLabel="Sequenz"
                    currentWidth={colWidths.seq}
                    onPointerDown={(e) => startColResize('seq', e)}
                    onNudge={(d) => nudgeCol('seq', d)}
                    onReset={() => resetCol('seq')}
                  />
                </th>
                <th className="relative py-2 px-3 select-none truncate">
                  Zeitstempel
                  <ColumnResizeHandle
                    columnLabel="Zeitstempel"
                    currentWidth={colWidths.ts}
                    onPointerDown={(e) => startColResize('ts', e)}
                    onNudge={(d) => nudgeCol('ts', d)}
                    onReset={() => resetCol('ts')}
                  />
                </th>
                <th className="relative py-2 px-3 text-indigo-700 dark:text-indigo-400 select-none truncate">
                  Quelle (PA · Gerät)
                  <ColumnResizeHandle
                    columnLabel="Quelle"
                    currentWidth={colWidths.src}
                    onPointerDown={(e) => startColResize('src', e)}
                    onNudge={(d) => nudgeCol('src', d)}
                    onReset={() => resetCol('src')}
                  />
                </th>
                <th className="relative py-2 px-3 text-teal-700 dark:text-teal-400 select-none truncate">
                  Ziel (GA · Funktion)
                  <ColumnResizeHandle
                    columnLabel="Ziel"
                    currentWidth={colWidths.dst}
                    onPointerDown={(e) => startColResize('dst', e)}
                    onNudge={(d) => nudgeCol('dst', d)}
                    onReset={() => resetCol('dst')}
                  />
                </th>
                <th className="relative py-2 px-3 select-none truncate">
                  APCI
                  <ColumnResizeHandle
                    columnLabel="APCI"
                    currentWidth={colWidths.apci}
                    onPointerDown={(e) => startColResize('apci', e)}
                    onNudge={(d) => nudgeCol('apci', d)}
                    onReset={() => resetCol('apci')}
                  />
                </th>
                <th className="relative py-2 px-3 select-none truncate">
                  DPT
                  <ColumnResizeHandle
                    columnLabel="DPT"
                    currentWidth={colWidths.dpt}
                    onPointerDown={(e) => startColResize('dpt', e)}
                    onNudge={(d) => nudgeCol('dpt', d)}
                    onReset={() => resetCol('dpt')}
                  />
                </th>
                <th className="relative py-2 px-3 select-none truncate">
                  Wert
                  <ColumnResizeHandle
                    columnLabel="Wert"
                    currentWidth={colWidths.val}
                    onPointerDown={(e) => startColResize('val', e)}
                    onNudge={(d) => nudgeCol('val', d)}
                    onReset={() => resetCol('val')}
                  />
                </th>
                <th className="relative py-2 px-3 select-none truncate">
                  CEMI Rohframe (Hex)
                  <ColumnResizeHandle
                    columnLabel="CEMI Rohframe"
                    currentWidth={colWidths.cemi}
                    onPointerDown={(e) => startColResize('cemi', e)}
                    onNudge={(d) => nudgeCol('cemi', d)}
                    onReset={() => resetCol('cemi')}
                  />
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800 text-xs font-mono tabular-nums">
              {visibleTelegrams.length === 0 ? (
                <tr>
                  <td colSpan={8} className="py-8 text-center font-sans text-slate-500">
                    Keine Telegramme im Protokoll. Sende oben ein Telegramm, um die Decodierung zu testen.
                  </td>
                </tr>
              ) : (
                visibleTelegrams.map((tel) => (
                  <tr key={tel.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                    <td className="py-2 px-3 text-slate-400">{tel.sequence}</td>
                    <td className="py-2 px-3 text-slate-600 dark:text-slate-300 whitespace-nowrap">
                      {tel.timestamp}
                    </td>
                    <td className="py-2 px-3">
                      <span className="text-indigo-700 dark:text-indigo-400 font-semibold whitespace-nowrap">
                        PA {tel.sourceAddress}
                      </span>
                      <span className="font-sans text-slate-500 dark:text-slate-400 ml-1.5">
                        {tel.sourceName}
                      </span>
                    </td>
                    <td className="py-2 px-3">
                      <span className="text-teal-700 dark:text-teal-400 font-semibold whitespace-nowrap">
                        GA {tel.destinationAddress}
                      </span>
                      <span className="font-sans text-slate-500 dark:text-slate-400 ml-1.5">
                        {tel.destinationName}
                      </span>
                    </td>
                    <td
                      title={tel.apci}
                      className="py-2 px-3 text-slate-600 dark:text-slate-300 truncate"
                    >
                      {tel.apci}
                    </td>
                    <td className="py-2 px-3 text-slate-500 whitespace-nowrap">{tel.dpt}</td>
                    <td
                      title={tel.decodedValue}
                      className="py-2 px-3 font-semibold text-emerald-700 dark:text-emerald-400 truncate"
                    >
                      {tel.decodedValue}
                    </td>
                    <td
                      title={tel.cemiFrame}
                      className="py-2 px-3 text-slate-500 dark:text-slate-400 truncate"
                    >
                      {tel.cemiFrame}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
};
