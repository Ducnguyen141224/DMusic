import { memo, useState, type ReactNode } from "react";
import {
  Check,
  LayoutGrid,
  Layers,
  Lock,
  LockOpen,
  Moon,
  Pause,
  Pin,
  PinOff,
  Play,
  RotateCcw,
  SkipBack,
  SkipForward,
  SlidersHorizontal,
  Sparkles,
  Trash2,
  Waves,
} from "lucide-react";
import {
  DEFAULT_GLASS_TUNING,
  GlassActionButton,
  GlassButton,
  GlassCounter,
  GlassRangeSlider,
  GlassSwitch,
  GlassTabs,
  GlassWidgetCard,
  triggerAuraSweep,
  type GlassTuning,
} from "./GlassControls";
import { AudioSpectrum } from "./AudioSpectrum";
import { Artwork } from "./Artwork";
import {
  WidgetVisualSurface,
  type WidgetActionHandlers,
  type WidgetPlayerState,
} from "./DesktopWidget";
import { playbackTimeStore, usePlaybackTime, youtubeTimeStore } from "../playbackTime";
import {
  DEFAULT_WIDGET_APPEARANCE,
  EQ_PRESETS,
  WIDGET_WALLPAPERS,
  collections,
  resolveAuraTheme,
  time,
  type AuraThemeId,
  type Collection,
  type EqPresetId,
  type Track,
  type WidgetAppearance,
  type WidgetKind,
  type WidgetPackId,
  type WidgetWallpaperId,
} from "../data";

export interface WidgetCommonProps {
  youtube?: boolean;
  current: Track;
  queue: Track[];
  quickPicks: Array<{ id: string; title: string; artist: string; image: string }>;
  playlists: Array<{ id: string; name: string; count: number }>;
  playing: boolean;
  duration: number;
  liked: boolean;
  favoritesCount: number;
  analyser: AnalyserNode | null;
  reduced: boolean;
  eqPreset: EqPresetId;
  eqBands: { bass: number; mid: number; treble: number };
  sleepMinutes: number | null;
  sleepRemainingSec: number | null;
  auraTheme: AuraThemeId;
  customAuraColor?: string;
  glassTuning: GlassTuning;
  widgetAppearance: WidgetAppearance;
  syncedLyrics: string;
  plainLyrics: string;
  isAndroid: boolean;
  systemWidgetPinned: boolean;
  pinnedWidgets: WidgetKind[];
  lockedWidgets: Record<string, boolean>;
  onTogglePlay: () => void;
  onSkip: (offset: number) => void;
  onSeek: (value: number) => void;
  onToggleFavorite: (id: string) => void;
  onChooseTrack: (track: Track) => void;
  onPlayTrackById: (id: string) => void;
  onRemoveQueuedTrack: (id: string, index: number) => void;
  onOpenCollection: (collection: Collection) => void;
  onSelectEqPreset: (preset: EqPresetId) => void;
  onSetSleepMinutes: (minutes: number | null) => void;
  onUpdateGlassTuning: (next: GlassTuning) => void;
  onUpdateWidgetAppearance: (next: WidgetAppearance) => void;
  onOpenWidgetStudio?: () => void;
  onOpenFullPlayer: (tab?: "playing" | "lyrics" | "queue") => void;
  onPinSystemWidget: (kind?: WidgetKind) => void;
  onUnpinSystemWidget: (kind: WidgetKind) => void;
  onToggleWidgetLock: (kind: WidgetKind | null, locked: boolean) => void;
  onApplyWidgetPack: (pack: WidgetPackId) => void;
  onPlayMix: () => void;
  onPlayFavorites: () => void;
  onPlayPlaylist: (id: string) => void;
}

const SLEEP_OPTIONS: Array<{ label: string; minutes: number | null }> = [
  { label: "Tắt", minutes: null },
  { label: "15p", minutes: 15 },
  { label: "30p", minutes: 30 },
  { label: "60p", minutes: 60 },
];

