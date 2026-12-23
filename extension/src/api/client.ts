import type { components, paths } from './schema';
import type { AutoSyncAttemptRecord } from '../lib/auto-sync';
import { decodeBase64ToBytes } from '../lib/base64';
import {
  type ExtensionSettings,
  getSettings,
  isServerUrlConfigured,
  normalizeServerUrl,
} from '../lib/settings';
import type {
  AnkiFlushQueueResponse,
  AnkiImportDeckMessage,
  AnkiImportDeckResponse,
  AnkiPushCardResponse,
  AnkiTestResponse,
  ApiCallInit,
  ApiCallResponse,
  CaptureVisibleTabResponse,
  ClaimAudioUnavailableHintResponse,
  ClaimUnconfiguredHintResponse,
  GetSyncAttemptResponse,
  NativeUpdateStateResponse,
  OpenPopupSearchResponse,
  OpenSetupPopupResponse,
  SetTabStateMessage,
  SyncEpisodeMessage,
  TabEpisodeState,
  TriggerAutoAttachResponse,
  UploadMediaMessage,
  UploadSubtitleMessage,
} from './messages';

export * from './messages';
export type { components, paths };

export type Health = components['schemas']['Health'];
export type EpisodeOut = components['schemas']['EpisodeOut'];
export type EpisodeCreated = components['schemas']['EpisodeCreated'];
export type EpisodePatch = components['schemas']['EpisodePatch'];
export type LineOut = components['schemas']['LineOut'];
export type TokenOut = components['schemas']['TokenOut'];
export type FuriganaSegment = components['schemas']['FuriganaSegment'];
export type Understanding = components['schemas']['Understanding'];
export type LookupResult = components['schemas']['LookupResult'];
export type DictEntry = components['schemas']['DictEntry'];
export type Sense = components['schemas']['Sense'];
export type WordOut = components['schemas']['WordOut'];
export type WordStatus = components['schemas']['WordStatus'];
export type WordListItem = components['schemas']['WordListItem'];
export type WordPage = components['schemas']['WordPage'];
export type CardCreate = components['schemas']['CardCreate'];
export type CardCreated = components['schemas']['CardCreated'];
export type CardOut = components['schemas']['CardOut'];
export type MediaKind = components['schemas']['MediaKind'];
export type MediaOut = components['schemas']['MediaOut'];
export type JimakuEntry = components['schemas']['JimakuEntry'];
export type JimakuFile = components['schemas']['JimakuFile'];
export type JimakuImport = components['schemas']['JimakuImport'];
export type AutoImport = components['schemas']['AutoImport'];
export type AutoImportOut = components['schemas']['AutoImportOut'];
export type WatchIn = components['schemas']['WatchIn'];
export type WatchOut = components['schemas']['WatchOut'];
export type AnkiModel = components['schemas']['AnkiModel'];
export type AnkiNotePayload = components['schemas']['AnkiNotePayload'];
export type AnkiConnectNote = components['schemas']['AnkiConnectNote'];
export type AnkiMediaFile = components['schemas']['AnkiMediaFile'];
export type AnkiCardIn = components['schemas']['AnkiCardIn'];
export type AnkiCardsImport = components['schemas']['AnkiCardsImport'];
export type ImportReport = components['schemas']['ImportReport'];
export type BulkStatusIn = components['schemas']['BulkStatusIn'];
export type BulkStatusOut = components['schemas']['BulkStatusOut'];
export type ExampleLine = components['schemas']['ExampleLine'];
export type MissedWord = components['schemas']['MissedWord'];
export type LLMStatus = components['schemas']['LLMStatus'];
export type TranslationJob = components['schemas']['TranslationJob'];
export type LineExplanation = components['schemas']['LineExplanation'];
export type SyncOut = components['schemas']['SyncOut'];
export type SyncPoint = components['schemas']['SyncPoint'];

