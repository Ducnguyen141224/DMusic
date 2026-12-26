import { useEffect, useMemo, useRef, useState, type ReactNode, type RefObject } from "react";
import { computeVirtualRange } from "../virtualList";
import {
  ChevronDown,
  Disc3,
  Heart,
  ListMusic,
  MicVocal,
  Moon,
  Pause,
  Pin,
  Play,
  Radio,
  RefreshCw,
  Repeat,
  Repeat1,
  Shuffle,
  SkipBack,
  SkipForward,
  SlidersHorizontal,
  X,
} from "lucide-react";
import type { LyricsResult } from "../backend";
import {
  EQ_PRESETS,
  resolveAuraTheme,
  time,
  type AuraThemeId,
  type EqPresetId,
  type Track,
} from "../data";
import type { QueueEntry, RepeatMode } from "../playbackQueue";
import { usePlaybackTime } from "../playbackTime";
import { Artwork } from "./Artwork";
import { AudioSpectrum } from "./AudioSpectrum";
import { GlassButton, GlassRangeSlider, GlassTabs } from "./GlassControls";
import {
  findActiveLyricIndex,
  parseLrc,
  SyncedLyricsView,
} from "./SyncedLyricsView";

export type FullPlayerTab = "playing" | "lyrics" | "queue";

interface FullPlayerModalProps {
  dialogRef: RefObject<HTMLDivElement | null>;
  current: Track;
  queue: QueueEntry[];
  playing: boolean;
  duration: number;
  liked: boolean;
  shuffle: boolean;
  repeatMode: RepeatMode;
  autoRadio: boolean;
  analyser: AnalyserNode | null;
  reduced: boolean;
  auraTheme: AuraThemeId;
  customAuraColor?: string;
  trackAccent: string;
  eqPreset: EqPresetId;
  eqBands: { bass: number; mid: number; treble: number };
  sleepMinutes: number | null;
  sleepRemainingSec: number | null;
  lyricsData: { id: string; loading: boolean; result?: LyricsResult };
  activeTab: FullPlayerTab;
  isAndroid: boolean;
  lyricsPinned: boolean;
  sourceLabel: string;
  onChangeTab: (tab: FullPlayerTab) => void;
  onClose: () => void;
  onTogglePlay: () => void;
  onSkip: (offset: number) => void;
  onSeek: (value: number) => void;
  onToggleFavorite: (id: string) => void;
  onToggleShuffle: () => void;
  onCycleRepeat: () => void;
  onToggleAutoRadio: () => void;
  onChooseTrack: (track: Track) => void;
  onRemoveQueuedTrack: (id: string, index: number) => void;
  onSelectEqPreset: (preset: EqPresetId) => void;
  onSetSleepMinutes: (minutes: number | null) => void;
  onPinLyricsWidget: () => void;
  onRetryLyrics: () => void;
}

function FullPlayerProgressBar({
  fallbackDuration,
  disabled,
  trackAccent,
  onSeek,
}: {
  fallbackDuration: number;
  disabled: boolean;
  trackAccent: string;
  onSeek: (value: number) => void;
}) {
  const { position, duration } = usePlaybackTime();
  const effectiveDuration = Math.max(duration || fallbackDuration, 1);
  return (
    <div className="fp-seek-row">
      <span className="tabular-nums">{time(position)}</span>
      <div className="seek-slider-host">
        <GlassRangeSlider
          label="Vị trí phát toàn màn hình"
          min={0}
          max={effectiveDuration}
          step={0.1}
          value={position}
          disabled={disabled}
          onChange={onSeek}
          showValue={false}
          size="sm"
          color={trackAccent}
          theme="dark"
          restFrost={0.38}
          lensScale={0.8}
          dispersion={0.2}
          rimIntensity={0.7}
        />
      </div>
      <span className="tabular-nums">{time(duration || fallbackDuration)}</span>
    </div>
  );
}

