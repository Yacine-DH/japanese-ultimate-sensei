/**
 * Bounded LRU map to keep per-tab caches from growing without limit during long browsing sessions.
 */
export class BoundedMap<K, V> {
  private readonly store = new Map<K, V>();
  private readonly maxEntries: number;

  constructor(maxEntries: number) {
    this.maxEntries = Math.max(0, Math.floor(maxEntries));
  }

  get size(): number {
    return this.store.size;
  }

  has(key: K): boolean {
    return this.store.has(key);
  }

  get(key: K): V | undefined {
    const value = this.store.get(key);
    if (value === undefined && !this.store.has(key)) {
      return undefined;
    }
    // Refresh LRU order on read.
    this.store.delete(key);
    this.store.set(key, value as V);
    return value;
  }

  set(key: K, value: V): this {
    if (this.maxEntries <= 0) {
      return this;
    }
    if (this.store.has(key)) {
      this.store.delete(key);
    }
    this.store.set(key, value);
    while (this.store.size > this.maxEntries) {
      const oldest = this.store.keys().next().value as K;
      this.store.delete(oldest);
    }
    return this;
  }

  delete(key: K): boolean {
    return this.store.delete(key);
  }

  clear(): void {
    this.store.clear();
  }
}

/**
 * Bounded insertion/recency-ordered set for deduplicating per-tab notices without unbounded growth.
 */
export class BoundedSet<T> {
  private readonly map: BoundedMap<T, true>;

  constructor(maxEntries: number) {
    this.map = new BoundedMap<T, true>(maxEntries);
  }

  get size(): number {
    return this.map.size;
  }

  has(value: T): boolean {
    return this.map.has(value);
  }

  add(value: T): this {
    this.map.set(value, true);
    return this;
  }

  clear(): void {
    this.map.clear();
  }
}

export interface VideoScanTimerState {
  tabOverlayEnabled: boolean;
  episodeId: number | null;
  hasPendingNotice: boolean;
  serverConfigured: boolean;
  checkedUnconfiguredHint: boolean;
  hasAttachedVideo: boolean;
}

/**
 * Only run periodic `<video>` discovery/monitoring when the tab actually needs the Sensei overlay,
 * has a queued auto-attach notice, already holds an attached video, or still needs the `#170`
 * unconfigured-server check.
 */
export function shouldRunVideoScan(state: VideoScanTimerState): boolean {
  if (state.tabOverlayEnabled && state.episodeId !== null) {
    return true;
  }
  if (state.hasPendingNotice || state.hasAttachedVideo) {
    return true;
  }
  return !state.serverConfigured && !state.checkedUnconfiguredHint;
}

export interface PlaybackTimerState {
  tabOverlayEnabled: boolean;
  episodeId: number | null;
  hasConnectedVideo: boolean;
}

/**
 * Only run background auto-sync, watch heartbeat, and live translation polling intervals when
 * an attached episode overlay is actively mounted on a connected `<video>`.
 */
export function shouldRunActivePlaybackTimers(state: PlaybackTimerState): boolean {
  return state.tabOverlayEnabled && state.episodeId !== null && state.hasConnectedVideo;
}
