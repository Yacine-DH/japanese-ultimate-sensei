import { describe, expect, it, vi } from 'vitest';
import {
  defineMessageGuard,
  isApiCallMessage,
  isSetTabStateMessage,
  sendRuntimeMessage,
} from '../src/api/client';
import { type BackgroundRouterDeps, dispatchBackgroundMessage } from '../src/lib/background-router';
import { decodeBase64ToBytes, encodeBytesToBase64 } from '../src/lib/base64';
import { DEFAULT_SETTINGS } from '../src/lib/settings';

function makeDeps(): BackgroundRouterDeps {
  return {
    getSettings: vi.fn(async () => ({ ...DEFAULT_SETTINGS, serverUrl: 'http://sensei:8000' })),
    saveSettings: vi.fn(async () => ({ ...DEFAULT_SETTINGS })),
    executeApiCall: vi.fn(async () => ({ ok: true, status: 200, data: {} })) as unknown as BackgroundRouterDeps['executeApiCall'],
    executeSubtitleUpload: vi.fn(async () => ({ ok: true, status: 201 })),
    executeMediaUpload: vi.fn(async () => ({ ok: true, status: 201 })),
    executeSyncEpisode: vi.fn(async () => ({ ok: true, status: 200 })),
    transcriptCache: {
      getEpisode: vi.fn(async (_id, fetcher) => fetcher()),
      getLines: vi.fn(async (_id, fetcher) => fetcher()),
      setEpisode: vi.fn(async () => {}),
      invalidateEpisode: vi.fn(async () => {}),
      updateWordStatus: vi.fn(async () => {}),
      updateWordStatuses: vi.fn(async () => {}),
      noteTranslationProgress: vi.fn(async () => false),
      updateEpisodeSync: vi.fn(async () => {}),
    },
    tabStateStore: {
      ensureHydrated: vi.fn(async () => {}),
      flush: vi.fn(async () => {}),
      getTabTitleWatch: vi.fn(() => undefined),
      setTabTitleWatch: vi.fn(),
      setLastTabPattern: vi.fn(),
      setTabOverride: vi.fn(),
      getPendingNotice: vi.fn(() => undefined),
      deletePendingNotice: vi.fn(),
      setManualSearchTab: vi.fn(),
      consumeManualSearchTab: vi.fn(() => true),
    },
    ankiQueue: {
      list: vi.fn(async () => []),
      enqueue: vi.fn(async () => 1),
      remove: vi.fn(async () => {}),
    },
    pushCardToAnki: vi.fn(async () => ({ status: 'pushed' as const })),
    flushAnkiQueueNow: vi.fn(async () => ({
      ankiReachable: true,
      pushed: 0,
      duplicates: 0,
      remaining: 0,
      errors: 0,
    })),
    testAnkiConnect: vi.fn(async () => ({ reachable: true })),
    importDeckFromAnkiConnect: vi.fn(async () => ({ ok: true })),
    captureVisibleTab: vi.fn(async () => 'data:image/png;base64,AA=='),
    getTabInfo: vi.fn(async () => ({ title: 'Episode 3', status: 'complete' })),
    resolveTabState: vi.fn(async (tabId, pageUrl) => ({
      tabId,
      pageUrl,
      pattern: 'site.to/watch/ep-3',
      episodeId: 42,
      enabled: true,
    })),
    rememberEpisodeMappings: vi.fn(async () => {}),
    notifyTabState: vi.fn(async () => {}),
    runAutoAttachForTab: vi.fn(async () => ({ status: 'skipped' as const })),
    broadcastEpisodeSyncUpdated: vi.fn(),
    tryOpenActionPopup: vi.fn(async () => false),
    tryOpenOptionsPage: vi.fn(async () => true),
    claimUnconfiguredHint: vi.fn(async () => true),
    claimAudioUnavailableHint: vi.fn(async () => false),
    recordSyncAttempt: vi.fn(async () => {}),
    getSyncAttempt: vi.fn(async () => null),
    broadcastSyncAttemptUpdated: vi.fn(async () => {}),
  };
}

