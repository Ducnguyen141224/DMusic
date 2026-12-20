import { useEffect, useRef, useState, type CSSProperties } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import {
  Heart,
  Maximize2,
  Pause,
  Pin,
  PinOff,
  Play,
  SkipBack,
  SkipForward,
  X,
} from "lucide-react";
import { Artwork } from "./Artwork";

type QuickPick = {
  id: string;
  title: string;
  artist?: string;
  image?: string;
};

type PlayerState = {
  title?: string;
  artist?: string;
  image?: string;
  playing?: boolean;
  position?: number;
  duration?: number;
  liked?: boolean;
  accent?: string;
  desktopMode?: boolean;
  quickPicks?: QuickPick[];
};

const SPECTRUM_HEIGHTS = [
  0.86, 0.98, 0.62, 0.44, 0.36, 0.52, 0.28, 0.22, 0.36, 0.58, 0.42,
  0.34, 0.24, 0.19, 0.26, 0.32, 0.22, 0.18, 0.16, 0.21, 0.17, 0.14,
];

function fmtTime(sec?: number) {
  const safe = Number.isFinite(sec) && (sec ?? 0) > 0 ? Math.floor(sec!) : 0;
  const m = Math.floor(safe / 60);
  const s = safe % 60;
  return `${m}:${String(s).padStart(2, "0")}`;
}

