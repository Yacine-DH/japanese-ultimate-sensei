import { describe, expect, it } from 'vitest';
import {
  ANIME_MAPPINGS_STORAGE_KEY,
  capRecordEntries,
  DEFAULT_SETTINGS,
  extractPreferenceSettings,
  getSettings,
  hasContentRelevantStorageChange,
  MAX_URL_MAPPINGS,
  OVERLAY_POSITIONS_STORAGE_KEY,
  saveSettings,
  SETTINGS_STORAGE_KEY,
  type SettingsStorageAreaLike,
  updateSettings,
  URL_MAPPINGS_STORAGE_KEY,
} from '../src/lib/settings';

function createTrackedStorage(initial: Record<string, unknown> = {}): {
  storage: SettingsStorageAreaLike;
  data: Record<string, unknown>;
  setCalls: Array<string[]>;
} {
  const data: Record<string, unknown> = { ...initial };
  const setCalls: Array<string[]> = [];

  const storage: SettingsStorageAreaLike = {
    async get(keys) {
      await Promise.resolve();
      const out: Record<string, unknown> = {};
      if (Array.isArray(keys)) {
        for (const k of keys) {
          if (k in data) out[k] = data[k];
        }
      } else if (typeof keys === 'string') {
        if (keys in data) out[keys] = data[keys];
      }
      return out;
    },
    async set(items) {
      // Yield so concurrent callers without serialization would race and overwrite each other.
      await new Promise((resolve) => setTimeout(resolve, 2));
      setCalls.push(Object.keys(items));
      Object.assign(data, items);
    },
  };

  return { storage, data, setCalls };
}