export function buildApiHeaders(
  settings: Pick<ExtensionSettings, 'apiToken'>,
  init?: ApiCallInit,
): Record<string, string> {
  const headers: Record<string, string> = {
    Accept: 'application/json',
    ...(init?.headers ?? {}),
  };

  if (init?.json !== undefined && !headers['Content-Type']) {
    headers['Content-Type'] = 'application/json';
  }

  const token = settings.apiToken.trim();
  if (token) {
    headers['Authorization'] = `Bearer ${token}`;
    headers['X-Sensei-Token'] = token;
  }

  return headers;
}

// Keep in sync with web/src/api/client.ts extractApiErrorDetail.
export function extractApiErrorDetail(parsed: unknown, status: number): string {
  if (typeof parsed === 'object' && parsed !== null && 'detail' in parsed) {
    const detail = (parsed as { detail: unknown }).detail;
    if (typeof detail === 'string') {
      const trimmed = detail.trim();
      if (trimmed) {
        return trimmed;
      }
    }
    if (Array.isArray(detail) && detail.length > 0) {
      const msgs = detail
        .map((item) => {
          if (typeof item === 'object' && item !== null) {
            const obj = item as { msg?: unknown; loc?: unknown };
            const msg = typeof obj.msg === 'string' && obj.msg.trim() ? obj.msg.trim() : '';
            const locParts = Array.isArray(obj.loc)
              ? obj.loc.filter(
                  (p): p is string | number => typeof p === 'string' || typeof p === 'number',
                )
              : [];
            const loc = (locParts[0] === 'body' ? locParts.slice(1) : locParts).join('.');
            if (msg && loc) return `${loc}: ${msg}`;
            if (msg) return msg;
            try {
              return JSON.stringify(item);
            } catch {
              return '';
            }
          }
          return typeof item === 'string' ? item.trim() : String(item);
        })
        .filter(Boolean);
      if (msgs.length > 0) {
        return msgs.join('; ');
      }
    }
    if (detail !== null && detail !== undefined) {
      if (typeof detail === 'object') {
        try {
          return JSON.stringify(detail);
        } catch {
          return `HTTP ${status}`;
        }
      }
      const str = String(detail).trim();
      if (str) return str;
    }
  }
  if (typeof parsed === 'string' && parsed.trim()) {
    return parsed.trim();
  }
  return `HTTP ${status}`;
}

async function parseApiResponse<T>(response: Response): Promise<ApiCallResponse<T>> {
  if (response.status === 204) {
    return { ok: true, status: 204 };
  }
  const contentType = response.headers.get('content-type') ?? '';
  const isJson = contentType.includes('application/json');
  const parsed = isJson ? await response.json() : await response.text();
  if (!response.ok) {
    return {
      ok: false,
      status: response.status,
      error: extractApiErrorDetail(parsed, response.status),
    };
  }
  return { ok: true, status: response.status, data: parsed as T };
}

export async function executeApiCall<T = unknown>(
  settings: Pick<ExtensionSettings, 'serverUrl' | 'apiToken'>,
  path: string,
  init?: ApiCallInit,
  fetchImpl: typeof fetch = fetch,
): Promise<ApiCallResponse<T>> {
  const baseUrl = normalizeServerUrl(settings.serverUrl);
  if (!isServerUrlConfigured(baseUrl)) {
    return { ok: false, status: 0, error: 'Server URL not configured' };
  }
  const normalizedPath = path.startsWith('/') ? path : `/${path}`;
  const url = `${baseUrl}${normalizedPath}`;
  const headers = buildApiHeaders(settings, init);
  const body = init?.json !== undefined ? JSON.stringify(init.json) : init?.body;

  try {
    const fetchInit: RequestInit = {
      method: init?.method ?? 'GET',
      headers,
      body,
    };
    if (init?.cache) {
      fetchInit.cache = init.cache;
    }
    const response = await fetchImpl(url, fetchInit);
    return await parseApiResponse<T>(response);
  } catch (err) {
    return { ok: false, status: 0, error: err instanceof Error ? err.message : String(err) };
  }
}

