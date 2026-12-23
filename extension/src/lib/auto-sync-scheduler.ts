import type { SessionStorageLike } from './line-cache';
import {
  AUTO_SYNC_LAST_ATTEMPTS_SESSION_KEY,
  AUTO_SYNC_UNAVAILABLE_HOSTS_SESSION_KEY,
  BACKGROUND_SYNC_INTERVAL_MS,
  BACKGROUND_SYNC_MAX_TICK_STEP_MS,
  BACKGROUND_SYNC_SEEK_BURST_MS,
  BACKGROUND_SYNC_SEEK_SETTLE_MS,
  BACKGROUND_SYNC_SEEK_THRESHOLD_MS,
  OPENING_GAP_SYNC_DELAY_MS,
  OPENING_GAP_TRIGGER_WINDOW_MS,
  type AutoSyncAttemptRecord,
  type BackgroundSyncTriggerReason,
  isNormalPlaybackRate,
  type OpeningGap,
} from './auto-sync-model';

/**
 * Tracks hosts where the one-time "can't hear this video" toast has already
 * been shown during the current browser session (#187).
 */
export class AudioUnavailableHintTracker {
  private readonly hostsInMemory = new Set<string>();
  private queue: Promise<void> = Promise.resolve();

  constructor(private readonly storage: SessionStorageLike | null) {}

  async claimForHost(rawHost: string | null | undefined): Promise<boolean> {
    const host = rawHost?.trim().toLowerCase() || '__unknown__';
    let claimed = false;

    const next = this.queue.then(async () => {
      if (this.hostsInMemory.has(host)) {
        claimed = false;
        return;
      }

      let storedHosts: string[] = [];
      if (this.storage) {
        try {
          const data = await this.storage.get(AUTO_SYNC_UNAVAILABLE_HOSTS_SESSION_KEY);
          const raw = data?.[AUTO_SYNC_UNAVAILABLE_HOSTS_SESSION_KEY];
          if (Array.isArray(raw)) {
            storedHosts = raw.filter((item): item is string => typeof item === 'string');
            for (const h of storedHosts) {
              this.hostsInMemory.add(h);
            }
          }
        } catch {
          // Fall back to in-memory set
        }
      }

      if (this.hostsInMemory.has(host)) {
        claimed = false;
        return;
      }

      this.hostsInMemory.add(host);
      if (this.storage) {
        try {
          const nextList = Array.from(new Set([...storedHosts, host]));
          await this.storage.set({ [AUTO_SYNC_UNAVAILABLE_HOSTS_SESSION_KEY]: nextList });
        } catch {
          // Best-effort persistence
        }
      }
      claimed = true;
    });

    this.queue = next.catch(() => undefined);
    await next;
    return claimed;
  }
}

/**
 * Stores the latest auto-sync attempt per episode in memory + `storage.session`
 * so the popup can always explain what happened (#187).
 */
export class AutoSyncStatusStore {
  private readonly records = new Map<number, AutoSyncAttemptRecord>();
  private loadedFromStorage = false;

  constructor(private readonly storage: SessionStorageLike | null) {}

  private async ensureLoaded(): Promise<void> {
    if (this.loadedFromStorage || !this.storage) {
      this.loadedFromStorage = true;
      return;
    }
    this.loadedFromStorage = true;
    try {
      const data = await this.storage.get(AUTO_SYNC_LAST_ATTEMPTS_SESSION_KEY);
      const raw = data?.[AUTO_SYNC_LAST_ATTEMPTS_SESSION_KEY];
      if (raw && typeof raw === 'object') {
        for (const [key, val] of Object.entries(raw as Record<string, unknown>)) {
          const epId = Number(key);
          if (
            Number.isInteger(epId) &&
            val &&
            typeof val === 'object' &&
            typeof (val as AutoSyncAttemptRecord).kind === 'string'
          ) {
            this.records.set(epId, val as AutoSyncAttemptRecord);
          }
        }
      }
    } catch {
      // Ignore session storage read errors
    }
  }

