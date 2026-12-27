import { useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { invoke, isTauri } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import {
  Disc3,
  Heart,
  ListMusic,
  Lock,
  LockOpen,
  Maximize2,
  MicVocal,
  Moon,
  Pause,
  Pin,
  PinOff,
  Play,
  SkipBack,
  SkipForward,
  SlidersHorizontal,
  Sparkles,
  X,
} from "lucide-react";
import {
  DEFAULT_WIDGET_APPEARANCE,
  EQ_PRESETS,
  time,
  tracks,
  type EqPresetId,
  type WidgetAppearance,
  type WidgetKind,
} from "../data";
import { Artwork } from "./Artwork";
import { DEFAULT_GLASS_TUNING, type GlassTuning } from "./GlassControls";
import { findActiveLyricIndex, parseLrc } from "./SyncedLyricsView";

export type WidgetTrackItem = {
  id: string;
  title: string;
  artist?: string;
  image?: string;
  duration?: number;
};

export type WidgetPlaylistItem = {
  id: string;
  name: string;
  count: number;
};

export type WidgetPlayerState = {
  id?: string;
  title?: string;
  artist?: string;
  image?: string;
  playing?: boolean;
  position?: number;
  duration?: number;
  liked?: boolean;
  accent?: string;
  desktopMode?: boolean;
  covered?: boolean;
  locked?: boolean;
  quickPicks?: WidgetTrackItem[];
  queue?: WidgetTrackItem[];
  eqPreset?: EqPresetId;
  sleepMinutes?: number | null;
  sleepRemainingSec?: number | null;
  syncedLyrics?: string;
  plainLyrics?: string;
  lyricsHint?: string[];
  playlists?: WidgetPlaylistItem[];
  favoritesCount?: number;
  appearance?: WidgetAppearance;
  glassTuning?: GlassTuning;
};

export interface WidgetActionHandlers {
  onTogglePlay: () => void;
  onSkip: (offset: number) => void;
  onSeek: (pos: number) => void;
  onToggleFavorite: () => void;
  onOpenApp: () => void;
  onOpenLyrics: () => void;
  onPlayTrack: (id: string) => void;
  onRemoveQueuedTrack: (id: string, index: number) => void;
  onSelectEqPreset: (preset: EqPresetId) => void;
  onSetSleepMinutes: (minutes: number | null) => void;
  onPlayMix: () => void;
  onPlayFavorites: () => void;
  onPlayPlaylist: (id: string) => void;
  onDragStart?: () => void;
  onToggleDesktopMode?: () => void;
  onToggleLock?: () => void;
  onClose?: () => void;
}

const SPECTRUM_HEIGHTS = [
  0.86, 0.98, 0.62, 0.44, 0.36, 0.52, 0.28, 0.22, 0.36, 0.58, 0.42, 0.34,
  0.24, 0.19, 0.26, 0.32, 0.22, 0.18, 0.16, 0.21, 0.17, 0.14,
];

function fmtTime(sec?: number) {
  const safe = Number.isFinite(sec) && (sec ?? 0) > 0 ? Math.floor(sec!) : 0;
  const m = Math.floor(safe / 60);
  const s = safe % 60;
  return `${m}:${String(s).padStart(2, "0")}`;
}

function fmtCountdown(sec?: number | null) {
  if (!sec || sec <= 0) return null;
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${m}:${String(s).padStart(2, "0")}`;
}

export function WidgetVisualSurface({
  kind,
  state,
  handlers,
  preview = false,
  error = "",
}: {
  kind: WidgetKind;
  state: WidgetPlayerState;
  handlers: WidgetActionHandlers;
  preview?: boolean;
  error?: string;
}) {
  const [seekingPos, setSeekingPos] = useState<number | null>(null);
  const rootRef = useRef<HTMLElement>(null);

  const appearance = state.appearance ?? DEFAULT_WIDGET_APPEARANCE;
  const tuning = state.glassTuning ?? DEFAULT_GLASS_TUNING;
  const desktopMode = state.desktopMode !== false;
  const locked = Boolean(state.locked);
  const total = state.duration && state.duration > 0 ? state.duration : 0;
  const pos = seekingPos ?? state.position ?? 0;
  const pct = total > 0 ? Math.max(0, Math.min(100, (pos / total) * 100)) : 0;
  const accent = state.accent || "#ff3d69";
  const picks = (state.quickPicks ?? []).slice(0, 5);
  const queueItems = (state.queue ?? []).slice(0, 6);
  const playlists = (state.playlists ?? []).slice(0, 3);
  const eqPreset = state.eqPreset ?? "original";
  const sleepMin = state.sleepMinutes ?? null;
  const sleepBadge = fmtCountdown(state.sleepRemainingSec);

  const parsedLines = useMemo(
    () => (state.syncedLyrics ? parseLrc(state.syncedLyrics) : []),
    [state.syncedLyrics],
  );
  const activeLyricIdx = useMemo(
    () => findActiveLyricIndex(parsedLines, pos),
    [parsedLines, pos],
  );

  const rimAlpha = Math.min(0.66, Math.max(0.18, 0.16 + tuning.refraction * 0.11));
  const causticAlpha = Math.min(0.32, Math.max(0.06, 0.08 + tuning.dispersion * 0.42));
  const glassStyle = {
    "--dw-accent": accent,
    "--dw-radius": `${kind === "compact" ? Math.min(24, appearance.cornerRadius) : appearance.cornerRadius}px`,
    "--dw-bg-opacity": appearance.opacity,
    "--dw-bg-opacity-deep": Math.min(0.96, appearance.opacity + 0.08),
    "--dw-blur": `${appearance.blur}px`,
    "--dw-rim-alpha": rimAlpha,
    "--dw-caustic-alpha": causticAlpha,
  } as CSSProperties;

  const dragProps = !preview
    ? {
        onPointerDown: (event: React.PointerEvent) => {
          if (
            event.button === 0 &&
            !(event.target as HTMLElement).closest("button, input")
          ) {
            handlers.onDragStart?.();
          }
        },
        title: "Kéo để di chuyển widget",
      }
    : {};

  const windowTools = !preview ? (
    <div className="dw-brand-tools">
      <img
        className="dw-brand-icon"
        src="/dmusic-icon.png"
        alt=""
        aria-hidden="true"
      />
      <div className="dw-micro-tools">
        <button
          type="button"
          className={!desktopMode ? "is-active" : undefined}
          aria-label={
            desktopMode ? "Ghim nổi trên cùng" : "Ghim xuống nền Desktop"
          }
          title={
            desktopMode
              ? "Đang ghim nền Desktop · Bấm để nổi trên cùng"
              : "Đang nổi trên cùng · Bấm để ghim nền Desktop"
          }
          onClick={handlers.onToggleDesktopMode}
        >
          {desktopMode ? (
            <Pin size={10} aria-hidden="true" />
          ) : (
            <PinOff size={10} aria-hidden="true" />
          )}
        </button>
        <button
          type="button"
          className={locked ? "is-active" : undefined}
          aria-label="Khóa bấm xuyên Desktop"
          title="Khóa vị trí (bấm xuyên qua — mở khóa từ khay hệ thống hoặc Studio)"
          onClick={handlers.onToggleLock}
        >
          {locked ? (
            <Lock size={10} aria-hidden="true" />
          ) : (
            <LockOpen size={10} aria-hidden="true" />
          )}
        </button>
        <button
          type="button"
          aria-label="Đóng widget desktop"
          title="Đóng widget"
          onClick={handlers.onClose}
        >
          <X size={11} aria-hidden="true" />
        </button>
      </div>
    </div>
  ) : (
    <img
      className="dw-brand-icon"
      src="/dmusic-icon.png"
      alt=""
      aria-hidden="true"
    />
  );

  const commitSeek = (nextPos: number) => {
    setSeekingPos(null);
    handlers.onSeek(nextPos);
  };

  return (
    <section
      ref={rootRef}
      className={`desktop-widget dw-surface-${kind} ${preview ? "is-preview" : "is-window"}`}
      aria-label={`Widget DMusic · ${kind}`}
      style={glassStyle}
      onPointerMove={(e) => {
        const el = rootRef.current;
        if (!el) return;
        const r = el.getBoundingClientRect();
        if (r.width > 0 && r.height > 0) {
          el.style.setProperty(
            "--dw-mx",
            `${(((e.clientX - r.left) / r.width) * 100).toFixed(1)}%`,
          );
          el.style.setProperty(
            "--dw-my",
            `${(((e.clientY - r.top) / r.height) * 100).toFixed(1)}%`,
          );
        }
      }}
    >
      <Artwork
        className="dw-ambient-art"
        src={state.image || "/dmusic-icon.png"}
        alt=""
        aria-hidden="true"
      />
      <div className="dw-glass-veil" aria-hidden="true" />
      <div className="dw-glass-caustic" aria-hidden="true" />
      <div className="dw-glass-rim" aria-hidden="true" />

      {kind === "player" && (
        <>
          <div className="dw-body">
            <div className="dw-hero" {...dragProps}>
              <div className="dw-art-frame">
                <Artwork
                  className="dw-art"
                  src={state.image || "/dmusic-icon.png"}
                  alt=""
                />
              </div>

              <div className="dw-right-col">
                <div className="dw-head-row">
                  <div className="dw-meta">
                    <div className="dw-title-line">
                      <strong title={state.title}>
                        {state.title || "Chọn bài hát"}
                      </strong>
                      <span
                        className={`dw-pill ${state.playing ? "is-playing" : ""}`}
                      >
                        {state.playing ? "Đang phát" : "Tạm dừng"}
                      </span>
                    </div>
                    <small
                      title={error || state.artist}
                      aria-live={error ? "polite" : "off"}
                      className={error ? "is-error" : undefined}
                    >
                      {error || state.artist || "DMusic"}
                    </small>
                  </div>
                  {windowTools}
                </div>

                <div className="dw-controls">
                  <div className="dw-transport">
                    <button
                      type="button"
                      className="dw-circle-btn"
                      aria-label="Bài trước"
                      onClick={() => handlers.onSkip(-1)}
                    >
                      <SkipBack size={15} fill="currentColor" aria-hidden="true" />
                    </button>
                    <button
                      type="button"
                      className="dw-play-btn"
                      aria-label={state.playing ? "Tạm dừng" : "Phát"}
                      onClick={handlers.onTogglePlay}
                    >
                      {state.playing ? (
                        <Pause size={18} fill="currentColor" strokeWidth={2.2} />
                      ) : (
                        <Play size={18} fill="currentColor" strokeWidth={2.2} />
                      )}
                    </button>
                    <button
                      type="button"
                      className="dw-circle-btn"
                      aria-label="Bài tiếp"
                      onClick={() => handlers.onSkip(1)}
                    >
                      <SkipForward size={15} fill="currentColor" aria-hidden="true" />
                    </button>
                  </div>

                  <div className="dw-secondary-tools">
                    <button
                      type="button"
                      className={`dw-circle-btn dw-heart ${state.liked ? "is-liked" : ""}`}
                      aria-label={state.liked ? "Bỏ yêu thích" : "Yêu thích"}
                      onClick={handlers.onToggleFavorite}
                    >
                      <Heart
                        size={14}
                        fill={state.liked ? "currentColor" : "none"}
                        aria-hidden="true"
                      />
                    </button>
                    <button
                      type="button"
                      className="dw-circle-btn"
                      aria-label="Mở DMusic"
                      onClick={handlers.onOpenApp}
                    >
                      <Maximize2 size={13} aria-hidden="true" />
                    </button>
                  </div>
                </div>
              </div>
            </div>

            <div className="dw-mid">
              {appearance.showSpectrum && (
                <div
                  className={`dw-spectrum ${state.playing ? "is-playing" : ""}`}
                  aria-hidden="true"
                >
                  {SPECTRUM_HEIGHTS.map((h, i) => (
                    <span
                      key={i}
                      style={
                        {
                          "--bar-h": h,
                          "--bar-d": `${(i % 7) * 0.08}s`,
                        } as CSSProperties
                      }
                    />
                  ))}
                </div>
              )}
              <div className="dw-seek-row">
                <span className="dw-time tabular-nums">{fmtTime(pos)}</span>
                <div
                  className="dw-seek-wrap"
                  style={{ "--pct": `${pct}%` } as CSSProperties}
                >
                  <input
                    type="range"
                    className="dw-seek"
                    aria-label="Vị trí phát trên widget"
                    min={0}
                    max={total || 1}
                    step={0.5}
                    value={Math.min(pos, total || 1)}
                    disabled={total <= 0}
                    onChange={(e) => setSeekingPos(Number(e.target.value))}
                    onPointerUp={(e) =>
                      commitSeek(Number((e.target as HTMLInputElement).value))
                    }
                    onKeyUp={(e) =>
                      commitSeek(Number((e.target as HTMLInputElement).value))
                    }
                  />
                </div>
                <span className="dw-time tabular-nums">{fmtTime(total)}</span>
              </div>
            </div>
          </div>

          {appearance.showQuickPicks && picks.length > 0 && (
            <div
              className="dw-picks-tray"
              role="group"
              aria-label="Chọn nhanh bài hát"
            >
              {picks.map((pick) => (
                <button
                  key={pick.id}
                  type="button"
                  className="dw-pick-btn"
                  aria-label={`Phát ${pick.title}`}
                  title={`${pick.title}${pick.artist ? ` · ${pick.artist}` : ""}`}
                  onClick={() => handlers.onPlayTrack(pick.id)}
                >
                  <Artwork
                    className="dw-pick-art"
                    src={pick.image || "/dmusic-icon.png"}
                    alt=""
                  />
                </button>
              ))}
            </div>
          )}
        </>
      )}

      {kind === "compact" && (
        <div className="dw-compact-shell" {...dragProps}>
          <div className="dw-compact-row">
            <div className="dw-compact-art-frame">
              <Artwork
                className="dw-art"
                src={state.image || "/dmusic-icon.png"}
                alt=""
              />
            </div>
            <div className="dw-meta">
              <strong title={state.title}>{state.title || "Chọn bài hát"}</strong>
              <small title={state.artist}>{state.artist || "DMusic"}</small>
            </div>
            <div className="dw-transport">
              <button
                type="button"
                className="dw-circle-btn"
                aria-label="Bài trước"
                onClick={() => handlers.onSkip(-1)}
              >
                <SkipBack size={14} fill="currentColor" />
              </button>
              <button
                type="button"
                className="dw-play-btn is-sm"
                aria-label={state.playing ? "Tạm dừng" : "Phát"}
                onClick={handlers.onTogglePlay}
              >
                {state.playing ? (
                  <Pause size={15} fill="currentColor" />
                ) : (
                  <Play size={15} fill="currentColor" />
                )}
              </button>
              <button
                type="button"
                className="dw-circle-btn"
                aria-label="Bài tiếp"
                onClick={() => handlers.onSkip(1)}
              >
                <SkipForward size={14} fill="currentColor" />
              </button>
            </div>
            {!preview && windowTools}
          </div>
          <div className="dw-compact-progress" aria-hidden="true">
            <span style={{ width: `${pct}%` }} />
          </div>
        </div>
      )}

      {kind === "vinyl" && (
        <div className="dw-vinyl-shell">
          <div className="dw-mini-head" {...dragProps}>
            <span className="dw-card-tag">
              <Disc3 size={13} /> Đĩa nhạc
            </span>
            {windowTools}
          </div>
          <div className={`dw-vinyl-disc ${state.playing ? "is-spinning" : ""}`}>
            <Artwork src={state.image || "/dmusic-icon.png"} alt="" />
            <button
              type="button"
              className="dw-vinyl-core"
              aria-label={state.playing ? "Tạm dừng đĩa nhạc" : "Phát đĩa nhạc"}
              onClick={handlers.onTogglePlay}
            >
              {state.playing ? (
                <Pause size={18} fill="currentColor" />
              ) : (
                <Play size={18} fill="currentColor" />
              )}
            </button>
          </div>
          <div className="dw-vinyl-meta">
            <strong>{state.title || "Chọn bài hát"}</strong>
            <small>{state.artist || "DMusic"}</small>
          </div>
        </div>
      )}

      {kind === "queue" && (
        <div className="dw-queue-shell">
          <div className="dw-mini-head" {...dragProps}>
            <span className="dw-card-tag">
              <ListMusic size={13} /> Hàng đợi · {queueItems.length} bài
            </span>
            {windowTools}
          </div>
          <div className="dw-queue-list">
            {queueItems.length ? (
              queueItems.map((item, idx) => (
                <div className="dw-queue-row" key={`${item.id}-${idx}`}>
                  <button
                    type="button"
                    className="dw-queue-pick"
                    onClick={() => handlers.onPlayTrack(item.id)}
                  >
                    <Artwork src={item.image || "/dmusic-icon.png"} alt="" />
                    <span>
                      <strong>{item.title}</strong>
                      <small>{item.artist || "DMusic"}</small>
                    </span>
                    <em className="tabular-nums">
                      {item.duration ? time(item.duration) : ""}
                    </em>
                  </button>
                  <button
                    type="button"
                    className="dw-queue-del"
                    aria-label={`Xóa ${item.title} khỏi hàng đợi`}
                    onClick={() => handlers.onRemoveQueuedTrack(item.id, idx)}
                  >
                    <X size={13} />
                  </button>
                </div>
              ))
            ) : (
              <p className="dw-empty-note">
                Chưa có bài tiếp theo trong hàng đợi.
              </p>
            )}
          </div>
        </div>
      )}

      {kind === "sound" && (
        <div className="dw-sound-shell">
          <div className="dw-mini-head" {...dragProps}>
            <span className="dw-card-tag">
              <SlidersHorizontal size={13} /> Âm thanh & Hẹn giờ
            </span>
            <div className="dw-head-right">
              {sleepBadge && (
                <span className="dw-sleep-pill tabular-nums">
                  <Moon size={11} /> {sleepBadge}
                </span>
              )}
              {windowTools}
            </div>
          </div>
          <div className="dw-sound-group">
            <span>Preset EQ</span>
            <div className="dw-chip-grid">
              {EQ_PRESETS.map((p) => (
                <button
                  key={p.id}
                  type="button"
                  className={`dw-chip ${eqPreset === p.id ? "is-active" : ""}`}
                  onClick={() => handlers.onSelectEqPreset(p.id)}
                >
                  {p.label}
                </button>
              ))}
            </div>
          </div>
          <div className="dw-sound-group">
            <span>Hẹn giờ tắt nhạc</span>
            <div className="dw-chip-grid">
              {[null, 15, 30, 60].map((m) => (
                <button
                  key={String(m)}
                  type="button"
                  className={`dw-chip ${sleepMin === m ? "is-active" : ""}`}
                  onClick={() => handlers.onSetSleepMinutes(m)}
                >
                  {m === null ? "Tắt" : `${m}p`}
                </button>
              ))}
            </div>
          </div>
        </div>
      )}

      {kind === "lyrics" && (
        <div className="dw-lyrics-shell">
          <div className="dw-mini-head" {...dragProps}>
            <span className="dw-card-tag">
              <MicVocal size={13} /> Lời bài hát · {state.title || "DMusic"}
            </span>
            <div className="dw-head-right">
              <button
                type="button"
                className="dw-play-mini"
                aria-label={state.playing ? "Tạm dừng" : "Phát"}
                onClick={handlers.onTogglePlay}
              >
                {state.playing ? (
                  <Pause size={12} fill="currentColor" />
                ) : (
                  <Play size={12} fill="currentColor" />
                )}
              </button>
              <button
                type="button"
                className="dw-play-mini"
                aria-label="Mở lời bài hát toàn màn hình"
                onClick={handlers.onOpenLyrics}
              >
                <Maximize2 size={11} />
              </button>
              {!preview && windowTools}
            </div>
          </div>
          <button
            type="button"
            className="dw-lyrics-lines"
            onClick={handlers.onOpenLyrics}
          >
            {parsedLines.length ? (
              <>
                <span className="is-prev">
                  {activeLyricIdx > 0 ? parsedLines[activeLyricIdx - 1]?.text : " "}
                </span>
                <strong className="is-current">
                  {parsedLines[Math.max(0, activeLyricIdx)]?.text}
                </strong>
                <span className="is-next">
                  {parsedLines[Math.max(0, activeLyricIdx) + 1]?.text || " "}
                </span>
              </>
            ) : (
              <>
                <strong className="is-current">
                  {state.lyricsHint?.[0] ||
                    state.plainLyrics?.split(/\r?\n/).find(Boolean) ||
                    "Chạm để xem lời bài hát"}
                </strong>
                <span className="is-next">
                  {state.lyricsHint?.[1] || state.artist || "DMusic Sync"}
                </span>
              </>
            )}
          </button>
        </div>
      )}

      {kind === "mix" && (
        <div className="dw-mix-shell">
          <div className="dw-mini-head" {...dragProps}>
            <span className="dw-card-tag">
              <Sparkles size={13} /> Mix & Playlist nhanh
            </span>
            {windowTools}
          </div>
          <button
            type="button"
            className="dw-mix-cta"
            onClick={handlers.onPlayMix}
          >
            <Play size={14} fill="currentColor" /> Phát Mix của bạn
          </button>
          <button
            type="button"
            className="dw-mix-fav"
            onClick={handlers.onPlayFavorites}
          >
            <Heart size={13} fill="currentColor" />
            <span>Bài hát yêu thích</span>
            <em className="tabular-nums">{state.favoritesCount ?? 0} bài</em>
          </button>
          <div className="dw-mix-playlists">
            {playlists.length ? (
              playlists.map((pl) => (
                <button
                  key={pl.id}
                  type="button"
                  className="dw-chip"
                  onClick={() => handlers.onPlayPlaylist(pl.id)}
                >
                  {pl.name}
                </button>
              ))
            ) : (
              <button
                type="button"
                className="dw-chip"
                onClick={handlers.onOpenApp}
              >
                Mở thư viện playlist
              </button>
            )}
          </div>
        </div>
      )}
    </section>
  );
}

export function DesktopWidget({ kind = "player" }: { kind?: WidgetKind }) {
  const nativeEnv = isTauri();
  const [hidden, setHidden] = useState(() => document.hidden);
  const [state, setState] = useState<WidgetPlayerState>(() =>
    nativeEnv
      ? { desktopMode: true }
      : {
          desktopMode: true,
          id: tracks[0].id,
          title: tracks[0].title,
          artist: tracks[0].artist,
          image: tracks[0].image,
          playing: false,
          position: 5,
          duration: tracks[0].duration,
          accent: tracks[0].accent,
          syncedLyrics: tracks[0].syncedLyrics,
          quickPicks: tracks.slice(1, 6).map((t) => ({
            id: t.id,
            title: t.title,
            artist: t.artist,
            image: t.image,
          })),
          queue: tracks.slice(1, 5).map((t) => ({
            id: t.id,
            title: t.title,
            artist: t.artist,
            image: t.image,
            duration: t.duration,
          })),
          eqPreset: "original",
          sleepMinutes: null,
          favoritesCount: 3,
          playlists: [{ id: "p1", name: "Đêm chill", count: 4 }],
        },
  );
  const [error, setError] = useState("");

  const act = (action: string) => {
    if (!nativeEnv) return;
    void invoke("widget_action", { action })
      .then(() => setError(""))
      .catch(() => setError("Chưa gửi được lệnh. Mở lại DMusic để thử lại."));
  };

  useEffect(() => {
    if (!nativeEnv) return;
    let disposed = false;
    let receivedEvent = false;
    const refresh = async () => {
      try {
        const value = await invoke<WidgetPlayerState | null>("widget_state");
        if (value && !disposed && !receivedEvent) setState(value);
      } catch {
        if (!disposed) setError("Mở DMusic để kết nối trình phát.");
      }
    };
    const off = listen<WidgetPlayerState>("player-state", (event) => {
      receivedEvent = true;
      if (!disposed) {
        setState(event.payload);
        setError("");
      }
    });
    void off.then(refresh);
    const onVisible = () => {
      setHidden(document.hidden);
      if (document.visibilityState === "visible") {
        receivedEvent = false;
        void refresh();
      }
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      disposed = true;
      document.removeEventListener("visibilitychange", onVisible);
      void off.then((unlisten) => unlisten());
    };
  }, [nativeEnv]);

  const handlers: WidgetActionHandlers = {
    onTogglePlay: () => {
      if (!nativeEnv) {
        setState((prev) => ({ ...prev, playing: !prev.playing }));
        return;
      }
      act("toggle");
    },
    onSkip: (offset) => act(offset < 0 ? "previous" : "next"),
    onSeek: (pos) => {
      setState((prev) => ({ ...prev, position: pos }));
      if (nativeEnv) void invoke("widget_seek", { position: pos }).catch(() => {});
    },
    onToggleFavorite: () => act("favorite"),
    onOpenApp: () => act("open"),
    onOpenLyrics: () => act("open_lyrics"),
    onPlayTrack: (id) => {
      if (!nativeEnv) return;
      void invoke("widget_play_track", { id })
        .then(() => setError(""))
        .catch(() => setError("Chưa chuyển được bài. Mở lại DMusic để thử lại."));
    },
    onRemoveQueuedTrack: (id, index) => {
      if (!nativeEnv) return;
      void invoke("widget_remove_track", { id, index }).catch(() => {});
    },
    onSelectEqPreset: (preset) => {
      if (!nativeEnv) {
        setState((prev) => ({ ...prev, eqPreset: preset }));
        return;
      }
      void invoke("widget_set_eq", { preset }).catch(() => {});
    },
    onSetSleepMinutes: (minutes) => {
      if (!nativeEnv) {
        setState((prev) => ({ ...prev, sleepMinutes: minutes }));
        return;
      }
      void invoke("widget_set_sleep", { minutes }).catch(() => {});
    },
    onPlayMix: () => act("play_mix"),
    onPlayFavorites: () => act("play_favorites"),
    onPlayPlaylist: (id) => {
      if (nativeEnv) void invoke("widget_play_playlist", { id }).catch(() => {});
    },
    onDragStart: () => act("drag"),
    onToggleDesktopMode: () => act("toggle_pin"),
    onToggleLock: () => act("toggle_lock"),
    onClose: () => act("close"),
  };

  return (
    <main className="dw-window-host" data-widget-covered={state.covered || hidden || undefined}>
      <WidgetVisualSurface
        kind={kind}
        state={state}
        handlers={handlers}
        error={error}
      />
    </main>
  );
}
