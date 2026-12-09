import { useEffect, useMemo, useRef, useState } from 'react';
import {
  BuildingSpace,
  CatalogItem,
  ComObjectFlags,
  DptCode,
  KnxBusProgramResult,
  KnxDevice,
  KnxIpInterfaceConfig,
  KnxProject,
  KnxTelegram,
  KnxprojImportDiagnostics,
  Language,
  WorkspaceTab,
} from './types/knx';
import { DEMO_PROJECTS, KNX_CATALOG, createInitialTelegrams } from './utils/starterData';
import { checkDptCompatibility, parseGroupAddress } from './utils/knxDpt';
import {
  exportGroupAddressesToEsf,
  exportProjectToKnxprojBytes,
} from './utils/knxprojParser';
import {
  mergeRecoveredIntoProject,
  reconstructProjectFromBusRecovery,
} from './utils/knxBusRecovery';
import { CommissioningPlan, generateCommissioningPlan } from './utils/knxCommissioning';
import {
  formatInterfaceSummary,
  loadIpInterfaceConfig,
  saveIpInterfaceConfig,
} from './utils/ipInterfaceConfig';
import {
  BusConnectionInfo,
  connectStandaloneGateway,
  detectRuntimeEnvironment,
  disconnectStandaloneGateway,
  discoverStandaloneGateways,
  loadRemoteWorkspaceData,
  programBusDevice,
  saveRemoteCatalog,
  saveRemoteIpInterface,
  saveRemoteProjects,
  sendBusTelegram,
  subscribeLiveBusEvents,
} from './utils/knxTransportBridge';
import { mergeCatalogItems } from './utils/catalogBackup';
import {
  applyCatalogProductToDevice,
  instantiateCatalogDevice,
} from './utils/parameterConditions';
import {
  ProjectHistoryMap,
  ProjectVersionSnapshot,
  clearProjectHistoryExceptCurrent,
  ensureBaselineSnapshots,
  formatLastModified,
  loadProjectHistory,
  recordProjectSnapshot,
  removeProjectHistory,
  saveProjectHistory,
} from './utils/versionHistory';
import { TopBar } from './components/TopBar';
import { SubToolbar } from './components/SubToolbar';
import { ProjectsView } from './components/ProjectsView';
import { BuildingsView } from './components/BuildingsView';
import { TopologyView } from './components/TopologyView';
import { ParametersView } from './components/ParametersView';
import { GroupAddressesView } from './components/GroupAddressesView';
import { BusMonitorView } from './components/BusMonitorView';
import { PropertiesInspector } from './components/PropertiesInspector';
import { ResizableSplitHandle } from './components/ResizableDivider';
import { ImportExportModal, ImportModalTab } from './components/ImportExportModal';
import { CatalogModal } from './components/CatalogModal';
import { LinuxOpenSourceModal } from './components/LinuxOpenSourceModal';
import { IpInterfaceModal } from './components/IpInterfaceModal';
import { DeviceProgrammingModal } from './components/DeviceProgrammingModal';
import { BusScanModal } from './components/BusScanModal';

const STORAGE_KEY_PROJECTS = 'libreknx_projects_v1';
const STORAGE_KEY_ACTIVE = 'libreknx_active_id_v1';
const STORAGE_KEY_CATALOG = 'libreknx_custom_catalog_v1';
const STORAGE_KEY_INSPECTOR_W = 'libreknx_inspector_w_v1';

const normalizeFormatLabel = (raw?: string): string => {
  if (!raw) return 'KNX XML v21';
  const match = raw.match(/Schema\s+(\d+)/i);
  if (match) return `KNX XML v${match[1]}`;
  return raw;
};

