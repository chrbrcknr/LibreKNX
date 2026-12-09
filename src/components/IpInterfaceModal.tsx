import React, { useEffect, useMemo, useState } from 'react';
import {
  Check,
  Copy,
  Cpu,
  Network,
  Plug,
  Radio,
  RefreshCw,
  RotateCcw,
  Search,
  Sliders,
  Unplug,
  X,
} from 'lucide-react';
import {
  KnxIpInterfaceConfig,
  KnxIpInterfaceMode,
  KnxProject,
  KnxVirtualBusDeviceSummary,
  Language,
} from '../types/knx';
import { formatPhysicalAddress } from '../utils/knxDpt';
import {
  DEFAULT_IP_INTERFACE_CONFIG,
  IpInterfaceValidationErrors,
  buildKnxdDaemonCommand,
  deriveKnxdUrl,
  validateIpInterfaceConfig,
} from '../utils/ipInterfaceConfig';
import {
  BusConnectionInfo,
  DiscoveredKnxGateway,
  fetchVirtualBusDevices,
  resetVirtualBusDevices,
  seedVirtualBusFromProject,
  toggleVirtualBusProgMode,
} from '../utils/knxTransportBridge';

interface IpInterfaceModalProps {
  isOpen: boolean;
  config: KnxIpInterfaceConfig;
  project: KnxProject;
  language: Language;
  busConnection?: BusConnectionInfo;
  onSave: (next: KnxIpInterfaceConfig) => void;
  onConnectGateway?: (next: KnxIpInterfaceConfig) => Promise<void>;
  onDisconnectGateway?: () => Promise<void>;
  onDiscoverGateways?: () => Promise<DiscoveredKnxGateway[]>;
  onOpenDeviceParameters: (deviceId: string) => void;
  onClose: () => void;
}

const MODE_OPTIONS: { id: KnxIpInterfaceMode; labelDe: string; labelEn: string; hintDe: string; hintEn: string }[] = [
  {
    id: 'tunneling',
    labelDe: 'KNXnet/IP Tunneling',
    labelEn: 'KNXnet/IP Tunneling',
    hintDe: 'Direkte Punkt-zu-Punkt UDP-Verbindung (Port 3671)',
    hintEn: 'Direct point-to-point UDP connection (port 3671)',
  },
  {
    id: 'routing',
    labelDe: 'KNXnet/IP Routing',
    labelEn: 'KNXnet/IP Routing',
    hintDe: 'Multicast-Routing (Standard 224.0.23.12:3671)',
    hintEn: 'Multicast routing (default 224.0.23.12:3671)',
  },
  {
    id: 'knxd',
    labelDe: 'Linux knxd Daemon',
    labelEn: 'Linux knxd Daemon',
    hintDe: 'Verbindung zu lokalem oder entferntem knxd (Port 6720)',
    hintEn: 'Connect to local or remote knxd daemon (port 6720)',
  },
  {
    id: 'virtual',
    labelDe: 'Virtueller Test-Bus (Rest-Bus)',
    labelEn: 'Virtual Test Bus (Rest-Bus)',
    hintDe: 'Simulierter KNX-Bus auf dem Server inkl. Geräten, Speicher, OFM & Bus-Recovery',
    hintEn: 'Simulated server KNX bus with virtual devices, memory, OFM & bus recovery',
  },
  {
    id: 'simulator',
    labelDe: 'Browser-Simulator',
    labelEn: 'Browser Simulator',
    hintDe: 'Lokale Offline-Simulation ohne Server-Bus',
    hintEn: 'Local offline simulation without server bus',
  },
];

