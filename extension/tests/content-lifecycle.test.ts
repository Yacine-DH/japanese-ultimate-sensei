import { describe, expect, it } from 'vitest';
import {
  BoundedMap,
  BoundedSet,
  shouldRunActivePlaybackTimers,
  shouldRunVideoScan,
} from '../src/lib/content-lifecycle';

describe('BoundedMap & BoundedSet', () => {
  it('evicts the least-recently-used entry once maxEntries is exceeded', () => {
    const cache = new BoundedMap<string, number>(3);
    cache.set('a', 1);
    cache.set('b', 2);
    cache.set('c', 3);

    // Touch 'a' so 'b' becomes the oldest entry.
    expect(cache.get('a')).toBe(1);

    cache.set('d', 4);
    expect(cache.size).toBe(3);
    expect(cache.has('b')).toBe(false);
    expect(cache.get('a')).toBe(1);
    expect(cache.get('c')).toBe(3);
    expect(cache.get('d')).toBe(4);
  });

  it('handles zero maxEntries and clear/delete cleanly', () => {
    const zero = new BoundedMap<string, number>(0);
    zero.set('x', 1);
    expect(zero.size).toBe(0);
    expect(zero.get('x')).toBeUndefined();

    const set = new BoundedSet<string>(2);
    set.add('n1');
    set.add('n2');
    set.add('n3');
    expect(set.size).toBe(2);
    expect(set.has('n1')).toBe(false);
    expect(set.has('n2')).toBe(true);
    expect(set.has('n3')).toBe(true);
    set.clear();
    expect(set.size).toBe(0);
  });
});

describe('content-script timer gating', () => {
  it('stays idle when server is configured and no episode, video, or notice is active', () => {
    expect(
      shouldRunVideoScan({
        tabOverlayEnabled: false,
        episodeId: null,
        hasPendingNotice: false,
        serverConfigured: true,
        checkedUnconfiguredHint: false,
        hasAttachedVideo: false,
      }),
    ).toBe(false);
  });

  it('keeps scan enabled for #170 unconfigured hint until checked, then stops on idle tabs', () => {
    expect(
      shouldRunVideoScan({
        tabOverlayEnabled: false,
        episodeId: null,
        hasPendingNotice: false,
        serverConfigured: false,
        checkedUnconfiguredHint: false,
        hasAttachedVideo: false,
      }),
    ).toBe(true);

    expect(
      shouldRunVideoScan({
        tabOverlayEnabled: false,
        episodeId: null,
        hasPendingNotice: false,
        serverConfigured: false,
        checkedUnconfiguredHint: true,
        hasAttachedVideo: false,
      }),
    ).toBe(false);
  });

  it('enables scan when overlay is active, notice is pending, or a video is attached', () => {
    expect(
      shouldRunVideoScan({
        tabOverlayEnabled: true,
        episodeId: 42,
        hasPendingNotice: false,
        serverConfigured: true,
        checkedUnconfiguredHint: true,
        hasAttachedVideo: false,
      }),
    ).toBe(true);

    expect(
      shouldRunVideoScan({
        tabOverlayEnabled: false,
        episodeId: null,
        hasPendingNotice: true,
        serverConfigured: true,
        checkedUnconfiguredHint: true,
        hasAttachedVideo: false,
      }),
    ).toBe(true);

    expect(
      shouldRunVideoScan({
        tabOverlayEnabled: false,
        episodeId: null,
        hasPendingNotice: false,
        serverConfigured: true,
        checkedUnconfiguredHint: true,
        hasAttachedVideo: true,
      }),
    ).toBe(true);
  });

  it('gates playback timers strictly on connected video with enabled episode overlay', () => {
    expect(
      shouldRunActivePlaybackTimers({
        tabOverlayEnabled: true,
        episodeId: 12,
        hasConnectedVideo: true,
      }),
    ).toBe(true);

    expect(
      shouldRunActivePlaybackTimers({
        tabOverlayEnabled: true,
        episodeId: 12,
        hasConnectedVideo: false,
      }),
    ).toBe(false);

    expect(
      shouldRunActivePlaybackTimers({
        tabOverlayEnabled: false,
        episodeId: 12,
        hasConnectedVideo: true,
      }),
    ).toBe(false);

    expect(
      shouldRunActivePlaybackTimers({
        tabOverlayEnabled: true,
        episodeId: null,
        hasConnectedVideo: true,
      }),
    ).toBe(false);
  });
});
