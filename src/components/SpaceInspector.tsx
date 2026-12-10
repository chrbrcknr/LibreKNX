import React, { useMemo } from 'react';
import { Building2, Cpu, Layers, SlidersHorizontal, Trash2 } from 'lucide-react';
import type { BuildingSpace, KnxProject } from '../types/knx';
import { formatPhysicalAddress } from '../utils/knxDpt';
import { formatSpaceWithFloor } from '../core/projectCommands';

interface SpaceInspectorProps {
  project: KnxProject;
  space: BuildingSpace | null;
  onSelectDevice: (deviceId: string) => void;
  onOpenDeviceParameters: (deviceId: string) => void;
  onDeleteSpace?: (spaceId: string) => void;
}

const SPACE_TYPE_LABELS: Record<BuildingSpace['type'], string> = {
  Building: 'Gebäude',
  BuildingPart: 'Gebäudeteil',
  Floor: 'Etage / Stockwerk',
  Room: 'Raum',
  DistributionBoard: 'Verteiler / UV',
};

export const SpaceInspector: React.FC<SpaceInspectorProps> = ({
  project,
  space,
  onSelectDevice,
  onOpenDeviceParameters,
  onDeleteSpace,
}) => {
  const containedDevices = useMemo(() => {
    if (!space) return project.devices;
    const ids = new Set<string>([space.id]);
    let added = true;
    while (added) {
      added = false;
      for (const s of project.spaces) {
        if (s.parentId && ids.has(s.parentId) && !ids.has(s.id)) {
          ids.add(s.id);
          added = true;
        }
      }
    }
    return project.devices.filter((d) => Boolean(d.roomId && ids.has(d.roomId)));
  }, [project.devices, project.spaces, space]);

  const childSpaces = useMemo(() => {
    if (!space) return project.spaces.filter((s) => s.parentId === null);
    return project.spaces.filter((s) => s.parentId === space.id);
  }, [project.spaces, space]);

  const canDelete = Boolean(space && space.type !== 'Building' && onDeleteSpace);

  return (
    <div className="flex-1 flex flex-col min-h-0 overflow-hidden">
      <div className="p-4 border-b border-slate-200 dark:border-slate-800 space-y-1.5">
        <div className="flex items-center justify-between gap-2 text-xs text-slate-500 dark:text-slate-400">
          <span className="inline-flex items-center gap-1.5 font-medium">
            {space?.type === 'Floor' ? (
              <Layers className="w-3.5 h-3.5 text-sky-600" aria-hidden="true" />
            ) : (
              <Building2 className="w-3.5 h-3.5 text-sky-600" aria-hidden="true" />
            )}
            {space ? SPACE_TYPE_LABELS[space.type] : 'Gebäude-Übersicht'}
          </span>
          <span className="font-mono tabular-nums">
            {containedDevices.length} Gerät{containedDevices.length === 1 ? '' : 'e'}
          </span>
        </div>
        <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100 leading-snug">
          {space ? formatSpaceWithFloor(space.id, project.spaces, { includeBuilding: true }) : 'Alle Bereiche'}
        </h2>
      </div>

      <div className="flex-1 overflow-y-auto p-4 space-y-4">
        {childSpaces.length > 0 && (
          <section aria-label="Untergeordnete Bereiche" className="space-y-1.5">
            <h3 className="text-xs font-semibold text-slate-800 dark:text-slate-200">
              Unterbereiche ({childSpaces.length})
            </h3>
            <div className="rounded-lg border border-slate-200 dark:border-slate-800 divide-y divide-slate-100 dark:divide-slate-800 bg-white dark:bg-slate-900">
              {childSpaces.map((ch) => (
                <div
                  key={ch.id}
                  className="px-3 py-2 flex items-center justify-between gap-2 text-xs"
                >
                  <span className="text-slate-800 dark:text-slate-200 font-medium truncate">
                    {ch.name}
                  </span>
                  <span className="text-[11px] text-slate-500 dark:text-slate-400 shrink-0">
                    {SPACE_TYPE_LABELS[ch.type]}
                  </span>
                </div>
              ))}
            </div>
          </section>
        )}

        <section aria-label="Zugeordnete Geräte" className="space-y-2">
          <div className="flex items-center justify-between">
            <h3 className="text-xs font-semibold text-slate-800 dark:text-slate-200">
              Zugeordnete Geräte ({containedDevices.length})
            </h3>
            <span className="text-[10px] text-slate-500 dark:text-slate-400">
              Doppelklick → Parameter
            </span>
          </div>

          {containedDevices.length === 0 ? (
            <div className="rounded-lg border border-dashed border-slate-300 dark:border-slate-700 p-4 text-center text-xs text-slate-500 dark:text-slate-400">
              <Cpu className="w-5 h-5 mx-auto mb-1 text-slate-400" aria-hidden="true" />
              Diesem Bereich sind noch keine Geräte zugeordnet.
            </div>
          ) : (
            <div className="rounded-lg border border-slate-200 dark:border-slate-800 divide-y divide-slate-100 dark:divide-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
              {containedDevices.map((dev) => {
                const pa = formatPhysicalAddress(
                  dev.areaAddress,
                  dev.lineAddress,
                  dev.deviceAddress
                );
                return (
                  <div
                    key={dev.id}
                    className="flex items-stretch hover:bg-sky-50/70 dark:hover:bg-sky-950/30 transition-colors"
                  >
                    <button
                      type="button"
                      onClick={() => onSelectDevice(dev.id)}
                      onDoubleClick={() => onOpenDeviceParameters(dev.id)}
                      title="Klick: Gerät prüfen · Doppelklick: Parameter öffnen"
                      className="flex-1 min-w-0 px-3 py-2.5 text-left space-y-0.5 cursor-pointer"
                    >
                      <div className="font-mono text-xs font-semibold text-indigo-700 dark:text-indigo-400 tabular-nums">
                        PA {pa}
                      </div>
                      <div className="text-xs font-semibold text-slate-900 dark:text-slate-100 truncate">
                        {dev.name}
                      </div>
                      <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                        {formatSpaceWithFloor(dev.roomId, project.spaces)} · {dev.manufacturer}
                      </div>
                    </button>
                    <button
                      type="button"
                      onClick={() => onOpenDeviceParameters(dev.id)}
                      aria-label={`Parameter von ${dev.name} öffnen`}
                      title="Parameter öffnen"
                      className="px-2.5 flex items-center text-slate-400 hover:text-sky-700 dark:hover:text-sky-300 border-l border-slate-100 dark:border-slate-800 shrink-0"
                    >
                      <SlidersHorizontal className="w-3.5 h-3.5" aria-hidden="true" />
                    </button>
                  </div>
                );
              })}
            </div>
          )}
        </section>

        {canDelete && space && onDeleteSpace && (
          <div className="pt-2 border-t border-slate-200 dark:border-slate-800">
            <button
              type="button"
              onClick={() => onDeleteSpace(space.id)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-rose-700 dark:text-rose-400 bg-rose-50 dark:bg-rose-950/40 hover:bg-rose-100 dark:hover:bg-rose-950/70 border border-rose-200 dark:border-rose-900 rounded-md transition-colors"
            >
              <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
              {space.type === 'Floor'
                ? 'Etage (inkl. Räume) löschen'
                : space.type === 'DistributionBoard'
                ? 'Verteiler löschen'
                : 'Raum löschen'}
            </button>
          </div>
        )}
      </div>
    </div>
  );
};