export const IpInterfaceModal: React.FC<IpInterfaceModalProps> = ({
  isOpen,
  config,
  project,
  language,
  busConnection,
  onSave,
  onConnectGateway,
  onDisconnectGateway,
  onDiscoverGateways,
  onOpenDeviceParameters,
  onClose,
}) => {
  const [draft, setDraft] = useState<KnxIpInterfaceConfig>(config);
  const [errors, setErrors] = useState<IpInterfaceValidationErrors>({});
  const [copiedCmd, setCopiedCmd] = useState(false);
  const [discovered, setDiscovered] = useState<DiscoveredKnxGateway[]>([]);
  const [discovering, setDiscovering] = useState(false);
  const [connecting, setConnecting] = useState(false);
  const [gwMessage, setGwMessage] = useState<string | null>(null);
  const [virtualDevices, setVirtualDevices] = useState<KnxVirtualBusDeviceSummary[]>([]);
  const [loadingVirtual, setLoadingVirtual] = useState(false);

  useEffect(() => {
    if (isOpen) {
      setDraft(config);
      setErrors({});
      setGwMessage(null);
      if (busConnection?.runtime === 'standalone-server') {
        void fetchVirtualBusDevices().then(setVirtualDevices).catch(() => {});
      }
    }
  }, [isOpen, config, busConnection?.runtime]);

  const projectIpDevices = useMemo(
    () =>
      project.devices.filter(
        (d) => d.medium === 'IP' || d.isCoupler || /\b(ip|router|interface|gateway)\b/i.test(d.name)
      ),
    [project.devices]
  );

  const knxdCommand = useMemo(() => buildKnxdDaemonCommand(draft), [draft]);
  const effectiveKnxdUrl = useMemo(() => deriveKnxdUrl(draft), [draft]);

  if (!isOpen) return null;

  const isEn = language === 'en';

  const handleModeChange = (mode: KnxIpInterfaceMode) => {
    setDraft((prev) => {
      const nextHost =
        mode === 'routing'
          ? '224.0.23.12'
          : mode === 'knxd'
          ? 'localhost'
          : mode === 'virtual'
          ? 'virtual-bus'
          : prev.host === '224.0.23.12' || prev.host === 'localhost' || prev.host === 'virtual-bus'
          ? '192.168.1.50'
          : prev.host;
      const nextPort = mode === 'knxd' ? 6720 : 3671;
      const nextKnxdUrl =
        mode === 'tunneling'
          ? `ipt:${nextHost}:${nextPort}`
          : mode === 'routing'
          ? `iptn:${nextHost}:${nextPort}`
          : mode === 'knxd'
          ? `ip:${nextHost}:${nextPort}`
          : mode === 'virtual'
          ? 'virtual://rest-bus'
          : 'ip:localhost';
      return {
        ...prev,
        mode,
        host: nextHost,
        port: nextPort,
        knxdUrl: nextKnxdUrl,
      };
    });
    setErrors({});
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const validation = validateIpInterfaceConfig(draft, language);
    setErrors(validation);
    if (Object.keys(validation).length > 0) return;

    onSave({
      ...draft,
      updatedAt: new Date().toISOString(),
    });
    onClose();
  };

  const handleResetDefaults = () => {
    setDraft({
      ...DEFAULT_IP_INTERFACE_CONFIG,
      updatedAt: new Date().toISOString(),
    });
    setErrors({});
  };

  const handleCopyCommand = async () => {
    try {
      await navigator.clipboard.writeText(knxdCommand);
      setCopiedCmd(true);
      window.setTimeout(() => setCopiedCmd(false), 1800);
    } catch {
      // Ignore clipboard failures
    }
  };

  const activeModeMeta = MODE_OPTIONS.find((m) => m.id === draft.mode) ?? MODE_OPTIONS[0];

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="ip-iface-title"
      className="fixed inset-0 z-50 bg-slate-950/60 flex items-center justify-center p-4"
    >
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg max-w-2xl w-full max-h-[90vh] flex flex-col overflow-hidden">
        {/* Header */}
        <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-4">
          <div className="flex items-center gap-2">
            <Network className="w-4 h-4 text-sky-700 dark:text-sky-400" aria-hidden="true" />
            <h2 id="ip-iface-title" className="text-sm font-bold text-slate-900 dark:text-slate-100">
              {isEn ? 'KNXnet/IP Interface & Bus Gateway' : 'KNXnet/IP-Interface & Bus-Schnittstelle'}
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={isEn ? 'Close dialog' : 'Dialog schließen'}
            className="p-1 text-slate-500 hover:text-slate-900 dark:hover:text-white rounded"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body */}
        <form onSubmit={handleSubmit} className="flex-1 overflow-y-auto p-5 space-y-5 text-xs">
          {/* Active Runtime Banner (HA or Standalone Server) */}
          {busConnection?.runtime === 'home-assistant' && (
            <div className="p-3 rounded-md border border-emerald-200 dark:border-emerald-900 bg-emerald-50/60 dark:bg-emerald-950/30 space-y-1">
              <div className="font-semibold text-emerald-900 dark:text-emerald-200">
                {isEn
                  ? 'Home Assistant KNX Integration Active'
                  : 'Home Assistant KNX-Schnittstelle aktiv'}
              </div>
              <p className="text-[11px] text-emerald-800 dark:text-emerald-300">
                {isEn
                  ? `LibreKNX routes telegrams and live bus monitoring directly through Home Assistant's native knx (xknx) integration (${busConnection.label}) without occupying a second IP tunnel.`
                  : `LibreKNX nutzt direkt die native Home-Assistant-KNX-Integration (${busConnection.label}) für Telegramme und Bus-Monitor — es wird kein zweiter Tunnel benötigt.`}
              </p>
            </div>
          )}

          {busConnection?.runtime === 'standalone-server' && (
            <div className="p-3 rounded-md border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/50 space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <div className="font-semibold text-slate-900 dark:text-slate-100">
                    {busConnection.connected
                      ? isEn
                        ? `Connected: ${busConnection.label}`
                        : `Verbunden: ${busConnection.label}`
                      : isEn
                      ? 'Standalone Server KNX Bridge'
                      : 'Standalone-Server KNX-Bridge'}
                  </div>
                  <div className="text-[11px] text-slate-500 dark:text-slate-400">
                    {busConnection.connected
                      ? `RX ${busConnection.rxCount ?? 0} · TX ${busConnection.txCount ?? 0}${
                          busConnection.assignedPa ? ` · Bus-PA ${busConnection.assignedPa}` : ''
                        }`
                      : isEn
                      ? 'Save & connect directly from the Node server via KNXnet/IP or knxd.'
                      : 'Verbindet sich direkt vom Node-Server per KNXnet/IP (UDP) oder knxd (TCP) mit dem Bus.'}
                  </div>
                </div>

                <div className="flex items-center gap-2">
                  {onDiscoverGateways && (
                    <button
                      type="button"
                      disabled={discovering}
                      onClick={async () => {
                        setDiscovering(true);
                        setGwMessage(null);
                        try {
                          const list = await onDiscoverGateways();
                          setDiscovered(list);
                          if (list.length === 0) {
                            setGwMessage(
                              isEn
                                ? 'No KNXnet/IP gateway responded to multicast search.'
                                : 'Kein KNXnet/IP-Gateway im lokalen Netzwerk gefunden.'
                            );
                          }
                        } catch (err) {
                          setGwMessage(err instanceof Error ? err.message : 'Suche fehlgeschlagen.');
                        } finally {
                          setDiscovering(false);
                        }
                      }}
                      className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-[11px] font-medium bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded hover:bg-slate-100 dark:hover:bg-slate-700 whitespace-nowrap"
                    >
                      <Search className="w-3.5 h-3.5" aria-hidden="true" />
                      {discovering
                        ? isEn
                          ? 'Searching...'
                          : 'Suche...'
                        : isEn
                        ? 'Discover LAN'
                        : 'Im LAN suchen'}
                    </button>
                  )}

                  {busConnection.connected && onDisconnectGateway ? (
                    <button
                      type="button"
                      onClick={async () => {
                        await onDisconnectGateway();
                        setGwMessage(isEn ? 'Disconnected from bus.' : 'Bus-Verbindung getrennt.');
                      }}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-[11px] font-semibold bg-rose-700 hover:bg-rose-800 text-white rounded whitespace-nowrap"
                    >
                      <Unplug className="w-3.5 h-3.5" aria-hidden="true" />
                      {isEn ? 'Disconnect' : 'Trennen'}
                    </button>
                  ) : (
                    onConnectGateway &&
                    draft.mode !== 'simulator' && (
                      <button
                        type="button"
                        disabled={connecting}
                        onClick={async () => {
                          const validation = validateIpInterfaceConfig(draft, language);
                          setErrors(validation);
                          if (Object.keys(validation).length > 0) return;
                          setConnecting(true);
                          setGwMessage(null);
                          try {
                            const nextCfg = { ...draft, updatedAt: new Date().toISOString() };
                            await onConnectGateway(nextCfg);
                            onSave(nextCfg);
                            setGwMessage(
                              isEn
                                ? `Connected to ${nextCfg.host}:${nextCfg.port}`
                                : `Mit ${nextCfg.host}:${nextCfg.port} verbunden`
                            );
                          } catch (err) {
                            setGwMessage(
                              err instanceof Error ? err.message : 'Verbindung fehlgeschlagen.'
                            );
                          } finally {
                            setConnecting(false);
                          }
                        }}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 text-[11px] font-semibold bg-emerald-700 hover:bg-emerald-800 text-white rounded whitespace-nowrap disabled:opacity-60"
                      >
                        <Plug className="w-3.5 h-3.5" aria-hidden="true" />
                        {connecting
                          ? isEn
                            ? 'Connecting...'
                            : 'Verbinde...'
                          : isEn
                          ? 'Connect now'
                          : 'Jetzt verbinden'}
                      </button>
                    )
                  )}
                </div>
              </div>

              {discovered.length > 0 && (
                <div className="space-y-1 pt-1">
                  <div className="text-[11px] font-medium text-slate-600 dark:text-slate-300">
                    {isEn ? 'Discovered KNXnet/IP Gateways:' : 'Gefundene KNXnet/IP-Gateways:'}
                  </div>
                  <div className="space-y-1">
                    {discovered.map((gw) => (
                      <button
                        key={`${gw.host}:${gw.port}`}
                        type="button"
                        onClick={() =>
                          setDraft((prev) => ({
                            ...prev,
                            mode: gw.supportsTunneling ? 'tunneling' : 'routing',
                            label: gw.name,
                            host: gw.host,
                            port: gw.port,
                          }))
                        }
                        className="w-full text-left px-2.5 py-1.5 text-[11px] rounded border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-sky-50 dark:hover:bg-sky-950/30 flex items-center justify-between"
                      >
                        <span className="font-semibold text-slate-900 dark:text-slate-100">
                          {gw.name}
                        </span>
                        <span className="font-mono text-slate-500">
                          {gw.host}:{gw.port} · PA {gw.physicalAddress}
                        </span>
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {(gwMessage || busConnection.lastError) && (
                <p className="text-[11px] text-slate-600 dark:text-slate-300">
                  {gwMessage || busConnection.lastError}
                </p>
              )}
            </div>
          )}

          {/* Mode selector */}
          <div className="space-y-2">
            <span className="block font-semibold text-slate-900 dark:text-slate-100">
              {isEn ? 'Connection Mode' : 'Verbindungsmodus'}
            </span>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              {MODE_OPTIONS.map((opt) => {
                const active = draft.mode === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => handleModeChange(opt.id)}
                    aria-pressed={active}
                    className={`text-left px-3 py-2.5 rounded-md border transition-colors ${
                      active
                        ? 'border-sky-600 bg-sky-50/70 dark:bg-sky-950/50 text-sky-900 dark:text-sky-100'
                        : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950/40 text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800/60'
                    }`}
                  >
                    <div className="font-semibold">{isEn ? opt.labelEn : opt.labelDe}</div>
                    <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                      {isEn ? opt.hintEn : opt.hintDe}
                    </div>
                  </button>
                );
              })}
            </div>
            <p className="text-[11px] text-slate-500 dark:text-slate-400">
              {isEn ? activeModeMeta.hintEn : activeModeMeta.hintDe}
            </p>
          </div>

          {/* Network & KNX Addressing */}
          <div className="pt-4 border-t border-slate-200 dark:border-slate-800 space-y-3">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label
                  htmlFor="ip-iface-label"
                  className="block font-medium text-slate-700 dark:text-slate-300 mb-1"
                >
                  {isEn ? 'Interface Name' : 'Bezeichnung der Schnittstelle'}
                </label>
                <input
                  id="ip-iface-label"
                  type="text"
                  value={draft.label}
                  onChange={(e) => setDraft((prev) => ({ ...prev, label: e.target.value }))}
                  placeholder="Weinzierl KNX IP Interface 731"
                  className="w-full px-2.5 py-1.5 text-xs bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded text-slate-900 dark:text-slate-100"
                />
              </div>

              <div>
                <label
                  htmlFor="ip-iface-knxd-url"
                  className="block font-medium text-slate-700 dark:text-slate-300 mb-1"
                >
                  {isEn ? 'knxtool Target URL' : 'knxtool Ziel-URL'}
                </label>
                <input
                  id="ip-iface-knxd-url"
                  type="text"
                  value={draft.knxdUrl}
                  onChange={(e) => setDraft((prev) => ({ ...prev, knxdUrl: e.target.value }))}
                  placeholder={effectiveKnxdUrl}
                  className="w-full px-2.5 py-1.5 text-xs font-mono bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded text-slate-900 dark:text-slate-100"
                />
              </div>
            </div>

            {draft.mode !== 'simulator' && draft.mode !== 'virtual' && (
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div className="sm:col-span-2">
                  <label
                    htmlFor="ip-iface-host"
                    className="block font-medium text-slate-700 dark:text-slate-300 mb-1"
                  >
                    {draft.mode === 'routing'
                      ? isEn
                        ? 'Multicast IP Address'
                        : 'Multicast-IP-Adresse'
                      : isEn
                      ? 'Gateway IP Address / Hostname'
                      : 'Gateway IP-Adresse / Hostname'}
                  </label>
                  <input
                    id="ip-iface-host"
                    type="text"
                    value={draft.host}
                    onChange={(e) => setDraft((prev) => ({ ...prev, host: e.target.value }))}
                    placeholder="192.168.1.50"
                    className={`w-full px-2.5 py-1.5 text-xs font-mono tabular-nums bg-white dark:bg-slate-950 border rounded text-slate-900 dark:text-slate-100 ${
                      errors.host
                        ? 'border-rose-500'
                        : 'border-slate-200 dark:border-slate-700'
                    }`}
                  />
                  {errors.host && <p className="text-[11px] text-rose-600 mt-1">{errors.host}</p>}
                </div>

                <div>
                  <label
                    htmlFor="ip-iface-port"
                    className="block font-medium text-slate-700 dark:text-slate-300 mb-1"
                  >
                    {draft.mode === 'knxd' ? 'TCP-Port' : 'UDP-Port'}
                  </label>
                  <input
                    id="ip-iface-port"
                    type="number"
                    min={1}
                    max={65535}
                    value={draft.port}
                    onChange={(e) =>
                      setDraft((prev) => ({ ...prev, port: Number(e.target.value) || 0 }))
                    }
                    className={`w-full px-2.5 py-1.5 text-xs font-mono tabular-nums bg-white dark:bg-slate-950 border rounded text-slate-900 dark:text-slate-100 ${
                      errors.port
                        ? 'border-rose-500'
                        : 'border-slate-200 dark:border-slate-700'
                    }`}
                  />
                  {errors.port && <p className="text-[11px] text-rose-600 mt-1">{errors.port}</p>}
                </div>
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label
                  htmlFor="ip-iface-pa"
                  className="block font-medium text-indigo-700 dark:text-indigo-400 mb-1"
                >
                  {isEn
                    ? 'Local Bus Physical Address (PA)'
                    : 'Lokale Physikalische Adresse (PA)'}
                </label>
                <input
                  id="ip-iface-pa"
                  type="text"
                  value={draft.localPhysicalAddress}
                  onChange={(e) =>
                    setDraft((prev) => ({ ...prev, localPhysicalAddress: e.target.value }))
                  }
                  placeholder="1.1.254"
                  className={`w-full px-2.5 py-1.5 text-xs font-mono tabular-nums bg-white dark:bg-slate-950 border rounded text-slate-900 dark:text-slate-100 ${
                    errors.localPhysicalAddress
                      ? 'border-rose-500'
                      : 'border-slate-200 dark:border-slate-700'
                  }`}
                />
                {errors.localPhysicalAddress && (
                  <p className="text-[11px] text-rose-600 mt-1">{errors.localPhysicalAddress}</p>
                )}
              </div>

              {draft.mode !== 'simulator' && draft.mode !== 'virtual' && (
                <div>
                  <label
                    htmlFor="ip-iface-tunnel-range"
                    className="block font-medium text-indigo-700 dark:text-indigo-400 mb-1"
                  >
                    {isEn
                      ? 'Tunnel Client PA Range (knxd -E)'
                      : 'Tunnel-Client PA-Bereich (knxd -E)'}
                  </label>
                  <input
                    id="ip-iface-tunnel-range"
                    type="text"
                    value={draft.tunnelClientRange}
                    onChange={(e) =>
                      setDraft((prev) => ({ ...prev, tunnelClientRange: e.target.value }))
                    }
                    placeholder="1.1.200:8"
                    className={`w-full px-2.5 py-1.5 text-xs font-mono tabular-nums bg-white dark:bg-slate-950 border rounded text-slate-900 dark:text-slate-100 ${
                      errors.tunnelClientRange
                        ? 'border-rose-500'
                        : 'border-slate-200 dark:border-slate-700'
                    }`}
                  />
                  {errors.tunnelClientRange && (
                    <p className="text-[11px] text-rose-600 mt-1">{errors.tunnelClientRange}</p>
                  )}
                </div>
              )}
            </div>

            {busConnection?.runtime === 'standalone-server' && draft.mode === 'virtual' && (
              <div className="p-3 rounded-md border border-sky-200 dark:border-sky-900 bg-sky-50/50 dark:bg-sky-950/25 space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <Cpu className="w-4 h-4 text-sky-700 dark:text-sky-400" aria-hidden="true" />
                    <span className="font-semibold text-slate-900 dark:text-slate-100">
                      {isEn
                        ? `Virtual Rest-Bus Devices (${virtualDevices.length})`
                        : `Virtuelle Bus-Teilnehmer (${virtualDevices.length})`}
                    </span>
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    <button
                      type="button"
                      disabled={loadingVirtual}
                      onClick={async () => {
                        setLoadingVirtual(true);
                        try {
                          const next = await seedVirtualBusFromProject(project);
                          setVirtualDevices(next);
                          setGwMessage(
                            isEn
                              ? `Virtual bus seeded with ${next.length} devices from active project.`
                              : `Virtueller Bus mit ${next.length} Geräten aus dem Projekt befüllt.`
                          );
                        } finally {
                          setLoadingVirtual(false);
                        }
                      }}
                      className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded hover:bg-slate-100 dark:hover:bg-slate-800 whitespace-nowrap"
                    >
                      <RefreshCw className="w-3 h-3" aria-hidden="true" />
                      {isEn ? 'Seed from Project' : 'Aus Projekt befüllen'}
                    </button>
                    <button
                      type="button"
                      disabled={loadingVirtual}
                      onClick={async () => {
                        setLoadingVirtual(true);
                        try {
                          const next = await resetVirtualBusDevices();
                          setVirtualDevices(next);
                          setGwMessage(
                            isEn ? 'Virtual bus reset to default demo hardware.' : 'Virtueller Bus auf Standardgeräte zurückgesetzt.'
                          );
                        } finally {
                          setLoadingVirtual(false);
                        }
                      }}
                      className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded hover:bg-slate-100 dark:hover:bg-slate-800 whitespace-nowrap"
                    >
                      <RotateCcw className="w-3 h-3" aria-hidden="true" />
                      {isEn ? 'Reset Defaults' : 'Standard-Bus'}
                    </button>
                  </div>
                </div>
                <p className="text-[11px] text-slate-600 dark:text-slate-400">
                  {isEn
                    ? 'Responds to DeviceDescriptor, PropertyRead, MemoryRead/Write, OpenKNX OFM Obj. 159, Bus-Scan, Bus-Recovery, and GroupValueRead.'
                    : 'Antwortet per cEMI auf Bus-Scan, Bus-Recovery, Speicher-/Property-Reads, Programmierung und OpenKNX OFM Obj. 159.'}
                </p>
                <div className="divide-y divide-slate-200 dark:divide-slate-800 border border-slate-200 dark:border-slate-800 rounded bg-white dark:bg-slate-900 max-h-44 overflow-y-auto">
                  {virtualDevices.map((vdev) => (
                    <div
                      key={vdev.physicalAddress}
                      className="px-3 py-2 flex flex-wrap items-center justify-between gap-2 text-[11px]"
                    >
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <span className="font-mono font-semibold text-indigo-700 dark:text-indigo-400">
                            {vdev.physicalAddress}
                          </span>
                          <span className="font-medium text-slate-900 dark:text-slate-100 truncate">
                            {vdev.name}
                          </span>
                          {vdev.hasOpenKnxOfm && (
                            <span className="px-1.5 py-0.5 text-[10px] font-mono bg-emerald-100 dark:bg-emerald-950 text-emerald-800 dark:text-emerald-300 rounded">
                              OFM
                            </span>
                          )}
                        </div>
                        <div className="text-[10px] text-slate-500 dark:text-slate-400 font-mono">
                          {vdev.manufacturerName} · Maske {vdev.maskVersion} ·{' '}
                          {vdev.groupAddresses.length > 0
                            ? `GAs: ${vdev.groupAddresses.join(', ')}`
                            : 'Keine GAs'}
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={async () => {
                          const next = await toggleVirtualBusProgMode(vdev.physicalAddress);
                          setVirtualDevices(next);
                        }}
                        aria-pressed={vdev.programmingMode}
                        className={`inline-flex items-center gap-1 px-2 py-1 rounded text-[11px] font-medium border whitespace-nowrap ${
                          vdev.programmingMode
                            ? 'bg-rose-600 text-white border-rose-700'
                            : 'bg-slate-50 dark:bg-slate-800 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-700'
                        }`}
                      >
                        <Radio className="w-3 h-3" aria-hidden="true" />
                        {vdev.programmingMode ? 'Prog-LED AN' : 'Prog-LED AUS'}
                      </button>
                    </div>
                  ))}
                </div>
              </div>
            )}

            <div>
              <label
                htmlFor="ip-iface-bridge"
                className="block font-medium text-slate-700 dark:text-slate-300 mb-1"
              >
                {isEn
                  ? 'Optional Local WebSocket / HTTP Bridge URL (for Browser Mode)'
                  : 'Optionale lokale WebSocket-/HTTP-Bridge URL (für Browser-Betrieb)'}
              </label>
              <input
                id="ip-iface-bridge"
                type="text"
                value={draft.bridgeWsUrl}
                onChange={(e) => setDraft((prev) => ({ ...prev, bridgeWsUrl: e.target.value }))}
                placeholder="ws://localhost:8080"
                className={`w-full px-2.5 py-1.5 text-xs font-mono bg-white dark:bg-slate-950 border rounded text-slate-900 dark:text-slate-100 ${
                  errors.bridgeWsUrl
                    ? 'border-rose-500'
                    : 'border-slate-200 dark:border-slate-700'
                }`}
              />
              {errors.bridgeWsUrl ? (
                <p className="text-[11px] text-rose-600 mt-1">{errors.bridgeWsUrl}</p>
              ) : (
                <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-1">
                  {isEn
                    ? 'Web browsers cannot open raw UDP 3671 sockets directly. Use Linux knxd / Electron / Tauri for direct LAN access or connect a local WebSocket bridge.'
                    : 'Webbrowser können aus Sicherheitsgründen keine rohen UDP-Sockets (Port 3671) öffnen. Für direkten Buszugriff Linux knxd, Tauri/Electron oder eine lokale WebSocket-Bridge nutzen.'}
                </p>
              )}
            </div>
          </div>

          {/* Project IP Hardware Devices */}
          {projectIpDevices.length > 0 && (
            <div className="pt-4 border-t border-slate-200 dark:border-slate-800 space-y-2">
              <span className="block font-semibold text-slate-900 dark:text-slate-100">
                {isEn
                  ? 'IP Interfaces / Routers in Active Project'
                  : 'IP-Schnittstellen / Router im aktuellen Projekt'}
              </span>
              <div className="divide-y divide-slate-200 dark:divide-slate-800 border border-slate-200 dark:border-slate-800 rounded-md">
                {projectIpDevices.map((dev) => {
                  const pa = formatPhysicalAddress(
                    dev.areaAddress,
                    dev.lineAddress,
                    dev.deviceAddress
                  );
                  return (
                    <div
                      key={dev.id}
                      className="px-3 py-2 flex flex-wrap items-center justify-between gap-2 bg-slate-50/70 dark:bg-slate-950/40"
                    >
                      <div className="min-w-0">
                        <div className="flex items-center gap-2 text-xs">
                          <span className="font-mono font-semibold text-indigo-700 dark:text-indigo-400 tabular-nums">
                            PA {pa}
                          </span>
                          <span className="font-medium text-slate-900 dark:text-slate-100 truncate">
                            {dev.name}
                          </span>
                        </div>
                        <div className="text-[11px] text-slate-500 dark:text-slate-400">
                          {dev.manufacturer} · {dev.orderNumber}
                          {dev.parameters.length > 0 &&
                            ` · ${dev.parameters.map((p) => `${p.label}: ${String(p.value)}`).join(' · ')}`}
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          onOpenDeviceParameters(dev.id);
                          onClose();
                        }}
                        className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded hover:bg-slate-100 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 whitespace-nowrap shrink-0"
                      >
                        <Sliders className="w-3 h-3" aria-hidden="true" />
                        {isEn ? 'Device Parameters' : 'Geräteparameter öffnen'}
                      </button>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {/* Live knxd Daemon Command */}
          <div className="pt-4 border-t border-slate-200 dark:border-slate-800 space-y-2">
            <div className="flex items-center justify-between gap-2">
              <span className="font-semibold text-slate-900 dark:text-slate-100">
                {isEn ? 'Generated Linux knxd Command' : 'Generierter Linux knxd-Startbefehl'}
              </span>
              <button
                type="button"
                onClick={handleCopyCommand}
                className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 rounded whitespace-nowrap"
              >
                {copiedCmd ? (
                  <>
                    <Check className="w-3 h-3 text-emerald-600" aria-hidden="true" />
                    {isEn ? 'Copied' : 'Kopiert'}
                  </>
                ) : (
                  <>
                    <Copy className="w-3 h-3" aria-hidden="true" />
                    {isEn ? 'Copy' : 'Kopieren'}
                  </>
                )}
              </button>
            </div>
            <pre className="p-3 bg-slate-950 text-slate-100 rounded-md font-mono text-[11px] overflow-x-auto">
              {knxdCommand}
            </pre>
          </div>

          {/* Footer Actions */}
          <div className="pt-4 border-t border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3">
            <button
              type="button"
              onClick={handleResetDefaults}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-md whitespace-nowrap"
            >
              <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
              {isEn ? 'Reset Defaults' : 'Standardwerte'}
            </button>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={onClose}
                className="px-3 py-1.5 text-xs font-medium bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700 rounded-md whitespace-nowrap"
              >
                {isEn ? 'Cancel' : 'Abbrechen'}
              </button>
              <button
                type="submit"
                className="px-4 py-1.5 text-xs font-semibold bg-sky-700 hover:bg-sky-800 text-white rounded-md whitespace-nowrap"
              >
                {isEn ? 'Save Interface' : 'Schnittstelle speichern'}
              </button>
            </div>
          </div>
        </form>
      </div>
    </div>
  );
};
