import { describe, expect, it, vi } from 'vitest';
import {
  executeApiCall,
  executeMediaUpload,
  executeSubtitleUpload,
  extractApiErrorDetail,
  type LineOut,
  type MediaOut,
} from '../src/api/client';
import { saveWordWithSceneCapture } from '../src/lib/capture';

function makeLine(): LineOut {
  return {
    id: 10,
    idx: 0,
    start_ms: 1000,
    end_ms: 3000,
    text: '何か食べたい',
    romaji: 'nanika tabetai',
    tokens: [],
    translation_en: null,
    translation_de: null,
  };
}

describe('parallel scene media uploads', () => {
  it('uploads screenshot, audio, and clip concurrently while preserving order and tolerating partial failure', async () => {
    let activeUploads = 0;
    let maxConcurrentUploads = 0;

    const resolvers: Record<string, (res: { ok: boolean; status: number; data?: MediaOut }) => void> = {};

    const uploadMedia = vi.fn(
      (payload: { kind: 'screenshot' | 'audio' | 'clip' }) =>
        new Promise<{ ok: boolean; status: number; data?: MediaOut }>((resolve, reject) => {
          activeUploads += 1;
          maxConcurrentUploads = Math.max(maxConcurrentUploads, activeUploads);
          resolvers[payload.kind] = (res) => {
            activeUploads -= 1;
            if (!res.ok) {
              reject(new Error('upload failed'));
              return;
            }
            resolve(res);
          };
        }),
    );

    const createCard = vi.fn(async () => ({
      ok: true,
      status: 201,
      data: {
        id: 77,
        word_id: 42,
        line_id: 10,
        sentence: '何か食べたい',
        state: 'learning' as const,
        due: '2026-12-01T00:00:00Z',
        stability: null,
        difficulty: null,
        reps: 0,
        created_at: '2026-12-01T00:00:00Z',
        created: true,
      },
    }));

    const savePromise = saveWordWithSceneCapture({
      wordId: 42,
      line: makeLine(),
      captureScreenshot: async () => ({
        kind: 'screenshot',
        blob: new Blob(['shot']),
        filename: 'shot.webp',
        mimeType: 'image/webp',
        thumbnailDataUrl: 'data:image/webp;base64,AA==',
        source: 'canvas',
      }),
      captureLineMedia: async () => ({
        audio: {
          kind: 'audio',
          blob: new Blob(['aud']),
          filename: 'line.webm',
          mimeType: 'audio/webm',
        },
        clip: {
          kind: 'clip',
          blob: new Blob(['clp']),
          filename: 'clip.webm',
          mimeType: 'video/webm',
        },
      }),
      uploader: { uploadMedia, createCard },
      encodeBlob: async () => 'AQ==',
    });

    // Wait until the 2-slot worker pool starts screenshot & audio in parallel while queuing clip.
    await vi.waitFor(() => {
      expect(uploadMedia).toHaveBeenCalledTimes(2);
    });
    expect(maxConcurrentUploads).toBe(2);

    // Resolve audio (failure) first so the clip slot starts while screenshot is still pending.
    resolvers.audio!({ ok: false, status: 500 });
    await vi.waitFor(() => {
      expect(uploadMedia).toHaveBeenCalledTimes(3);
    });
    expect(maxConcurrentUploads).toBe(2);

    resolvers.clip!({
      ok: true,
      status: 201,
      data: { id: 30, kind: 'clip', mime: 'video/webm', url: '/media/30', bytes: 3, ready: false },
    });
    resolvers.screenshot!({
      ok: true,
      status: 201,
      data: {
        id: 10,
        kind: 'screenshot',
        mime: 'image/webp',
        url: '/media/10',
        bytes: 4,
        ready: true,
      },
    });

    const result = await savePromise;
    expect(result.mediaIds).toEqual([10, 30]);
    expect(result.capturedKinds).toEqual(['screenshot', 'clip']);
    expect(createCard).toHaveBeenCalledWith({
      word_id: 42,
      line_id: 10,
      media_ids: [10, 30],
      sentence: '何か食べたい',
    });
  });
});

describe('FastAPI 422 error detail formatting', () => {
  it('formats Pydantic array details cleanly without [object Object]', async () => {
    const body422 = JSON.stringify({
      detail: [
        { loc: ['body', 'episode_number'], msg: 'Input should be a valid number', type: 'float_parsing' },
        { loc: ['body', 'subtitle'], msg: 'Field required', type: 'missing' },
      ],
    });
    const makeFetch = () =>
      vi.fn().mockResolvedValue(
        new Response(body422, { status: 422, headers: { 'content-type': 'application/json' } }),
      ) as unknown as typeof fetch;

    const settings = { serverUrl: 'http://sensei:8000', apiToken: 'tok' };

    const apiRes = await executeApiCall(settings, '/episodes', { method: 'POST', json: {} }, makeFetch());
    expect(apiRes.ok).toBe(false);
    expect(apiRes.error).toBe('episode_number: Input should be a valid number; subtitle: Field required');
    expect(apiRes.error).not.toContain('[object Object]');

    const subRes = await executeSubtitleUpload(
      settings,
      {
        type: 'SENSEI_UPLOAD_SUBTITLE',
        filename: 'test.srt',
        contentBase64: Buffer.from('1\n00:00:01,000 --> 00:00:02,000\nテスト', 'utf8').toString(
          'base64',
        ),
        animeTitle: 'Frieren',
      },
      makeFetch(),
    );
    expect(subRes.ok).toBe(false);
    expect(subRes.error).toBe('episode_number: Input should be a valid number; subtitle: Field required');

    const mediaRes = await executeMediaUpload(
      settings,
      {
        type: 'SENSEI_UPLOAD_MEDIA',
        kind: 'screenshot',
        filename: 'shot.png',
        mimeType: 'image/png',
        contentBase64: btoa('png'),
      },
      makeFetch(),
    );
    expect(mediaRes.ok).toBe(false);
    expect(mediaRes.error).toBe('episode_number: Input should be a valid number; subtitle: Field required');

    expect(extractApiErrorDetail({ detail: { code: 'bad' } }, 422)).toBe('{"code":"bad"}');
    expect(
      extractApiErrorDetail(
        {
          detail: [
            { loc: ['body', 'body'], msg: 'Too short' },
            { loc: ['query', 'limit'], msg: 'Out of range' },
          ],
        },
        422,
      ),
    ).toBe('body: Too short; query.limit: Out of range');
    expect(extractApiErrorDetail({ detail: '  trimmed message  ' }, 400)).toBe('trimmed message');
    expect(extractApiErrorDetail({ detail: ['first', 'second'] }, 422)).toBe('first; second');
    expect(extractApiErrorDetail({ detail: 404 }, 422)).toBe('404');
    expect(extractApiErrorDetail('<html>502 Bad Gateway</html>', 502)).toBe(
      '<html>502 Bad Gateway</html>',
    );
    expect(extractApiErrorDetail({}, 500)).toBe('HTTP 500');
  });
});
