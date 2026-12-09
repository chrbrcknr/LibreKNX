import React from 'react';

interface ResizableSplitHandleProps {
  label: string;
  width: number;
  defaultWidth: number;
  minWidth: number;
  maxWidth: number;
  side: 'left' | 'right';
  onResize: (nextWidth: number) => void;
}

export const ResizableSplitHandle: React.FC<ResizableSplitHandleProps> = ({
  label,
  width,
  defaultWidth,
  minWidth,
  maxWidth,
  side,
  onResize,
}) => {
  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    e.preventDefault();
    const startX = e.clientX;
    const startWidth = width;
    const prevCursor = document.body.style.cursor;
    const prevSelect = document.body.style.userSelect;
    document.body.style.cursor = 'col-resize';
    document.body.style.userSelect = 'none';

    const onMove = (moveEv: PointerEvent) => {
      const rawDelta = moveEv.clientX - startX;
      const signedDelta = side === 'left' ? rawDelta : -rawDelta;
      const clamped = Math.round(
        Math.max(minWidth, Math.min(maxWidth, startWidth + signedDelta))
      );
      onResize(clamped);
    };

    const onUp = () => {
      document.body.style.cursor = prevCursor;
      document.body.style.userSelect = prevSelect;
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
    };

    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    const step = 16;
    if (e.key === 'ArrowLeft') {
      e.preventDefault();
      const delta = side === 'left' ? -step : step;
      onResize(Math.max(minWidth, Math.min(maxWidth, width + delta)));
    } else if (e.key === 'ArrowRight') {
      e.preventDefault();
      const delta = side === 'left' ? step : -step;
      onResize(Math.max(minWidth, Math.min(maxWidth, width + delta)));
    } else if (e.key === 'Home') {
      e.preventDefault();
      onResize(defaultWidth);
    }
  };

  return (
    <div
      role="separator"
      tabIndex={0}
      aria-orientation="vertical"
      aria-label={label}
      aria-valuemin={minWidth}
      aria-valuemax={maxWidth}
      aria-valuenow={width}
      title="Ziehen zum Anpassen der Spaltenbreite (Doppelklick zum Zurücksetzen)"
      onPointerDown={handlePointerDown}
      onDoubleClick={() => onResize(defaultWidth)}
      onKeyDown={handleKeyDown}
      className="w-1.5 shrink-0 hidden lg:flex items-center justify-center bg-slate-200/70 dark:bg-slate-800 hover:bg-sky-500/35 dark:hover:bg-sky-500/35 active:bg-sky-600/50 cursor-col-resize transition-colors select-none group focus-visible:outline-2 focus-visible:outline-sky-600"
    >
      <span
        aria-hidden="true"
        className="w-0.5 h-8 rounded-full bg-slate-400/50 dark:bg-slate-600 group-hover:bg-sky-600 dark:group-hover:bg-sky-400 transition-colors"
      />
    </div>
  );
};

interface ColumnResizeHandleProps {
  columnLabel: string;
  currentWidth: number;
  onPointerDown: (e: React.PointerEvent<HTMLDivElement>) => void;
  onNudge: (delta: number) => void;
  onReset: () => void;
}

export const ColumnResizeHandle: React.FC<ColumnResizeHandleProps> = ({
  columnLabel,
  currentWidth,
  onPointerDown,
  onNudge,
  onReset,
}) => {
  return (
    <div
      role="separator"
      tabIndex={0}
      aria-orientation="vertical"
      aria-label={`Breite der Spalte ${columnLabel} anpassen`}
      aria-valuenow={currentWidth}
      title="Spaltenbreite ziehen (Doppelklick für Standard)"
      onPointerDown={onPointerDown}
      onDoubleClick={(e) => {
        e.stopPropagation();
        onReset();
      }}
      onKeyDown={(e) => {
        if (e.key === 'ArrowLeft') {
          e.preventDefault();
          onNudge(-12);
        } else if (e.key === 'ArrowRight') {
          e.preventDefault();
          onNudge(12);
        } else if (e.key === 'Home') {
          e.preventDefault();
          onReset();
        }
      }}
      className="absolute right-0 top-0 bottom-0 w-2 cursor-col-resize flex items-center justify-center group hover:bg-sky-500/20 active:bg-sky-600/30 select-none focus-visible:outline-2 focus-visible:outline-sky-600"
    >
      <span
        aria-hidden="true"
        className="w-px h-3.5 bg-slate-300 dark:bg-slate-700 group-hover:bg-sky-600 dark:group-hover:bg-sky-400"
      />
    </div>
  );
};