describe('split settings storage & lossless migration', () => {
  it('migrates legacy monolithic sensei_settings into split keys without losing entries', async () => {
    const { storage, data, setCalls } = createTrackedStorage({
      [SETTINGS_STORAGE_KEY]: {
        serverUrl: 'http://sensei:8000',
        romaji: true,
        urlMappings: { 'site.to/watch/ep-1': 11 },
        animeMappings: { 'site.to/watch/ep-*': 3 },
        overlayPositions: { 'site.to': { x: 0.4, y: 0.7 } },
      },
    });

    const loaded = await getSettings(storage);
    expect(loaded.serverUrl).toBe('http://sensei:8000');
    expect(loaded.romaji).toBe(true);
    expect(loaded.urlMappings).toEqual({ 'site.to/watch/ep-1': 11 });
    expect(loaded.animeMappings).toEqual({ 'site.to/watch/ep-*': 3 });
    expect(loaded.overlayPositions).toEqual({ 'site.to': { x: 0.4, y: 0.7 } });

    expect(setCalls.length).toBe(1);
    expect(data[URL_MAPPINGS_STORAGE_KEY]).toEqual({ 'site.to/watch/ep-1': 11 });
    expect(data[ANIME_MAPPINGS_STORAGE_KEY]).toEqual({ 'site.to/watch/ep-*': 3 });
    expect(data[OVERLAY_POSITIONS_STORAGE_KEY]).toEqual({ 'site.to': { x: 0.4, y: 0.7 } });
    const migratedPrefs = data[SETTINGS_STORAGE_KEY] as Record<string, unknown>;
    expect('urlMappings' in migratedPrefs).toBe(false);
    expect('animeMappings' in migratedPrefs).toBe(false);
    expect('overlayPositions' in migratedPrefs).toBe(false);

    // Second read should be pure read (no extra migration writes).
    const countBefore = setCalls.length;
    await getSettings(storage);
    expect(setCalls.length).toBe(countBefore);
  });

  it('writes only the touched storage bucket key(s) so mapping saves do not touch sensei_settings', async () => {
    const { storage, data, setCalls } = createTrackedStorage({
      [SETTINGS_STORAGE_KEY]: extractPreferenceSettings({ ...DEFAULT_SETTINGS, romaji: false }),
    });

    await saveSettings({ urlMappings: { 'site.to/ep-2': 22 } }, storage);
    expect(setCalls).toEqual([[URL_MAPPINGS_STORAGE_KEY]]);
    expect(data[URL_MAPPINGS_STORAGE_KEY]).toEqual({ 'site.to/ep-2': 22 });

    await saveSettings({ overlayPositions: { 'site.to': { x: 0.5, y: 0.65 } } }, storage);
    expect(setCalls[1]).toEqual([OVERLAY_POSITIONS_STORAGE_KEY]);

    await saveSettings({ romaji: true }, storage);
    expect(setCalls[2]).toEqual([SETTINGS_STORAGE_KEY]);
    expect((data[SETTINGS_STORAGE_KEY] as Record<string, unknown>).romaji).toBe(true);
    expect('urlMappings' in (data[SETTINGS_STORAGE_KEY] as Record<string, unknown>)).toBe(false);
  });

  it('serializes concurrent saveSettings writes so none overwrite one another', async () => {
    const { storage, data } = createTrackedStorage();

    await Promise.all([
      saveSettings({ romaji: true, glossLang: 'ger' }, storage),
      saveSettings({ urlMappings: { 'site.to/ep-1': 5 } }, storage),
      saveSettings({ animeMappings: { 'site.to/ep-*': 2 } }, storage),
      saveSettings({ overlayPositions: { 'site.to': { x: 0.25, y: 0.8 } } }, storage),
    ]);

    const final = await getSettings(storage);
    expect(final.romaji).toBe(true);
    expect(final.glossLang).toBe('ger');
    expect(final.urlMappings).toEqual({ 'site.to/ep-1': 5 });
    expect(final.animeMappings).toEqual({ 'site.to/ep-*': 2 });
    expect(final.overlayPositions).toEqual({ 'site.to': { x: 0.25, y: 0.8 } });
    expect(data[URL_MAPPINGS_STORAGE_KEY]).toEqual({ 'site.to/ep-1': 5 });
  });

  it('enforces the 500-URL cap by keeping newest entries and promoting updated keys', async () => {
    const capped = capRecordEntries({ a: 1, b: 2, c: 3, d: 4 }, 2);
    expect(capped).toEqual({ c: 3, d: 4 });

    const initial: Record<string, number> = {};
    for (let i = 1; i <= MAX_URL_MAPPINGS; i++) {
      initial[`site.to/ep-${i}`] = i;
    }
    const { storage } = createTrackedStorage({
      [URL_MAPPINGS_STORAGE_KEY]: initial,
    });

    // Update ep-1 (re-attaching an older URL) AND add ep-501: ep-1 should be promoted, ep-2 evicted.
    const saved = await saveSettings(
      {
        urlMappings: {
          ...initial,
          'site.to/ep-1': 999,
          'site.to/ep-501': 501,
        },
      },
      storage,
    );

    expect(Object.keys(saved.urlMappings)).toHaveLength(MAX_URL_MAPPINGS);
    expect(saved.urlMappings['site.to/ep-1']).toBe(999);
    expect(saved.urlMappings['site.to/ep-2']).toBeUndefined();
    expect(saved.urlMappings['site.to/ep-501']).toBe(501);
  });

  it('detects only content-relevant storage.onChanged keys', () => {
    const ignoreMappingsOnly = hasContentRelevantStorageChange({
      [URL_MAPPINGS_STORAGE_KEY]: { newValue: {} },
      [ANIME_MAPPINGS_STORAGE_KEY]: { newValue: {} },
    });
    expect(ignoreMappingsOnly).toEqual({ prefsChanged: false, positionsChanged: false });

    const posOnly = hasContentRelevantStorageChange({
      [OVERLAY_POSITIONS_STORAGE_KEY]: { newValue: {} },
    });
    expect(posOnly).toEqual({ prefsChanged: false, positionsChanged: true });

    const prefs = hasContentRelevantStorageChange({
      [SETTINGS_STORAGE_KEY]: { newValue: {} },
    });
    expect(prefs).toEqual({ prefsChanged: true, positionsChanged: false });
  });

  it('merges concurrent updateSettings calls on the same mapping bucket without dropping keys', async () => {
    const { storage, data } = createTrackedStorage();

    await Promise.all([
      updateSettings(
        (cur) => ({ urlMappings: { ...cur.urlMappings, 'site.to/ep-1': 11 } }),
        storage,
      ),
      updateSettings(
        (cur) => ({ urlMappings: { ...cur.urlMappings, 'site.to/ep-2': 22 } }),
        storage,
      ),
    ]);

    const final = await getSettings(storage);
    expect(final.urlMappings).toEqual({
      'site.to/ep-1': 11,
      'site.to/ep-2': 22,
    });
    expect(data[URL_MAPPINGS_STORAGE_KEY]).toEqual({
      'site.to/ep-1': 11,
      'site.to/ep-2': 22,
    });
  });

  it('returns migrated settings if migration write fails and deduplicates concurrent migrations', async () => {
    const legacy = {
      [SETTINGS_STORAGE_KEY]: {
        serverUrl: 'http://sensei:8000',
        urlMappings: { 'site.to/legacy': 7 },
      },
    };
    const failingStorage: SettingsStorageAreaLike = {
      async get() {
        return legacy;
      },
      async set() {
        throw new Error('Quota exceeded');
      },
    };
    const fallback = await getSettings(failingStorage);
    expect(fallback.urlMappings).toEqual({ 'site.to/legacy': 7 });

    // Concurrent legacy getSettings calls should issue only one migration write, and split keys win over legacy.
    const { storage, setCalls } = createTrackedStorage({
      [SETTINGS_STORAGE_KEY]: {
        serverUrl: 'http://sensei:8000',
        urlMappings: { 'site.to/legacy': 1 },
      },
      [URL_MAPPINGS_STORAGE_KEY]: { 'site.to/split-winner': 99 },
    });
    const [a, b] = await Promise.all([getSettings(storage), getSettings(storage)]);
    expect(a.urlMappings).toEqual({ 'site.to/split-winner': 99 });
    expect(b.urlMappings).toEqual({ 'site.to/split-winner': 99 });
    expect(setCalls).toHaveLength(1);
  });
});
