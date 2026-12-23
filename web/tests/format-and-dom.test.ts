// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest';
import { isEditableEventTarget } from '../src/lib/dom';
import {
  formatByteSize,
  formatTimestampMs,
  pickPrimaryAndSecondaryGlosses,
} from '../src/lib/format';
import { formatJimakuFileSize } from '../src/lib/jimaku';
import { formatPrepGlosses } from '../src/lib/priming';
import { formatReviewSentenceTranslation } from '../src/lib/review';
import { formatSttDurationMs, formatTransferBytes } from '../src/lib/stt';
import { formatTimestampMs as formatTranscriptTimestampMs } from '../src/lib/transcript';

describe('shared web format and DOM helpers', () => {
  it('formats byte sizes consistently across jimaku and stt edge cases', () => {
    expect(formatByteSize(Number.NaN)).toBe('0 B');
    expect(formatByteSize(-1)).toBe('0 B');
    expect(formatByteSize(0)).toBe('0 B');
    expect(formatByteSize(512.4)).toBe('512 B');
    expect(formatJimakuFileSize(512)).toBe('512 B');
    expect(formatJimakuFileSize(23_195)).toBe('22.7 KB');
    expect(formatTransferBytes(1024 * 1024)).toBe('1.0 MB');
    expect(formatTransferBytes(2 * 1024 * 1024 * 1024)).toBe('2.00 GB');
    expect(formatJimakuFileSize(2 * 1024 * 1024 * 1024)).toBe('2048.0 MB');
  });

  it('formats timestamps with padded and unpadded minute modes', () => {
    expect(formatTimestampMs(Number.NaN)).toBe('00:00');
    expect(formatTimestampMs(-1000)).toBe('00:00');
    expect(formatTranscriptTimestampMs(65_000)).toBe('01:05');
    expect(formatTranscriptTimestampMs(3_723_000)).toBe('1:02:03');
    expect(formatSttDurationMs(null)).toBe('');
    expect(formatSttDurationMs(-1)).toBe('');
    expect(formatSttDurationMs(65_000)).toBe('1:05');
    expect(formatSttDurationMs(3_723_000)).toBe('1:02:03');
  });

  it('orders and falls back EN/DE gloss pairs cleanly', () => {
    expect(pickPrimaryAndSecondaryGlosses('  ', null, 'eng')).toBeNull();
    expect(pickPrimaryAndSecondaryGlosses('magic', 'Magie', 'eng')).toEqual({
      primary: { lang: 'EN', text: 'magic' },
      secondary: { lang: 'DE', text: 'Magie' },
    });
    expect(pickPrimaryAndSecondaryGlosses('magic', 'Magie', 'ger')).toEqual({
      primary: { lang: 'DE', text: 'Magie' },
      secondary: { lang: 'EN', text: 'magic' },
    });
    expect(pickPrimaryAndSecondaryGlosses('same', 'same', 'eng')).toEqual({
      primary: { lang: 'EN', text: 'same' },
      secondary: null,
    });
    expect(pickPrimaryAndSecondaryGlosses('magic', null, 'ger')).toEqual({
      primary: { lang: 'EN', text: 'magic' },
      secondary: null,
    });
    expect(formatPrepGlosses({ gloss_en: 'magic', gloss_de: 'Magie' }, 'ger')?.primary.lang).toBe(
      'DE',
    );
    expect(
      formatReviewSentenceTranslation({ translation_en: 'Hello', translation_de: 'Hallo' }, 'eng')
        ?.primary.text,
    ).toBe('Hello');
  });

  it('detects editable event targets across form controls and contentEditable', () => {
    expect(isEditableEventTarget(null)).toBe(false);
    expect(isEditableEventTarget(document.createElement('div'))).toBe(false);
    expect(isEditableEventTarget(document.createElement('input'))).toBe(true);
    expect(isEditableEventTarget(document.createElement('textarea'))).toBe(true);
    expect(isEditableEventTarget(document.createElement('select'))).toBe(true);

    const editable = document.createElement('div');
    editable.setAttribute('contenteditable', 'true');
    expect(isEditableEventTarget(editable)).toBe(true);

    const nonEditable = document.createElement('div');
    nonEditable.setAttribute('contenteditable', 'false');
    expect(isEditableEventTarget(nonEditable)).toBe(false);
  });
});
