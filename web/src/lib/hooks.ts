import { useEffect, useState } from 'react';

export const DEFAULT_SEARCH_DEBOUNCE_MS = 250;

/**
 * Guards async UI error/state updates against out-of-order responses from earlier requests.
 */
export function shouldApplyRequestResult(requestSeq: number, latestSeq: number): boolean {
  return requestSeq === latestSeq;
}

/**
 * Returns an empty string immediately when the user clears the search box so clearing feels
 * instant without waiting for the debounce timer.
 */
export function normalizeDebouncedSearch(immediate: string, debounced: string): string {
  return immediate.trim() === '' ? '' : debounced;
}

export function useDebouncedValue<T>(value: T, delayMs = DEFAULT_SEARCH_DEBOUNCE_MS): T {
  const [debounced, setDebounced] = useState(value);

  useEffect(() => {
    const timer = setTimeout(() => {
      setDebounced(value);
    }, Math.max(0, delayMs));
    return () => clearTimeout(timer);
  }, [value, delayMs]);

  return debounced;
}