  async set(record: AutoSyncAttemptRecord): Promise<void> {
    await this.ensureLoaded();
    this.records.set(record.episodeId, record);
    if (this.storage) {
      try {
        const serialized: Record<string, AutoSyncAttemptRecord> = {};
        for (const [id, rec] of this.records.entries()) {
          serialized[String(id)] = rec;
        }
        await this.storage.set({ [AUTO_SYNC_LAST_ATTEMPTS_SESSION_KEY]: serialized });
      } catch {
        // Ignore session storage write errors
      }
    }
  }

  async get(episodeId: number): Promise<AutoSyncAttemptRecord | null> {
    await this.ensureLoaded();
    return this.records.get(episodeId) ?? null;
  }
}

export interface BackgroundAutoSyncSchedulerOptions {
  enabled?: boolean;
  intervalMs?: number;
  seekThresholdMs?: number;
  seekSettleMs?: number;
  seekBurstMs?: number;
  openingDelayMs?: number;
  openingWindowMs?: number;
}

export interface BackgroundSyncTickInput {
  nowMs: number;
  videoMs: number;
  effectiveOffsetMs?: number;
  episodeId: number | null;
  overlayEnabled: boolean;
  isPlaying: boolean;
  isSeeking: boolean;
  playbackRate: number;
  isBuffering: boolean;
  isCapturing: boolean;
  isSyncActive: boolean;
  autoPauseEachLine: boolean;
}

/**
 * Decides when to quietly kick off a 45 s background re-sync sample (#138, #187):
 * - Periodically after ~3 minutes of normal 1× playback with subtitles attached.
 * - Right after any seek (or rapid scrub burst / "Skip intro" jump) of more than 30 s, once playback settles.
 * - Shortly after the first long subtitle gap (opening song) ends, where TV-timed files jump.
 */
export class BackgroundAutoSyncScheduler {
  readonly intervalMs: number;
  readonly seekThresholdMs: number;
  readonly seekSettleMs: number;
  readonly seekBurstMs: number;
  readonly openingDelayMs: number;
  readonly openingWindowMs: number;

  private enabled: boolean;
  private episodeId: number | null = null;
  private unavailableForVideo = false;
  private playingMsSinceLastSync = 0;
  private lastTickWallMs: number | null = null;
  private lastSteadyVideoMs: number | null = null;
  private seekOriginVideoMs: number | null = null;
  private lastSeekWallMs: number | null = null;
  private pendingSeekSyncAtMs: number | null = null;
  private openingGap: OpeningGap | null = null;
  private openingSyncTriggered = false;

  constructor(options: BackgroundAutoSyncSchedulerOptions = {}) {
    this.enabled = options.enabled ?? true;
    this.intervalMs = Math.max(1_000, Math.round(options.intervalMs ?? BACKGROUND_SYNC_INTERVAL_MS));
    this.seekThresholdMs = Math.max(
      1_000,
      Math.round(options.seekThresholdMs ?? BACKGROUND_SYNC_SEEK_THRESHOLD_MS),
    );
    this.seekSettleMs = Math.max(
      0,
      Math.round(options.seekSettleMs ?? BACKGROUND_SYNC_SEEK_SETTLE_MS),
    );
    this.seekBurstMs = Math.max(0, Math.round(options.seekBurstMs ?? BACKGROUND_SYNC_SEEK_BURST_MS));
    this.openingDelayMs = Math.max(
      0,
      Math.round(options.openingDelayMs ?? OPENING_GAP_SYNC_DELAY_MS),
    );
    this.openingWindowMs = Math.max(
      5_000,
      Math.round(options.openingWindowMs ?? OPENING_GAP_TRIGGER_WINDOW_MS),
    );
  }

  setEnabled(enabled: boolean): void {
    this.enabled = enabled;
    if (!enabled) {
      this.pendingSeekSyncAtMs = null;
      this.seekOriginVideoMs = null;
    }
  }

  isUnavailableForVideo(): boolean {
    return this.unavailableForVideo;
  }

