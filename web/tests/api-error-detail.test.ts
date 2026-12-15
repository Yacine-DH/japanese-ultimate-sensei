import { describe, expect, it, vi } from 'vitest';
import { apiRequest, extractApiErrorDetail, SenseiApiError } from '../src/api/client';

describe('web API error detail extraction', () => {
  it('formats FastAPI 422 array, object, string, and fallback details cleanly', () => {
    expect(
      extractApiErrorDetail(
        {
          detail: [
            { loc: ['body', 'episode_number'], msg: 'Input should be a valid number' },
            { msg: 'Unsupported file format' },
          ],
        },
        422,
      ),
    ).toBe('episode_number: Input should be a valid number; Unsupported file format');

    expect(extractApiErrorDetail({ detail: '  Episode not found  ' }, 404)).toBe(
      'Episode not found',
    );
    expect(
      extractApiErrorDetail(
        {
          detail: [
            { loc: ['body', 'body'], msg: 'Field required' },
            { loc: ['query', 'offset'], msg: 'Must be >= 0' },
          ],
        },
        422,
      ),
    ).toBe('body: Field required; query.offset: Must be >= 0');
    expect(extractApiErrorDetail({ detail: ['bad a', 'bad b'] }, 422)).toBe('bad a; bad b');
    expect(extractApiErrorDetail({ detail: [] }, 422)).toBe('[]');
    expect(extractApiErrorDetail({ detail: 17 }, 422)).toBe('17');
    expect(extractApiErrorDetail({ detail: { reason: 'bad_zip' } }, 422)).toBe('{"reason":"bad_zip"}');
    expect(extractApiErrorDetail('Bad gateway', 502)).toBe('Bad gateway');
    expect(extractApiErrorDetail({}, 500)).toBe('HTTP 500');
  });

  it('throws readable SenseiApiError messages from apiRequest on 422 array payloads', async () => {
    const fetchImpl = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          detail: [{ loc: ['body', 'anime_title'], msg: 'Field required' }],
        }),
        { status: 422, headers: { 'content-type': 'application/json' } },
      ),
    ) as unknown as typeof fetch;

    await expect(
      apiRequest('/episodes', {
        method: 'POST',
        json: {},
        settings: { serverUrl: 'http://localhost:8000', apiToken: 'tok' },
        fetchImpl,
      }),
    ).rejects.toThrowError(new SenseiApiError(422, 'anime_title: Field required'));
  });
});
