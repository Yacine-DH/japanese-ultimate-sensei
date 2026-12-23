export interface RichToastOptions {
  title: string;
  hint?: string;
  meta?: string;
  durationMs?: number;
  actionLabel?: string;
  onAction?: () => void;
}

export class OverlayToastController {
  private timer: ReturnType<typeof setTimeout> | null = null;

  constructor(
    private readonly getToastEl: () => HTMLDivElement | null,
    private readonly onStateReset?: () => void,
  ) {}

  hide(): void {
    if (this.timer !== null) {
      clearTimeout(this.timer);
      this.timer = null;
    }
    this.onStateReset?.();
    this.getToastEl()?.classList.remove('visible', 'interactive');
  }

  show(text: string, durationMs = 1600): void {
    const toastEl = this.getToastEl();
    if (!toastEl) return;
    this.onStateReset?.();
    toastEl.innerHTML = '';
    toastEl.classList.remove('interactive');
    toastEl.textContent = text;
    toastEl.classList.add('visible');
    this.scheduleAutoHide(durationMs);
  }

  showRich(options: RichToastOptions): void {
    const toastEl = this.getToastEl();
    if (!toastEl) return;
    this.onStateReset?.();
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
        this.hide();
      });

      actions.append(actionBtn, dismissBtn);
      wrap.appendChild(actions);
    }

    toastEl.appendChild(wrap);
    toastEl.classList.add('visible');
    this.scheduleAutoHide(options.durationMs ?? (isInteractive ? 15_000 : 4000));
  }

  showSaved(title: string, subtitle: string, thumbnailDataUrl: string | null): void {
    const toastEl = this.getToastEl();
    if (!toastEl) return;
    this.onStateReset?.();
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
    this.scheduleAutoHide(2800);
  }

  private scheduleAutoHide(durationMs: number): void {
    if (this.timer !== null) {
      clearTimeout(this.timer);
    }
    this.timer = setTimeout(() => {
      this.hide();
    }, durationMs);
  }
}