export async function executeMultipartUpload<T>(
  settings: Pick<ExtensionSettings, 'serverUrl' | 'apiToken'>,
  path: string,
  buildForm: () => FormData,
  fetchImpl: typeof fetch = fetch,
): Promise<ApiCallResponse<T>> {
  const baseUrl = normalizeServerUrl(settings.serverUrl);
  if (!isServerUrlConfigured(baseUrl)) {
    return { ok: false, status: 0, error: 'Server URL not configured' };
  }
  const headers = buildApiHeaders(settings);
  delete headers['Content-Type'];

  try {
    const normalizedPath = path.startsWith('/') ? path : `/${path}`;
    const response = await fetchImpl(`${baseUrl}${normalizedPath}`, {
      method: 'POST',
      headers,
      body: buildForm(),
    });
    return await parseApiResponse<T>(response);
  } catch (err) {
    return { ok: false, status: 0, error: err instanceof Error ? err.message : String(err) };
  }
}

export async function executeSubtitleUpload(
  settings: Pick<ExtensionSettings, 'serverUrl' | 'apiToken'>,
  msg: UploadSubtitleMessage,
  fetchImpl: typeof fetch = fetch,
): Promise<ApiCallResponse<EpisodeCreated>> {
  return executeMultipartUpload<EpisodeCreated>(
    settings,
    '/episodes',
    () => {
      const form = new FormData();
      form.append('subtitle', new Blob([decodeBase64ToBytes(msg.contentBase64)]), msg.filename);
      form.append('anime_title', msg.animeTitle);
      if (msg.episodeNumber !== undefined && msg.episodeNumber !== null) {
        form.append('episode_number', String(msg.episodeNumber));
      }
      if (msg.title) {
        form.append('title', msg.title);
      }
      return form;
    },
    fetchImpl,
  );
}

export async function executeMediaUpload(
  settings: Pick<ExtensionSettings, 'serverUrl' | 'apiToken'>,
  msg: UploadMediaMessage,
  fetchImpl: typeof fetch = fetch,
): Promise<ApiCallResponse<MediaOut>> {
  return executeMultipartUpload<MediaOut>(
    settings,
    '/media',
    () => {
      const form = new FormData();
      form.append(
        'file',
        new Blob([decodeBase64ToBytes(msg.contentBase64)], {
          type: msg.mimeType || 'application/octet-stream',
        }),
        msg.filename,
      );
      form.append('kind', msg.kind);
      if (msg.cardId !== undefined && msg.cardId !== null) {
        form.append('card_id', String(msg.cardId));
      }
      return form;
    },
    fetchImpl,
  );
}

export async function executeSyncEpisode(
  settings: Pick<ExtensionSettings, 'serverUrl' | 'apiToken'>,
  msg: SyncEpisodeMessage,
  fetchImpl: typeof fetch = fetch,
): Promise<ApiCallResponse<SyncOut>> {
  return executeMultipartUpload<SyncOut>(
    settings,
    `/episodes/${msg.episodeId}/sync`,
    () => {
      const form = new FormData();
      form.append(
        'file',
        new Blob([decodeBase64ToBytes(msg.contentBase64)], {
          type: msg.mimeType || 'audio/webm',
        }),
        msg.filename,
      );
      form.append('video_start_ms', String(Math.max(0, Math.round(msg.videoStartMs))));
      form.append('apply', (msg.apply ?? true) ? 'true' : 'false');
      if (msg.searchMs !== undefined) {
        form.append('search_ms', String(Math.max(10_000, Math.round(msg.searchMs))));
      }
      return form;
    },
    fetchImpl,
  );
}

interface RuntimeLike {
  sendMessage(message: unknown): Promise<unknown>;
}

