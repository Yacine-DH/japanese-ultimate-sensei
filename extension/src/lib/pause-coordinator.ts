export type PauseReason = 'hover' | 'explain';

export interface PausableVideo {
  readonly paused: boolean;
  pause(): void;
  play(): Promise<void> | void;
}

/**
 * Tracks named overlay-initiated pause reasons so overlapping UI elements
 * (hover popup + explain panel) do not fight over playback state, and manual
 * pauses initiated by the user are never overridden on resume.
 */
export class VideoPauseCoordinator {
  private readonly reasons = new Set<PauseReason>();

  hasReason(reason: PauseReason): boolean {
    return this.reasons.has(reason);
  }

  hasAny(): boolean {
    return this.reasons.size > 0;
  }

  requestPause(video: PausableVideo | null, reason: PauseReason): boolean {
    if (!video) return false;
    if (this.reasons.has(reason)) return true;
    if (this.reasons.size > 0) {
      if (!video.paused) {
        video.pause();
      }
      this.reasons.add(reason);
      return true;
    }
    if (!video.paused) {
      video.pause();
      this.reasons.add(reason);
      return true;
    }
    return false;
  }

  transfer(from: PauseReason, to: PauseReason): boolean {
    if (!this.reasons.has(from)) {
      return false;
    }
    this.reasons.delete(from);
    this.reasons.add(to);
    return true;
  }

  clearReason(reason: PauseReason): boolean {
    return this.reasons.delete(reason);
  }

  releasePause(video: PausableVideo | null, reason: PauseReason): boolean {
    if (!this.reasons.delete(reason)) {
      return false;
    }
    if (this.reasons.size > 0 || !video) {
      return false;
    }
    void Promise.resolve(video.play()).catch(() => {
      // Ignore autoplay restriction errors
    });
    return true;
  }

  reset(): void {
    this.reasons.clear();
  }
}
