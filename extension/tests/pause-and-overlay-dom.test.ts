// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { OVERLAY_SHADOW_CSS } from '../src/content/overlay-styles';
import { OverlayToastController } from '../src/content/overlay-toast';
import { OVERLAY_DEFAULT_BOTTOM_PX } from '../src/lib/overlay-position';
import { VideoPauseCoordinator, type PausableVideo } from '../src/lib/pause-coordinator';

function createFakeVideo(initialPaused = false): PausableVideo & {
  pauseCount: number;
  playCount: number;
} {
  let paused = initialPaused;
  const video = {
    pauseCount: 0,
    playCount: 0,
    get paused() {
      return paused;
    },
    pause() {
      this.pauseCount += 1;
      paused = true;
    },
    play() {
      this.playCount += 1;
      paused = false;
      return Promise.resolve();
    },
  };
  return video;
}

describe('VideoPauseCoordinator', () => {
  it('tracks overlapping pause/resume ownership without prematurely resuming', () => {
    const coord = new VideoPauseCoordinator();
    const video = createFakeVideo(false);

    expect(coord.requestPause(video, 'hover')).toBe(true);
    expect(video.paused).toBe(true);
    expect(video.pauseCount).toBe(1);

    expect(coord.requestPause(video, 'explain')).toBe(true);
    expect(video.pauseCount).toBe(1);

    expect(coord.releasePause(video, 'hover')).toBe(false);
    expect(video.paused).toBe(true);
    expect(video.playCount).toBe(0);

    expect(coord.releasePause(video, 'explain')).toBe(true);
    expect(video.paused).toBe(false);
    expect(video.playCount).toBe(1);
    expect(coord.hasAny()).toBe(false);
  });

  it('re-pauses when a second reason joins after playback resumed externally', () => {
    const coord = new VideoPauseCoordinator();
    const video = createFakeVideo(false);

    expect(coord.requestPause(video, 'hover')).toBe(true);
    expect(video.pauseCount).toBe(1);
    // Simulate external resume while stale 'hover' reason is still held
    video.play();
    expect(video.paused).toBe(false);

    expect(coord.requestPause(video, 'explain')).toBe(true);
    expect(video.paused).toBe(true);
    expect(video.pauseCount).toBe(2);
  });

  it('transfers ownership cleanly from hover to explain', () => {
    const coord = new VideoPauseCoordinator();
    const video = createFakeVideo(false);

    coord.requestPause(video, 'hover');
    expect(coord.transfer('hover', 'explain')).toBe(true);
    expect(coord.hasReason('hover')).toBe(false);
    expect(coord.hasReason('explain')).toBe(true);

    expect(coord.releasePause(video, 'hover')).toBe(false);
    expect(video.playCount).toBe(0);
    expect(coord.releasePause(video, 'explain')).toBe(true);
    expect(video.playCount).toBe(1);
  });

  it('preserves manual pauses initiated by the user', () => {
    const coord = new VideoPauseCoordinator();
    const video = createFakeVideo(true);

    expect(coord.requestPause(video, 'hover')).toBe(false);
    expect(coord.hasAny()).toBe(false);
    expect(video.pauseCount).toBe(0);

    expect(coord.transfer('hover', 'explain')).toBe(false);
    expect(coord.releasePause(video, 'hover')).toBe(false);
    expect(coord.releasePause(video, 'explain')).toBe(false);
    expect(video.paused).toBe(true);
    expect(video.playCount).toBe(0);
  });

  it('clears state on reset and clearReason without resuming playback', () => {
    const coord = new VideoPauseCoordinator();
    const video = createFakeVideo(false);

    coord.requestPause(video, 'hover');
    expect(coord.clearReason('hover')).toBe(true);
    expect(coord.releasePause(video, 'hover')).toBe(false);
    expect(video.playCount).toBe(0);

    video.play();
    const playsBeforeReset = video.playCount;
    coord.requestPause(video, 'explain');
    coord.reset();
    expect(coord.hasAny()).toBe(false);
    expect(coord.releasePause(video, 'explain')).toBe(false);
    expect(video.playCount).toBe(playsBeforeReset);
  });

  it('handles null videos and swallowed play rejections safely', async () => {
    const coord = new VideoPauseCoordinator();
    expect(coord.requestPause(null, 'hover')).toBe(false);
    expect(coord.releasePause(null, 'hover')).toBe(false);

    let paused = false;
    const video: PausableVideo = {
      get paused() {
        return paused;
      },
      pause() {
        paused = true;
      },
      play() {
        return Promise.reject(new Error('autoplay blocked'));
      },
    };
    coord.requestPause(video, 'explain');
    expect(coord.releasePause(video, 'explain')).toBe(true);
    await Promise.resolve();
  });
});

