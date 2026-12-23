import type { EpisodePatch, LineOut, SyncPoint, TokenOut, WatchIn } from '../api/client';

export const PLAYER_OFFSET_STEP_MS = 100;
export const PLAYER_SLOW_REPLAY_RATE = 0.75;
export const PLAYER_HEARTBEAT_FLUSH_MS = 30_000;
export const PLAYER_MAX_TICK_DELTA_MS = 65_000;
export const PLAYER_MAX_HEARTBEAT_SECONDS = 600;
export const PLAYER_SCREENSHOT_MAX_WIDTH = 640;
export const PLAYER_CAPTURE_CLIP_KEY = 'sensei_player_capture_clip';

export function resolveRouteEpisodeSelection(routeEpisodeId: number | null): number | null {
  if (routeEpisodeId !== null && Number.isInteger(routeEpisodeId) && routeEpisodeId > 0) {
    return routeEpisodeId;
  }
  return null;
}

export function loadPlayerCaptureClip(): boolean {
  try {
    const raw = globalThis.localStorage?.getItem(PLAYER_CAPTURE_CLIP_KEY);
    if (raw === 'false') return false;
  } catch {
    // Ignore storage access errors
  }
  return true;
}

export function savePlayerCaptureClip(enabled: boolean): void {
  try {
    globalThis.localStorage?.setItem(PLAYER_CAPTURE_CLIP_KEY, enabled ? 'true' : 'false');
  } catch {
    // Ignore storage access errors
  }
}

/**
 * Normalize piecewise sync points to match the server contract (#137):
 * integer ms, `at_ms > 0`, deduplicated by `at_ms` (last wins), sorted ascending.
 */
export function normalizePlayerSyncPoints(
  points: readonly SyncPoint[] | null | undefined,
): SyncPoint[] {
  if (!points || points.length === 0) return [];
  const byAt = new Map<number, number>();
  for (const pt of points) {
    if (!pt || !Number.isFinite(pt.at_ms) || !Number.isFinite(pt.offset_ms)) continue;
    const atMs = Math.round(pt.at_ms);
    if (atMs <= 0) continue;
    byAt.set(atMs, Math.round(pt.offset_ms));
  }
  return Array.from(byAt.entries())
    .sort((a, b) => a[0] - b[0])
    .map(([at_ms, offset_ms]) => ({ at_ms, offset_ms }));
}

/**
 * Resolve the subtitle offset in effect at `videoMs` (#137, #184):
 * `offset_ms` of the last sync point with `at_ms <= videoMs`, else `baseOffsetMs`.
 */
export function resolvePlayerOffsetAt(
  videoMs: number,
  baseOffsetMs: number,
  syncPoints: readonly SyncPoint[] = [],
): number {
  let offset = baseOffsetMs;
  let bestAtMs = -1;
  for (const pt of syncPoints) {
    if (pt.at_ms > 0 && pt.at_ms <= videoMs && pt.at_ms >= bestAtMs) {
      bestAtMs = pt.at_ms;
      offset = pt.offset_ms;
    }
  }
  return offset;
}

/**
 * Resolve the effective offset for seeking to / displaying a transcript line when
 * piecewise sync points exist: picks the stretch whose shifted timestamp
 * `line.start_ms + offset` lands inside `[stretchStart, nextStretchStart)`.
 */
export function resolvePlayerOffsetForLine(
  line: Pick<LineOut, 'start_ms'>,
  baseOffsetMs: number,
  syncPoints: readonly SyncPoint[] = [],
): number {
  const normalized = normalizePlayerSyncPoints(syncPoints);
  if (normalized.length === 0) return baseOffsetMs;

  const stretches: Array<{ startMs: number; endMs: number; offsetMs: number }> = [];
  const firstPoint = normalized[0];
  if (firstPoint) {
    stretches.push({
      startMs: Number.NEGATIVE_INFINITY,
      endMs: firstPoint.at_ms,
      offsetMs: baseOffsetMs,
    });
  }
  for (let i = 0; i < normalized.length; i++) {
    const pt = normalized[i];
    if (!pt) continue;
    const next = normalized[i + 1];
    stretches.push({
      startMs: pt.at_ms,
      endMs: next ? next.at_ms : Number.POSITIVE_INFINITY,
      offsetMs: pt.offset_ms,
    });
  }

  for (const stretch of stretches) {
    const videoMs = line.start_ms + stretch.offsetMs;
    if (videoMs >= stretch.startMs && videoMs < stretch.endMs) {
      return stretch.offsetMs;
    }
  }
  return resolvePlayerOffsetAt(Math.max(0, line.start_ms + baseOffsetMs), baseOffsetMs, normalized);
}

