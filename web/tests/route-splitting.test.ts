// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest';
import { routeLoaders } from '../src/App';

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
});
