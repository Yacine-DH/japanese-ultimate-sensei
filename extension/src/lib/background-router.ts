import type {
  AnkiFlushQueueResponse,
  AnkiImportDeckResponse,
  AnkiModel,
  AnkiNotePayload,
  AnkiPushCardResponse,
  AnkiTestResponse,
  ApiCallInit,
  ApiCallResponse,
  CaptureVisibleTabResponse,
  ClaimAudioUnavailableHintResponse,
  ClaimUnconfiguredHintResponse,
  EpisodeCreated,
  EpisodeOut,
  GetSyncAttemptResponse,
  ImportReport,
  LineOut,
  MediaOut,
  OpenPopupSearchResponse,
  OpenSetupPopupResponse,
  SyncAttemptUpdatedMessage,
  SyncEpisodeMessage,
  SyncOut,
  SyncPoint,
  TabEpisodeState,
  TranslationJob,
  TriggerAutoAttachResponse,
  UploadMediaMessage,
  UploadSubtitleMessage,
  WordOut,
  WordStatus,
} from '../api/client';
import {
  isAnkiFlushQueueMessage,
  isAnkiImportDeckMessage,
  isAnkiPushCardMessage,
  isAnkiTestMessage,
  isApiCallMessage,
  isCaptureVisibleTabMessage,
  isClaimAudioUnavailableHintMessage,
  isClaimUnconfiguredHintMessage,
  isConsumeAutoAttachNoticeMessage,
  isConsumeManualSearchFlagMessage,
  isGetSyncAttemptMessage,
  isGetTabStateMessage,
  isOpenPopupSearchMessage,
  isOpenSetupPopupMessage,
  isRecordSyncAttemptMessage,
  isSetTabStateMessage,
  isSyncEpisodeMessage,
  isTriggerAutoAttachMessage,
  isUploadMediaMessage,
  isUploadSubtitleMessage,
} from '../api/messages';
import { advanceTabTitleWatch, removeMappingsForDetach, type TabTitleWatchState } from './auto-attach';
import type { AutoSyncAttemptRecord } from './auto-sync';
import type { ExtensionSettings } from './settings';
import { normalizePageUrlPattern } from './url-mapping';

export interface MessageSenderLike {
  tab?: {
    id?: number;
    url?: string;
    title?: string;
    status?: string;
    windowId?: number;
  };
}

