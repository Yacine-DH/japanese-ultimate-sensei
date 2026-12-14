import type { AutoAttachNotice, TabTitleWatchState } from './auto-attach';
import type { SessionStorageLike } from './line-cache';

export interface TabOverride {
  pattern: string | null;
  episodeId: number | null;
  enabled: boolean;
}

export interface PendingNoticeEntry {
  pattern: string;
  notice: AutoAttachNotice;
  createdAt: number;
}

export const BACKGROUND_TAB_STATE_KEY = 'sensei_bg_tab_state_v1';
export const DEFAULT_NOTICE_TTL_MS = 30_000;
export const DEFAULT_MANUAL_SEARCH_TTL_MS = 30_000;
export const ANKI_RETRY_ALARM_NAME = 'sensei-anki-retry';
export const ANKI_RETRY_PERIOD_MINUTES = 1;

interface SerializedTabState {
  tabOverrides?: Array<[number, TabOverride]>;
  lastTabPattern?: Array<[number, string | null]>;
  tabTitleWatch?: Array<[number, TabTitleWatchState]>;
  pendingNotices?: Array<[number, PendingNoticeEntry]>;
  manualSearchTabs?: Array<[number, number]>;
}

function isValidOverride(value: unknown): value is TabOverride {
  if (typeof value !== 'object' || value === null) return false;
  const v = value as Record<string, unknown>;
  return (
    (v.pattern === null || typeof v.pattern === 'string') &&
    (v.episodeId === null || typeof v.episodeId === 'number') &&
    typeof v.enabled === 'boolean'
  );
}

function isValidPendingNotice(value: unknown): value is PendingNoticeEntry {
  if (typeof value !== 'object' || value === null) return false;
  const v = value as Record<string, unknown>;
  return (
    typeof v.pattern === 'string' &&
    typeof v.createdAt === 'number' &&
    Number.isFinite(v.createdAt) &&
    typeof v.notice === 'object' &&
    v.notice !== null
  );
}

function isValidTitleWatch(value: unknown): value is TabTitleWatchState {
  if (typeof value !== 'object' || value === null) return false;
  const v = value as Record<string, unknown>;
  return (
    (v.pattern === null || typeof v.pattern === 'string') &&
    typeof v.lastTitle === 'string' &&
    (v.staleTitleFromPrevPattern === null || typeof v.staleTitleFromPrevPattern === 'string') &&
    (v.urlChangedAtMs === null || typeof v.urlChangedAtMs === 'number') &&
    typeof v.gaveUpOnStaleTitle === 'boolean'
  );
}

/**
 * Persists ephemeral MV3 service-worker tab maps in `browser.storage.session` so 30 s worker
 * suspension does not erase manual tab overrides, `#113` SPA stale-title guards, pending
 * auto-attach notices, or manual-search intent flags.
 */
export class BackgroundTabStateStore {
  private readonly sessionStorage: SessionStorageLike | null;
  private readonly noticeTtlMs: number;
  private readonly manualSearchTtlMs: number;
  private readonly tabOverrides = new Map<number, TabOverride>();
  private readonly lastTabPattern = new Map<number, string | null>();
  private readonly tabTitleWatch = new Map<number, TabTitleWatchState>();
  private readonly pendingNotices = new Map<number, PendingNoticeEntry>();
  private readonly manualSearchTabs = new Map<number, number>();
  private hydrated = false;
  private hydrationPromise: Promise<void> | null = null;
  private persistDirty = false;
  private persistPromise: Promise<void> | null = null;

  constructor(
    sessionStorage: SessionStorageLike | null = null,
    options?: { noticeTtlMs?: number; manualSearchTtlMs?: number },
  ) {
    this.sessionStorage = sessionStorage;
    this.noticeTtlMs = options?.noticeTtlMs ?? DEFAULT_NOTICE_TTL_MS;
    this.manualSearchTtlMs = options?.manualSearchTtlMs ?? DEFAULT_MANUAL_SEARCH_TTL_MS;
  }

