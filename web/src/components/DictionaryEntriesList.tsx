import type { GlossLanguage } from '../lib/settings';
import { pickEntrySenses } from '../lib/transcript';

export type DictionaryEntryItem = Parameters<typeof pickEntrySenses>[0] & {
  id: number | string;
  kanji: readonly string[];
  kana: readonly string[];
};

export interface DictionaryEntriesListProps {
  isLoading: boolean;
  isError: boolean;
  error: unknown;
  entries: readonly DictionaryEntryItem[] | undefined;
  glossLang: GlossLanguage;
  maxEntries?: number;
  maxSenses?: number;
}

export function DictionaryEntriesList({
  isLoading,
  isError,
  error,
  entries,
  glossLang,
  maxEntries = 3,
  maxSenses = 5,
}: DictionaryEntriesListProps) {
  return (
    <div className="border-t border-line pt-3 space-y-3">
      {isLoading ? (
        <div className="text-xs text-muted">Looking up in JMdict...</div>
      ) : isError ? (
        <div className="text-xs text-rose-ink">
          {(error as Error)?.message ?? 'Dictionary unavailable'}
        </div>
      ) : entries && entries.length > 0 ? (
        entries.slice(0, maxEntries).map((entry) => {
          const { lang, senses } = pickEntrySenses(entry, glossLang);
          return (
            <div key={entry.id} className="space-y-1">
              <div className="flex items-center justify-between text-xs text-muted">
                <span>
                  {entry.kanji[0] ?? entry.kana[0]} ({entry.kana[0]})
                </span>
                <span className="uppercase text-[10px] text-faint">{lang}</span>
              </div>
              <ol className="list-decimal list-inside text-sm text-ink space-y-1">
                {senses.slice(0, maxSenses).map((sense, i) => (
                  <li key={i}>{sense.glosses.join('; ')}</li>
                ))}
              </ol>
            </div>
          );
        })
      ) : (
        <div className="text-xs text-faint">No dictionary entries found.</div>
      )}
    </div>
  );
}
