import type { GlossLanguage } from './settings';

export interface FormatByteSizeOptions {
  includeGb?: boolean;
  roundBytes?: boolean;
}

export function formatByteSize(bytes: number, options: FormatByteSizeOptions = {}): string {
  const { includeGb = true, roundBytes = true } = options;
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${roundBytes ? Math.round(bytes) : bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (includeGb && bytes >= 1024 * 1024 * 1024) {
    return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
  }
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export interface FormatTimestampOptions {
  padMinutes?: boolean;
}

export function formatTimestampMs(ms: number, options: FormatTimestampOptions = {}): string {
  const { padMinutes = true } = options;
  if (!Number.isFinite(ms) || ms <= 0) {
    return padMinutes ? '00:00' : '0:00';
  }
  const totalSeconds = Math.floor(ms / 1000);
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  const pad = (n: number) => String(n).padStart(2, '0');
  if (hours > 0) {
    return `${hours}:${pad(minutes)}:${pad(seconds)}`;
  }
  return `${padMinutes ? pad(minutes) : minutes}:${pad(seconds)}`;
}

export interface LocalizedTextEntry {
  lang: 'EN' | 'DE';
  text: string;
}

export interface LocalizedTextPair {
  primary: LocalizedTextEntry;
  secondary: LocalizedTextEntry | null;
}

export function pickPrimaryAndSecondaryGlosses(
  enRaw: string | null | undefined,
  deRaw: string | null | undefined,
  glossLang: GlossLanguage,
): LocalizedTextPair | null {
  const en = enRaw?.trim() ?? '';
  const de = deRaw?.trim() ?? '';
  if (!en && !de) return null;

  if (glossLang === 'ger') {
    if (de) {
      return {
        primary: { lang: 'DE', text: de },
        secondary: en && en !== de ? { lang: 'EN', text: en } : null,
      };
    }
    return { primary: { lang: 'EN', text: en }, secondary: null };
  }

  if (en) {
    return {
      primary: { lang: 'EN', text: en },
      secondary: de && de !== en ? { lang: 'DE', text: de } : null,
    };
  }
  return { primary: { lang: 'DE', text: de }, secondary: null };
}
