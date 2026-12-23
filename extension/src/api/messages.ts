import type { components } from './schema';
import type { AutoAttachNotice } from '../lib/auto-attach';
import type { AutoSyncAttemptRecord } from '../lib/auto-sync';
import type { PopupUpdateUiState } from '../lib/native-updater';

type EpisodeCreated = components['schemas']['EpisodeCreated'];
type ImportReport = components['schemas']['ImportReport'];
type MediaKind = components['schemas']['MediaKind'];
type SyncPoint = components['schemas']['SyncPoint'];

export interface ApiCallInit {
  method?: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE';
  headers?: Record<string, string>;
  body?: string;
  json?: unknown;
  cache?: RequestCache;
}

export interface ApiCallResponse<T = unknown> {
  ok: boolean;
  status: number;
  data?: T;
  error?: string;
}

export interface ApiCallMessage {
  type: 'SENSEI_API_CALL';
  path: string;
  init?: ApiCallInit;
}

export interface TabEpisodeState {
  tabId: number | null;
  pageUrl: string;
  pattern: string | null;
  episodeId: number | null;
  enabled: boolean;
  autoAttachStatus?: 'idle' | 'loading' | 'attached' | 'error';
  autoAttachNotice?: AutoAttachNotice | null;
}

export interface GetTabStateMessage {
  type: 'SENSEI_GET_TAB_STATE';
  tabId?: number;
  pageUrl?: string;
}

export interface SetTabStateMessage {
  type: 'SENSEI_SET_TAB_STATE';
  tabId: number;
  pageUrl: string;
  episodeId: number | null;
  enabled: boolean;
  animeId?: number | null;
}

export interface AutoAttachNoticeMessage {
  type: 'SENSEI_AUTO_ATTACH_NOTICE';
  notice: AutoAttachNotice;
}

export interface TriggerAutoAttachMessage {
  type: 'SENSEI_TRIGGER_AUTO_ATTACH';
  tabId: number;
  pageUrl: string;
  pageTitle: string;
}

export interface TriggerAutoAttachResponse {
  status: 'attached' | 'error' | 'skipped';
  episode?: EpisodeCreated;
  error?: string;
  httpStatus?: number;
}

export interface OpenPopupSearchMessage {
  type: 'SENSEI_OPEN_POPUP_SEARCH';
}

export interface OpenPopupSearchResponse {
  ok: boolean;
}

export interface ConsumeManualSearchFlagMessage {
  type: 'SENSEI_CONSUME_MANUAL_SEARCH_FLAG';
  tabId: number;
}

export interface ConsumeAutoAttachNoticeMessage {
  type: 'SENSEI_CONSUME_AUTO_ATTACH_NOTICE';
  noticeId: string;
}

export interface UploadSubtitleMessage {
  type: 'SENSEI_UPLOAD_SUBTITLE';
  filename: string;
  contentBase64: string;
  animeTitle: string;
  episodeNumber?: number | null;
  title?: string | null;
}

export interface UploadMediaMessage {
  type: 'SENSEI_UPLOAD_MEDIA';
  kind: MediaKind;
  filename: string;
  mimeType: string;
  contentBase64: string;
  cardId?: number | null;
}

export interface CaptureVisibleTabMessage {
  type: 'SENSEI_CAPTURE_VISIBLE_TAB';
}

export interface CaptureVisibleTabResponse {
  ok: boolean;
  dataUrl?: string;
  error?: string;
}

export interface TabStateChangedMessage {
  type: 'SENSEI_TAB_STATE_CHANGED';
  state: TabEpisodeState;
}

export interface OpenMissedPanelMessage {
  type: 'SENSEI_OPEN_MISSED_PANEL';
}

export interface StartAutoSyncMessage {
  type: 'SENSEI_START_AUTO_SYNC';
}

export interface StartAutoSyncResponse {
  ok: boolean;
  error?: string;
}

export interface SyncEpisodeMessage {
  type: 'SENSEI_SYNC_EPISODE';
  episodeId: number;
  filename: string;
  mimeType: string;
  contentBase64: string;
  videoStartMs: number;
  apply?: boolean;
  searchMs?: number;
}

export interface EpisodeSyncUpdatedMessage {
  type: 'SENSEI_EPISODE_SYNC_UPDATED';
  episodeId: number;
  subOffsetMs: number;
  syncPoints: SyncPoint[];
}

export interface AnkiPushCardMessage {
  type: 'SENSEI_ANKI_PUSH_CARD';
  cardId: number;
}

export interface AnkiPushCardResponse {
  status: 'pushed' | 'duplicate' | 'queued' | 'disabled' | 'error';
  noteId?: number;
  message?: string;
  queueLength: number;
}

export interface AnkiFlushQueueMessage {
  type: 'SENSEI_ANKI_FLUSH_QUEUE';
}

export interface AnkiFlushQueueResponse {
  ankiReachable: boolean;
  pushed: number;
  duplicates: number;
  remaining: number;
  errors: number;
}

export interface AnkiTestMessage {
  type: 'SENSEI_ANKI_TEST';
  url?: string;
}

