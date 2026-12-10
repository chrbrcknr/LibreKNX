import { useCallback, useEffect, useRef, useState } from 'react';
import {
  HistoryStack,
  createHistoryStack,
  pushHistoryState,
  redoHistoryState,
  replacePresentHistoryState,
  undoHistoryState,
} from '../core/history';

export interface UseWorkspaceUndoRedoResult<T> {
  present: T;
  commit: (updater: (prev: T) => T, label: string) => T;
  replacePresent: (updater: (prev: T) => T) => void;
  resetHistory: (nextPresent: T) => void;
  undo: () => string | null;
  redo: () => string | null;
  canUndo: boolean;
  canRedo: boolean;
  undoLabel: string | null;
  redoLabel: string | null;
}

export function useWorkspaceUndoRedo<T>(
  initialValue: T | (() => T),
  onRestored?: (action: 'undo' | 'redo', label: string | null) => void
): UseWorkspaceUndoRedoResult<T> {
  const [stack, setStack] = useState<HistoryStack<T>>(() => {
    const resolved =
      typeof initialValue === 'function' ? (initialValue as () => T)() : initialValue;
    return createHistoryStack(resolved);
  });

  const stackRef = useRef<HistoryStack<T>>(stack);
  stackRef.current = stack;

  const onRestoredRef = useRef(onRestored);
  onRestoredRef.current = onRestored;

  const commit = useCallback((updater: (prev: T) => T, label: string): T => {
    const nextPresent = updater(stackRef.current.present);
    const nextStack = pushHistoryState(stackRef.current, nextPresent, label);
    stackRef.current = nextStack;
    setStack(nextStack);
    return nextPresent;
  }, []);

  const replacePresent = useCallback((updater: (prev: T) => T) => {
    const nextPresent = updater(stackRef.current.present);
    const nextStack = replacePresentHistoryState(stackRef.current, nextPresent);
    stackRef.current = nextStack;
    setStack(nextStack);
  }, []);

  const resetHistory = useCallback((nextPresent: T) => {
    const fresh = createHistoryStack(nextPresent);
    stackRef.current = fresh;
    setStack(fresh);
  }, []);

  const undo = useCallback((): string | null => {
    const res = undoHistoryState(stackRef.current);
    if (res.appliedLabel === null) return null;
    stackRef.current = res.stack;
    setStack(res.stack);
    return res.appliedLabel;
  }, []);

  const redo = useCallback((): string | null => {
    const res = redoHistoryState(stackRef.current);
    if (res.appliedLabel === null) return null;
    stackRef.current = res.stack;
    setStack(res.stack);
    return res.appliedLabel;
  }, []);

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || e.altKey) return;
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable)
      ) {
        return;
      }

      const key = e.key.toLowerCase();
      if (key === 'z' && !e.shiftKey && stackRef.current.past.length > 0) {
        e.preventDefault();
        const res = undoHistoryState(stackRef.current);
        stackRef.current = res.stack;
        setStack(res.stack);
        onRestoredRef.current?.('undo', res.appliedLabel);
      } else if (
        ((key === 'z' && e.shiftKey) || (key === 'y' && !e.shiftKey)) &&
        stackRef.current.future.length > 0
      ) {
        e.preventDefault();
        const res = redoHistoryState(stackRef.current);
        stackRef.current = res.stack;
        setStack(res.stack);
        onRestoredRef.current?.('redo', res.appliedLabel);
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, []);

  return {
    present: stack.present,
    commit,
    replacePresent,
    resetHistory,
    undo,
    redo,
    canUndo: stack.past.length > 0,
    canRedo: stack.future.length > 0,
    undoLabel: stack.past.length > 0 ? stack.past[stack.past.length - 1].label : null,
    redoLabel: stack.future.length > 0 ? stack.future[0].label : null,
  };
}