function formatCountdown(sec: number) {
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${m}:${String(s).padStart(2, "0")}`;
}

function DeckNowProgress({
  effectiveDuration,
  accent,
  controls,
  youtube,
}: {
  effectiveDuration: number;
  accent: string;
  controls: ReactNode;
  youtube?: boolean;
}) {
  const { position } = usePlaybackTime(youtube ? youtubeTimeStore : playbackTimeStore);
  const progressPct = Math.min(
    100,
    Math.max(0, (position / effectiveDuration) * 100),
  );
  return (
    <>
      <div className="deck-progress-bar" aria-hidden="true">
        <span style={{ width: `${progressPct}%`, background: accent }} />
      </div>
      <div className="deck-widget-actions">
        <span className="deck-time tabular-nums">
          {time(position)} / {time(effectiveDuration)}
        </span>
        {controls}
      </div>
    </>
  );
}

type SoundControlsProps = Pick<
  WidgetCommonProps,
  | "eqPreset"
  | "eqBands"
  | "sleepMinutes"
  | "sleepRemainingSec"
  | "onSelectEqPreset"
  | "onSetSleepMinutes"
>;

function WidgetSoundControls({
  eqPreset,
  eqBands,
  sleepMinutes,
  sleepRemainingSec,
  onSelectEqPreset,
  onSetSleepMinutes,
}: SoundControlsProps) {
  const fmtDb = (v: number) => (v > 0 ? `+${v}` : `${v}`);
  const eqSummary =
    eqBands.bass === 0 && eqBands.mid === 0 && eqBands.treble === 0
      ? "0 dB"
      : `B ${fmtDb(eqBands.bass)} · M ${fmtDb(eqBands.mid)} · T ${fmtDb(eqBands.treble)} dB`;
  return (
    <>
      <div className="deck-sound-header">
        <SlidersHorizontal size={16} />
        <strong>Âm thanh & Hẹn giờ</strong>
        {sleepRemainingSec !== null && (
          <span className="sleep-pill tabular-nums">
            <Moon size={12} /> {formatCountdown(sleepRemainingSec)}
          </span>
        )}
      </div>
      <div className="deck-sound-block">
        <div className="deck-label-row">
          <span className="deck-mini-label">Preset EQ</span>
          <span className="deck-eq-readout tabular-nums">{eqSummary}</span>
        </div>
        <div className="deck-chip-row">
          {EQ_PRESETS.map((preset) => (
            <button
              key={preset.id}
              type="button"
              className={`widget-chip ${eqPreset === preset.id ? "is-active" : ""}`}
              onClick={() => onSelectEqPreset(preset.id)}
            >
              {preset.label}
            </button>
          ))}
        </div>
      </div>
      <div className="deck-sound-block">
        <span className="deck-mini-label">Hẹn giờ tắt nhạc</span>
        <div className="deck-chip-row">
          {SLEEP_OPTIONS.map((opt) => {
            const active =
              opt.minutes === null
                ? sleepMinutes === null
                : sleepMinutes === opt.minutes;
            return (
              <button
                key={opt.label}
                type="button"
                className={`widget-chip ${active ? "is-active" : ""}`}
                onClick={() => onSetSleepMinutes(opt.minutes)}
              >
                {opt.label}
              </button>
            );
          })}
        </div>
      </div>
    </>
  );
}

export const HomeWidgetDeck = memo(function HomeWidgetDeck(
  props: WidgetCommonProps,
) {
  const {
    current,
    queue,
    playing,
    duration,
    favoritesCount,
    analyser,
    reduced,
    auraTheme,
    customAuraColor,
    onTogglePlay,
    onSkip,
    onOpenCollection,
    onOpenWidgetStudio,
  } = props;

  const theme = resolveAuraTheme(auraTheme, customAuraColor);
  const accent = current.accent ?? theme.accent;
  const effectiveDuration = duration || current.duration || 1;
  const favoriteGoal = Math.max(6, favoritesCount + 3);
  const ringRatio = Math.min(1, Math.max(0.18, favoritesCount / favoriteGoal));
  const radius = 26;
  const circumference = 2 * Math.PI * radius;
  const dashOffset = circumference * (1 - ringRatio);

  return (
    <section className="widget-deck-section" aria-label="Điều khiển nhanh">
      <div className="section-heading">
        <div>
          <h2>Điều khiển nhanh</h2>
          <p>Phát nhanh, nhịp nghe và tinh chỉnh âm thanh tức thì</p>
        </div>
        {onOpenWidgetStudio && (
          <button className="section-link-btn" onClick={onOpenWidgetStudio}>
            <LayoutGrid size={15} /> Kho Widget
          </button>
        )}
      </div>

      <div className="widget-stage-shell">
        <div
          className="widget-stage-backdrop"
          aria-hidden="true"
          style={{
            background: `radial-gradient(ellipse 68% 92% at 12% 20%, ${accent}38 0%, transparent 66%), radial-gradient(ellipse 58% 86% at 88% 30%, ${theme.sweepColors[1]}30 0%, transparent 68%), radial-gradient(ellipse 52% 80% at 52% 96%, rgba(132, 96, 232, 0.24) 0%, transparent 70%), linear-gradient(140deg, rgba(14, 15, 26, 0.94), rgba(18, 12, 24, 0.9))`,
          }}
        >
          <span
            className="stage-disc"
            style={{
              left: "4%",
              top: "-42%",
              width: "220px",
              height: "220px",
              background: `radial-gradient(circle, ${accent}52 0%, ${accent}14 52%, transparent 72%)`,
            }}
          />
          <span
            className="stage-disc"
            style={{
              right: "8%",
              bottom: "-44%",
              width: "240px",
              height: "240px",
              background: `radial-gradient(circle, ${theme.sweepColors[2]}40 0%, transparent 70%)`,
            }}
          />
          <span
            className="stage-sheen-line"
            style={{
              background: `linear-gradient(90deg, transparent 0%, ${accent}48 30%, rgba(255,255,255,0.22) 50%, ${theme.sweepColors[2]}40 72%, transparent 100%)`,
            }}
          />
        </div>

        <div className="widget-deck-grid">
          <GlassWidgetCard gpuCss blur={6} tint={0.32} className="deck-widget">
            <div className="deck-widget-top">
              <div className="deck-art-wrap">
                <Artwork src={current.image} />
              </div>
              <div className="deck-now-meta">
                <strong>{current.title}</strong>
                <small>{current.artist}</small>
                <AudioSpectrum
                  analyser={analyser}
                  playing={playing}
                  accent={accent}
                  bars={12}
                  height={22}
                  reduced={reduced}
                  className="mt-2"
                />
              </div>
            </div>
            <DeckNowProgress
              youtube={props.youtube}
              effectiveDuration={effectiveDuration}
              accent={accent}
              controls={
                <div className="deck-transport-mini">
                  <button
                    type="button"
                    className="widget-icon-btn"
                    aria-label="Bài trước từ widget"
                    onClick={() => onSkip(-1)}
                  >
                    <SkipBack size={16} fill="currentColor" />
                  </button>
                  <button
                    type="button"
                    className="widget-play-btn"
                    style={{ background: accent }}
                    aria-label={
                      playing ? "Tạm dừng từ widget" : "Phát từ widget"
                    }
                    onClick={onTogglePlay}
                  >
                    {playing ? (
                      <Pause size={16} fill="currentColor" />
                    ) : (
                      <Play size={16} fill="currentColor" />
                    )}
                  </button>
                  <button
                    type="button"
                    className="widget-icon-btn"
                    aria-label="Bài tiếp từ widget"
                    onClick={() => onSkip(1)}
                  >
                    <SkipForward size={16} fill="currentColor" />
                  </button>
                </div>
              }
            />
          </GlassWidgetCard>

          <GlassWidgetCard gpuCss blur={6} tint={0.34} className="deck-widget">
            <div className="deck-ring-row">
              <div className="mood-ring-wrap">
                <svg
                  viewBox="0 0 64 64"
                  className="mood-ring-svg"
                  aria-hidden="true"
                >
                  <circle
                    cx="32"
                    cy="32"
                    r={radius}
                    fill="none"
                    stroke="rgba(255,255,255,0.16)"
                    strokeWidth="6"
                  />
                  <circle
                    cx="32"
                    cy="32"
                    r={radius}
                    fill="none"
                    stroke={accent}
                    strokeWidth="6"
                    strokeLinecap="round"
                    strokeDasharray={circumference}
                    strokeDashoffset={dashOffset}
                    transform="rotate(-90 32 32)"
                  />
                </svg>
                <span className="mood-ring-num">
                  <GlassCounter value={favoritesCount} follow />
                </span>
              </div>
              <div className="deck-ring-copy">
                <strong>Nhịp nghe & Tâm trạng</strong>
                <small>
                  {favoritesCount} yêu thích · {queue.length} bài trong hàng đợi
                </small>
                <small className="deck-mood-tag">
                  {current.mood ?? "Âm thanh chọn lọc"}
                </small>
              </div>
            </div>
            <div className="deck-chip-row">
              {[collections[0], collections[1], collections[2]].map((c) => (
                <button
                  key={c.id}
                  type="button"
                  className="widget-chip"
                  onClick={() => onOpenCollection(c)}
                >
                  <span
                    className="widget-chip-dot"
                    style={{ background: c.color }}
                  />
                  {c.word}
                </button>
              ))}
            </div>
          </GlassWidgetCard>

          <GlassWidgetCard gpuCss blur={6} tint={0.34} className="deck-widget">
            <WidgetSoundControls {...props} />
          </GlassWidgetCard>
        </div>
      </div>
    </section>
  );
});

const GALLERY_META: Array<{
  kind: WidgetKind;
  name: string;
  sizeLabel: string;
  spanClass: string;
  desc: string;
  desktopOnly?: boolean;
}> = [
  {
    kind: "player",
    name: "Trình phát & 5 chọn nhanh",
    sizeLabel: "4×2",
    spanClass: "span-7",
    desc: "Sóng nhạc, thanh tua và 5 ô đổi bài nhanh 1 chạm",
  },
  {
    kind: "sound",
    name: "Âm thanh & Hẹn giờ",
    sizeLabel: "4×2",
    spanClass: "span-5",
    desc: "Chuyển preset EQ và đặt hẹn giờ tắt nhạc trực tiếp",
  },
  {
    kind: "compact",
    name: "Thanh phát gọn",
    sizeLabel: "4×1",
    spanClass: "span-12",
    desc: "Thanh kính mảnh gọn nằm dọc theo cạnh màn hình",
  },
  {
    kind: "vinyl",
    name: "Đĩa nhạc xoay",
    sizeLabel: "2×2",
    spanClass: "span-4",
    desc: "Đĩa than phát nhạc trực tiếp với nút play tâm đĩa",
  },
  {
    kind: "lyrics",
    name: "Lời bài hát nổi",
    sizeLabel: "4×2",
    spanClass: "span-8",
    desc: "Hiển thị lời đồng bộ nổi bật ngay trên nền Desktop",
    desktopOnly: true,
  },
  {
    kind: "queue",
    name: "Hàng đợi tiếp theo",
    sizeLabel: "4×3",
    spanClass: "span-7",
    desc: "Xem và bấm chuyển nhanh danh sách bài kế tiếp",
  },
  {
    kind: "mix",
    name: "Mix & Playlist nhanh",
    sizeLabel: "2×2",
    spanClass: "span-5",
    desc: "1 chạm phát Mix cá nhân, Yêu thích hoặc Playlist",
  },
];

export const WidgetStudioPage = memo(function WidgetStudioPage(
  props: WidgetCommonProps,
) {
  const {
    current,
    queue,
    quickPicks,
    playlists,
    playing,
    duration,
    liked,
    favoritesCount,
    reduced,
    auraTheme,
    glassTuning,
    widgetAppearance,
    syncedLyrics,
    plainLyrics,
    eqPreset,
    sleepMinutes,
    sleepRemainingSec,
    isAndroid,
    systemWidgetPinned,
    pinnedWidgets,
    lockedWidgets,
    onTogglePlay,
    onSkip,
    onSeek,
    onToggleFavorite,
    onPlayTrackById,
    onRemoveQueuedTrack,
    onSelectEqPreset,
    onSetSleepMinutes,
    onUpdateGlassTuning,
    onUpdateWidgetAppearance,
    onPinSystemWidget,
    onUnpinSystemWidget,
    onToggleWidgetLock,
    onApplyWidgetPack,
    onOpenFullPlayer,
    onPlayMix,
    onPlayFavorites,
    onPlayPlaylist,
  } = props;

  const [wallpaperId, setWallpaperId] =
    useState<WidgetWallpaperId>("midnight-silk");
  const { position } = usePlaybackTime(props.youtube ? youtubeTimeStore : playbackTimeStore);
  const wallpaper =
    WIDGET_WALLPAPERS.find((w) => w.id === wallpaperId) ?? WIDGET_WALLPAPERS[0];
  const theme = resolveAuraTheme(auraTheme, props.customAuraColor);
  const accent = current.accent ?? theme.accent;
  const effectiveDuration = duration || current.duration || 1;
  const currentIndex = queue.findIndex((t) => t.id === current.id);
  const upNext = queue.slice(Math.max(0, currentIndex + 1), Math.max(0, currentIndex + 1) + 6);
  const anyLocked = Object.values(lockedWidgets).some(Boolean);

  const previewState: WidgetPlayerState = {
    id: current.id,
    title: current.title,
    artist: current.artist,
    image: current.image,
    playing,
    position,
    duration: effectiveDuration,
    liked,
    accent,
    quickPicks,
    queue: upNext.map((t) => ({
      id: t.id,
      title: t.title,
      artist: t.artist,
      image: t.image,
      duration: t.duration,
    })),
    eqPreset,
    sleepMinutes,
    sleepRemainingSec,
    syncedLyrics,
    plainLyrics,
    lyricsHint: current.lyricsHint,
    playlists,
    favoritesCount,
    appearance: widgetAppearance,
    glassTuning,
  };

  const previewHandlers: WidgetActionHandlers = {
    onTogglePlay,
    onSkip,
    onSeek,
    onToggleFavorite: () => onToggleFavorite(current.id),
    onOpenApp: () => onOpenFullPlayer("playing"),
    onOpenLyrics: () => onOpenFullPlayer("lyrics"),
    onPlayTrack: onPlayTrackById,
    onRemoveQueuedTrack: (id, idx) => {
      const realIdx = Math.max(0, currentIndex + 1) + idx;
      onRemoveQueuedTrack(id, realIdx);
    },
    onSelectEqPreset,
    onSetSleepMinutes,
    onPlayMix,
    onPlayFavorites,
    onPlayPlaylist,
  };

  return (
    <div className="widget-studio">
      <div className="page-title title-with-action">
        <div>
          <h1>Widget Liquid Glass</h1>
          <p>
            Kho widget thực dụng: chọn bất kỳ mẫu nào để ghim thẳng lên{" "}
            {isAndroid ? "màn hình chính điện thoại" : "màn hình Desktop"} và
            tinh chỉnh trực tiếp theo thời gian thực.
          </p>
        </div>
        <GlassButton
          size="md"
          material="tinted"
          className={
            systemWidgetPinned && !isAndroid
              ? "bg-white/20 text-white"
              : "bg-[#d83943] text-white"
          }
          icon={<Pin size={16} />}
          iconPosition="start"
          onClick={() => onPinSystemWidget("player")}
        >
          {isAndroid ? "Ghim Trình phát 4×2" : "Ghim ra Desktop"}
        </GlassButton>
      </div>

      {/* Desktop 1-click Packs & Lock Controls */}
      {!isAndroid && (
        <div className="studio-packs-bar" role="group" aria-label="Bộ bố cục widget Desktop">
          <span className="studio-packs-label">
            <Layers size={15} /> Bộ bố cục nhanh:
          </span>
          <div className="studio-packs-chips">
            <button
              type="button"
              className="widget-chip"
              onClick={() => onApplyWidgetPack("chill")}
            >
              <Sparkles size={13} /> Góc chill (Đĩa + Phát + Lời)
            </button>
            <button
              type="button"
              className="widget-chip"
              onClick={() => onApplyWidgetPack("minimal")}
            >
              Tối giản (Gọn + Lời)
            </button>
            <button
              type="button"
              className="widget-chip"
              onClick={() => onApplyWidgetPack("full")}
            >
              Toàn diện (Phát + Đợi + EQ)
            </button>
            {anyLocked && (
              <button
                type="button"
                className="widget-chip is-active"
                onClick={() => onToggleWidgetLock(null, false)}
              >
                <LockOpen size={13} /> Mở khóa tất cả
              </button>
            )}
            {pinnedWidgets.length > 0 && (
              <button
                type="button"
                className="widget-chip"
                onClick={() => onApplyWidgetPack("clear")}
              >
                <Trash2 size={13} /> Gỡ tất cả ({pinnedWidgets.length})
              </button>
            )}
          </div>
        </div>
      )}

      <div className="studio-toolbar">
        <div className="studio-tabs-scroll">
          <GlassTabs
            aria-label="Chọn phông nền Studio"
            size="sm"
            value={wallpaperId}
            onValueChange={(next) => setWallpaperId(next as WidgetWallpaperId)}
            highlightClassName="bg-[#f3eef1]"
            options={WIDGET_WALLPAPERS.map((w) => ({
              value: w.id,
              label: w.label,
            }))}
            className="content-tabs"
          />
        </div>
        <span className="studio-hint">
          <Waves size={15} /> Bấm vào từng widget để dùng thử hoặc ghim ra màn hình
        </span>
      </div>

      {/* Interactive Kho Widget Gallery Stage */}
      <div
        className="studio-wallpaper-stage"
        style={{ background: wallpaper.background }}
      >
        <div className="studio-wallpaper-shapes" aria-hidden="true">
          {wallpaper.useTrackArt && (
            <>
              <Artwork className="studio-wallpaper-art" src={current.image} />
              <span className="studio-wallpaper-veil" />
            </>
          )}
          {wallpaper.discs.map((disc, i) => (
            <span
              key={`${wallpaper.id}-disc-${i}`}
              className="studio-disc"
              style={{
                left: disc.left,
                top: disc.top,
                width: `${disc.size}px`,
                height: `${disc.size}px`,
                background: disc.color,
              }}
            />
          ))}
        </div>

        <div className="studio-gallery-grid">
          {GALLERY_META.map((item) => {
            const isPinned = !isAndroid && pinnedWidgets.includes(item.kind);
            const isLocked = Boolean(lockedWidgets[item.kind]);
            const mobileLyricsFallback = isAndroid && Boolean(item.desktopOnly);

            return (
              <article
                key={item.kind}
                className={`studio-gallery-slot ${item.spanClass}`}
              >
                <div className="studio-slot-header">
                  <div className="studio-slot-meta">
                    <span className="studio-size-badge">{item.sizeLabel}</span>
                    <div>
                      <strong>{item.name}</strong>
                      <small>{item.desc}</small>
                    </div>
                  </div>
                  <div className="studio-slot-actions">
                    {isPinned && !isAndroid && (
                      <button
                        type="button"
                        className={`studio-pin-btn ${isLocked ? "is-locked" : ""}`}
                        aria-label={
                          isLocked
                            ? `Mở khóa ${item.name}`
                            : `Khóa vị trí ${item.name}`
                        }
                        title="Khóa bấm xuyên qua Desktop"
                        onClick={() => onToggleWidgetLock(item.kind, !isLocked)}
                      >
                        {isLocked ? <Lock size={13} /> : <LockOpen size={13} />}
                      </button>
                    )}
                    {isPinned ? (
                      <button
                        type="button"
                        className="studio-pin-btn is-pinned"
                        onClick={() => onUnpinSystemWidget(item.kind)}
                      >
                        <PinOff size={13} /> Bỏ ghim
                      </button>
                    ) : mobileLyricsFallback ? (
                      <button
                        type="button"
                        className="studio-pin-btn"
                        disabled={Boolean(props.youtube)}
                        onClick={() => onOpenFullPlayer("lyrics")}
                      >
                        <Check size={13} /> {props.youtube ? "Không có lời cho video YouTube" : "Mở Lời bài hát"}
                      </button>
                    ) : (
                      <button
                        type="button"
                        className="studio-pin-btn is-primary"
                        onClick={() => onPinSystemWidget(item.kind)}
                      >
                        <Pin size={13} />{" "}
                        {isAndroid ? "Ghim ra MH chính" : "Ghim ra Desktop"}
                      </button>
                    )}
                  </div>
                </div>

                <div className={`studio-slot-preview dw-slot-${item.kind}`}>
                  <WidgetVisualSurface
                    kind={item.kind}
                    state={previewState}
                    handlers={previewHandlers}
                    preview
                  />
                </div>
              </article>
            );
          })}
        </div>
      </div>

      {/* Live Optical & Widget Appearance Studio (syncs to pinned widgets!) */}
      <section
        className="optical-tuner"
        aria-label="Tinh chỉnh Widget và Quang học"
      >
        <div className="section-heading">
          <div>
            <h2>Tinh chỉnh Widget & Quang học</h2>
            <p>
              Mọi thay đổi được đồng bộ trực tiếp ra widget đang ghim trên{" "}
              {isAndroid ? "màn hình chính điện thoại" : "màn hình Desktop"}.
            </p>
          </div>
          <GlassActionButton
            size="md"
            material="clear"
            pendingLabel="Đang đặt lại"
            successLabel="Đã khôi phục"
            resetAfter={1800}
            icon={<RotateCcw size={15} />}
            onAction={() => {
              onUpdateWidgetAppearance(DEFAULT_WIDGET_APPEARANCE);
              onUpdateGlassTuning(DEFAULT_GLASS_TUNING);
              return Promise.resolve();
            }}
          >
            Mặc định
          </GlassActionButton>
        </div>

        <div className="tuner-grid">
          <div className="tuner-control">
            <GlassRangeSlider
              label="Độ đậm nền kính widget"
              min={0.45}
              max={0.95}
              step={0.02}
              value={widgetAppearance.opacity}
              onChange={(opacity) =>
                onUpdateWidgetAppearance({ ...widgetAppearance, opacity })
              }
              size="md"
              color={theme.accent}
              theme="dark"
              restFrost={0.35}
              lensScale={0.82}
              dispersion={0.18}
              rimIntensity={0.65}
            />
          </div>
          <div className="tuner-control">
            <GlassRangeSlider
              label="Bo góc widget (px)"
              min={16}
              max={34}
              step={1}
              value={widgetAppearance.cornerRadius}
              onChange={(cornerRadius) =>
                onUpdateWidgetAppearance({ ...widgetAppearance, cornerRadius })
              }
              size="md"
              color="#3cc8ff"
              theme="dark"
              restFrost={0.35}
              lensScale={0.82}
              dispersion={0.2}
              rimIntensity={0.65}
            />
          </div>
          {!isAndroid && (
            <div className="tuner-control">
              <GlassRangeSlider
                label="Độ mờ hậu cảnh (Blur)"
                min={12}
                max={42}
                step={1}
                value={widgetAppearance.blur}
                onChange={(blur) =>
                  onUpdateWidgetAppearance({ ...widgetAppearance, blur })
                }
                size="md"
                color="#a855f7"
                theme="dark"
                restFrost={0.35}
                lensScale={0.82}
                dispersion={0.18}
                rimIntensity={0.65}
              />
            </div>
          )}

          {!isAndroid && !reduced && (
            <>
              <div className="tuner-control">
                <GlassRangeSlider
                  label="Độ khúc xạ viền kính"
                  min={0.8}
                  max={2.6}
                  step={0.05}
                  value={glassTuning.refraction}
                  onChange={(refraction) =>
                    onUpdateGlassTuning({ ...glassTuning, refraction })
                  }
                  size="md"
                  color={theme.accent}
                  theme="dark"
                  restFrost={0.35}
                  lensScale={0.82}
                  dispersion={0.18}
                  rimIntensity={0.65}
                />
              </div>
              <div className="tuner-control">
                <GlassRangeSlider
                  label="Tán sắc lăng kính (RGB)"
                  min={0}
                  max={0.55}
                  step={0.01}
                  value={glassTuning.dispersion}
                  onChange={(dispersion) =>
                    onUpdateGlassTuning({ ...glassTuning, dispersion })
                  }
                  size="md"
                  color="#3cc8ff"
                  theme="dark"
                  restFrost={0.35}
                  lensScale={0.82}
                  dispersion={0.22}
                  rimIntensity={0.65}
                />
              </div>
              <div className="tuner-control">
                <GlassRangeSlider
                  label="Độ phủ màu nền kính"
                  min={0.18}
                  max={0.58}
                  step={0.02}
                  value={glassTuning.clarity}
                  onChange={(clarity) =>
                    onUpdateGlassTuning({ ...glassTuning, clarity })
                  }
                  size="md"
                  color="#a855f7"
                  theme="dark"
                  restFrost={0.35}
                  lensScale={0.82}
                  dispersion={0.18}
                  rimIntensity={0.65}
                />
              </div>
            </>
          )}
        </div>

        <div className="tuner-switches">
          <div className="setting-row">
            <span>
              <strong>Hiện 5 bài chọn nhanh</strong>
              <small>Bật/tắt khay 5 bìa bài hát ở cạnh dưới widget 4×2.</small>
            </span>
            <GlassSwitch
              label="Hiện 5 bài chọn nhanh"
              checked={widgetAppearance.showQuickPicks}
              onChange={(showQuickPicks) =>
                onUpdateWidgetAppearance({ ...widgetAppearance, showQuickPicks })
              }
              color={theme.accent}
              size="md"
              theme="dark"
            />
          </div>

          {!isAndroid && (
            <div className="setting-row">
              <span>
                <strong>Hiện sóng nhạc trên widget</strong>
                <small>Hiển thị dải sóng nhịp điệu trong widget Trình phát.</small>
              </span>
              <GlassSwitch
                label="Hiện sóng nhạc trên widget"
                checked={widgetAppearance.showSpectrum}
                onChange={(showSpectrum) =>
                  onUpdateWidgetAppearance({ ...widgetAppearance, showSpectrum })
                }
                color={theme.accent}
                size="md"
                theme="dark"
              />
            </div>
          )}

          {!isAndroid && !reduced && (
            <div className="setting-row">
              <span>
                <strong>Kính động trực tiếp (Live Glass)</strong>
                <small>
                  Áp dụng cho thẻ xem trước / hiệu ứng kính động (panel khung chính giữ chế độ tĩnh để tiết kiệm GPU).
                </small>
              </span>
              <GlassSwitch
                label="Kính động trực tiếp"
                checked={glassTuning.liveGlass}
                onChange={(liveGlass) =>
                  onUpdateGlassTuning({ ...glassTuning, liveGlass })
                }
                color={theme.accent}
                size="md"
                theme="dark"
              />
            </div>
          )}
        </div>

        {!isAndroid && !reduced && (
          <div className="tuner-wave-preview">
            <GlassButton
              size="md"
              material="clear"
              icon={<Waves size={16} />}
              iconPosition="start"
              onClick={(e) => {
                triggerAuraSweep(
                  e.currentTarget,
                  "center",
                  theme.sweepColors,
                  () => {},
                  reduced,
                );
              }}
            >
              Thử sóng ánh sáng Aura
            </GlassButton>
          </div>
        )}
      </section>
    </div>
  );
});