export interface BackgroundRouterDeps {
  getSettings(): Promise<ExtensionSettings>;
  saveSettings(patch: Partial<ExtensionSettings>): Promise<ExtensionSettings>;
  executeApiCall<T = unknown>(
    settings: Pick<ExtensionSettings, 'serverUrl' | 'apiToken'>,
    path: string,
    init?: ApiCallInit,
  ): Promise<ApiCallResponse<T>>;
  executeSubtitleUpload(
    settings: Pick<ExtensionSettings, 'serverUrl' | 'apiToken'>,
    msg: UploadSubtitleMessage,
  ): Promise<ApiCallResponse<EpisodeCreated>>;
  executeMediaUpload(
    settings: Pick<ExtensionSettings, 'serverUrl' | 'apiToken'>,
    msg: UploadMediaMessage,
  ): Promise<ApiCallResponse<MediaOut>>;
  executeSyncEpisode(
    settings: Pick<ExtensionSettings, 'serverUrl' | 'apiToken'>,
    msg: SyncEpisodeMessage,
  ): Promise<ApiCallResponse<SyncOut>>;
  transcriptCache: {
    getEpisode(
      episodeId: number,
      fetcher: () => Promise<ApiCallResponse<EpisodeOut>>,
    ): Promise<ApiCallResponse<EpisodeOut>>;
    getLines(
      episodeId: number,
      fetcher: () => Promise<ApiCallResponse<LineOut[]>>,
    ): Promise<ApiCallResponse<LineOut[]>>;
    setEpisode(episode: EpisodeOut): Promise<void>;
    invalidateEpisode(episodeId: number): Promise<void>;
    updateWordStatus(wordId: number, status: WordStatus): Promise<void>;
    updateWordStatuses(wordIds: readonly number[], status: WordStatus): Promise<void>;
    noteTranslationProgress(episodeId: number, translatedLines: number): Promise<boolean>;
    updateEpisodeSync(
      episodeId: number,
      subOffsetMs: number,
      syncPoints?: SyncPoint[],
    ): Promise<void>;
  };
  tabStateStore: {
    ensureHydrated(): Promise<void>;
    flush(): Promise<void>;
    getTabTitleWatch(tabId: number): TabTitleWatchState | undefined;
    setTabTitleWatch(tabId: number, state: TabTitleWatchState): void;
    setLastTabPattern(tabId: number, pattern: string | null): void;
    setTabOverride(
      tabId: number,
      override: { pattern: string | null; episodeId: number | null; enabled: boolean },
    ): void;
    getPendingNotice(tabId: number): { notice: { id: string } } | undefined;
    deletePendingNotice(tabId: number): void;
    setManualSearchTab(tabId: number, timestampMs: number): void;
    consumeManualSearchTab(tabId: number): boolean;
  };
  ankiQueue: {
    list(): Promise<unknown[]>;
    enqueue(cardId: number, error?: string): Promise<number>;
    remove(cardId: number): Promise<unknown>;
  };
  pushCardToAnki(params: {
    cardId: number;
    settings: ExtensionSettings;
    fetchCardNote: (cardId: number, deck: string) => Promise<ApiCallResponse<AnkiNotePayload>>;
    fetchAnkiModel: () => Promise<ApiCallResponse<AnkiModel>>;
  }): Promise<Omit<AnkiPushCardResponse, 'queueLength'>>;
  flushAnkiQueueNow(): Promise<AnkiFlushQueueResponse>;
  testAnkiConnect(url: string): Promise<Omit<AnkiTestResponse, 'queueLength'>>;
  importDeckFromAnkiConnect(params: {
    ankiUrl: string;
    deck: string;
    fieldName?: string;
    matureDays: number;
    dryRun: boolean;
    sendChunk: (payload: unknown) => Promise<ApiCallResponse<ImportReport>>;
  }): Promise<AnkiImportDeckResponse>;
  captureVisibleTab(windowId?: number): Promise<string>;
  getTabInfo(tabId: number): Promise<{ title?: string; status?: string } | null>;
  resolveTabState(tabId: number | null, pageUrl: string): Promise<TabEpisodeState>;
  rememberEpisodeMappings(
    pageUrl: string,
    episodeId: number,
    explicitAnimeId?: number | null,
  ): Promise<void>;
  notifyTabState(tabId: number, state: TabEpisodeState): Promise<void>;
  runAutoAttachForTab(
    tabId: number,
    pageUrl: string,
    pageTitle: string,
    forceRetry?: boolean,
  ): Promise<TriggerAutoAttachResponse>;
  broadcastEpisodeSyncUpdated(
    episodeId: number,
    subOffsetMs: number,
    syncPoints: SyncPoint[],
  ): void;
  tryOpenActionPopup(): Promise<boolean>;
  tryOpenOptionsPage(): Promise<boolean>;
  claimUnconfiguredHint(serverUrl: string): Promise<boolean>;
  claimAudioUnavailableHint(host: string): Promise<boolean>;
  recordSyncAttempt(record: AutoSyncAttemptRecord): Promise<void>;
  getSyncAttempt(episodeId: number): Promise<AutoSyncAttemptRecord | null>;
  broadcastSyncAttemptUpdated(msg: SyncAttemptUpdatedMessage): Promise<void>;
}

