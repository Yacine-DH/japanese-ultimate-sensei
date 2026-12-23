import { describe, expect, it } from 'vitest';
import { formatByteSize, formatDurationTimestamp } from '../src/lib/format';
import { formatJimakuFileSize } from '../src/lib/jimaku';
import { formatMissedTimestamp } from '../src/lib/missed';

describe('shared extension formatters', () => {
  it('formats duration timestamps across edge cases, minutes, and hours', () => {
    expect(formatDurationTimestamp(Number.NaN)).toBe('0:00');
    expect(formatDurationTimestamp(Number.POSITIVE_INFINITY)).toBe('0:00');
    expect(formatDurationTimestamp(-5000)).toBe('0:00');
    expect(formatDurationTimestamp(0)).toBe('0:00');
    expect(formatDurationTimestamp(950)).toBe('0:00');
    expect(formatDurationTimestamp(95_000)).toBe('1:35');
    expect(formatDurationTimestamp(59 * 60_000 + 59_000)).toBe('59:59');
    expect(formatDurationTimestamp(3_600_000)).toBe('1:00:00');
    expect(formatDurationTimestamp(3_723_000)).toBe('1:02:03');
    expect(formatMissedTimestamp(3_723_000)).toBe('1:02:03');
  });

  it('formats byte sizes across invalid, B, KB, and MB ranges', () => {
    expect(formatByteSize(Number.NaN)).toBe('0 B');
    expect(formatByteSize(-10)).toBe('0 B');
    expect(formatByteSize(0)).toBe('0 B');
    expect(formatByteSize(512)).toBe('512 B');
    expect(formatByteSize(1024)).toBe('1.0 KB');
    expect(formatByteSize(23_195)).toBe('22.7 KB');
    expect(formatByteSize(1024 * 1024)).toBe('1.0 MB');
    expect(formatByteSize(2.5 * 1024 * 1024)).toBe('2.5 MB');
    expect(formatJimakuFileSize(23_195)).toBe('22.7 KB');
  });
});