export interface PlayerStretchOffsetUpdate {
  subOffsetMs: number;
  syncPoints: SyncPoint[];
  target: 'base' | 'point';
  pointAtMs: number | null;
  offsetMs: number;
  patch: Pick<EpisodePatch, 'sub_offset_ms' | 'sync_points'>;
}

/**
 * Apply a manual offset change to the stretch currently in effect at `videoMs`:
 * before the first sync point (or with no points) updates `sub_offset_ms`;
 * otherwise updates only the active sync point without disturbing other stretches.
 */
export function applyPlayerOffsetToActiveStretch(
  videoMs: number,
  baseOffsetMs: number,
  syncPoints: readonly SyncPoint[],
  nextOffsetMs: number,
): PlayerStretchOffsetUpdate {
  const normalized = normalizePlayerSyncPoints(syncPoints);
  const roundedOffset = Math.round(nextOffsetMs);

  let ownerIdx = -1;
  for (let i = 0; i < normalized.length; i++) {
    const pt = normalized[i];
    if (pt && pt.at_ms <= videoMs) {
      ownerIdx = i;
    } else {
      break;
    }
  }

  if (ownerIdx < 0) {
    return {
      subOffsetMs: roundedOffset,
      syncPoints: normalized,
      target: 'base',
      pointAtMs: null,
      offsetMs: roundedOffset,
      patch: { sub_offset_ms: roundedOffset, sync_points: normalized },
    };
  }

  const owner = normalized[ownerIdx]!;
  const updatedPoints = normalized.map((pt, idx) =>
    idx === ownerIdx ? { at_ms: pt.at_ms, offset_ms: roundedOffset } : pt,
  );
  const roundedBase = Math.round(baseOffsetMs);
  return {
    subOffsetMs: roundedBase,
    syncPoints: updatedPoints,
    target: 'point',
    pointAtMs: owner.at_ms,
    offsetMs: roundedOffset,
    patch: { sub_offset_ms: roundedBase, sync_points: updatedPoints },
  };
}

const VIDEO_EXT_RE = /\.(mp4|m4v|webm|mkv|mov|ogv|ogg)$/i;

export function isSupportedVideoFile(file: { name: string; type: string }): boolean {
  if (file.type && file.type.startsWith('video/')) {
    return true;
  }
  return VIDEO_EXT_RE.test(file.name);
}

/**
 * Find all subtitle lines active at `videoMs` given `subOffsetMs`
 * (`display when start_ms + subOffsetMs <= videoMs < end_ms + subOffsetMs`).
 */
export function findActivePlayerLines(
  lines: readonly LineOut[],
  videoMs: number,
  subOffsetMs = 0,
): LineOut[] {
  if (lines.length === 0) return [];
  const subTimeMs = videoMs - subOffsetMs;

  // Binary search for the first line with start_ms > subTimeMs
  let lo = 0;
  let hi = lines.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    const line = lines[mid];
    if (line && line.start_ms <= subTimeMs) {
      lo = mid + 1;
    } else {
      hi = mid;
    }
  }

  const active: LineOut[] = [];
  // Scan backward from lo - 1 across any overlapping lines
  for (let i = lo - 1; i >= 0; i--) {
    const line = lines[i];
    if (!line) continue;
    if (line.start_ms <= subTimeMs && subTimeMs < line.end_ms) {
      active.push(line);
    } else if (subTimeMs - line.start_ms > 60_000) {
      break;
    }
  }

  active.reverse();
  return active;
}