function dispatchApiCall(
  message: { path: string; init?: ApiCallInit },
  deps: BackgroundRouterDeps,
): Promise<ApiCallResponse<unknown>> {
  const method = (message.init?.method ?? 'GET').toUpperCase();
  const epMatch = /^\/episodes\/(\d+)$/.exec(message.path);
  const reprocessMatch = /^\/episodes\/(\d+)\/reprocess$/.exec(message.path);
  const linesMatch = /^\/episodes\/(\d+)\/lines$/.exec(message.path);
  const translateMatch = /^\/episodes\/(\d+)\/translate$/.exec(message.path);
  const wordStatusMatch = /^\/words\/(\d+)\/status$/.exec(message.path);

  if (method === 'POST' && reprocessMatch) {
    const epId = Number(reprocessMatch[1]);
    return (async () => {
      const settings = await deps.getSettings();
      const res = await deps.executeApiCall(settings, message.path, message.init);
      if (res.ok) {
        await deps.transcriptCache.invalidateEpisode(epId);
      }
      return res;
    })();
  }

  if (method === 'GET' && epMatch) {
    const epId = Number(epMatch[1]);
    return deps.transcriptCache.getEpisode(epId, async () => {
      const settings = await deps.getSettings();
      return deps.executeApiCall<EpisodeOut>(settings, message.path, message.init);
    });
  }

  if (method === 'GET' && linesMatch) {
    const epId = Number(linesMatch[1]);
    return deps.transcriptCache.getLines(epId, async () => {
      const settings = await deps.getSettings();
      return deps.executeApiCall<LineOut[]>(settings, message.path, message.init);
    });
  }

  if (method === 'PATCH' && epMatch) {
    return (async () => {
      const settings = await deps.getSettings();
      const res = await deps.executeApiCall<EpisodeOut>(settings, message.path, message.init);
      if (res.ok && res.data) {
        await deps.transcriptCache.setEpisode(res.data);
        deps.broadcastEpisodeSyncUpdated(
          res.data.id,
          res.data.sub_offset_ms,
          res.data.sync_points ?? [],
        );
      }
      return res;
    })();
  }

  if (method === 'DELETE' && epMatch) {
    const epId = Number(epMatch[1]);
    return (async () => {
      const settings = await deps.getSettings();
      const res = await deps.executeApiCall(settings, message.path, message.init);
      if (res.ok) {
        await deps.transcriptCache.invalidateEpisode(epId);
      }
      return res;
    })();
  }

  if (method === 'POST' && wordStatusMatch) {
    const wordId = Number(wordStatusMatch[1]);
    return (async () => {
      const settings = await deps.getSettings();
      const res = await deps.executeApiCall<WordOut>(settings, message.path, message.init);
      if (res.ok) {
        const status =
          res.data?.status ??
          ((message.init?.json as { status?: WordStatus } | undefined)?.status ?? 'known');
        await deps.transcriptCache.updateWordStatus(wordId, status);
      }
      return res;
    })();
  }

  if (method === 'GET' && translateMatch) {
    const epId = Number(translateMatch[1]);
    return (async () => {
      const settings = await deps.getSettings();
      const res = await deps.executeApiCall<TranslationJob>(settings, message.path, message.init);
      if (res.ok && res.data && typeof res.data.translated_lines === 'number') {
        await deps.transcriptCache.noteTranslationProgress(epId, res.data.translated_lines);
      }
      return res;
    })();
  }

  if (method === 'POST' && message.path === '/words/bulk-status') {
    return (async () => {
      const settings = await deps.getSettings();
      const res = await deps.executeApiCall(settings, message.path, message.init);
      if (res.ok) {
        const body = message.init?.json as
          | { word_ids?: number[]; status?: WordStatus }
          | undefined;
        if (Array.isArray(body?.word_ids) && body.status) {
          await deps.transcriptCache.updateWordStatuses(body.word_ids, body.status);
        }
      }
      return res;
    })();
  }

  if (method === 'POST' && message.path === '/cards') {
    return (async () => {
      const settings = await deps.getSettings();
      const res = await deps.executeApiCall(settings, message.path, message.init);
      if (res.ok) {
        const body = message.init?.json as { word_id?: number } | undefined;
        if (typeof body?.word_id === 'number' && Number.isInteger(body.word_id)) {
          await deps.transcriptCache.updateWordStatus(body.word_id, 'learning');
        }
      }
      return res;
    })();
  }

  return deps.getSettings().then((settings) =>
    deps.executeApiCall(settings, message.path, message.init),
  );
}

/**
 * Routes validated runtime messages to background services; returns `undefined` for unrecognized
 * messages so other listeners can handle them.
 */
