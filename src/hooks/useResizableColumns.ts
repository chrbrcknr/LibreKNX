import React, { useCallback, useEffect, useState } from 'react';

export function useResizableColumns<T extends Record<string, number>>(
  storageKey: string,
  defaultWidths: T,
  minWidth = 56,
  maxWidth = 680
) {
  const [widths, setWidths] = useState<T>(() => {
    try {
      const saved = localStorage.getItem(storageKey);
      if (saved) {
        const parsed = JSON.parse(saved);
        if (parsed && typeof parsed === 'object') {
          const merged = { ...defaultWidths };
          for (const key of Object.keys(defaultWidths) as (keyof T)[]) {
            const v = parsed[key];
            if (typeof v === 'number' && Number.isFinite(v)) {
              merged[key] = Math.max(minWidth, Math.min(maxWidth, v)) as T[keyof T];
            }
          }
          return merged;
        }
      }
    } catch {
      // Ignore storage read error
    }
    return defaultWidths;
  });

  useEffect(() => {
    try {
      localStorage.setItem(storageKey, JSON.stringify(widths));
    } catch {
      // Ignore storage quota error
    }
  }, [storageKey, widths]);

  const startResize = useCallback(
    (colKey: keyof T, e: React.PointerEvent<HTMLElement>) => {
      e.preventDefault();
      e.stopPropagation();
      const startX = e.clientX;
      const startWidth = widths[colKey];
      const prevCursor = document.body.style.cursor;
      const prevSelect = document.body.style.userSelect;
      document.body.style.cursor = 'col-resize';
      document.body.style.userSelect = 'none';

      const handleMove = (moveEvent: PointerEvent) => {
        const delta = moveEvent.clientX - startX;
        const nextWidth = Math.round(
          Math.max(minWidth, Math.min(maxWidth, startWidth + delta))
        );
        setWidths((prev) => ({
          ...prev,
          [colKey]: nextWidth,
        }));
      };

      const handleUp = () => {
        document.body.style.cursor = prevCursor;
        document.body.style.userSelect = prevSelect;
        window.removeEventListener('pointermove', handleMove);
        window.removeEventListener('pointerup', handleUp);
      };

      window.addEventListener('pointermove', handleMove);
      window.addEventListener('pointerup', handleUp);
    },
    [widths, minWidth, maxWidth]
  );

  const nudgeColumn = useCallback(
    (colKey: keyof T, delta: number) => {
      setWidths((prev) => ({
        ...prev,
        [colKey]: Math.max(minWidth, Math.min(maxWidth, prev[colKey] + delta)),
      }));
    },
    [minWidth, maxWidth]
  );

  const resetColumn = useCallback(
    (colKey: keyof T) => {
      setWidths((prev) => ({
        ...prev,
        [colKey]: defaultWidths[colKey],
      }));
    },
    [defaultWidths]
  );

  const resetWidths = useCallback(() => {
    setWidths(defaultWidths);
  }, [defaultWidths]);

  const isModified = (Object.keys(defaultWidths) as (keyof T)[]).some(
    (k) => widths[k] !== defaultWidths[k]
  );

  return {
    widths,
    startResize,
    nudgeColumn,
    resetColumn,
    resetWidths,
    isModified,
  };
}
