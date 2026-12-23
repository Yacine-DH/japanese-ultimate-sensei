import {
  api,
  isAutoAttachNoticeMessage,
  isEpisodeSyncUpdatedMessage,
  isOpenMissedPanelMessage,
  isStartAutoSyncMessage,
  isTabStateChangedMessage,
  type LineExplanation,
  type LineOut,
  type LLMStatus,
  type LookupResult,
  type MissedWord,
  type StartAutoSyncResponse,
  type SyncPoint,
  type TokenOut,
  type WatchIn,
  type WordStatus,
} from '../src/api/client';
import type { AutoAttachNotice } from '../src/lib/auto-attach';
import {
  type ActiveSyncRecordingHandle,
  AUTO_SYNC_UNAVAILABLE_TOAST,
  type AutoSyncAbortReason,
  type AutoSyncAttemptRecord,
  type AutoSyncRunMode,
  AutoSyncStateMachine,
  BackgroundAutoSyncScheduler,
  type BackgroundSyncTriggerReason,
  buildSyncOutcomePresentation,
  findOpeningGap,
  formatBackgroundSyncToast,
  formatManualApplyToast,
  formatSyncProgressText,
  formatSyncTimestamp,
  startSyncAudioRecording,
} from '../src/lib/auto-sync';
import {
  applyWordStatusOverrides,
  countTranslatedLines,
  findLineForAction,
  glossLangToLlmLang,
  isTranslationJobComplete,
  type LlmLang,
  renderMarkdownToFragment,
  resolveOverlayTranslation,
  shouldPollTranslationProgress,
  shouldRefreshTranslations,
} from '../src/lib/llm';
import {
  bulkSaveMissedWords,
  formatMissedTimestamp,
  pickMissedGloss,
  shouldPromptMissedWordsPanel,
} from '../src/lib/missed';
import {
  WatchHeartbeatAccumulator,
  type WatchPlaybackSnapshot,
} from '../src/lib/watch-heartbeat';
import {
  blobToBase64,
  captureVideoScreenshot,
  recordLineMedia,
  saveWordWithSceneCapture,
} from '../src/lib/capture';
import { getLineRomaji, renderTokenSegments } from '../src/lib/furigana';
import {
  isLookupableToken,
  rankHighlightedTokenIndices,
  selectSensesForLanguage,
  updateWordStatusesInLines,
  updateWordStatusInLines,
} from '../src/lib/highlight';
import { shouldLoadTranscriptForFrame } from '../src/lib/line-cache';
import {
  buildUnconfiguredServerHintContent,
  shouldRequestUnconfiguredServerHint,
} from '../src/lib/server-hint';
import {
  type ExtensionSettings,
  getSettings,
  hasContentRelevantStorageChange,
  isServerUrlConfigured,
  saveSettings,
} from '../src/lib/settings';
import {
  computeReplaySeekSeconds,
  createSlowReplayState,
  findLineToReplay,
  shouldAutoPauseAfterLine,
  shouldRestorePlaybackRate,
  SLOW_REPLAY_RATE,
  type SlowReplayState,
} from '../src/lib/replay';
import {
  adjustOffsetMs,
  applyOffsetToActiveStretch,
  computeSyncOffsetMs,
  findActiveLines,
  createDebouncer,
  findReferenceLineForSync,
  formatActiveLinesKey,
  normalizeSyncPoints,
  OFFSET_STEP_MS,
  resolveOffsetAt,
} from '../src/lib/timing';
import { isEditableTarget, matchHotkey } from '../src/lib/hotkeys';
import {
  DEFAULT_HOVER_CONFIG,
  HoverIntentController,
  resolvePopupWordAction,
} from '../src/lib/hover-intent';
import {
  clampNumber,
  computeDefaultBottomOffsetPx,
  computeDraggedOverlayPlacement,
  extractOverlayHostKey,
  fractionToBoxPixels,
  getOverlayPositionForHost,
  OVERLAY_DEFAULT_BOTTOM_PX,
  type OverlayPosition,
  shouldPlacePopupBelow,
  withOverlayPositionForHost,
} from '../src/lib/overlay-position';
import {
  computeOverlayBounds,
  findBestVideoInDocument,
  resolveOverlayMountTarget,
} from '../src/lib/video';
import {
  BoundedMap,
  BoundedSet,
  shouldRunActivePlaybackTimers,
  shouldRunVideoScan,
} from '../src/lib/content-lifecycle';