function LiveLyricsPreviewCard({
  syncedLyrics,
  plainLyrics,
  loading,
  fallbackHint,
  onOpenLyrics,
}: {
  syncedLyrics: string;
  plainLyrics: string;
  loading: boolean;
  fallbackHint?: string[];
  onOpenLyrics: () => void;
}) {
  const { position } = usePlaybackTime();
  const parsed = useMemo(() => parseLrc(syncedLyrics), [syncedLyrics]);
  const activeIdx = useMemo(
    () => findActiveLyricIndex(parsed, position),
    [parsed, position],
  );
  const previewCurrent =
    parsed.length > 0
      ? (parsed[Math.max(0, activeIdx)]?.text ?? parsed[0]?.text)
      : plainLyrics
          .split(/\r?\n/)
          .map((l) => l.trim())
          .find(Boolean) || fallbackHint?.[0];
  const previewNext =
    parsed.length > 1
      ? parsed[Math.min(parsed.length - 1, Math.max(0, activeIdx) + 1)]?.text
      : fallbackHint?.[1];

  return (
    <button
      type="button"
      className="fp-lyrics-preview"
      onClick={onOpenLyrics}
    >
      <div className="fp-lyrics-preview-head">
        <span>
          <MicVocal size={14} /> Lời bài hát
        </span>
        <small>{loading ? "Đang tải…" : "Xem toàn màn hình →"}</small>
      </div>
      <p className="fp-lyrics-preview-line">
        {previewCurrent || (loading ? "Đang tìm lời bài hát đồng bộ…" : "Nhấn để mở lời bài hát")}
      </p>
      {previewNext && previewNext !== previewCurrent && (
        <p className="fp-lyrics-preview-next">{previewNext}</p>
      )}
    </button>
  );
}

