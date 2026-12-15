import type {
  ApiCallResponse,
  EpisodeOut,
  LineOut,
  SyncPoint,
  WordStatus,
} from '../api/client';
import { updateWordStatusesInLines } from './highlight';
import { countTranslatedLines } from './llm';

export interface SessionStorageLike {
  get(key: string): Promise<Record<string, unknown>>;
  set(items: Record<string, unknown>): Promise<void>;
  remove?(key: string): Promise<void>;
}

const CACHED_LINE_IDS_KEY = 'sensei_cache_line_ids';
const CACHED_EPISODE_LRU_KEY = 'sensei_cache_lru_ids';
export const DEFAULT_MAX_CACHED_EPISODES = 5;

export class EpisodeTranscriptCache {
  private readonly episodes = new Map<number, EpisodeOut>();
  private readonly lines = new Map<number, LineOut[]>();
  private readonly inflightEpisodes = new Map<
    number,
    Promise<ApiCallResponse<EpisodeOut>>
  >();
  private readonly inflightLines = new Map<
    number,
    Promise<ApiCallResponse<LineOut[]>>
  >();
  private readonly sessionStorage: SessionStorageLike | null;
  private readonly maxEpisodes: number;
  private lruOrder: number[] | null = null;
  private lruHydrationPromise: Promise<number[]> | null = null;
  private lruOpQueue: Promise<unknown> = Promise.resolve();

  constructor(
    sessionStorage: SessionStorageLike | null = null,
    maxEpisodes: number = DEFAULT_MAX_CACHED_EPISODES,
  ) {
    this.sessionStorage = sessionStorage;
    this.maxEpisodes = Number.isFinite(maxEpisodes)
      ? Math.max(1, Math.floor(maxEpisodes))
      : DEFAULT_MAX_CACHED_EPISODES;
  }

  private epKey(episodeId: number): string {
    return `sensei_cache_ep_${episodeId}`;
  }

  private linesKey(episodeId: number): string {
    return `sensei_cache_lines_${episodeId}`;
  }

  private async readIdList(key: string, seedIds: Iterable<number>): Promise<number[]> {
    const ordered: number[] = [];
    const seen = new Set<number>();
    const pushUnique = (id: unknown) => {
      if (typeof id === 'number' && Number.isInteger(id) && !seen.has(id)) {
        seen.add(id);
        ordered.push(id);
      }
    };

    if (this.sessionStorage) {
      try {
        const stored = await this.sessionStorage.get(key);
        const raw = stored?.[key];
        if (Array.isArray(raw)) {
          for (const item of raw) {
            pushUnique(item);
          }
        }
      } catch {
        // Ignore session storage errors
      }
    }

    for (const id of seedIds) {
      pushUnique(id);
    }
    return ordered;
  }

  private async readCachedLineIds(): Promise<number[]> {
    return this.readIdList(CACHED_LINE_IDS_KEY, this.lines.keys());
  }

  private async recordCachedLineId(episodeId: number): Promise<void> {
    if (!this.sessionStorage) return;
    try {
      const ids = await this.readCachedLineIds();
      if (!ids.includes(episodeId)) {
        ids.push(episodeId);
      }
      await this.sessionStorage.set({ [CACHED_LINE_IDS_KEY]: ids });
    } catch {
      // Ignore session storage errors
    }
  }

  private async removeCachedLineId(episodeId: number): Promise<void> {
    if (!this.sessionStorage) return;
    try {
      const ids = (await this.readCachedLineIds()).filter((id) => id !== episodeId);
      await this.sessionStorage.set({ [CACHED_LINE_IDS_KEY]: ids });
    } catch {
      // Ignore session storage errors
    }
  }

  private enqueueLruOp<T>(op: () => Promise<T>): Promise<T> {
    const run = this.lruOpQueue.then(op, op);
    this.lruOpQueue = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  }

  private async ensureLruOrder(): Promise<number[]> {
    if (this.lruOrder !== null) {
      return this.lruOrder;
    }
    if (this.lruHydrationPromise) {
      return this.lruHydrationPromise;
    }
    this.lruHydrationPromise = (async () => {
      const persisted = await this.readIdList(CACHED_EPISODE_LRU_KEY, []);
      const order =
        persisted.length > 0
          ? [...persisted]
          : await this.readIdList(CACHED_LINE_IDS_KEY, []);
      for (const id of this.episodes.keys()) {
        if (!order.includes(id)) order.push(id);
      }
      for (const id of this.lines.keys()) {
        if (!order.includes(id)) order.push(id);
      }
      this.lruOrder = order;
      return order;
    })().finally(() => {
      this.lruHydrationPromise = null;
    });
    return this.lruHydrationPromise;
  }