describe('base64, message guards, and sendRuntimeMessage', () => {
  it('round-trips arbitrary bytes via encodeBytesToBase64 / decodeBase64ToBytes', () => {
    const sample = new Uint8Array([0, 1, 127, 128, 254, 255]);
    const encoded = encodeBytesToBase64(sample);
    expect(Array.from(decodeBase64ToBytes(encoded))).toEqual(Array.from(sample));
  });

  it('validates messages with defineMessageGuard and handles runtime errors cleanly', async () => {
    const guard = defineMessageGuard<{ type: 'TEST_MSG'; n: number }>(
      'TEST_MSG',
      (m) => typeof m.n === 'number',
    );
    expect(guard({ type: 'TEST_MSG', n: 1 })).toBe(true);
    expect(guard({ type: 'TEST_MSG', n: 'bad' })).toBe(false);
    expect(guard(null)).toBe(false);
    expect(isApiCallMessage({ type: 'SENSEI_API_CALL', path: '/health' })).toBe(true);
    expect(isSetTabStateMessage({ type: 'SENSEI_SET_TAB_STATE', tabId: 3 })).toBe(true);

    const invalid = await sendRuntimeMessage(
      { type: 'X' },
      {
        validate: (r): r is { ok: boolean } =>
          typeof r === 'object' && r !== null && typeof (r as { ok?: unknown }).ok === 'boolean',
        unavailable: (d) => ({ ok: false, error: d } as { ok: boolean }),
        invalid: { ok: false },
      },
      { sendMessage: async () => 'bad-shape' },
    );
    expect(invalid).toEqual({ ok: false });

    const crashed = await sendRuntimeMessage(
      { type: 'X' },
      {
        validate: (r): r is { ok: boolean; err?: string } =>
          typeof r === 'object' && r !== null && 'ok' in r,
        unavailable: (d) => ({ ok: false, err: d }),
        invalid: { ok: false },
      },
      {
        sendMessage: async () => {
          throw new Error('disconnected');
        },
      },
    );
    expect(crashed).toEqual({ ok: false, err: 'disconnected' });
  });
});

describe('dispatchBackgroundMessage', () => {
  it('returns undefined for unrecognized messages', () => {
    const deps = makeDeps();
    expect(dispatchBackgroundMessage({ type: 'UNKNOWN' }, {}, deps)).toBeUndefined();
    expect(dispatchBackgroundMessage('not-an-object', {}, deps)).toBeUndefined();
  });

  it('updates transcriptCache on word status, bulk-status, card creation, and episode delete', async () => {
    const deps = makeDeps();
    vi.mocked(deps.executeApiCall).mockResolvedValue({ ok: true, status: 200, data: { status: 'known' } });

    await dispatchBackgroundMessage(
      { type: 'SENSEI_API_CALL', path: '/words/7/status', init: { method: 'POST', json: { status: 'known' } } },
      {},
      deps,
    );
    expect(deps.transcriptCache.updateWordStatus).toHaveBeenCalledWith(7, 'known');

    await dispatchBackgroundMessage(
      {
        type: 'SENSEI_API_CALL',
        path: '/words/bulk-status',
        init: { method: 'POST', json: { word_ids: [1, 2], status: 'ignored' } },
      },
      {},
      deps,
    );
    expect(deps.transcriptCache.updateWordStatuses).toHaveBeenCalledWith([1, 2], 'ignored');

    await dispatchBackgroundMessage(
      { type: 'SENSEI_API_CALL', path: '/cards', init: { method: 'POST', json: { word_id: 9 } } },
      {},
      deps,
    );
    expect(deps.transcriptCache.updateWordStatus).toHaveBeenCalledWith(9, 'learning');

    await dispatchBackgroundMessage(
      { type: 'SENSEI_API_CALL', path: '/episodes/42', init: { method: 'DELETE' } },
      {},
      deps,
    );
    expect(deps.transcriptCache.invalidateEpisode).toHaveBeenCalledWith(42);
  });

  it('routes GET_TAB_STATE, SET_TAB_STATE, and OPEN_SETUP_POPUP fallback', async () => {
    const deps = makeDeps();

    const got = await dispatchBackgroundMessage(
      { type: 'SENSEI_GET_TAB_STATE', tabId: 5, pageUrl: 'https://site.to/watch/ep-3' },
      { tab: { id: 5, url: 'https://site.to/watch/ep-3', title: 'Episode 3', status: 'complete' } },
      deps,
    );
    expect(got).toMatchObject({ tabId: 5, episodeId: 42, enabled: true });

    const setRes = await dispatchBackgroundMessage(
      {
        type: 'SENSEI_SET_TAB_STATE',
        tabId: 5,
        pageUrl: 'https://site.to/watch/ep-3',
        episodeId: 42,
        enabled: true,
        animeId: 10,
      },
      {},
      deps,
    );
    expect(setRes).toMatchObject({ tabId: 5, episodeId: 42, enabled: true });
    expect(deps.rememberEpisodeMappings).toHaveBeenCalledWith(
      'https://site.to/watch/ep-3',
      42,
      10,
    );
    expect(deps.tabStateStore.flush).toHaveBeenCalled();
    expect(deps.notifyTabState).toHaveBeenCalled();

    const setup = await dispatchBackgroundMessage({ type: 'SENSEI_OPEN_SETUP_POPUP' }, {}, deps);
    expect(setup).toEqual({ ok: true, opened: 'options' });
  });
});
