import type { LineExplanation, LineOut } from '../api/client';
import type { LlmLang } from '../lib/llm';
import { formatTimestampMs } from '../lib/transcript';
import { MarkdownContent } from './MarkdownContent';

export interface ExplainLineInspectorProps {
  line: LineOut;
  llmLang: LlmLang;
  llmConfigured: boolean;
  isExplaining: boolean;
  error: string | null;
  explanation: LineExplanation | null;
  onClose: () => void;
  onRequestExplain: (line: LineOut, lang: LlmLang, refresh: boolean) => void;
}

export function ExplainLineInspector({
  line,
  llmLang,
  llmConfigured,
  isExplaining,
  error,
  explanation,
  onClose,
  onRequestExplain,
}: ExplainLineInspectorProps) {
  return (
    <div className="space-y-3">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <span className="text-xs font-semibold uppercase tracking-wide text-plum-ink">
              Explain Line ({llmLang.toUpperCase()})
            </span>
            <span className="text-[11px] font-mono text-faint">
              {formatTimestampMs(line.start_ms)}
            </span>
          </div>
          <div className="text-base font-medium text-ink mt-1 break-words">{line.text}</div>
        </div>
        <button
          type="button"
          onClick={onClose}
          className="text-xs text-faint hover:text-ink-2 shrink-0 cursor-pointer"
        >
          Close
        </button>
      </div>

      <div className="flex items-center gap-2">
        <button
          type="button"
          disabled={!llmConfigured || isExplaining}
          onClick={() => onRequestExplain(line, llmLang, true)}
          className="btn px-2.5 py-1 disabled:opacity-50 text-xs text-ink cursor-pointer"
        >
          {explanation ? 'Regenerate' : `Explain (${llmLang.toUpperCase()})`}
        </button>
        {explanation && (
          <span className="text-[11px] text-faint">
            {explanation.model} · {explanation.cached ? 'Cached' : 'Fresh'}
          </span>
        )}
      </div>

      <div className="border-t border-line pt-3">
        {isExplaining ? (
          <div className="flex items-start gap-2.5 text-xs text-ink-2 py-2">
            <span className="inline-block w-4 h-4 mt-0.5 rounded-full border-2 border-plum border-t-transparent animate-spin shrink-0" />
            <div>
              <div className="font-medium text-plum-ink">Explaining this line…</div>
              <div className="text-faint mt-0.5">
                Uncached calls can take 10–60 s on a small local model.
              </div>
            </div>
          </div>
        ) : error ? (
          <div className="space-y-2">
            <div className="text-xs text-rose-ink bg-rose/20 border border-rose/50 rounded-lg p-2.5">
              {error}
            </div>
            <button
              type="button"
              disabled={!llmConfigured}
              onClick={() => onRequestExplain(line, llmLang, false)}
              className="btn btn-plum px-3 py-1 text-xs font-semibold cursor-pointer"
            >
              Retry
            </button>
          </div>
        ) : explanation ? (
          <MarkdownContent text={explanation.text} />
        ) : (
          <div className="text-xs text-muted space-y-2">
            <p>No {llmLang.toUpperCase()} explanation loaded yet for this line.</p>
            <button
              type="button"
              disabled={!llmConfigured}
              onClick={() => onRequestExplain(line, llmLang, false)}
              className="btn btn-plum px-3 py-1.5 text-xs font-semibold cursor-pointer"
            >
              Explain in {llmLang.toUpperCase()}
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
