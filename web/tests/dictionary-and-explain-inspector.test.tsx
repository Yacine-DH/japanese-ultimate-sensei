// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { LineExplanation, LineOut } from '../src/api/client';
import {
  DictionaryEntriesList,
  type DictionaryEntryItem,
} from '../src/components/DictionaryEntriesList';
import { ExplainLineInspector } from '../src/components/ExplainLineInspector';
import { downloadBlobFile } from '../src/lib/anki-export';

const SAMPLE_ENTRY: DictionaryEntryItem = {
  id: 1,
  kanji: ['魔法'],
  kana: ['まほう'],
  senses: {
    eng: [{ glosses: ['magic', 'witchcraft'], pos: ['noun'] }],
    ger: [{ glosses: ['Magie', 'Zauberei'], pos: ['noun'] }],
  },
} as unknown as DictionaryEntryItem;

const SAMPLE_LINE: LineOut = {
  id: 7,
  idx: 1,
  start_ms: 65_000,
  end_ms: 68_000,
  text: '魔法を使う',
  romaji: '',
  tokens: [],
  translation_en: null,
  translation_de: null,
} as LineOut;

describe('DictionaryEntriesList, ExplainLineInspector, and anki-export', () => {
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
    vi.restoreAllMocks();
  });

  it('selects EN and DE senses cleanly in DictionaryEntriesList', () => {
    act(() => {
      root.render(
        <DictionaryEntriesList
          isLoading={false}
          isError={false}
          error={null}
          entries={[SAMPLE_ENTRY]}
          glossLang="eng"
        />,
      );
    });
    expect(container.textContent).toContain('magic; witchcraft');
    expect(container.textContent).toContain('eng');

    act(() => {
      root.render(
        <DictionaryEntriesList
          isLoading={false}
          isError={false}
          error={null}
          entries={[SAMPLE_ENTRY]}
          glossLang="ger"
        />,
      );
    });
    expect(container.textContent).toContain('Magie; Zauberei');
    expect(container.textContent).toContain('ger');

    const enOnlyEntry: DictionaryEntryItem = {
      id: 2,
      kanji: ['勇者'],
      kana: ['ゆうしゃ'],
      senses: {
        eng: [{ glosses: ['hero'], pos: ['noun'], misc: [] }],
        ger: [],
      },
    };
    act(() => {
      root.render(
        <DictionaryEntriesList
          isLoading={false}
          isError={false}
          error={null}
          entries={[enOnlyEntry]}
          glossLang="ger"
        />,
      );
    });
    expect(container.textContent).toContain('hero');
    expect(container.textContent).toContain('eng');

    act(() => {
      root.render(
        <DictionaryEntriesList
          isLoading={true}
          isError={false}
          error={null}
          entries={undefined}
          glossLang="eng"
        />,
      );
    });
    expect(container.textContent).toContain('Looking up in JMdict...');

    act(() => {
      root.render(
        <DictionaryEntriesList
          isLoading={false}
          isError={true}
          error={new Error('Dictionary offline')}
          entries={undefined}
          glossLang="eng"
        />,
      );
    });
    expect(container.textContent).toContain('Dictionary offline');

    act(() => {
      root.render(
        <DictionaryEntriesList
          isLoading={false}
          isError={false}
          error={null}
          entries={[]}
          glossLang="eng"
        />,
      );
    });
    expect(container.textContent).toContain('No dictionary entries found.');
  });

  it('renders loading, cached/regenerate, error/retry, and idle states in ExplainLineInspector', () => {
    const onClose = vi.fn();
    const onRequestExplain = vi.fn();

    act(() => {
      root.render(
        <ExplainLineInspector
          line={SAMPLE_LINE}
          llmLang="en"
          llmConfigured={true}
          isExplaining={true}
          error={null}
          explanation={null}
          onClose={onClose}
          onRequestExplain={onRequestExplain}
        />,
      );
    });
    expect(container.textContent).toContain('Explaining this line…');
    expect(container.textContent).toContain('01:05');

    const cachedExplanation: LineExplanation = {
      line_id: 7,
      lang: 'en',
      model: 'local-model',
      cached: true,
      text: '**Grammar:** polite form',
    } as LineExplanation;
    act(() => {
      root.render(
        <ExplainLineInspector
          line={SAMPLE_LINE}
          llmLang="en"
          llmConfigured={true}
          isExplaining={false}
          error={null}
          explanation={cachedExplanation}
          onClose={onClose}
          onRequestExplain={onRequestExplain}
        />,
      );
    });
    expect(container.textContent).toContain('local-model · Cached');
    expect(container.textContent).toContain('Regenerate');

    const regenBtn = Array.from(container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Regenerate'),
    );
    act(() => {
      regenBtn!.click();
    });
    expect(onRequestExplain).toHaveBeenCalledWith(SAMPLE_LINE, 'en', true);

    act(() => {
      root.render(
        <ExplainLineInspector
          line={SAMPLE_LINE}
          llmLang="en"
          llmConfigured={true}
          isExplaining={false}
          error="Model timed out"
          explanation={null}
          onClose={onClose}
          onRequestExplain={onRequestExplain}
        />,
      );
    });
    expect(container.textContent).toContain('Model timed out');
    const retryBtn = Array.from(container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Retry'),
    );
    act(() => {
      retryBtn!.click();
    });
    expect(onRequestExplain).toHaveBeenCalledWith(SAMPLE_LINE, 'en', false);

    // Fresh (uncached) explanation + Close callback
    act(() => {
      root.render(
        <ExplainLineInspector
          line={SAMPLE_LINE}
          llmLang="en"
          llmConfigured={true}
          isExplaining={false}
          error={null}
          explanation={{ ...cachedExplanation, cached: false }}
          onClose={onClose}
          onRequestExplain={onRequestExplain}
        />,
      );
    });
    expect(container.textContent).toContain('local-model · Fresh');
    const closeBtn = Array.from(container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Close'),
    );
    act(() => {
      closeBtn!.click();
    });
    expect(onClose).toHaveBeenCalledTimes(1);

    // Idle state + Explain button click
    act(() => {
      root.render(
        <ExplainLineInspector
          line={SAMPLE_LINE}
          llmLang="en"
          llmConfigured={true}
          isExplaining={false}
          error={null}
          explanation={null}
          onClose={onClose}
          onRequestExplain={onRequestExplain}
        />,
      );
    });
    expect(container.textContent).toContain('No EN explanation loaded yet for this line.');
    const explainIdleBtn = Array.from(container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Explain in EN'),
    );
    act(() => {
      explainIdleBtn!.click();
    });
    expect(onRequestExplain).toHaveBeenLastCalledWith(SAMPLE_LINE, 'en', false);

    // Disabled buttons when LLM is not configured
    act(() => {
      root.render(
        <ExplainLineInspector
          line={SAMPLE_LINE}
          llmLang="en"
          llmConfigured={false}
          isExplaining={false}
          error={null}
          explanation={null}
          onClose={onClose}
          onRequestExplain={onRequestExplain}
        />,
      );
    });
    const disabledExplainBtn = Array.from(container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Explain in EN'),
    );
    expect(disabledExplainBtn?.disabled).toBe(true);
  });

  it('revokes object URL and removes anchor even when click throws in downloadBlobFile', () => {
    const createSpy = vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:mock-url');
    const revokeSpy = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});
    const clickSpy = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementationOnce(() => {
      throw new Error('click failed');
    });

    expect(() => downloadBlobFile(new Blob(['data']), 'deck.apkg')).toThrow('click failed');
    expect(createSpy).toHaveBeenCalledTimes(1);
    expect(clickSpy).toHaveBeenCalledTimes(1);
    expect(revokeSpy).toHaveBeenCalledWith('blob:mock-url');
    expect(document.body.querySelector('a')).toBeNull();
  });
});