export function dispatchBackgroundMessage(
  message: unknown,
  sender: MessageSenderLike,
  deps: BackgroundRouterDeps,
): Promise<unknown> | undefined {
  if (isApiCallMessage(message)) {
    return dispatchApiCall(message, deps);
  }

  if (isUploadSubtitleMessage(message)) {
    return deps.getSettings().then((settings) => deps.executeSubtitleUpload(settings, message));
  }

  if (isUploadMediaMessage(message)) {
    return deps.getSettings().then((settings) => deps.executeMediaUpload(settings, message));
  }

  if (isSyncEpisodeMessage(message)) {
    return (async () => {
      const settings = await deps.getSettings();
      const res = await deps.executeSyncEpisode(settings, message);
      if (res.ok && res.data?.applied) {
        await deps.transcriptCache.updateEpisodeSync(
          message.episodeId,
          res.data.sub_offset_ms,
          res.data.sync_points ?? [],
        );
        deps.broadcastEpisodeSyncUpdated(
          message.episodeId,
          res.data.sub_offset_ms,
          res.data.sync_points ?? [],
        );
      }
      return res;
    })();
  }

  if (isAnkiPushCardMessage(message)) {
    return (async (): Promise<AnkiPushCardResponse> => {
      const settings = await deps.getSettings();
      if (!settings.ankiConnectEnabled) {
        const queued = await deps.ankiQueue.list();
        return { status: 'disabled', queueLength: queued.length };
      }
      const res = await deps.pushCardToAnki({
        cardId: message.cardId,
        settings,
        fetchCardNote: (cardId, deck) =>
          deps.executeApiCall<AnkiNotePayload>(
            settings,
            `/cards/${cardId}/anki-note?${new URLSearchParams({ deck }).toString()}`,
          ),
        fetchAnkiModel: () => deps.executeApiCall<AnkiModel>(settings, '/anki/model'),
      });
      if (res.status === 'queued') {
        const queueLength = await deps.ankiQueue.enqueue(message.cardId, res.message);
        return { ...res, queueLength };
      }
      if (res.status === 'pushed' || res.status === 'duplicate') {
        await deps.ankiQueue.remove(message.cardId);
        void deps.flushAnkiQueueNow();
      }
      const queued = await deps.ankiQueue.list();
      return { ...res, queueLength: queued.length };
    })();
  }

  if (isAnkiFlushQueueMessage(message)) {
    return deps.flushAnkiQueueNow();
  }

  if (isAnkiTestMessage(message)) {
    return (async (): Promise<AnkiTestResponse> => {
      const settings = await deps.getSettings();
      const url = message.url?.trim() || settings.ankiConnectUrl;
      const [status, queued] = await Promise.all([
        deps.testAnkiConnect(url),
        deps.ankiQueue.list(),
      ]);
      return { ...status, queueLength: queued.length };
    })();
  }

  if (isAnkiImportDeckMessage(message)) {
    return (async () => {
      const settings = await deps.getSettings();
      return deps.importDeckFromAnkiConnect({
        ankiUrl: settings.ankiConnectUrl,
        deck: message.deck,
        fieldName: message.fieldName,
        matureDays: message.matureDays ?? 21,
        dryRun: message.dryRun,
        sendChunk: (payload) =>
          deps.executeApiCall<ImportReport>(settings, '/import/anki/cards', {
            method: 'POST',
            json: payload,
          }),
      });
    })();
  }

  if (isCaptureVisibleTabMessage(message)) {
    return (async (): Promise<CaptureVisibleTabResponse> => {
      try {
        const dataUrl = await deps.captureVisibleTab(sender.tab?.windowId);
        return { ok: true, dataUrl };
      } catch (err) {
        return {
          ok: false,
          error: err instanceof Error ? err.message : String(err),
        };
      }
    })();
  }

  if (isGetTabStateMessage(message)) {
    const tabId = message.tabId ?? sender.tab?.id ?? null;
    const pageUrl = message.pageUrl ?? sender.tab?.url ?? '';
    return (async () => {
      const state = await deps.resolveTabState(tabId, pageUrl);
      if (tabId !== null && sender.tab?.id === tabId && pageUrl) {
        const { nextState, readiness } = advanceTabTitleWatch({
          prevState: deps.tabStateStore.getTabTitleWatch(tabId),
          pageUrl,
          tabTitle: sender.tab?.title ?? '',
          tabStatus: sender.tab?.status,
          urlChanged: false,
          titleChanged: false,
          nowMs: Date.now(),
        });
        deps.tabStateStore.setTabTitleWatch(tabId, nextState);
        deps.tabStateStore.setLastTabPattern(tabId, state.pattern);

        if (state.episodeId === null && readiness === 'ready') {
          void deps.runAutoAttachForTab(tabId, pageUrl, sender.tab?.title ?? '');
        }
      }
      return state;
    })();
  }

  if (isSetTabStateMessage(message)) {
    return (async () => {
      await deps.tabStateStore.ensureHydrated();
      const settings = await deps.getSettings();
      const pattern = normalizePageUrlPattern(message.pageUrl);
      deps.tabStateStore.deletePendingNotice(message.tabId);

      if (message.episodeId !== null) {
        await deps.rememberEpisodeMappings(message.pageUrl, message.episodeId, message.animeId);
      } else {
        const detached = removeMappingsForDetach(
          message.pageUrl,
          settings.urlMappings,
          settings.animeMappings,
        );
        if (detached.changed) {
          await deps.saveSettings({
            urlMappings: detached.urlMappings,
            animeMappings: detached.animeMappings,
          });
        }
      }

      deps.tabStateStore.setTabOverride(message.tabId, {
        pattern,
        episodeId: message.episodeId,
        enabled: message.enabled && message.episodeId !== null,
      });
      deps.tabStateStore.setLastTabPattern(message.tabId, pattern);

      const currentTab = await deps.getTabInfo(message.tabId);
      if (currentTab?.title) {
        const { nextState } = advanceTabTitleWatch({
          prevState: deps.tabStateStore.getTabTitleWatch(message.tabId),
          pageUrl: message.pageUrl,
          tabTitle: currentTab.title,
          tabStatus: currentTab.status,
          urlChanged: false,
          titleChanged: false,
          nowMs: Date.now(),
        });
        deps.tabStateStore.setTabTitleWatch(message.tabId, nextState);
      }

      await deps.tabStateStore.flush();

      const state: TabEpisodeState = {
        tabId: message.tabId,
        pageUrl: message.pageUrl,
        pattern,
        episodeId: message.episodeId,
        enabled: message.enabled && message.episodeId !== null,
      };
      await deps.notifyTabState(message.tabId, state);
      return state;
    })();
  }

  if (isTriggerAutoAttachMessage(message)) {
    return (async () => {
      await deps.tabStateStore.ensureHydrated();
      const { nextState, readiness } = advanceTabTitleWatch({
        prevState: deps.tabStateStore.getTabTitleWatch(message.tabId),
        pageUrl: message.pageUrl,
        tabTitle: message.pageTitle,
        tabStatus: 'complete',
        urlChanged: false,
        titleChanged: false,
        nowMs: Date.now(),
      });
      deps.tabStateStore.setTabTitleWatch(message.tabId, nextState);
      if (readiness !== 'ready') {
        return { status: 'skipped' } satisfies TriggerAutoAttachResponse;
      }
      return deps.runAutoAttachForTab(message.tabId, message.pageUrl, message.pageTitle, false);
    })();
  }

  if (isOpenPopupSearchMessage(message)) {
    return (async (): Promise<OpenPopupSearchResponse> => {
      await deps.tabStateStore.ensureHydrated();
      const tabId = sender.tab?.id;
      if (typeof tabId === 'number') {
        deps.tabStateStore.setManualSearchTab(tabId, Date.now());
        await deps.tabStateStore.flush();
      }
      return { ok: await deps.tryOpenActionPopup() };
    })();
  }

  if (isConsumeManualSearchFlagMessage(message)) {
    return (async () => {
      await deps.tabStateStore.ensureHydrated();
      return { openManualSearch: deps.tabStateStore.consumeManualSearchTab(message.tabId) };
    })();
  }

  if (isConsumeAutoAttachNoticeMessage(message)) {
    return (async () => {
      await deps.tabStateStore.ensureHydrated();
      const tabId = sender.tab?.id;
      if (typeof tabId === 'number') {
        const entry = deps.tabStateStore.getPendingNotice(tabId);
        if (entry && entry.notice.id === message.noticeId) {
          deps.tabStateStore.deletePendingNotice(tabId);
        }
      }
      return { ok: true };
    })();
  }

  if (isClaimUnconfiguredHintMessage(message)) {
    return (async (): Promise<ClaimUnconfiguredHintResponse> => {
      const settings = await deps.getSettings();
      return { show: await deps.claimUnconfiguredHint(settings.serverUrl) };
    })();
  }

  if (isOpenSetupPopupMessage(message)) {
    return (async (): Promise<OpenSetupPopupResponse> => {
      if (await deps.tryOpenActionPopup()) {
        return { ok: true, opened: 'popup' };
      }
      if (await deps.tryOpenOptionsPage()) {
        return { ok: true, opened: 'options' };
      }
      return { ok: false, opened: 'none' };
    })();
  }

  if (isClaimAudioUnavailableHintMessage(message)) {
    return (async (): Promise<ClaimAudioUnavailableHintResponse> => {
      return { show: await deps.claimAudioUnavailableHint(message.host) };
    })();
  }

  if (isRecordSyncAttemptMessage(message)) {
    return (async () => {
      await deps.recordSyncAttempt(message.record);
      await deps.broadcastSyncAttemptUpdated({
        type: 'SENSEI_SYNC_ATTEMPT_UPDATED',
        record: message.record,
      });
      return { ok: true };
    })();
  }

  if (isGetSyncAttemptMessage(message)) {
    return (async (): Promise<GetSyncAttemptResponse> => {
      return { record: await deps.getSyncAttempt(message.episodeId) };
    })();
  }

  return undefined;
}
