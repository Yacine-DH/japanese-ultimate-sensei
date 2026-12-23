// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { LineOut, TokenOut } from '../src/api/client';
import { PlayerOverlay } from '../src/components/player/PlayerOverlay';
import { PlayerTranscriptSidebar } from '../src/components/player/PlayerTranscriptSidebar';
import { PlayerWordPopup } from '../src/components/player/PlayerWordPopup';

function makeToken(overrides: Partial<TokenOut> = {}): TokenOut {
  return {
    surface: '魔法',
    lemma: '魔法',
    lemma_reading: 'まほう',
    pos: '名詞',
    is_content: true,
    is_proper_noun: false,
    word_id: 1,
    status: 'new',
    common: true,
    zipf: 5.0,
    furigana: [{ text: '魔法', ruby: 'まほう' }],
    ...overrides,
  } as TokenOut;
}

function makeLine(id: number, startMs: number, tokens: TokenOut[], text = '魔法を使う'): LineOut {
  return {
    id,
    idx: id,
    start_ms: startMs,
    end_ms: startMs + 2_000,
    text,
    tokens,
    translation_en: 'Use magic',
    translation_de: 'Magie benutzen',
  } as LineOut;
}

describe('player extracted components', () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => {
      root.unmount();
    });
    container.remove();
  });

  it('hides furigana on known/ignored words and highlights top-N content tokens', () => {
    const newTok = makeToken({
      surface: '魔法',
      lemma: '魔法',
      word_id: 1,
      status: 'new',
      zipf: 5.5,
      furigana: [{ text: '魔法', ruby: 'まほう' }],
    });
    const knownTok = makeToken({
      surface: '使う',
      lemma: '使う',
      word_id: 2,
      status: 'known',
      zipf: 6.2,
      furigana: [{ text: '使う', ruby: 'つか' }],
    });
    const ignoredTok = makeToken({
      surface: '今日',
      lemma: '今日',
      word_id: 3,
      status: 'ignored',
      zipf: 6.0,
      furigana: [{ text: '今日', ruby: 'きょう' }],
    });
    const onOpen = vi.fn();
    const line = makeLine(1, 1000, [newTok, knownTok, ignoredTok]);

    act(() => {
      root.render(
        <PlayerOverlay
          activeLines={[line]}
          showRomaji={false}
          glossLang="eng"
          translationMode="en"
          revealedLineId={null}
          pauseOnHover={true}
          onOpenTokenPopup={onOpen}
        />,
      );
    });

    const rtTexts = Array.from(container.querySelectorAll('rt')).map((el) => el.textContent);
    expect(rtTexts).toEqual(['まほう']);

    const tokenSpans = container.querySelectorAll('span.inline-block');
    expect(tokenSpans[0]?.className).toContain('border-sky-400');
    expect(tokenSpans[1]?.className).not.toContain('border-sky-400');
    expect(tokenSpans[2]?.className).not.toContain('border-sky-400');
    expect(container.textContent).toContain('Use magic');

    act(() => {
      tokenSpans[0]?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });
    expect(onOpen).toHaveBeenCalledWith(newTok, line);
  });

  it('fires Known, Ignore, Save, Explain, and Close callbacks from PlayerWordPopup', () => {
    const token = makeToken({ word_id: 77, lemma: '勇者', lemma_reading: 'ゆうしゃ' });
    const line = makeLine(5, 3000, [token]);
    const onClose = vi.fn();
    const onSetStatus = vi.fn();
    const onSaveCard = vi.fn();
    const onExplainLine = vi.fn();

    act(() => {
      root.render(
        <PlayerWordPopup
          token={token}
          line={line}
          isLoading={false}
          pickedSenses={{ lang: 'eng', isFallback: false, senses: [{ glosses: ['hero'] }] } as never}
          capturing={false}
          llmConfigured={true}
          onClose={onClose}
          onSetStatus={onSetStatus}
          onSaveCard={onSaveCard}
          onExplainLine={onExplainLine}
        />,
      );
    });

    expect(container.textContent).toContain('hero');
    const clickByText = (label: string) => {
      const btn = Array.from(container.querySelectorAll('button')).find((b) =>
        b.textContent?.includes(label),
      );
      expect(btn).toBeTruthy();
      act(() => {
        btn!.click();
      });
    };

    clickByText('Known (K)');
    clickByText('Ignore (I)');
    clickByText('Save (S)');
    clickByText('Explain (E)');
    clickByText('✕');

    expect(onSetStatus).toHaveBeenNthCalledWith(1, 77, 'known');
    expect(onSetStatus).toHaveBeenNthCalledWith(2, 77, 'ignored');
    expect(onSaveCard).toHaveBeenCalledWith(token, line);
    expect(onExplainLine).toHaveBeenCalledWith(line);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('renders synced transcript rows and forwards seek clicks with resolved offset', () => {
    const line1 = makeLine(1, 5_000, [], '最初のセリフ');
    const line2 = makeLine(2, 12_000, [], '次のセリフ');
    const onSeek = vi.fn();

    act(() => {
      root.render(
        <PlayerTranscriptSidebar
          lines={[line1, line2]}
          activeIdSet={new Set([2])}
          subOffsetMs={1_000}
          syncPoints={[{ at_ms: 10_000, offset_ms: 2_000 }]}
          onSeek={onSeek}
        />,
      );
    });

    const buttons = Array.from(container.querySelectorAll('button'));
    expect(buttons).toHaveLength(2);
    expect(buttons[1]?.className).toContain('border-torii/70');
    expect(buttons[0]?.textContent).toContain('0:06');
    expect(buttons[1]?.textContent).toContain('0:14');

    act(() => {
      buttons[1]!.click();
    });
    expect(onSeek).toHaveBeenCalledWith(line2, 2_000);
  });
});