export function isPlayerUnknownContentToken(
  token: Pick<TokenOut, 'is_content' | 'is_proper_noun' | 'status'>,
): boolean {
  if (token.is_proper_noun || !token.is_content) {
    return false;
  }
  return token.status !== 'known' && token.status !== 'ignored';
}

/**
 * Rank top N unknown content tokens per line by Zipf frequency descending
 * (tie-breaking on `common`, then token index).
 */
export function rankPlayerHighlightIndices(
  tokens: readonly TokenOut[],
  maxHighlights = 3,
): Set<number> {
  const limit = Math.max(0, Math.floor(maxHighlights));
  if (limit === 0) return new Set();

  const candidates = tokens
    .map((token, index) => ({ token, index }))
    .filter(({ token }) => isPlayerUnknownContentToken(token));

  candidates.sort((a, b) => {
    const zipfA = a.token.zipf ?? -1;
    const zipfB = b.token.zipf ?? -1;
    if (zipfA !== zipfB) return zipfB - zipfA;
    if (a.token.common !== b.token.common) return a.token.common ? -1 : 1;
    return a.index - b.index;
  });

  const selected = new Set<number>();
  const seenKeys = new Set<string>();
  for (const { token, index } of candidates) {
    const key =
      token.word_id !== null
        ? `id:${token.word_id}`
        : `lemma:${token.lemma}:${token.lemma_reading}`;
    if (seenKeys.has(key)) {
      selected.add(index);
      continue;
    }
    if (seenKeys.size >= limit) continue;
    seenKeys.add(key);
    selected.add(index);
  }
  return selected;
}

export function findPlayerLineToReplay(
  lines: readonly LineOut[],
  videoMs: number,
  subOffsetMs = 0,
): LineOut | null {
  const active = findActivePlayerLines(lines, videoMs, subOffsetMs);
  if (active.length > 0) {
    return active[active.length - 1] ?? null;
  }
  const subTimeMs = videoMs - subOffsetMs;
  let lastEnded: LineOut | null = null;
  for (const line of lines) {
    if (line.start_ms <= subTimeMs) {
      lastEnded = line;
    } else {
      break;
    }
  }
  return lastEnded;
}

export function computePlayerSeekSeconds(line: Pick<LineOut, 'start_ms'>, subOffsetMs = 0): number {
  return Math.max(0, (line.start_ms + subOffsetMs) / 1000);
}

export function findReferenceLineForSync(
  lines: readonly LineOut[],
  videoMs: number,
  subOffsetMs = 0,
): LineOut | null {
  const active = findActivePlayerLines(lines, videoMs, subOffsetMs);
  if (active.length > 0) return active[0] ?? null;

  const subTimeMs = videoMs - subOffsetMs;
  let best: LineOut | null = null;
  let bestDist = Number.POSITIVE_INFINITY;
  for (const line of lines) {
    const dist = Math.abs(line.start_ms - subTimeMs);
    if (dist < bestDist) {
      bestDist = dist;
      best = line;
    }
  }
  return best;
}

export function computeSyncOffsetMs(videoMs: number, line: Pick<LineOut, 'start_ms'>): number {
  return Math.round(videoMs - line.start_ms);
}

export function shouldAutoPauseAfterLine(
  prevActiveIds: readonly number[],
  nextActiveIds: readonly number[],
  enabled: boolean,
): boolean {
  if (!enabled || prevActiveIds.length === 0) return false;
  const nextSet = new Set(nextActiveIds);
  return prevActiveIds.some((id) => !nextSet.has(id));
}

export function formatOffsetLabel(offsetMs: number): string {
  const sign = offsetMs > 0 ? '+' : '';
  return `${sign}${offsetMs} ms`;
}

export function isEditableElement(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true;
  return target.isContentEditable;
}

/**
 * Pure wall-clock watch-time accumulator for the built-in web player (POST /activity/watch).
 */
export class PlayerWatchAccumulator {
  private episodeId: number | null = null;
  private counting = false;
  private lastTickMs: number | null = null;
  private accumulatedMs = 0;
  private readonly flushThresholdMs: number;

  constructor(flushThresholdMs = PLAYER_HEARTBEAT_FLUSH_MS) {
    this.flushThresholdMs = Math.max(1_000, flushThresholdMs);
  }

