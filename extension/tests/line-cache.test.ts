import { describe, expect, it, vi } from 'vitest';
import type { EpisodeOut, LineOut } from '../src/api/client';
import {
  DEFAULT_MAX_CACHED_EPISODES,
  EpisodeTranscriptCache,
  type SessionStorageLike,
  shouldLoadTranscriptForFrame,
} from '../src/lib/line-cache';

function makeEpisode(id = 1): EpisodeOut {
  return {
    id,
    anime_id: 1,
    anime_title: 'Frieren',
    number: 1,
    title: null,
    source: 'upload',
    source_filename: 'frieren.ass',
    sub_offset_ms: 0,
    sync_points: [],
    line_count: 1,
    created_at: '2026-11-17T00:00:00Z',
  };
}

function makeLines(): LineOut[] {
  return [
    {
      id: 10,
      idx: 0,
      start_ms: 1000,
      end_ms: 2500,
      text: '魔法',
      romaji: 'mahou',
      tokens: [
        {
          surface: '魔法',
          lemma: '魔法',
          reading: 'まほう',
          lemma_reading: 'まほう',
          pos: '名詞',
          pos_detail: ['一般'],
          furigana: [{ text: '魔法', ruby: 'まほう' }],
          romaji: 'mahou',
          is_content: true,
          is_proper_noun: false,
          word_id: 55,
          status: 'new',
          common: true,
        },
      ],
      translation_en: null,
      translation_de: null,
    },
  ];
}

