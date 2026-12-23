import {
  AUDIO_MIME_CANDIDATES,
  getVideoCaptureStream,
  pickRecorderMimeType,
  type VideoWithCaptureStream,
} from './capture';
import {
  AUTO_SYNC_ABORT_MESSAGE,
  AUTO_SYNC_MAX_DRIFT_MS,
  type AutoSyncAbortReason,
  type AutoSyncSnapshot,
  type AutoSyncStateMachine,
  checkSyncPlaybackDrift,
  defaultAbortMessage,
} from './auto-sync-model';

export type RecordedSyncSampleResult =
  | {
      ok: true;
      blob: Blob;
      mimeType: string;
      filename: string;
      videoStartMs: number;
    }
  | {
      ok: false;
      reason: AutoSyncAbortReason;
      message: string;
    };

export interface ActiveSyncRecordingHandle {
  promise: Promise<RecordedSyncSampleResult>;
  cancel: (reason?: AutoSyncAbortReason, message?: string) => void;
}

/**
 * Records an audio-only sample (default 45 s) from `<video>.captureStream()` via MediaRecorder.
 * Reads `video_start_ms` inside `MediaRecorder.onstart` and aborts cleanly (without uploading)
 * on pause, seek, playbackRate != 1, buffering > 1 s, or user cancellation.
 */