function formatCountdown(sec: number) {
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${m}:${String(s).padStart(2, "0")}`;
}

export function FullPlayerModal(props: FullPlayerModalProps) {
  const {
    dialogRef,
    current,
    queue,
    playing,
    duration,
    liked,
    shuffle,
    repeatMode,
    autoRadio,
    analyser,
    reduced,
    auraTheme,
    customAuraColor,
    trackAccent,
    eqPreset,
    sleepMinutes,
    sleepRemainingSec,
    lyricsData,
    activeTab,
    isAndroid,
    lyricsPinned,
    sourceLabel,
    onChangeTab,
    onClose,
    onTogglePlay,
    onSkip,
    onSeek,
    onToggleFavorite,
    onToggleShuffle,
    onCycleRepeat,
    onToggleAutoRadio,
    onChooseTrack,
    onRemoveQueuedTrack,
    onSelectEqPreset,
    onSetSleepMinutes,
    onPinLyricsWidget,
    onRetryLyrics,
  } = props;

  const [showSoundSheet, setShowSoundSheet] = useState(false);
  const [desktopSideTab, setDesktopSideTab] = useState<"lyrics" | "queue">("lyrics");
  const theme = resolveAuraTheme(auraTheme, customAuraColor);
  const repeatLabel =
    repeatMode === "one"
      ? "Lặp lại: Một bài"
      : repeatMode === "all"
        ? "Lặp lại: Toàn bộ danh sách"
        : "Lặp lại: Tắt";
  const syncedText = lyricsData.result?.syncedLyrics || current.syncedLyrics || "";
  const plainText = lyricsData.result?.plainLyrics || "";
  const lyricsSource =
    lyricsData.result?.source || (current.syncedLyrics ? "DMusic Sync" : null);

  const renderLyricsBody = (variant: "spotify" | "compact") => {
    if (lyricsData.loading && !syncedText && !plainText) {
      return (
        <div className="fp-lyrics-state">
          <div className="fp-lyrics-skeleton" />
          <div className="fp-lyrics-skeleton w-3/4" />
          <div className="fp-lyrics-skeleton w-5/6" />
          <p className="muted mt-2">Đang đồng bộ lời bài hát…</p>
        </div>
      );
    }
    if (syncedText) {
      return (
        <SyncedLyricsView
          syncedLyrics={syncedText}
          onSeek={onSeek}
          variant={variant}
          reduced={reduced}
        />
      );
    }
    if (plainText) {
      return (
        <div className="fp-plain-lyrics-scroll">
          <pre className="fp-plain-lyrics">{plainText}</pre>
        </div>
      );
    }
    if (current.lyricsHint?.length) {
      return (
        <div className="fp-lyrics-hint">
          {current.lyricsHint.map((line, idx) => (
            <p key={idx} className={idx === 0 ? "is-active" : ""}>
              {line}
            </p>
          ))}
          <button
            type="button"
            className="fp-retry-btn"
            onClick={onRetryLyrics}
          >
            <RefreshCw size={14} /> Tìm lại lời bài hát
          </button>
        </div>
      );
    }
    return (
      <div className="fp-lyrics-state">
        <MicVocal size={28} />
        <p>Chưa tìm thấy lời cho "{current.title}".</p>
        <button type="button" className="fp-retry-btn" onClick={onRetryLyrics}>
          <RefreshCw size={14} /> Thử tìm lại
        </button>
      </div>
    );
  };

  const queueScrollRef = useRef<HTMLDivElement>(null);
  const [queueViewport, setQueueViewport] = useState({ scrollTop: 0, height: 560 });
  useEffect(() => {
    const el = queueScrollRef.current;
    if (!el) return;
    let rafId = 0;
    const sync = () => {
      rafId = 0;
      const nextTop = el.scrollTop;
      const nextH = Math.max(240, el.clientHeight || 560);
      setQueueViewport((prev) =>
        Math.abs(prev.scrollTop - nextTop) < 20 && Math.abs(prev.height - nextH) < 8
          ? prev
          : { scrollTop: nextTop, height: nextH },
      );
    };
    const schedule = () => {
      if (!rafId) rafId = window.requestAnimationFrame(sync);
    };
    sync();
    el.addEventListener("scroll", schedule, { passive: true });
    const ro = typeof ResizeObserver !== "undefined" ? new ResizeObserver(schedule) : null;
    ro?.observe(el);
    return () => {
      if (rafId) window.cancelAnimationFrame(rafId);
      el.removeEventListener("scroll", schedule);
      ro?.disconnect();
    };
  }, [activeTab, desktopSideTab, queue.length]);

  const queueRange = computeVirtualRange(queue.length, queueViewport.scrollTop, queueViewport.height, 62, 8);
  const visibleQueueRows: ReactNode[] = [];
  for (let i = queueRange.start; i < queueRange.end; i++) {
    const t = queue[i];
    visibleQueueRows.push(
      <div
        key={`${t.id}-${i}`}
        className={`fp-queue-row ${t.id === current.id ? "is-current" : ""}`}
        data-queue-index={i}
      >
        <button
          type="button"
          className="fp-queue-pick"
          onClick={() => onChooseTrack(t)}
        >
          <Artwork src={t.image} loading="lazy" />
          <span>
            <span className="queue-title-row">
              <strong>{t.title}</strong>
            </span>
            <small>{t.artist}</small>
          </span>
        </button>
        {t.id !== current.id && (
          <button
            type="button"
            className="fp-queue-remove"
            aria-label={`Xóa ${t.title} khỏi hàng đợi`}
            onClick={() => onRemoveQueuedTrack(t.id, i)}
          >
            <X size={15} />
          </button>
        )}
      </div>,
    );
  }

  const renderQueueBody = () => (
    <div
      ref={queueScrollRef}
      className="fp-queue-list"
      data-total-rows={queue.length}
      data-virtualized={queue.length > 0 ? "true" : "false"}
    >
      <div className="queue-mode-bar" role="group" aria-label="Chế độ hàng đợi">
        <button
          type="button"
          className={`queue-mode-pill ${autoRadio ? "is-active" : ""}`}
          aria-pressed={autoRadio}
          onClick={onToggleAutoRadio}
        >
          <Radio size={13} />
          <span>Auto Radio</span>
        </button>
      </div>
      {queueRange.topPad > 0 && <div aria-hidden="true" style={{ height: queueRange.topPad, flexShrink: 0 }} />}
      {visibleQueueRows}
      {queueRange.bottomPad > 0 && <div aria-hidden="true" style={{ height: queueRange.bottomPad, flexShrink: 0 }} />}
      {!queue.length && (
        <p className="muted p-4 text-center">Chưa có bài hát trong hàng đợi.</p>
      )}
    </div>
  );

  return (
    <div
      ref={dialogRef}
      className={`full-player fp-liquid ${activeTab === "lyrics" ? "is-lyrics-mode" : ""}`}
      role="dialog"
      aria-modal="true"
      aria-label="Bài hát đang chọn"
    >
      {/* Liquid Glass Multi-Layer Ambient Stage */}
      <div className="fp-ambient" aria-hidden="true">
        <Artwork className="fp-ambient-art" src={current.image} alt="" />
        <span
          className="fp-ambient-orb is-a"
          style={{
            background: `radial-gradient(circle, ${trackAccent}66 0%, transparent 72%)`,
          }}
        />
        <span
          className="fp-ambient-orb is-b"
          style={{
            background: `radial-gradient(circle, ${theme.sweepColors[1]}52 0%, transparent 72%)`,
          }}
        />
        <span className="fp-ambient-scrim" />
      </div>

      <div className="fp-shell">
        {/* Safe-area Aware Top Bar */}
        <header className="fp-topbar">
          <button
            type="button"
            className="fp-circle-glass"
            autoFocus
            aria-label="Đóng màn hình bài hát"
            onClick={onClose}
          >
            <ChevronDown size={24} />
          </button>

          {activeTab === "lyrics" ? (
            <div className="fp-topbar-song">
              <strong>{current.title}</strong>
              <small>{current.artist}</small>
            </div>
          ) : (
            <GlassTabs
              aria-label="Chuyển chế độ trình phát"
              size="sm"
              value={activeTab}
              onValueChange={(next) => onChangeTab(next as FullPlayerTab)}
              highlightClassName="bg-white/95"
              options={[
                { value: "playing", label: "Đang phát" },
                { value: "lyrics", label: "Lời bài hát" },
                { value: "queue", label: "Hàng đợi" },
              ]}
              className="fp-mode-tabs"
            />
          )}

          <div className="fp-topbar-actions">
            {activeTab === "lyrics" && (
              <button
                type="button"
                className="fp-pill-glass"
                onClick={() => onChangeTab("playing")}
              >
                <Disc3 size={15} /> Trình phát
              </button>
            )}
            {!isAndroid && (
              <button
                type="button"
                className={`fp-circle-glass ${lyricsPinned ? "is-active" : ""}`}
                aria-label="Ghim lời bài hát ra Desktop"
                title={
                  lyricsPinned
                    ? "Đang ghim widget lời bài hát"
                    : "Ghim lời bài hát ra Desktop"
                }
                onClick={onPinLyricsWidget}
              >
                <Pin size={17} />
              </button>
            )}
            <button
              type="button"
              className={`fp-circle-glass ${showSoundSheet ? "is-active" : ""}`}
              aria-label="Cài đặt âm thanh và hẹn giờ"
              onClick={() => setShowSoundSheet((v) => !v)}
            >
              <SlidersHorizontal size={17} />
            </button>
          </div>
        </header>

        {/* Inline Liquid Glass EQ & Sleep Sheet */}
        {showSoundSheet && (
          <div className="fp-sound-sheet">
            <div className="fp-sound-sheet-row">
              <span className="fp-sheet-label">Preset EQ</span>
              <div className="deck-chip-row">
                {EQ_PRESETS.map((p) => (
                  <button
                    key={p.id}
                    type="button"
                    className={`widget-chip ${eqPreset === p.id ? "is-active" : ""}`}
                    onClick={() => onSelectEqPreset(p.id)}
                  >
                    {p.label}
                  </button>
                ))}
              </div>
            </div>
            <div className="fp-sound-sheet-row">
              <span className="fp-sheet-label">
                <Moon size={13} /> Hẹn giờ tắt nhạc
                {sleepRemainingSec !== null
                  ? ` (${formatCountdown(sleepRemainingSec)})`
                  : ""}
              </span>
              <div className="deck-chip-row">
                {[null, 15, 30, 60].map((m) => (
                  <button
                    key={String(m)}
                    type="button"
                    className={`widget-chip ${sleepMinutes === m ? "is-active" : ""}`}
                    onClick={() => onSetSleepMinutes(m)}
                  >
                    {m === null ? "Tắt" : `${m}p`}
                  </button>
                ))}
              </div>
            </div>
          </div>
        )}

        {/* IMMERSIVE SPOTIFY-STYLE LYRICS VIEW */}
        {activeTab === "lyrics" ? (
          <section className="fp-lyrics-stage" aria-label="Lời bài hát đồng bộ">
            <div className="fp-lyrics-stage-body">
              {lyricsSource && (
                <span className="fp-lyrics-source-pill">
                  <MicVocal size={12} /> {lyricsSource}
                </span>
              )}
              {renderLyricsBody("spotify")}
            </div>

            <footer className="fp-lyrics-dock">
              <FullPlayerProgressBar
                fallbackDuration={current.duration}
                disabled={!current.url || !duration}
                trackAccent="#ffffff"
                onSeek={onSeek}
              />
              <div className="fp-controls-row">
                <button
                  type="button"
                  className={`fp-icon-btn ${liked ? "is-liked" : ""}`}
                  aria-label={liked ? "Bỏ yêu thích" : "Yêu thích"}
                  onClick={() => onToggleFavorite(current.id)}
                >
                  <Heart size={20} fill={liked ? "currentColor" : "none"} />
                </button>
                <button
                  type="button"
                  className="fp-icon-btn"
                  aria-label="Bài trước"
                  onClick={() => onSkip(-1)}
                >
                  <SkipBack size={24} fill="currentColor" />
                </button>
                <GlassButton
                  size="xl"
                  material="tinted"
                  className="fp-play-btn is-light"
                  aria-label={playing ? "Tạm dừng" : "Phát nhạc"}
                  onClick={onTogglePlay}
                >
                  {playing ? (
                    <Pause fill="currentColor" />
                  ) : (
                    <Play fill="currentColor" />
                  )}
                </GlassButton>
                <button
                  type="button"
                  className="fp-icon-btn"
                  aria-label="Bài tiếp theo"
                  onClick={() => onSkip(1)}
                >
                  <SkipForward size={24} fill="currentColor" />
                </button>
                <button
                  type="button"
                  className="fp-icon-btn"
                  aria-label="Mở hàng đợi"
                  onClick={() => onChangeTab("queue")}
                >
                  <ListMusic size={20} />
                </button>
              </div>
            </footer>
          </section>
        ) : activeTab === "queue" ? (
          <section className="fp-queue-stage" aria-label="Hàng đợi phát">
            <div className="fp-glass-card fp-queue-panel">
              <div className="fp-glass-card-head">
                <h3>Hàng đợi của bạn · {queue.length} bài</h3>
                <button
                  type="button"
                  className="fp-pill-glass"
                  onClick={() => onChangeTab("playing")}
                >
                  Về trình phát
                </button>
              </div>
              {renderQueueBody()}
            </div>
          </section>
        ) : (
          /* LIQUID GLASS NOW PLAYING STAGE (Desktop Split / Mobile Flowing) */
          <div className="fp-main-grid">
            <section className="fp-player-col">
              <div className={`fp-art-card ${playing ? "is-playing" : ""}`}>
                <Artwork src={current.image} alt={`Ảnh bìa ${current.title}`} />
                <div className="fp-art-gloss" aria-hidden="true" />
              </div>

              <div className="fp-spectrum-wrap">
                <AudioSpectrum
                  analyser={analyser}
                  playing={playing}
                  accent={trackAccent}
                  bars={26}
                  height={24}
                  reduced={reduced}
                />
              </div>

              <div className="fp-meta-row">
                <div className="fp-meta-copy">
                  <h2>{current.title}</h2>
                  <p>{current.artist}</p>
                  <span className="fp-source-pill">
                    <i style={{ background: trackAccent }} />
                    {sourceLabel}
                  </span>
                </div>
                <button
                  type="button"
                  className={`fp-heart-btn ${liked ? "is-liked" : ""}`}
                  aria-label={liked ? "Bỏ yêu thích" : "Yêu thích"}
                  onClick={() => onToggleFavorite(current.id)}
                >
                  <Heart size={22} fill={liked ? "currentColor" : "none"} />
                </button>
              </div>

              <FullPlayerProgressBar
                fallbackDuration={current.duration}
                disabled={!current.url || !duration}
                trackAccent={trackAccent}
                onSeek={onSeek}
              />

              <div className="fp-controls-row">
                <button
                  type="button"
                  className={`fp-icon-btn ${shuffle ? "is-active" : ""}`}
                  aria-label={shuffle ? "Tắt phát ngẫu nhiên" : "Phát ngẫu nhiên"}
                  onClick={onToggleShuffle}
                >
                  <Shuffle size={19} />
                </button>
                <button
                  type="button"
                  className="fp-icon-btn"
                  aria-label="Bài trước"
                  onClick={() => onSkip(-1)}
                >
                  <SkipBack size={26} fill="currentColor" />
                </button>
                <GlassButton
                  size="xl"
                  material="tinted"
                  className="fp-play-btn"
                  aria-label={playing ? "Tạm dừng" : "Phát nhạc"}
                  onClick={onTogglePlay}
                >
                  {playing ? (
                    <Pause fill="currentColor" />
                  ) : (
                    <Play fill="currentColor" />
                  )}
                </GlassButton>
                <button
                  type="button"
                  className="fp-icon-btn"
                  aria-label="Bài tiếp theo"
                  onClick={() => onSkip(1)}
                >
                  <SkipForward size={26} fill="currentColor" />
                </button>
                <button
                  type="button"
                  className={`fp-icon-btn ${repeatMode !== "off" ? "is-active" : ""}`}
                  aria-label={repeatLabel}
                  title={repeatLabel}
                  onClick={onCycleRepeat}
                >
                  {repeatMode === "one" ? <Repeat1 size={20} /> : <Repeat size={20} />}
                </button>
              </div>

              {/* Mobile quick lyrics preview card */}
              <div className="fp-mobile-preview-only">
                <LiveLyricsPreviewCard
                  syncedLyrics={syncedText}
                  plainLyrics={plainText}
                  loading={lyricsData.loading}
                  fallbackHint={current.lyricsHint}
                  onOpenLyrics={() => onChangeTab("lyrics")}
                />
              </div>
            </section>

            {/* Desktop Right Liquid Glass Panel: Live Synced Lyrics or Queue */}
            <aside className="fp-side-col">
              <div className="fp-glass-card">
                <div className="fp-glass-card-head">
                  <div className="fp-side-switch">
                    <button
                      type="button"
                      className={desktopSideTab === "lyrics" ? "is-active" : ""}
                      onClick={() => setDesktopSideTab("lyrics")}
                    >
                      <MicVocal size={14} /> Lời bài hát
                    </button>
                    <button
                      type="button"
                      className={desktopSideTab === "queue" ? "is-active" : ""}
                      onClick={() => setDesktopSideTab("queue")}
                    >
                      <ListMusic size={14} /> Hàng đợi ({queue.length})
                    </button>
                  </div>
                  {desktopSideTab === "lyrics" && (
                    <button
                      type="button"
                      className="fp-pill-glass"
                      onClick={() => onChangeTab("lyrics")}
                    >
                      Toàn màn hình
                    </button>
                  )}
                </div>
                <div className="fp-side-scroll">
                  {desktopSideTab === "lyrics"
                    ? renderLyricsBody("spotify")
                    : renderQueueBody()}
                </div>
              </div>
            </aside>
          </div>
        )}
      </div>
    </div>
  );
}