export interface AnkiTestResponse {
  reachable: boolean;
  version?: number;
  decks?: string[];
  models?: string[];
  queueLength: number;
  error?: string;
}

export interface AnkiImportDeckMessage {
  type: 'SENSEI_ANKI_IMPORT_DECK';
  deck: string;
  fieldName?: string;
  matureDays?: number;
  dryRun: boolean;
}

export interface AnkiImportDeckResponse {
  ok: boolean;
  report?: ImportReport;
  fields?: string[];
  fieldUsed?: string;
  cardCount?: number;
  error?: string;
}

export interface StartNativeUpdateMessage {
  type: 'SENSEI_START_NATIVE_UPDATE';
}

export interface GetNativeUpdateStateMessage {
  type: 'SENSEI_GET_NATIVE_UPDATE_STATE';
}

export interface NativeUpdateStateChangedMessage {
  type: 'SENSEI_NATIVE_UPDATE_STATE_CHANGED';
  state: PopupUpdateUiState;
}

export interface NativeUpdateStateResponse {
  state: PopupUpdateUiState | null;
  error?: string;
}

export interface ClaimUnconfiguredHintMessage {
  type: 'SENSEI_CLAIM_UNCONFIGURED_HINT';
}

export interface ClaimUnconfiguredHintResponse {
  show: boolean;
}

export interface OpenSetupPopupMessage {
  type: 'SENSEI_OPEN_SETUP_POPUP';
}

export interface OpenSetupPopupResponse {
  ok: boolean;
  opened: 'popup' | 'options' | 'none';
}

export interface ClaimAudioUnavailableHintMessage {
  type: 'SENSEI_CLAIM_AUDIO_UNAVAILABLE_HINT';
  host: string;
}

export interface ClaimAudioUnavailableHintResponse {
  show: boolean;
}

export interface RecordSyncAttemptMessage {
  type: 'SENSEI_RECORD_SYNC_ATTEMPT';
  record: AutoSyncAttemptRecord;
}

export interface GetSyncAttemptMessage {
  type: 'SENSEI_GET_SYNC_ATTEMPT';
  episodeId: number;
}

export interface GetSyncAttemptResponse {
  record: AutoSyncAttemptRecord | null;
}

export interface SyncAttemptUpdatedMessage {
  type: 'SENSEI_SYNC_ATTEMPT_UPDATED';
  record: AutoSyncAttemptRecord;
}

export type ExtensionMessage =
  | ApiCallMessage
  | GetTabStateMessage
  | SetTabStateMessage
  | AutoAttachNoticeMessage
  | TriggerAutoAttachMessage
  | OpenPopupSearchMessage
  | ConsumeManualSearchFlagMessage
  | ConsumeAutoAttachNoticeMessage
  | UploadSubtitleMessage
  | UploadMediaMessage
  | CaptureVisibleTabMessage
  | TabStateChangedMessage
  | OpenMissedPanelMessage
  | StartAutoSyncMessage
  | SyncEpisodeMessage
  | EpisodeSyncUpdatedMessage
  | AnkiPushCardMessage
  | AnkiFlushQueueMessage
  | AnkiTestMessage
  | AnkiImportDeckMessage
  | StartNativeUpdateMessage
  | GetNativeUpdateStateMessage
  | NativeUpdateStateChangedMessage
  | ClaimUnconfiguredHintMessage
  | OpenSetupPopupMessage
  | ClaimAudioUnavailableHintMessage
  | RecordSyncAttemptMessage
  | GetSyncAttemptMessage
  | SyncAttemptUpdatedMessage;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

export function defineMessageGuard<T extends { type: string }>(
  type: T['type'],
  extra?: (msg: Record<string, unknown>) => boolean,
): (msg: unknown) => msg is T {
  return (msg: unknown): msg is T => {
    if (!isRecord(msg) || msg.type !== type) {
      return false;
    }
    return extra ? extra(msg) : true;
  };
}

export const isApiCallMessage = defineMessageGuard<ApiCallMessage>(
  'SENSEI_API_CALL',
  (m) => typeof m.path === 'string',
);

export const isGetTabStateMessage = defineMessageGuard<GetTabStateMessage>('SENSEI_GET_TAB_STATE');

export const isSetTabStateMessage = defineMessageGuard<SetTabStateMessage>(
  'SENSEI_SET_TAB_STATE',
  (m) => typeof m.tabId === 'number',
);

export const isUploadSubtitleMessage = defineMessageGuard<UploadSubtitleMessage>(
  'SENSEI_UPLOAD_SUBTITLE',
  (m) =>
    typeof m.filename === 'string' &&
    typeof m.contentBase64 === 'string' &&
    typeof m.animeTitle === 'string',
);

export const isUploadMediaMessage = defineMessageGuard<UploadMediaMessage>(
  'SENSEI_UPLOAD_MEDIA',
  (m) =>
    typeof m.kind === 'string' &&
    typeof m.filename === 'string' &&
    typeof m.contentBase64 === 'string',
);

