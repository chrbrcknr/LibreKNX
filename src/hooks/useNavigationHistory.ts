import { useCallback, useRef, useState } from 'react';
import { NavHistoryEntry, pushNavHistory } from '../core/history';

export function useNavigationHistory<TTab extends string>(
  initialEntry: NavHistoryEntry<TTab>
) {
  const [history, setHistory] = useState<NavHistoryEntry<TTab>[]>([initialEntry]);
  const historyRef = useRef<NavHistoryEntry<TTab>[]>([initialEntry]);

  const record = useCallback((entry: NavHistoryEntry<TTab>) => {
    const next = pushNavHistory(historyRef.current, entry);
    if (next === historyRef.current) return;
    historyRef.current = next;
    setHistory(next);
  }, []);

  const popPrevious = useCallback((): NavHistoryEntry<TTab> | null => {
    const current = historyRef.current;
    if (current.length <= 1) return null;
    const target = current[current.length - 2];
    const next = current.slice(0, -1);
    historyRef.current = next;
    setHistory(next);
    return target;
  }, []);

  return {
    history,
    canGoBack: history.length > 1,
    record,
    popPrevious,
  };
}
