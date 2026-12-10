import React, { useMemo } from 'react';
import { Cpu, SlidersHorizontal, Trash2 } from 'lucide-react';
import type { DptCode, GroupAddress, KnxProject } from '../types/knx';
import { DPT_DEFINITIONS, formatPhysicalAddress } from '../utils/knxDpt';

interface GroupAddressInspectorProps {
  project: KnxProject;
  groupAddress: GroupAddress | null;
  onUpdateGroupAddress?: (
    gaId: string,
    patch: Partial<Pick<GroupAddress, 'name' | 'dpt' | 'description'>>
  ) => void;
  onDeleteGroupAddress?: (gaId: string) => void;
  onSelectDevice: (deviceId: string) => void;
  onOpenDeviceParameters: (deviceId: string) => void;
}

export const GroupAddressInspector: React.FC<GroupAddressInspectorProps> = ({
  project,
  groupAddress,
  onUpdateGroupAddress,
  onDeleteGroupAddress,
  onSelectDevice,
  onOpenDeviceParameters,
}) => {
  const attachedLinks = useMemo(() => {
    if (!groupAddress) return [];
    const list: Array<{
      deviceId: string;
      pa: string;
      deviceName: string;
      manufacturer: string;
      coNumber: number;
      coName: string;
      isSending: boolean;
      flags: string;
    }> = [];

    for (const dev of project.devices) {
      const pa = formatPhysicalAddress(dev.areaAddress, dev.lineAddress, dev.deviceAddress);
      for (const co of dev.comObjects) {
        if (!co.groupAddressIds.includes(groupAddress.id)) continue;
        const flags = [
          co.flags.C ? 'K' : '-',
          co.flags.R ? 'L' : '-',
          co.flags.W ? 'S' : '-',
          co.flags.T ? 'Ü' : '-',
          co.flags.U ? 'A' : '-',
        ].join('');
        list.push({
          deviceId: dev.id,
          pa,
          deviceName: dev.name,
          manufacturer: dev.manufacturer,
          coNumber: co.number,
          coName: co.name,
          isSending: co.sendingGroupAddressId === groupAddress.id,
          flags,
        });
      }
    }
    return list;
  }, [project.devices, groupAddress]);

  if (!groupAddress) {
    return (
      <div className="flex-1 p-6 flex flex-col justify-center items-center text-center">
        <p className="text-sm font-semibold text-slate-800 dark:text-slate-200 mb-1">
          Gruppenadresse
        </p>
        <p className="text-xs text-slate-500 dark:text-slate-400 max-w-[260px] leading-relaxed">
          Wähle links eine Gruppenadresse aus, um Bezeichnung, DPT und alle verknüpften Geräte anzuzeigen.
        </p>
      </div>
    );
  }

  return (
    <div className="flex-1 flex flex-col min-h-0 overflow-hidden">
      <div className="p-4 border-b border-slate-200 dark:border-slate-800 space-y-2">
        <div className="flex items-center justify-between gap-2">
          <span className="font-mono text-xs font-bold text-teal-700 dark:text-teal-400 tabular-nums">
            GA {groupAddress.address}
          </span>
          <span className="font-mono text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
            {attachedLinks.length} Verknüpfung{attachedLinks.length === 1 ? '' : 'en'}
          </span>
        </div>
        <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100 leading-snug">
          {groupAddress.name}
        </h2>
        <div className="text-[11px] text-slate-500 dark:text-slate-400">
          DPT <span className="font-mono">{groupAddress.dpt}</span> ·{' '}
          {DPT_DEFINITIONS[groupAddress.dpt]?.nameDe ?? 'Standard'}
        </div>
      </div>

      <div className="flex-1 overflow-y-auto p-4 space-y-4">
        {/* Editable GA Fields */}
        {onUpdateGroupAddress && (
          <div className="space-y-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-950/30 p-3">
            <div className="space-y-1">
              <label
                htmlFor="insp-ga-name"
                className="block text-[11px] font-medium text-slate-600 dark:text-slate-400"
              >
                Bezeichnung
              </label>
              <input
                id="insp-ga-name"
                type="text"
                value={groupAddress.name}
                onChange={(e) => onUpdateGroupAddress(groupAddress.id, { name: e.target.value })}
                className="w-full px-2.5 py-1.5 text-xs bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded text-slate-900 dark:text-slate-100"
              />
            </div>

            <div className="space-y-1">
              <label
                htmlFor="insp-ga-dpt"
                className="block text-[11px] font-medium text-slate-600 dark:text-slate-400"
              >
                Datenpunkttyp (DPT)
              </label>
              <select
                id="insp-ga-dpt"
                value={groupAddress.dpt}
                onChange={(e) =>
                  onUpdateGroupAddress(groupAddress.id, { dpt: e.target.value as DptCode })
                }
                className="w-full px-2.5 py-1.5 text-xs bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded text-slate-900 dark:text-slate-100"
              >
                {Object.values(DPT_DEFINITIONS).map((d) => (
                  <option key={d.code} value={d.code}>
                    {d.code} · {d.nameDe}
                  </option>
                ))}
              </select>
            </div>

            <div className="space-y-1">
              <label
                htmlFor="insp-ga-desc"
                className="block text-[11px] font-medium text-slate-600 dark:text-slate-400"
              >
                Beschreibung
              </label>
              <input
                id="insp-ga-desc"
                type="text"
                value={groupAddress.description}
                onChange={(e) =>
                  onUpdateGroupAddress(groupAddress.id, { description: e.target.value })
                }
                placeholder="Funktion oder Kommentar…"
                className="w-full px-2.5 py-1.5 text-xs bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700 rounded text-slate-900 dark:text-slate-100"
              />
            </div>
          </div>
        )}

        {/* Attached Devices */}
        <section aria-label="Verknüpfte Geräte" className="space-y-2">
          <div className="flex items-center justify-between">
            <h3 className="text-xs font-semibold text-slate-800 dark:text-slate-200">
              Hinzugefügte Geräte ({attachedLinks.length})
            </h3>
            <span className="text-[10px] text-slate-500 dark:text-slate-400">
              Doppelklick → Parameter
            </span>
          </div>

          {attachedLinks.length === 0 ? (
            <div className="rounded-lg border border-dashed border-slate-300 dark:border-slate-700 p-4 text-center text-xs text-slate-500 dark:text-slate-400">
              <Cpu className="w-5 h-5 mx-auto mb-1 text-slate-400" aria-hidden="true" />
              Noch keine Geräte-KOs mit dieser GA verknüpft.
            </div>
          ) : (
            <div className="rounded-lg border border-slate-200 dark:border-slate-800 divide-y divide-slate-100 dark:divide-slate-800 overflow-hidden bg-white dark:bg-slate-900">
              {attachedLinks.map((item, idx) => (
                <div
                  key={`${item.deviceId}-${item.coNumber}-${idx}`}
                  className="flex items-stretch hover:bg-sky-50/70 dark:hover:bg-sky-950/30 transition-colors"
                >
                  <button
                    type="button"
                    onClick={() => onSelectDevice(item.deviceId)}
                    onDoubleClick={() => onOpenDeviceParameters(item.deviceId)}
                    title="Klick: Gerät auswählen · Doppelklick: Parameter öffnen"
                    className="flex-1 min-w-0 px-3 py-2.5 text-left space-y-1 cursor-pointer"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-mono text-xs font-semibold text-indigo-700 dark:text-indigo-400 tabular-nums">
                        PA {item.pa}
                      </span>
                      {item.isSending && (
                        <span className="text-[10px] font-mono font-semibold text-teal-700 dark:text-teal-400">
                          Sendend
                        </span>
                      )}
                    </div>
                    <div className="text-xs font-semibold text-slate-900 dark:text-slate-100 truncate">
                      {item.deviceName}
                    </div>
                    <div className="flex items-center justify-between gap-2 text-[11px] text-slate-500 dark:text-slate-400">
                      <span className="truncate">
                        KO #{item.coNumber}: {item.coName}
                      </span>
                      <span className="font-mono shrink-0">{item.flags}</span>
                    </div>
                  </button>
                  <button
                    type="button"
                    onClick={() => onOpenDeviceParameters(item.deviceId)}
                    aria-label={`Parameter von ${item.deviceName} öffnen`}
                    title="Parameter öffnen"
                    className="px-2.5 flex items-center text-slate-400 hover:text-sky-700 dark:hover:text-sky-300 border-l border-slate-100 dark:border-slate-800 shrink-0"
                  >
                    <SlidersHorizontal className="w-3.5 h-3.5" aria-hidden="true" />
                  </button>
                </div>
              ))}
            </div>
          )}
        </section>

        {onDeleteGroupAddress && (
          <div className="pt-2 border-t border-slate-200 dark:border-slate-800">
            <button
              type="button"
              onClick={() => onDeleteGroupAddress(groupAddress.id)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-rose-700 dark:text-rose-400 bg-rose-50 dark:bg-rose-950/40 hover:bg-rose-100 dark:hover:bg-rose-950/70 border border-rose-200 dark:border-rose-900 rounded-md transition-colors"
            >
              <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
              Gruppenadresse löschen
            </button>
          </div>
        )}
      </div>
    </div>
  );
};