export default function App() {
  const [projects, setProjects] = useState<KnxProject[]>(() => {
    try {
      const saved = localStorage.getItem(STORAGE_KEY_PROJECTS);
      if (saved) {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed) && parsed.length > 0) {
          return parsed.map((p: KnxProject) => ({
            ...p,
            etsVersion: normalizeFormatLabel(p.etsVersion),
          }));
        }
      }
    } catch {
      // Ignore invalid localStorage
    }
    return DEMO_PROJECTS;
  });

  const [activeProjectId, setActiveProjectId] = useState<string>(() => {
    try {
      const savedId = localStorage.getItem(STORAGE_KEY_ACTIVE);
      if (savedId) return savedId;
    } catch {
      // Ignore
    }
    return DEMO_PROJECTS[0].id;
  });

  const activeProject = useMemo(
    () => projects.find((p) => p.id === activeProjectId) ?? projects[0],
    [projects, activeProjectId]
  );

  const [activeTab, setActiveTab] = useState<WorkspaceTab>('topology');
  const [selectedDeviceId, setSelectedDeviceId] = useState<string | null>(
    activeProject.devices[2]?.id ?? activeProject.devices[0]?.id ?? null
  );
  const [searchQuery, setSearchQuery] = useState('');
  const [language, setLanguage] = useState<Language>('de');
  const [isDark, setIsDark] = useState(false);

  const [telegrams, setTelegrams] = useState<KnxTelegram[]>(() => createInitialTelegrams());
  const [isRecording, setIsRecording] = useState(true);

  const [isImportOpen, setIsImportOpen] = useState(false);
  const [importModalTab, setImportModalTab] = useState<ImportModalTab>('knxproj');
  const [initialMergeProjectIds, setInitialMergeProjectIds] = useState<string[]>([]);
  const [catalogContextRoomId, setCatalogContextRoomId] = useState<string | undefined>(undefined);
  const [catalogTargetDeviceId, setCatalogTargetDeviceId] = useState<string | null>(null);
  const [isCatalogOpen, setIsCatalogOpen] = useState(false);
  const [isLinuxGuideOpen, setIsLinuxGuideOpen] = useState(false);
  const [isIpInterfaceOpen, setIsIpInterfaceOpen] = useState(false);
  const [isBusScanOpen, setIsBusScanOpen] = useState(false);
  const [programmingDeviceId, setProgrammingDeviceId] = useState<string | null>(null);
  const [ipInterfaceConfig, setIpInterfaceConfig] = useState<KnxIpInterfaceConfig>(() =>
    loadIpInterfaceConfig()
  );
  const [statusBanner, setStatusBanner] = useState<string | null>(null);
  const [customCatalog, setCustomCatalog] = useState<CatalogItem[]>(() => {
    try {
      const saved = localStorage.getItem(STORAGE_KEY_CATALOG);
      if (saved) {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed)) return parsed;
      }
    } catch {
      // Ignore invalid localStorage
    }
    return [];
  });

  const [inspectorWidth, setInspectorWidth] = useState<number>(() => {
    try {
      const saved = Number(localStorage.getItem(STORAGE_KEY_INSPECTOR_W));
      if (Number.isFinite(saved) && saved >= 300 && saved <= 580) return saved;
    } catch {
      // Ignore
    }
    return 348;
  });

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY_INSPECTOR_W, String(inspectorWidth));
    } catch {
      // Ignore
    }
  }, [inspectorWidth]);

  const [busConnection, setBusConnection] = useState<BusConnectionInfo>({
    runtime: 'browser-only',
    connected: false,
    connecting: false,
    label: 'Browser-Simulator (Offline)',
  });
  const remoteHydratedRef = useRef(false);
  const activeProjectRef = useRef(activeProject);
  activeProjectRef.current = activeProject;
  const isRecordingRef = useRef(isRecording);
  isRecordingRef.current = isRecording;

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const env = await detectRuntimeEnvironment();
      if (cancelled) return;
      setBusConnection(env);
      if (env.runtime !== 'browser-only') {
        const remote = await loadRemoteWorkspaceData(env.runtime);
        if (cancelled) return;
        if (remote?.projects && remote.projects.length > 0) {
          const normalized = remote.projects.map((p) => ({
            ...p,
            etsVersion: normalizeFormatLabel(p.etsVersion),
          }));
          setProjects(normalized);
          setActiveProjectId((curr) =>
            normalized.some((p) => p.id === curr) ? curr : normalized[0].id
          );
          setSelectedDeviceId(normalized[0].devices[0]?.id ?? null);
        }
        if (remote?.catalog) {
          setCustomCatalog(remote.catalog);
        }
        if (remote?.ipInterface) {
          setIpInterfaceConfig(saveIpInterfaceConfig(remote.ipInterface));
        }
        remoteHydratedRef.current = true;
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (busConnection.runtime === 'browser-only') return;
    return subscribeLiveBusEvents(
      busConnection.runtime,
      (addr) => {
        const ga = activeProjectRef.current.groupAddresses.find((g) => g.address === addr);
        return ga ? { name: ga.name, dpt: ga.dpt } : undefined;
      },
      {
        onTelegram: (tel) => {
          if (!isRecordingRef.current) return;
          setTelegrams((prev) =>
            prev.some((item) => item.id === tel.id) ? prev : [tel, ...prev].slice(0, 200)
          );
        },
        onStatus: (st) => {
          setBusConnection(st);
        },
      }
    );
  }, [busConnection.runtime]);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY_PROJECTS, JSON.stringify(projects));
      localStorage.setItem(STORAGE_KEY_ACTIVE, activeProject.id);
    } catch {
      // Ignore storage quota errors
    }
    if (!remoteHydratedRef.current || busConnection.runtime === 'browser-only') return;
    const timer = window.setTimeout(() => {
      void saveRemoteProjects(busConnection.runtime, projects).catch(() => {});
    }, 350);
    return () => window.clearTimeout(timer);
  }, [projects, activeProject.id, busConnection.runtime]);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY_CATALOG, JSON.stringify(customCatalog));
    } catch {
      // Ignore storage quota errors
    }
    if (!remoteHydratedRef.current || busConnection.runtime === 'browser-only') return;
    const timer = window.setTimeout(() => {
      void saveRemoteCatalog(busConnection.runtime, customCatalog).catch(() => {});
    }, 350);
    return () => window.clearTimeout(timer);
  }, [customCatalog, busConnection.runtime]);

  const [projectHistory, setProjectHistory] = useState<ProjectHistoryMap>(() =>
    ensureBaselineSnapshots(loadProjectHistory(), projects, 'Ausgangsstand')
  );

  useEffect(() => {
    saveProjectHistory(projectHistory);
  }, [projectHistory]);

  useEffect(() => {
    if (isDark) {
      document.documentElement.classList.add('dark');
    } else {
      document.documentElement.classList.remove('dark');
    }
  }, [isDark]);

  const showNotice = (msg: string) => {
    setStatusBanner(msg);
    window.setTimeout(() => {
      setStatusBanner((curr) => (curr === msg ? null : curr));
    }, 4500);
  };

  const updateActiveProject = (
    updater: (prev: KnxProject) => KnxProject,
    historyLabel = 'Projektänderung'
  ) => {
    const timestamp = new Date().toISOString();
    const current = projects.find((p) => p.id === activeProject.id) ?? activeProject;
    const nextProject: KnxProject = {
      ...updater(current),
      lastModified: timestamp,
    };

    setProjects((prevList) =>
      prevList.map((p) => (p.id === current.id ? nextProject : p))
    );
    setProjectHistory((prevHistory) => {
      const withBaseline = ensureBaselineSnapshots(prevHistory, [current], 'Ausgangsstand');
      return recordProjectSnapshot(withBaseline, nextProject, historyLabel);
    });
  };

  const handleSaveManualSnapshot = (label?: string) => {
    const note = label || 'Manueller Schnappschuss';
    const snapshotTime = new Date().toISOString();
    const stampedProject: KnxProject = {
      ...activeProject,
      lastModified: snapshotTime,
    };
    setProjects((prevList) =>
      prevList.map((p) => (p.id === activeProject.id ? stampedProject : p))
    );
    setProjectHistory((prevHistory) =>
      recordProjectSnapshot(prevHistory, stampedProject, note, { force: true })
    );
    showNotice(`Schnappschuss „${note}“ (${formatLastModified(snapshotTime, language)}) gespeichert.`);
  };

  const handleRevertVersion = (entry: ProjectVersionSnapshot) => {
    const restored = structuredClone(entry.snapshot);
    setProjects((prevList) =>
      prevList.map((p) => (p.id === activeProject.id ? restored : p))
    );
    setProjectHistory((prevHistory) =>
      recordProjectSnapshot(
        prevHistory,
        restored,
        `Wiederhergestellt (${formatLastModified(entry.lastModified, language)})`,
        { force: true }
      )
    );
    setSelectedDeviceId((curr) =>
      curr && restored.devices.some((d) => d.id === curr)
        ? curr
        : restored.devices[0]?.id ?? null
    );
    showNotice(
      `Projekt „${restored.name}“ auf Stand vom ${formatLastModified(entry.lastModified, language)} wiederhergestellt.`
    );
  };

  const handleClearProjectHistory = () => {
    setProjectHistory((prevHistory) =>
      clearProjectHistoryExceptCurrent(prevHistory, activeProject, 'Aktueller Stand')
    );
    showNotice('Ältere Versionsstände für dieses Projekt wurden entfernt.');
  };

  const selectedDevice =
    activeProject.devices.find((d) => d.id === selectedDeviceId) ?? null;

  const handleUpdateDevice = (updated: KnxDevice) => {
    const addr = `${updated.areaAddress}.${updated.lineAddress}.${updated.deviceAddress}`;
    updateActiveProject(
      (proj) => ({
        ...proj,
        devices: proj.devices.map((d) => (d.id === updated.id ? updated : d)),
      }),
      `Gerät PA ${addr} (${updated.name}) geändert`
    );
  };

  const handleDeleteDevice = (deviceId: string) => {
    const target = activeProject.devices.find((d) => d.id === deviceId);
    updateActiveProject(
      (proj) => ({
        ...proj,
        devices: proj.devices.filter((d) => d.id !== deviceId),
      }),
      target ? `Gerät ${target.name} entfernt` : 'Gerät entfernt'
    );
    if (selectedDeviceId === deviceId) {
      setSelectedDeviceId(null);
    }
    showNotice('Gerät wurde aus dem Projekt entfernt.');
  };

  const handleApplyProgramResult = (deviceId: string, result: KnxBusProgramResult) => {
    const dev = activeProject.devices.find((d) => d.id === deviceId);
    if (!dev) return;
    const keys = Object.keys(result.updatedProgramming);
    if (keys.length > 0) {
      updateActiveProject(
        (proj) => ({
          ...proj,
          devices: proj.devices.map((d) =>
            d.id === deviceId
              ? {
                  ...d,
                  programming: {
                    ...d.programming,
                    ...result.updatedProgramming,
                  },
                }
              : d
          ),
        }),
        `Bus-Programmierung PA ${result.physicalAddress}`
      );
    }
    showNotice(result.summary);
  };

  const handleProgramDevice = (
    deviceId: string,
    mode: 'full' | 'partial' = 'full'
  ): CommissioningPlan | null => {
    const dev = activeProject.devices.find((d) => d.id === deviceId);
    if (!dev) return null;

    const nextSeq =
      telegrams.reduce((max, item) => (item.sequence > max ? item.sequence : max), 0) + 1;
    const plan = generateCommissioningPlan(dev, activeProject, mode, nextSeq, ipInterfaceConfig);

    if (busConnection.connected && busConnection.runtime !== 'browser-only') {
      showNotice(`Starte Bus-Programmierung für PA ${plan.physicalAddress}...`);
      void programBusDevice(busConnection.runtime, busConnection, dev, activeProject, mode)
        .then((res) => {
          handleApplyProgramResult(deviceId, res);
        })
        .catch((err) => {
          showNotice(
            err instanceof Error ? err.message : `Bus-Programmierung für PA ${plan.physicalAddress} fehlgeschlagen.`
          );
        });
      return plan;
    }

    updateActiveProject(
      (proj) => ({
        ...proj,
        devices: proj.devices.map((d) =>
          d.id === deviceId
            ? {
                ...d,
                programming: { Adr: true, Prg: true, Par: true, Grp: true, Cfg: true },
              }
            : d
        ),
      }),
      `Gerät PA ${dev.areaAddress}.${dev.lineAddress}.${dev.deviceAddress} offline vorgemerkt`
    );

    if (isRecording && plan.generatedTelegrams.length > 0) {
      setTelegrams((prev) => [...plan.generatedTelegrams.slice().reverse(), ...prev].slice(0, 200));
    }

    showNotice(
      `Offline-Simulation: PA ${dev.areaAddress}.${dev.lineAddress}.${dev.deviceAddress} (${dev.name}) als programmiert markiert (kein aktives Bus-Gateway).`
    );
    return plan;
  };

  const handleProgramAllLine = (areaAddr: number, lineAddr: number) => {
    updateActiveProject(
      (proj) => ({
        ...proj,
        devices: proj.devices.map((d) =>
          d.areaAddress === areaAddr && d.lineAddress === lineAddr
            ? {
                ...d,
                programming: { Adr: true, Prg: true, Par: true, Grp: true, Cfg: true },
              }
            : d
        ),
      }),
      `Linie ${areaAddr}.${lineAddr} programmiert`
    );
    showNotice(`Alle Teilnehmer auf Linie ${areaAddr}.${lineAddr} programmiert.`);
  };

  const handleLinkGroupAddress = (
    deviceId: string,
    comObjectId: string,
    groupAddressId: string
  ): boolean => {
    const dev = activeProject.devices.find((d) => d.id === deviceId);
    const co = dev?.comObjects.find((c) => c.id === comObjectId);
    const ga = activeProject.groupAddresses.find((g) => g.id === groupAddressId);
    if (!dev || !co || !ga) return false;

    const compat = checkDptCompatibility(co.dpt, ga.dpt, co.objectSize, ga.address);
    if (!compat.compatible) {
      showNotice(compat.reason ?? 'Inkompatibler Datentyp (DPT) — Verknüpfung verhindert.');
      return false;
    }

    updateActiveProject(
      (proj) => ({
        ...proj,
        devices: proj.devices.map((d) => {
          if (d.id !== deviceId) return d;
          return {
            ...d,
            programming: { ...d.programming, Grp: false },
            comObjects: d.comObjects.map((item) => {
              if (item.id !== comObjectId) return item;
              if (item.groupAddressIds.includes(groupAddressId)) return item;
              return {
                ...item,
                groupAddressIds: [...item.groupAddressIds, groupAddressId],
                sendingGroupAddressId: item.sendingGroupAddressId ?? groupAddressId,
              };
            }),
          };
        }),
      }),
      `GA ${ga.address} mit KO ${co.number} verknüpft`
    );
    return true;
  };

  const handleUnlinkGroupAddress = (
    deviceId: string,
    comObjectId: string,
    groupAddressId: string
  ) => {
    updateActiveProject((proj) => ({
      ...proj,
      devices: proj.devices.map((dev) => {
        if (dev.id !== deviceId) return dev;
        return {
          ...dev,
          programming: { ...dev.programming, Grp: false },
          comObjects: dev.comObjects.map((co) => {
            if (co.id !== comObjectId) return co;
            const remaining = co.groupAddressIds.filter((id) => id !== groupAddressId);
            return {
              ...co,
              groupAddressIds: remaining,
              sendingGroupAddressId:
                co.sendingGroupAddressId === groupAddressId
                  ? remaining[0]
                  : co.sendingGroupAddressId,
            };
          }),
        };
      }),
    }));
  };

  const handleToggleComFlag = (
    deviceId: string,
    comObjectId: string,
    flag: keyof ComObjectFlags
  ) => {
    updateActiveProject((proj) => ({
      ...proj,
      devices: proj.devices.map((dev) => {
        if (dev.id !== deviceId) return dev;
        return {
          ...dev,
          programming: { ...dev.programming, Par: false },
          comObjects: dev.comObjects.map((co) => {
            if (co.id !== comObjectId) return co;
            return {
              ...co,
              flags: { ...co.flags, [flag]: !co.flags[flag] },
            };
          }),
        };
      }),
    }));
  };

  const handleAddGroupAddress = (
    address: string,
    name: string,
    dpt: DptCode,
    description: string
  ) => {
    const parsed = parseGroupAddress(address);
    if (!parsed) return;
    const newGaId = `GA-${parsed.main}-${parsed.middle}-${parsed.sub}-${Date.now().toString(36)}`;

    updateActiveProject(
      (proj) => {
        const nextRanges = [...proj.groupRanges];
        if (!nextRanges.some((r) => r.level === 'main' && r.mainNumber === parsed.main)) {
          nextRanges.push({
            id: `GR-M-${parsed.main}`,
            level: 'main',
            start: parsed.main << 11,
            end: (parsed.main << 11) + 2047,
            mainNumber: parsed.main,
            name: `Hauptgruppe ${parsed.main}`,
          });
        }
        if (
          !nextRanges.some(
            (r) =>
              r.level === 'middle' &&
              r.mainNumber === parsed.main &&
              r.middleNumber === parsed.middle
          )
        ) {
          nextRanges.push({
            id: `GR-MID-${parsed.main}-${parsed.middle}`,
            level: 'middle',
            start: (parsed.main << 11) | (parsed.middle << 8),
            end: ((parsed.main << 11) | (parsed.middle << 8)) + 255,
            mainNumber: parsed.main,
            middleNumber: parsed.middle,
            name: `Mittelgruppe ${parsed.main}/${parsed.middle}`,
          });
        }

        return {
          ...proj,
          groupRanges: nextRanges,
          groupAddresses: [
            ...proj.groupAddresses,
            {
              id: newGaId,
              main: parsed.main,
              middle: parsed.middle,
              sub: parsed.sub,
              address: `${parsed.main}/${parsed.middle}/${parsed.sub}`,
              name,
              dpt,
              description,
            },
          ],
        };
      },
      `Gruppenadresse ${address} angelegt`
    );
    showNotice(`Gruppenadresse ${address} (${name}) angelegt.`);
  };

  const handleDeleteGroupAddress = (gaId: string) => {
    const ga = activeProject.groupAddresses.find((g) => g.id === gaId);
    updateActiveProject(
      (proj) => ({
        ...proj,
        groupAddresses: proj.groupAddresses.filter((g) => g.id !== gaId),
        devices: proj.devices.map((d) => ({
          ...d,
          comObjects: d.comObjects.map((co) => ({
            ...co,
            groupAddressIds: co.groupAddressIds.filter((id) => id !== gaId),
          })),
        })),
      }),
      ga ? `Gruppenadresse ${ga.address} gelöscht` : 'Gruppenadresse gelöscht'
    );
  };

  const handleAddSpace = (
    name: string,
    type: BuildingSpace['type'],
    parentId: string | null
  ) => {
    updateActiveProject((proj) => ({
      ...proj,
      spaces: [
        ...proj.spaces,
        {
          id: `SP-${Date.now().toString(36)}`,
          name,
          type,
          parentId: type === 'Building' ? null : parentId,
        },
      ],
    }));
  };

  const handleAddLine = (
    areaId: string,
    address: number,
    name: string,
    medium: 'TP' | 'IP' | 'RF'
  ) => {
    updateActiveProject((proj) => ({
      ...proj,
      lines: [
        ...proj.lines,
        {
          id: `L-${Date.now().toString(36)}`,
          areaId,
          address,
          name,
          medium,
        },
      ],
    }));
  };

  const handleAddDeviceFromCatalog = (
    item: CatalogItem,
    areaAddr: number,
    lineAddr: number,
    roomId?: string
  ) => {
    const usedAddrs = new Set(
      activeProject.devices
        .filter((d) => d.areaAddress === areaAddr && d.lineAddress === lineAddr)
        .map((d) => d.deviceAddress)
    );
    let nextAddr = 1;
    while (usedAddrs.has(nextAddr) && nextAddr < 255) {
      nextAddr += 1;
    }

    const newId = `D-${Date.now().toString(36)}`;
    const newDevice = instantiateCatalogDevice(
      item,
      newId,
      areaAddr,
      lineAddr,
      nextAddr,
      roomId
    );

    updateActiveProject(
      (proj) => ({
        ...proj,
        devices: [...proj.devices, newDevice],
      }),
      `Gerät ${item.name} (${areaAddr}.${lineAddr}.${nextAddr}) hinzugefügt`
    );
    setSelectedDeviceId(newId);
    showNotice(`${item.name} als ${areaAddr}.${lineAddr}.${nextAddr} hinzugefügt.`);
  };

  const handleImportCatalogItems = (items: CatalogItem[], sourceLabel?: string) => {
    if (items.length === 0) return;
    setCustomCatalog((prev) => mergeCatalogItems(prev, items).merged);
    showNotice(
      `${items.length} Produkt${items.length === 1 ? '' : 'e'} (${sourceLabel || items[0].manufacturer}) in den lokalen Katalog geladen.`
    );
  };

  const handleDeleteCatalogItem = (itemId: string) => {
    setCustomCatalog((prev) => prev.filter((item) => item.id !== itemId));
    showNotice('Importiertes Katalogprodukt entfernt.');
  };

  const handleBindCatalogProduct = (
    deviceId: string,
    item: CatalogItem,
    opts?: { replaceName?: boolean }
  ) => {
    const existing = activeProject.devices.find((d) => d.id === deviceId);
    if (!existing) return;
    const updated = applyCatalogProductToDevice(existing, item, opts);
    const pa = `${updated.areaAddress}.${updated.lineAddress}.${updated.deviceAddress}`;
    updateActiveProject(
      (proj) => ({
        ...proj,
        devices: proj.devices.map((d) => (d.id === deviceId ? updated : d)),
      }),
      `Produktdatenbank „${item.name}“ mit PA ${pa} verknüpft`
    );
    setSelectedDeviceId(deviceId);
    showNotice(
      `„${item.name}“ mit PA ${pa} verknüpft (${updated.parameters.length} Parameter, ${updated.comObjects.length} KOs).`
    );
  };

  const handleOpenCatalogForDevice = (deviceId: string) => {
    setCatalogContextRoomId(undefined);
    setCatalogTargetDeviceId(deviceId);
    setIsCatalogOpen(true);
  };

  const handleExportKnxproj = async () => {
    const bytes = await exportProjectToKnxprojBytes(activeProject);
    const blob = new Blob([bytes.buffer as ArrayBuffer], { type: 'application/zip' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${activeProject.projectNumber || 'projekt'}.knxproj`;
    a.click();
    URL.revokeObjectURL(url);
    showNotice(`KNX-Projektarchiv ${activeProject.projectNumber}.knxproj exportiert.`);
  };

  const handleExportEsf = () => {
    const esf = exportGroupAddressesToEsf(activeProject);
    const blob = new Blob([esf], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${activeProject.projectNumber || 'gruppenadressen'}.esf`;
    a.click();
    URL.revokeObjectURL(url);
    showNotice('Gruppenadressen als .esf (OPC-Export) heruntergeladen.');
  };

  const handleOpenImportModal = (tab: ImportModalTab = 'knxproj', preselectedIds?: string[]) => {
    setImportModalTab(tab);
    setInitialMergeProjectIds(preselectedIds ?? []);
    setIsImportOpen(true);
  };

  const handleApplyMergedProject = (
    nextProject: KnxProject,
    mode: 'new' | 'replace-active',
    notice: string
  ) => {
    const timestamp = new Date().toISOString();
    if (mode === 'replace-active') {
      const updated: KnxProject = {
        ...nextProject,
        id: activeProject.id,
        lastModified: timestamp,
      };
      setProjects((prev) => prev.map((p) => (p.id === activeProject.id ? updated : p)));
      setProjectHistory((prev) =>
        recordProjectSnapshot(prev, updated, 'Merge / Excel-Einpflege', { force: true })
      );
      setSelectedDeviceId((curr) =>
        curr && updated.devices.some((d) => d.id === curr)
          ? curr
          : updated.devices[0]?.id ?? null
      );
      setActiveTab('topology');
      showNotice(notice);
      return;
    }

    const uniqueProject: KnxProject = {
      ...nextProject,
      id: `${nextProject.id}-${Date.now().toString(36)}`,
      lastModified: timestamp,
    };
    setProjects((prev) => [uniqueProject, ...prev]);
    setProjectHistory((prev) =>
      recordProjectSnapshot(prev, uniqueProject, 'Zusammengeführt / Excel-Import', { force: true })
    );
    setActiveProjectId(uniqueProject.id);
    setSelectedDeviceId(uniqueProject.devices[0]?.id ?? null);
    setActiveTab('topology');
    showNotice(notice);
  };

  const handleImportProject = (
    imported: KnxProject,
    diagnostics: KnxprojImportDiagnostics
  ) => {
    const uniqueProject: KnxProject = {
      ...imported,
      id: `${imported.id}-${Date.now().toString(36)}`,
      lastModified: imported.lastModified || new Date().toISOString(),
    };
    setProjects((prev) => [uniqueProject, ...prev]);
    setProjectHistory((prev) =>
      recordProjectSnapshot(prev, uniqueProject, 'ETS-Import (.knxproj)', { force: true })
    );
    setActiveProjectId(uniqueProject.id);
    setSelectedDeviceId(uniqueProject.devices[0]?.id ?? null);
    setActiveTab('topology');
    showNotice(
      `ETS-Projekt "${imported.name}" importiert (${diagnostics.devicesImported} Geräte, ${diagnostics.groupAddressesImported} GAs).`
    );
  };

  const handleCreateProject = (name: string, projectNumber: string) => {
    const newId = `P-${Date.now().toString(16).toUpperCase()}`;
    const blank: KnxProject = {
      id: newId,
      name,
      projectNumber,
      etsVersion: 'KNX XML v21',
      groupAddressStyle: 'ThreeLevel',
      comment: '',
      lastModified: new Date().toISOString(),
      sourceFormat: 'demo',
      areas: [{ id: `A-1-${newId}`, address: 1, name: 'Bereich 1 · Hauptbereich' }],
      lines: [
        {
          id: `L-1-1-${newId}`,
          address: 1,
          name: 'Hauptlinie 1.1',
          medium: 'TP',
          areaId: `A-1-${newId}`,
        },
      ],
      devices: [],
      spaces: [{ id: `SP-B-${newId}`, name, type: 'Building', parentId: null }],
      groupRanges: [
        {
          id: `GR-M-1-${newId}`,
          level: 'main',
          start: 2048,
          end: 4095,
          mainNumber: 1,
          name: 'Beleuchtung',
        },
        {
          id: `GR-MID-1-0-${newId}`,
          level: 'middle',
          start: 2048,
          end: 2303,
          mainNumber: 1,
          middleNumber: 0,
          name: 'Schalten',
        },
      ],
      groupAddresses: [],
    };
    setProjects((prev) => [blank, ...prev]);
    setProjectHistory((prev) =>
      recordProjectSnapshot(prev, blank, 'Projekt neu angelegt', { force: true })
    );
    setActiveProjectId(newId);
    setSelectedDeviceId(null);
    setActiveTab('topology');
    showNotice(`Neues KNX-Projekt "${name}" erstellt.`);
  };

  const handleDuplicateProject = (id: string) => {
    const orig = projects.find((p) => p.id === id);
    if (!orig) return;
    const copyId = `P-${Date.now().toString(16).toUpperCase()}`;
    const copy: KnxProject = {
      ...JSON.parse(JSON.stringify(orig)),
      id: copyId,
      name: `${orig.name} (Kopie)`,
      lastModified: new Date().toISOString(),
    };
    setProjects((prev) => [copy, ...prev]);
    setProjectHistory((prev) =>
      recordProjectSnapshot(prev, copy, `Kopie von „${orig.name}“`, { force: true })
    );
    setActiveProjectId(copyId);
  };

  const handleDeleteProject = (id: string) => {
    const remaining = projects.filter((p) => p.id !== id);
    if (remaining.length === 0) return;
    setProjects(remaining);
    setProjectHistory((prev) => removeProjectHistory(prev, id));
    if (activeProjectId === id) {
      setActiveProjectId(remaining[0].id);
      setSelectedDeviceId(remaining[0].devices[0]?.id ?? null);
    }
  };

  const handleSendTelegram = async (
    telegram: KnxTelegram,
    busRequest?: { dpt: DptCode; value: string }
  ) => {
    if (
      busRequest &&
      (busConnection.runtime === 'home-assistant' ||
        (busConnection.runtime === 'standalone-server' && busConnection.connected))
    ) {
      try {
        const res = await sendBusTelegram(
          busConnection.runtime,
          {
            sourceAddress: telegram.sourceAddress,
            sourceName: telegram.sourceName,
            destinationAddress: telegram.destinationAddress,
            destinationName: telegram.destinationName,
            apci: telegram.apci,
            dpt: busRequest.dpt,
            value: busRequest.value,
          },
          telegram.sequence
        );
        if (isRecording) {
          setTelegrams((prev) =>
            prev.some((item) => item.id === res.telegram.id)
              ? prev
              : [res.telegram, ...prev].slice(0, 200)
          );
        }
        return;
      } catch (err) {
        showNotice(
          err instanceof Error
            ? `Bus-Sendefehler: ${err.message}`
            : 'Fehler beim Senden über die Bus-Schnittstelle.'
        );
      }
    }

    if (!isRecording) return;
    setTelegrams((prev) => [telegram, ...prev].slice(0, 200));
  };

  const handleOpenDeviceParameters = (deviceId: string) => {
    setSelectedDeviceId(deviceId);
    setActiveTab('parameters');
  };

  const showInspector =
    activeTab === 'buildings' ||
    activeTab === 'topology' ||
    activeTab === 'groupAddresses';

  return (
    <div className="min-h-screen xl:h-screen flex flex-col bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 xl:overflow-hidden">
      <TopBar
        activeTab={activeTab}
        onSelectTab={setActiveTab}
        onOpenImport={() => handleOpenImportModal('knxproj')}
        language={language}
      />

      <SubToolbar
        project={activeProject}
        activeTab={activeTab}
        onSelectTab={setActiveTab}
        searchQuery={searchQuery}
        onSearchChange={setSearchQuery}
        onExportKnxproj={handleExportKnxproj}
        onExportEsf={handleExportEsf}
        onOpenLinuxGuide={() => setIsLinuxGuideOpen(true)}
        onOpenIpInterface={() => setIsIpInterfaceOpen(true)}
        ipInterfaceSummary={
          busConnection.runtime === 'home-assistant' || busConnection.connected
            ? busConnection.label
            : formatInterfaceSummary(ipInterfaceConfig, language)
        }
        language={language}
        onLanguageChange={setLanguage}
        isDark={isDark}
        onToggleDark={() => setIsDark((d) => !d)}
      />

      {statusBanner && (
        <div
          role="status"
          className="px-6 py-2 bg-sky-50 dark:bg-sky-950/60 border-b border-sky-200 dark:border-sky-900 text-xs font-medium text-sky-900 dark:text-sky-200 flex items-center justify-between"
        >
          <span>{statusBanner}</span>
          <button
            type="button"
            onClick={() => setStatusBanner(null)}
            className="text-sky-700 dark:text-sky-300 hover:underline text-xs"
          >
            Schließen
          </button>
        </div>
      )}

      {/* Main Engineering Viewport */}
      <div className="flex-1 flex flex-col xl:flex-row xl:min-h-0 xl:overflow-hidden">
        {activeTab === 'projects' && (
          <ProjectsView
            projects={projects}
            activeProjectId={activeProject.id}
            onSelectProject={(id) => {
              setActiveProjectId(id);
              const found = projects.find((p) => p.id === id);
              setSelectedDeviceId(found?.devices[0]?.id ?? null);
              setActiveTab('topology');
            }}
            onCreateProject={handleCreateProject}
            onDuplicateProject={handleDuplicateProject}
            onDeleteProject={handleDeleteProject}
            onOpenImportTab={handleOpenImportModal}
          />
        )}

        {activeTab === 'buildings' && (
          <BuildingsView
            project={activeProject}
            selectedDeviceId={selectedDeviceId}
            searchQuery={searchQuery}
            onSelectDevice={setSelectedDeviceId}
            onOpenDeviceParameters={handleOpenDeviceParameters}
            onAddSpace={handleAddSpace}
            onOpenCatalog={(roomId) => {
              setCatalogTargetDeviceId(null);
              setCatalogContextRoomId(roomId);
              setIsCatalogOpen(true);
            }}
          />
        )}

        {activeTab === 'topology' && (
          <TopologyView
            project={activeProject}
            selectedDeviceId={selectedDeviceId}
            searchQuery={searchQuery}
            onSelectDevice={setSelectedDeviceId}
            onOpenDeviceParameters={handleOpenDeviceParameters}
            onProgramDevice={(id) => setProgrammingDeviceId(id)}
            onProgramAllLine={handleProgramAllLine}
            onAddLine={handleAddLine}
            onOpenCatalog={() => {
              setCatalogTargetDeviceId(null);
              setCatalogContextRoomId(undefined);
              setIsCatalogOpen(true);
            }}
            onOpenBusScan={() => setIsBusScanOpen(true)}
          />
        )}

        {activeTab === 'parameters' && (
          <ParametersView
            project={activeProject}
            catalog={[...customCatalog, ...KNX_CATALOG]}
            ipInterface={ipInterfaceConfig}
            selectedDeviceId={selectedDeviceId}
            searchQuery={searchQuery}
            onSelectDevice={setSelectedDeviceId}
            onUpdateDevice={handleUpdateDevice}
            onProgramDevice={handleProgramDevice}
            onLinkGroupAddress={handleLinkGroupAddress}
            onUnlinkGroupAddress={handleUnlinkGroupAddress}
            onToggleComFlag={handleToggleComFlag}
            onOpenIpInterface={() => setIsIpInterfaceOpen(true)}
            onOpenCatalogForDevice={handleOpenCatalogForDevice}
            onNotify={showNotice}
          />
        )}

        {activeTab === 'groupAddresses' && (
          <GroupAddressesView
            project={activeProject}
            searchQuery={searchQuery}
            onAddGroupAddress={handleAddGroupAddress}
            onDeleteGroupAddress={handleDeleteGroupAddress}
            onSelectDevice={setSelectedDeviceId}
            onOpenDeviceParameters={handleOpenDeviceParameters}
          />
        )}

        {activeTab === 'busMonitor' && (
          <BusMonitorView
            project={activeProject}
            ipInterface={ipInterfaceConfig}
            busConnection={busConnection}
            telegrams={telegrams}
            isRecording={isRecording}
            onToggleRecording={() => setIsRecording((r) => !r)}
            onSendTelegram={handleSendTelegram}
            onClearTelegrams={() => setTelegrams([])}
            onOpenIpInterface={() => setIsIpInterfaceOpen(true)}
          />
        )}

        {showInspector && (
          <>
            <ResizableSplitHandle
              label="Breite des Eigenschaften-Inspektors anpassen"
              width={inspectorWidth}
              defaultWidth={348}
              minWidth={300}
              maxWidth={580}
              side="right"
              onResize={setInspectorWidth}
            />
            <PropertiesInspector
              device={selectedDevice}
              activeProject={activeProject}
              projectHistory={projectHistory[activeProject.id] ?? []}
              groupAddresses={activeProject.groupAddresses}
              spaces={activeProject.spaces}
              customCatalog={customCatalog}
              language={language}
              width={inspectorWidth}
              onUpdateDevice={handleUpdateDevice}
              onDeleteDevice={handleDeleteDevice}
              onProgramDevice={(id) => setProgrammingDeviceId(id)}
              onLinkGroupAddress={handleLinkGroupAddress}
              onUnlinkGroupAddress={handleUnlinkGroupAddress}
              onToggleComFlag={handleToggleComFlag}
              onOpenParametersPage={() => setActiveTab('parameters')}
              onBindCatalogProduct={handleBindCatalogProduct}
              onOpenCatalogForDevice={handleOpenCatalogForDevice}
              onRevertVersion={handleRevertVersion}
              onSaveSnapshot={handleSaveManualSnapshot}
              onClearHistory={handleClearProjectHistory}
            />
          </>
        )}
      </div>

      {/* Modals */}
      <ImportExportModal
        isOpen={isImportOpen}
        initialTab={importModalTab}
        currentProject={activeProject}
        allProjects={projects}
        initialMergeProjectIds={initialMergeProjectIds}
        onClose={() => setIsImportOpen(false)}
        onImportProject={handleImportProject}
        onApplyMergedProject={handleApplyMergedProject}
      />

      <CatalogModal
        isOpen={isCatalogOpen}
        project={activeProject}
        defaultRoomId={catalogContextRoomId}
        defaultTargetDeviceId={catalogTargetDeviceId}
        customCatalog={customCatalog}
        onImportCatalogItems={handleImportCatalogItems}
        onDeleteCatalogItem={handleDeleteCatalogItem}
        onClose={() => {
          setIsCatalogOpen(false);
          setCatalogTargetDeviceId(null);
        }}
        onAddDevice={handleAddDeviceFromCatalog}
        onBindDevice={handleBindCatalogProduct}
      />

      <LinuxOpenSourceModal
        isOpen={isLinuxGuideOpen}
        project={activeProject}
        ipInterface={ipInterfaceConfig}
        onOpenIpInterface={() => setIsIpInterfaceOpen(true)}
        onClose={() => setIsLinuxGuideOpen(false)}
      />

      <IpInterfaceModal
        isOpen={isIpInterfaceOpen}
        config={ipInterfaceConfig}
        project={activeProject}
        language={language}
        busConnection={busConnection}
        onSave={(next) => {
          const saved = saveIpInterfaceConfig(next);
          setIpInterfaceConfig(saved);
          if (busConnection.runtime === 'standalone-server') {
            void saveRemoteIpInterface(busConnection.runtime, saved).catch(() => {});
          }
          showNotice(
            `KNX IP-Schnittstelle gespeichert: ${formatInterfaceSummary(saved, language)}`
          );
        }}
        onConnectGateway={async (nextCfg) => {
          const st = await connectStandaloneGateway(nextCfg);
          setBusConnection(st);
          showNotice(`Mit KNX-Gateway verbunden: ${st.label}`);
        }}
        onDisconnectGateway={async () => {
          const st = await disconnectStandaloneGateway();
          setBusConnection(st);
          showNotice('KNX-Gateway getrennt.');
        }}
        onDiscoverGateways={discoverStandaloneGateways}
        onOpenDeviceParameters={handleOpenDeviceParameters}
        onClose={() => setIsIpInterfaceOpen(false)}
      />

      <DeviceProgrammingModal
        isOpen={Boolean(programmingDeviceId)}
        onClose={() => setProgrammingDeviceId(null)}
        device={activeProject.devices.find((d) => d.id === programmingDeviceId) ?? null}
        project={activeProject}
        runtimeEnv={busConnection.runtime}
        busStatus={busConnection}
        onOpenIpInterface={() => {
          setProgrammingDeviceId(null);
          setIsIpInterfaceOpen(true);
        }}
        onApplyProgramResult={handleApplyProgramResult}
      />

      <BusScanModal
        isOpen={isBusScanOpen}
        onClose={() => setIsBusScanOpen(false)}
        project={activeProject}
        runtimeEnv={busConnection.runtime}
        busStatus={busConnection}
        onOpenIpInterface={() => setIsIpInterfaceOpen(true)}
        onRecoverIntoProject={(entries) => {
          if (entries.length === 0) return;
          const selectedPas = entries.map((e) => e.physicalAddress);
          const merged = mergeRecoveredIntoProject(activeProject, entries, selectedPas);
          updateActiveProject(
            () => merged.project,
            `Bus-Recovery: +${merged.addedDevices} Geräte, ${merged.updatedDevices} aktualisiert, +${merged.addedGroupAddresses} GAs`
          );
          if (merged.project.devices.length > 0 && !selectedDeviceId) {
            setSelectedDeviceId(merged.project.devices[0].id);
          }
          showNotice(
            `Bus-Recovery ins Projekt übernommen: ${merged.addedDevices} neue Geräte, ${merged.updatedDevices} aktualisiert, ${merged.addedGroupAddresses} GAs, ${merged.linkedObjects} KO-Verknüpfungen.`
          );
        }}
        onCreateRecoveredProject={(entries, projectName) => {
          if (entries.length === 0) return;
          const reconstructed = reconstructProjectFromBusRecovery(entries, {
            projectName,
            selectedPas: entries.map((e) => e.physicalAddress),
          });
          setProjects((prev) => [reconstructed, ...prev]);
          setProjectHistory((prev) =>
            recordProjectSnapshot(prev, reconstructed, 'Aus Bus-Recovery rekonstruiert', { force: true })
          );
          setActiveProjectId(reconstructed.id);
          setSelectedDeviceId(reconstructed.devices[0]?.id ?? null);
          setActiveTab('topology');
          showNotice(
            `Neues Projekt „${reconstructed.name}“ rekonstruiert (${reconstructed.devices.length} Geräte, ${reconstructed.groupAddresses.length} GAs).`
          );
        }}
        onImportScannedDevices={(scannedDevices) => {
          if (scannedDevices.length === 0) return;
          updateActiveProject(
            (proj) => {
              const nextAreas = [...proj.areas];
              const nextLines = [...proj.lines];
              const existingPas = new Set(
                proj.devices.map((d) => `${d.areaAddress}.${d.lineAddress}.${d.deviceAddress}`)
              );
              const additions: KnxDevice[] = [];
              for (const dev of scannedDevices) {
                const paKey = `${dev.areaAddress}.${dev.lineAddress}.${dev.deviceAddress}`;
                if (existingPas.has(paKey)) continue;
                existingPas.add(paKey);
                let areaObj = nextAreas.find((a) => a.address === dev.areaAddress);
                if (!areaObj) {
                  areaObj = {
                    id: `A-${dev.areaAddress}-${Date.now().toString(36)}`,
                    address: dev.areaAddress,
                    name: `Bereich ${dev.areaAddress}`,
                  };
                  nextAreas.push(areaObj);
                }
                if (
                  !nextLines.some(
                    (l) => l.areaId === areaObj!.id && l.address === dev.lineAddress
                  )
                ) {
                  nextLines.push({
                    id: `L-${dev.areaAddress}-${dev.lineAddress}-${Date.now().toString(36)}`,
                    areaId: areaObj.id,
                    address: dev.lineAddress,
                    name: `Linie ${dev.areaAddress}.${dev.lineAddress}`,
                    medium: dev.medium,
                  });
                }
                additions.push(dev);
              }
              return {
                ...proj,
                areas: nextAreas,
                lines: nextLines,
                devices: [...proj.devices, ...additions],
              };
            },
            `${scannedDevices.length} Gerät(e) per Bus-Scan übernommen`
          );
          setSelectedDeviceId(scannedDevices[0].id);
          showNotice(
            `${scannedDevices.length} per Bus-Scan erkannte(s) Gerät(e) ins Projekt übernommen.`
          );
        }}
      />
    </div>
  );
}