  async ensureHydrated(nowMs = Date.now()): Promise<void> {
    if (this.hydrated) {
      this.pruneExpiredNotices(nowMs);
      return;
    }
    if (this.hydrationPromise) {
      return this.hydrationPromise;
    }
    this.hydrationPromise = (async () => {
      if (this.sessionStorage) {
        try {
          const rawMap = await this.sessionStorage.get(BACKGROUND_TAB_STATE_KEY);
          const raw = rawMap?.[BACKGROUND_TAB_STATE_KEY] as SerializedTabState | undefined;
          if (raw && typeof raw === 'object') {
            if (Array.isArray(raw.tabOverrides)) {
              for (const [tabId, entry] of raw.tabOverrides) {
                if (typeof tabId === 'number' && isValidOverride(entry) && !this.tabOverrides.has(tabId)) {
                  this.tabOverrides.set(tabId, entry);
                }
              }
            }
            if (Array.isArray(raw.lastTabPattern)) {
              for (const [tabId, pattern] of raw.lastTabPattern) {
                if (
                  typeof tabId === 'number' &&
                  (pattern === null || typeof pattern === 'string') &&
                  !this.lastTabPattern.has(tabId)
                ) {
                  this.lastTabPattern.set(tabId, pattern);
                }
              }
            }
            if (Array.isArray(raw.tabTitleWatch)) {
              for (const [tabId, state] of raw.tabTitleWatch) {
                if (typeof tabId === 'number' && isValidTitleWatch(state) && !this.tabTitleWatch.has(tabId)) {
                  this.tabTitleWatch.set(tabId, state);
                }
              }
            }
            if (Array.isArray(raw.pendingNotices)) {
              for (const [tabId, entry] of raw.pendingNotices) {
                if (
                  typeof tabId === 'number' &&
                  isValidPendingNotice(entry) &&
                  nowMs - entry.createdAt <= this.noticeTtlMs &&
                  !this.pendingNotices.has(tabId)
                ) {
                  this.pendingNotices.set(tabId, entry);
                }
              }
            }
            if (Array.isArray(raw.manualSearchTabs)) {
              for (const [tabId, ts] of raw.manualSearchTabs) {
                if (
                  typeof tabId === 'number' &&
                  typeof ts === 'number' &&
                  nowMs - ts <= this.manualSearchTtlMs &&
                  !this.manualSearchTabs.has(tabId)
                ) {
                  this.manualSearchTabs.set(tabId, ts);
                }
              }
            }
          }
        } catch {
          // Ignore corrupted or unavailable session storage
        }
      }
      this.hydrated = true;
      this.pruneExpiredNotices(nowMs);
    })().finally(() => {
      this.hydrationPromise = null;
    });
    return this.hydrationPromise;
  }

  private pruneExpiredNotices(nowMs: number): void {
    let changed = false;
    for (const [tabId, entry] of this.pendingNotices.entries()) {
      if (nowMs - entry.createdAt > this.noticeTtlMs) {
        this.pendingNotices.delete(tabId);
        changed = true;
      }
    }
    for (const [tabId, ts] of this.manualSearchTabs.entries()) {
      if (nowMs - ts > this.manualSearchTtlMs) {
        this.manualSearchTabs.delete(tabId);
        changed = true;
      }
    }
    if (changed) {
      this.queuePersist();
    }
  }

  private queuePersist(): Promise<void> {
    if (!this.sessionStorage) {
      return Promise.resolve();
    }
    this.persistDirty = true;
    if (this.persistPromise) {
      return this.persistPromise;
    }
    this.persistPromise = (async () => {
      while (this.persistDirty && this.sessionStorage) {
        this.persistDirty = false;
        const snapshot: SerializedTabState = {
          tabOverrides: Array.from(this.tabOverrides.entries()),
          lastTabPattern: Array.from(this.lastTabPattern.entries()),
          tabTitleWatch: Array.from(this.tabTitleWatch.entries()),
          pendingNotices: Array.from(this.pendingNotices.entries()),
          manualSearchTabs: Array.from(this.manualSearchTabs.entries()),
        };
        try {
          await this.sessionStorage.set({ [BACKGROUND_TAB_STATE_KEY]: snapshot });
        } catch {
          // Ignore session storage write errors
        }
      }
    })().finally(() => {
      this.persistPromise = null;
    });
    return this.persistPromise;
  }

