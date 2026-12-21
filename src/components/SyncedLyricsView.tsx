import { useEffect, useMemo, useRef, useState } from "react";
import { ArrowDown } from "lucide-react";
import { usePlaybackTime } from "../playbackTime";

export interface SyncedLyricLine {
  time: number;
  text: string;
}

export function parseLrc(lrc: string): SyncedLyricLine[] {
  const lines: SyncedLyricLine[] = [];
  const timeTag = /\[(\d{1,3}):(\d{2})(?:[.:](\d{1,3}))?\]/g;
  for (const raw of lrc.split(/\r?\n/)) {
    const matches = [...raw.matchAll(timeTag)];
    if (!matches.length) continue;
    const text = raw.replace(timeTag, "").trim();
    if (!text) continue;
    for (const match of matches) {
      const min = parseInt(match[1], 10);
      const sec = parseInt(match[2], 10);
      const ms = parseInt((match[3] || "0").padEnd(3, "0").slice(0, 3), 10);
      lines.push({ time: min * 60 + sec + ms / 1000, text });
    }
  }
  return lines.sort((a, b) => a.time - b.time);
}

export function findActiveLyricIndex(
  lines: SyncedLyricLine[],
  position: number,
): number {
  if (!lines.length) return -1;
  // Slightly anticipate line entry (+0.12s) so highlight feels tight on the beat.
  const t = position + 0.12;
  let active = -1;
  for (let i = 0; i < lines.length; i += 1) {
    if (lines[i].time <= t) active = i;
    else break;
  }
  return active;
}

export function SyncedLyricsView({
  syncedLyrics,
  onSeek,
  variant = "compact",
  reduced = false,
  className = "",
}: {
  syncedLyrics: string;
  onSeek: (value: number) => void;
  variant?: "spotify" | "compact";
  reduced?: boolean;
  className?: string;
}) {
  const { position } = usePlaybackTime();
  const lines = useMemo(() => parseLrc(syncedLyrics), [syncedLyrics]);
  const activeIndex = useMemo(
    () => findActiveLyricIndex(lines, position),
    [lines, position],
  );
  const containerRef = useRef<HTMLDivElement>(null);
  const lineRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const [manualBrowsing, setManualBrowsing] = useState(false);
  const browseTimer = useRef<number | null>(null);

  useEffect(() => {
    setManualBrowsing(false);
    if (browseTimer.current) {
      window.clearTimeout(browseTimer.current);
      browseTimer.current = null;
    }
    if (containerRef.current) containerRef.current.scrollTop = 0;
  }, [syncedLyrics]);

  useEffect(() => {
    if (manualBrowsing || activeIndex < 0) return;
    const container = containerRef.current;
    const el = lineRefs.current[activeIndex];
    if (!container || !el) return;
    const targetTop = Math.max(
      0,
      el.offsetTop - container.clientHeight * (variant === "spotify" ? 0.34 : 0.38),
    );
    container.scrollTo({
      top: targetTop,
      behavior: reduced ? "auto" : "smooth",
    });
  }, [activeIndex, manualBrowsing, reduced, variant]);

  useEffect(() => {
    return () => {
      if (browseTimer.current) window.clearTimeout(browseTimer.current);
    };
  }, []);

  const markManualBrowse = () => {
    setManualBrowsing(true);
    if (browseTimer.current) window.clearTimeout(browseTimer.current);
    browseTimer.current = window.setTimeout(() => {
      setManualBrowsing(false);
    }, 5500);
  };

  const recenter = () => {
    setManualBrowsing(false);
    if (browseTimer.current) {
      window.clearTimeout(browseTimer.current);
      browseTimer.current = null;
    }
    const container = containerRef.current;
    const el = activeIndex >= 0 ? lineRefs.current[activeIndex] : null;
    if (container && el) {
      container.scrollTo({
        top: Math.max(
          0,
          el.offsetTop - container.clientHeight * (variant === "spotify" ? 0.34 : 0.38),
        ),
        behavior: reduced ? "auto" : "smooth",
      });
    }
  };

  if (!lines.length) return null;

  return (
    <div className={`synced-lyrics-wrap is-${variant} ${className}`}>
      <div
        ref={containerRef}
        className={`lyrics-lines is-${variant}`}
        onWheel={markManualBrowse}
        onTouchStart={markManualBrowse}
        onPointerDown={markManualBrowse}
      >
        {lines.map((line, i) => {
          const stateClass =
            activeIndex === i
              ? "is-active"
              : activeIndex >= 0 && i < activeIndex
                ? "is-past"
                : "is-upcoming";
          return (
            <button
              key={`${line.time}-${i}`}
              ref={(node) => {
                lineRefs.current[i] = node;
              }}
              type="button"
              aria-current={activeIndex === i ? "true" : undefined}
              className={`lyric-line-btn ${stateClass}`}
              onClick={() => {
                setManualBrowsing(false);
                if (browseTimer.current) {
                  window.clearTimeout(browseTimer.current);
                  browseTimer.current = null;
                }
                onSeek(line.time);
              }}
            >
              {line.text}
            </button>
          );
        })}
      </div>

      {manualBrowsing && activeIndex >= 0 && (
        <button
          type="button"
          className="lyrics-recenter-btn"
          onClick={recenter}
        >
          <ArrowDown size={13} /> Về câu đang hát
        </button>
      )}
    </div>
  );
}