export function startSyncAudioRecording(params: {
  video: HTMLVideoElement;
  machine: AutoSyncStateMachine;
  onStateChange: (snapshot: AutoSyncSnapshot) => void;
  now?: () => number;
  tickIntervalMs?: number;
  maxDriftMs?: number;
}): ActiveSyncRecordingHandle {
  const { video, machine, onStateChange } = params;
  const now = params.now ?? (() => Date.now());
  const tickIntervalMs = params.tickIntervalMs ?? 250;
  const maxDriftMs = params.maxDriftMs ?? AUTO_SYNC_MAX_DRIFT_MS;

  const initial = machine.startRecording(now(), {
    paused: video.paused,
    ended: video.ended,
    playbackRate: video.playbackRate,
  });
  onStateChange(initial);

  if (initial.phase === 'aborted') {
    return {
      promise: Promise.resolve({
        ok: false,
        reason: initial.abortReason ?? 'paused',
        message: initial.abortMessage ?? AUTO_SYNC_ABORT_MESSAGE,
      }),
      cancel: () => {},
    };
  }

  if (typeof MediaRecorder === 'undefined' || typeof MediaStream === 'undefined') {
    const aborted = machine.abort('unavailable', 'Audio recording is not supported in this browser');
    onStateChange(aborted);
    return {
      promise: Promise.resolve({
        ok: false,
        reason: 'unavailable',
        message: aborted.abortMessage ?? defaultAbortMessage('unavailable'),
      }),
      cancel: () => {},
    };
  }

  const stream = getVideoCaptureStream(video as unknown as VideoWithCaptureStream);
  const audioTracks = stream?.getAudioTracks() ?? [];
  if (!stream || audioTracks.length === 0) {
    const aborted = machine.abort(
      'unavailable',
      'Cannot capture audio from this video (DRM or no audio track)',
    );
    onStateChange(aborted);
    return {
      promise: Promise.resolve({
        ok: false,
        reason: 'unavailable',
        message: aborted.abortMessage ?? defaultAbortMessage('unavailable'),
      }),
      cancel: () => {},
    };
  }

  const mimeType = pickRecorderMimeType(AUDIO_MIME_CANDIDATES);
  let recorder: MediaRecorder;
  try {
    const audioOnlyStream = new MediaStream(audioTracks);
    const options: MediaRecorderOptions = mimeType ? { mimeType } : {};
    recorder = new MediaRecorder(audioOnlyStream, options);
  } catch {
    const aborted = machine.abort('recorder_error', 'Could not start audio recorder');
    onStateChange(aborted);
    return {
      promise: Promise.resolve({
        ok: false,
        reason: 'recorder_error',
        message: aborted.abortMessage ?? defaultAbortMessage('recorder_error'),
      }),
      cancel: () => {},
    };
  }

  let settled = false;
  let finishing = false;
  let recordedVideoStartMs: number | null = null;
  let recordedWallStartMs: number | null = null;
  let lastProgressSec = initial.remainingSeconds;
  const chunks: Blob[] = [];
  let timer: ReturnType<typeof setInterval> | null = null;
  let resolveResult!: (res: RecordedSyncSampleResult) => void;

  const promise = new Promise<RecordedSyncSampleResult>((resolve) => {
    resolveResult = resolve;
  });

  const cleanupListeners = () => {
    if (timer !== null) {
      clearInterval(timer);
      timer = null;
    }
    video.removeEventListener('pause', onPause);
    video.removeEventListener('ended', onEnded);
    video.removeEventListener('seeking', onSeek);
    video.removeEventListener('seeked', onSeek);
    video.removeEventListener('ratechange', onRateChange);
    video.removeEventListener('waiting', onWaiting);
    video.removeEventListener('stalled', onWaiting);
    video.removeEventListener('playing', onPlaying);
    video.removeEventListener('canplay', onPlaying);
  };

  const stopRecorderSilently = () => {
    if (recorder.state !== 'inactive') {
      try {
        recorder.stop();
      } catch {
        // Already stopped
      }
    }
  };

  const abortRecording = (reason: AutoSyncAbortReason, customMessage?: string) => {
    if (settled) return;
    settled = true;
    cleanupListeners();
    const aborted = machine.abort(reason, customMessage);
    onStateChange(aborted);
    stopRecorderSilently();
    resolveResult({
      ok: false,
      reason,
      message: aborted.abortMessage ?? defaultAbortMessage(reason),
    });
  };

  const onPause = () => {
    const next = machine.onPlaybackEvent('pause', now());
    if (next.phase === 'aborted') {
      abortRecording(next.abortReason ?? 'paused', next.abortMessage ?? undefined);
    }
  };
  const onEnded = () => {
    const next = machine.onPlaybackEvent('ended', now());
    if (next.phase === 'aborted') {
      abortRecording(next.abortReason ?? 'ended', next.abortMessage ?? undefined);
    }
  };
  const onSeek = () => {
    const next = machine.onPlaybackEvent('seek', now());
    if (next.phase === 'aborted') {
      abortRecording(next.abortReason ?? 'seeked', next.abortMessage ?? undefined);
    }
  };
  const onRateChange = () => {
    const next = machine.onPlaybackEvent('ratechange', now(), video.playbackRate);
    if (next.phase === 'aborted') {
      abortRecording(next.abortReason ?? 'rate_changed', next.abortMessage ?? undefined);
    }
  };
  const onWaiting = () => {
    machine.onPlaybackEvent('waiting', now());
  };
  const onPlaying = () => {
    machine.onPlaybackEvent('playing', now());
  };

  video.addEventListener('pause', onPause);
  video.addEventListener('ended', onEnded);
  video.addEventListener('seeking', onSeek);
  video.addEventListener('seeked', onSeek);
  video.addEventListener('ratechange', onRateChange);
  video.addEventListener('waiting', onWaiting);
  video.addEventListener('stalled', onWaiting);
  video.addEventListener('playing', onPlaying);
  video.addEventListener('canplay', onPlaying);

  recorder.ondataavailable = (ev) => {
    if (ev.data && ev.data.size > 0) {
      chunks.push(ev.data);
    }
  };

  recorder.onstart = () => {
    if (settled) return;
    const startWall = now();
    recordedWallStartMs = startWall;
    recordedVideoStartMs = Math.max(0, Math.round(video.currentTime * 1000));
    const started = machine.markRecorderStarted(recordedVideoStartMs, startWall);
    lastProgressSec = started.remainingSeconds;
    onStateChange(started);
  };

  recorder.onerror = () => {
    abortRecording('recorder_error', 'Audio recording error');
  };

  recorder.onstop = () => {
    if (settled) return;
    settled = true;
    cleanupListeners();
    if (!finishing) {
      const aborted = machine.abort('recorder_error', 'Audio recording stopped unexpectedly');
      onStateChange(aborted);
      resolveResult({
        ok: false,
        reason: 'recorder_error',
        message: aborted.abortMessage ?? defaultAbortMessage('recorder_error'),
      });
      return;
    }
    if (chunks.length === 0) {
      const aborted = machine.abort('recorder_error', 'No audio data captured');
      onStateChange(aborted);
      resolveResult({
        ok: false,
        reason: 'recorder_error',
        message: aborted.abortMessage ?? defaultAbortMessage('recorder_error'),
      });
      return;
    }
    if (recordedVideoStartMs !== null && recordedWallStartMs !== null) {
      const drift = checkSyncPlaybackDrift({
        videoStartMs: recordedVideoStartMs,
        videoEndMs: Math.max(0, Math.round(video.currentTime * 1000)),
        wallStartMs: recordedWallStartMs,
        wallEndMs: now(),
        maxDriftMs,
      });
      if (!drift.ok) {
        const aborted = machine.abort('drifted');
        onStateChange(aborted);
        resolveResult({
          ok: false,
          reason: 'drifted',
          message: aborted.abortMessage ?? AUTO_SYNC_ABORT_MESSAGE,
        });
        return;
      }
    }
    const finalMime = recorder.mimeType || mimeType || 'audio/webm';
    const blob = new Blob(chunks, { type: finalMime });
    const filename = finalMime.includes('ogg') ? 'sync-sample.ogg' : 'sync-sample.webm';
    const fallbackStartMs = Math.max(0, Math.round(video.currentTime * 1000 - machine.durationMs));
    resolveResult({
      ok: true,
      blob,
      mimeType: finalMime,
      filename,
      videoStartMs: recordedVideoStartMs ?? fallbackStartMs,
    });
  };

  try {
    recorder.start(1000);
  } catch {
    abortRecording('recorder_error', 'Could not start audio recorder');
    return { promise, cancel: () => {} };
  }

  timer = setInterval(() => {
    if (settled || finishing) return;
    const { snapshot, completed } = machine.tick(now(), {
      paused: video.paused,
      ended: video.ended,
      playbackRate: video.playbackRate,
    });
    if (snapshot.phase === 'aborted') {
      abortRecording(snapshot.abortReason ?? 'buffered', snapshot.abortMessage ?? undefined);
      return;
    }
    if (snapshot.remainingSeconds !== lastProgressSec) {
      lastProgressSec = snapshot.remainingSeconds;
      onStateChange(snapshot);
    }
    if (completed) {
      finishing = true;
      cleanupListeners();
      stopRecorderSilently();
    }
  }, tickIntervalMs);

  return {
    promise,
    cancel: (reason: AutoSyncAbortReason = 'cancelled', customMessage?: string) => {
      abortRecording(reason, customMessage);
    },
  };
}