  private advance(nowMs: number): void {
    if (!this.counting || this.lastTickMs === null) return;
    const delta = nowMs - this.lastTickMs;
    if (delta > 0) {
      this.accumulatedMs += Math.min(delta, PLAYER_MAX_TICK_DELTA_MS);
    }
    this.lastTickMs = nowMs;
  }

  update(episodeId: number | null, isPlaying: boolean, nowMs: number): WatchIn | null {
    this.advance(nowMs);
    if (this.episodeId !== null && episodeId !== this.episodeId) {
      const prev = this.flush(nowMs, true);
      this.episodeId = episodeId;
      this.counting = Boolean(episodeId !== null && isPlaying);
      this.lastTickMs = this.counting ? nowMs : null;
      return prev;
    }

    if (episodeId !== null && isPlaying) {
      this.episodeId = episodeId;
      if (!this.counting) {
        this.counting = true;
        this.lastTickMs = nowMs;
      }
      if (this.accumulatedMs >= this.flushThresholdMs) {
        return this.flush(nowMs, false);
      }
      return null;
    }

    const wasCounting = this.counting;
    this.counting = false;
    this.lastTickMs = null;
    if (wasCounting || this.accumulatedMs >= 1_000) {
      return this.flush(nowMs, false);
    }
    return null;
  }

  tick(nowMs: number): WatchIn | null {
    if (!this.counting || this.lastTickMs === null) return null;
    this.advance(nowMs);
    if (this.accumulatedMs >= this.flushThresholdMs) {
      return this.flush(nowMs, false);
    }
    return null;
  }

  flush(nowMs?: number, resetRemainder = false): WatchIn | null {
    if (nowMs !== undefined) {
      this.advance(nowMs);
    }
    if (this.episodeId === null) {
      this.accumulatedMs = 0;
      return null;
    }
    const whole = Math.floor(this.accumulatedMs / 1_000);
    if (whole < 1) {
      if (resetRemainder) this.accumulatedMs = 0;
      return null;
    }
    const seconds = Math.min(PLAYER_MAX_HEARTBEAT_SECONDS, whole);
    if (resetRemainder || whole > PLAYER_MAX_HEARTBEAT_SECONDS) {
      this.accumulatedMs = 0;
    } else {
      this.accumulatedMs -= seconds * 1_000;
    }
    return { episode_id: this.episodeId, seconds };
  }
}

export interface CapturedPlayerBlob {
  blob: Blob;
  filename: string;
}

export interface RecordedLineMedia {
  audio: CapturedPlayerBlob | null;
  clip: CapturedPlayerBlob | null;
}

export function computePlayerScreenshotDimensions(
  videoWidth: number,
  videoHeight: number,
  maxWidth = PLAYER_SCREENSHOT_MAX_WIDTH,
): { width: number; height: number } | null {
  if (
    !Number.isFinite(videoWidth) ||
    !Number.isFinite(videoHeight) ||
    videoWidth <= 0 ||
    videoHeight <= 0
  ) {
    return null;
  }
  const safeMaxWidth = Math.max(1, Math.round(maxWidth));
  if (videoWidth <= safeMaxWidth) {
    return {
      width: Math.round(videoWidth),
      height: Math.max(1, Math.round(videoHeight)),
    };
  }
  const scale = safeMaxWidth / videoWidth;
  return {
    width: safeMaxWidth,
    height: Math.max(1, Math.round(videoHeight * scale)),
  };
}

function canvasToBlobAsync(
  canvas: HTMLCanvasElement,
  type: string,
  quality?: number,
): Promise<Blob | null> {
  return new Promise((resolve) => {
    canvas.toBlob((blob) => resolve(blob), type, quality);
  });
}

/**
 * Capture a downscaled (`<= 640px` wide) WebP screenshot (with PNG fallback) from a local `<video>`.
 * Local `blob:` URLs are same-origin so canvas export never hits CORS tainting.
 */
