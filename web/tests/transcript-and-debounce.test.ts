import { describe, expect, it } from 'vitest';
import {
  DEFAULT_SEARCH_DEBOUNCE_MS,
  normalizeDebouncedSearch,
  shouldApplyRequestResult,
} from '../src/lib/hooks';

describe('shouldApplyRequestResult', () => {
  it('allows applying only the latest in-flight request result', () => {
    expect(shouldApplyRequestResult(3, 3)).toBe(true);
    expect(shouldApplyRequestResult(2, 3)).toBe(false);
    expect(shouldApplyRequestResult(0, 1)).toBe(false);
  });
});

describe('normalizeDebouncedSearch', () => {
  it('uses a sensible search debounce default', () => {
    expect(DEFAULT_SEARCH_DEBOUNCE_MS).toBeGreaterThanOrEqual(150);
  });

  it('clears search immediately when the user empties the input', () => {
    expect(normalizeDebouncedSearch('', '猫')).toBe('');
    expect(normalizeDebouncedSearch('   ', '猫')).toBe('');
  });

  it('returns the debounced value while typing a non-empty query', () => {
    expect(normalizeDebouncedSearch('猫', '')).toBe('');
    expect(normalizeDebouncedSearch('猫', '猫')).toBe('猫');
  });
});
