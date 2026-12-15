// @vitest-environment happy-dom
import { describe, expect, it, vi } from 'vitest';
import {
  isChunkLoadError,
  routeLoaders,
  tryReloadOnceForChunkError,
} from '../src/App';

describe('route-level code splitting', () => {
  it('resolves every lazy non-home route loader to a default React component', async () => {
    const entries = Object.entries(routeLoaders);
    expect(entries.map(([key]) => key)).toEqual([
      'library',
      'episodeDetail',
      'player',
      'review',
      'words',
      'kana',
      'stats',
      'settings',
    ]);

    for (const [key, loader] of entries) {
      const mod = await loader();
      expect(typeof mod.default, `Expected component function for ${key}`).toBe('function');
    }
  });

  it('detects dynamic-import chunk errors and reloads at most once per route path', () => {
    expect(
      isChunkLoadError(new TypeError('Failed to fetch dynamically imported module: /assets/x.js')),
    ).toBe(true);
    expect(isChunkLoadError(new Error('Regular runtime bug'))).toBe(false);

    const store = new Map<string, string>();
    const storage = {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => {
        store.set(k, v);
      },
    };
    const reload = vi.fn();
    const chunkErr = new TypeError('Failed to fetch dynamically imported module: /assets/old.js');

    expect(tryReloadOnceForChunkError(new Error('Other error'), '/library', storage, reload)).toBe(
      false,
    );
    expect(reload).not.toHaveBeenCalled();

    expect(tryReloadOnceForChunkError(chunkErr, '/library', storage, reload)).toBe(true);
    expect(reload).toHaveBeenCalledTimes(1);

    // Same path a second time refuses to loop reloads.
    expect(tryReloadOnceForChunkError(chunkErr, '/library', storage, reload)).toBe(false);
    expect(reload).toHaveBeenCalledTimes(1);
  });
});
