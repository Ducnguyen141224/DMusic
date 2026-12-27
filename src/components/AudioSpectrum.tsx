import { useEffect, useRef } from "react";
import { usePageVisible } from "../pageVisibility";

const REST_SHAPE = [
  0.28, 0.44, 0.62, 0.36, 0.78, 0.54, 0.92, 0.48, 0.7, 0.38, 0.84, 0.58, 0.42,
  0.66, 0.34, 0.5, 0.76, 0.46, 0.32, 0.24,
];

export function AudioSpectrum({
  analyser,
  playing,
  accent,
  bars = 16,
  height = 28,
  reduced = false,
  className = "",
}: {
  analyser: AnalyserNode | null;
  playing: boolean;
  accent: string;
  bars?: number;
  height?: number;
  reduced?: boolean;
  className?: string;
}) {
  const barRefs = useRef<(HTMLSpanElement | null)[]>([]);
  const visible = usePageVisible();

  useEffect(() => {
    if (!visible || !playing || !analyser || reduced) return;
    let raf = 0;
    const bins = new Uint8Array(analyser.frequencyBinCount);
    const draw = () => {
      analyser.getByteFrequencyData(bins);
      const step = Math.max(1, Math.floor(bins.length / bars));
      for (let i = 0; i < bars; i++) {
        const el = barRefs.current[i];
        if (!el) continue;
        const raw = bins[Math.min(bins.length - 1, i * step)] / 255;
        const level = Math.max(0.14, Math.min(1, raw * 1.15));
        el.style.transform = `scaleY(${level.toFixed(3)})`;
        el.style.opacity = `${(0.45 + level * 0.55).toFixed(2)}`;
      }
      raf = requestAnimationFrame(draw);
    };
    raf = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(raf);
  }, [analyser, playing, bars, reduced, visible]);

  const animateFallback = playing && !analyser && !reduced;
  const isAnalyser = Boolean(playing && analyser && !reduced);

  return (
    <div
      className={`audio-spectrum ${isAnalyser ? "is-analyser" : ""} ${animateFallback ? "is-live-pulse" : ""} ${playing ? "is-playing" : ""} ${className}`}
      style={{ height: `${height}px`, "--spec-accent": accent } as React.CSSProperties}
      aria-hidden="true"
    >
      {Array.from({ length: bars }, (_, i) => {
        const ratio = REST_SHAPE[i % REST_SHAPE.length];
        return (
          <span
            key={i}
            ref={(node) => {
              barRefs.current[i] = node;
            }}
            className="audio-spectrum-bar"
            style={{
              transform: `scaleY(${playing ? Math.max(0.28, ratio * 0.85) : ratio * 0.42})`,
              animationDelay: `${(i % 7) * 90}ms`,
              animationDuration: `${780 + (i % 5) * 140}ms`,
              opacity: playing ? 0.88 : 0.42,
            }}
          />
        );
      })}
    </div>
  );
}