  setOpeningGap(gap: OpeningGap | null): void {
    this.openingGap = gap;
    this.openingSyncTriggered = false;
  }

  getOpeningGap(): OpeningGap | null {
    return this.openingGap;
  }

  observeVideoPosition(videoMs: number, nowMs: number): void {
    if (!Number.isFinite(videoMs) || videoMs < 0) return;
    if (this.lastSteadyVideoMs === null) {
      this.lastSteadyVideoMs = videoMs;
      this.lastTickWallMs = nowMs;
    }
  }

  markUnavailableForVideo(): void {
    this.unavailableForVideo = true;
    this.pendingSeekSyncAtMs = null;
    this.seekOriginVideoMs = null;
  }

  resetForVideo(): void {
    this.unavailableForVideo = false;
    this.playingMsSinceLastSync = 0;
    this.lastTickWallMs = null;
    this.lastSteadyVideoMs = null;
    this.seekOriginVideoMs = null;
    this.lastSeekWallMs = null;
    this.pendingSeekSyncAtMs = null;
  }

  resetForEpisode(episodeId: number | null): void {
    this.episodeId = episodeId;
    this.playingMsSinceLastSync = 0;
    this.lastTickWallMs = null;
    this.lastSteadyVideoMs = null;
    this.seekOriginVideoMs = null;
    this.lastSeekWallMs = null;
    this.pendingSeekSyncAtMs = null;
    this.openingGap = null;
    this.openingSyncTriggered = false;
  }

  markSyncStarted(nowMs: number, videoMs?: number, effectiveOffsetMs = 0): void {
    this.playingMsSinceLastSync = 0;
    this.pendingSeekSyncAtMs = null;
    this.seekOriginVideoMs = null;
    this.lastSeekWallMs = null;
    this.lastTickWallMs = nowMs;
    if (
      this.openingGap !== null &&
      videoMs !== undefined &&
      Number.isFinite(videoMs) &&
      videoMs >= this.openingGap.endMs + effectiveOffsetMs - 15_000
    ) {
      this.openingSyncTriggered = true;
    }
  }

  markSyncFinished(nowMs: number): void {
    this.playingMsSinceLastSync = 0;
    this.lastTickWallMs = nowMs;
  }

  onSeeked(newVideoMs: number, nowMs: number, options?: { isCapturing?: boolean }): boolean {
    if (!Number.isFinite(newVideoMs) || newVideoMs < 0) {
      return false;
    }
    if (options?.isCapturing) {
      this.lastSteadyVideoMs = newVideoMs;
      return false;
    }
    if (!this.enabled || this.unavailableForVideo || this.episodeId === null) {
      this.lastSteadyVideoMs = newVideoMs;
      return false;
    }

    const inBurst =
      this.seekOriginVideoMs !== null &&
      this.lastSeekWallMs !== null &&
      nowMs - this.lastSeekWallMs <= this.seekBurstMs;

    const originMs = inBurst ? this.seekOriginVideoMs : this.lastSteadyVideoMs;
    this.lastSeekWallMs = nowMs;
    this.lastSteadyVideoMs = newVideoMs;

    if (originMs === null) {
      return false;
    }
    if (!inBurst) {
      this.seekOriginVideoMs = originMs;
    }

    const jumpMs = Math.abs(newVideoMs - originMs);
    if (jumpMs > this.seekThresholdMs) {
      this.pendingSeekSyncAtMs = nowMs + this.seekSettleMs;
      return true;
    }
    return false;
  }

