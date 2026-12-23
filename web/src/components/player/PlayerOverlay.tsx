import type { LineOut, TokenOut } from '../../api/client';
import { rankPlayerHighlightIndices } from '../../lib/player';
import type { GlossLanguage } from '../../lib/settings';
import {
  getTranscriptLineRomaji,
  isTokenLookupable,
  shouldShowFurigana,
} from '../../lib/transcript';

export type PlayerTranslationMode = 'off' | 'en' | 'de';

export interface PlayerOverlayProps {
  activeLines: readonly LineOut[];
  showRomaji: boolean;
  glossLang: GlossLanguage;
  translationMode: PlayerTranslationMode;
  revealedLineId: number | null;
  pauseOnHover: boolean;
  onOpenTokenPopup: (token: TokenOut, line: LineOut) => void;
}

export function PlayerOverlay({
  activeLines,
  showRomaji,
  glossLang,
  translationMode,
  revealedLineId,
  pauseOnHover,
  onOpenTokenPopup,
}: PlayerOverlayProps) {
  if (activeLines.length === 0) return null;

  return (
    <div className="pointer-events-none absolute inset-x-0 bottom-14 z-20 flex flex-col items-center px-4">
      <div className="pointer-events-auto max-w-[90%] rounded-xl bg-slate-950/85 px-4 py-2 text-center shadow-xl border border-slate-800/70 space-y-1.5">
        {activeLines.map((line) => {
          const highlighted = rankPlayerHighlightIndices(line.tokens, 3);
          const romajiText = showRomaji ? getTranscriptLineRomaji(line) : '';
          const showTrans = translationMode !== 'off' || revealedLineId === line.id;
          const transText = showTrans
            ? translationMode === 'de' || (translationMode === 'off' && glossLang === 'ger')
              ? (line.translation_de ?? line.translation_en)
              : (line.translation_en ?? line.translation_de)
            : null;

          return (
            <div key={line.id} className="space-y-0.5">
              <div className="text-xl sm:text-2xl leading-relaxed text-slate-50 font-medium">
                {line.tokens.map((tok, idx) => {
                  const lookupable = isTokenLookupable(tok);
                  const isHighlighted = highlighted.has(idx);
                  const isLearning = !tok.is_proper_noun && tok.status === 'learning';
                  return (
                    <span
                      key={idx}
                      onClick={lookupable ? () => onOpenTokenPopup(tok, line) : undefined}
                      onMouseEnter={
                        lookupable && pauseOnHover ? () => onOpenTokenPopup(tok, line) : undefined
                      }
                      className={`inline-block px-0.5 rounded transition ${
                        lookupable ? 'cursor-pointer hover:bg-sky-400/25' : ''
                      } ${
                        isHighlighted
                          ? 'border-b-2 border-sky-400 text-sky-100'
                          : isLearning
                            ? 'border-b-2 border-dotted border-amber-400'
                            : ''
                      }`}
                    >
                      {tok.furigana.length > 0
                        ? tok.furigana.map((seg, sIdx) =>
                            shouldShowFurigana(tok, seg.ruby) ? (
                              <ruby key={sIdx}>
                                {seg.text}
                                <rt className="text-[0.55em] text-slate-300">{seg.ruby}</rt>
                              </ruby>
                            ) : (
                              <span key={sIdx}>{seg.text}</span>
                            ),
                          )
                        : tok.surface}
                    </span>
                  );
                })}
              </div>
              {romajiText && (
                <div className="text-xs text-slate-400 tracking-wide">{romajiText}</div>
              )}
              {transText && <div className="text-xs text-sky-200/90 italic">{transText}</div>}
            </div>
          );
        })}
      </div>
    </div>
  );
}
