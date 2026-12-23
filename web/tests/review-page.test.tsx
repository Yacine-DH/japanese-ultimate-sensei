// @vitest-environment happy-dom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ReviewCard } from '../src/api/client';
import { ReviewPage } from '../src/pages/ReviewPage';

function makeDueCard(
  cardId = 101,
  wordId = 55,
  lemma = '魔法',
  reading = 'まほう',
  sentence = '魔法を使う',
  translationEn = 'Use magic',
): ReviewCard {
  return {
    card: {
      id: cardId,
      word_id: wordId,
      line_id: 9,
      sentence,
      translation: null,
      due: '2026-12-23T00:00:00Z',
      stability: 1,
      difficulty: 5,
      reps: 0,
      lapses: 0,
      state: 'new',
      created_at: '2026-12-22T00:00:00Z',
    },
    word: {
      id: wordId,
      lemma,
      reading,
      pos: '名詞',
      jmdict_id: 1,
      common: true,
      zipf: 5.1,
      status: 'learning',
      occurrences: 10,
    },
    line: {
      id: 9,
      idx: 1,
      start_ms: 5_000,
      end_ms: 8_000,
      text: sentence,
      romaji: 'romaji',
      tokens: [
        {
          surface: lemma,
          lemma,
          reading,
          lemma_reading: reading,
          romaji: 'romaji',
          pos: '名詞',
          pos_detail: [],
          furigana: [{ text: lemma, ruby: reading }],
          is_content: true,
          is_proper_noun: false,
          word_id: wordId,
          status: 'learning',
          common: true,
          zipf: 5.1,
        },
      ],
      translation_en: translationEn,
      translation_de: 'Magie benutzen',
    },
    gloss_en: 'magic',
    gloss_de: 'Magie',
    media: [],
    next_due: {
      '1': '2026-12-23T00:01:00Z',
      '2': '2026-12-23T00:10:00Z',
      '3': '2026-12-24T00:00:00Z',
      '4': '2026-12-27T00:00:00Z',
    },
  } as unknown as ReviewCard;
}

const flushEffects = () =>
  act(async () => {
    await new Promise((r) => setTimeout(r, 0));
  });

describe('ReviewPage integration', () => {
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

  function renderPage() {
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    act(() => {
      root.render(
        <QueryClientProvider client={queryClient}>
          <MemoryRouter initialEntries={['/review']}>
            <ReviewPage />
          </MemoryRouter>
        </QueryClientProvider>,
      );
    });
  }

  it('loads due cards, reveals and rates via hotkeys and clicks, and shows Session Complete', async () => {
    const calls: Array<{ url: string; method: string; body?: string }> = [];
    const ratedCardIds = new Set<number>();
    const allCards = [
      makeDueCard(101, 55, '魔法', 'まほう', '魔法を使う', 'Use magic'),
      makeDueCard(102, 56, '勇者', 'ゆうしゃ', '勇者の旅', 'The hero travels'),
    ];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        const method = init?.method ?? 'GET';
        calls.push({ url, method, body: typeof init?.body === 'string' ? init.body : undefined });
        if (url.includes('/reviews/due')) {
          const remaining = allCards.filter((c) => !ratedCardIds.has(c.card.id));
          return new Response(
            JSON.stringify({
              cards: remaining,
              due_total: remaining.length,
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          );
        }
        if (url.endsWith('/reviews') && method === 'POST') {
          const parsed = JSON.parse(String(init?.body ?? '{}')) as {
            card_id: number;
            rating: number;
          };
          ratedCardIds.add(parsed.card_id);
          return new Response(
            JSON.stringify({
              card_id: parsed.card_id,
              rating: parsed.rating,
              due: '2026-12-24T00:00:00Z',
              state: 'review',
              graduated: false,
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          );
        }
        return new Response('Not Found', { status: 404 });
      }),
    );

    renderPage();
    await vi.waitFor(() => {
      expect(container.textContent).toContain('Show Answer');
    });
    await flushEffects();
    expect(container.textContent).not.toContain('Use magic');

    // Card 1: reveal with Space hotkey
    act(() => {
      window.dispatchEvent(new window.KeyboardEvent('keydown', { code: 'Space', bubbles: true }));
    });
    await vi.waitFor(() => {
      expect(container.textContent).toContain('Use magic');
      expect(container.textContent).toContain('Good');
    });
    await flushEffects();

    // Card 1: rate Good with Digit3 hotkey
    act(() => {
      window.dispatchEvent(new window.KeyboardEvent('keydown', { code: 'Digit3', bubbles: true }));
    });
    await vi.waitFor(() => {
      expect(container.textContent).toContain('勇者');
      expect(container.textContent).toContain('Show Answer');
    });
    await flushEffects();

    // Card 2: reveal and rate Good via button clicks
    const showBtn = Array.from(container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Show Answer'),
    );
    expect(showBtn).toBeTruthy();
    act(() => {
      showBtn!.click();
    });
    await vi.waitFor(() => {
      expect(container.textContent).toContain('The hero travels');
    });
    const goodBtn = Array.from(container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Good'),
    );
    expect(goodBtn).toBeTruthy();
    act(() => {
      goodBtn!.click();
    });
    await vi.waitFor(() => {
      expect(container.textContent).toContain('Session Complete!');
    });
    await flushEffects();
    expect(container.textContent).toContain('Session Complete!');

    const reviewPosts = calls
      .filter((c) => c.method === 'POST' && c.url.endsWith('/reviews'))
      .map((c) => JSON.parse(c.body ?? '{}') as { card_id: number; rating: number });
    expect(reviewPosts).toHaveLength(2);
    expect(reviewPosts[0]).toMatchObject({ card_id: 101, rating: 3 });
    expect(reviewPosts[1]).toMatchObject({ card_id: 102, rating: 3 });
  });

  it('shows All Caught Up when there are no due cards', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        new Response(JSON.stringify({ cards: [], due_total: 0 }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        }),
      ),
    );

    renderPage();
    await vi.waitFor(() => {
      expect(container.textContent).toContain('All Caught Up!');
    });
  });
});