export function DesktopWidget() {
  const [state, setState] = useState<PlayerState>({ desktopMode: true });
  const [error, setError] = useState("");
  const [seekingPos, setSeekingPos] = useState<number | null>(null);
  const rootRef = useRef<HTMLElement>(null);

  const act = (action: string) => {
    void invoke("widget_action", { action })
      .then(() => setError(""))
      .catch(() => setError("Chưa gửi được lệnh. Mở lại DMusic để thử lại."));
  };

  const playPick = (id: string) => {
    void invoke("widget_play_track", { id })
      .then(() => setError(""))
      .catch(() => setError("Chưa chuyển được bài. Mở lại DMusic để thử lại."));
  };

  const commitSeek = (pos: number) => {
    setSeekingPos(null);
    setState((prev) => ({ ...prev, position: pos }));
    void invoke("widget_seek", { position: pos }).catch(() => {});
  };

  useEffect(() => {
    let disposed = false;
    let receivedEvent = false;
    const refresh = async () => {
      try {
        const value = await invoke<PlayerState | null>("widget_state");
        if (value && !disposed && !receivedEvent) setState(value);
      } catch {
        if (!disposed) setError("Mở DMusic để kết nối trình phát.");
      }
    };
    const off = listen<PlayerState>("player-state", (event) => {
      receivedEvent = true;
      if (!disposed) { setState(event.payload); setError(""); }
    });
    // Subscribe before reading so a late snapshot cannot overwrite a newer event.
    void off.then(refresh);
    const onVisible = () => {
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
  }, []);

  const desktopMode = state.desktopMode !== false;
  const total = state.duration && state.duration > 0 ? state.duration : 0;
  const pos = seekingPos ?? (state.position ?? 0);
  const pct = total > 0 ? Math.max(0, Math.min(100, (pos / total) * 100)) : 0;
  const accent = state.accent || "#ff3d69";
  const picks = (state.quickPicks ?? []).slice(0, 5);

  return (
    <main
      ref={rootRef}
      className="desktop-widget"
      aria-label="Widget DMusic trên desktop"
      style={{ "--dw-accent": accent } as CSSProperties}
      onPointerMove={(e) => {
        const el = rootRef.current;
        if (!el) return;
        const r = el.getBoundingClientRect();
        if (r.width > 0 && r.height > 0) {
          el.style.setProperty("--dw-mx", `${(((e.clientX - r.left) / r.width) * 100).toFixed(1)}%`);
          el.style.setProperty("--dw-my", `${(((e.clientY - r.top) / r.height) * 100).toFixed(1)}%`);
        }
      }}
    >
      <Artwork
        className="dw-ambient-art"
        src={state.image || "/dmusic-icon.png"}
        alt=""
        aria-hidden="true"
      />
      <div className="dw-glass-caustic" aria-hidden="true" />
      <div className="dw-glass-rim" aria-hidden="true" />

      <div className="dw-body">
        <div
          className="dw-hero"
          onPointerDown={(event) => {
            if (event.button === 0 && !(event.target as HTMLElement).closest("button")) {
              act("drag");
            }
          }}
          title="Kéo để di chuyển widget"
        >
          <div className="dw-art-frame">
            <Artwork className="dw-art" src={state.image || "/dmusic-icon.png"} alt="" />
          </div>

          <div className="dw-right-col">
            <div className="dw-head-row">
              <div className="dw-meta">
                <div className="dw-title-line">
                  <strong title={state.title}>{state.title || "Chọn bài hát"}</strong>
                  <span className={`dw-pill ${state.playing ? "is-playing" : ""}`}>
                    {state.playing ? "Đang phát" : "Tạm dừng"}
                  </span>
                </div>
                <small
                  title={error || state.artist}
                  aria-live={error ? "polite" : "off"}
                  className={error ? "is-error" : undefined}
                >
                  {error || state.artist || "Thư viện của bạn"}
                </small>
              </div>

              <div className="dw-brand-tools">
                <img className="dw-brand-icon" src="/dmusic-icon.png" alt="" aria-hidden="true" />
                <div className="dw-micro-tools">
                  <button
                    type="button"
                    className={!desktopMode ? "is-active" : undefined}
                    aria-label={desktopMode ? "Ghim nổi trên cùng" : "Ghim xuống nền Desktop"}
                    title={
                      desktopMode
                        ? "Đang ghim nền Desktop · Bấm để nổi trên cùng"
                        : "Đang nổi trên cùng · Bấm để ghim nền Desktop"
                    }
                    onClick={() => act("toggle_pin")}
                  >
                    {desktopMode ? <Pin size={10} aria-hidden="true" /> : <PinOff size={10} aria-hidden="true" />}
                  </button>
                  <button
                    type="button"
                    aria-label="Đóng widget desktop"
                    title="Đóng widget"
                    onClick={() => act("close")}
                  >
                    <X size={11} aria-hidden="true" />
                  </button>
                </div>
              </div>
            </div>

            <div className="dw-controls">
              <div className="dw-transport">
                <button
                  type="button"
                  className="dw-circle-btn"
                  aria-label="Bài trước"
                  title="Bài trước"
                  onClick={() => act("previous")}
                >
                  <SkipBack size={15} fill="currentColor" aria-hidden="true" />
                </button>
                <button
                  type="button"
                  className="dw-play-btn"
                  aria-label={state.playing ? "Tạm dừng" : "Phát"}
                  title={state.playing ? "Tạm dừng" : "Phát"}
                  onClick={() => act("toggle")}
                >
                  {state.playing ? (
                    <Pause size={18} fill="currentColor" strokeWidth={2.2} aria-hidden="true" />
                  ) : (
                    <Play size={18} fill="currentColor" strokeWidth={2.2} aria-hidden="true" />
                  )}
                </button>
                <button
                  type="button"
                  className="dw-circle-btn"
                  aria-label="Bài tiếp"
                  title="Bài tiếp"
                  onClick={() => act("next")}
                >
                  <SkipForward size={15} fill="currentColor" aria-hidden="true" />
                </button>
              </div>

              <div className="dw-secondary-tools">
                <button
                  type="button"
                  className={`dw-circle-btn dw-heart ${state.liked ? "is-liked" : ""}`}
                  aria-label={state.liked ? "Bỏ yêu thích" : "Yêu thích"}
                  title={state.liked ? "Bỏ yêu thích" : "Yêu thích"}
                  onClick={() => act("favorite")}
                >
                  <Heart size={14} fill={state.liked ? "currentColor" : "none"} aria-hidden="true" />
                </button>
                <button
                  type="button"
                  className="dw-circle-btn"
                  aria-label="Mở DMusic"
                  title="Mở DMusic"
                  onClick={() => act("open")}
                >
                  <Maximize2 size={13} aria-hidden="true" />
                </button>
              </div>
            </div>
          </div>
        </div>

        <div className="dw-mid">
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
          <div className="dw-seek-row">
            <span className="dw-time tabular-nums">{fmtTime(pos)}</span>
            <div className="dw-seek-wrap" style={{ "--pct": `${pct}%` } as CSSProperties}>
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
                onPointerUp={(e) => commitSeek(Number((e.target as HTMLInputElement).value))}
                onKeyUp={(e) => commitSeek(Number((e.target as HTMLInputElement).value))}
              />
            </div>
            <span className="dw-time tabular-nums">{fmtTime(total)}</span>
          </div>
        </div>
      </div>

      {picks.length > 0 && (
        <div className="dw-picks-tray" role="group" aria-label="Chọn nhanh bài hát">
          {picks.map((pick) => (
            <button
              key={pick.id}
              type="button"
              className="dw-pick-btn"
              aria-label={`Phát ${pick.title}`}
              title={`${pick.title}${pick.artist ? ` · ${pick.artist}` : ""}`}
              onClick={() => playPick(pick.id)}
            >
              <Artwork className="dw-pick-art" src={pick.image || "/dmusic-icon.png"} alt="" />
            </button>
          ))}
        </div>
      )}
    </main>
  );
}