describe('lazy transcript loading and background cache (#3)', () => {
  it('only loads transcript when frame has a qualifying video AND tab has an enabled episode', () => {
    expect(
      shouldLoadTranscriptForFrame({
        hasQualifyingVideo: false,
        tabEnabled: true,
        episodeId: 1,
      }),
    ).toBe(false);
    expect(
      shouldLoadTranscriptForFrame({
        hasQualifyingVideo: true,
        tabEnabled: false,
        episodeId: 1,
      }),
    ).toBe(false);
    expect(
      shouldLoadTranscriptForFrame({
        hasQualifyingVideo: true,
        tabEnabled: true,
        episodeId: null,
      }),
    ).toBe(false);
    expect(
      shouldLoadTranscriptForFrame({
        hasQualifyingVideo: true,
        tabEnabled: true,
        episodeId: 1,
      }),
    ).toBe(true);
  });

  it('caches episode and lines across concurrent and sequential calls, and updates on word status change', async () => {
    const store = new Map<string, unknown>();
    const session: SessionStorageLike = {
      async get(key) {
        return store.has(key) ? { [key]: store.get(key) } : {};
      },
      async set(items) {
        for (const [k, v] of Object.entries(items)) {
          store.set(k, v);
        }
      },
      async remove(key) {
        store.delete(key);
      },
    };

    const cache = new EpisodeTranscriptCache(session);
    const fetcher = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      data: makeLines(),
    });

    // Two concurrent requests share one fetch
    const [r1, r2] = await Promise.all([
      cache.getLines(1, fetcher),
      cache.getLines(1, fetcher),
    ]);
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(r1.data).toHaveLength(1);
    expect(r2.data).toHaveLength(1);

    // Updating word status updates cached lines in place and in session storage
    await cache.updateWordStatus(55, 'known');
    const r3 = await cache.getLines(1, fetcher);
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(r3.data?.[0]?.tokens[0]?.status).toBe('known');

    // A fresh cache instance reading from sessionStorage also gets the updated status without fetching
    const cacheAfterRestart = new EpisodeTranscriptCache(session);
    const r4 = await cacheAfterRestart.getLines(1, fetcher);
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(r4.data?.[0]?.tokens[0]?.status).toBe('known');

    // Episode metadata caching and invalidation
    const epFetcher = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      data: makeEpisode(1),
    });
    await cache.getEpisode(1, epFetcher);
    await cache.getEpisode(1, epFetcher);
    expect(epFetcher).toHaveBeenCalledTimes(1);

    await cache.invalidateEpisode(1);
    await cache.getEpisode(1, epFetcher);
    expect(epFetcher).toHaveBeenCalledTimes(2);
  });

  it('batches bulk status updates into one session write, avoids no-op writes, and updates cold session-stored episodes (#182)', async () => {
    const store = new Map<string, unknown>();
    const setSpy = vi.fn(async (items: Record<string, unknown>) => {
      for (const [k, v] of Object.entries(items)) {
        store.set(k, v);
      }
    });
    const session: SessionStorageLike = {
      async get(key) {
        return store.has(key) ? { [key]: store.get(key) } : {};
      },
      set: setSpy,
      async remove(key) {
        store.delete(key);
      },
    };

    const twoWordLines: LineOut[] = [
      {
        ...makeLines()[0]!,
        tokens: [
          makeLines()[0]!.tokens[0]!,
          {
            ...makeLines()[0]!.tokens[0]!,
            surface: '剣',
            lemma: '剣',
            reading: 'けん',
            lemma_reading: 'けん',
            word_id: 56,
            status: 'new',
          },
        ],
      },
    ];

    const cache1 = new EpisodeTranscriptCache(session);
    const fetcher = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      data: twoWordLines,
    });
    await cache1.getLines(7, fetcher);
    setSpy.mockClear();

    // Updating an unrelated wordId must not trigger any session write
    await cache1.updateWordStatus(999, 'known');
    expect(setSpy).not.toHaveBeenCalled();

    // Bulk updating both words writes session storage only once for episode 7
    await cache1.updateWordStatuses([55, 56], 'known');
    expect(setSpy).toHaveBeenCalledTimes(1);
    const updated = await cache1.getLines(7, fetcher);
    expect(updated.data?.[0]?.tokens.map((t) => t.status)).toEqual(['known', 'known']);

    // Cold service worker restart: fresh cache with empty memory map still updates episode 7 in session storage
    setSpy.mockClear();
    const coldCache = new EpisodeTranscriptCache(session);
    await coldCache.updateWordStatuses([55], 'ignored');
    expect(setSpy).toHaveBeenCalledTimes(1);

    const coldReload = new EpisodeTranscriptCache(session);
    const afterCold = await coldReload.getLines(7, fetcher);
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(afterCold.data?.[0]?.tokens.map((t) => t.status)).toEqual(['ignored', 'known']);
  });

  it('invalidates cached lines when background LLM translations make progress (#182)', async () => {
    const store = new Map<string, unknown>();
    const session: SessionStorageLike = {
      async get(key) {
        return store.has(key) ? { [key]: store.get(key) } : {};
      },
      async set(items) {
        for (const [k, v] of Object.entries(items)) {
          store.set(k, v);
        }
      },
      async remove(key) {
        store.delete(key);
      },
    };

    const cache = new EpisodeTranscriptCache(session);
    const untranslated = makeLines();
    const translated: LineOut[] = [
      { ...untranslated[0]!, translation_en: 'Magic', translation_de: 'Magie' },
    ];
    const fetcher = vi
      .fn()
      .mockResolvedValueOnce({ ok: true, status: 200, data: untranslated })
      .mockResolvedValueOnce({ ok: true, status: 200, data: translated });

    const first = await cache.getLines(12, fetcher);
    expect(first.data?.[0]?.translation_en).toBeNull();

    // Translation progress = 0 does not invalidate
    expect(await cache.noteTranslationProgress(12, 0)).toBe(false);
    await cache.getLines(12, fetcher);
    expect(fetcher).toHaveBeenCalledTimes(1);

    // Translation progress = 1 invalidates stale untranslated lines
    expect(await cache.noteTranslationProgress(12, 1)).toBe(true);
    const second = await cache.getLines(12, fetcher);
    expect(fetcher).toHaveBeenCalledTimes(2);
    expect(second.data?.[0]?.translation_en).toBe('Magic');

    // Further polls with translated_lines = 1 do not re-invalidate
    expect(await cache.noteTranslationProgress(12, 1)).toBe(false);
    await cache.getLines(12, fetcher);
    expect(fetcher).toHaveBeenCalledTimes(2);
  });

  it('enforces 5-episode LRU eviction in RAM and sessionStorage and respects cold-restart recency', async () => {
    const store = new Map<string, unknown>();
    const session: SessionStorageLike = {
      async get(key) {
        return store.has(key) ? { [key]: store.get(key) } : {};
      },
      async set(items) {
        for (const [k, v] of Object.entries(items)) {
          store.set(k, v);
        }
      },
      async remove(key) {
        store.delete(key);
      },
    };

    expect(DEFAULT_MAX_CACHED_EPISODES).toBe(5);
    const cache = new EpisodeTranscriptCache(session);
    const fetchEp = vi.fn(async (id: number) => ({
      ok: true,
      status: 200,
      data: makeEpisode(id),
    }));
    const fetchLines = vi.fn(async () => ({
      ok: true,
      status: 200,
      data: makeLines(),
    }));

    // Cache episodes 1..5
    for (let id = 1; id <= 5; id++) {
      await cache.getEpisode(id, () => fetchEp(id));
      await cache.getLines(id, fetchLines);
    }
    expect(fetchEp).toHaveBeenCalledTimes(5);
    expect(fetchLines).toHaveBeenCalledTimes(5);

    // Touch episode 1 so episode 2 becomes least recently used.
    await cache.getLines(1, fetchLines);
    expect(fetchLines).toHaveBeenCalledTimes(5);

    // Cache episode 6 -> evicts episode 2 from both RAM and sessionStorage.
    await cache.getEpisode(6, () => fetchEp(6));
    await cache.getLines(6, fetchLines);
    expect(store.has('sensei_cache_ep_2')).toBe(false);
    expect(store.has('sensei_cache_lines_2')).toBe(false);
    expect(store.has('sensei_cache_ep_1')).toBe(true);
    expect(store.has('sensei_cache_lines_1')).toBe(true);

    // Re-requesting episode 2 must refetch, while episode 1 hits cache.
    await cache.getLines(1, fetchLines);
    expect(fetchLines).toHaveBeenCalledTimes(6); // only 1..6 so far
    await cache.getLines(2, fetchLines);
    expect(fetchLines).toHaveBeenCalledTimes(7); // episode 2 refetched, evicting episode 3
    expect(store.has('sensei_cache_lines_3')).toBe(false);

    // Cold service worker restart reads persisted LRU order: touching ep 4 makes ep 5 oldest.
    const restarted = new EpisodeTranscriptCache(session);
    await restarted.getLines(4, fetchLines);
    expect(fetchLines).toHaveBeenCalledTimes(7); // cache hit in sessionStorage
    await restarted.getLines(7, fetchLines);
    expect(fetchLines).toHaveBeenCalledTimes(8);
    expect(store.has('sensei_cache_lines_5')).toBe(false);
    expect(store.has('sensei_cache_lines_4')).toBe(true);
  });

  it('serializes concurrent LRU updates, skips MRU storage writes, and guards non-finite maxEpisodes', async () => {
    const store = new Map<string, unknown>();
    const setSpy = vi.fn(async (items: Record<string, unknown>) => {
      await new Promise((r) => setTimeout(r, 2));
      for (const [k, v] of Object.entries(items)) {
        store.set(k, v);
      }
    });
    const session: SessionStorageLike = {
      async get(key) {
        await Promise.resolve();
        return store.has(key) ? { [key]: store.get(key) } : {};
      },
      set: setSpy,
      async remove(key) {
        store.delete(key);
      },
    };

    // NaN falls back to DEFAULT_MAX_CACHED_EPISODES instead of becoming unbounded.
    const cache = new EpisodeTranscriptCache(session, Number.NaN);
    const epFetcher = async (id: number) => ({ ok: true, status: 200, data: makeEpisode(id) });

    for (let id = 1; id <= 5; id++) {
      await cache.getEpisode(id, () => epFetcher(id));
    }

    // Repeated MRU hit on episode 5 should perform zero sessionStorage writes.
    setSpy.mockClear();
    await cache.getEpisode(5, () => epFetcher(5));
    expect(setSpy).not.toHaveBeenCalled();

    // Concurrent touches of 6 and 7 must serialize without leaving 6 untracked.
    await Promise.all([
      cache.getEpisode(6, () => epFetcher(6)),
      cache.getEpisode(7, () => epFetcher(7)),
    ]);

    const lruList = store.get('sensei_cache_lru_ids') as number[];
    expect(lruList).toHaveLength(DEFAULT_MAX_CACHED_EPISODES);
    expect(lruList).toEqual([3, 4, 5, 6, 7]);
    expect(store.has('sensei_cache_ep_1')).toBe(false);
    expect(store.has('sensei_cache_ep_2')).toBe(false);

    // invalidateEpisode removes the id from the LRU list as well.
    await cache.invalidateEpisode(7);
    expect(store.get('sensei_cache_lru_ids')).toEqual([3, 4, 5, 6]);
  });
});