export async function captureLocalVideoScreenshot(
  video: HTMLVideoElement,
  maxWidth = PLAYER_SCREENSHOT_MAX_WIDTH,
): Promise<CapturedPlayerBlob | null> {
  const dims = computePlayerScreenshotDimensions(video.videoWidth, video.videoHeight, maxWidth);
  if (!dims) return null;
  const canvas = document.createElement('canvas');
  canvas.width = dims.width;
  canvas.height = dims.height;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  ctx.drawImage(video, 0, 0, dims.width, dims.height);

  const webpBlob = await canvasToBlobAsync(canvas, 'image/webp', 0.82);
  if (webpBlob && webpBlob.type === 'image/webp') {
    return { blob: webpBlob, filename: 'screenshot.webp' };
  }

  const pngBlob = await canvasToBlobAsync(canvas, 'image/png');
  if (!pngBlob) return null;
  return { blob: pngBlob, filename: 'screenshot.png' };
}

export function waitForVideoSeek(
  video: HTMLVideoElement,
  targetSec: number,
  timeoutMs = 1500,
): Promise<void> {
  const clamped = Math.max(0, Number.isFinite(targetSec) ? targetSec : 0);
  if (Math.abs(video.currentTime - clamped) < 0.02 && !video.seeking) {
    return Promise.resolve();
  }

  return new Promise((resolve) => {
    let done = false;
    let timer: ReturnType<typeof setTimeout> | null = null;

    const finish = () => {
      if (done) return;
      done = true;
      if (timer !== null) {
        clearTimeout(timer);
        timer = null;
      }
      video.removeEventListener('seeked', onSeeked);
      resolve();
    };

    const onSeeked = () => finish();
    video.addEventListener('seeked', onSeeked);
    timer = setTimeout(finish, Math.max(50, timeoutMs));
    video.currentTime = clamped;
  });
}

type CaptureStreamVideo = HTMLVideoElement & {
  captureStream?: () => MediaStream;
  mozCaptureStream?: () => MediaStream;
};

function createTrackRecorder(
  stream: MediaStream,
  mimeCandidates: readonly string[],
  extraOptions?: MediaRecorderOptions,
): { recorder: MediaRecorder; fallbackMime: string } | null {
  const mimeType = mimeCandidates.find((m) => MediaRecorder.isTypeSupported(m)) ?? '';
  const optionsWithExtra: MediaRecorderOptions = {
    ...(mimeType ? { mimeType } : {}),
    ...(extraOptions ?? {}),
  };
  try {
    return {
      recorder: new MediaRecorder(stream, optionsWithExtra),
      fallbackMime: mimeType,
    };
  } catch {
    try {
      return {
        recorder: new MediaRecorder(stream, mimeType ? { mimeType } : {}),
        fallbackMime: mimeType,
      };
    } catch {
      return null;
    }
  }
}

/**
 * Record line audio and (optionally) a silent short video clip from a local `<video>` element
 * in a single seek-safe replay pass.
 */