  async flush(): Promise<void> {
    await this.queuePersist();
  }

  getTabOverride(tabId: number): TabOverride | undefined {
    return this.tabOverrides.get(tabId);
  }

  setTabOverride(tabId: number, override: TabOverride): void {
    this.tabOverrides.set(tabId, override);
    void this.queuePersist();
  }

  deleteTabOverride(tabId: number): void {
    if (this.tabOverrides.delete(tabId)) {
      void this.queuePersist();
    }
  }

  getLastTabPattern(tabId: number): string | null {
    return this.lastTabPattern.get(tabId) ?? null;
  }

  setLastTabPattern(tabId: number, pattern: string | null): void {
    if (this.lastTabPattern.get(tabId) === pattern && this.lastTabPattern.has(tabId)) {
      return;
    }
    this.lastTabPattern.set(tabId, pattern);
    void this.queuePersist();
  }

  getTabTitleWatch(tabId: number): TabTitleWatchState | undefined {
    return this.tabTitleWatch.get(tabId);
  }

  setTabTitleWatch(tabId: number, state: TabTitleWatchState): void {
    this.tabTitleWatch.set(tabId, state);
    void this.queuePersist();
  }

  getPendingNotice(tabId: number): PendingNoticeEntry | undefined {
    return this.pendingNotices.get(tabId);
  }

  setPendingNotice(tabId: number, entry: PendingNoticeEntry): void {
    this.pendingNotices.set(tabId, entry);
    void this.queuePersist();
  }

  deletePendingNotice(tabId: number): void {
    if (this.pendingNotices.delete(tabId)) {
      void this.queuePersist();
    }
  }

  setManualSearchTab(tabId: number, timestampMs: number): void {
    this.manualSearchTabs.set(tabId, timestampMs);
    void this.queuePersist();
  }

  consumeManualSearchTab(tabId: number, nowMs = Date.now()): boolean {
    const ts = this.manualSearchTabs.get(tabId);
    const had = this.manualSearchTabs.delete(tabId);
    if (had) {
      void this.queuePersist();
    }
    return typeof ts === 'number' && nowMs - ts <= this.manualSearchTtlMs;
  }

  clearTab(tabId: number): void {
    const changed =
      this.tabOverrides.delete(tabId) ||
      this.lastTabPattern.delete(tabId) ||
      this.tabTitleWatch.delete(tabId) ||
      this.pendingNotices.delete(tabId) ||
      this.manualSearchTabs.delete(tabId);
    if (changed) {
      void this.queuePersist();
    }
  }
}

export interface AlarmLike {
  name: string;
}

export interface AlarmsApiLike {
  create(name: string, alarmInfo: { periodInMinutes: number }): void | Promise<void>;
  onAlarm?: {
    addListener(cb: (alarm: AlarmLike) => void): void;
  };
}

/**
 * Registers the periodic MV3 alarm used to retry queued AnkiConnect cards even after the
 * service worker sleeps.
 */
export function setupAnkiRetryAlarm(
  alarmsApi: AlarmsApiLike | null | undefined,
  onTick: () => void,
): boolean {
  if (!alarmsApi || typeof alarmsApi.create !== 'function' || !alarmsApi.onAlarm?.addListener) {
    return false;
  }
  alarmsApi.onAlarm.addListener((alarm) => {
    if (alarm?.name === ANKI_RETRY_ALARM_NAME) {
      onTick();
    }
  });
  try {
    void Promise.resolve(
      alarmsApi.create(ANKI_RETRY_ALARM_NAME, { periodInMinutes: ANKI_RETRY_PERIOD_MINUTES }),
    ).catch(() => {
      // Ignore alarm creation errors
    });
  } catch {
    return false;
  }
  return true;
}