function getBrowserRuntime(): RuntimeLike | null {
  const g = globalThis as unknown as {
    browser?: { runtime?: RuntimeLike };
    chrome?: { runtime?: RuntimeLike };
  };
  return g.browser?.runtime ?? g.chrome?.runtime ?? null;
}

let isBackgroundContext = false;

export function markAsBackgroundContext(): void {
  isBackgroundContext = true;
}

export async function sendRuntimeMessage<T>(
  message: unknown,
  options: {
    validate: (res: unknown) => res is T;
    unavailable: T | ((detail?: string) => T);
    invalid: T;
  },
  runtimeOverride?: RuntimeLike | null,
): Promise<T> {
  const runtime = runtimeOverride !== undefined ? runtimeOverride : getBrowserRuntime();
  const makeUnavailable = (detail?: string) =>
    typeof options.unavailable === 'function'
      ? (options.unavailable as (d?: string) => T)(detail)
      : options.unavailable;

  if (!runtime?.sendMessage) {
    return makeUnavailable();
  }
  try {
    const res = await runtime.sendMessage(message);
    if (options.validate(res)) {
      return res;
    }
    return options.invalid;
  } catch (err) {
    return makeUnavailable(err instanceof Error ? err.message : String(err));
  }
}

function isApiCallResponseLike<T>(res: unknown): res is ApiCallResponse<T> {
  return typeof res === 'object' && res !== null && typeof (res as { ok?: unknown }).ok === 'boolean';
}

function apiWorkerUnavailable(detail?: string): ApiCallResponse<never> {
  return {
    ok: false,
    status: 0,
    error: detail
      ? `Extension background worker unavailable: ${detail}`
      : 'Extension background worker unavailable',
  };
}

const apiInvalidResponse: ApiCallResponse<never> = {
  ok: false,
  status: 0,
  error: 'Extension background worker returned an invalid response',
};

function sendApiRuntimeMessage<T>(message: unknown): Promise<ApiCallResponse<T>> {
  return sendRuntimeMessage<ApiCallResponse<T>>(message, {
    validate: isApiCallResponseLike<T>,
    unavailable: apiWorkerUnavailable,
    invalid: apiInvalidResponse,
  });
}

function isTabEpisodeStateLike(res: unknown): res is TabEpisodeState {
  return (
    typeof res === 'object' && res !== null && typeof (res as { enabled?: unknown }).enabled === 'boolean'
  );
}

