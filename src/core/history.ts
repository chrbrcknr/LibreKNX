/**
 * Framework-free Undo/Redo history stack and UI navigation history utilities.
 */

export interface HistoryStack<T> {
  past: Array<{ state: T; label: string }>;
  present: T;
  future: Array<{ state: T; label: string }>;
}

const DEFAULT_MAX_HISTORY = 40;

export function createHistoryStack<T>(initialPresent: T): HistoryStack<T> {
  return {
    past: [],
    present: initialPresent,
    future: [],
  };
}

export function pushHistoryState<T>(
  stack: HistoryStack<T>,
  nextPresent: T,
  label = 'Änderung',
  maxEntries = DEFAULT_MAX_HISTORY
): HistoryStack<T> {
  const nextPast = [...stack.past, { state: stack.present, label }];
  const trimmedPast =
    nextPast.length > maxEntries ? nextPast.slice(nextPast.length - maxEntries) : nextPast;
  return {
    past: trimmedPast,
    present: nextPresent,
    future: [],
  };
}

export function undoHistoryState<T>(
  stack: HistoryStack<T>
): { stack: HistoryStack<T>; appliedLabel: string | null } {
  if (stack.past.length === 0) {
    return { stack, appliedLabel: null };
  }
  const previous = stack.past[stack.past.length - 1];
  return {
    stack: {
      past: stack.past.slice(0, -1),
      present: previous.state,
      future: [{ state: stack.present, label: previous.label }, ...stack.future],
    },
    appliedLabel: previous.label,
  };
}

export function redoHistoryState<T>(
  stack: HistoryStack<T>
): { stack: HistoryStack<T>; appliedLabel: string | null } {
  if (stack.future.length === 0) {
    return { stack, appliedLabel: null };
  }
  const next = stack.future[0];
  return {
    stack: {
      past: [...stack.past, { state: stack.present, label: next.label }],
      present: next.state,
      future: stack.future.slice(1),
    },
    appliedLabel: next.label,
  };
}

export function replacePresentHistoryState<T>(
  stack: HistoryStack<T>,
  nextPresent: T
): HistoryStack<T> {
  return {
    ...stack,
    present: nextPresent,
  };
}

export interface NavHistoryEntry<TTab extends string = string> {
  tab: TTab;
  deviceId: string | null;
  gaId: string | null;
  spaceId: string | null;
}

export function navEntriesEqual<TTab extends string>(
  a: NavHistoryEntry<TTab>,
  b: NavHistoryEntry<TTab>
): boolean {
  return (
    a.tab === b.tab &&
    a.deviceId === b.deviceId &&
    a.gaId === b.gaId &&
    a.spaceId === b.spaceId
  );
}

export function pushNavHistory<TTab extends string>(
  stack: NavHistoryEntry<TTab>[],
  entry: NavHistoryEntry<TTab>,
  maxDepth = 30
): NavHistoryEntry<TTab>[] {
  const top = stack[stack.length - 1];
  if (top && navEntriesEqual(top, entry)) {
    return stack;
  }
  const next = [...stack, entry];
  return next.length > maxDepth ? next.slice(next.length - maxDepth) : next;
}
