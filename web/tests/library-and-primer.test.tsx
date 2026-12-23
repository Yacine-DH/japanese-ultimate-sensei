// @vitest-environment happy-dom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { MissedWord } from '../src/api/client';
import { PreWatchPrimer } from '../src/components/PreWatchPrimer';
import { EpisodeUnderstandingBar } from '../src/pages/LibraryPage';

function makeMissedWord(id: number, lemma: string, reading: string): MissedWord {
  return {
    word: {
      id,
      lemma,
      reading,
      pos: '名詞',
      jmdict_id: null,
      common: true,
      zipf: 5.0,
      status: 'new',
      occurrences: 4,
    },
    score: 9.5,
    anime_occurrences: 8,
    example: { line_id: 200 + id, text: `${lemma}の例`, start_ms: 15_000 },
    gloss_en: lemma === '魔法' ? 'magic' : 'hero',
    gloss_de: lemma === '魔法' ? 'Magie' : 'Held',
  } as unknown as MissedWord;
}

describe('EpisodeUnderstandingBar and PreWatchPrimer integration', () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    localStorage.clear();
    localStorage.setItem(
      'sensei_web_settings',
      JSON.stringify({
        serverUrl: 'http://sensei.local:8000',
        apiToken: 'test-token',
        glossLang: 'eng',
        romaji: false,
      }),
    );
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => {
      root.unmount();
    });
    container.remove();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('defers understanding fetch until IntersectionObserver fires and skips skeleton when warm-cached', async () => {
    const callbacks: Array<(entries: IntersectionObserverEntry[]) => void> = [];
    class FakeIntersectionObserver {
      constructor(cb: (entries: IntersectionObserverEntry[]) => void) {
        callbacks.push(cb);
      }
      observe() {}
      disconnect() {}
    }
    vi.stubGlobal('IntersectionObserver', FakeIntersectionObserver);

    const fetchMock = vi.fn(async (_input: RequestInfo | URL) =>
      new Response(
        JSON.stringify({
          total_tokens: 100,
          known_tokens: 82,
          learning_tokens: 8,
          token_pct: 82,
          unique_words: 50,
          known_unique: 41,
          learning_unique: 4,
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      ),
    );
    vi.stubGlobal('fetch', fetchMock);

    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });

    act(() => {
      root.render(
        <QueryClientProvider client={queryClient}>
          <EpisodeUnderstandingBar episodeId={12} />
        </QueryClientProvider>,
      );
    });

    expect(container.textContent).toContain('Calculating understanding...');
    expect(fetchMock).toHaveBeenCalledTimes(0);

    // Fire intersection observer
    act(() => {
      callbacks[0]!([{ isIntersecting: true } as IntersectionObserverEntry]);
    });

    await vi.waitFor(() => {
      expect(container.textContent).toContain('82.0% understood');
    });
    expect(container.textContent).toContain('41/50 unique words');
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(String(fetchMock.mock.calls[0]?.[0] ?? '')).toContain('/episodes/12/understanding');

    // Remount under same warm QueryClient before the new observer fires
    act(() => {
      root.unmount();
    });
    root = createRoot(container);
    act(() => {
      root.render(
        <QueryClientProvider client={queryClient}>
          <EpisodeUnderstandingBar episodeId={12} />
        </QueryClientProvider>,
      );
    });

    expect(container.textContent).toContain('82.0% understood');
    expect(container.textContent).toContain('41/50 unique words');
    expect(container.textContent).not.toContain('Calculating understanding...');
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('loads missed words without calling /reviews/due, creates cards on Learn, and marks Known', async () => {
    const calls: Array<{ url: string; method: string; body?: string }> = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        const method = init?.method ?? 'GET';
        calls.push({ url, method, body: typeof init?.body === 'string' ? init.body : undefined });

        if (url.includes('/episodes/12/missed')) {
          return new Response(
            JSON.stringify([
              makeMissedWord(11, '魔法', 'まほう'),
              makeMissedWord(22, '勇者', 'ゆうしゃ'),
            ]),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          );
        }
        if (url.endsWith('/cards') && method === 'POST') {
          return new Response(
            JSON.stringify({ id: 501, word_id: 11, created: true }),
            { status: 201, headers: { 'Content-Type': 'application/json' } },
          );
        }
        if (url.includes('/words/22/status') && method === 'POST') {
          return new Response(
            JSON.stringify({
              id: 22,
              lemma: '勇者',
              reading: 'ゆうしゃ',
              pos: '名詞',
              status: 'known',
              common: true,
              occurrences: 3,
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          );
        }
        return new Response(JSON.stringify({}), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }),
    );

    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });

    act(() => {
      root.render(
        <QueryClientProvider client={queryClient}>
          <PreWatchPrimer
            episodeId={12}
            lines={[]}
            understanding={undefined}
            glossLang="eng"
            onClose={vi.fn()}
          />
        </QueryClientProvider>,
      );
    });

    await vi.waitFor(() => {
      expect(container.textContent).toContain('魔法');
      expect(container.textContent).toContain('勇者');
    });
    expect(calls.some((c) => c.url.includes('/episodes/12/missed'))).toBe(true);
    expect(calls.some((c) => c.url.includes('/reviews/due'))).toBe(false);

    const learnButtons = Array.from(container.querySelectorAll('button')).filter(
      (b) => b.textContent?.trim() === 'Learn',
    );
    expect(learnButtons.length).toBeGreaterThanOrEqual(2);
    act(() => {
      learnButtons[0]!.click();
    });
    await vi.waitFor(() => {
      expect(calls.some((c) => c.method === 'POST' && c.url.endsWith('/cards'))).toBe(true);
    });
    const cardPost = calls.find((c) => c.method === 'POST' && c.url.endsWith('/cards'));
    expect(JSON.parse(cardPost!.body ?? '{}')).toMatchObject({ word_id: 11 });

    const knownButtons = Array.from(container.querySelectorAll('button')).filter(
      (b) => b.textContent?.trim() === 'I know it',
    );
    expect(knownButtons.length).toBeGreaterThanOrEqual(1);
    act(() => {
      knownButtons[knownButtons.length - 1]!.click();
    });
    await vi.waitFor(() => {
      expect(calls.some((c) => c.method === 'POST' && c.url.includes('/words/22/status'))).toBe(
        true,
      );
    });
    const statusPost = calls.find(
      (c) => c.method === 'POST' && c.url.includes('/words/22/status'),
    );
    expect(JSON.parse(statusPost!.body ?? '{}')).toMatchObject({ status: 'known' });
  });
});
