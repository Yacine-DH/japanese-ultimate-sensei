// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import * as barrel from '../src/lib/auto-sync';
import {
  AUTO_SYNC_LAST_ATTEMPTS_SESSION_KEY,
  AUTO_SYNC_UNAVAILABLE_HOSTS_SESSION_KEY,
  AutoSyncStateMachine,
  BACKGROUND_SYNC_MAX_TICK_STEP_MS,
} from '../src/lib/auto-sync-model';
import { startSyncAudioRecording } from '../src/lib/auto-sync-recorder';
import {
  AudioUnavailableHintTracker,
  AutoSyncStatusStore,
  BackgroundAutoSyncScheduler,
} from '../src/lib/auto-sync-scheduler';
import type { SessionStorageLike } from '../src/lib/line-cache';

function createMemoryStorage(): SessionStorageLike & { store: Record<string, unknown> } {
  const store: Record<string, unknown> = {};
  return {
    store,
    async get(key) {
      return key in store ? { [key]: store[key] } : {};
    },
    async set(items) {
      Object.assign(store, items);
    },
  };
}

describe('auto-sync module split & barrel exports', () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('re-exports every submodule symbol by reference from auto-sync.ts', () => {
    expect(barrel.AutoSyncStateMachine).toBe(AutoSyncStateMachine);
    expect(barrel.startSyncAudioRecording).toBe(startSyncAudioRecording);
    expect(barrel.BackgroundAutoSyncScheduler).toBe(BackgroundAutoSyncScheduler);
    expect(barrel.AudioUnavailableHintTracker).toBe(AudioUnavailableHintTracker);
    expect(barrel.AutoSyncStatusStore).toBe(AutoSyncStatusStore);
  });

  it('aborts cleanly when MediaRecorder/MediaStream are unavailable or stream has no audio track', async () => {
    vi.stubGlobal('MediaRecorder', undefined);
    const video = document.createElement('video');
    Object.defineProperty(video, 'paused', { value: false, configurable: true });
    Object.defineProperty(video, 'ended', { value: false, configurable: true });
    Object.defineProperty(video, 'playbackRate', { value: 1, configurable: true });

    const machine = new AutoSyncStateMachine();
    const states: string[] = [];
    const handle = startSyncAudioRecording({
      video,
      machine,
      onStateChange: (s) => states.push(s.phase),
    });

    const result = await handle.promise;
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.reason).toBe('unavailable');
    }
    expect(states).toContain('aborted');
  });

  it('cleans up listeners and handles repeated cancel() calls after MediaRecorder errors', async () => {
    const stopTrack = vi.fn();
    const recorders: FakeRecorder[] = [];

    class FakeMediaStream {
      constructor(private readonly tracks: Array<{ stop: () => void }>) {}
      getAudioTracks() {
        return this.tracks;
      }
    }

    class FakeRecorder {
      state: 'inactive' | 'recording' = 'inactive';
      mimeType = 'audio/webm';
      stopCalls = 0;
      onstart: (() => void) | null = null;
      ondataavailable: ((ev: { data: Blob }) => void) | null = null;
      onstop: (() => void) | null = null;
      onerror: (() => void) | null = null;
      static isTypeSupported = () => true;
      constructor() {
        recorders.push(this);
      }
      start() {
        this.state = 'recording';
        this.onstart?.();
      }
      stop() {
        this.stopCalls += 1;
        this.state = 'inactive';
        this.onstop?.();
      }
    }

    vi.stubGlobal('MediaStream', FakeMediaStream);
    vi.stubGlobal('MediaRecorder', FakeRecorder);

    const video = document.createElement('video');
    const removeListenerSpy = vi.spyOn(video, 'removeEventListener');
    Object.defineProperty(video, 'paused', { value: false, configurable: true });
    Object.defineProperty(video, 'ended', { value: false, configurable: true });
    Object.defineProperty(video, 'playbackRate', { value: 1, configurable: true });
    Object.defineProperty(video, 'currentTime', { value: 12, configurable: true });
    Object.defineProperty(video, 'captureStream', {
      value: () => ({
        getAudioTracks: () => [{ stop: stopTrack }],
      }),
      configurable: true,
    });

    const machine = new AutoSyncStateMachine();
    const handle = startSyncAudioRecording({
      video,
      machine,
      onStateChange: () => {},
      tickIntervalMs: 500,
    });

    expect(recorders).toHaveLength(1);
    recorders[0]!.onerror?.();
    handle.cancel('cancelled');
    handle.cancel('cancelled');

    const result = await handle.promise;
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.reason).toBe('recorder_error');
    }
    expect(removeListenerSpy).toHaveBeenCalledTimes(9);
    expect(recorders[0]!.stopCalls).toBe(1);
    expect(stopTrack).not.toHaveBeenCalled();
  });

  it('deduplicates unavailable hosts, tolerates storage failures, and caps scheduler tick steps', async () => {
    const storage = createMemoryStorage();
    const tracker = new AudioUnavailableHintTracker(storage);

    expect(await tracker.claimForHost('Example.COM')).toBe(true);
    expect(await tracker.claimForHost('example.com')).toBe(false);
    expect(storage.store[AUTO_SYNC_UNAVAILABLE_HOSTS_SESSION_KEY]).toEqual(['example.com']);

    const brokenStorage: SessionStorageLike = {
      get: async () => {
        throw new Error('storage down');
      },
      set: async () => {
        throw new Error('quota exceeded');
      },
    };
    const fallbackTracker = new AudioUnavailableHintTracker(brokenStorage);
    expect(await fallbackTracker.claimForHost('site.jp')).toBe(true);
    expect(await fallbackTracker.claimForHost('site.jp')).toBe(false);

    const statusStore = new AutoSyncStatusStore(storage);
    storage.store[AUTO_SYNC_LAST_ATTEMPTS_SESSION_KEY] = 'not-an-object';
    expect(await statusStore.get(99)).toBeNull();

    const scheduler = new BackgroundAutoSyncScheduler({ intervalMs: 30_000 });
    scheduler.resetForEpisode(5);
    expect(
      scheduler.tick({
        nowMs: 1_000,
        videoMs: 5_000,
        episodeId: 5,
        overlayEnabled: true,
        isPlaying: true,
        isSeeking: false,
        playbackRate: 1,
        isBuffering: false,
        isCapturing: false,
        isSyncActive: false,
        autoPauseEachLine: false,
      }),
    ).toBeNull();
    scheduler.tick({
      nowMs: 1_000 + 60_000,
      videoMs: 65_000,
      episodeId: 5,
      overlayEnabled: true,
      isPlaying: true,
      isSeeking: false,
      playbackRate: 1,
      isBuffering: false,
      isCapturing: false,
      isSyncActive: false,
      autoPauseEachLine: false,
    });
    // Jump should be capped to BACKGROUND_SYNC_MAX_TICK_STEP_MS (10 s)
    expect(scheduler.getPlayingMsSinceLastSync()).toBe(BACKGROUND_SYNC_MAX_TICK_STEP_MS);

    scheduler.resetForEpisode(6);
    expect(scheduler.getPlayingMsSinceLastSync()).toBe(0);
    expect(scheduler.hasPendingSeekSync()).toBe(false);
  });
});