  tick(input: BackgroundSyncTickInput): BackgroundSyncTriggerReason | null {
    if (input.episodeId !== this.episodeId) {
      this.resetForEpisode(input.episodeId);
    }

    // Detect discontinuous > 30 s jumps (e.g. a site's "Skip intro" button that shifts
    // currentTime by ~85 s before or without a separate seeked callback reaching us first).
    if (
      !input.isSeeking &&
      !input.isCapturing &&
      Number.isFinite(input.videoMs) &&
      input.videoMs >= 0
    ) {
      if (
        this.lastSteadyVideoMs !== null &&
        this.enabled &&
        !this.unavailableForVideo &&
        input.episodeId !== null &&
        this.pendingSeekSyncAtMs === null
      ) {
        const wallDelta =
          this.lastTickWallMs !== null ? Math.max(0, input.nowMs - this.lastTickWallMs) : 0;
        const rate = Number.isFinite(input.playbackRate) ? Math.max(1, Math.abs(input.playbackRate)) : 1;
        const expectedMaxAdvance = wallDelta * rate + 5_000;
        const actualDelta = Math.abs(input.videoMs - this.lastSteadyVideoMs);
        if (actualDelta > this.seekThresholdMs && actualDelta > expectedMaxAdvance) {
          this.pendingSeekSyncAtMs = input.nowMs + this.seekSettleMs;
        }
      }
      this.lastSteadyVideoMs = input.videoMs;
    }

    if (
      this.seekOriginVideoMs !== null &&
      this.pendingSeekSyncAtMs === null &&
      this.lastSeekWallMs !== null &&
      input.nowMs - this.lastSeekWallMs > this.seekBurstMs
    ) {
      this.seekOriginVideoMs = null;
    }

    const canRun =
      this.enabled &&
      !this.unavailableForVideo &&
      input.overlayEnabled &&
      input.episodeId !== null &&
      !input.isCapturing &&
      !input.isSyncActive &&
      !input.autoPauseEachLine;

    const playbackEligible =
      canRun &&
      input.isPlaying &&
      !input.isSeeking &&
      !input.isBuffering &&
      isNormalPlaybackRate(input.playbackRate);

    if (!playbackEligible) {
      this.lastTickWallMs = input.nowMs;
      return null;
    }

    if (this.pendingSeekSyncAtMs !== null) {
      if (input.nowMs >= this.pendingSeekSyncAtMs) {
        this.pendingSeekSyncAtMs = null;
        this.seekOriginVideoMs = null;
        this.lastSeekWallMs = null;
        this.playingMsSinceLastSync = 0;
        this.lastTickWallMs = input.nowMs;
        if (
          this.openingGap !== null &&
          input.videoMs >= this.openingGap.endMs + (input.effectiveOffsetMs ?? 0) - 15_000
        ) {
          this.openingSyncTriggered = true;
        }
        return 'seek';
      }
      this.lastTickWallMs = input.nowMs;
      return null;
    }

    // Trigger once shortly after the opening gap ends (where TV-timed subs jump).
    if (this.openingGap !== null && !this.openingSyncTriggered && Number.isFinite(input.videoMs)) {
      const triggerAtVideoMs =
        this.openingGap.endMs + (input.effectiveOffsetMs ?? 0) + this.openingDelayMs;
      if (
        input.videoMs >= triggerAtVideoMs &&
        input.videoMs <= triggerAtVideoMs + this.openingWindowMs
      ) {
        this.openingSyncTriggered = true;
        this.playingMsSinceLastSync = 0;
        this.lastTickWallMs = input.nowMs;
        return 'opening';
      }
      if (input.videoMs > triggerAtVideoMs + this.openingWindowMs) {
        this.openingSyncTriggered = true;
      }
    }

    if (this.lastTickWallMs !== null) {
      const rawDelta = Math.max(0, input.nowMs - this.lastTickWallMs);
      this.playingMsSinceLastSync += Math.min(rawDelta, BACKGROUND_SYNC_MAX_TICK_STEP_MS);
    }
    this.lastTickWallMs = input.nowMs;

    if (this.playingMsSinceLastSync >= this.intervalMs) {
      this.playingMsSinceLastSync = 0;
      this.pendingSeekSyncAtMs = null;
      this.seekOriginVideoMs = null;
      this.lastSeekWallMs = null;
      return 'periodic';
    }

    return null;
  }

  getPlayingMsSinceLastSync(): number {
    return this.playingMsSinceLastSync;
  }

  hasPendingSeekSync(): boolean {
    return this.pendingSeekSyncAtMs !== null;
  }
}