describe('OVERLAY_SHADOW_CSS & OverlayToastController', () => {
  afterEach(() => {
    vi.useRealTimers();
    document.body.innerHTML = '';
  });

  it('mounts extracted Shadow DOM stylesheet with expected rules', () => {
    const host = document.createElement('div');
    const shadow = host.attachShadow({ mode: 'open' });
    const style = document.createElement('style');
    style.textContent = OVERLAY_SHADOW_CSS;
    shadow.appendChild(style);
    document.body.appendChild(host);

    const mounted = shadow.querySelector('style')?.textContent ?? '';
    expect(mounted).toContain('.sensei-overlay-root');
    expect(mounted).toContain(`padding-bottom: ${OVERLAY_DEFAULT_BOTTOM_PX}px;`);
    expect(mounted).toContain('.sensei-toast.visible.interactive');
    expect(mounted).toContain('.sensei-explain-panel.visible');
  });

  it('renders plain, rich interactive, and saved toasts and clears timers on hide', () => {
    vi.useFakeTimers();
    const host = document.createElement('div');
    const shadow = host.attachShadow({ mode: 'open' });
    const toastEl = document.createElement('div');
    toastEl.className = 'sensei-toast';
    shadow.appendChild(toastEl);
    document.body.appendChild(host);

    const onStateReset = vi.fn();
    const onAction = vi.fn();
    const controller = new OverlayToastController(() => toastEl, onStateReset);

    controller.show('Replay line', 1000);
    expect(toastEl.textContent).toBe('Replay line');
    expect(toastEl.classList.contains('visible')).toBe(true);
    expect(toastEl.classList.contains('interactive')).toBe(false);
    expect(onStateReset).toHaveBeenCalledTimes(1);

    vi.advanceTimersByTime(1000);
    expect(toastEl.classList.contains('visible')).toBe(false);

    controller.showRich({
      title: 'Sync ready',
      hint: 'Click to apply',
      meta: '+1.2 s',
      actionLabel: 'Apply',
      onAction,
    });
    expect(toastEl.classList.contains('visible')).toBe(true);
    expect(toastEl.classList.contains('interactive')).toBe(true);
    expect(toastEl.querySelector('.sensei-toast-hint')?.textContent).toBe('Click to apply');
    expect(toastEl.querySelector('.sensei-toast-meta')?.textContent).toBe('+1.2 s');

    (toastEl.querySelector('.sensei-toast-btn') as HTMLButtonElement).click();
    expect(onAction).toHaveBeenCalledTimes(1);

    (toastEl.querySelector('.sensei-toast-close') as HTMLButtonElement).click();
    expect(toastEl.classList.contains('visible')).toBe(false);
    expect(toastEl.classList.contains('interactive')).toBe(false);

    controller.showSaved('Saved card', '食べる', 'data:image/png;base64,AAA=');
    expect(toastEl.querySelector('img.sensei-toast-thumb')?.getAttribute('src')).toBe(
      'data:image/png;base64,AAA=',
    );
    expect(toastEl.querySelector('.sensei-toast-meta')?.textContent).toBe('食べる');
    vi.advanceTimersByTime(2800);
    expect(toastEl.classList.contains('visible')).toBe(false);
  });
});