export const api = {
  async call<T = unknown>(path: string, init?: ApiCallInit): Promise<ApiCallResponse<T>> {
    if (isBackgroundContext) {
      const settings = await getSettings();
      return executeApiCall<T>(settings, path, init);
    }
    return sendApiRuntimeMessage<T>({ type: 'SENSEI_API_CALL', path, init });
  },

  async getTabState(tabId?: number, pageUrl?: string): Promise<TabEpisodeState> {
    const fallback: TabEpisodeState = {
      tabId: tabId ?? null,
      pageUrl: pageUrl ?? '',
      pattern: null,
      episodeId: null,
      enabled: false,
    };
    return sendRuntimeMessage(
      { type: 'SENSEI_GET_TAB_STATE', tabId, pageUrl },
      { validate: isTabEpisodeStateLike, unavailable: fallback, invalid: fallback },
    );
  },

  async setTabState(msg: Omit<SetTabStateMessage, 'type'>): Promise<TabEpisodeState> {
    const fallback: TabEpisodeState = {
      tabId: msg.tabId,
      pageUrl: msg.pageUrl,
      pattern: null,
      episodeId: msg.episodeId,
      enabled: msg.enabled,
    };
    return sendRuntimeMessage(
      { type: 'SENSEI_SET_TAB_STATE', ...msg },
      { validate: isTabEpisodeStateLike, unavailable: fallback, invalid: fallback },
    );
  },

  async uploadSubtitle(
    msg: Omit<UploadSubtitleMessage, 'type'>,
  ): Promise<ApiCallResponse<EpisodeCreated>> {
    if (isBackgroundContext) {
      const settings = await getSettings();
      return executeSubtitleUpload(settings, { type: 'SENSEI_UPLOAD_SUBTITLE', ...msg });
    }
    return sendApiRuntimeMessage<EpisodeCreated>({ type: 'SENSEI_UPLOAD_SUBTITLE', ...msg });
  },

  getHealth(): Promise<ApiCallResponse<Health>> {
    return api.call<Health>('/health');
  },

  getExtensionVersion(): Promise<ApiCallResponse<unknown>> {
    return api.call<unknown>('/downloads/version.json', { cache: 'no-store' });
  },

  listEpisodes(): Promise<ApiCallResponse<EpisodeOut[]>> {
    return api.call<EpisodeOut[]>('/episodes');
  },

  getEpisode(episodeId: number): Promise<ApiCallResponse<EpisodeOut>> {
    return api.call<EpisodeOut>(`/episodes/${episodeId}`);
  },

  patchEpisode(episodeId: number, patch: EpisodePatch): Promise<ApiCallResponse<EpisodeOut>> {
    return api.call<EpisodeOut>(`/episodes/${episodeId}`, { method: 'PATCH', json: patch });
  },

  getEpisodeLines(episodeId: number): Promise<ApiCallResponse<LineOut[]>> {
    return api.call<LineOut[]>(`/episodes/${episodeId}/lines`);
  },

  getEpisodeMissedWords(
    episodeId: number,
    limit = 30,
    includeLearning = false,
  ): Promise<ApiCallResponse<MissedWord[]>> {
    const params = new URLSearchParams({
      limit: String(limit),
      include_learning: includeLearning ? 'true' : 'false',
    });
    return api.call<MissedWord[]>(`/episodes/${episodeId}/missed?${params.toString()}`);
  },

  getLlmStatus(): Promise<ApiCallResponse<LLMStatus>> {
    return api.call<LLMStatus>('/llm/status');
  },

  getTranslationJob(episodeId: number): Promise<ApiCallResponse<TranslationJob>> {
    return api.call<TranslationJob>(`/episodes/${episodeId}/translate`);
  },

  explainLine(
    lineId: number,
    lang: 'en' | 'de' = 'en',
    refresh = false,
  ): Promise<ApiCallResponse<LineExplanation>> {
    const params = new URLSearchParams({ lang });
    if (refresh) params.set('refresh', 'true');
    return api.call<LineExplanation>(`/lines/${lineId}/explain?${params.toString()}`, {
      method: 'POST',
    });
  },

  lookupDictionary(
    q: string,
    reading?: string | null,
    limit = 5,
    wordId?: number | null,
  ): Promise<ApiCallResponse<LookupResult>> {
    const params = new URLSearchParams({ q, limit: String(limit) });
    if (reading) params.set('reading', reading);
    if (wordId !== undefined && wordId !== null) params.set('word_id', String(wordId));
    return api.call<LookupResult>(`/dictionary/lookup?${params.toString()}`);
  },

  setWordStatus(wordId: number, status: WordStatus): Promise<ApiCallResponse<WordOut>> {
    return api.call<WordOut>(`/words/${wordId}/status`, { method: 'POST', json: { status } });
  },

  bulkWordStatus(wordIds: number[], status: WordStatus): Promise<ApiCallResponse<BulkStatusOut>> {
    return api.call<BulkStatusOut>('/words/bulk-status', {
      method: 'POST',
      json: { word_ids: wordIds, status } satisfies BulkStatusIn,
    });
  },

  createCard(payload: CardCreate): Promise<ApiCallResponse<CardCreated>> {
    return api.call<CardCreated>('/cards', { method: 'POST', json: payload });
  },

  searchJimaku(q: string): Promise<ApiCallResponse<JimakuEntry[]>> {
    return api.call<JimakuEntry[]>(`/subs/search?${new URLSearchParams({ q }).toString()}`);
  },

  listJimakuFiles(
    entryId: number,
    episode?: number | null,
  ): Promise<ApiCallResponse<JimakuFile[]>> {
    const qs =
      episode !== undefined && episode !== null
        ? `?episode=${encodeURIComponent(String(episode))}`
        : '';
    return api.call<JimakuFile[]>(`/subs/${entryId}/files${qs}`);
  },

  importFromJimaku(payload: JimakuImport): Promise<ApiCallResponse<EpisodeCreated>> {
    return api.call<EpisodeCreated>('/episodes/from-jimaku', { method: 'POST', json: payload });
  },

  autoImportEpisode(payload: AutoImport): Promise<ApiCallResponse<AutoImportOut>> {
    return api.call<AutoImportOut>('/episodes/auto', { method: 'POST', json: payload });
  },

  triggerAutoAttach(
    tabId: number,
    pageUrl: string,
    pageTitle: string,
  ): Promise<TriggerAutoAttachResponse> {
    return sendRuntimeMessage<TriggerAutoAttachResponse>(
      { type: 'SENSEI_TRIGGER_AUTO_ATTACH', tabId, pageUrl, pageTitle },
      {
        validate: (r): r is TriggerAutoAttachResponse =>
          typeof r === 'object' && r !== null && typeof (r as { status?: unknown }).status === 'string',
        unavailable: (detail) => (detail ? { status: 'error', error: detail } : { status: 'skipped' }),
        invalid: { status: 'skipped' },
      },
    );
  },

  openPopupSearch(): Promise<OpenPopupSearchResponse> {
    return sendRuntimeMessage<OpenPopupSearchResponse>(
      { type: 'SENSEI_OPEN_POPUP_SEARCH' },
      {
        validate: (r): r is OpenPopupSearchResponse =>
          typeof r === 'object' && r !== null && typeof (r as { ok?: unknown }).ok === 'boolean',
        unavailable: { ok: false },
        invalid: { ok: false },
      },
    );
  },

  async consumeManualSearchFlag(tabId: number): Promise<boolean> {
    const res = await sendRuntimeMessage<{ openManualSearch?: boolean }>(
      { type: 'SENSEI_CONSUME_MANUAL_SEARCH_FLAG', tabId },
      {
        validate: (r): r is { openManualSearch?: boolean } => typeof r === 'object' && r !== null,
        unavailable: {},
        invalid: {},
      },
    );
    return Boolean(res.openManualSearch);
  },

  async consumeAutoAttachNotice(noticeId: string): Promise<void> {
    await sendRuntimeMessage(
      { type: 'SENSEI_CONSUME_AUTO_ATTACH_NOTICE', noticeId },
      { validate: (_r): _r is unknown => true, unavailable: undefined, invalid: undefined },
    );
  },

  sendWatchHeartbeat(payload: WatchIn): Promise<ApiCallResponse<WatchOut>> {
    return api.call<WatchOut>('/activity/watch', { method: 'POST', json: payload });
  },

  pushCardToAnki(cardId: number): Promise<AnkiPushCardResponse> {
    return sendRuntimeMessage<AnkiPushCardResponse>(
      { type: 'SENSEI_ANKI_PUSH_CARD', cardId },
      {
        validate: (r): r is AnkiPushCardResponse =>
          typeof r === 'object' && r !== null && typeof (r as { status?: unknown }).status === 'string',
        unavailable: (detail) => ({
          status: 'error',
          message: detail ?? 'Extension background worker unavailable',
          queueLength: 0,
        }),
        invalid: { status: 'error', message: 'Invalid Anki push response', queueLength: 0 },
      },
    );
  },

  flushAnkiQueue(): Promise<AnkiFlushQueueResponse> {
    const empty: AnkiFlushQueueResponse = {
      ankiReachable: false,
      pushed: 0,
      duplicates: 0,
      remaining: 0,
      errors: 0,
    };
    return sendRuntimeMessage<AnkiFlushQueueResponse>(
      { type: 'SENSEI_ANKI_FLUSH_QUEUE' },
      {
        validate: (r): r is AnkiFlushQueueResponse =>
          typeof r === 'object' &&
          r !== null &&
          typeof (r as { ankiReachable?: unknown }).ankiReachable === 'boolean',
        unavailable: empty,
        invalid: empty,
      },
    );
  },

  testAnkiConnect(url?: string): Promise<AnkiTestResponse> {
    return sendRuntimeMessage<AnkiTestResponse>(
      { type: 'SENSEI_ANKI_TEST', url },
      {
        validate: (r): r is AnkiTestResponse =>
          typeof r === 'object' &&
          r !== null &&
          typeof (r as { reachable?: unknown }).reachable === 'boolean',
        unavailable: (detail) => ({
          reachable: false,
          queueLength: 0,
          error: detail ?? 'Extension background worker unavailable',
        }),
        invalid: { reachable: false, queueLength: 0, error: 'Invalid Anki test response' },
      },
    );
  },

  importAnkiDeck(msg: Omit<AnkiImportDeckMessage, 'type'>): Promise<AnkiImportDeckResponse> {
    return sendRuntimeMessage<AnkiImportDeckResponse>(
      { type: 'SENSEI_ANKI_IMPORT_DECK', ...msg },
      {
        validate: (r): r is AnkiImportDeckResponse =>
          typeof r === 'object' && r !== null && typeof (r as { ok?: unknown }).ok === 'boolean',
        unavailable: (detail) => ({
          ok: false,
          error: detail ?? 'Extension background worker unavailable',
        }),
        invalid: { ok: false, error: 'Invalid Anki import response' },
      },
    );
  },

  async uploadMedia(
    msg: Omit<UploadMediaMessage, 'type'>,
  ): Promise<ApiCallResponse<MediaOut>> {
    if (isBackgroundContext) {
      const settings = await getSettings();
      return executeMediaUpload(settings, { type: 'SENSEI_UPLOAD_MEDIA', ...msg });
    }
    return sendApiRuntimeMessage<MediaOut>({ type: 'SENSEI_UPLOAD_MEDIA', ...msg });
  },

  async syncEpisode(
    msg: Omit<SyncEpisodeMessage, 'type'>,
  ): Promise<ApiCallResponse<SyncOut>> {
    if (isBackgroundContext) {
      const settings = await getSettings();
      return executeSyncEpisode(settings, { type: 'SENSEI_SYNC_EPISODE', ...msg });
    }
    return sendApiRuntimeMessage<SyncOut>({ type: 'SENSEI_SYNC_EPISODE', ...msg });
  },

  captureVisibleTab(): Promise<CaptureVisibleTabResponse> {
    return sendRuntimeMessage<CaptureVisibleTabResponse>(
      { type: 'SENSEI_CAPTURE_VISIBLE_TAB' },
      {
        validate: (r): r is CaptureVisibleTabResponse =>
          typeof r === 'object' && r !== null && typeof (r as { ok?: unknown }).ok === 'boolean',
        unavailable: (detail) => ({
          ok: false,
          error: detail ?? 'Extension background worker unavailable',
        }),
        invalid: { ok: false, error: 'Invalid capture response' },
      },
    );
  },

  startNativeUpdate(): Promise<NativeUpdateStateResponse> {
    return sendRuntimeMessage<NativeUpdateStateResponse>(
      { type: 'SENSEI_START_NATIVE_UPDATE' },
      {
        validate: (r): r is NativeUpdateStateResponse =>
          typeof r === 'object' && r !== null && 'state' in r,
        unavailable: (detail) => ({
          state: null,
          error: detail ?? 'Extension background worker unavailable',
        }),
        invalid: { state: null, error: 'Invalid update response from background worker' },
      },
    );
  },

  getNativeUpdateState(): Promise<NativeUpdateStateResponse> {
    return sendRuntimeMessage<NativeUpdateStateResponse>(
      { type: 'SENSEI_GET_NATIVE_UPDATE_STATE' },
      {
        validate: (r): r is NativeUpdateStateResponse =>
          typeof r === 'object' && r !== null && 'state' in r,
        unavailable: { state: null },
        invalid: { state: null },
      },
    );
  },

  claimUnconfiguredHint(): Promise<ClaimUnconfiguredHintResponse> {
    return sendRuntimeMessage<ClaimUnconfiguredHintResponse>(
      { type: 'SENSEI_CLAIM_UNCONFIGURED_HINT' },
      {
        validate: (r): r is ClaimUnconfiguredHintResponse =>
          typeof r === 'object' && r !== null && typeof (r as { show?: unknown }).show === 'boolean',
        unavailable: { show: false },
        invalid: { show: false },
      },
    );
  },

  openSetupPopup(): Promise<OpenSetupPopupResponse> {
    return sendRuntimeMessage<OpenSetupPopupResponse>(
      { type: 'SENSEI_OPEN_SETUP_POPUP' },
      {
        validate: (r): r is OpenSetupPopupResponse =>
          typeof r === 'object' && r !== null && typeof (r as { ok?: unknown }).ok === 'boolean',
        unavailable: { ok: false, opened: 'none' },
        invalid: { ok: false, opened: 'none' },
      },
    );
  },

  claimAudioUnavailableHint(host: string): Promise<ClaimAudioUnavailableHintResponse> {
    return sendRuntimeMessage<ClaimAudioUnavailableHintResponse>(
      { type: 'SENSEI_CLAIM_AUDIO_UNAVAILABLE_HINT', host },
      {
        validate: (r): r is ClaimAudioUnavailableHintResponse =>
          typeof r === 'object' && r !== null && typeof (r as { show?: unknown }).show === 'boolean',
        unavailable: { show: false },
        invalid: { show: false },
      },
    );
  },

  async recordSyncAttempt(record: AutoSyncAttemptRecord): Promise<void> {
    await sendRuntimeMessage(
      { type: 'SENSEI_RECORD_SYNC_ATTEMPT', record },
      { validate: (_r): _r is unknown => true, unavailable: undefined, invalid: undefined },
    );
  },

  getSyncAttempt(episodeId: number): Promise<GetSyncAttemptResponse> {
    return sendRuntimeMessage<GetSyncAttemptResponse>(
      { type: 'SENSEI_GET_SYNC_ATTEMPT', episodeId },
      {
        validate: (r): r is GetSyncAttemptResponse =>
          typeof r === 'object' && r !== null && 'record' in r,
        unavailable: { record: null },
        invalid: { record: null },
      },
    );
  },
};

export type ConnectionCheckResult =
  | { state: 'unconfigured'; message: string }
  | { state: 'unreachable'; message: string }
  | { state: 'unauthorized'; health: Health; message: string }
  | { state: 'connected'; health: Health };

export async function verifyServerConnection(
  client: Pick<typeof api, 'getHealth' | 'listEpisodes'> = api,
  configuredServerUrl?: string,
): Promise<ConnectionCheckResult> {
  if (configuredServerUrl !== undefined && !isServerUrlConfigured(configuredServerUrl)) {
    return { state: 'unconfigured', message: 'Server URL is not configured yet.' };
  }
  const healthRes = await client.getHealth();
  if (!healthRes.ok || !healthRes.data) {
    return { state: 'unreachable', message: healthRes.error ?? 'Server unreachable' };
  }
  const health = healthRes.data;
  if (health.auth) {
    const authProbe = await client.listEpisodes();
    if (authProbe.status === 401) {
      return {
        state: 'unauthorized',
        health,
        message: 'Server reachable, but API token is missing or wrong (401).',
      };
    }
  }
  return { state: 'connected', health };
}
