import type { ApiCallResponse, EpisodeOut, LineOut, SyncOut, SyncPoint } from '../api/client';
import { normalizeSyncPoints } from './timing';

export const AUTO_SYNC_DURATION_MS = 45_000;
export const AUTO_SYNC_MAX_BUFFERING_MS = 1_000;
export const AUTO_SYNC_MAX_DRIFT_MS = 250;

export const BACKGROUND_SYNC_INTERVAL_MS = 180_000;
export const BACKGROUND_SYNC_SEEK_THRESHOLD_MS = 30_000;
export const BACKGROUND_SYNC_SEEK_SETTLE_MS = 1_500;
export const BACKGROUND_SYNC_SEEK_BURST_MS = 2_500;
export const BACKGROUND_SYNC_TOAST_MIN_DELTA_MS = 100;
export const BACKGROUND_SYNC_MAX_TICK_STEP_MS = 10_000;

export const OPENING_GAP_MIN_MS = 60_000;
export const OPENING_GAP_MAX_START_MS = 8 * 60_000;
export const OPENING_GAP_SYNC_DELAY_MS = 2_000;
export const OPENING_GAP_TRIGGER_WINDOW_MS = 60_000;

export const AUTO_SYNC_UNAVAILABLE_TOAST =
  "Auto-sync can't hear this video (site blocks audio capture). Use / or , . to fix timing.";
export const AUTO_SYNC_UNAVAILABLE_HOSTS_SESSION_KEY = 'sensei_auto_sync_unavailable_hosts';
export const AUTO_SYNC_LAST_ATTEMPTS_SESSION_KEY = 'sensei_auto_sync_last_attempts';

export type AutoSyncRunMode = 'manual' | 'background';
export type BackgroundSyncTriggerReason = 'periodic' | 'seek' | 'opening';

export const AUTO_SYNC_ABORT_MESSAGE = 'Keep it playing at 1× while syncing';
export const AUTO_SYNC_DIALOGUE_HINT = 'Try during dialogue, not during the opening song.';

export type AutoSyncPhase = 'idle' | 'recording' | 'uploading' | 'done' | 'aborted';

export type AutoSyncAbortReason =
  | 'paused'
  | 'ended'
  | 'seeked'
  | 'rate_changed'
  | 'buffered'
  | 'drifted'
  | 'cancelled'
  | 'unavailable'
  | 'recorder_error'
  | 'episode_changed'
  | 'upload_error';

export interface SyncDriftCheckInput {
  videoStartMs: number;
  videoEndMs: number;
  wallStartMs: number;
  wallEndMs: number;
  maxDriftMs?: number;
}

export interface SyncDriftCheckResult {
  ok: boolean;
  driftMs: number;
  videoProgressMs: number;
  wallDurationMs: number;
}

/**
 * Compare video-time progress against recorded wall-clock duration (#102).
 * Catches cumulative short stalls (< 1 s each), missed seeks, and throttled tabs
 * that shift recorded audio relative to `video_start_ms`.
 */
export function checkSyncPlaybackDrift(input: SyncDriftCheckInput): SyncDriftCheckResult {
  const maxDriftMs = Math.max(0, input.maxDriftMs ?? AUTO_SYNC_MAX_DRIFT_MS);
  const videoProgressMs = input.videoEndMs - input.videoStartMs;
  const wallDurationMs = input.wallEndMs - input.wallStartMs;
  if (!Number.isFinite(videoProgressMs) || !Number.isFinite(wallDurationMs)) {
    return {
      ok: false,
      driftMs: Number.POSITIVE_INFINITY,
      videoProgressMs: 0,
      wallDurationMs: 0,
    };
  }
  const driftMs = Math.abs(videoProgressMs - wallDurationMs);
  return {
    ok: driftMs <= maxDriftMs,
    driftMs,
    videoProgressMs,
    wallDurationMs,
  };
}

export interface AutoSyncPlaybackCheck {
  paused: boolean;
  ended: boolean;
  playbackRate: number;
}

