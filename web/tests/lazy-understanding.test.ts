import { describe, expect, it, vi } from 'vitest';
import { apiClient } from '../src/api/client';
import {
  createConcurrencyLimiter,
  DEFAULT_UNDERSTANDING_CONCURRENCY,
  observeOnceInView,
} from '../src/lib/lazy-understanding';

describe('Library lazy understanding concurrency & visibility helpers', () => {
  it('caps concurrent requests at 4 across 25 queued bars and releases slots on errors', async () => {
    expect(DEFAULT_UNDERSTANDING_CONCURRENCY).toBe(4);
    const limiter = createConcurrencyLimiter(4);

    let active = 0;
    let peak = 0;
    const resolvers: Array<() => void> = [];
    const started: number[] = [];

    const tasks = Array.from({ length: 25 }, (_, idx) =>
      limiter
        .run(
          () =>
            new Promise<number>((resolve, reject) => {
              started.push(idx);
              active += 1;
              peak = Math.max(peak, active);
              resolvers.push(() => {
                active -= 1;
                if (idx === 1) {
                  reject(new Error('transient 500'));
                } else {
                  resolve(idx);
                }
              });
            }),
        )
        .catch((err) => err as Error),
    );

    await vi.waitFor(() => {
      expect(started).toHaveLength(4);
    });
    expect(limiter.activeCount()).toBe(4);
    expect(limiter.pendingCount()).toBe(21);

    // Drain in waves as slots become free (bounded guard prevents infinite hang on regressions).
    let drainTicks = 0;
    while ((resolvers.length > 0 || limiter.pendingCount() > 0) && drainTicks < 500) {
      drainTicks += 1;
      const nextResolve = resolvers.shift();
      if (nextResolve) {
        nextResolve();
      }
      await Promise.resolve();
      await Promise.resolve();
    }
    expect(drainTicks).toBeLessThan(500);

    const results = await Promise.all(tasks);
    expect(peak).toBe(4);
    expect(started).toHaveLength(25);
    expect(results[0]).toBe(0);
    expect(results[1]).toBeInstanceOf(Error);
    expect(results[24]).toBe(24);
    expect(limiter.activeCount()).toBe(0);
    expect(limiter.pendingCount()).toBe(0);
  });

  it('aborts queued tasks immediately without invoking fn when AbortSignal fires', async () => {
    const limiter = createConcurrencyLimiter(1);
    let releaseFirst!: () => void;
    const first = limiter.run(
      () =>
        new Promise<string>((resolve) => {
          releaseFirst = () => resolve('first');
        }),
    );

    const ac = new AbortController();
    const skippedFn = vi.fn(async () => 'never');
    const second = limiter.run(skippedFn, ac.signal);

    expect(limiter.pendingCount()).toBe(1);
    ac.abort();

    await expect(second).rejects.toMatchObject({ name: 'AbortError' });
    expect(skippedFn).not.toHaveBeenCalled();
    expect(limiter.pendingCount()).toBe(0);

    releaseFirst();
    await expect(first).resolves.toBe('first');
  });

  it('threads AbortSignal throughlimiter and apiClient.getEpisodeUnderstanding to fetch', async () => {
    const originalFetch = globalThis.fetch;
    const ac = new AbortController();
    const fetchSpy = vi.fn(async () => new Response(JSON.stringify({ token_pct: 50 }), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    }));
    globalThis.fetch = fetchSpy as unknown as typeof fetch;

    try {
      const limiter = createConcurrencyLimiter(1);
      await limiter.run(
        (innerSignal) => apiClient.getEpisodeUnderstanding(9, { signal: innerSignal }),
        ac.signal,
      );
      expect(fetchSpy).toHaveBeenCalledTimes(1);
      const init = (fetchSpy.mock.calls[0] as unknown[])[1] as RequestInit | undefined;
      expect(init?.signal).toBe(ac.signal);
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it('observes viewport entry once via IntersectionObserver and falls back when missing', () => {
    const originalObserver = globalThis.IntersectionObserver;
    try {
      let callback!: IntersectionObserverCallback;
      const observe = vi.fn();
      const disconnect = vi.fn();

      globalThis.IntersectionObserver = vi.fn((cb: IntersectionObserverCallback) => {
        callback = cb;
        return {
          observe,
          disconnect,
          unobserve: vi.fn(),
          takeRecords: vi.fn(() => []),
          root: null,
          rootMargin: '200px 0px',
          thresholds: [0],
        };
      }) as unknown as typeof IntersectionObserver;

      const onVisible = vi.fn();
      const fakeEl = {} as Element;
      const cleanup = observeOnceInView(fakeEl, onVisible);

      expect(observe).toHaveBeenCalledWith(fakeEl);
      expect(onVisible).not.toHaveBeenCalled();

      // Non-intersecting callback does not trigger.
      callback([{ isIntersecting: false, intersectionRatio: 0 } as IntersectionObserverEntry], {} as IntersectionObserver);
      expect(onVisible).not.toHaveBeenCalled();

      // Intersecting triggers once and disconnects immediately.
      callback([{ isIntersecting: true, intersectionRatio: 0.2 } as IntersectionObserverEntry], {} as IntersectionObserver);
      callback([{ isIntersecting: true, intersectionRatio: 0.5 } as IntersectionObserverEntry], {} as IntersectionObserver);
      expect(onVisible).toHaveBeenCalledTimes(1);
      expect(disconnect).toHaveBeenCalledTimes(1);
      cleanup();

      // Fallback when IntersectionObserver is undefined.
      (globalThis as Record<string, unknown>).IntersectionObserver = undefined;
      const fallbackVisible = vi.fn();
      observeOnceInView(fakeEl, fallbackVisible);
      expect(fallbackVisible).toHaveBeenCalledTimes(1);
    } finally {
      globalThis.IntersectionObserver = originalObserver;
    }
  });
});
