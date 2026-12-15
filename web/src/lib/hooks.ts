import { useEffect, useState } from 'react';

export const DEFAULT_SEARCH_DEBOUNCE_MS = 250;

/**
 * Guards async UI error/state updates against out-of-order responses from earlier requests.
 */
export function shouldApplyRequestResult(requestSeq: number, latestSeq: number): boolean {
  return requestSeq === latestSeq;
}

export function useDebouncedValue<T>(
  value: T,
  delayMs = DEFAULT_SEARCH_DEBOUNCE_MS,
  options?: { resetImmediatelyWhen?: (val: T) => boolean },
): T {
  const [debounced, setDebounced] = useState(value);
  const resetImmediately = options?.resetImmediatelyWhen?.(value) ?? false;

  useEffect(() => {
    if (resetImmediately) {
      setDebounced(value);
      return;
    }
    const timer = setTimeout(() => {
      setDebounced(value);
    }, Math.max(0, delayMs));
    return () => clearTimeout(timer);
  }, [value, delayMs, resetImmediately]);

  return resetImmediately ? value : debounced;
}

/**
 * Debounces non-empty search text while resetting synchronously to `''` when cleared, so
 * clearing and quickly re-typing cannot leak the prior query.
 */
export function useDebouncedSearch(
  searchText: string,
  delayMs = DEFAULT_SEARCH_DEBOUNCE_MS,
): string {
  const normalized = searchText.trim() === '' ? '' : searchText;
  return useDebouncedValue(normalized, delayMs, {
    resetImmediatelyWhen: (val) => val === '',
  });
}