  private async removeEpisodeStorageKeys(episodeId: number): Promise<void> {
    if (this.sessionStorage?.remove) {
      try {
        await this.sessionStorage.remove(this.epKey(episodeId));
        await this.sessionStorage.remove(this.linesKey(episodeId));
      } catch {
        // Ignore session storage errors
      }
    }
  }

  private async touchEpisodeLru(episodeId: number): Promise<void> {
    if (this.lruOrder !== null && this.lruOrder[this.lruOrder.length - 1] === episodeId) {
      return;
    }

    await this.enqueueLruOp(async () => {
      const currentOrder = await this.ensureLruOrder();
      if (currentOrder[currentOrder.length - 1] === episodeId) {
        return;
      }

      const nextOrder = currentOrder.filter((id) => id !== episodeId);
      nextOrder.push(episodeId);

      const evicted: number[] = [];
      while (nextOrder.length > this.maxEpisodes) {
        const oldest = nextOrder.shift();
        if (oldest === undefined) break;
        evicted.push(oldest);
        this.episodes.delete(oldest);
        this.lines.delete(oldest);
      }

      this.lruOrder = nextOrder;

      // Persist the pruned LRU order before removing evicted keys so a worker restart cannot
      // observe stale LRU pointers to deleted or half-evicted entries.
      if (this.sessionStorage) {
        try {
          const payload: Record<string, unknown> = { [CACHED_EPISODE_LRU_KEY]: nextOrder };
          if (evicted.length > 0) {
            const evictedSet = new Set(evicted);
            const lineIds = (await this.readCachedLineIds()).filter((id) => !evictedSet.has(id));
            payload[CACHED_LINE_IDS_KEY] = lineIds;
          }
          await this.sessionStorage.set(payload);
        } catch {
          // Ignore session storage errors
        }
      }

      for (const oldest of evicted) {
        await this.removeEpisodeStorageKeys(oldest);
      }
    });
  }

  private async removeFromLru(episodeId: number): Promise<void> {
    await this.enqueueLruOp(async () => {
      const currentOrder = await this.ensureLruOrder();
      const nextOrder = currentOrder.filter((id) => id !== episodeId);
      this.lruOrder = nextOrder;
      if (this.sessionStorage) {
        try {
          await this.sessionStorage.set({ [CACHED_EPISODE_LRU_KEY]: nextOrder });
        } catch {
          // Ignore session storage errors
        }
      }
    });
  }

  private async readCachedLinesForEpisode(episodeId: number): Promise<LineOut[] | null> {
    const inMemory = this.lines.get(episodeId);
    if (inMemory) {
      return inMemory;
    }
    if (!this.sessionStorage) {
      return null;
    }
    try {
      const key = this.linesKey(episodeId);
      const stored = await this.sessionStorage.get(key);
      const storedLines = stored?.[key] as LineOut[] | undefined;
      if (Array.isArray(storedLines)) {
        this.lines.set(episodeId, storedLines);
        return storedLines;
      }
    } catch {
      // Ignore session storage read errors
    }
    return null;
  }

  async getEpisode(
    episodeId: number,
    fetcher: () => Promise<ApiCallResponse<EpisodeOut>>,
  ): Promise<ApiCallResponse<EpisodeOut>> {
    const cached = this.episodes.get(episodeId);
    if (cached) {
      await this.touchEpisodeLru(episodeId);
      return { ok: true, status: 200, data: cached };
    }

    if (this.sessionStorage) {
      try {
        const key = this.epKey(episodeId);
        const stored = await this.sessionStorage.get(key);
        const ep = stored?.[key] as EpisodeOut | undefined;
        if (ep && typeof ep.id === 'number') {
          this.episodes.set(episodeId, ep);
          await this.touchEpisodeLru(episodeId);
          return { ok: true, status: 200, data: ep };
        }
      } catch {
        // Ignore session storage read errors
      }
    }

    const existing = this.inflightEpisodes.get(episodeId);
    if (existing) {
      return existing;
    }

    const promise = fetcher()
      .then(async (res) => {
        if (res.ok && res.data) {
          this.episodes.set(episodeId, res.data);
          if (this.sessionStorage) {
            try {
              await this.sessionStorage.set({ [this.epKey(episodeId)]: res.data });
            } catch {
              // Ignore quota/session errors
            }
          }
          await this.touchEpisodeLru(episodeId);
        }
        return res;
      })
      .finally(() => {
        this.inflightEpisodes.delete(episodeId);
      });

    this.inflightEpisodes.set(episodeId, promise);
    return promise;
  }