export async function recordLocalLineMedia(
  video: HTMLVideoElement,
  line: Pick<LineOut, 'start_ms' | 'end_ms'>,
  subOffsetMs = 0,
  options?: { includeClip?: boolean },
): Promise<RecordedLineMedia> {
  if (typeof MediaRecorder === 'undefined' || typeof MediaStream === 'undefined') {
    return { audio: null, clip: null };
  }
  const v = video as CaptureStreamVideo;
  const stream =
    typeof v.captureStream === 'function'
      ? v.captureStream()
      : typeof v.mozCaptureStream === 'function'
        ? v.mozCaptureStream()
        : null;
  if (!stream) return { audio: null, clip: null };

  const audioTracks = stream.getAudioTracks();
  const videoTracks = options?.includeClip ? stream.getVideoTracks() : [];
  if (audioTracks.length === 0 && videoTracks.length === 0) {
    return { audio: null, clip: null };
  }

  const audioSetup =
    audioTracks.length > 0
      ? createTrackRecorder(new MediaStream(audioTracks), [
          'audio/webm;codecs=opus',
          'audio/webm',
          'audio/ogg;codecs=opus',
        ])
      : null;

  const clipSetup =
    videoTracks.length > 0
      ? createTrackRecorder(
          new MediaStream(videoTracks),
          ['video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm'],
          { videoBitsPerSecond: 450_000 },
        )
      : null;

  if (!audioSetup && !clipSetup) {
    return { audio: null, clip: null };
  }

  const durationMs = Math.max(800, Math.min(20_000, line.end_ms - line.start_ms + 300));
  const startSec = computePlayerSeekSeconds(line, subOffsetMs);
  const wasPaused = video.paused;
  const origTime = video.currentTime;
  const origRate = video.playbackRate;

  video.playbackRate = 1;
  await waitForVideoSeek(video, startSec);

  return new Promise((resolve) => {
    let audioResult: CapturedPlayerBlob | null = null;
    let clipResult: CapturedPlayerBlob | null = null;
    let remaining = (audioSetup ? 1 : 0) + (clipSetup ? 1 : 0);
    let settled = false;
    let stopTimer: ReturnType<typeof setTimeout> | null = null;

    const cleanupTimers = () => {
      if (stopTimer !== null) {
        clearTimeout(stopTimer);
        stopTimer = null;
      }
      video.removeEventListener('ended', stopAll);
    };

    const finishAll = () => {
      if (settled) return;
      settled = true;
      cleanupTimers();
      video.playbackRate = origRate;
      video.currentTime = origTime;
      if (wasPaused) video.pause();
      resolve({ audio: audioResult, clip: clipResult });
    };

    const markDone = () => {
      remaining -= 1;
      if (remaining <= 0) {
        finishAll();
      }
    };

    const stopTasks: Array<{ start: () => void; finishOnce: () => void; stop: () => void }> = [];

    const stopAll = () => {
      cleanupTimers();
      for (const task of stopTasks) {
        task.stop();
      }
    };

    const wireRecorder = (
      recorder: MediaRecorder,
      chunks: Blob[],
      onComplete: (recordedChunks: Blob[]) => void,
    ): { start: () => void; stop: () => void; finishOnce: () => void } => {
      let recorderDone = false;
      let failed = false;
      // Guard every exit path (onerror followed by onstop, start throw, or stop throw)
      // so one recorder can never decrement `remaining` twice while a sibling still records.
      const finishOnce = () => {
        if (recorderDone) return;
        recorderDone = true;
        markDone();
      };
      recorder.ondataavailable = (ev) => {
        if (ev.data && ev.data.size > 0) chunks.push(ev.data);
      };
      recorder.onerror = () => {
        failed = true;
        if (recorder.state !== 'inactive') {
          try {
            recorder.stop();
            return;
          } catch {
            // Fall through to finishOnce if stop throws synchronously
          }
        }
        finishOnce();
      };
      recorder.onstop = () => {
        if (!failed) {
          onComplete(chunks);
        }
        finishOnce();
      };
      return {
        finishOnce,
        stop: () => {
          if (recorder.state !== 'inactive') {
            try {
              recorder.stop();
            } catch {
              finishOnce();
            }
          }
        },
        start: () => {
          try {
            recorder.start();
          } catch {
            finishOnce();
          }
        },
      };
    };

    if (audioSetup) {
      const task = wireRecorder(audioSetup.recorder, [], (chunks) => {
        if (chunks.length > 0) {
          const finalMime = audioSetup.recorder.mimeType || audioSetup.fallbackMime || 'audio/webm';
          const ext = finalMime.includes('ogg') ? 'ogg' : 'webm';
          audioResult = {
            blob: new Blob(chunks, { type: finalMime }),
            filename: `line-audio.${ext}`,
          };
        }
      });
      stopTasks.push(task);
    }

    if (clipSetup) {
      const task = wireRecorder(clipSetup.recorder, [], (chunks) => {
        if (chunks.length > 0) {
          const finalMime = clipSetup.recorder.mimeType || clipSetup.fallbackMime || 'video/webm';
          clipResult = {
            blob: new Blob(chunks, { type: finalMime }),
            filename: 'line-clip.webm',
          };
        }
      });
      stopTasks.push(task);
    }

    video.addEventListener('ended', stopAll, { once: true });
    stopTimer = setTimeout(stopAll, durationMs);

    for (const task of stopTasks) {
      task.start();
    }
    if (remaining <= 0) {
      finishAll();
      return;
    }
    void video.play().catch(() => {});
  });
}
