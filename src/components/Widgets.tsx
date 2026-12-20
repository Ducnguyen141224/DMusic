import { memo, useState, type ReactNode } from "react";
import {
  Disc3,
  Heart,
  LayoutGrid,
  ListMusic,
  Maximize2,
  Moon,
  Pause,
  Pin,
  Play,
  RotateCcw,
  SkipBack,
  SkipForward,
  SlidersHorizontal,
  Waves,
  X,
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
import { usePlaybackTime } from "../playbackTime";
import {
  AURA_THEMES,
  EQ_PRESETS,
  WIDGET_WALLPAPERS,
  collections,
  time,
  type AuraThemeId,
  type Collection,
  type EqPresetId,
  type Track,
  type WidgetWallpaperId,
} from "../data";

export interface WidgetCommonProps {
  current: Track;
  queue: Track[];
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
  glassTuning: GlassTuning;
  isAndroid: boolean;
  systemWidgetPinned: boolean;
  onTogglePlay: () => void;
  onSkip: (offset: number) => void;
  onSeek: (value: number) => void;
  onToggleFavorite: (id: string) => void;
  onChooseTrack: (track: Track) => void;
  onRemoveQueuedTrack: (id: string, index: number) => void;
  onOpenCollection: (collection: Collection) => void;
  onSelectEqPreset: (preset: EqPresetId) => void;
  onSetSleepMinutes: (minutes: number | null) => void;
  onUpdateGlassTuning: (next: GlassTuning) => void;
  onOpenWidgetStudio?: () => void;
  onOpenFullPlayer: () => void;
  onPinSystemWidget: () => void;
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
}: {
  effectiveDuration: number;
  accent: string;
  controls: ReactNode;
}) {
  const { position } = usePlaybackTime();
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

function StudioSeekRow({
  effectiveDuration,
  disabled,
  accent,
  onSeek,
}: {
  effectiveDuration: number;
  disabled: boolean;
  accent: string;
  onSeek: (value: number) => void;
}) {
  const { position } = usePlaybackTime();
  return (
    <div className="studio-seek-row">
      <span className="tabular-nums">{time(position)}</span>
      <div className="studio-slider-wrap">
        <GlassRangeSlider
          label="Tua trên widget"
          min={0}
          max={effectiveDuration}
          step={0.1}
          value={position}
          disabled={disabled}
          onChange={onSeek}
          showValue={false}
          size="sm"
          color={accent}
          theme="dark"
          restFrost={0.35}
          lensScale={0.78}
          dispersion={0.16}
          rimIntensity={0.65}
        />
      </div>
      <span className="tabular-nums">{time(effectiveDuration)}</span>
    </div>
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
    glassTuning,
    onTogglePlay,
    onSkip,
    onOpenCollection,
    onOpenWidgetStudio,
  } = props;

  const theme = AURA_THEMES[auraTheme];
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
            <LayoutGrid size={15} /> Studio Widget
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

export const WidgetStudioPage = memo(function WidgetStudioPage(
  props: WidgetCommonProps,
) {
  const {
    current,
    queue,
    playing,
    duration,
    liked,
    analyser,
    reduced,
    auraTheme,
    glassTuning,
    isAndroid,
    systemWidgetPinned,
    onTogglePlay,
    onSkip,
    onSeek,
    onToggleFavorite,
    onChooseTrack,
    onRemoveQueuedTrack,
    onUpdateGlassTuning,
    onPinSystemWidget,
    onOpenFullPlayer,
  } = props;

  const [wallpaperId, setWallpaperId] =
    useState<WidgetWallpaperId>("midnight-silk");
  const wallpaper =
    WIDGET_WALLPAPERS.find((w) => w.id === wallpaperId) ?? WIDGET_WALLPAPERS[0];
  const theme = AURA_THEMES[auraTheme];
  const accent = current.accent ?? theme.accent;
  const effectiveDuration = duration || current.duration || 1;
  const currentIndex = queue.findIndex((t) => t.id === current.id);
  const nextIndex = Math.max(0, currentIndex + 1);
  const upNext = queue.slice(nextIndex);
  const pinLabel = isAndroid
    ? "Ghim ra màn hình chính"
    : systemWidgetPinned
      ? "Hiện widget Desktop"
      : "Ghim ra Desktop";

  return (
    <div className="widget-studio">
      <div className="page-title title-with-action">
        <div>
          <h1>Widget Liquid Glass</h1>
          <p>
            Điều khiển nhạc, quản lý hàng đợi, chỉnh EQ và hẹn giờ. Ghim trình
            phát ra{" "}
            {isAndroid ? "màn hình chính điện thoại" : "màn hình Desktop"}.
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
          icon={
            systemWidgetPinned && !isAndroid ? (
              <Maximize2 size={16} />
            ) : (
              <Pin size={16} />
            )
          }
          iconPosition="start"
          onClick={onPinSystemWidget}
        >
          {pinLabel}
        </GlassButton>
      </div>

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
          <Waves size={15} /> Các điều khiển dùng chung với trình phát DMusic
        </span>
      </div>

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

        <div className="studio-widget-bento">
          {/* 2x2 Vinyl Widget */}
          <GlassWidgetCard
            blur={5}
            tint={0.26}
            className="studio-card studio-vinyl-card"
          >
            <div className="studio-card-label">
              <Disc3 size={14} /> Đĩa nhạc
            </div>
            <div className={`vinyl-disc ${playing ? "is-spinning" : ""}`}>
              <Artwork src={current.image} />
              <button
                type="button"
                className="vinyl-play-core"
                aria-label={playing ? "Tạm dừng đĩa nhạc" : "Phát đĩa nhạc"}
                onClick={onTogglePlay}
              >
                {playing ? (
                  <Pause size={20} fill="currentColor" />
                ) : (
                  <Play size={20} fill="currentColor" />
                )}
              </button>
            </div>
            <div className="studio-vinyl-meta">
              <strong>{current.title}</strong>
              <small>{current.artist}</small>
            </div>
          </GlassWidgetCard>

          {/* 4x2 Now Playing Spectrum Widget */}
          <GlassWidgetCard
            blur={5}
            tint={0.28}
            className="studio-card studio-now-card"
          >
            <div className="studio-now-header">
              <Artwork src={current.image} className="studio-now-art" />
              <div className="studio-now-copy">
                <div className="studio-now-badge-row">
                  <span className="studio-card-label">
                    Trình phát
                  </span>
                  <span className="studio-status-pill">
                    {playing ? "Đang phát" : "Tạm dừng"}
                  </span>
                </div>
                <h3>{current.title}</h3>
                <p>{current.artist}</p>
              </div>
              <button
                type="button"
                className={`widget-icon-btn ${liked ? "is-liked" : ""}`}
                aria-label={
                  liked ? "Bỏ yêu thích trên widget" : "Yêu thích trên widget"
                }
                onClick={() => onToggleFavorite(current.id)}
              >
                <Heart size={18} fill={liked ? "currentColor" : "none"} />
              </button>
            </div>

            <AudioSpectrum
              analyser={analyser}
              playing={playing}
              accent="#ffffff"
              bars={20}
              height={32}
              reduced={reduced}
              className="my-2"
            />

            <StudioSeekRow
              effectiveDuration={effectiveDuration}
              disabled={!current.url || !duration}
              accent={accent}
              onSeek={onSeek}
            />

            <div className="studio-controls-row">
              <button
                type="button"
                className="widget-icon-btn"
                aria-label="Bài trước"
                onClick={() => onSkip(-1)}
              >
                <SkipBack size={18} fill="currentColor" />
              </button>
              <button
                type="button"
                className="widget-play-btn widget-play-lg"
                style={{ background: accent }}
                aria-label={playing ? "Tạm dừng" : "Phát"}
                onClick={onTogglePlay}
              >
                {playing ? (
                  <Pause size={19} fill="currentColor" />
                ) : (
                  <Play size={19} fill="currentColor" />
                )}
              </button>
              <button
                type="button"
                className="widget-icon-btn"
                aria-label="Bài tiếp"
                onClick={() => onSkip(1)}
              >
                <SkipForward size={18} fill="currentColor" />
              </button>
              <button
                type="button"
                className="widget-icon-btn ml-auto"
                aria-label="Mở toàn màn hình"
                onClick={onOpenFullPlayer}
              >
                <Maximize2 size={16} />
              </button>
            </div>
          </GlassWidgetCard>

          <GlassWidgetCard
            blur={6}
            tint={0.32}
            className="studio-card studio-lyrics-card"
          >
            <div className="studio-card-label">
              <ListMusic size={15} /> Hàng đợi · {upNext.length} bài tiếp theo
            </div>
            <p className="studio-queue-current">
              Đang chọn: <strong>{current.title}</strong>
            </p>
            <div
              className="studio-queue-list"
              role="group"
              aria-label="Hàng đợi trong Studio"
            >
              {upNext.length ? (
                upNext.map((t, index) => (
                  <div
                    className="studio-queue-row"
                    key={`${t.id}-${nextIndex + index}`}
                  >
                    <button
                      type="button"
                      className="studio-queue-item"
                      aria-label={`Phát ${t.title} từ hàng đợi Studio`}
                      onClick={() => onChooseTrack(t)}
                    >
                      <Artwork src={t.image} loading="lazy" />
                      <span>
                        <strong>{t.title}</strong>
                        <small>{t.artist}</small>
                      </span>
                      <span className="tabular-nums">{time(t.duration)}</span>
                    </button>
                    <button
                      type="button"
                      className="widget-icon-btn"
                      aria-label={`Xóa ${t.title} khỏi hàng đợi Studio`}
                      onClick={() =>
                        onRemoveQueuedTrack(t.id, nextIndex + index)
                      }
                    >
                      <X size={16} />
                    </button>
                  </div>
                ))
              ) : (
                <p className="studio-queue-empty">
                  Chưa có bài tiếp theo. Chọn nhạc từ Trang chủ hoặc Thư viện để
                  thêm vào hàng đợi.
                </p>
              )}
            </div>
          </GlassWidgetCard>

          <GlassWidgetCard
            blur={5}
            tint={0.26}
            className="studio-card studio-pill-preview studio-sound-card"
          >
            <WidgetSoundControls {...props} />
          </GlassWidgetCard>
        </div>
      </div>

      {/* Optical Tuner Panel */}
      {!isAndroid && !reduced && (
        <section
          className="optical-tuner"
          aria-label="Phòng tinh chỉnh quang học"
        >
          <div className="section-heading">
            <div>
              <h2>Phòng tinh chỉnh quang học</h2>
              <p>
                Tùy chỉnh hiệu ứng giao diện bên trong DMusic. Phông nền và hiệu
                ứng Studio không thay đổi giao diện widget đã ghim ngoài màn
                hình.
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
          </div>

          <div className="tuner-switches">
            <div className="setting-row">
              <span>
                <strong>Kính động trực tiếp (Live Glass)</strong>
                <small>
                  Bật khúc xạ quang học thời gian thực cho các bề mặt kính.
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
            <div className="setting-row">
              <span>
                <strong>
                  {isAndroid ? "Widget màn hình chính" : "Widget nền Desktop"}
                </strong>
                <small>
                  {isAndroid
                    ? "Đặt mini-player DMusic trực tiếp lên màn hình chính điện thoại."
                    : "Ghim mini-player DMusic cố định trên màn hình Desktop của Windows."}
                </small>
              </span>
              <GlassButton
                size="sm"
                material="clear"
                icon={
                  systemWidgetPinned && !isAndroid ? (
                    <Maximize2 size={14} />
                  ) : (
                    <Pin size={14} />
                  )
                }
                iconPosition="start"
                onClick={onPinSystemWidget}
              >
                {pinLabel}
              </GlassButton>
            </div>
          </div>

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
        </section>
      )}
    </div>
  );
});