  async getLines(
    episodeId: number,
    fetcher: () => Promise<ApiCallResponse<LineOut[]>>,
  ): Promise<ApiCallResponse<LineOut[]>> {
    const cached = this.lines.get(episodeId);
    if (cached) {
      await this.touchEpisodeLru(episodeId);
      return { ok: true, status: 200, data: cached };
    }

    if (this.sessionStorage) {
      try {
        const key = this.linesKey(episodeId);
        const stored = await this.sessionStorage.get(key);
        const storedLines = stored?.[key] as LineOut[] | undefined;
        if (Array.isArray(storedLines)) {
          this.lines.set(episodeId, storedLines);
          await this.touchEpisodeLru(episodeId);
          return { ok: true, status: 200, data: storedLines };
        }
      } catch {
        // Ignore session storage read errors
      }
    }

    const existing = this.inflightLines.get(episodeId);
    if (existing) {
      return existing;
    }

    const promise = fetcher()
      .then(async (res) => {
        if (res.ok && res.data) {
          this.lines.set(episodeId, res.data);
          if (this.sessionStorage) {
            try {
              await this.sessionStorage.set({ [this.linesKey(episodeId)]: res.data });
              await this.recordCachedLineId(episodeId);
            } catch {
              // Ignore quota/session errors
            }
          }
          await this.touchEpisodeLru(episodeId);
        }
        return res;
      })
      .finally(() => {
        this.inflightLines.delete(episodeId);
      });

    this.inflightLines.set(episodeId, promise);
    return promise;
  }

  async updateWordStatus(wordId: number, status: WordStatus): Promise<void> {
    await this.updateWordStatuses([wordId], status);
  }

  async updateWordStatuses(wordIds: readonly number[], status: WordStatus): Promise<void> {
    const idSet = new Set(wordIds.filter((id) => Number.isInteger(id)));
    if (idSet.size === 0) return;

    const episodeIds = await this.readCachedLineIds();
    for (const epId of episodeIds) {
      const epLines = await this.readCachedLinesForEpisode(epId);
      if (!epLines) continue;
      const updated = updateWordStatusesInLines(epLines, idSet, status);
      if (updated !== epLines) {
        this.lines.set(epId, updated);
        if (this.sessionStorage) {
          try {
            await this.sessionStorage.set({ [this.linesKey(epId)]: updated });
          } catch {
            // Ignore session storage errors
          }
        }
      }
    }
  }

  async invalidateLines(episodeId: number): Promise<void> {
    this.lines.delete(episodeId);
    if (this.sessionStorage?.remove) {
      try {
        await this.sessionStorage.remove(this.linesKey(episodeId));
      } catch {
        // Ignore session storage errors
      }
    }
    await this.removeCachedLineId(episodeId);
  }

  async noteTranslationProgress(episodeId: number, translatedLines: number): Promise<boolean> {
    if (!Number.isFinite(translatedLines) || translatedLines <= 0) {
      return false;
    }
    const cached = await this.readCachedLinesForEpisode(episodeId);
    if (!cached) {
      return false;
    }
    if (countTranslatedLines(cached) < translatedLines) {
      await this.invalidateLines(episodeId);
      return true;
    }
    return false;
  }

  async setEpisode(episode: EpisodeOut): Promise<void> {
    this.episodes.set(episode.id, episode);
    if (this.sessionStorage) {
      try {
        await this.sessionStorage.set({ [this.epKey(episode.id)]: episode });
      } catch {
        // Ignore session storage errors
      }
    }
    await this.touchEpisodeLru(episode.id);
  }

  async updateEpisodeOffset(episodeId: number, subOffsetMs: number): Promise<void> {
    await this.updateEpisodeSync(episodeId, subOffsetMs);
  }

  async updateEpisodeSync(
    episodeId: number,
    subOffsetMs: number,
    syncPoints?: SyncPoint[],
  ): Promise<void> {
    const patchEpisode = (ep: EpisodeOut): EpisodeOut => ({
      ...ep,
      sub_offset_ms: subOffsetMs,
      ...(syncPoints !== undefined ? { sync_points: syncPoints } : {}),
    });

    const cached = this.episodes.get(episodeId);
    if (cached) {
      await this.setEpisode(patchEpisode(cached));
      return;
    }
    if (this.sessionStorage) {
      try {
        const key = this.epKey(episodeId);
        const stored = await this.sessionStorage.get(key);
        const ep = stored?.[key] as EpisodeOut | undefined;
        if (ep && typeof ep.id === 'number') {
          await this.setEpisode(patchEpisode(ep));
        }
      } catch {
        // Ignore session storage errors
      }
    }
  }

  async invalidateEpisode(episodeId: number): Promise<void> {
    this.episodes.delete(episodeId);
    this.lines.delete(episodeId);
    await this.removeEpisodeStorageKeys(episodeId);
    await this.removeCachedLineId(episodeId);
    await this.removeFromLru(episodeId);
  }
}

export function shouldLoadTranscriptForFrame(params: {
  hasQualifyingVideo: boolean;
  tabEnabled: boolean;
  episodeId: number | null;
}): boolean {
  return params.hasQualifyingVideo && params.tabEnabled && params.episodeId !== null;
}
