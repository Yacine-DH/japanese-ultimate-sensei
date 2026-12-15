// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  DEFAULT_SEARCH_DEBOUNCE_MS,
  shouldApplyRequestResult,
  useDebouncedSearch,
} from '../src/lib/hooks';

describe('shouldApplyRequestResult', () => {
  it('allows applying only the latest in-flight request result', () => {
    expect(shouldApplyRequestResult(3, 3)).toBe(true);
    expect(shouldApplyRequestResult(2, 3)).toBe(false);
    expect(shouldApplyRequestResult(0, 1)).toBe(false);
  });
});

describe('useDebouncedSearch', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
  });

  afterEach(() => {
    vi.useRealTimers();
    delete (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT;
  });

  it('debounces typing, clears synchronously on empty input, and never leaks the prior query on quick re-type', () => {
    let latest = '';
    function Probe({ query }: { query: string }) {
      latest = useDebouncedSearch(query);
      return null;
    }

    const container = document.createElement('div');
    const root = createRoot(container);

    act(() => {
      root.render(<Probe query="" />);
    });
    expect(latest).toBe('');

    // Typing "猫" debounces for DEFAULT_SEARCH_DEBOUNCE_MS.
    act(() => {
      root.render(<Probe query="猫" />);
    });
    expect(latest).toBe('');

    act(() => {
      vi.advanceTimersByTime(DEFAULT_SEARCH_DEBOUNCE_MS);
    });
    expect(latest).toBe('猫');

    // Clearing immediately resets to "" with no wait.
    act(() => {
      root.render(<Probe query="" />);
    });
    expect(latest).toBe('');

    // Re-typing "a" before the debounce window elapses must stay "" (never revert to "猫").
    act(() => {
      vi.advanceTimersByTime(50);
      root.render(<Probe query="a" />);
    });
    expect(latest).toBe('');

    act(() => {
      vi.advanceTimersByTime(DEFAULT_SEARCH_DEBOUNCE_MS);
    });
    expect(latest).toBe('a');

    act(() => {
      root.unmount();
    });
  });
});
