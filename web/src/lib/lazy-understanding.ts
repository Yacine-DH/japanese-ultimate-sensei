export const DEFAULT_UNDERSTANDING_CONCURRENCY = 4;

function createAbortError(): Error {
  if (typeof DOMException !== 'undefined') {
    return new DOMException('Aborted', 'AbortError');
  }
  const err = new Error('Aborted');
  err.name = 'AbortError';
  return err;
}

export interface ConcurrencyLimiter {
  run<T>(fn: (signal?: AbortSignal) => Promise<T>, signal?: AbortSignal): Promise<T>;
  readonly pendingCount: () => number;
  readonly activeCount: () => number;
}

/**
 * Caps concurrent in-flight requests (default 4) and drops queued requests immediately if
 * their `AbortSignal` fires before a slot opens (e.g. when navigating away from `/library`).
 */
export function createConcurrencyLimiter(
  maxConcurrent = DEFAULT_UNDERSTANDING_CONCURRENCY,
): ConcurrencyLimiter {
  const limit = Math.max(1, Math.floor(maxConcurrent));
  let active = 0;

  interface QueuedTask {
    start: () => void;
    cancel: () => void;
  }
  const queue: QueuedTask[] = [];

  function pump(): void {
    while (active < limit && queue.length > 0) {
      const next = queue.shift();
      next?.start();
    }
  }

  function run<T>(fn: (signal?: AbortSignal) => Promise<T>, signal?: AbortSignal): Promise<T> {
    if (signal?.aborted) {
      return Promise.reject(createAbortError());
    }

    return new Promise<T>((resolve, reject) => {
      let settled = false;
      let abortListener: (() => void) | null = null;

      const detachAbort = () => {
        if (signal && abortListener) {
          signal.removeEventListener('abort', abortListener);
          abortListener = null;
        }
      };

      const start = () => {
        if (settled) return;
        detachAbort();
        if (signal?.aborted) {
          settled = true;
          reject(createAbortError());
          pump();
          return;
        }
        active += 1;
        Promise.resolve()
          .then(() => fn(signal))
          .then(
            (val) => {
              settled = true;
              resolve(val);
            },
            (err) => {
              settled = true;
              reject(err);
            },
          )
          .finally(() => {
            active -= 1;
            pump();
          });
      };

      const task: QueuedTask = {
        start,
        cancel: () => {
          if (settled) return;
          settled = true;
          detachAbort();
          const idx = queue.indexOf(task);
          if (idx >= 0) {
            queue.splice(idx, 1);
          }
          reject(createAbortError());
        },
      };

      if (active < limit) {
        start();
      } else {
        if (signal) {
          abortListener = () => task.cancel();
          signal.addEventListener('abort', abortListener, { once: true });
        }
        queue.push(task);
      }
    });
  }

  return {
    run,
    pendingCount: () => queue.length,
    activeCount: () => active,
  };
}

/**
 * Triggers `onVisible()` once when `element` approaches or enters the viewport (using
 * `IntersectionObserver` with a generous `200px` vertical margin), falling back immediately
 * when `IntersectionObserver` is unavailable.
 */
export function observeOnceInView(
  element: Element | null,
  onVisible: () => void,
  options?: { rootMargin?: string },
): () => void {
  if (!element) {
    return () => {};
  }
  if (typeof IntersectionObserver === 'undefined') {
    onVisible();
    return () => {};
  }

  let fired = false;
  const observer = new IntersectionObserver(
    (entries) => {
      if (fired) return;
      if (entries.some((entry) => entry.isIntersecting || entry.intersectionRatio > 0)) {
        fired = true;
        observer.disconnect();
        onVisible();
      }
    },
    { rootMargin: options?.rootMargin ?? '200px 0px' },
  );

  observer.observe(element);
  return () => {
    observer.disconnect();
  };
}
