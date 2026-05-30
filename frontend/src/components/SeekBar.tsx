import { useCallback, useRef } from "react";

export interface ChapterMarker {
  page: number;
  time: number; // seconds into the audio
  label: string;
  /** Chapter number (0 for end marker) */
  chapter?: number;
}

interface SeekBarProps {
  currentTime: number;
  totalDuration: number;
  chapters: ChapterMarker[];
  onSeek: (time: number) => void;
  buffered?: number;
  /** Which chapter we're currently in (for highlighting) */
  currentChapter?: number;
}

function formatTime(seconds: number): string {
  if (!isFinite(seconds) || seconds < 0) return "0:00";
  const m = Math.floor(seconds / 60);
  const s = Math.floor(seconds % 60);
  return `${m}:${s.toString().padStart(2, "0")}`;
}

export function SeekBar({
  currentTime,
  totalDuration,
  chapters,
  onSeek,
  buffered,
  currentChapter,
}: SeekBarProps) {
  const trackRef = useRef<HTMLDivElement>(null);

  const handleClick = useCallback(
    (e: React.MouseEvent) => {
      if (totalDuration <= 0) return;
      const rect = trackRef.current?.getBoundingClientRect();
      if (!rect) return;
      const frac = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
      onSeek(frac * totalDuration);
    },
    [totalDuration, onSeek]
  );

  // Visible chapters: skip the first if it's at time 0 (no preceding chapter to show)
  const visibleChapters = chapters.filter((ch, i) =>
    i === 0 && ch.time === 0 ? false : true
  );

  const pct = totalDuration > 0 ? (currentTime / totalDuration) * 100 : 0;
  const bufPct =
    buffered != null && totalDuration > 0
      ? (buffered / totalDuration) * 100
      : 0;

  return (
    <div className="seekbar-container">
      <span className="seekbar-time">{formatTime(currentTime)}</span>

      <div className="seekbar-wrap">
        <div
          className="seekbar-track"
          ref={trackRef}
          onClick={handleClick}
          role="slider"
          aria-valuemin={0}
          aria-valuemax={totalDuration || 0}
          aria-valuenow={currentTime}
          tabIndex={0}
        >
          {/* Buffered region */}
          {bufPct > 0 && (
            <div className="seekbar-buffered" style={{ width: `${bufPct}%` }} />
          )}

          {/* Chapter markers */}
          {visibleChapters.map((ch) => {
            const left = totalDuration > 0 ? (ch.time / totalDuration) * 100 : 0;
            const isPast = currentTime >= ch.time;
            return (
              <div
                key={ch.chapter ?? ch.page}
                className={`seekbar-chapter ${isPast ? "past" : ""}`}
                style={{ left: `${left}%` }}
                title={`${ch.label}`}
              />
            );
          })}

          {/* Playhead fill */}
          <div className="seekbar-fill" style={{ width: `${pct}%` }} />

          {/* Thumb */}
          <div className="seekbar-thumb" style={{ left: `${pct}%` }} />
        </div>

        {/* Chapter labels below the bar */}
        <div className="seekbar-labels">
          {visibleChapters.map((ch) => {
            const left = totalDuration > 0 ? (ch.time / totalDuration) * 100 : 0;
            const isPast = currentTime >= ch.time;
            return (
              <span
                key={ch.chapter ?? ch.page}
                className={`seekbar-label ${isPast ? "past" : ""}`}
                style={{ left: `${left}%` }}
              >
                {ch.chapter && ch.chapter > 0 ? `Ch.${ch.chapter}` : ""}
              </span>
            );
          })}
        </div>
      </div>

      <span className="seekbar-time seekbar-time-end">
        {totalDuration > 0 ? formatTime(totalDuration) : "--:--"}
      </span>
    </div>
  );
}