export interface AutoSyncSnapshot {
  phase: AutoSyncPhase;
  startedAtMs: number | null;
  remainingMs: number;
  remainingSeconds: number;
  videoStartMs: number | null;
  bufferingSinceMs: number | null;
  abortReason: AutoSyncAbortReason | null;
  abortMessage: string | null;
  result: SyncOut | null;
  error: string | null;
}

export interface AutoSyncOptions {
  durationMs?: number;
  maxBufferingMs?: number;
}

export function isNormalPlaybackRate(rate: number): boolean {
  return Number.isFinite(rate) && Math.abs(rate - 1) <= 1e-4;
}

export function formatOffsetSeconds(offsetMs: number): string {
  if (!Number.isFinite(offsetMs)) {
    return '0.0 s';
  }
  const tenths = Math.round(offsetMs / 100) / 10;
  if (tenths === 0 || Object.is(tenths, -0)) {
    return '0.0 s';
  }
  const sign = tenths > 0 ? '+' : '';
  return `${sign}${tenths.toFixed(1)} s`;
}

export function formatSyncTimestamp(ms: number): string {
  if (!Number.isFinite(ms) || ms <= 0) {
    return '0:00';
  }
  const totalSec = Math.floor(ms / 1000);
  const hours = Math.floor(totalSec / 3600);
  const minutes = Math.floor((totalSec % 3600) / 60);
  const seconds = totalSec % 60;
  if (hours > 0) {
    return `${hours}:${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
  }
  return `${minutes}:${String(seconds).padStart(2, '0')}`;
}

function findOwningSyncPointAt(
  atMs: number,
  syncPoints: readonly SyncPoint[] | undefined,
): SyncPoint | null {
  const normalized = normalizeSyncPoints(syncPoints);
  let owner: SyncPoint | null = null;
  for (const pt of normalized) {
    if (pt.at_ms <= atMs) {
      owner = pt;
    } else {
      break;
    }
  }
  return owner;
}

/**
 * Quiet toast for a background re-sync result (#138).
 * Returns null when not applied or when a refinement barely changed the active offset.
 */
export function formatBackgroundSyncToast(
  result: Pick<
    SyncOut,
    'applied' | 'action' | 'offset_ms' | 'previous_offset_ms' | 'at_ms' | 'sync_points'
  >,
): string | null {
  if (!result.applied) {
    return null;
  }
  const deltaMs = Math.abs(result.offset_ms - result.previous_offset_ms);
  if (result.action !== 'point' && deltaMs < BACKGROUND_SYNC_TOAST_MIN_DELTA_MS) {
    return null;
  }
  const offsetText = formatOffsetSeconds(result.offset_ms);
  if (result.action === 'point') {
    const owner = findOwningSyncPointAt(result.at_ms, result.sync_points);
    const ts = formatSyncTimestamp(owner?.at_ms ?? result.at_ms);
    return `Re-synced ${offsetText} from ${ts}`;
  }
  if (result.action === 'refined') {
    const owner = findOwningSyncPointAt(result.at_ms, result.sync_points);
    if (owner) {
      return `Re-synced ${offsetText} from ${formatSyncTimestamp(owner.at_ms)}`;
    }
  }
  return `Re-synced ${offsetText}`;
}

export interface SyncSummaryPresentation {
  headline: string;
  pointCount: number;
  pointLabels: string[];
  canReset: boolean;
}

export function formatSyncSummary(
  episode: Pick<EpisodeOut, 'sub_offset_ms' | 'sync_points'> | null | undefined,
): SyncSummaryPresentation {
  if (!episode) {
    return {
      headline: 'Default timing (0.0 s)',
      pointCount: 0,
      pointLabels: [],
      canReset: false,
    };
  }

  const baseMs = Number.isFinite(episode.sub_offset_ms) ? Math.round(episode.sub_offset_ms) : 0;
  const points = normalizeSyncPoints(episode.sync_points);
  const canReset = baseMs !== 0 || points.length > 0;

  if (points.length === 0) {
    return {
      headline: baseMs !== 0 ? `Offset ${formatOffsetSeconds(baseMs)}` : 'Default timing (0.0 s)',
      pointCount: 0,
      pointLabels: [],
      canReset,
    };
  }

  const pointWord = points.length === 1 ? 'sync point' : 'sync points';
  const pointLabels: string[] = [];
  if (baseMs !== 0) {
    pointLabels.push(`0:00 → ${formatOffsetSeconds(baseMs)}`);
  }
  for (const pt of points) {
    pointLabels.push(`${formatSyncTimestamp(pt.at_ms)} → ${formatOffsetSeconds(pt.offset_ms)}`);
  }

  return {
    headline: `${points.length} ${pointWord}`,
    pointCount: points.length,
    pointLabels,
    canReset,
  };
}

export function formatSyncProgressText(snapshot: Pick<AutoSyncSnapshot, 'phase' | 'remainingSeconds'>): string {
  if (snapshot.phase === 'recording') {
    return `Syncing… ${Math.max(0, snapshot.remainingSeconds)} s`;
  }
  if (snapshot.phase === 'uploading') {
    return 'Syncing… analyzing audio';
  }
  return '';
}

export function formatSyncConfidenceMeta(
  result: Pick<SyncOut, 'confidence' | 'runner_up'>,
): string {
  return `conf ${result.confidence.toFixed(1)} · runner-up ${result.runner_up.toFixed(1)}`;
}

export function formatManualApplyToast(offsetMs: number): string {
  return `Synced: subtitles shifted by ${formatOffsetSeconds(offsetMs)}`;
}

export type SyncOutcomePresentation =
  | {
      kind: 'applied';
      offsetMs: number;
      title: string;
      meta: string;
    }
  | {
      kind: 'not_applied';
      offsetMs: number;
      title: string;
      hint: string;
      meta: string;
      useAnywayLabel: string;
    }
  | {
      kind: 'error';
      title: string;
    };

export function buildSyncOutcomePresentation(
  res: ApiCallResponse<SyncOut>,
): SyncOutcomePresentation {
  if (!res.ok || !res.data) {
    return {
      kind: 'error',
      title: `Auto-sync failed: ${res.error || 'Request failed'}`,
    };
  }

  const data = res.data;
  const formattedOffset = formatOffsetSeconds(data.offset_ms);
  const meta = formatSyncConfidenceMeta(data);

  if (data.applied) {
    const owner =
      data.action === 'point' ? findOwningSyncPointAt(data.at_ms, data.sync_points) : null;
    const title =
      data.action === 'point'
        ? `Re-synced ${formattedOffset} from ${formatSyncTimestamp(owner?.at_ms ?? data.at_ms)}`
        : `Synced: subtitles shifted by ${formattedOffset}`;
    return {
      kind: 'applied',
      offsetMs: data.offset_ms,
      title,
      meta,
    };
  }

  const detail = data.detail?.trim() || 'Could not confidently match subtitles';
  return {
    kind: 'not_applied',
    offsetMs: data.offset_ms,
    title: detail,
    hint: AUTO_SYNC_DIALOGUE_HINT,
    meta,
    useAnywayLabel: `Use anyway (${formattedOffset})`,
  };
}

export function defaultAbortMessage(reason: AutoSyncAbortReason): string {
  switch (reason) {
    case 'paused':
    case 'ended':
    case 'seeked':
    case 'rate_changed':
    case 'buffered':
    case 'drifted':
      return AUTO_SYNC_ABORT_MESSAGE;
    case 'cancelled':
      return 'Auto-sync cancelled';
    case 'episode_changed':
      return 'Auto-sync cancelled (episode changed)';
    case 'unavailable':
      return 'Cannot capture audio from this video';
    case 'recorder_error':
      return 'Audio recording failed';
    case 'upload_error':
      return 'Auto-sync upload failed';
  }
}

export class AutoSyncStateMachine {
  readonly durationMs: number;
  readonly maxBufferingMs: number;
  private state: AutoSyncSnapshot;

  constructor(options: AutoSyncOptions = {}) {
    this.durationMs = Math.max(1_000, Math.round(options.durationMs ?? AUTO_SYNC_DURATION_MS));
    this.maxBufferingMs = Math.max(
      100,
      Math.round(options.maxBufferingMs ?? AUTO_SYNC_MAX_BUFFERING_MS),
    );
    this.state = this.createIdleState();
  }

  private createIdleState(): AutoSyncSnapshot {
    return {
      phase: 'idle',
      startedAtMs: null,
      remainingMs: this.durationMs,
      remainingSeconds: Math.ceil(this.durationMs / 1000),
      videoStartMs: null,
      bufferingSinceMs: null,
      abortReason: null,
      abortMessage: null,
      result: null,
      error: null,
    };
  }

  getState(): AutoSyncSnapshot {
    return { ...this.state };
  }

  isActive(): boolean {
    return this.state.phase === 'recording' || this.state.phase === 'uploading';
  }

  isRecording(): boolean {
    return this.state.phase === 'recording';
  }

  checkPlayback(
    playback: AutoSyncPlaybackCheck,
  ): { ok: true } | { ok: false; reason: AutoSyncAbortReason; message: string } {
    if (playback.ended) {
      return { ok: false, reason: 'ended', message: AUTO_SYNC_ABORT_MESSAGE };
    }
    if (playback.paused) {
      return { ok: false, reason: 'paused', message: AUTO_SYNC_ABORT_MESSAGE };
    }
    if (!isNormalPlaybackRate(playback.playbackRate)) {
      return { ok: false, reason: 'rate_changed', message: AUTO_SYNC_ABORT_MESSAGE };
    }
    return { ok: true };
  }

  startRecording(nowMs: number, playback: AutoSyncPlaybackCheck): AutoSyncSnapshot {
    const check = this.checkPlayback(playback);
    if (!check.ok) {
      this.state = {
        ...this.createIdleState(),
        phase: 'aborted',
        abortReason: check.reason,
        abortMessage: check.message,
      };
      return this.getState();
    }

    this.state = {
      phase: 'recording',
      startedAtMs: nowMs,
      remainingMs: this.durationMs,
      remainingSeconds: Math.ceil(this.durationMs / 1000),
      videoStartMs: null,
      bufferingSinceMs: null,
      abortReason: null,
      abortMessage: null,
      result: null,
      error: null,
    };
    return this.getState();
  }

  markRecorderStarted(videoStartMs: number, nowMs?: number): AutoSyncSnapshot {
    if (this.state.phase !== 'recording') {
      return this.getState();
    }
    this.state.videoStartMs = Math.max(0, Math.round(videoStartMs));
    if (nowMs !== undefined) {
      this.state.startedAtMs = nowMs;
      this.state.remainingMs = this.durationMs;
      this.state.remainingSeconds = Math.ceil(this.durationMs / 1000);
    }
    return this.getState();
  }

  onPlaybackEvent(
    event: 'pause' | 'ended' | 'seek' | 'waiting' | 'playing' | 'ratechange',
    nowMs: number,
    playbackRate?: number,
  ): AutoSyncSnapshot {
    if (this.state.phase !== 'recording') {
      return this.getState();
    }

    switch (event) {
      case 'pause':
        return this.abort('paused');
      case 'ended':
        return this.abort('ended');
      case 'seek':
        return this.abort('seeked');
      case 'ratechange':
        if (playbackRate !== undefined && !isNormalPlaybackRate(playbackRate)) {
          return this.abort('rate_changed');
        }
        return this.getState();
      case 'waiting':
        if (this.state.bufferingSinceMs === null) {
          this.state.bufferingSinceMs = nowMs;
        }
        return this.getState();
      case 'playing':
        this.state.bufferingSinceMs = null;
        return this.getState();
    }
  }

  tick(
    nowMs: number,
    playback?: Partial<AutoSyncPlaybackCheck>,
  ): { snapshot: AutoSyncSnapshot; completed: boolean } {
    if (this.state.phase !== 'recording') {
      return { snapshot: this.getState(), completed: false };
    }

    if (playback?.ended) {
      return { snapshot: this.abort('ended'), completed: false };
    }
    if (playback?.paused) {
      return { snapshot: this.abort('paused'), completed: false };
    }
    if (playback?.playbackRate !== undefined && !isNormalPlaybackRate(playback.playbackRate)) {
      return { snapshot: this.abort('rate_changed'), completed: false };
    }

    if (
      this.state.bufferingSinceMs !== null &&
      nowMs - this.state.bufferingSinceMs > this.maxBufferingMs
    ) {
      return { snapshot: this.abort('buffered'), completed: false };
    }

    const startedAt = this.state.startedAtMs ?? nowMs;
    const elapsed = Math.max(0, nowMs - startedAt);
    const remainingMs = Math.max(0, this.durationMs - elapsed);
    this.state.remainingMs = remainingMs;
    this.state.remainingSeconds = Math.ceil(remainingMs / 1000);

    return {
      snapshot: this.getState(),
      completed: remainingMs <= 0,
    };
  }

  beginUpload(): AutoSyncSnapshot {
    if (this.state.phase !== 'recording') {
      return this.getState();
    }
    this.state = {
      ...this.state,
      phase: 'uploading',
      remainingMs: 0,
      remainingSeconds: 0,
      bufferingSinceMs: null,
    };
    return this.getState();
  }

  finishSuccess(result: SyncOut): AutoSyncSnapshot {
    if (this.state.phase !== 'uploading') {
      return this.getState();
    }
    this.state = {
      ...this.state,
      phase: 'done',
      result,
      error: null,
    };
    return this.getState();
  }

  finishError(error: string): AutoSyncSnapshot {
    if (this.state.phase !== 'uploading') {
      return this.getState();
    }
    this.state = {
      ...this.state,
      phase: 'aborted',
      abortReason: 'upload_error',
      abortMessage: error,
      error,
    };
    return this.getState();
  }

  abort(reason: AutoSyncAbortReason, customMessage?: string): AutoSyncSnapshot {
    const message = customMessage ?? defaultAbortMessage(reason);
    this.state = {
      ...this.state,
      phase: 'aborted',
      bufferingSinceMs: null,
      abortReason: reason,
      abortMessage: message,
      error: reason === 'upload_error' ? message : this.state.error,
    };
    return this.getState();
  }

  reset(): AutoSyncSnapshot {
    this.state = this.createIdleState();
    return this.getState();
  }
}

export interface OpeningGap {
  startMs: number;
  endMs: number;
  durationMs: number;
}

/**
 * Find the first long subtitle gap (default ≥ 60 s starting within the first ~8 min
 * of subtitle time) that typically corresponds to the anime opening song (#187).
 * Handles both cold-open → OP → dialogue and immediate-OP → dialogue layouts.
 */
export function findOpeningGap(
  lines: readonly Pick<LineOut, 'start_ms' | 'end_ms'>[],
  options?: { minGapMs?: number; maxStartMs?: number },
): OpeningGap | null {
  if (lines.length === 0) {
    return null;
  }
  const minGapMs = Math.max(1_000, Math.round(options?.minGapMs ?? OPENING_GAP_MIN_MS));
  const maxStartMs = Math.max(0, Math.round(options?.maxStartMs ?? OPENING_GAP_MAX_START_MS));

  const ordered = [...lines]
    .filter((l) => Number.isFinite(l.start_ms) && Number.isFinite(l.end_ms))
    .sort((a, b) => a.start_ms - b.start_ms);

  if (ordered.length === 0) {
    return null;
  }

  let runningEndMs = 0;
  for (const line of ordered) {
    const startMs = Math.max(0, Math.round(line.start_ms));
    const endMs = Math.max(startMs, Math.round(line.end_ms));

    if (runningEndMs > maxStartMs) {
      break;
    }

    const gapMs = startMs - runningEndMs;
    if (gapMs >= minGapMs) {
      return {
        startMs: runningEndMs,
        endMs: startMs,
        durationMs: gapMs,
      };
    }

    if (endMs > runningEndMs) {
      runningEndMs = endMs;
    }
  }

  return null;
}

export type AutoSyncAttemptKind =
  | 'applied'
  | 'not_applied'
  | 'unavailable'
  | 'paused'
  | 'disabled'
  | 'aborted'
  | 'error';

export interface AutoSyncAttemptRecord {
  episodeId: number;
  atMs: number;
  mode: AutoSyncRunMode;
  trigger?: BackgroundSyncTriggerReason | 'manual';
  kind: AutoSyncAttemptKind;
  method?: 'asr' | 'vad';
  offsetMs?: number;
  action?: SyncOut['action'];
  syncPointAtMs?: number;
  detail?: string;
}

export interface LastSyncAttemptPresentation {
  text: string;
  tone: 'ok' | 'warn' | 'muted';
  detail: string | null;
}

export function formatRelativeSyncTime(atMs: number, nowMs = Date.now()): string {
  if (!Number.isFinite(atMs) || atMs <= 0) {
    return '';
  }
  const diffSec = Math.max(0, Math.floor((nowMs - atMs) / 1000));
  if (diffSec < 30) {
    return 'just now';
  }
  if (diffSec < 3600) {
    return `${Math.floor(diffSec / 60)}m ago`;
  }
  if (diffSec < 86_400) {
    return `${Math.floor(diffSec / 3600)}h ago`;
  }
  return `${Math.floor(diffSec / 86_400)}d ago`;
}

export function formatLastSyncAttempt(
  record: AutoSyncAttemptRecord | null | undefined,
  options?: { backgroundAutoSyncEnabled?: boolean; nowMs?: number },
): LastSyncAttemptPresentation {
  if (!record) {
    if (options?.backgroundAutoSyncEnabled === false) {
      return {
        text: 'Last auto-sync: disabled in Options',
        tone: 'muted',
        detail: null,
      };
    }
    return {
      text: 'Last auto-sync: not run yet',
      tone: 'muted',
      detail: null,
    };
  }

  const when = formatRelativeSyncTime(record.atMs, options?.nowMs);
  const prefix = when ? `Last sync ${when}` : 'Last sync';
  const methodTag = record.method ? `${record.method.toUpperCase()} ` : '';

  switch (record.kind) {
    case 'applied': {
      const offsetStr = formatOffsetSeconds(record.offsetMs ?? 0);
      const actionStr =
        record.action === 'point'
          ? `point @ ${formatSyncTimestamp(record.syncPointAtMs ?? 0)}`
          : (record.action ?? 'applied');
      return {
        text: `${prefix} · ${methodTag}${offsetStr} (${actionStr})`,
        tone: 'ok',
        detail: record.detail?.trim() || null,
      };
    }
    case 'not_applied': {
      const reason = record.detail?.trim() || 'not enough speech';
      return {
        text: `${prefix} · ${methodTag}no match (${reason})`,
        tone: 'warn',
        detail:
          record.offsetMs !== undefined
            ? `Guess ${formatOffsetSeconds(record.offsetMs)}`
            : null,
      };
    }
    case 'unavailable':
      return {
        text: `${prefix} · unavailable (site blocks audio capture)`,
        tone: 'warn',
        detail: record.detail?.trim() || null,
      };
    case 'paused':
      return {
        text: `${prefix} · skipped (${record.detail?.trim() || 'paused'})`,
        tone: 'muted',
        detail: null,
      };
    case 'disabled':
      return {
        text: 'Last auto-sync: disabled in Options',
        tone: 'muted',
        detail: null,
      };
    case 'aborted':
      return {
        text: `${prefix} · aborted (${record.detail?.trim() || 'playback changed'})`,
        tone: 'muted',
        detail: null,
      };
    case 'error':
      return {
        text: `${prefix} · failed (${record.detail?.trim() || 'request error'})`,
        tone: 'warn',
        detail: null,
      };
  }
}