export default defineContentScript({
  matches: ['<all_urls>'],
  allFrames: true,
  main() {
    let settings: ExtensionSettings | null = null;
    let currentEpisodeId: number | null = null;
    let loadedEpisodeId: number | null = null;
    let tabOverlayEnabled = false;
    let lines: LineOut[] = [];
    let subOffsetMs = 0;
    let syncPoints: SyncPoint[] = [];
    let currentVideo: HTMLVideoElement | null = null;
    let renderedLinesKey: string | null = null;
    let prevActiveLineIds: number[] = [];
    let slowReplayState: SlowReplayState | null = null;
    let skipAutoPauseOnce = false;
    let frameCallbackId: number | null = null;
    let frameLoopMode: 'rvfc' | 'raf' | null = null;
    let hostEl: HTMLDivElement | null = null;
    let shadowRoot: ShadowRoot | null = null;
    let overlayRootEl: HTMLDivElement | null = null;
    let subShellEl: HTMLDivElement | null = null;
    let dragGripEl: HTMLButtonElement | null = null;
    let subBoxEl: HTMLDivElement | null = null;
    let popupEl: HTMLDivElement | null = null;
    let currentTabPageUrl = window.location.href;
    let activeDragState: {
      pointerId: number;
      startClientX: number;
      startClientY: number;
      startLeft: number;
      startTop: number;
      moved: boolean;
      lastFraction: OverlayPosition | null;
    } | null = null;
    let missedPanelEl: HTMLDivElement | null = null;
    let explainPanelEl: HTMLDivElement | null = null;
    let explainPanelOpen = false;
    let pausedByExplain = false;
    let llmStatus: LLMStatus | null = null;
    let llmStatusChecked = false;
    let explainRequestSeq = 0;
    const revealedTranslationLineIds = new Set<number>();
    const explainCache = new BoundedMap<string, LineExplanation>(100);
    const localWordStatusOverrides = new Map<number, WordStatus>();
    let translationPollComplete = false;
    let translationPollInFlight = false;
    let lastTranslationPollAtMs: number | null = null;
    let translationPollSeq = 0;
    let missedPromptedEpisodeId: number | null = null;
    let missedPanelSeq = 0;
    let toastEl: HTMLDivElement | null = null;
    let toastTimer: ReturnType<typeof setTimeout> | null = null;
    let checkedUnconfiguredHint = false;
    let showingUnconfiguredHint = false;
    let pendingAutoAttachNotice: AutoAttachNotice | null = null;
    const shownAutoAttachNoticeIds = new BoundedSet<string>(50);
    let overlayControlsEl: HTMLDivElement | null = null;
    let syncStatusEl: HTMLDivElement | null = null;
    let syncStatusTextEl: HTMLSpanElement | null = null;
    const autoSyncMachine = new AutoSyncStateMachine();
    const backgroundSyncScheduler = new BackgroundAutoSyncScheduler();
    let activeSyncHandle: ActiveSyncRecordingHandle | null = null;
    let activeSyncMode: AutoSyncRunMode | null = null;
    let autoSyncSeq = 0;
    let pausedByHover = false;
    let capturingScene = false;
    let isVideoBuffering = false;
    const watchHeartbeat = new WatchHeartbeatAccumulator();
    let hoverLeaveTimer: ReturnType<typeof setTimeout> | null = null;
    let activePopupToken: TokenOut | null = null;
    let activePopupLine: LineOut | null = null;
    let positionRafId: number | null = null;
    let videoResizeObserver: ResizeObserver | null = null;
    let scanIntervalId: ReturnType<typeof setInterval> | null = null;
    let autoSyncIntervalId: ReturnType<typeof setInterval> | null = null;
    let heartbeatIntervalId: ReturnType<typeof setInterval> | null = null;
    const lookupCache = new BoundedMap<string, LookupResult>(250);
    const hoverIntent = new HoverIntentController<{ token: TokenOut; line: LineOut }>(() => ({
      hoverDelayMs: settings?.hoverDelayMs ?? DEFAULT_HOVER_CONFIG.hoverDelayMs,
      pauseOnHover: settings?.pauseOnHover ?? DEFAULT_HOVER_CONFIG.pauseOnHover,
      requireShiftForHover:
        settings?.requireShiftForHover ?? DEFAULT_HOVER_CONFIG.requireShiftForHover,
    }));

    function ensureOverlayMounted(video: HTMLVideoElement): void {
      const container = resolveOverlayMountTarget(document, video);

      if (!hostEl) {
        hostEl = document.createElement('div');
        hostEl.id = 'sensei-subtitle-overlay-host';
        hostEl.style.cssText =
          'position:fixed;pointer-events:none;z-index:2147483646;left:0;top:0;width:0;height:0;';
        shadowRoot = hostEl.attachShadow({ mode: 'open' });

        const style = document.createElement('style');
        style.textContent = `
          .sensei-overlay-root {
            position: fixed;
            display: flex;
            flex-direction: column;
            align-items: center;
            justify-content: flex-end;
            pointer-events: none;
            box-sizing: border-box;
            padding-bottom: ${OVERLAY_DEFAULT_BOTTOM_PX}px;
            font-family: "Hiragino Kaku Gothic ProN", "Noto Sans JP", "Yu Gothic", sans-serif;
          }
          .sensei-toast {
            position: absolute;
            top: 16px;
            right: 16px;
            display: flex;
            align-items: center;
            gap: 10px;
            max-width: 340px;
            background: rgba(15, 23, 42, 0.94);
            color: #38bdf8;
            border: 1px solid rgba(56, 189, 248, 0.45);
            border-radius: 8px;
            padding: 7px 12px;
            font-size: 13px;
            font-weight: 600;
            opacity: 0;
            pointer-events: none;
            transition: opacity 0.15s ease;
            z-index: 14;
            text-align: left;
          }
          .sensei-toast.visible {
            opacity: 1;
          }
          .sensei-toast.visible.interactive {
            pointer-events: auto;
          }
          .sensei-toast-thumb {
            width: 56px;
            height: 34px;
            object-fit: cover;
            border-radius: 4px;
            border: 1px solid rgba(148, 163, 184, 0.35);
            flex-shrink: 0;
          }
          .sensei-toast-meta {
            display: block;
            font-size: 11px;
            font-weight: 500;
            color: #94a3b8;
            margin-top: 2px;
          }
          .sensei-toast-hint {
            display: block;
            font-size: 11px;
            font-weight: 500;
            color: #cbd5e1;
            margin-top: 3px;
          }
          .sensei-toast-actions {
            display: flex;
            align-items: center;
            gap: 6px;
            margin-top: 7px;
          }
          .sensei-toast-btn {
            background: #38bdf8;
            color: #0f172a;
            border: 1px solid #38bdf8;
            border-radius: 6px;
            padding: 3px 9px;
            font-size: 11px;
            font-weight: 700;
            cursor: pointer;
          }
          .sensei-toast-btn:hover {
            background: #7dd3fc;
          }
          .sensei-toast-close {
            background: #1e293b;
            color: #cbd5e1;
            border: 1px solid #475569;
            border-radius: 6px;
            padding: 3px 8px;
            font-size: 11px;
            font-weight: 600;
            cursor: pointer;
          }
          .sensei-toast-close:hover {
            background: #334155;
            color: #f8fafc;
          }
          .sensei-overlay-controls {
            position: absolute;
            top: 14px;
            left: 16px;
            display: none;
            align-items: center;
            gap: 6px;
            pointer-events: auto;
            opacity: 0.22;
            transition: opacity 0.16s ease;
            z-index: 8;
          }
          .sensei-overlay-controls.visible {
            display: flex;
          }
          .sensei-overlay-controls:hover,
          .sensei-overlay-controls:focus-within {
            opacity: 1;
          }
          .sensei-overlay-ctrl-btn {
            background: rgba(15, 23, 42, 0.88);
            color: #e0f2fe;
            border: 1px solid rgba(56, 189, 248, 0.45);
            border-radius: 999px;
            padding: 4px 10px;
            font-size: 11px;
            font-weight: 600;
            cursor: pointer;
            backdrop-filter: blur(4px);
          }
          .sensei-overlay-ctrl-btn:hover {
            background: rgba(56, 189, 248, 0.24);
            border-color: #38bdf8;
            color: #f8fafc;
          }
          .sensei-sync-status {
            position: absolute;
            top: 14px;
            left: 16px;
            display: none;
            align-items: center;
            gap: 8px;
            background: rgba(15, 23, 42, 0.94);
            color: #e0f2fe;
            border: 1px solid #38bdf8;
            border-radius: 999px;
            padding: 5px 10px 5px 12px;
            font-size: 12px;
            font-weight: 600;
            pointer-events: auto;
            box-shadow: 0 8px 20px rgba(0, 0, 0, 0.45);
            z-index: 13;
          }
          .sensei-sync-status.visible {
            display: flex;
          }
          .sensei-sync-dot {
            width: 8px;
            height: 8px;
            border-radius: 50%;
            background: #38bdf8;
            box-shadow: 0 0 0 2px rgba(56, 189, 248, 0.35);
            animation: sensei-pulse 1.1s ease-in-out infinite;
          }
          @keyframes sensei-pulse {
            0%,
            100% {
              opacity: 1;
            }
            50% {
              opacity: 0.35;
            }
          }
          .sensei-sync-cancel-btn {
            background: #1e293b;
            color: #cbd5e1;
            border: 1px solid #475569;
            border-radius: 999px;
            padding: 2px 8px;
            font-size: 11px;
            font-weight: 600;
            cursor: pointer;
          }
          .sensei-sync-cancel-btn:hover {
            background: #334155;
            color: #f8fafc;
          }
          .sensei-sub-shell {
            position: relative;
            display: inline-flex;
            align-items: center;
            max-width: 86%;
            pointer-events: auto;
          }
          .sensei-sub-shell.empty {
            display: none;
          }
          .sensei-sub-shell.positioned {
            position: absolute;
            max-width: calc(100% - 16px);
          }
          .sensei-drag-grip {
            display: inline-flex;
            align-items: center;
            justify-content: center;
            align-self: stretch;
            min-width: 22px;
            padding: 0 5px;
            margin-right: 4px;
            border: 1px solid rgba(148, 163, 184, 0.35);
            border-radius: 8px;
            background: rgba(15, 23, 42, 0.88);
            color: #94a3b8;
            font-size: 13px;
            line-height: 1;
            letter-spacing: -1px;
            cursor: grab;
            user-select: none;
            touch-action: none;
            opacity: 0;
            transition: opacity 0.14s ease, color 0.14s ease, border-color 0.14s ease;
          }
          .sensei-sub-shell:hover .sensei-drag-grip,
          .sensei-sub-shell:focus-within .sensei-drag-grip,
          .sensei-sub-shell.dragging .sensei-drag-grip {
            opacity: 0.92;
          }
          .sensei-drag-grip:hover {
            color: #e0f2fe;
            border-color: #38bdf8;
          }
          .sensei-sub-shell.dragging .sensei-drag-grip {
            cursor: grabbing;
            color: #38bdf8;
            border-color: #38bdf8;
          }
          .sensei-sub-box {
            max-width: 100%;
            background: rgba(10, 15, 28, 0.82);
            color: #f8fafc;
            padding: 8px 18px 10px;
            border-radius: 10px;
            text-align: center;
            line-height: 1.65;
            font-size: clamp(18px, 2.4vw, 30px);
            text-shadow: 0 2px 4px rgba(0, 0, 0, 0.9);
            pointer-events: auto;
            user-select: text;
          }
          .sensei-sub-box:empty {
            display: none;
          }
          .sensei-line-item + .sensei-line-item {
            margin-top: 6px;
            padding-top: 4px;
            border-top: 1px solid rgba(148, 163, 184, 0.22);
          }
          .sensei-token {
            padding: 1px 2px;
            border-radius: 4px;
            transition: background 0.12s ease;
          }
          .sensei-token.content {
            cursor: pointer;
          }
          .sensei-token.proper-noun {
            cursor: pointer;
            color: #e2e8f0;
          }
          .sensei-token.content:hover,
          .sensei-token.proper-noun:hover {
            background: rgba(56, 189, 248, 0.25);
          }
          .sensei-token.highlighted {
            border-bottom: 2px solid #38bdf8;
            color: #e0f2fe;
          }
          .sensei-token.learning {
            border-bottom: 2px dotted #f59e0b;
          }
          .sensei-jp-line ruby {
            ruby-position: over;
          }
          .sensei-jp-line rt {
            font-size: 0.52em;
            color: #cbd5e1;
            font-weight: 500;
          }
          .sensei-romaji-line {
            margin-top: 4px;
            font-size: 0.56em;
            color: #94a3b8;
            letter-spacing: 0.02em;
          }
          .sensei-translation-line {
            margin-top: 4px;
            font-size: 0.58em;
            color: #bae6fd;
            line-height: 1.38;
            font-weight: 400;
            text-shadow: 0 1px 3px rgba(0, 0, 0, 0.9);
          }
          .sensei-line-explain-btn {
            margin-left: 8px;
            vertical-align: middle;
            font-size: 0.44em;
            line-height: 1.2;
            padding: 2px 7px;
            border-radius: 999px;
            border: 1px solid rgba(129, 140, 248, 0.55);
            background: rgba(30, 41, 59, 0.85);
            color: #c7d2fe;
            font-weight: 600;
            cursor: pointer;
            opacity: 0.35;
            transition: opacity 0.15s ease, background 0.15s ease;
          }
          .sensei-sub-box:hover .sensei-line-explain-btn,
          .sensei-line-explain-btn:focus {
            opacity: 1;
          }
          .sensei-line-explain-btn:hover {
            background: rgba(79, 70, 229, 0.55);
          }
          .sensei-explain-panel {
            display: none;
            position: absolute;
            top: 20px;
            left: 20px;
            width: min(460px, calc(100% - 40px));
            max-height: calc(100% - 96px);
            background: rgba(15, 23, 42, 0.96);
            border: 1px solid #818cf8;
            border-radius: 12px;
            padding: 14px 16px;
            color: #f8fafc;
            box-shadow: 0 18px 40px rgba(0, 0, 0, 0.72);
            pointer-events: auto;
            user-select: text;
            flex-direction: column;
            gap: 10px;
            font-size: 13px;
            text-align: left;
            z-index: 12;
          }
          .sensei-explain-panel.visible {
            display: flex;
          }
          .sensei-explain-header {
            display: flex;
            align-items: flex-start;
            justify-content: space-between;
            gap: 8px;
          }
          .sensei-explain-title {
            font-size: 12px;
            font-weight: 700;
            text-transform: uppercase;
            letter-spacing: 0.04em;
            color: #a5b4fc;
          }
          .sensei-explain-jp {
            font-size: 15px;
            font-weight: 600;
            color: #f8fafc;
            margin-top: 3px;
            line-height: 1.45;
          }
          .sensei-explain-actions {
            display: flex;
            gap: 6px;
            flex-shrink: 0;
          }
          .sensei-explain-btn {
            background: #1e293b;
            color: #cbd5e1;
            border: 1px solid #475569;
            border-radius: 6px;
            padding: 3px 8px;
            font-size: 11px;
            font-weight: 600;
            cursor: pointer;
          }
          .sensei-explain-btn:hover {
            background: #334155;
            color: #f8fafc;
          }
          .sensei-explain-body {
            overflow-y: auto;
            max-height: 320px;
            padding-right: 4px;
            line-height: 1.55;
            color: #e2e8f0;
          }
          .sensei-explain-body h3,
          .sensei-explain-body h4,
          .sensei-explain-body h5 {
            margin: 8px 0 4px;
            color: #7dd3fc;
            font-size: 13px;
          }
          .sensei-explain-body p {
            margin: 6px 0;
          }
          .sensei-explain-body ul,
          .sensei-explain-body ol {
            margin: 6px 0;
            padding-left: 18px;
          }
          .sensei-explain-body li {
            margin-bottom: 4px;
          }
          .sensei-explain-body strong {
            color: #f8fafc;
          }
          .sensei-explain-body code {
            background: #1e293b;
            color: #7dd3fc;
            padding: 1px 4px;
            border-radius: 4px;
            font-size: 12px;
          }
          .sensei-explain-body pre {
            background: #020617;
            border: 1px solid #334155;
            border-radius: 6px;
            padding: 8px;
            overflow-x: auto;
            font-size: 12px;
          }
          .sensei-explain-body blockquote {
            border-left: 2px solid #818cf8;
            margin: 6px 0;
            padding-left: 10px;
            color: #cbd5e1;
          }
          .sensei-explain-loading {
            display: flex;
            align-items: flex-start;
            gap: 10px;
            padding: 8px 0;
            color: #cbd5e1;
          }
          .sensei-spinner {
            width: 16px;
            height: 16px;
            border: 2px solid rgba(129, 140, 248, 0.35);
            border-top-color: #818cf8;
            border-radius: 50%;
            flex-shrink: 0;
            margin-top: 2px;
            animation: sensei-spin 0.8s linear infinite;
          }
          @keyframes sensei-spin {
            to {
              transform: rotate(360deg);
            }
          }
          .sensei-explain-footer {
            font-size: 11px;
            color: #94a3b8;
            border-top: 1px solid #1e293b;
            padding-top: 6px;
          }
          .sensei-hover-popup {
            display: none;
            position: absolute;
            bottom: calc(100% + 10px);
            left: 50%;
            transform: translateX(-50%);
            width: 320px;
            max-width: 90vw;
            background: rgba(15, 23, 42, 0.96);
            border: 1px solid #334155;
            border-radius: 10px;
            padding: 12px 14px;
            color: #f8fafc;
            box-shadow: 0 12px 28px rgba(0, 0, 0, 0.55);
            pointer-events: auto;
            text-align: left;
            font-size: 14px;
            line-height: 1.4;
            z-index: 11;
          }
          .sensei-sub-shell.popup-below .sensei-hover-popup {
            bottom: auto;
            top: calc(100% + 10px);
          }
          .sensei-hover-popup.visible {
            display: block;
          }
          .sensei-popup-header {
            display: flex;
            align-items: baseline;
            justify-content: space-between;
            gap: 8px;
            margin-bottom: 6px;
          }
          .sensei-popup-lemma {
            font-size: 18px;
            font-weight: 700;
            color: #f8fafc;
          }
          .sensei-popup-reading {
            font-size: 13px;
            color: #38bdf8;
            margin-left: 6px;
          }
          .sensei-popup-pos {
            font-size: 11px;
            color: #94a3b8;
            background: #1e293b;
            padding: 2px 6px;
            border-radius: 4px;
          }
          .sensei-popup-glosses {
            margin: 6px 0 10px;
            padding-left: 18px;
            color: #e2e8f0;
            font-size: 13px;
          }
          .sensei-popup-glosses li {
            margin-bottom: 3px;
          }
          .sensei-popup-actions {
            display: flex;
            gap: 6px;
          }
          .sensei-popup-actions button {
            flex: 1;
            padding: 5px 8px;
            border-radius: 6px;
            border: 1px solid #475569;
            background: #1e293b;
            color: #f8fafc;
            font-size: 12px;
            font-weight: 600;
            cursor: pointer;
          }
          .sensei-popup-actions button.known {
            border-color: #22c55e;
            color: #86efac;
          }
          .sensei-popup-actions button.save {
            border-color: #38bdf8;
            color: #7dd3fc;
          }
          .sensei-popup-actions button:hover {
            background: #334155;
          }
          .sensei-missed-panel {
            display: none;
            position: absolute;
            top: 20px;
            right: 20px;
            width: min(420px, calc(100% - 40px));
            max-height: calc(100% - 96px);
            background: rgba(15, 23, 42, 0.96);
            border: 1px solid #38bdf8;
            border-radius: 12px;
            padding: 14px 16px;
            color: #f8fafc;
            box-shadow: 0 18px 40px rgba(0, 0, 0, 0.7);
            pointer-events: auto;
            flex-direction: column;
            gap: 10px;
            font-size: 13px;
            text-align: left;
            z-index: 10;
          }
          .sensei-missed-panel.visible {
            display: flex;
          }
          .sensei-missed-header {
            display: flex;
            align-items: center;
            justify-content: space-between;
            gap: 8px;
          }
          .sensei-missed-title {
            font-size: 15px;
            font-weight: 700;
            color: #7dd3fc;
          }
          .sensei-missed-close {
            background: #1e293b;
            color: #cbd5e1;
            border: 1px solid #475569;
            border-radius: 6px;
            padding: 3px 8px;
            font-size: 11px;
            cursor: pointer;
          }
          .sensei-missed-list {
            overflow-y: auto;
            display: flex;
            flex-direction: column;
            gap: 6px;
            max-height: 280px;
            padding-right: 4px;
          }
          .sensei-missed-row {
            display: flex;
            align-items: flex-start;
            gap: 8px;
            background: #0f172a;
            border: 1px solid #334155;
            border-radius: 8px;
            padding: 7px 9px;
            cursor: pointer;
          }
          .sensei-missed-row input {
            margin-top: 3px;
            flex-shrink: 0;
          }
          .sensei-missed-word {
            font-weight: 700;
            color: #f8fafc;
            font-size: 14px;
          }
          .sensei-missed-reading {
            color: #38bdf8;
            font-size: 12px;
            margin-left: 5px;
          }
          .sensei-missed-meta {
            color: #94a3b8;
            font-size: 11px;
            margin-left: 6px;
          }
          .sensei-missed-gloss {
            color: #cbd5e1;
            font-size: 12px;
            margin-top: 2px;
          }
          .sensei-missed-example {
            color: #94a3b8;
            font-size: 11px;
            margin-top: 2px;
          }
          .sensei-missed-bar {
            display: flex;
            flex-wrap: wrap;
            gap: 6px;
            align-items: center;
          }
          .sensei-missed-bar button {
            padding: 5px 9px;
            border-radius: 6px;
            border: 1px solid #475569;
            background: #1e293b;
            color: #f8fafc;
            font-size: 11px;
            font-weight: 600;
            cursor: pointer;
          }
          .sensei-missed-bar button.primary {
            background: #38bdf8;
            border-color: #38bdf8;
            color: #0f172a;
          }
          .sensei-missed-bar button.known {
            border-color: #22c55e;
            color: #86efac;
          }
          .sensei-missed-bar button:disabled {
            opacity: 0.45;
            cursor: not-allowed;
          }
        `;

        const root = document.createElement('div');
        root.className = 'sensei-overlay-root';
        overlayRootEl = root;

        toastEl = document.createElement('div');
        toastEl.className = 'sensei-toast';

        overlayControlsEl = document.createElement('div');
        overlayControlsEl.className = 'sensei-overlay-controls';
        const autoSyncCtrlBtn = document.createElement('button');
        autoSyncCtrlBtn.type = 'button';
        autoSyncCtrlBtn.className = 'sensei-overlay-ctrl-btn';
        autoSyncCtrlBtn.textContent = '⟳ Auto-sync';
        autoSyncCtrlBtn.title =
          'Auto-sync subtitles from 45 s of audio — use during dialogue, not opening song';
        autoSyncCtrlBtn.addEventListener('click', (ev) => {
          ev.stopPropagation();
          void startAutoSync();
        });
        overlayControlsEl.appendChild(autoSyncCtrlBtn);

        syncStatusEl = document.createElement('div');
        syncStatusEl.className = 'sensei-sync-status';
        const syncDot = document.createElement('span');
        syncDot.className = 'sensei-sync-dot';
        syncStatusTextEl = document.createElement('span');
        syncStatusTextEl.textContent = 'Syncing…';
        const syncCancelBtn = document.createElement('button');
        syncCancelBtn.type = 'button';
        syncCancelBtn.className = 'sensei-sync-cancel-btn';
        syncCancelBtn.textContent = 'Cancel (Esc)';
        syncCancelBtn.addEventListener('click', (ev) => {
          ev.stopPropagation();
          cancelAutoSync('cancelled');
        });
        syncStatusEl.append(syncDot, syncStatusTextEl, syncCancelBtn);

        missedPanelEl = document.createElement('div');
        missedPanelEl.className = 'sensei-missed-panel';

        explainPanelEl = document.createElement('div');
        explainPanelEl.className = 'sensei-explain-panel';

        popupEl = document.createElement('div');
        popupEl.className = 'sensei-hover-popup';
        popupEl.addEventListener('mouseenter', cancelHoverClose);
        popupEl.addEventListener('mouseleave', scheduleHoverClose);

        subShellEl = document.createElement('div');
        subShellEl.className = 'sensei-sub-shell empty';

        dragGripEl = document.createElement('button');
        dragGripEl.type = 'button';
        dragGripEl.className = 'sensei-drag-grip';
        dragGripEl.textContent = '⋮⋮';
        dragGripEl.title = 'Drag to move overlay · Double-click to reset';
        dragGripEl.setAttribute('aria-label', 'Drag to move subtitles; double-click to reset position');
        dragGripEl.addEventListener('pointerdown', handleGripPointerDown);
        dragGripEl.addEventListener('pointermove', handleGripPointerMove);
        dragGripEl.addEventListener('pointerup', handleGripPointerUp);
        dragGripEl.addEventListener('pointercancel', handleGripPointerUp);
        dragGripEl.addEventListener('click', (ev) => {
          ev.stopPropagation();
        });
        dragGripEl.addEventListener('dblclick', (ev) => {
          ev.preventDefault();
          ev.stopPropagation();
          void resetOverlayPositionForCurrentSite();
        });

        subBoxEl = document.createElement('div');
        subBoxEl.className = 'sensei-sub-box';
        subBoxEl.addEventListener('mouseleave', scheduleHoverClose);

        subShellEl.appendChild(popupEl);
        subShellEl.appendChild(dragGripEl);
        subShellEl.appendChild(subBoxEl);

        root.appendChild(overlayControlsEl);
        root.appendChild(syncStatusEl);
        root.appendChild(toastEl);
        root.appendChild(explainPanelEl);
        root.appendChild(missedPanelEl);
        root.appendChild(subShellEl);
        shadowRoot.appendChild(style);
        shadowRoot.appendChild(root);
      }

      if (hostEl.parentElement !== container) {
        container.appendChild(hostEl);
      }

      syncOverlayControlsVisibility();
      updateOverlayPosition(video);
    }

    function getCurrentOverlayHostKey(): string | null {
      return (
        extractOverlayHostKey(currentTabPageUrl) ?? extractOverlayHostKey(window.location.href)
      );
    }

    function applyOverlayPlacement(): void {
      const root = overlayRootEl;
      if (!root || !subShellEl) return;

      const host = getCurrentOverlayHostKey();
      const saved =
        settings && host ? getOverlayPositionForHost(settings.overlayPositions, host) : null;
      const effectivePos = activeDragState?.lastFraction ?? saved;

      if (!effectivePos) {
        subShellEl.classList.remove('positioned', 'popup-below');
        subShellEl.style.left = '';
        subShellEl.style.top = '';
        return;
      }

      if (subShellEl.classList.contains('empty')) {
        return;
      }

      const rootRect = root.getBoundingClientRect();
      if (rootRect.width <= 0 || rootRect.height <= 0) {
        return;
      }

      subShellEl.classList.add('positioned');
      const shellRect = subShellEl.getBoundingClientRect();
      const pixels = fractionToBoxPixels(
        effectivePos,
        { width: rootRect.width, height: rootRect.height },
        { width: shellRect.width, height: shellRect.height },
      );
      subShellEl.style.left = `${pixels.left}px`;
      subShellEl.style.top = `${pixels.top}px`;
      subShellEl.classList.toggle(
        'popup-below',
        shouldPlacePopupBelow(pixels.top, rootRect.height),
      );
    }

    async function saveOverlayPositionForCurrentSite(pos: OverlayPosition): Promise<void> {
      const host = getCurrentOverlayHostKey();
      if (!host) return;
      const basePositions = settings?.overlayPositions ?? {};
      const nextPositions = withOverlayPositionForHost(basePositions, host, pos);
      if (settings) {
        settings = { ...settings, overlayPositions: nextPositions };
      }
      await saveSettings({ overlayPositions: nextPositions });
    }

    async function resetOverlayPositionForCurrentSite(): Promise<void> {
      const host = getCurrentOverlayHostKey();
      activeDragState = null;
      subShellEl?.classList.remove('dragging');
      if (host) {
        const basePositions = settings?.overlayPositions ?? {};
        const nextPositions = withOverlayPositionForHost(basePositions, host, null);
        if (settings) {
          settings = { ...settings, overlayPositions: nextPositions };
        }
        await saveSettings({ overlayPositions: nextPositions });
      }
      applyOverlayPlacement();
      showToast('Overlay position reset');
    }

    function handleGripPointerDown(ev: PointerEvent): void {
      const root = overlayRootEl;
      if (ev.button !== 0 || !root || !subShellEl || !dragGripEl) return;
      const rootRect = root.getBoundingClientRect();
      const shellRect = subShellEl.getBoundingClientRect();
      if (rootRect.width <= 0 || rootRect.height <= 0) return;

      ev.preventDefault();
      ev.stopPropagation();
      closeHoverPopup();

      activeDragState = {
        pointerId: ev.pointerId,
        startClientX: ev.clientX,
        startClientY: ev.clientY,
        startLeft: shellRect.left - rootRect.left,
        startTop: shellRect.top - rootRect.top,
        moved: false,
        lastFraction: null,
      };
      subShellEl.classList.add('dragging');
      try {
        dragGripEl.setPointerCapture(ev.pointerId);
      } catch {
        // Synthetic pointer events in tests or unsupported browsers
      }
    }

    function handleGripPointerMove(ev: PointerEvent): void {
      if (!activeDragState || ev.pointerId !== activeDragState.pointerId) return;
      const root = overlayRootEl;
      if (!root || !subShellEl) return;

      const deltaX = ev.clientX - activeDragState.startClientX;
      const deltaY = ev.clientY - activeDragState.startClientY;
      if (!activeDragState.moved && Math.hypot(deltaX, deltaY) < 3) {
        return;
      }
      activeDragState.moved = true;

      ev.preventDefault();
      ev.stopPropagation();

      const rootRect = root.getBoundingClientRect();
      const shellRect = subShellEl.getBoundingClientRect();
      const placement = computeDraggedOverlayPlacement({
        startBox: { left: activeDragState.startLeft, top: activeDragState.startTop },
        deltaX,
        deltaY,
        container: { width: rootRect.width, height: rootRect.height },
        box: { width: shellRect.width, height: shellRect.height },
      });

      activeDragState.lastFraction = placement.fraction;
      subShellEl.classList.add('positioned');
      subShellEl.style.left = `${placement.pixels.left}px`;
      subShellEl.style.top = `${placement.pixels.top}px`;
      subShellEl.classList.toggle(
        'popup-below',
        shouldPlacePopupBelow(placement.pixels.top, rootRect.height),
      );
    }

    function handleGripPointerUp(ev: PointerEvent): void {
      if (!activeDragState || ev.pointerId !== activeDragState.pointerId) return;
      const finalFraction = activeDragState.moved ? activeDragState.lastFraction : null;
      activeDragState = null;
      subShellEl?.classList.remove('dragging');
      try {
        dragGripEl?.releasePointerCapture(ev.pointerId);
      } catch {
        // Ignore if capture was already released
      }
      if (finalFraction) {
        ev.preventDefault();
        ev.stopPropagation();
        void saveOverlayPositionForCurrentSite(finalFraction);
      }
    }

    function updateOverlayPosition(video: HTMLVideoElement): void {
      const root = overlayRootEl;
      if (!root) return;
      const fs = document.fullscreenElement;
      const fsRect =
        fs && fs.contains(video) ? fs.getBoundingClientRect() : null;
      const bounds = computeOverlayBounds(video.getBoundingClientRect(), fsRect);
      root.style.left = `${bounds.left}px`;
      root.style.top = `${bounds.top}px`;
      root.style.width = `${bounds.width}px`;
      root.style.height = `${bounds.height}px`;
      root.style.paddingBottom = `${computeDefaultBottomOffsetPx(bounds.height)}px`;
      applyOverlayPlacement();
    }

    function scheduleOverlayPositionUpdate(): void {
      if (!currentVideo || positionRafId !== null) return;
      positionRafId = window.requestAnimationFrame(() => {
        positionRafId = null;
        if (currentVideo) {
          ensureOverlayMounted(currentVideo);
        }
      });
    }

    function hideToast(): void {
      if (toastTimer) {
        clearTimeout(toastTimer);
        toastTimer = null;
      }
      showingUnconfiguredHint = false;
      toastEl?.classList.remove('visible', 'interactive');
    }

    function showToast(text: string, durationMs = 1600): void {
      if (!toastEl) return;
      showingUnconfiguredHint = false;
      toastEl.innerHTML = '';
      toastEl.classList.remove('interactive');
      toastEl.textContent = text;
      toastEl.classList.add('visible');
      if (toastTimer) clearTimeout(toastTimer);
      toastTimer = setTimeout(() => {
        hideToast();
      }, durationMs);
    }

    function showRichToast(options: {
      title: string;
      hint?: string;
      meta?: string;
      durationMs?: number;
      actionLabel?: string;
      onAction?: () => void;
    }): void {
      if (!toastEl) return;
      showingUnconfiguredHint = false;
      toastEl.innerHTML = '';
      toastEl.classList.remove('interactive');

      const wrap = document.createElement('div');
      wrap.style.minWidth = '0';

      const main = document.createElement('div');
      main.textContent = options.title;
      wrap.appendChild(main);

      if (options.hint) {
        const hintEl = document.createElement('span');
        hintEl.className = 'sensei-toast-hint';
        hintEl.textContent = options.hint;
        wrap.appendChild(hintEl);
      }

      if (options.meta) {
        const metaEl = document.createElement('span');
        metaEl.className = 'sensei-toast-meta';
        metaEl.textContent = options.meta;
        wrap.appendChild(metaEl);
      }

      const isInteractive = Boolean(options.actionLabel && options.onAction);
      if (isInteractive && options.actionLabel && options.onAction) {
        toastEl.classList.add('interactive');
        const actions = document.createElement('div');
        actions.className = 'sensei-toast-actions';

        const actionBtn = document.createElement('button');
        actionBtn.type = 'button';
        actionBtn.className = 'sensei-toast-btn';
        actionBtn.textContent = options.actionLabel;
        actionBtn.addEventListener('click', (ev) => {
          ev.stopPropagation();
          options.onAction?.();
        });

        const dismissBtn = document.createElement('button');
        dismissBtn.type = 'button';
        dismissBtn.className = 'sensei-toast-close';
        dismissBtn.textContent = 'Dismiss';
        dismissBtn.addEventListener('click', (ev) => {
          ev.stopPropagation();
          hideToast();
        });

        actions.append(actionBtn, dismissBtn);
        wrap.appendChild(actions);
      }

      toastEl.appendChild(wrap);
      toastEl.classList.add('visible');
      if (toastTimer) clearTimeout(toastTimer);
      toastTimer = setTimeout(() => {
        hideToast();
      }, options.durationMs ?? (isInteractive ? 15_000 : 4000));
    }

    function showSavedToast(
      title: string,
      subtitle: string,
      thumbnailDataUrl: string | null,
    ): void {
      if (!toastEl) return;
      showingUnconfiguredHint = false;
      toastEl.innerHTML = '';
      toastEl.classList.remove('interactive');
      if (thumbnailDataUrl) {
        const img = document.createElement('img');
        img.className = 'sensei-toast-thumb';
        img.src = thumbnailDataUrl;
        img.alt = title;
        toastEl.appendChild(img);
      }
      const wrap = document.createElement('div');
      const main = document.createElement('div');
      main.textContent = title;
      wrap.appendChild(main);
      if (subtitle) {
        const meta = document.createElement('span');
        meta.className = 'sensei-toast-meta';
        meta.textContent = subtitle;
        wrap.appendChild(meta);
      }
      toastEl.appendChild(wrap);
      toastEl.classList.add('visible');
      if (toastTimer) clearTimeout(toastTimer);
      toastTimer = setTimeout(() => {
        hideToast();
      }, 2800);
    }

    function maybeShowUnconfiguredServerHint(): void {
      if (
        !shouldRequestUnconfiguredServerHint({
          hasVideo: Boolean(currentVideo),
          serverUrl: settings?.serverUrl,
          alreadyCheckedInFrame: checkedUnconfiguredHint,
        })
      ) {
        return;
      }
      checkedUnconfiguredHint = true;
      syncLifecycleTimers();
      void api.claimUnconfiguredHint().then((res) => {
        if (
          !res.show ||
          !currentVideo ||
          !settings ||
          isServerUrlConfigured(settings.serverUrl)
        ) {
          return;
        }
        ensureOverlayMounted(currentVideo);
        const content = buildUnconfiguredServerHintContent();
        showRichToast({
          title: content.title,
          hint: content.hint,
          actionLabel: content.actionLabel,
          durationMs: content.durationMs,
          onAction: () => {
            void api.openSetupPopup().then((openRes) => {
              if (openRes.ok) {
                hideToast();
              } else {
                showToast(content.fallbackToast, 4200);
              }
            });
          },
        });
        showingUnconfiguredHint = true;
      });
    }

    function flushPendingAutoAttachNotice(): void {
      if (!pendingAutoAttachNotice || !currentVideo) return;
      ensureOverlayMounted(currentVideo);
      if (!toastEl) return;
      const notice = pendingAutoAttachNotice;
      pendingAutoAttachNotice = null;
      shownAutoAttachNoticeIds.add(notice.id);
      syncLifecycleTimers();
      void api.consumeAutoAttachNotice(notice.id);

      if (notice.kind === 'attached') {
        showToast(notice.title, 3800);
        return;
      }

      showRichToast({
        title: notice.title,
        hint: notice.hint,
        actionLabel: notice.actionLabel ?? 'Search manually',
        durationMs: 12_000,
        onAction: () => {
          void api.openPopupSearch().then((res) => {
            if (!res.ok) {
              showToast('Click the Sensei extension icon in your toolbar to search manually', 4200);
            }
          });
        },
      });
    }

    function queueAutoAttachNotice(notice: AutoAttachNotice | null | undefined): void {
      if (!notice || shownAutoAttachNoticeIds.has(notice.id)) return;
      pendingAutoAttachNotice = notice;
      syncLifecycleTimers();
      if (!currentVideo) {
        scanForVideo();
      }
      flushPendingAutoAttachNotice();
    }

    function getEffectiveOffsetMs(videoMs: number): number {
      return resolveOffsetAt(videoMs, subOffsetMs, syncPoints);
    }

    function isManualSyncActive(): boolean {
      return autoSyncMachine.isActive() && activeSyncMode === 'manual';
    }

    function isManualSyncRecording(): boolean {
      return autoSyncMachine.isRecording() && activeSyncMode === 'manual';
    }

    function syncOverlayControlsVisibility(): void {
      const manualSyncing = isManualSyncActive();
      const canShowIdleControl =
        Boolean(currentVideo) &&
        tabOverlayEnabled &&
        currentEpisodeId !== null &&
        lines.length > 0 &&
        !manualSyncing;
      overlayControlsEl?.classList.toggle('visible', canShowIdleControl);
      syncStatusEl?.classList.toggle('visible', manualSyncing);
    }

    function updateSyncStatusIndicator(): void {
      if (activeSyncMode === 'manual') {
        const snap = autoSyncMachine.getState();
        if (syncStatusTextEl) {
          syncStatusTextEl.textContent = formatSyncProgressText(snap) || 'Syncing…';
        }
      }
      syncOverlayControlsVisibility();
    }

    function cancelAutoSync(
      reason: AutoSyncAbortReason = 'cancelled',
      customMessage?: string,
      silent = false,
    ): void {
      if (!autoSyncMachine.isActive()) return;
      const wasBackground = activeSyncMode === 'background';
      autoSyncSeq += 1;
      const handle = activeSyncHandle;
      activeSyncHandle = null;
      activeSyncMode = null;
      if (handle) {
        handle.cancel(reason, customMessage);
      } else {
        autoSyncMachine.abort(reason, customMessage);
      }
      const msg = autoSyncMachine.getState().abortMessage;
      autoSyncMachine.reset();
      backgroundSyncScheduler.markSyncFinished(Date.now());
      updateSyncStatusIndicator();
      if (!silent && !wasBackground && reason !== 'episode_changed' && msg) {
        showToast(msg, 2400);
      }
    }

    function applyManualSyncOffset(episodeId: number, offsetMs: number, atMs: number): void {
      if (currentEpisodeId !== episodeId) return;
      persistOffset.cancel();
      const updated = applyOffsetToActiveStretch(atMs, subOffsetMs, syncPoints, offsetMs);
      subOffsetMs = updated.subOffsetMs;
      syncPoints = updated.syncPoints;
      renderedLinesKey = null;
      syncSubtitleFrame();
      showToast(formatManualApplyToast(offsetMs), 3200);
      void api
        .patchEpisode(episodeId, {
          sub_offset_ms: updated.subOffsetMs,
          sync_points: updated.syncPoints,
        })
        .then((res) => {
          if (!res.ok) {
            showToast(`Failed to save offset: ${res.error ?? 'Unknown error'}`, 3200);
          }
        });
    }

    function reportSyncAttempt(record: AutoSyncAttemptRecord): void {
      void api.recordSyncAttempt(record);
    }

    function notifyAudioCaptureUnavailable(
      episodeId: number,
      mode: AutoSyncRunMode,
      trigger: BackgroundSyncTriggerReason | 'manual',
      detail: string,
    ): void {
      backgroundSyncScheduler.markUnavailableForVideo();
      reportSyncAttempt({
        episodeId,
        atMs: Date.now(),
        mode,
        trigger,
        kind: 'unavailable',
        detail,
      });
      const host = getCurrentOverlayHostKey() ?? window.location.hostname;
      if (mode === 'manual') {
        if (currentVideo) {
          ensureOverlayMounted(currentVideo);
          showToast(AUTO_SYNC_UNAVAILABLE_TOAST, 5500);
        }
        // Mark host as already notified so background retries on this site stay quiet.
        void api.claimAudioUnavailableHint(host);
        return;
      }
      void api.claimAudioUnavailableHint(host).then((res) => {
        if (res.show && currentVideo) {
          ensureOverlayMounted(currentVideo);
          showToast(AUTO_SYNC_UNAVAILABLE_TOAST, 5500);
        }
      });
    }

    function startAutoSync(
      mode: AutoSyncRunMode = 'manual',
      trigger: BackgroundSyncTriggerReason | 'manual' = mode === 'manual' ? 'manual' : 'periodic',
    ): StartAutoSyncResponse {
      const isBackground = mode === 'background';

      if (autoSyncMachine.isActive()) {
        if (!isBackground && activeSyncMode === 'background') {
          cancelAutoSync('cancelled', undefined, true);
        } else {
          if (!isBackground) {
            showToast('Auto-sync already in progress', 2000);
          }
          return { ok: false, error: 'Auto-sync already in progress' };
        }
      }
      if (capturingScene) {
        if (!isBackground) {
          showToast('Wait for scene capture to finish before syncing', 2200);
        }
        return { ok: false, error: 'Wait for scene capture to finish before syncing' };
      }
      if (!currentVideo || !tabOverlayEnabled || currentEpisodeId === null || lines.length === 0) {
        const err = 'Attach an episode with subtitles first';
        if (!isBackground) {
          showToast(err, 2200);
        }
        return { ok: false, error: err };
      }

      if (!isBackground) {
        ensureOverlayMounted(currentVideo);
      }
      const playbackCheck = autoSyncMachine.checkPlayback({
        paused: currentVideo.paused,
        ended: currentVideo.ended,
        playbackRate: currentVideo.playbackRate,
      });
      if (!playbackCheck.ok) {
        reportSyncAttempt({
          episodeId: currentEpisodeId,
          atMs: Date.now(),
          mode,
          trigger,
          kind: 'paused',
          detail:
            playbackCheck.reason === 'rate_changed'
              ? 'playback not at 1×'
              : playbackCheck.reason === 'ended'
                ? 'video ended'
                : 'video paused',
        });
        if (!isBackground) {
          showToast(playbackCheck.message, 2800);
        }
        return { ok: false, error: playbackCheck.message };
      }

      const targetEpisodeId = currentEpisodeId;
      const syncSeq = ++autoSyncSeq;
      activeSyncMode = mode;
      const startVideoMs = currentVideo.currentTime * 1000;
      backgroundSyncScheduler.markSyncStarted(
        Date.now(),
        startVideoMs,
        getEffectiveOffsetMs(startVideoMs),
      );
      const handle = startSyncAudioRecording({
        video: currentVideo,
        machine: autoSyncMachine,
        onStateChange: () => {
          if (syncSeq !== autoSyncSeq) return;
          updateSyncStatusIndicator();
        },
      });
      activeSyncHandle = handle;
      updateSyncStatusIndicator();

      const immediateSnap = autoSyncMachine.getState();
      if (immediateSnap.phase === 'aborted') {
        activeSyncHandle = null;
        activeSyncMode = null;
        const reason = immediateSnap.abortReason;
        const msg = immediateSnap.abortMessage ?? 'Could not start auto-sync';
        autoSyncMachine.reset();
        backgroundSyncScheduler.markSyncFinished(Date.now());
        updateSyncStatusIndicator();
        if (reason === 'unavailable') {
          notifyAudioCaptureUnavailable(targetEpisodeId, mode, trigger, msg);
        } else {
          reportSyncAttempt({
            episodeId: targetEpisodeId,
            atMs: Date.now(),
            mode,
            trigger,
            kind: reason === 'paused' ? 'paused' : 'aborted',
            detail: msg,
          });
          if (!isBackground) {
            showToast(msg, 3000);
          }
        }
        return { ok: false, error: msg };
      }

      void (async () => {
        const sample = await handle.promise;
        if (activeSyncHandle === handle) {
          activeSyncHandle = null;
        }
        if (syncSeq !== autoSyncSeq) {
          return;
        }
        if (!sample.ok) {
          activeSyncMode = null;
          autoSyncMachine.reset();
          backgroundSyncScheduler.markSyncFinished(Date.now());
          updateSyncStatusIndicator();
          if (sample.reason === 'unavailable') {
            notifyAudioCaptureUnavailable(targetEpisodeId, mode, trigger, sample.message);
          } else if (sample.reason !== 'episode_changed') {
            reportSyncAttempt({
              episodeId: targetEpisodeId,
              atMs: Date.now(),
              mode,
              trigger,
              kind: sample.reason === 'paused' ? 'paused' : 'aborted',
              detail: sample.message,
            });
            if (!isBackground) {
              showToast(sample.message, 3200);
            }
          }
          return;
        }

        autoSyncMachine.beginUpload();
        updateSyncStatusIndicator();

        let contentBase64: string;
        try {
          contentBase64 = await blobToBase64(sample.blob);
        } catch {
          if (syncSeq !== autoSyncSeq) return;
          activeSyncMode = null;
          autoSyncMachine.reset();
          backgroundSyncScheduler.markSyncFinished(Date.now());
          updateSyncStatusIndicator();
          reportSyncAttempt({
            episodeId: targetEpisodeId,
            atMs: Date.now(),
            mode,
            trigger,
            kind: 'error',
            detail: 'could not encode recorded audio',
          });
          if (!isBackground) {
            showToast('Auto-sync failed: could not encode recorded audio', 3200);
          }
          return;
        }

        if (syncSeq !== autoSyncSeq || currentEpisodeId !== targetEpisodeId) {
          return;
        }

        const res = await api.syncEpisode({
          episodeId: targetEpisodeId,
          filename: sample.filename,
          mimeType: sample.mimeType,
          contentBase64,
          videoStartMs: sample.videoStartMs,
          apply: true,
        });

        if (syncSeq !== autoSyncSeq || currentEpisodeId !== targetEpisodeId) {
          return;
        }

        activeSyncMode = null;
        backgroundSyncScheduler.markSyncFinished(Date.now());

        if (res.ok && res.data) {
          console.info(
            isBackground ? '[Sensei] Background auto-sync result:' : '[Sensei] Auto-sync result:',
            {
              episodeId: targetEpisodeId,
              ...res.data,
            },
          );
          reportSyncAttempt({
            episodeId: targetEpisodeId,
            atMs: Date.now(),
            mode,
            trigger,
            kind: res.data.applied ? 'applied' : 'not_applied',
            method: res.data.method,
            offsetMs: res.data.offset_ms,
            action: res.data.action,
            syncPointAtMs: res.data.at_ms,
            detail: res.data.detail,
          });
        } else {
          reportSyncAttempt({
            episodeId: targetEpisodeId,
            atMs: Date.now(),
            mode,
            trigger,
            kind: 'error',
            detail: res.error ?? 'Request failed',
          });
        }

        if (isBackground) {
          if (res.ok && res.data?.applied) {
            autoSyncMachine.finishSuccess(res.data);
            autoSyncMachine.reset();
            updateSyncStatusIndicator();
            persistOffset.cancel();
            subOffsetMs = res.data.sub_offset_ms;
            syncPoints = normalizeSyncPoints(res.data.sync_points);
            renderedLinesKey = null;
            syncSubtitleFrame();
            const quietToast = formatBackgroundSyncToast(res.data);
            if (quietToast && currentVideo) {
              ensureOverlayMounted(currentVideo);
              showToast(quietToast, 3500);
            }
          } else {
            autoSyncMachine.reset();
            updateSyncStatusIndicator();
          }
          return;
        }

        const outcome = buildSyncOutcomePresentation(res);
        if (outcome.kind === 'applied' && res.data) {
          autoSyncMachine.finishSuccess(res.data);
          autoSyncMachine.reset();
          updateSyncStatusIndicator();
          persistOffset.cancel();
          subOffsetMs = res.data.sub_offset_ms;
          syncPoints = normalizeSyncPoints(res.data.sync_points);
          renderedLinesKey = null;
          syncSubtitleFrame();
          showRichToast({
            title: outcome.title,
            meta: outcome.meta,
            durationMs: 4500,
          });
        } else if (outcome.kind === 'not_applied' && res.data) {
          const atMs = res.data.at_ms;
          autoSyncMachine.finishSuccess(res.data);
          autoSyncMachine.reset();
          updateSyncStatusIndicator();
          showRichToast({
            title: outcome.title,
            hint: outcome.hint,
            meta: outcome.meta,
            actionLabel: outcome.useAnywayLabel,
            durationMs: 15_000,
            onAction: () => applyManualSyncOffset(targetEpisodeId, outcome.offsetMs, atMs),
          });
        } else {
          autoSyncMachine.finishError(res.error ?? 'Unknown error');
          autoSyncMachine.reset();
          updateSyncStatusIndicator();
          showToast(outcome.title, 3600);
        }
      })();

      return { ok: true };
    }

    function pauseVideoOnHover(): void {
      if (capturingScene || isManualSyncRecording()) return;
      if (settings && !settings.pauseOnHover) {
        return;
      }
      if (currentVideo && !currentVideo.paused) {
        currentVideo.pause();
        pausedByHover = true;
      }
    }

    function resumeVideoAfterHover(): void {
      if (capturingScene || explainPanelOpen) return;
      if (currentVideo && pausedByHover) {
        pausedByHover = false;
        void currentVideo.play().catch(() => {
          // Ignore autoplay restriction errors
        });
      }
    }

    function closeHoverPopup(): void {
      hoverIntent.leave();
      cancelHoverClose();
      activePopupToken = null;
      popupEl?.classList.remove('visible');
      resumeVideoAfterHover();
    }

    function cancelHoverClose(): void {
      if (hoverLeaveTimer) {
        clearTimeout(hoverLeaveTimer);
        hoverLeaveTimer = null;
      }
    }

    function scheduleHoverClose(): void {
      cancelHoverClose();
      hoverLeaveTimer = setTimeout(() => {
        activePopupToken = null;
        popupEl?.classList.remove('visible');
        resumeVideoAfterHover();
      }, 180);
    }

    async function handleStatusChange(
      token: TokenOut,
      status: WordStatus,
      line: LineOut | null = activePopupLine,
    ): Promise<void> {
      if (token.word_id === null) {
        showToast(status === 'learning' ? 'Saved for review' : `Marked ${status}`);
        return;
      }
      if (status === 'learning') {
        if (isManualSyncRecording()) {
          showToast('Finish or cancel auto-sync before saving a card');
          return;
        }
        if (activeSyncMode === 'background' && autoSyncMachine.isActive()) {
          cancelAutoSync('cancelled', undefined, true);
        }
        if (capturingScene) {
          showToast('Capture already in progress...');
          return;
        }
        const video = currentVideo;
        const wasPausedByHover = pausedByHover;
        showToast(`Capturing scene for ${token.lemma}...`, 15_000);

        const result = await saveWordWithSceneCapture({
          wordId: token.word_id,
          line,
          captureScreenshot: () =>
            video ? captureVideoScreenshot(video, () => api.captureVisibleTab()) : Promise.resolve(null),
          captureLineMedia: () =>
            video && line
              ? recordLineMedia(video, line, getEffectiveOffsetMs(video.currentTime * 1000), {
                  onStart: () => {
                    capturingScene = true;
                    skipAutoPauseOnce = true;
                    syncWatchHeartbeat();
                  },
                  onEnd: () => {
                    capturingScene = false;
                    // Don't double-pause if user already left popup while recording
                    if (wasPausedByHover && !activePopupToken && video.paused) {
                      pausedByHover = false;
                      void video.play().catch(() => {});
                    }
                    syncWatchHeartbeat();
                  },
                })
              : Promise.resolve({ audio: null, clip: null }),
          uploader: {
            uploadMedia: (m) => api.uploadMedia(m),
            createCard: (payload) => api.createCard(payload),
          },
        });

        if (result.cardRes.ok) {
          localWordStatusOverrides.set(token.word_id, 'learning');
          lines = updateWordStatusInLines(lines, token.word_id, 'learning');
          renderedLinesKey = null;
          syncSubtitleFrame();
          const title =
            result.cardRes.data?.created === false
              ? `Updated ✓ ${token.lemma}`
              : `Saved ✓ ${token.lemma}`;
          let detail =
            result.capturedKinds.length > 0
              ? `Attached: ${result.capturedKinds.join(', ')}`
              : 'Saved card to review queue';

          if (settings?.ankiConnectEnabled && result.cardRes.data?.id) {
            const ankiRes = await api.pushCardToAnki(result.cardRes.data.id);
            if (ankiRes.status === 'pushed') {
              detail += ' · Pushed to Anki';
            } else if (ankiRes.status === 'duplicate') {
              detail += ' · Already in Anki';
            } else if (ankiRes.status === 'queued') {
              detail += ' · Queued for Anki (offline)';
            }
          }

          showSavedToast(title, detail, result.thumbnailDataUrl);
        } else {
          showToast(`Error: ${result.cardRes.error ?? 'Failed to save card'}`);
        }
        return;
      }
      const res = await api.setWordStatus(token.word_id, status);
      if (res.ok) {
        localWordStatusOverrides.set(token.word_id, status);
        lines = updateWordStatusInLines(lines, token.word_id, status);
        renderedLinesKey = null;
        syncSubtitleFrame();
        showToast(
          status === 'known'
            ? `Known: ${token.lemma}`
            : status === 'ignored'
              ? `Ignored: ${token.lemma}`
              : `Saved: ${token.lemma}`,
        );
      } else {
        showToast(`Error: ${res.error ?? 'Failed to update word'}`);
      }
    }

    async function openHoverPopup(token: TokenOut, line: LineOut | null = null): Promise<void> {
      if (!popupEl || !settings) return;
      cancelHoverClose();
      activePopupToken = token;
      activePopupLine = line;
      pauseVideoOnHover();

      popupEl.innerHTML = '';
      popupEl.classList.add('visible');
      if (overlayRootEl && subShellEl) {
        const root = overlayRootEl;
        popupEl.style.left = '50%';
        popupEl.style.transform = 'translateX(-50%)';
        const rootRect = root.getBoundingClientRect();
        const shellRect = subShellEl.getBoundingClientRect();
        const popupRect = popupEl.getBoundingClientRect();
        if (rootRect.width > 0 && popupRect.width > 0) {
          const desiredLeft =
            shellRect.left - rootRect.left + shellRect.width / 2 - popupRect.width / 2;
          const maxLeft = Math.max(8, rootRect.width - popupRect.width - 8);
          const clampedLeft = clampNumber(desiredLeft, 8, maxLeft);
          popupEl.style.left = `${Math.round(clampedLeft - (shellRect.left - rootRect.left))}px`;
          popupEl.style.transform = 'none';
        }
      }

      const header = document.createElement('div');
      header.className = 'sensei-popup-header';

      const titleWrap = document.createElement('div');
      const lemmaSpan = document.createElement('span');
      lemmaSpan.className = 'sensei-popup-lemma';
      lemmaSpan.textContent = token.lemma;
      titleWrap.appendChild(lemmaSpan);

      if (token.lemma_reading && token.lemma_reading !== token.lemma) {
        const readingSpan = document.createElement('span');
        readingSpan.className = 'sensei-popup-reading';
        readingSpan.textContent = token.lemma_reading;
        titleWrap.appendChild(readingSpan);
      }

      const posSpan = document.createElement('span');
      posSpan.className = 'sensei-popup-pos';
      posSpan.textContent = token.is_proper_noun ? `${token.pos} · Name` : token.pos;

      header.appendChild(titleWrap);
      header.appendChild(posSpan);
      popupEl.appendChild(header);

      const glossList = document.createElement('ol');
      glossList.className = 'sensei-popup-glosses';
      const loadingItem = document.createElement('li');
      loadingItem.textContent = 'Looking up...';
      glossList.appendChild(loadingItem);
      popupEl.appendChild(glossList);

      const actions = document.createElement('div');
      actions.className = 'sensei-popup-actions';

      const knownBtn = document.createElement('button');
      knownBtn.type = 'button';
      knownBtn.className = 'known';
      knownBtn.textContent = 'Known (K)';
      knownBtn.addEventListener('click', () => void handleStatusChange(token, 'known'));

      const ignoreBtn = document.createElement('button');
      ignoreBtn.type = 'button';
      ignoreBtn.textContent = 'Ignore (I)';
      ignoreBtn.addEventListener('click', () => void handleStatusChange(token, 'ignored'));

      const saveBtn = document.createElement('button');
      saveBtn.type = 'button';
      saveBtn.className = 'save';
      saveBtn.textContent = 'Save (S)';
      saveBtn.addEventListener('click', () => void handleStatusChange(token, 'learning'));

      actions.appendChild(knownBtn);
      actions.appendChild(ignoreBtn);
      actions.appendChild(saveBtn);
      popupEl.appendChild(actions);

      const cacheKey = `${token.word_id ?? ''}:${token.lemma}:${token.lemma_reading}`;
      let lookup = lookupCache.get(cacheKey);
      if (!lookup) {
        const res = await api.lookupDictionary(
          token.lemma,
          token.lemma_reading,
          3,
          token.word_id,
        );
        if (res.ok && res.data) {
          lookup = res.data;
          lookupCache.set(cacheKey, lookup);
        } else {
          glossList.innerHTML = '';
          const errLi = document.createElement('li');
          errLi.textContent = res.error ?? 'Dictionary unavailable';
          glossList.appendChild(errLi);
          return;
        }
      }

      glossList.innerHTML = '';
      const topEntry = lookup.entries[0];
      if (!topEntry) {
        const emptyLi = document.createElement('li');
        emptyLi.textContent = 'No dictionary entry found';
        glossList.appendChild(emptyLi);
        return;
      }

      const { senses } = selectSensesForLanguage(topEntry, settings.glossLang);
      if (senses.length === 0) {
        const emptyLi = document.createElement('li');
        emptyLi.textContent = 'No glosses available';
        glossList.appendChild(emptyLi);
        return;
      }

      for (const sense of senses.slice(0, 4)) {
        const li = document.createElement('li');
        li.textContent = sense.glosses.join('; ');
        glossList.appendChild(li);
      }
    }

    function renderLines(activeLines: readonly LineOut[]): void {
      if (!subBoxEl || !settings) return;
      if (activeLines.length === 0) {
        subBoxEl.innerHTML = '';
        subShellEl?.classList.add('empty');
        renderedLinesKey = '';
        return;
      }

      subBoxEl.innerHTML = '';
      subShellEl?.classList.remove('empty');
      renderedLinesKey = formatActiveLinesKey(activeLines);

      for (const line of activeLines) {
        const lineContainer = document.createElement('div');
        lineContainer.className = 'sensei-line-item';

        const highlightedIndices = rankHighlightedTokenIndices(
          line.tokens,
          settings.highlightLimit,
        );

        const jpLine = document.createElement('div');
        jpLine.className = 'sensei-jp-line';

        line.tokens.forEach((token, idx) => {
          const span = document.createElement('span');
          const classes = ['sensei-token'];
          if (token.is_proper_noun) {
            classes.push('proper-noun');
          } else if (token.is_content) {
            classes.push('content');
          }
          if (highlightedIndices.has(idx)) {
            classes.push('highlighted');
          } else if (!token.is_proper_noun && token.status === 'learning') {
            classes.push('learning');
          }
          span.className = classes.join(' ');

          const segments = renderTokenSegments(token);
          for (const seg of segments) {
            if (seg.ruby) {
              const ruby = document.createElement('ruby');
              ruby.appendChild(document.createTextNode(seg.text));
              const rt = document.createElement('rt');
              rt.textContent = seg.ruby;
              ruby.appendChild(rt);
              span.appendChild(ruby);
            } else {
              span.appendChild(document.createTextNode(seg.text));
            }
          }

          if (isLookupableToken(token)) {
            span.addEventListener('mouseenter', (ev) => {
              if (activeDragState) return;
              cancelHoverClose();
              hoverIntent.enter({ token, line }, ev.shiftKey, (target) => {
                if (activeDragState) return;
                void openHoverPopup(target.token, target.line);
              });
            });
            span.addEventListener('mouseleave', () => {
              hoverIntent.leave();
            });
          }

          jpLine.appendChild(span);
        });

        if (llmStatus?.configured) {
          const explainBtn = document.createElement('button');
          explainBtn.type = 'button';
          explainBtn.className = 'sensei-line-explain-btn';
          explainBtn.textContent = 'Explain';
          explainBtn.title = 'Explain this line (LLM grammar note)';
          explainBtn.addEventListener('click', (ev) => {
            ev.stopPropagation();
            void openExplainPanel(line, false);
          });
          jpLine.appendChild(explainBtn);
        }

        lineContainer.appendChild(jpLine);

        if (settings.romaji) {
          const romajiText = getLineRomaji(line);
          if (romajiText) {
            const romajiDiv = document.createElement('div');
            romajiDiv.className = 'sensei-romaji-line';
            romajiDiv.textContent = romajiText;
            lineContainer.appendChild(romajiDiv);
          }
        }

        const translation = resolveOverlayTranslation(
          line,
          settings.translationMode,
          revealedTranslationLineIds,
          settings.glossLang,
        );
        if (translation) {
          const transDiv = document.createElement('div');
          transDiv.className = 'sensei-translation-line';
          transDiv.textContent = translation.text;
          lineContainer.appendChild(transDiv);
        }

        subBoxEl.appendChild(lineContainer);
      }
      applyOverlayPlacement();
    }

    function restoreSlowReplayIfNeeded(videoMs: number, force = false): void {
      if (!currentVideo || !slowReplayState) return;
      if (force || shouldRestorePlaybackRate(slowReplayState, videoMs)) {
        const rate = slowReplayState.originalRate;
        slowReplayState = null;
        currentVideo.playbackRate = rate;
      }
    }

    function replayCurrentOrLastLine(slow: boolean): void {
      if (!currentVideo || lines.length === 0) return;
      const videoMs = currentVideo.currentTime * 1000;
      const effectiveOffsetMs = getEffectiveOffsetMs(videoMs);
      const target = findLineToReplay(lines, videoMs, effectiveOffsetMs);
      if (!target) {
        showToast('No line to replay');
        return;
      }

      if (slow) {
        const originalRate = slowReplayState?.originalRate ?? currentVideo.playbackRate;
        slowReplayState = createSlowReplayState(target, effectiveOffsetMs, originalRate);
        currentVideo.playbackRate = SLOW_REPLAY_RATE;
        showToast(`Slow replay (${SLOW_REPLAY_RATE}×)`);
      } else {
        restoreSlowReplayIfNeeded(videoMs, true);
        showToast('Replay line');
      }

      skipAutoPauseOnce = true;
      currentVideo.currentTime = computeReplaySeekSeconds(target, effectiveOffsetMs);
      pausedByHover = false;
      void currentVideo.play().catch(() => {
        // Ignore autoplay restrictions
      });
    }

    async function ensureLlmStatus(force = false): Promise<LLMStatus | null> {
      if (llmStatusChecked && !force) {
        return llmStatus;
      }
      const prevConfigured = llmStatus?.configured ?? false;
      const res = await api.getLlmStatus();
      llmStatusChecked = true;
      llmStatus = res.ok && res.data ? res.data : null;
      if ((llmStatus?.configured ?? false) !== prevConfigured) {
        renderedLinesKey = null;
        syncSubtitleFrame();
      }
      return llmStatus;
    }

    function closeExplainPanel(): void {
      if (!explainPanelOpen) return;
      explainPanelOpen = false;
      explainRequestSeq += 1;
      explainPanelEl?.classList.remove('visible');
      if (currentVideo && pausedByExplain) {
        pausedByExplain = false;
        void currentVideo.play().catch(() => {
          // Ignore autoplay restrictions
        });
      }
    }

    async function openExplainPanel(line: LineOut, refresh = false): Promise<void> {
      if (!currentVideo || !settings) return;
      ensureOverlayMounted(currentVideo);
      if (!explainPanelEl) return;

      const status = await ensureLlmStatus();
      if (!status?.configured) {
        showToast('LLM not configured — set up a model on the server', 2600);
        return;
      }

      // Transfer pause ownership if hover popup already paused the video
      if (activePopupToken) {
        if (pausedByHover) {
          pausedByExplain = true;
          pausedByHover = false;
        }
        hoverIntent.leave();
        cancelHoverClose();
        activePopupToken = null;
        popupEl?.classList.remove('visible');
      } else if (!explainPanelOpen && !currentVideo.paused) {
        currentVideo.pause();
        pausedByExplain = true;
      }

      explainPanelOpen = true;
      const lang: LlmLang = glossLangToLlmLang(settings.glossLang);
      const cacheKey = `${line.id}:${lang}`;
      const seq = ++explainRequestSeq;

      explainPanelEl.innerHTML = '';
      explainPanelEl.classList.add('visible');

      const header = document.createElement('div');
      header.className = 'sensei-explain-header';

      const titleWrap = document.createElement('div');
      titleWrap.style.minWidth = '0';
      const titleEl = document.createElement('div');
      titleEl.className = 'sensei-explain-title';
      titleEl.textContent = `Explain Line (${lang.toUpperCase()})`;
      const jpEl = document.createElement('div');
      jpEl.className = 'sensei-explain-jp';
      jpEl.textContent = line.text;
      titleWrap.append(titleEl, jpEl);

      const actions = document.createElement('div');
      actions.className = 'sensei-explain-actions';
      const refreshBtn = document.createElement('button');
      refreshBtn.type = 'button';
      refreshBtn.className = 'sensei-explain-btn';
      refreshBtn.textContent = 'Regenerate';
      refreshBtn.addEventListener('click', () => void openExplainPanel(line, true));

      const closeBtn = document.createElement('button');
      closeBtn.type = 'button';
      closeBtn.className = 'sensei-explain-btn';
      closeBtn.textContent = 'Close (Esc)';
      closeBtn.addEventListener('click', closeExplainPanel);

      actions.append(refreshBtn, closeBtn);
      header.append(titleWrap, actions);

      const body = document.createElement('div');
      body.className = 'sensei-explain-body';
      const footer = document.createElement('div');
      footer.className = 'sensei-explain-footer';

      explainPanelEl.append(header, body, footer);

      function renderExplanation(explanation: LineExplanation): void {
        body.innerHTML = '';
        body.appendChild(renderMarkdownToFragment(document, explanation.text));
        footer.textContent = `Model: ${explanation.model} · ${explanation.cached ? 'Cached' : 'Fresh'}`;
      }

      const cached = !refresh ? explainCache.get(cacheKey) : undefined;
      if (cached) {
        renderExplanation(cached);
        return;
      }

      const loading = document.createElement('div');
      loading.className = 'sensei-explain-loading';
      const spinner = document.createElement('div');
      spinner.className = 'sensei-spinner';
      const msgWrap = document.createElement('div');
      const msgTitle = document.createElement('div');
      msgTitle.style.fontWeight = '600';
      msgTitle.style.color = '#c7d2fe';
      msgTitle.textContent = 'Explaining this line…';
      const msgHint = document.createElement('div');
      msgHint.style.fontSize = '11px';
      msgHint.style.color = '#94a3b8';
      msgHint.style.marginTop = '2px';
      msgHint.textContent = 'Uncached calls can take 10–60 s on a small local model.';
      msgWrap.append(msgTitle, msgHint);
      loading.append(spinner, msgWrap);
      body.appendChild(loading);
      footer.textContent = 'Video paused while open · Press Esc to close';

      const res = await api.explainLine(line.id, lang, refresh);
      if (seq !== explainRequestSeq || !explainPanelOpen) {
        return;
      }
      if (res.ok && res.data) {
        explainCache.set(cacheKey, res.data);
        renderExplanation(res.data);
      } else {
        body.innerHTML = '';
        const errEl = document.createElement('div');
        errEl.style.color = '#fca5a5';
        errEl.style.marginBottom = '8px';
        errEl.textContent = res.error ?? 'Failed to explain line.';
        const retryBtn = document.createElement('button');
        retryBtn.type = 'button';
        retryBtn.className = 'sensei-explain-btn';
        retryBtn.textContent = 'Retry';
        retryBtn.addEventListener('click', () => void openExplainPanel(line, false));
        body.append(errEl, retryBtn);
        footer.textContent = 'Press Esc to close';
      }
    }

    function revealTranslationForCurrentLine(): void {
      if (!currentVideo || !settings || lines.length === 0) return;
      if (settings.translationMode !== 'off') {
        showToast(`Translations are already ON (${settings.translationMode.toUpperCase()})`);
        return;
      }
      const videoMs = currentVideo.currentTime * 1000;
      const effectiveOffsetMs = getEffectiveOffsetMs(videoMs);
      const active = findActiveLines(lines, videoMs, effectiveOffsetMs);
      const targets =
        active.length > 0
          ? active
          : ([findLineForAction(lines, videoMs, effectiveOffsetMs)].filter(Boolean) as LineOut[]);
      if (targets.length === 0) {
        showToast('No subtitle line to translate');
        return;
      }
      const anyTranslated = targets.some(
        (l) => Boolean(l.translation_en?.trim()) || Boolean(l.translation_de?.trim()),
      );
      if (!anyTranslated) {
        showToast(
          llmStatusChecked && !llmStatus?.configured
            ? 'No translation available — set up a model on the server'
            : llmStatusChecked && llmStatus?.configured && !llmStatus.reachable
              ? 'No translation yet — laptop offline, translations will continue later'
              : 'No translation for this line yet — translating in background',
          2400,
        );
        return;
      }
      const allRevealed = targets.every((l) => revealedTranslationLineIds.has(l.id));
      for (const l of targets) {
        if (allRevealed) {
          revealedTranslationLineIds.delete(l.id);
        } else {
          revealedTranslationLineIds.add(l.id);
        }
      }
      renderedLinesKey = null;
      syncSubtitleFrame();
    }

    function closeMissedWordsPanel(): void {
      missedPanelSeq += 1;
      missedPanelEl?.classList.remove('visible');
    }

    async function openMissedWordsPanel(episodeId: number): Promise<void> {
      if (!currentVideo || !settings) return;
      ensureOverlayMounted(currentVideo);
      if (!missedPanelEl) return;

      const seq = ++missedPanelSeq;
      missedPromptedEpisodeId = episodeId;
      missedPanelEl.innerHTML = '';
      missedPanelEl.classList.add('visible');

      const header = document.createElement('div');
      header.className = 'sensei-missed-header';
      const title = document.createElement('div');
      title.className = 'sensei-missed-title';
      title.textContent = 'Words You Missed (Top Useful)';
      const closeBtn = document.createElement('button');
      closeBtn.type = 'button';
      closeBtn.className = 'sensei-missed-close';
      closeBtn.textContent = 'Close';
      closeBtn.addEventListener('click', closeMissedWordsPanel);
      header.appendChild(title);
      header.appendChild(closeBtn);
      missedPanelEl.appendChild(header);

      const statusLine = document.createElement('div');
      statusLine.style.fontSize = '12px';
      statusLine.style.color = '#94a3b8';
      statusLine.textContent = 'Loading ranked unknown words…';
      missedPanelEl.appendChild(statusLine);

      const res = await api.getEpisodeMissedWords(episodeId, 25, false);
      if (
        seq !== missedPanelSeq ||
        episodeId !== currentEpisodeId ||
        !missedPanelEl.classList.contains('visible')
      ) {
        return;
      }
      if (!res.ok || !res.data) {
        statusLine.textContent = res.error ?? 'Could not load missed words.';
        return;
      }

      let items: MissedWord[] = res.data;
      if (items.length === 0) {
        statusLine.textContent = 'Nice! No unknown words left in this episode.';
        return;
      }

      const selectedIds = new Set<number>(items.slice(0, 5).map((i) => i.word.id));
      const listEl = document.createElement('div');
      listEl.className = 'sensei-missed-list';
      const selectBar = document.createElement('div');
      selectBar.className = 'sensei-missed-bar';
      const actionBar = document.createElement('div');
      actionBar.className = 'sensei-missed-bar';

      const top5Btn = document.createElement('button');
      top5Btn.type = 'button';
      top5Btn.textContent = 'Top 5';
      const allBtn = document.createElement('button');
      allBtn.type = 'button';
      allBtn.textContent = 'All';
      const clearBtn = document.createElement('button');
      clearBtn.type = 'button';
      clearBtn.textContent = 'Clear';
      selectBar.append(top5Btn, allBtn, clearBtn);

      const saveCardsBtn = document.createElement('button');
      saveCardsBtn.type = 'button';
      saveCardsBtn.className = 'primary';
      const markKnownBtn = document.createElement('button');
      markKnownBtn.type = 'button';
      markKnownBtn.className = 'known';
      const ignoreBtn = document.createElement('button');
      ignoreBtn.type = 'button';
      actionBar.append(saveCardsBtn, markKnownBtn, ignoreBtn);

      missedPanelEl.append(selectBar, listEl, actionBar);

      function updateButtons(): void {
        const count = selectedIds.size;
        saveCardsBtn.textContent = `Save Cards (${count})`;
        markKnownBtn.textContent = `Mark Known (${count})`;
        ignoreBtn.textContent = `Ignore (${count})`;
        saveCardsBtn.disabled = count === 0;
        markKnownBtn.disabled = count === 0;
        ignoreBtn.disabled = count === 0;
        statusLine.textContent = `${items.length} ranked unknown words · ${count} selected`;
      }

      function renderRows(): void {
        listEl.innerHTML = '';
        const lang = settings?.glossLang ?? 'eng';
        for (const item of items) {
          const row = document.createElement('label');
          row.className = 'sensei-missed-row';

          const cb = document.createElement('input');
          cb.type = 'checkbox';
          cb.checked = selectedIds.has(item.word.id);
          cb.addEventListener('change', () => {
            if (cb.checked) selectedIds.add(item.word.id);
            else selectedIds.delete(item.word.id);
            updateButtons();
          });

          const body = document.createElement('div');
          body.style.minWidth = '0';
          const top = document.createElement('div');
          const wordSpan = document.createElement('span');
          wordSpan.className = 'sensei-missed-word';
          wordSpan.textContent = item.word.lemma;
          top.appendChild(wordSpan);
          if (item.word.reading && item.word.reading !== item.word.lemma) {
            const readSpan = document.createElement('span');
            readSpan.className = 'sensei-missed-reading';
            readSpan.textContent = item.word.reading;
            top.appendChild(readSpan);
          }
          const metaSpan = document.createElement('span');
          metaSpan.className = 'sensei-missed-meta';
          metaSpan.textContent = `×${item.word.occurrences ?? 1} ep · ×${item.anime_occurrences} anime`;
          top.appendChild(metaSpan);
          body.appendChild(top);

          const gloss = pickMissedGloss(item, lang);
          if (gloss) {
            const glossEl = document.createElement('div');
            glossEl.className = 'sensei-missed-gloss';
            glossEl.textContent = gloss;
            body.appendChild(glossEl);
          }
          if (item.example) {
            const exEl = document.createElement('div');
            exEl.className = 'sensei-missed-example';
            exEl.textContent = `[${formatMissedTimestamp(item.example.start_ms)}] ${item.example.text}`;
            body.appendChild(exEl);
          }

          row.append(cb, body);
          listEl.appendChild(row);
        }
        updateButtons();
      }

      top5Btn.addEventListener('click', () => {
        selectedIds.clear();
        for (const item of items.slice(0, 5)) selectedIds.add(item.word.id);
        renderRows();
      });
      allBtn.addEventListener('click', () => {
        selectedIds.clear();
        for (const item of items) selectedIds.add(item.word.id);
        renderRows();
      });
      clearBtn.addEventListener('click', () => {
        selectedIds.clear();
        renderRows();
      });

      async function applyBulkStatus(status: WordStatus): Promise<void> {
        const ids = Array.from(selectedIds);
        if (ids.length === 0) return;
        saveCardsBtn.disabled = markKnownBtn.disabled = ignoreBtn.disabled = true;
        const bulkRes = await api.bulkWordStatus(ids, status);
        if (seq !== missedPanelSeq || episodeId !== currentEpisodeId) return;
        if (bulkRes.ok) {
          for (const id of ids) {
            localWordStatusOverrides.set(id, status);
          }
          lines = updateWordStatusesInLines(lines, ids, status);
          renderedLinesKey = null;
          syncSubtitleFrame();
          items = items.filter((i) => !selectedIds.has(i.word.id));
          selectedIds.clear();
          showToast(`Marked ${bulkRes.data?.updated ?? ids.length} words ${status}`);
          renderRows();
        } else {
          statusLine.textContent = bulkRes.error ?? 'Bulk update failed';
          updateButtons();
        }
      }

      saveCardsBtn.addEventListener('click', async () => {
        const chosen = items.filter((i) => selectedIds.has(i.word.id));
        if (chosen.length === 0) return;
        saveCardsBtn.disabled = markKnownBtn.disabled = ignoreBtn.disabled = true;
        statusLine.textContent = `Saving ${chosen.length} cards…`;
        const saveRes = await bulkSaveMissedWords(chosen, async (payload) => {
          const created = await api.createCard(payload);
          if (created.ok && created.data?.id && settings?.ankiConnectEnabled) {
            void api.pushCardToAnki(created.data.id);
          }
          return created;
        });
        if (seq !== missedPanelSeq || episodeId !== currentEpisodeId) return;
        for (const id of saveRes.savedWordIds) {
          localWordStatusOverrides.set(id, 'learning');
        }
        lines = updateWordStatusesInLines(lines, saveRes.savedWordIds, 'learning');
        renderedLinesKey = null;
        syncSubtitleFrame();
        const savedSet = new Set(saveRes.savedWordIds);
        items = items.filter((i) => !savedSet.has(i.word.id));
        selectedIds.clear();
        showToast(
          `Saved ${saveRes.saved} new card${saveRes.saved === 1 ? '' : 's'}${saveRes.existing ? ` (${saveRes.existing} existing)` : ''}`,
        );
        renderRows();
      });

      markKnownBtn.addEventListener('click', () => void applyBulkStatus('known'));
      ignoreBtn.addEventListener('click', () => void applyBulkStatus('ignored'));

      renderRows();
    }

    function checkAutoOpenMissedPanel(ended = false): void {
      if (!currentVideo || !currentEpisodeId) return;
      if (
        shouldPromptMissedWordsPanel({
          currentTimeSec: currentVideo.currentTime,
          durationSec: currentVideo.duration,
          ended,
          alreadyPrompted: missedPromptedEpisodeId === currentEpisodeId,
          overlayEnabled: tabOverlayEnabled,
          episodeId: currentEpisodeId,
        })
      ) {
        void openMissedWordsPanel(currentEpisodeId);
      }
    }

    function syncSubtitleFrame(): void {
      if (!currentVideo || !tabOverlayEnabled || !currentEpisodeId || lines.length === 0) {
        if (renderedLinesKey !== null && renderedLinesKey !== '') {
          renderLines([]);
        }
        prevActiveLineIds = [];
        return;
      }
      if (
        !hostEl ||
        hostEl.parentElement !== resolveOverlayMountTarget(document, currentVideo)
      ) {
        ensureOverlayMounted(currentVideo);
      }
      const videoMs = currentVideo.currentTime * 1000;
      restoreSlowReplayIfNeeded(videoMs);

      const effectiveOffsetMs = getEffectiveOffsetMs(videoMs);
      const active = findActiveLines(lines, videoMs, effectiveOffsetMs);
      const activeIds = active.map((l) => l.id);

      if (
        !capturingScene &&
        !isManualSyncRecording() &&
        !currentVideo.paused &&
        !skipAutoPauseOnce &&
        shouldAutoPauseAfterLine(
          prevActiveLineIds,
          activeIds,
          Boolean(settings?.autoPauseEachLine),
        )
      ) {
        currentVideo.pause();
        showToast('Paused at end of line (study mode)');
      }
      skipAutoPauseOnce = false;
      prevActiveLineIds = activeIds;

      const nextKey = formatActiveLinesKey(active);
      if (nextKey !== renderedLinesKey) {
        if (revealedTranslationLineIds.size > 0) {
          const activeSet = new Set(activeIds);
          for (const id of Array.from(revealedTranslationLineIds)) {
            if (!activeSet.has(id)) {
              revealedTranslationLineIds.delete(id);
            }
          }
        }
        renderLines(active);
      }
      checkAutoOpenMissedPanel(false);
    }

    function stopFrameLoop(): void {
      if (frameCallbackId === null) return;
      const v = currentVideo as (HTMLVideoElement & {
        cancelVideoFrameCallback?: (id: number) => void;
      }) | null;
      if (frameLoopMode === 'rvfc' && v?.cancelVideoFrameCallback) {
        v.cancelVideoFrameCallback(frameCallbackId);
      } else {
        window.cancelAnimationFrame(frameCallbackId);
      }
      frameCallbackId = null;
      frameLoopMode = null;
    }

    function startFrameLoop(): void {
      stopFrameLoop();
      if (!currentVideo || currentVideo.paused || currentVideo.ended) {
        return;
      }
      const v = currentVideo as HTMLVideoElement & {
        requestVideoFrameCallback?: (cb: () => void) => number;
      };
      if (typeof v.requestVideoFrameCallback === 'function') {
        frameLoopMode = 'rvfc';
        const tick = () => {
          frameCallbackId = null;
          syncSubtitleFrame();
          if (currentVideo && !currentVideo.paused && !currentVideo.ended) {
            frameCallbackId = v.requestVideoFrameCallback!(tick);
          }
        };
        frameCallbackId = v.requestVideoFrameCallback(tick);
      } else {
        frameLoopMode = 'raf';
        const tick = () => {
          frameCallbackId = null;
          syncSubtitleFrame();
          if (currentVideo && !currentVideo.paused && !currentVideo.ended) {
            frameCallbackId = window.requestAnimationFrame(tick);
          }
        };
        frameCallbackId = window.requestAnimationFrame(tick);
      }
    }

    function resetTranslationRefreshState(): void {
      translationPollSeq += 1;
      translationPollInFlight = false;
      translationPollComplete = false;
      lastTranslationPollAtMs = null;
    }

    function tickTranslationRefresh(nowMs = Date.now()): void {
      if (!currentVideo || currentEpisodeId === null) return;
      const isPlaying =
        !currentVideo.paused && !currentVideo.ended && currentVideo.readyState >= 2;
      const tabVisible = document.visibilityState !== 'hidden';
      const currentTranslatedCount = countTranslatedLines(lines);

      if (
        !shouldPollTranslationProgress({
          episodeId: currentEpisodeId,
          overlayEnabled: tabOverlayEnabled,
          totalLines: lines.length,
          translatedLines: currentTranslatedCount,
          complete: translationPollComplete,
          isPlaying,
          tabVisible,
          inFlight: translationPollInFlight,
          nowMs,
          lastPollAtMs: lastTranslationPollAtMs,
        })
      ) {
        return;
      }

      const targetId = currentEpisodeId;
      const pollSeq = ++translationPollSeq;
      translationPollInFlight = true;
      lastTranslationPollAtMs = nowMs;

      void (async () => {
        try {
          const jobRes = await api.getTranslationJob(targetId);
          if (pollSeq !== translationPollSeq || currentEpisodeId !== targetId) {
            return;
          }
          if (!jobRes.ok || !jobRes.data) {
            return;
          }
          const job = jobRes.data;
          if (isTranslationJobComplete(job)) {
            translationPollComplete = true;
          }
          const prevTranslated = countTranslatedLines(lines);
          if (!shouldRefreshTranslations(prevTranslated, job)) {
            return;
          }
          const linesRes = await api.getEpisodeLines(targetId);
          if (pollSeq !== translationPollSeq || currentEpisodeId !== targetId) {
            return;
          }
          if (linesRes.ok && linesRes.data) {
            lines = applyWordStatusOverrides(linesRes.data, localWordStatusOverrides);
            if (lines.length > 0 && countTranslatedLines(lines) >= lines.length) {
              translationPollComplete = true;
            }
            renderedLinesKey = null;
            syncSubtitleFrame();
          }
        } finally {
          if (pollSeq === translationPollSeq) {
            translationPollInFlight = false;
          }
        }
      })();
    }

    async function maybeLoadTranscript(): Promise<void> {
      const shouldLoad = shouldLoadTranscriptForFrame({
        hasQualifyingVideo: currentVideo !== null,
        tabEnabled: tabOverlayEnabled,
        episodeId: currentEpisodeId,
      });

      if (!shouldLoad || currentEpisodeId === null) {
        lines = [];
        subOffsetMs = 0;
        syncPoints = [];
        loadedEpisodeId = null;
        renderedLinesKey = null;
        localWordStatusOverrides.clear();
        resetTranslationRefreshState();
        renderLines([]);
        syncOverlayControlsVisibility();
        return;
      }

      if (loadedEpisodeId === currentEpisodeId && lines.length > 0) {
        renderedLinesKey = null;
        syncOverlayControlsVisibility();
        syncSubtitleFrame();
        return;
      }

      const targetId = currentEpisodeId;
      loadedEpisodeId = targetId;
      renderedLinesKey = null;
      localWordStatusOverrides.clear();
      resetTranslationRefreshState();

      const [epRes, linesRes] = await Promise.all([
        api.getEpisode(targetId),
        api.getEpisodeLines(targetId),
      ]);
      if (currentEpisodeId !== targetId) {
        return;
      }
      if (epRes.ok && epRes.data) {
        subOffsetMs = epRes.data.sub_offset_ms;
        syncPoints = normalizeSyncPoints(epRes.data.sync_points);
      } else {
        subOffsetMs = 0;
        syncPoints = [];
      }
      if (linesRes.ok && linesRes.data) {
        lines = applyWordStatusOverrides(linesRes.data, localWordStatusOverrides);
        translationPollComplete =
          lines.length === 0 || countTranslatedLines(lines) >= lines.length;
        lastTranslationPollAtMs = Date.now();
        backgroundSyncScheduler.setOpeningGap(findOpeningGap(lines));
      }
      if (currentVideo) {
        backgroundSyncScheduler.observeVideoPosition(currentVideo.currentTime * 1000, Date.now());
      }
      void ensureLlmStatus();
      syncOverlayControlsVisibility();
      syncSubtitleFrame();
      startFrameLoop();
    }

    function dispatchWatchHeartbeat(payload: WatchIn | null): void {
      if (!payload) return;
      // Fire-and-forget through the background worker; silently drop offline errors (#65).
      void api.sendWatchHeartbeat(payload).catch(() => {});
    }

    function getWatchSnapshot(): WatchPlaybackSnapshot {
      const video = currentVideo;
      const isPlaying = Boolean(video && !video.paused && !video.ended && video.readyState >= 2);
      const isAudible = Boolean(video && !video.muted && video.volume > 0);
      const tabVisible = document.visibilityState !== 'hidden';
      return {
        episodeId: currentEpisodeId,
        overlayEnabled: tabOverlayEnabled,
        isPlaying,
        isBuffering: isVideoBuffering,
        isCapturing: capturingScene,
        tabVisible,
        isAudible,
      };
    }

    function syncWatchHeartbeat(nowMs = Date.now()): void {
      dispatchWatchHeartbeat(watchHeartbeat.update(getWatchSnapshot(), nowMs));
    }

    function flushWatchHeartbeat(nowMs = Date.now(), resetRemainder = false): void {
      dispatchWatchHeartbeat(watchHeartbeat.flush(nowMs, resetRemainder));
    }

    function handleVideoPlay(): void {
      isVideoBuffering = false;
      if (currentVideo) {
        backgroundSyncScheduler.observeVideoPosition(currentVideo.currentTime * 1000, Date.now());
      }
      startFrameLoop();
      syncWatchHeartbeat();
    }

    function handleVideoPause(): void {
      isVideoBuffering = false;
      stopFrameLoop();
      syncWatchHeartbeat();
    }

    function handleVideoEnded(): void {
      handleVideoPause();
      checkAutoOpenMissedPanel(true);
    }

    function handleVideoBuffering(): void {
      isVideoBuffering = true;
      syncWatchHeartbeat();
    }

    function handleVideoVolumeChange(): void {
      syncWatchHeartbeat();
    }

    function handleVideoSeeked(): void {
      syncSubtitleFrame();
      if (currentVideo) {
        backgroundSyncScheduler.onSeeked(currentVideo.currentTime * 1000, Date.now(), {
          isCapturing: capturingScene,
        });
      }
    }

    function tickBackgroundAutoSync(nowMs = Date.now()): void {
      if (!currentVideo || !settings) return;
      const videoMs = currentVideo.currentTime * 1000;
      const trigger = backgroundSyncScheduler.tick({
        nowMs,
        videoMs,
        effectiveOffsetMs: getEffectiveOffsetMs(videoMs),
        episodeId: currentEpisodeId,
        overlayEnabled: tabOverlayEnabled && lines.length > 0,
        isPlaying: !currentVideo.paused && !currentVideo.ended && currentVideo.readyState >= 2,
        isSeeking: currentVideo.seeking,
        playbackRate: currentVideo.playbackRate,
        isBuffering: isVideoBuffering,
        isCapturing: capturingScene,
        isSyncActive: autoSyncMachine.isActive(),
        autoPauseEachLine: settings.autoPauseEachLine,
      });
      if (trigger !== null) {
        startAutoSync('background', trigger);
      }
    }

    function syncLifecycleTimers(): void {
      const hasConnectedVideo = Boolean(currentVideo && currentVideo.isConnected);
      const runScan =
        settings !== null &&
        shouldRunVideoScan({
          tabOverlayEnabled,
          episodeId: currentEpisodeId,
          hasPendingNotice: pendingAutoAttachNotice !== null,
          serverConfigured: isServerUrlConfigured(settings.serverUrl),
          checkedUnconfiguredHint,
          hasAttachedVideo: hasConnectedVideo,
        });

      if (runScan && scanIntervalId === null) {
        scanIntervalId = setInterval(scanForVideo, 1500);
      } else if (!runScan && scanIntervalId !== null) {
        clearInterval(scanIntervalId);
        scanIntervalId = null;
      }

      const runPlayback = shouldRunActivePlaybackTimers({
        tabOverlayEnabled,
        episodeId: currentEpisodeId,
        hasConnectedVideo,
      });

      if (runPlayback && autoSyncIntervalId === null) {
        autoSyncIntervalId = setInterval(() => {
          tickBackgroundAutoSync(Date.now());
        }, 1000);
      } else if (!runPlayback && autoSyncIntervalId !== null) {
        clearInterval(autoSyncIntervalId);
        autoSyncIntervalId = null;
      }

      if (runPlayback && heartbeatIntervalId === null) {
        heartbeatIntervalId = setInterval(() => {
          const nowMs = Date.now();
          if (currentVideo) {
            dispatchWatchHeartbeat(watchHeartbeat.tick(nowMs));
          }
          tickTranslationRefresh(nowMs);
        }, 5000);
      } else if (!runPlayback && heartbeatIntervalId !== null) {
        clearInterval(heartbeatIntervalId);
        heartbeatIntervalId = null;
      }
    }

    function detachCurrentVideo(): void {
      const prevVideo = currentVideo;
      if (!prevVideo) return;
      cancelAutoSync('episode_changed');
      prevVideo.removeEventListener('timeupdate', syncSubtitleFrame);
      prevVideo.removeEventListener('seeked', handleVideoSeeked);
      prevVideo.removeEventListener('play', handleVideoPlay);
      prevVideo.removeEventListener('playing', handleVideoPlay);
      prevVideo.removeEventListener('pause', handleVideoPause);
      prevVideo.removeEventListener('ended', handleVideoEnded);
      prevVideo.removeEventListener('waiting', handleVideoBuffering);
      prevVideo.removeEventListener('stalled', handleVideoBuffering);
      prevVideo.removeEventListener('volumechange', handleVideoVolumeChange);
      flushWatchHeartbeat(Date.now(), false);
      stopFrameLoop();
      if (videoResizeObserver) {
        videoResizeObserver.disconnect();
        videoResizeObserver = null;
      }
      if (positionRafId !== null) {
        window.cancelAnimationFrame(positionRafId);
        positionRafId = null;
      }
      isVideoBuffering = false;
      slowReplayState = null;
      pausedByHover = false;
      pausedByExplain = false;
      closeHoverPopup();
      closeMissedWordsPanel();
      closeExplainPanel();
      currentVideo = null;
      prevActiveLineIds = [];
      renderedLinesKey = null;
      renderLines([]);
      syncOverlayControlsVisibility();
    }

    function applyTabState(episodeId: number | null, enabled: boolean): void {
      const nextEnabled = enabled && episodeId !== null;
      if (episodeId !== currentEpisodeId || !nextEnabled) {
        cancelAutoSync('episode_changed');
        persistOffset.cancel();
      }
      if (episodeId !== currentEpisodeId) {
        backgroundSyncScheduler.resetForEpisode(episodeId);
        explainCache.clear();
      }
      currentEpisodeId = episodeId;
      tabOverlayEnabled = nextEnabled;
      if (nextEnabled && !currentVideo) {
        scanForVideo();
      }
      syncOverlayControlsVisibility();
      syncWatchHeartbeat();
      void maybeLoadTranscript();
      syncLifecycleTimers();
    }

    function scanForVideo(): void {
      const rawBest = findBestVideoInDocument(document);
      const best = rawBest && rawBest.isConnected ? rawBest : null;
      if (best && best !== currentVideo) {
        if (currentVideo) {
          detachCurrentVideo();
        }
        isVideoBuffering = false;
        backgroundSyncScheduler.resetForVideo();
        currentVideo = best;
        currentVideo.addEventListener('timeupdate', syncSubtitleFrame);
        currentVideo.addEventListener('seeked', handleVideoSeeked);
        currentVideo.addEventListener('play', handleVideoPlay);
        currentVideo.addEventListener('playing', handleVideoPlay);
        currentVideo.addEventListener('pause', handleVideoPause);
        currentVideo.addEventListener('ended', handleVideoEnded);
        currentVideo.addEventListener('waiting', handleVideoBuffering);
        currentVideo.addEventListener('stalled', handleVideoBuffering);
        currentVideo.addEventListener('volumechange', handleVideoVolumeChange);
        if (typeof ResizeObserver !== 'undefined') {
          videoResizeObserver = new ResizeObserver(() => {
            scheduleOverlayPositionUpdate();
          });
          videoResizeObserver.observe(currentVideo);
        }
        ensureOverlayMounted(currentVideo);
        flushPendingAutoAttachNotice();
        maybeShowUnconfiguredServerHint();
        void maybeLoadTranscript();
        startFrameLoop();
        syncWatchHeartbeat();
        syncLifecycleTimers();
      } else if (currentVideo && (!best || !currentVideo.isConnected)) {
        detachCurrentVideo();
        syncLifecycleTimers();
      } else if (currentVideo) {
        updateOverlayPosition(currentVideo);
      }
    }

    const persistOffset = createDebouncer(400);

    // Capture phase so we run before the player's own key handlers; we stop the event
    // only when it matches one of our bindings (#4) or hovered-word shortcuts (#5).
    window.addEventListener(
      'keydown',
      (event) => {
        if (event.isComposing || isEditableTarget(event.target)) {
          return;
        }
        if (
          !settings ||
          !currentVideo ||
          !tabOverlayEnabled ||
          !currentEpisodeId ||
          lines.length === 0
        ) {
          return;
        }

        // Yomitan-style Shift trigger while already resting on a content token (#5)
        if (event.code === 'ShiftLeft' || event.code === 'ShiftRight') {
          hoverIntent.triggerWithShift((target) => {
            void openHoverPopup(target.token, target.line);
          });
          return;
        }

        // Escape cancels active manual auto-sync first
        if (isManualSyncActive() && event.code === 'Escape') {
          event.preventDefault();
          event.stopPropagation();
          event.stopImmediatePropagation();
          cancelAutoSync('cancelled');
          return;
        }

        // Escape closes Explain Line panel first
        if (explainPanelOpen && event.code === 'Escape') {
          event.preventDefault();
          event.stopPropagation();
          event.stopImmediatePropagation();
          closeExplainPanel();
          return;
        }

        // Keyboard actions on the currently open word popup: K (Known), I (Ignore), S (Save), Esc (Close)
        if (activePopupToken) {
          if (event.code === 'Escape') {
            event.preventDefault();
            event.stopPropagation();
            event.stopImmediatePropagation();
            closeHoverPopup();
            return;
          }
          const wordStatus = resolvePopupWordAction(event);
          if (wordStatus) {
            event.preventDefault();
            event.stopPropagation();
            event.stopImmediatePropagation();
            void handleStatusChange(activePopupToken, wordStatus);
            return;
          }
        }

        const action = matchHotkey(settings.hotkeys, event);
        if (!action) return;

        event.preventDefault();
        event.stopPropagation();
        event.stopImmediatePropagation();

        if (action === 'autoSync') {
          startAutoSync();
          return;
        }
        if (action === 'replayLine') {
          replayCurrentOrLastLine(false);
          return;
        }
        if (action === 'slowReplayLine') {
          replayCurrentOrLastLine(true);
          return;
        }
        if (action === 'toggleAutoPause') {
          const next = !settings.autoPauseEachLine;
          settings = { ...settings, autoPauseEachLine: next };
          void saveSettings({ autoPauseEachLine: next });
          showToast(`Study auto-pause: ${next ? 'ON' : 'OFF'}`);
          return;
        }
        if (action === 'toggleRomaji') {
          const next = !settings.romaji;
          settings = { ...settings, romaji: next };
          renderedLinesKey = null;
          syncSubtitleFrame();
          void saveSettings({ romaji: next });
          showToast(`Romaji: ${next ? 'ON' : 'OFF'}`);
          return;
        }
        if (action === 'revealTranslation') {
          revealTranslationForCurrentLine();
          return;
        }
        if (action === 'explainLine') {
          if (explainPanelOpen) {
            closeExplainPanel();
            return;
          }
          const videoMs = currentVideo.currentTime * 1000;
          const target = findLineForAction(lines, videoMs, getEffectiveOffsetMs(videoMs));
          if (!target) {
            showToast('No subtitle line to explain');
            return;
          }
          void openExplainPanel(target, false);
          return;
        }

        const videoMs = currentVideo.currentTime * 1000;
        const effectiveOffsetMs = getEffectiveOffsetMs(videoMs);
        let nextStretchOffsetMs: number;
        if (action === 'offsetBack') {
          nextStretchOffsetMs = adjustOffsetMs(effectiveOffsetMs, -OFFSET_STEP_MS);
        } else if (action === 'offsetForward') {
          nextStretchOffsetMs = adjustOffsetMs(effectiveOffsetMs, OFFSET_STEP_MS);
        } else {
          const refLine = findReferenceLineForSync(lines, videoMs, effectiveOffsetMs);
          if (!refLine) return;
          nextStretchOffsetMs = computeSyncOffsetMs(videoMs, refLine);
        }

        const updatedStretch = applyOffsetToActiveStretch(
          videoMs,
          subOffsetMs,
          syncPoints,
          nextStretchOffsetMs,
        );
        subOffsetMs = updatedStretch.subOffsetMs;
        syncPoints = updatedStretch.syncPoints;

        const sign = updatedStretch.offsetMs >= 0 ? '+' : '';
        const toastText =
          updatedStretch.target === 'point' && updatedStretch.pointAtMs !== null
            ? `Sub offset (from ${formatSyncTimestamp(updatedStretch.pointAtMs)}): ${sign}${updatedStretch.offsetMs} ms`
            : `Sub offset: ${sign}${updatedStretch.offsetMs} ms`;
        showToast(toastText);
        renderedLinesKey = null;
        syncSubtitleFrame();
        const episodeId = currentEpisodeId;
        const snapshotBase = subOffsetMs;
        const snapshotPoints = syncPoints;
        persistOffset(() => {
          void api.patchEpisode(episodeId, {
            sub_offset_ms: snapshotBase,
            sync_points: snapshotPoints,
          });
        });
      },
      { capture: true },
    );

    document.addEventListener('fullscreenchange', () => {
      scheduleOverlayPositionUpdate();
    });
    document.addEventListener('visibilitychange', () => {
      syncWatchHeartbeat();
    });
    window.addEventListener('pagehide', () => {
      flushWatchHeartbeat(Date.now(), true);
    });

    window.addEventListener('resize', scheduleOverlayPositionUpdate, { passive: true });
    window.addEventListener('scroll', scheduleOverlayPositionUpdate, {
      capture: true,
      passive: true,
    });

    browser.runtime.onMessage.addListener((msg: unknown) => {
      if (isTabStateChangedMessage(msg)) {
        if (msg.state.pageUrl) {
          currentTabPageUrl = msg.state.pageUrl;
        }
        if (msg.state.episodeId !== currentEpisodeId) {
          missedPromptedEpisodeId = null;
          revealedTranslationLineIds.clear();
          explainCache.clear();
          closeMissedWordsPanel();
          closeExplainPanel();
        }
        applyTabState(msg.state.episodeId, msg.state.enabled);
        applyOverlayPlacement();
        queueAutoAttachNotice(msg.state.autoAttachNotice);
      } else if (isAutoAttachNoticeMessage(msg)) {
        queueAutoAttachNotice(msg.notice);
      } else if (isOpenMissedPanelMessage(msg)) {
        if (currentVideo && currentEpisodeId !== null) {
          void openMissedWordsPanel(currentEpisodeId);
          return Promise.resolve({ ok: true });
        }
        return Promise.resolve({ ok: false });
      } else if (isStartAutoSyncMessage(msg)) {
        if (currentVideo && currentEpisodeId !== null) {
          return Promise.resolve(startAutoSync('manual'));
        }
        return undefined;
      } else if (isEpisodeSyncUpdatedMessage(msg)) {
        if (msg.episodeId === currentEpisodeId) {
          persistOffset.cancel();
          subOffsetMs = msg.subOffsetMs;
          syncPoints = normalizeSyncPoints(msg.syncPoints);
          renderedLinesKey = null;
          syncSubtitleFrame();
          if (subOffsetMs === 0 && syncPoints.length === 0) {
            showToast('Sync reset to 0.0 s');
          }
        }
        return Promise.resolve({ ok: true });
      }
      return undefined;
    });

    browser.storage.onChanged.addListener((changes) => {
      const rel = hasContentRelevantStorageChange(changes);
      if (rel.prefsChanged) {
        void Promise.all([getSettings(), api.getTabState()]).then(([next, tabState]) => {
          settings = next;
          backgroundSyncScheduler.setEnabled(next.backgroundAutoSync);
          if (!next.backgroundAutoSync && activeSyncMode === 'background') {
            cancelAutoSync('cancelled', undefined, true);
          }
          if (tabState.pageUrl) {
            currentTabPageUrl = tabState.pageUrl;
          }
          renderedLinesKey = null;
          if (isServerUrlConfigured(next.serverUrl)) {
            if (showingUnconfiguredHint) {
              hideToast();
            }
          } else {
            checkedUnconfiguredHint = false;
            maybeShowUnconfiguredServerHint();
          }
          applyTabState(tabState.episodeId, tabState.enabled);
          applyOverlayPlacement();
        });
      } else if (rel.positionsChanged) {
        void getSettings().then((next) => {
          settings = next;
          applyOverlayPlacement();
        });
      }
    });

    void Promise.all([getSettings(), api.getTabState()]).then(([initial, tabState]) => {
      settings = initial;
      backgroundSyncScheduler.setEnabled(initial.backgroundAutoSync);
      if (tabState.pageUrl) {
        currentTabPageUrl = tabState.pageUrl;
      }
      if (
        tabState.autoAttachNotice &&
        !shownAutoAttachNoticeIds.has(tabState.autoAttachNotice.id)
      ) {
        pendingAutoAttachNotice = tabState.autoAttachNotice;
      }
      applyTabState(tabState.episodeId, tabState.enabled);
      applyOverlayPlacement();
      if (
        shouldRunVideoScan({
          tabOverlayEnabled,
          episodeId: currentEpisodeId,
          hasPendingNotice: pendingAutoAttachNotice !== null,
          serverConfigured: isServerUrlConfigured(initial.serverUrl),
          checkedUnconfiguredHint,
          hasAttachedVideo: Boolean(currentVideo && currentVideo.isConnected),
        })
      ) {
        scanForVideo();
      }
      flushPendingAutoAttachNotice();
      syncLifecycleTimers();
    });
  },
});
