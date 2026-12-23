import type { LineOut, TokenOut, WordStatus } from '../../api/client';
import type { pickEntrySenses } from '../../lib/transcript';

export interface PlayerWordPopupProps {
  token: TokenOut;
  line: LineOut | null;
  isLoading: boolean;
  pickedSenses: ReturnType<typeof pickEntrySenses> | null;
  capturing: boolean;
  llmConfigured: boolean;
  onClose: () => void;
  onSetStatus: (wordId: number, status: WordStatus) => void;
  onSaveCard: (token: TokenOut, line: LineOut | null) => void;
  onExplainLine: (line: LineOut) => void;
}

export function PlayerWordPopup({
  token,
  line,
  isLoading,
  pickedSenses,
  capturing,
  llmConfigured,
  onClose,
  onSetStatus,
  onSaveCard,
  onExplainLine,
}: PlayerWordPopupProps) {
  return (
    <div className="absolute bottom-32 left-1/2 -translate-x-1/2 z-30 w-[min(360px,92%)] bg-slate-950/95 border border-slate-700 rounded-xl p-3.5 shadow-2xl text-left">
      <div className="flex items-start justify-between gap-2">
        <div>
          <span className="text-lg font-bold text-slate-50">{token.lemma}</span>
          {token.lemma_reading && token.lemma_reading !== token.lemma && (
            <span className="ml-2 text-xs text-sky-300">{token.lemma_reading}</span>
          )}
          <span className="ml-2 text-[10px] px-1.5 py-0.5 rounded bg-slate-800 text-slate-400">
            {token.is_proper_noun ? `${token.pos} · Name` : token.pos}
          </span>
        </div>
        <button
          type="button"
          onClick={onClose}
          className="text-xs text-slate-400 hover:text-slate-100 px-1.5 py-0.5 rounded bg-slate-900"
        >
          ✕
        </button>
      </div>

      <div className="mt-2 text-xs text-slate-200 space-y-1 max-h-28 overflow-y-auto">
        {isLoading ? (
          <div className="text-slate-400">Looking up…</div>
        ) : pickedSenses && pickedSenses.senses.length > 0 ? (
          <ol className="list-decimal list-inside space-y-0.5">
            {pickedSenses.senses.slice(0, 4).map((s, idx) => (
              <li key={idx}>{s.glosses.join('; ')}</li>
            ))}
          </ol>
        ) : (
          <div className="text-slate-500">No dictionary entry found.</div>
        )}
      </div>

      <div className="mt-3 flex flex-wrap gap-1.5">
        {token.word_id !== null && (
          <>
            <button
              type="button"
              onClick={() => onSetStatus(token.word_id!, 'known')}
              className="flex-1 px-2 py-1 rounded-md text-xs font-semibold border border-emerald-500/60 bg-emerald-500/15 text-emerald-200 hover:bg-emerald-500/25 cursor-pointer"
            >
              Known (K)
            </button>
            <button
              type="button"
              onClick={() => onSetStatus(token.word_id!, 'ignored')}
              className="flex-1 px-2 py-1 rounded-md text-xs font-semibold border border-slate-600 bg-slate-800 text-slate-200 hover:bg-slate-700 cursor-pointer"
            >
              Ignore (I)
            </button>
            <button
              type="button"
              disabled={capturing}
              onClick={() => onSaveCard(token, line)}
              className="flex-1 px-2 py-1 rounded-md text-xs font-semibold border border-sky-400/60 bg-sky-500/20 text-sky-200 hover:bg-sky-500/30 disabled:opacity-50 cursor-pointer"
            >
              Save (S)
            </button>
          </>
        )}
        {llmConfigured && line && (
          <button
            type="button"
            onClick={() => onExplainLine(line)}
            className="px-2 py-1 rounded-md text-xs font-semibold border border-indigo-400/50 bg-indigo-500/15 text-indigo-200 hover:bg-indigo-500/25 cursor-pointer"
          >
            Explain (E)
          </button>
        )}
      </div>
    </div>
  );
}
