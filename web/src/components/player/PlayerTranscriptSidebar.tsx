import { memo } from 'react';
import type { LineOut, SyncPoint } from '../../api/client';
import { resolvePlayerOffsetForLine } from '../../lib/player';
import { formatTimestampMs } from '../../lib/transcript';

const PlayerTranscriptRow = memo(function PlayerTranscriptRow({
  line,
  isActive,
  lineOffsetMs,
  onSeek,
}: {
  line: LineOut;
  isActive: boolean;
  lineOffsetMs: number;
  onSeek: (line: LineOut, offsetMs: number) => void;
}) {
  return (
    <button
      type="button"
      onClick={() => onSeek(line, lineOffsetMs)}
      className={`w-full text-left rounded-lg px-2.5 py-2 text-xs transition cursor-pointer ${
        isActive
          ? 'bg-sun/40 border border-torii/70 text-torii-ink'
          : 'bg-field border border-transparent hover:bg-chip text-ink-2'
      }`}
    >
      <div className="font-mono text-[10px] text-faint">
        {formatTimestampMs(Math.max(0, line.start_ms + lineOffsetMs))}
      </div>
      <div className="mt-0.5 leading-snug">{line.text}</div>
    </button>
  );
});

export interface PlayerTranscriptSidebarProps {
  lines: readonly LineOut[];
  activeIdSet: ReadonlySet<number>;
  subOffsetMs: number;
  syncPoints: readonly SyncPoint[];
  onSeek: (line: LineOut, offsetMs: number) => void;
}

export function PlayerTranscriptSidebar({
  lines,
  activeIdSet,
  subOffsetMs,
  syncPoints,
  onSeek,
}: PlayerTranscriptSidebarProps) {
  return (
    <aside className="card p-3 flex flex-col max-h-[76vh]">
      <div className="flex items-center justify-between pb-2 mb-2 border-b border-line text-xs">
        <span className="font-semibold text-ink">Transcript ({lines.length} lines)</span>
        <span className="text-faint">Click line to seek</span>
      </div>
      <div className="overflow-y-auto space-y-1 flex-1 pr-1">
        {lines.map((line) => (
          <PlayerTranscriptRow
            key={line.id}
            line={line}
            isActive={activeIdSet.has(line.id)}
            lineOffsetMs={resolvePlayerOffsetForLine(line, subOffsetMs, syncPoints)}
            onSeek={onSeek}
          />
        ))}
      </div>
    </aside>
  );
}
