import { describe, expect, it, vi } from 'vitest';
import type { SessionStorageLike } from '../src/lib/line-cache';
import {
  ANKI_RETRY_ALARM_NAME,
  ANKI_RETRY_PERIOD_MINUTES,
  BackgroundTabStateStore,
  setupAnkiRetryAlarm,
  type AlarmLike,
  type AlarmsApiLike,
} from '../src/lib/background-state';
import wxtConfig from '../wxt.config';

function createFakeSessionStorage(): SessionStorageLike & { data: Record<string, unknown> } {
  const data: Record<string, unknown> = {};
  return {
    data,
    async get(key: string) {
      return { [key]: data[key] };
    },
    async set(items: Record<string, unknown>) {
      Object.assign(data, items);
    },
    async remove(key: string) {
      delete data[key];
    },
  };
}

describe('BackgroundTabStateStore', () => {
  it('persists overrides, patterns, title watches, notices, and manual flags across MV3 restarts', async () => {
    const storage = createFakeSessionStorage();
    const store1 = new BackgroundTabStateStore(storage);
    await store1.ensureHydrated(1000);

    store1.setTabOverride(7, { pattern: 'site.to/watch/ep-1', episodeId: 42, enabled: false });
    store1.setLastTabPattern(7, 'site.to/watch/ep-1');
    store1.setTabTitleWatch(7, {
      pattern: 'site.to/watch/ep-1',
      lastTitle: 'Episode 1',
      staleTitleFromPrevPattern: null,
      urlChangedAtMs: 1000,
      gaveUpOnStaleTitle: false,
    });
    store1.setPendingNotice(7, {
      pattern: 'site.to/watch/ep-1',
      notice: { id: 'n-1', kind: 'attached', title: 'Attached' },
      createdAt: 1000,
    });
    store1.setManualSearchTab(7, 1000);
    await store1.flush();

    // Simulate MV3 service worker termination and fresh boot reading the same storage.session.
    const store2 = new BackgroundTabStateStore(storage);
    await store2.ensureHydrated(5000);

    expect(store2.getTabOverride(7)).toEqual({
      pattern: 'site.to/watch/ep-1',
      episodeId: 42,
      enabled: false,
    });
    expect(store2.getLastTabPattern(7)).toBe('site.to/watch/ep-1');
    expect(store2.getTabTitleWatch(7)).toEqual({
      pattern: 'site.to/watch/ep-1',
      lastTitle: 'Episode 1',
      staleTitleFromPrevPattern: null,
      urlChangedAtMs: 1000,
      gaveUpOnStaleTitle: false,
    });
    expect(store2.getPendingNotice(7)?.notice.id).toBe('n-1');
    expect(store2.consumeManualSearchTab(7, 5000)).toBe(true);
    expect(store2.consumeManualSearchTab(7, 5000)).toBe(false);
  });

  it('prunes expired notices & manual flags on hydration and clears all state on clearTab', async () => {
    const storage = createFakeSessionStorage();
    const store1 = new BackgroundTabStateStore(storage, {
      noticeTtlMs: 30_000,
      manualSearchTtlMs: 30_000,
    });
    await store1.ensureHydrated(1000);
    store1.setTabOverride(9, { pattern: 'site.to/a', episodeId: 10, enabled: true });
    store1.setPendingNotice(9, {
      pattern: 'site.to/a',
      notice: { id: 'expired', kind: 'attached', title: 'Old' },
      createdAt: 1000,
    });
    store1.setManualSearchTab(9, 1000);
    await store1.flush();

    const store2 = new BackgroundTabStateStore(storage, {
      noticeTtlMs: 30_000,
      manualSearchTtlMs: 30_000,
    });
    await store2.ensureHydrated(40_000);
    expect(store2.getPendingNotice(9)).toBeUndefined();
    expect(store2.consumeManualSearchTab(9, 40_000)).toBe(false);
    expect(store2.getTabOverride(9)?.episodeId).toBe(10);

    store2.clearTab(9);
    await store2.flush();

    const store3 = new BackgroundTabStateStore(storage);
    await store3.ensureHydrated(41_000);
    expect(store3.getTabOverride(9)).toBeUndefined();
    expect(store3.getLastTabPattern(9)).toBeNull();
    expect(store3.getTabTitleWatch(9)).toBeUndefined();
  });
});

describe('MV3 Anki retry alarm & manifest permissions', () => {
  it('registers the alarm and invokes callback only for the matching alarm name', () => {
    const listeners: Array<(alarm: AlarmLike) => void> = [];
    const createSpy = vi.fn();
    const fakeAlarms: AlarmsApiLike = {
      create: createSpy,
      onAlarm: {
        addListener: (cb) => {
          listeners.push(cb);
        },
      },
    };
    const onTick = vi.fn();

    expect(setupAnkiRetryAlarm(fakeAlarms, onTick)).toBe(true);
    expect(createSpy).toHaveBeenCalledWith(ANKI_RETRY_ALARM_NAME, {
      periodInMinutes: ANKI_RETRY_PERIOD_MINUTES,
    });

    for (const listener of listeners) listener({ name: 'other-alarm' });
    expect(onTick).not.toHaveBeenCalled();

    for (const listener of listeners) listener({ name: ANKI_RETRY_ALARM_NAME });
    expect(onTick).toHaveBeenCalledTimes(1);
    expect(setupAnkiRetryAlarm(null, onTick)).toBe(false);
  });

  it('includes alarms permission in both Chrome and Firefox manifests', () => {
    const manifestFn = wxtConfig.manifest;
    expect(typeof manifestFn).toBe('function');
    if (typeof manifestFn !== 'function') return;

    const chromeManifest = manifestFn({
      browser: 'chrome',
      manifestVersion: 3,
      command: 'build',
      mode: 'production',
    } as never) as Record<string, unknown>;
    const firefoxManifest = manifestFn({
      browser: 'firefox',
      manifestVersion: 2,
      command: 'build',
      mode: 'production',
    } as never) as Record<string, unknown>;

    expect(chromeManifest.permissions).toContain('alarms');
    expect(chromeManifest.permissions).toContain('nativeMessaging');
    expect(firefoxManifest.permissions).toContain('alarms');
    expect(firefoxManifest.permissions).not.toContain('nativeMessaging');
  });
});