export const isCaptureVisibleTabMessage = defineMessageGuard<CaptureVisibleTabMessage>(
  'SENSEI_CAPTURE_VISIBLE_TAB',
);

export const isTabStateChangedMessage = defineMessageGuard<TabStateChangedMessage>(
  'SENSEI_TAB_STATE_CHANGED',
);

export const isAutoAttachNoticeMessage = defineMessageGuard<AutoAttachNoticeMessage>(
  'SENSEI_AUTO_ATTACH_NOTICE',
);

export const isTriggerAutoAttachMessage = defineMessageGuard<TriggerAutoAttachMessage>(
  'SENSEI_TRIGGER_AUTO_ATTACH',
  (m) => typeof m.tabId === 'number' && typeof m.pageUrl === 'string',
);

export const isOpenPopupSearchMessage = defineMessageGuard<OpenPopupSearchMessage>(
  'SENSEI_OPEN_POPUP_SEARCH',
);

export const isConsumeManualSearchFlagMessage = defineMessageGuard<ConsumeManualSearchFlagMessage>(
  'SENSEI_CONSUME_MANUAL_SEARCH_FLAG',
  (m) => typeof m.tabId === 'number',
);

export const isConsumeAutoAttachNoticeMessage = defineMessageGuard<ConsumeAutoAttachNoticeMessage>(
  'SENSEI_CONSUME_AUTO_ATTACH_NOTICE',
  (m) => typeof m.noticeId === 'string',
);

export const isOpenMissedPanelMessage = defineMessageGuard<OpenMissedPanelMessage>(
  'SENSEI_OPEN_MISSED_PANEL',
);

export const isStartAutoSyncMessage = defineMessageGuard<StartAutoSyncMessage>(
  'SENSEI_START_AUTO_SYNC',
);

export const isSyncEpisodeMessage = defineMessageGuard<SyncEpisodeMessage>(
  'SENSEI_SYNC_EPISODE',
  (m) =>
    typeof m.episodeId === 'number' &&
    typeof m.filename === 'string' &&
    typeof m.contentBase64 === 'string' &&
    typeof m.videoStartMs === 'number',
);

export const isEpisodeSyncUpdatedMessage = defineMessageGuard<EpisodeSyncUpdatedMessage>(
  'SENSEI_EPISODE_SYNC_UPDATED',
  (m) =>
    typeof m.episodeId === 'number' &&
    typeof m.subOffsetMs === 'number' &&
    Array.isArray(m.syncPoints),
);

export const isAnkiPushCardMessage = defineMessageGuard<AnkiPushCardMessage>(
  'SENSEI_ANKI_PUSH_CARD',
  (m) => typeof m.cardId === 'number',
);

export const isAnkiFlushQueueMessage = defineMessageGuard<AnkiFlushQueueMessage>(
  'SENSEI_ANKI_FLUSH_QUEUE',
);

export const isAnkiTestMessage = defineMessageGuard<AnkiTestMessage>('SENSEI_ANKI_TEST');

export const isAnkiImportDeckMessage = defineMessageGuard<AnkiImportDeckMessage>(
  'SENSEI_ANKI_IMPORT_DECK',
  (m) => typeof m.deck === 'string',
);

export const isStartNativeUpdateMessage = defineMessageGuard<StartNativeUpdateMessage>(
  'SENSEI_START_NATIVE_UPDATE',
);

export const isGetNativeUpdateStateMessage = defineMessageGuard<GetNativeUpdateStateMessage>(
  'SENSEI_GET_NATIVE_UPDATE_STATE',
);

export const isClaimUnconfiguredHintMessage = defineMessageGuard<ClaimUnconfiguredHintMessage>(
  'SENSEI_CLAIM_UNCONFIGURED_HINT',
);

export const isOpenSetupPopupMessage = defineMessageGuard<OpenSetupPopupMessage>(
  'SENSEI_OPEN_SETUP_POPUP',
);

export const isClaimAudioUnavailableHintMessage =
  defineMessageGuard<ClaimAudioUnavailableHintMessage>(
    'SENSEI_CLAIM_AUDIO_UNAVAILABLE_HINT',
    (m) => typeof m.host === 'string',
  );

export const isRecordSyncAttemptMessage = defineMessageGuard<RecordSyncAttemptMessage>(
  'SENSEI_RECORD_SYNC_ATTEMPT',
  (m) => isRecord(m.record),
);

export const isGetSyncAttemptMessage = defineMessageGuard<GetSyncAttemptMessage>(
  'SENSEI_GET_SYNC_ATTEMPT',
  (m) => typeof m.episodeId === 'number',
);

export const isSyncAttemptUpdatedMessage = defineMessageGuard<SyncAttemptUpdatedMessage>(
  'SENSEI_SYNC_ATTEMPT_UPDATED',
  (m) => isRecord(m.record),
);

export const isNativeUpdateStateChangedMessage =
  defineMessageGuard<NativeUpdateStateChangedMessage>(
    'SENSEI_NATIVE_UPDATE_STATE_CHANGED',
    (m) => isRecord(m.state),
  );
