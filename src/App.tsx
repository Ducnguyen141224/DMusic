import { MAX_BACKUP_BYTES, backupSizeNotice } from "./backupLimits";
import { computeVirtualRange } from "./virtualList";
import { VirtualizedTrackTable } from "./components/VirtualizedTrackTable";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { getCurrentWindow } from "@tauri-apps/api/window";
import {
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
} from "react";
import {
  ArrowDownToLine,
  ArrowLeft,
  ArrowRight,
  AudioLines,
  Bell,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Clock3,
  Cloud,
  Compass,
  Copy,
  Disc3,
  Download,
  Ellipsis,
  Expand,
  FolderOpen,
  Heart,
  Home,
  Laptop,
  LayoutGrid,
  Library,
  ListMusic,
  Maximize2,
  Minus,
  Moon,
  Music2,
  Palette,
  Pause,
  Pin,
  PinOff,
  Play,
  Plus,
  Radio,
  RefreshCw,
  Repeat,
  Repeat1,
  Search,
  Settings,
  Settings2,
  Shuffle,
  SkipBack,
  SkipForward,
  SlidersHorizontal,
  Sparkles,
  Square,
  Tv,
  Volume2,
  VolumeX,
  X,
} from "lucide-react";
import {
  DEFAULT_GLASS_TUNING,
  GlassButton,
  GlassButtonGroup,
  GlassButtonGroupItem,
  GlassEffectsProvider,
  GlassInput,
  GlassPanel,
  GlassPopover,
  GlassPopoverClose,
  GlassPopoverContent,
  GlassPopoverTitle,
  GlassPopoverTrigger,
  GlassRangeSlider,
  GlassSwitch,
  GlassTabs,
  GlassToaster,
  GlassWidgetCard,
  notifyGlass,
  triggerAuraSweep,
  type GlassTuning,
} from "./components/GlassControls";
import { AuroraBackdrop } from "./components/AuroraBackdrop";
import { AudioSpectrum } from "./components/AudioSpectrum";
import { Artwork } from "./components/Artwork";
import { playbackTimeStore, youtubeTimeStore, usePlaybackTime } from "./playbackTime";
import type { YouTubePlaybackControls, YouTubePlaybackState } from "./youtubePlayback";
import { androidSleepFence, enqueueNativePlaybackWrite } from "./androidPlaybackLifecycle";
import {
  configureLimiterNode,
  getMusicRoutingMode,
  MUSIC_LIMITER_CONFIG,
  type EqBands,
  type MusicRoutingMode,
} from "./audioPipeline";
import {
  advanceNext,
  appendManualTrack,
  appendRadioTracks,
  buildPersonalMixQueue,
  initQueue,
  jumpToTrack,
  peekNextTrack,
  removeAt,
  stepPrevious,
  toggleShuffle as toggleQueueShuffle,
  type PlaybackQueueState,
  type QueueEntry,
  type RepeatMode,
} from "./playbackQueue";
import { useBackHandler } from "./backNavigation";
import { AudiusCatalog } from "./components/AudiusCatalog";
import { DiscoverView } from "./components/DiscoverView";
import { pickDiscoverArtists, type DiscoverFilter } from "./discoverCatalog";
import { OnlineCatalog } from "./components/OnlineCatalog";
import {
  backend,
  android,
  backendMessage,
  decorate,
  directAudius,
  directSoundCloud,
  isSoundCloudUrl,
  native,
  online,
  persistentLocal,
  resolvedTrack,
  type AppUpdateInfo,
  type AppUpdateProgress,
  type CloseBehavior,
  type HomeRecommendations,
  type LibraryAction,
  type LibraryState,
  type LyricsResult,
  type Playlist,
  type SoundCloudPlaylist,
  type YtVideo,
} from "./backend";
import {
  HomeWidgetDeck,
  WidgetStudioPage,
} from "./components/Widgets";
import { CloseWindowModal } from "./components/CloseWindowModal";
import { FullPlayerModal, type FullPlayerTab } from "./components/FullPlayerModal";
import { PullToRefresh } from "./components/PullToRefresh";
import { SyncedLyricsView } from "./components/SyncedLyricsView";
import type { YouTubeTabsState } from "./youtubeTabs";
import {
  SoundCloudCatalog,
  SoundCloudLinkCard,
  SoundCloudView,
} from "./components/SoundCloudView";
import {
  AURA_QUICK_THEMES,
  AURA_THEMES,
  AURA_THEME_LIST,
  DEFAULT_WIDGET_APPEARANCE,
  EQ_PRESETS,
  art,
  collections,
  hexToHsl,
  hslToHex,
  normalizeHexColor,
  resolveAuraTheme,
  time,
  tracks,
  type AuraThemeId,
  type Collection,
  type EqPresetId,
  type Track,
  type WidgetAppearance,
  type WidgetKind,
  type WidgetPackId,
} from "./data";

const YouTubeView = lazy(() =>
  import("./components/YouTubeView").then(({ YouTubeView }) => ({ default: YouTubeView })),
);
const CROSSFADE_DURATION_SEC = 3;

type Page =
  | "home"
  | "youtube"
  | "soundcloud"
  | "search"
  | "widgets"
  | "library"
  | "favorites"
  | "history"
  | "local"
  | "settings";

type NavigationEntry = {
  page: Page;
  query: string;
  collection: Collection | null;
  selectedPlaylist: string | null;
};

function navigationKey(entry: NavigationEntry) {
  return JSON.stringify([entry.page, !!entry.query.trim(), entry.collection?.id, entry.selectedPlaylist]);
}

function saved<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return fallback;
    return JSON.parse(raw) ?? fallback;
  } catch {
    return fallback;
  }
}

function clampEqBand(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value)
    ? Math.max(-8, Math.min(8, Math.round(value)))
    : 0;
}

function timeOfDayGreeting(): string {
  const hour = new Date().getHours();
  if (hour < 12) return "Chào buổi sáng";
  if (hour < 18) return "Chào buổi chiều";
  return "Chào buổi tối";
}

function IconButton({
  label,
  children,
  onClick,
  active = false,
  className = "",
  ...props
}: {
  label: string;
  children: ReactNode;
  onClick?: (e: React.MouseEvent<HTMLButtonElement>) => void;
  active?: boolean;
  className?: string;
  disabled?: boolean;
  "aria-expanded"?: boolean;
}) {
  return (
    <button
      type="button"
      className={`icon-button ${active ? "is-active" : ""} ${className}`}
      title={label}
      aria-label={label}
      onClick={onClick}
      {...props}
    >
      {children}
    </button>
  );
}

function Cover({
  collection,
  small = false,
}: {
  collection: Collection;
  small?: boolean;
}) {
  return (
    <div
      className={`cover ${small ? "cover-small" : ""}`}
      style={{ "--cover-color": collection.color } as CSSProperties}
    >
      <img
        src={collection.image}
        crossOrigin="anonymous"
        referrerPolicy="no-referrer"
        alt=""
        loading="lazy"
      />
      <span className="cover-shade" />
      {!small && (
        <>
          <span className="cover-brand">
            <AudioLines size={13} /> DMusic
          </span>
          <span className="cover-word">{collection.word}</span>
        </>
      )}
    </div>
  );
}

const normalize = (value: string) =>
  value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase();

function PlayerProgressBar({
  fallbackDuration,
  disabled,
  trackAccent,
  onSeek,
  youtube = false,
  live = false,
}: {
  fallbackDuration: number;
  disabled: boolean;
  trackAccent: string;
  onSeek: (value: number) => void;
  youtube?: boolean;
  live?: boolean;
}) {
  const { position, duration } = usePlaybackTime(youtube ? youtubeTimeStore : playbackTimeStore);
  const effectiveDuration = Math.max(duration || fallbackDuration, 1);
  return (
    <div className="progress-row">
      <span>{time(position)}</span>
      <div className="seek-slider-host">
        <GlassRangeSlider
          label="Vị trí phát"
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
          restFrost={0.35}
          lensScale={0.74}
          dispersion={0.16}
          rimIntensity={0.6}
        />
      </div>
      <span>{live ? "TRỰC TIẾP" : time(duration || fallbackDuration)}</span>
    </div>
  );
}

function MobileMiniProgress({ fallbackDuration, youtube = false }: { fallbackDuration: number; youtube?: boolean }) {
  const { position, duration } = usePlaybackTime(youtube ? youtubeTimeStore : playbackTimeStore);
  const effectiveDuration = Math.max(duration || fallbackDuration, 1);
  return (
    <div className="mobile-mini-progress" aria-hidden="true">
      <span
        style={{
          width: `${Math.min(100, Math.max(0, (position / effectiveDuration) * 100))}%`,
        }}
      />
    </div>
  );
}

export default function App() {
  const [page, setPage] = useState<Page>("home");
  const [query, setQuery] = useState("");
  const [searchSource, setSearchSource] = useState<
    "all" | "youtube" | "soundcloud" | "audius"
  >("all");
  const [pendingScPlaylist, setPendingScPlaylist] =
    useState<SoundCloudPlaylist | null>(null);
  const [favorites, setFavorites] = useState<string[]>(() =>
    native ? [] : saved("dmusic-favorites", []),
  );
  const [playlists, setPlaylists] = useState<Playlist[]>(() =>
    native ? [] : saved("dmusic-playlists", []),
  );
  const [localTracks, setLocalTracks] = useState<Track[]>([]);
  const [libraryTracks, setLibraryTracks] = useState<Track[]>([]);
  const [providerEnabled, setProviderEnabled] = useState(true);
  const [history, setHistory] = useState<string[]>([]);
  const [discoverReady, setDiscoverReady] = useState(false);
  const [discoverFilter, setDiscoverFilter] = useState<DiscoverFilter>("all");
  const discoverArtists = useMemo(
    () => pickDiscoverArtists(history, libraryTracks, favorites),
    [history, libraryTracks, favorites],
  );
  const [preferencesReady, setPreferencesReady] = useState(false);
  const [current, setCurrent] = useState<Track>(native ? { id: "idle", title: "Chọn bài hát", artist: "DMusic", image: art.placeholder, duration: 0, album: "" } : tracks[0]);
  const [queueState, setQueueState] = useState<PlaybackQueueState>(() => {
    const storedRepeat = saved<string>("dmusic-repeat-mode", "off");
    const repeatMode: RepeatMode =
      storedRepeat === "all" || storedRepeat === "one" ? storedRepeat : "off";
    return initQueue(native ? [] : tracks, native ? "idle" : tracks[0].id, {
      shuffle: false,
      repeatMode,
      autoRadio: saved("dmusic-auto-radio", true),
      discoveryMode: false,
    });
  });
  const queue = queueState.playQueue;
  const shuffle = queueState.shuffle;
  const repeatMode = queueState.repeatMode;
  const autoRadio = queueState.autoRadio;
  const [crossfadeEnabled, setCrossfadeEnabled] = useState(() =>
    saved("dmusic-crossfade-enabled", false),
  );
  const [playing, setPlaying] = useState(false);
  const [duration, setDuration] = useState(0);
  const [volume, setVolume] = useState(1);
  const [rightOpen, setRightOpen] = useState(true);
  const [rightTab, setRightTab] = useState<"playing" | "queue" | "lyrics">("playing");
  const [closeBehavior, setCloseBehavior] = useState<CloseBehavior>("ask");
  const [closeModalOpen, setCloseModalOpen] = useState(false);
  const [lyricsData, setLyricsData] = useState<{
    id: string;
    loading: boolean;
    result?: LyricsResult;
  }>({ id: "", loading: false });
  const [lyricsRevision, setLyricsRevision] = useState(0);
  const lyricsCacheRef = useRef(new Map<string, LyricsResult>());
  const [fullPlayer, setFullPlayer] = useState(false);
  const [fullPlayerTab, setFullPlayerTab] = useState<FullPlayerTab>("playing");
  const [collection, setCollection] = useState<Collection | null>(null);
  const [collectionTracks, setCollectionTracks] = useState<Track[]>([]);
  const [collectionLoading, setCollectionLoading] = useState(false);
  const [collectionError, setCollectionError] = useState("");
  const collectionCache = useRef(new Map<string, Promise<Track[]>>());
  const collectionRequest = useRef(0);
  const [selectedPlaylist, setSelectedPlaylist] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [playlistEdit, setPlaylistEdit] = useState<"rename" | "delete" | null>(
    null,
  );
  const [playlistName, setPlaylistName] = useState("");
  const [newName, setNewName] = useState("");
  const navigationHistory = useRef<NavigationEntry[]>([]);
  const currentNavigation = useRef<NavigationEntry | null>(null);
  const restoringNavigation = useRef(false);
  const [notice, setNotice] = useState("");
  const [reduced, setReduced] = useState(() =>
    saved("dmusic-reduced-effects", false),
  );
  const [systemReducedMotion, setSystemReducedMotion] = useState(
    () =>
      typeof matchMedia === "function" &&
      matchMedia("(prefers-reduced-motion: reduce)").matches,
  );
  const effectiveReducedMotion = reduced || systemReducedMotion;
  const [auraTheme, setAuraTheme] = useState<AuraThemeId>(() => {
    const stored = saved<AuraThemeId>("dmusic-aura-theme", "crimson");
    return stored === "custom" || stored in AURA_THEMES ? stored : "crimson";
  });
  const [customAuraColor, setCustomAuraColor] = useState(() =>
    normalizeHexColor(saved<string>("dmusic-aura-custom", "#a855f7")),
  );
  const [glassTuning, setGlassTuning] = useState<GlassTuning>(() => {
    const stored = saved<Partial<GlassTuning>>("dmusic-glass-tuning", {});
    return {
      refraction:
        typeof stored.refraction === "number"
          ? stored.refraction
          : DEFAULT_GLASS_TUNING.refraction,
      dispersion:
        typeof stored.dispersion === "number"
          ? stored.dispersion
          : DEFAULT_GLASS_TUNING.dispersion,
      clarity:
        typeof stored.clarity === "number"
          ? stored.clarity
          : DEFAULT_GLASS_TUNING.clarity,
      liveGlass:
        typeof stored.liveGlass === "boolean"
          ? stored.liveGlass
          : DEFAULT_GLASS_TUNING.liveGlass,
    };
  });
  const [widgetAppearance, setWidgetAppearance] = useState<WidgetAppearance>(() => {
    const stored = saved<Partial<WidgetAppearance>>("dmusic-widget-appearance", {});
    return {
      opacity:
        typeof stored.opacity === "number"
          ? Math.max(0.45, Math.min(0.95, stored.opacity))
          : DEFAULT_WIDGET_APPEARANCE.opacity,
      blur:
        typeof stored.blur === "number"
          ? Math.max(12, Math.min(42, stored.blur))
          : DEFAULT_WIDGET_APPEARANCE.blur,
      cornerRadius:
        typeof stored.cornerRadius === "number"
          ? Math.max(16, Math.min(34, stored.cornerRadius))
          : DEFAULT_WIDGET_APPEARANCE.cornerRadius,
      showQuickPicks:
        typeof stored.showQuickPicks === "boolean"
          ? stored.showQuickPicks
          : DEFAULT_WIDGET_APPEARANCE.showQuickPicks,
      showSpectrum:
        typeof stored.showSpectrum === "boolean"
          ? stored.showSpectrum
          : DEFAULT_WIDGET_APPEARANCE.showSpectrum,
    };
  });
  const [systemWidgetPinned, setSystemWidgetPinned] = useState(false);
  const [pinnedWidgets, setPinnedWidgets] = useState<WidgetKind[]>([]);
  const [lockedWidgets, setLockedWidgets] = useState<Record<string, boolean>>({});
  const [openTrackMenu, setOpenTrackMenu] = useState<string | null>(null);
  const [homeRec, setHomeRec] = useState<HomeRecommendations | null>(null);
  const [homeRecLoading, setHomeRecLoading] = useState(false);
  const [homeRecResetKey, setHomeRecResetKey] = useState(0);
  const historyRevision = useRef(0);
  const acceptDiscoverRecommendations = useCallback((rec: HomeRecommendations) => {
    if (historyRevision.current === homeRecResetKey) setHomeRec(rec);
  }, [homeRecResetKey]);
  const [appVersion, setAppVersion] = useState("0.7.1");
  const [windowMaximized, setWindowMaximized] = useState(false);
  const [ytMiniActive, setYtMiniActive] = useState(false);
  const [ytWatchOpen, setYtWatchOpen] = useState(false);
  const showRightPanel = rightOpen && (page !== "youtube" || Boolean(query.trim()));
  const [ytPauseSignal, setYtPauseSignal] = useState(0);
  const [ytMounted, setYtMounted] = useState(false);
  const ytTabsSnapshot = useRef<YouTubeTabsState | null>(null);
  const [playbackSource, setPlaybackSource] = useState<"music" | "youtube">("music");
  const [ytPlayback, setYtPlayback] = useState<YouTubePlaybackState | null>(null);
  const [nativeVideoId, setNativeVideoId] = useState("");
  const [nativeVideoLive, setNativeVideoLive] = useState(false);
  const [ytOpenWatchRequest, setYtOpenWatchRequest] = useState<{ video: YtVideo; seq: number } | null>(null);
  const acknowledgeYtWatchRequest = useCallback((seq: number) => {
    setYtOpenWatchRequest((request) => request?.seq === seq ? null : request);
  }, []);
  const ytControls = useRef<YouTubePlaybackControls | null>(null);
  const ytActive = playbackSource === "youtube" && ytPlayback !== null;
  const playbackSourceRef = useRef<"music" | "youtube">(playbackSource);
  playbackSourceRef.current = playbackSource;
  const currentTrackIdRef = useRef(current.id);
  currentTrackIdRef.current = current.id;
  const lastMusicVolumeRef = useRef(volume > 0 ? volume : 1);
  if (volume > 0) lastMusicVolumeRef.current = volume;
  const lastYtVolumeRef = useRef(1);
  if (ytPlayback && ytPlayback.volume > 0) lastYtVolumeRef.current = ytPlayback.volume;
  const keydownHandlerRef = useRef<((e: KeyboardEvent) => void) | null>(null);
  useEffect(() => {
    if (page === "youtube") {
      setYtMounted(true);
    } else if (!ytPlayback && !ytMiniActive && !ytWatchOpen) {
      setYtMounted(false);
    }
  }, [page, ytPlayback, ytMiniActive, ytWatchOpen]);
  const receiveYouTubePlayback = useCallback((state: YouTubePlaybackState | null) => {
    setYtPlayback(state);
    if (!state) {
      playbackSourceRef.current = "music";
      setPlaybackSource("music");
    }
  }, []);
  const [updateInfo, setUpdateInfo] = useState<AppUpdateInfo | null>(null);
  const [updateDismissed, setUpdateDismissed] = useState(false);
  const [updateChecking, setUpdateChecking] = useState(false);
  const [updateInstalling, setUpdateInstalling] = useState(false);
  const [updateProgress, setUpdateProgress] = useState<AppUpdateProgress | null>(null);
  const [eqPreset, setEqPreset] = useState<EqPresetId>(() => {
    const stored = saved<EqPresetId>("dmusic-eq-preset", "original");
    return EQ_PRESETS.some((p) => p.id === stored) ? stored : "original";
  });
  const [eqBands, setEqBands] = useState(() => {
    const stored = saved<{ bass?: unknown; mid?: unknown; treble?: unknown }>(
      "dmusic-eq-bands",
      {},
    );
    return {
      bass: clampEqBand(stored.bass),
      mid: clampEqBand(stored.mid),
      treble: clampEqBand(stored.treble),
    };
  });
  const eqBandsRef = useRef<EqBands>(eqBands);
  eqBandsRef.current = eqBands;
  const [sleepMinutes, setSleepMinutesState] = useState<number | null>(null);
  const [sleepRevision, setSleepRevision] = useState(0);
  const [sleepRemainingSec, setSleepRemainingSec] = useState<number | null>(
    null,
  );
  const [analyser, setAnalyser] = useState<AnalyserNode | null>(null);

  const audio = useRef<HTMLAudioElement>(null);
  const standbyAudio = useRef<HTMLAudioElement | null>(null);
  const activeDeckRef = useRef<"A" | "B">("A");
  const preloadedNextRef = useRef<{
    trackId: string;
    url: string;
    ready: boolean;
    crossfadeFailed?: boolean;
    deck: "A" | "B";
    crossOrigin: boolean;
  } | null>(null);
  const preloadingForIdRef = useRef<string | null>(null);
  const crossfadingRef = useRef(false);
  const crossfadeEpoch = useRef(0);
  const crossfadeCleanupRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const searchBoxRef = useRef<HTMLDivElement>(null);
  const picker = useRef<HTMLInputElement>(null);
  const importPicker = useRef<HTMLInputElement>(null);
  const backupBusy = useRef(false);
  const [exportingBackup, setExportingBackup] = useState(false);
  const libraryWrites = useRef(Promise.resolve());
  const pendingPlayback = useRef(0);
  const desktopPlayIntent = useRef(0);
  const nativeReady = useRef("");
  const nativeStarting = useRef(false);
  const nativeSleepState = useRef<{ epoch: number; armed: boolean } | null>(null);
  const lastAndroidCycleEndId = useRef<string | null>(null);
  const lastPrevPressAt = useRef(0);
  const queueStateRef = useRef<PlaybackQueueState>(queueState);
  queueStateRef.current = queueState;
  const nativeActions = useRef({
    togglePlay: () => {},
    skip: (_: number) => {},
    toggleFavorite: () => {},
    seekTo: (_: number) => {},
    playTrackById: (_: string) => {},
    removeQueuedTrack: (_id: string, _index: number) => {},
    selectEqPreset: (_preset: EqPresetId) => {},
    setSleepMinutes: (_minutes: number | null) => {},
    playMix: () => {},
    playFavorites: () => {},
    playPlaylistById: (_id: string) => {},
    openLyrics: () => {},
  });
  const liveQueue = useRef<QueueEntry[]>(queue);
  liveQueue.current = queue;
  const favoritesRef = useRef<string[]>(favorites);
  favoritesRef.current = favorites;
  const pendingNativeRadioSyncRef = useRef<number | null>(null);
  const nativeError = useRef("");
  const recordedTrack = useRef<string | null>(null);
  const recorded30sTrack = useRef<string | null>(null);
  const failedPreloadRef = useRef(new Map<string, number>());
  const radioFetchingFor = useRef<string | null>(null);
  const radioModeRef = useRef(false);
  const autoRadioGenRef = useRef(0);
  const personalMixSeqRef = useRef(0);
  const heard = useRef({ last: 0, total: 0 });
  const scroll = useRef<HTMLElement>(null);
  const ytRefreshRef = useRef<(() => Promise<void>) | null>(null);
  const scrollToTop = useCallback(() => {
    const reset = () => {
      if (scroll.current) {
        scroll.current.scrollTop = 0;
        scroll.current.scrollTo?.({
          top: 0,
          behavior: "instant" as ScrollBehavior,
        });
      }
      window.scrollTo(0, 0);
      document.documentElement.scrollTop = 0;
      document.body.scrollTop = 0;
    };
    reset();
    requestAnimationFrame(reset);
  }, []);
  const discoverRefreshRef = useRef<(() => Promise<void>) | null>(null);
  const scRefreshRef = useRef<(() => Promise<void>) | null>(null);
  const searchRefreshRef = useRef<{
    scLink: (() => Promise<void>) | null;
    online: (() => Promise<void>) | null;
    sc: (() => Promise<void>) | null;
    audius: (() => Promise<void>) | null;
  }>({ scLink: null, online: null, sc: null, audius: null });
  const registerDiscoverRefresh = useCallback((refresh: (() => Promise<void>) | null) => {
    discoverRefreshRef.current = refresh;
  }, []);
  const registerYtRefresh = useCallback(
    (fn: (() => Promise<void>) | null) => {
      ytRefreshRef.current = fn;
    },
    [],
  );
  const registerScRefresh = useCallback(
    (fn: (() => Promise<void>) | null) => {
      scRefreshRef.current = fn;
    },
    [],
  );
  const registerScLinkRefresh = useCallback(
    (fn: (() => Promise<void>) | null) => {
      searchRefreshRef.current.scLink = fn;
    },
    [],
  );
  const registerOnlineSearchRefresh = useCallback(
    (fn: (() => Promise<void>) | null) => {
      searchRefreshRef.current.online = fn;
    },
    [],
  );
  const registerScSearchRefresh = useCallback(
    (fn: (() => Promise<void>) | null) => {
      searchRefreshRef.current.sc = fn;
    },
    [],
  );
  const registerAudiusRefresh = useCallback(
    (fn: (() => Promise<void>) | null) => {
      searchRefreshRef.current.audius = fn;
    },
    [],
  );
  const objectUrls = useRef(new Set<string>());
  const hlsDecksRef = useRef<{
    A: { destroy: () => void } | null;
    B: { destroy: () => void } | null;
  }>({ A: null, B: null });
  const deckAttachTokenRef = useRef<{ A: number; B: number }>({ A: 0, B: 0 });
  const detachHlsDeck = useCallback((deck: "A" | "B") => {
    deckAttachTokenRef.current[deck]++;
    const inst = hlsDecksRef.current[deck];
    if (inst) {
      try {
        inst.destroy();
      } catch {
        // ignore teardown errors
      }
      hlsDecksRef.current[deck] = null;
    }
  }, []);
  const attachAudioSource = useCallback(
    async (
      el: HTMLAudioElement,
      src: string,
      deck: "A" | "B",
      isHls: boolean,
      onReady?: () => void,
      isStale?: () => boolean,
    ): Promise<boolean> => {
      detachHlsDeck(deck);
      const attachToken = ++deckAttachTokenRef.current[deck];
      const stillCurrent = () =>
        deckAttachTokenRef.current[deck] === attachToken && !isStale?.();
      if (isHls) {
        const { default: Hls } = await import("hls.js");
        if (!stillCurrent()) return false;
        if (Hls.isSupported()) {
          const hls = new Hls({
            enableWorker: true,
            lowLatencyMode: false,
            backBufferLength: 60,
          });
          hlsDecksRef.current[deck] = hls;
          hls.loadSource(src);
          hls.attachMedia(el);
          if (onReady) {
            hls.once(Hls.Events.MANIFEST_PARSED, () => {
              if (stillCurrent()) onReady();
            });
          }
          return true;
        }
      }
      if (!stillCurrent()) return false;
      el.src = src;
      if (onReady) {
        const mark = () => {
          if (stillCurrent()) onReady();
        };
        el.addEventListener("canplay", mark, { once: true });
        el.addEventListener("loadeddata", mark, { once: true });
        el.load();
        if (el.readyState >= 2) mark();
      }
      return true;
    },
    [detachHlsDeck],
  );
  const openSoundCloudPlaylist = useCallback((pl: SoundCloudPlaylist) => {
    setQuery("");
    setPendingScPlaylist(pl);
    setPage("soundcloud");
    scrollToTop();
  }, [scrollToTop]);
  const fullPlayerDialog = useRef<HTMLDivElement>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const deckNodesRef = useRef<{
    A: { gain: GainNode } | null;
    B: { gain: GainNode } | null;
  }>({ A: null, B: null });
  const audioGraphRef = useRef<{
    bus: GainNode;
    bass: BiquadFilterNode;
    mid: BiquadFilterNode;
    treble: BiquadFilterNode;
    limiter: DynamicsCompressorNode;
    postTrim: GainNode;
    analyser: AnalyserNode;
    mode: MusicRoutingMode | null;
  } | null>(null);

  const activeTheme = useMemo(
    () => resolveAuraTheme(auraTheme, customAuraColor),
    [auraTheme, customAuraColor],
  );
  const trackAccent = current.accent ?? activeTheme.accent;
  const allTracks = useMemo(
    () => [
      ...new Map(
        [...(native ? [] : tracks), ...libraryTracks, ...localTracks].map((track) => [
          track.id,
          track,
        ]),
      ).values(),
    ],
    [localTracks, libraryTracks],
  );
  const favoritesSet = useMemo(() => new Set(favorites), [favorites]);
  const trackById = useMemo(() => {
    const map = new Map<string, Track>();
    for (const t of allTracks) map.set(t.id, t);
    return map;
  }, [allTracks]);
  const favoriteTracks = useMemo(
    () => allTracks.filter((t) => favoritesSet.has(t.id)),
    [allTracks, favoritesSet],
  );
  const normalizedTrackIndex = useMemo(
    () =>
      allTracks.map((track) => ({
        track,
        searchText: normalize(`${track.title} ${track.artist}`),
      })),
    [allTracks],
  );
  const deviceTracks = allTracks.filter(
    (track) => track.id.startsWith("local:") || track.id.startsWith("local-"),
  );
  const currentIndex = useMemo(() => {
    const idx = queueState.currentIndex;
    if (idx >= 0 && idx < queue.length && queue[idx]?.id === current.id) {
      return idx;
    }
    return queue.findIndex((t) => t.id === current.id);
  }, [queueState.currentIndex, queue, current.id]);
  const liked = favoritesSet.has(current.id);
  const effectiveDuration = duration || current.duration || 1;

  function showNotice(msg: string) {
    notifyGlass(msg, reduced, setNotice);
  }

  function applyLibrary(snapshot: LibraryState) {
    setFavorites(snapshot.favorites);
    setPlaylists(snapshot.playlists);
    setLibraryTracks(snapshot.tracks.map(decorate));
  }

  function changeLibrary(
    action: LibraryAction,
    onSaved?: (snapshot: LibraryState) => void,
  ) {
    const task = libraryWrites.current.then(async () => {
      const snapshot = await backend.change(action);
      applyLibrary(snapshot);
      onSaved?.(snapshot);
    });
    libraryWrites.current = task.catch((error) =>
      showNotice(backendMessage(error)),
    );
    return task;
  }

  useEffect(() => {
    if (!native || android) return;
    let active = true;
    let rafId = 0;
    let timerId: number | undefined;
    let inFlight = false;
    let pending = false;
    const win = getCurrentWindow();
    const syncMax = () => {
      if (!active) return;
      if (inFlight) {
        pending = true;
        return;
      }
      inFlight = true;
      void win
        .isMaximized()
        .then((m) => {
          if (active) setWindowMaximized((prev) => (prev === m ? prev : m));
        })
        .catch(() => {})
        .finally(() => {
          inFlight = false;
          if (pending && active) {
            pending = false;
            syncMax();
          }
        });
    };
    const scheduleSyncMax = () => {
      if (timerId !== undefined) window.clearTimeout(timerId);
      if (rafId) window.cancelAnimationFrame(rafId);
      rafId = window.requestAnimationFrame(() => {
        rafId = 0;
        timerId = window.setTimeout(() => {
          timerId = undefined;
          syncMax();
        }, 120);
      });
    };
    syncMax();
    let unlisten: (() => void) | undefined;
    void win
      .onResized(scheduleSyncMax)
      .then((fn) => {
        if (active) unlisten = fn;
        else fn();
      })
      .catch(() => {});
    return () => {
      active = false;
      if (rafId) window.cancelAnimationFrame(rafId);
      if (timerId !== undefined) window.clearTimeout(timerId);
      unlisten?.();
    };
  }, []);

  useEffect(() => {
    if (!native) return;
    let active = true;
    const revision = historyRevision.current;
    void Promise.allSettled([
      backend.library().then((state) => {
        if (active) applyLibrary(state);
      }).catch((error) => {
        if (active) showNotice(backendMessage(error));
      }),
      backend.provider().then((enabled) => {
        if (active) setProviderEnabled(enabled);
      }).catch((error) => {
        if (active) showNotice(backendMessage(error));
      }),
      backend.history().then((ids) => {
        if (active && historyRevision.current === revision) setHistory((previous) => previous.length ? previous : ids);
      }),
    ]).then(() => { if (active) setDiscoverReady(true); });
    void backend
      .preferences<{
        reduced?: boolean;
        auraTheme?: AuraThemeId;
        customAuraColor?: string;
        glassTuning?: GlassTuning;
        widgetAppearance?: Partial<WidgetAppearance>;
        volume?: number;
        eqPreset?: EqPresetId;
        eqBands?: { bass?: unknown; mid?: unknown; treble?: unknown };
        repeat?: boolean;
        repeatMode?: RepeatMode;
        autoRadio?: boolean;
        discoveryMode?: boolean;
        crossfadeEnabled?: boolean;
      }>()
      .then((prefs) => {
        if (!active) return;
        if (typeof prefs?.reduced === "boolean") setReduced(prefs.reduced);
        if (
          prefs?.auraTheme &&
          (prefs.auraTheme === "custom" || Object.hasOwn(AURA_THEMES, prefs.auraTheme))
        )
          setAuraTheme(prefs.auraTheme);
        if (typeof prefs?.customAuraColor === "string" && prefs.customAuraColor.trim()) {
          setCustomAuraColor(normalizeHexColor(prefs.customAuraColor));
        }
        const resolvedRepeat: RepeatMode =
          prefs?.repeatMode === "all" || prefs?.repeatMode === "one" || prefs?.repeatMode === "off"
            ? prefs.repeatMode
            : prefs?.repeat
              ? "one"
              : queueStateRef.current.repeatMode;
        const resolvedAutoRadio =
          typeof prefs?.autoRadio === "boolean"
            ? prefs.autoRadio
            : queueStateRef.current.autoRadio;
        if (
          resolvedRepeat !== queueStateRef.current.repeatMode ||
          resolvedAutoRadio !== queueStateRef.current.autoRadio
        ) {
          commitQueueState({
            ...queueStateRef.current,
            repeatMode: resolvedRepeat,
            autoRadio: resolvedAutoRadio,
            discoveryMode: false,
          });
        }
        if (typeof prefs?.crossfadeEnabled === "boolean") {
          setCrossfadeEnabled(prefs.crossfadeEnabled);
        }
        if (prefs?.glassTuning) setGlassTuning(prefs.glassTuning);
        if (prefs?.widgetAppearance) {
          const w = prefs.widgetAppearance;
          setWidgetAppearance({
            opacity:
              typeof w.opacity === "number"
                ? Math.max(0.45, Math.min(0.95, w.opacity))
                : DEFAULT_WIDGET_APPEARANCE.opacity,
            blur:
              typeof w.blur === "number"
                ? Math.max(12, Math.min(42, w.blur))
                : DEFAULT_WIDGET_APPEARANCE.blur,
            cornerRadius:
              typeof w.cornerRadius === "number"
                ? Math.max(16, Math.min(34, w.cornerRadius))
                : DEFAULT_WIDGET_APPEARANCE.cornerRadius,
            showQuickPicks:
              typeof w.showQuickPicks === "boolean"
                ? w.showQuickPicks
                : DEFAULT_WIDGET_APPEARANCE.showQuickPicks,
            showSpectrum:
              typeof w.showSpectrum === "boolean"
                ? w.showSpectrum
                : DEFAULT_WIDGET_APPEARANCE.showSpectrum,
          });
        }
        if (android) {
          setVolume(1);
        } else if (
          typeof prefs?.volume === "number" &&
          prefs.volume >= 0 &&
          prefs.volume <= 1
        ) {
          const migrated = localStorage.getItem("dmusic-vol-v2");
          if (!migrated && Math.abs(prefs.volume - 0.65) < 0.005) {
            localStorage.setItem("dmusic-vol-v2", "1");
            setVolume(1);
          } else {
            if (!migrated) localStorage.setItem("dmusic-vol-v2", "1");
            setVolume(prefs.volume);
          }
        }
        if (prefs?.eqPreset && EQ_PRESETS.some((p) => p.id === prefs.eqPreset))
          setEqPreset(prefs.eqPreset);
        if (prefs?.eqBands && typeof prefs.eqBands === "object")
          setEqBands({
            bass: clampEqBand(prefs.eqBands.bass),
            mid: clampEqBand(prefs.eqBands.mid),
            treble: clampEqBand(prefs.eqBands.treble),
          });
        setPreferencesReady(true);
      })
      .catch((error) => {
        if (active) showNotice(backendMessage(error));
      });
    void backend.appVersion().then((v) => { if (active && v) setAppVersion(v); }).catch(() => {});
    if (!android) {
      void backend.closeBehavior().then((b) => { if (active) setCloseBehavior(b); }).catch(() => {});
      void backend.widgetPinned().then((p) => { if (active) setSystemWidgetPinned(p); }).catch(() => {});
      void backend.pinnedWidgets().then((s) => {
        if (!active) return;
        setPinnedWidgets(s.pinned ?? []);
        setLockedWidgets(s.locked ?? {});
      }).catch(() => {});
    }
    const offCloseRequested = !android
      ? listen("main-close-requested", () => {
          if (active) setCloseModalOpen(true);
        })
      : Promise.resolve(() => {});
    const offPinned = listen<boolean>("widget-pinned-changed", (e) => {
      if (active) setSystemWidgetPinned(Boolean(e.payload));
    });
    const offWidgetsChanged = listen<{
      pinned?: WidgetKind[];
      locked?: Record<string, boolean>;
    }>("widgets-pinned-changed", (e) => {
      if (!active || !e.payload) return;
      if (Array.isArray(e.payload.pinned)) {
        setPinnedWidgets(e.payload.pinned);
        setSystemWidgetPinned(e.payload.pinned.length > 0);
      }
      if (e.payload.locked) setLockedWidgets(e.payload.locked);
    });
    const offProgress = listen<AppUpdateProgress>("app-update-progress", (e) => {
      if (active) setUpdateProgress(e.payload);
    });
    setHomeRecLoading(true);
    void backend
      .homeRecommendations(new Date().getHours(), false)
      .then((rec) => {
        if (!active || historyRevision.current !== revision) return;
        setHomeRec(rec);
        const initialPool = [
          ...rec.shortcuts,
          ...rec.discover,
          ...rec.newReleases,
        ].map(decorate);
        if (initialPool.length) selectFirstPlayable(initialPool);
      })
      .catch(() => {})
      .finally(() => { if (active && historyRevision.current === revision) setHomeRecLoading(false); });
    const updateTimer = window.setTimeout(() => {
      if (!active) return;
      void backend
        .checkUpdate()
        .then((info) => {
          if (active && info.available) {
            setUpdateInfo(info);
            setUpdateDismissed(false);
          }
        })
        .catch(() => {});
    }, 3000);
    return () => {
      active = false;
      clearTimeout(updateTimer);
      void offPinned.then((f) => f());
      void offWidgetsChanged.then((f) => f());
      void offProgress.then((f) => f());
      void offCloseRequested.then((f) => f());
    };
  }, []);

  useEffect(() => {
    if (!native || !preferencesReady) return;
    const task = setTimeout(() => {
      void backend
        .setPreferences({
          reduced,
          auraTheme,
          customAuraColor,
          glassTuning,
          widgetAppearance,
          volume,
          eqPreset,
          eqBands,
          repeatMode,
          autoRadio,
          discoveryMode: false,
          crossfadeEnabled,
        })
        .catch((error) => showNotice(backendMessage(error)));
    }, 250);
    return () => clearTimeout(task);
  }, [
    preferencesReady,
    reduced,
    auraTheme,
    customAuraColor,
    glassTuning,
    widgetAppearance,
    volume,
    eqPreset,
    eqBands,
    repeatMode,
    autoRadio,
    crossfadeEnabled,
  ]);

  function getDeckEl(deck: "A" | "B"): HTMLAudioElement | null {
    if (deck === "A") return audio.current;
    if (!standbyAudio.current && typeof Audio !== "undefined") {
      const el = new Audio();
      el.preload = "auto";
      el.volume = volume;
      standbyAudio.current = el;
    }
    return standbyAudio.current;
  }

  function getActiveAudio(): HTMLAudioElement | null {
    return getDeckEl(activeDeckRef.current) ?? audio.current;
  }

  function getStandbyDeck(): "A" | "B" {
    return activeDeckRef.current === "A" ? "B" : "A";
  }

  function commitQueueState(next: PlaybackQueueState, syncAndroid = false) {
    queueStateRef.current = next;
    liveQueue.current = next.playQueue;
    setQueueState(next);
    if (syncAndroid && android && nativeReady.current) {
      const activeId = nativeReady.current;
      const retained = next.playQueue.some((t) => t.id === activeId)
        ? next.playQueue
        : [current, ...next.playQueue];
      const request = pendingPlayback.current;
      void enqueueNativePlaybackWrite(async () => {
        if (request !== pendingPlayback.current || nativeReady.current !== activeId ||
            playbackSourceRef.current !== "music") return;
        await backend.startPlayer(retained, activeId, true);
      }).catch((e) => showNotice(backendMessage(e)));
    }
  }

  function cancelCrossfade() {
    crossfadeEpoch.current++;
    if (crossfadeCleanupRef.current) {
      clearTimeout(crossfadeCleanupRef.current);
      crossfadeCleanupRef.current = null;
    }
    const wasFading = crossfadingRef.current;
    crossfadingRef.current = false;
    const ctx = audioCtxRef.current;
    if (ctx) {
      const now = ctx.currentTime;
      for (const node of [deckNodesRef.current.A, deckNodesRef.current.B]) {
        if (node) {
          node.gain.gain.cancelScheduledValues(now);
          node.gain.gain.setValueAtTime(1, now);
        }
      }
    }
    if (wasFading) {
      const standby = getDeckEl(getStandbyDeck());
      if (standby) {
        // pause() also aborts a pending play() that has not emitted “playing” yet.
        standby.pause();
        standby.currentTime = 0;
      }
    }
  }

  function focusSearchInput() {
    searchBoxRef.current?.querySelector<HTMLInputElement>("input")?.focus();
  }

  const selectFirstPlayable = useCallback((list: Track[]) => {
    if (!list.length || pendingPlayback.current > 0) return;
    setCurrent((current) =>
      current.id === tracks[0].id || current.id === "idle" ? list[0] : current,
    );
    const cur = queueStateRef.current;
    if (cur.playQueue === tracks || cur.playQueue.length === 0) {
      commitQueueState(
        initQueue(list, list[0].id, {
          shuffle: cur.shuffle,
          repeatMode: cur.repeatMode,
          autoRadio: cur.autoRadio,
          discoveryMode: false,
        }),
      );
    }
  }, []);

  const pauseAudio = useCallback((pauseNative = true) => {
    desktopPlayIntent.current++;
    cancelCrossfade();
    audio.current?.pause();
    standbyAudio.current?.pause();
    if (android && pauseNative) void backend.player("pause").catch(() => {});
  }, []);
  const activateYouTube = useCallback(() => {
    pendingPlayback.current++;
    nativeStarting.current = false;
    // Video's serialized start replaces music on Android. A separate, unscoped
    // native pause can arrive afterward and pause the newly started video.
    pauseAudio(false);
    setPlaying(false);
    playbackSourceRef.current = "youtube";
    setPlaybackSource("youtube");
    setFullPlayer(false);
  }, [pauseAudio]);

  function syncMusicEqGraph(bands: EqBands) {
    const graph = audioGraphRef.current;
    if (!graph) return;
    graph.bass.gain.value = bands.bass;
    graph.mid.gain.value = bands.mid;
    graph.treble.gain.value = bands.treble;
    const nextMode = getMusicRoutingMode(bands);
    if (graph.mode === nextMode) return;
    for (const node of [
      graph.bus,
      graph.bass,
      graph.mid,
      graph.treble,
      graph.limiter,
      graph.postTrim,
    ]) {
      try {
        node.disconnect();
      } catch {
        // ignore if node has no active downstream connection
      }
    }
    if (nextMode === "bypass") {
      graph.bus.connect(graph.analyser);
    } else if (nextMode === "eq-cut") {
      graph.bus.connect(graph.bass);
      graph.bass.connect(graph.mid);
      graph.mid.connect(graph.treble);
      graph.treble.connect(graph.analyser);
    } else {
      configureLimiterNode(graph.limiter, graph.postTrim, MUSIC_LIMITER_CONFIG);
      graph.bus.connect(graph.bass);
      graph.bass.connect(graph.mid);
      graph.mid.connect(graph.treble);
      graph.treble.connect(graph.limiter);
      graph.limiter.connect(graph.postTrim);
      graph.postTrim.connect(graph.analyser);
    }
    graph.mode = nextMode;
  }

  function ensureWebAudio(targetDeck: "A" | "B" = activeDeckRef.current) {
    if (android) return;
    const targetEl = getDeckEl(targetDeck);
    if (!targetEl) return;
    try {
      let ctx = audioCtxRef.current;
      let graph = audioGraphRef.current;
      if (!ctx || !graph) {
        const AudioCtx =
          window.AudioContext ||
          (window as unknown as { webkitAudioContext: typeof AudioContext })
            .webkitAudioContext;
        if (!AudioCtx) return;
        ctx = new AudioCtx();
        const bus = ctx.createGain();
        bus.gain.value = 1;

        const bass = ctx.createBiquadFilter();
        bass.type = "lowshelf";
        bass.frequency.value = 120;
        bass.gain.value = eqBandsRef.current.bass;

        const mid = ctx.createBiquadFilter();
        mid.type = "peaking";
        mid.frequency.value = 1200;
        mid.Q.value = 0.9;
        mid.gain.value = eqBandsRef.current.mid;

        const treble = ctx.createBiquadFilter();
        treble.type = "highshelf";
        treble.frequency.value = 7200;
        treble.gain.value = eqBandsRef.current.treble;

        const limiter = ctx.createDynamicsCompressor();
        const postTrim = ctx.createGain();
        configureLimiterNode(limiter, postTrim, MUSIC_LIMITER_CONFIG);

        const node = ctx.createAnalyser();
        node.fftSize = 128;
        node.smoothingTimeConstant = 0.78;
        node.connect(ctx.destination);

        graph = {
          bus,
          bass,
          mid,
          treble,
          limiter,
          postTrim,
          analyser: node,
          mode: null,
        };
        audioCtxRef.current = ctx;
        audioGraphRef.current = graph;
        setAnalyser(node);
      }

      syncMusicEqGraph(eqBandsRef.current);

      if (targetDeck === "A" && !deckNodesRef.current.A && audio.current) {
        const srcA = ctx.createMediaElementSource(audio.current);
        const gainA = ctx.createGain();
        gainA.gain.value = 1;
        srcA.connect(gainA);
        gainA.connect(graph.bus);
        deckNodesRef.current.A = { gain: gainA };
      } else if (targetDeck === "B" && !deckNodesRef.current.B) {
        const deckBEl = getDeckEl("B");
        if (deckBEl) {
          const srcB = ctx.createMediaElementSource(deckBEl);
          const gainB = ctx.createGain();
          gainB.gain.value = 1;
          srcB.connect(gainB);
          gainB.connect(graph.bus);
          deckNodesRef.current.B = { gain: gainB };
        }
      }
    } catch {
      // Safe fallback when Web Audio API is unavailable or restricted
    }
  }

  useEffect(() => {
    if (!native)
      localStorage.setItem("dmusic-favorites", JSON.stringify(favorites));
  }, [favorites]);
  useEffect(() => {
    if (!native)
      localStorage.setItem("dmusic-playlists", JSON.stringify(playlists));
  }, [playlists]);
  useEffect(() => {
    const syncEffects = () => {
      const systemReduced =
        typeof matchMedia === "function" &&
        matchMedia("(prefers-reduced-motion: reduce)").matches;
      setSystemReducedMotion(systemReduced);
      document.documentElement.dataset.effects =
        reduced || systemReduced ? "reduced" : "full";
    };
    syncEffects();
    localStorage.setItem("dmusic-reduced-effects", JSON.stringify(reduced));
    const media =
      typeof matchMedia === "function"
        ? matchMedia("(prefers-reduced-motion: reduce)")
        : null;
    media?.addEventListener("change", syncEffects);
    return () => media?.removeEventListener("change", syncEffects);
  }, [reduced]);
  useEffect(() => {
    document.documentElement.dataset.aura = auraTheme;
    document.documentElement.style.setProperty("--accent", activeTheme.accent);
    document.documentElement.style.setProperty("--accent-soft", activeTheme.accentSoft);
    localStorage.setItem("dmusic-aura-theme", JSON.stringify(auraTheme));
  }, [auraTheme, activeTheme.accent, activeTheme.accentSoft]);
  useEffect(() => {
    localStorage.setItem("dmusic-aura-custom", JSON.stringify(customAuraColor));
  }, [customAuraColor]);
  useEffect(() => {
    localStorage.setItem("dmusic-repeat-mode", JSON.stringify(repeatMode));
    localStorage.setItem("dmusic-auto-radio", JSON.stringify(autoRadio));
    localStorage.removeItem("dmusic-discovery-mode");
  }, [repeatMode, autoRadio]);
  useEffect(() => {
    localStorage.setItem("dmusic-crossfade-enabled", JSON.stringify(crossfadeEnabled));
    if (!crossfadeEnabled && crossfadingRef.current) cancelCrossfade();
  }, [crossfadeEnabled]);
  useEffect(() => {
    localStorage.setItem("dmusic-glass-tuning", JSON.stringify(glassTuning));
  }, [glassTuning]);
  useEffect(() => {
    localStorage.setItem("dmusic-widget-appearance", JSON.stringify(widgetAppearance));
  }, [widgetAppearance]);
  useEffect(() => {
    localStorage.setItem("dmusic-eq-preset", JSON.stringify(eqPreset));
  }, [eqPreset]);
  useEffect(() => {
    localStorage.setItem("dmusic-eq-bands", JSON.stringify(eqBands));
  }, [eqBands]);
  useEffect(() => {
    syncMusicEqGraph(eqBands);
  }, [eqBands]);
  useEffect(() => {
    if (android) return;
    if (sleepMinutes === null) {
      setSleepRemainingSec(null);
      return;
    }
    const expiresAt = Date.now() + sleepMinutes * 60 * 1000;
    setSleepRemainingSec(sleepMinutes * 60);
    const id = window.setInterval(() => {
      const remaining = Math.max(0, Math.ceil((expiresAt - Date.now()) / 1000));
      setSleepRemainingSec(remaining || null);
      if (remaining === 0) {
        pendingPlayback.current++;
        autoRadioGenRef.current++;
        cancelCrossfade();
        audio.current?.pause();
        standbyAudio.current?.pause();
        ytControls.current?.pause();
        setYtPauseSignal((n) => n + 1);
        setPlaying(false);
        setSleepMinutesState(null);
        showNotice("Đã tạm dừng phát theo hẹn giờ.");
      }
    }, 1000);
    return () => clearInterval(id);
  }, [sleepMinutes, sleepRevision]);
  useEffect(() => {
    if (!notice) return;
    const timeout = setTimeout(() => setNotice(""), 3800);
    return () => clearTimeout(timeout);
  }, [notice]);
  useEffect(() => {
    if (audio.current) audio.current.volume = volume;
    if (standbyAudio.current) standbyAudio.current.volume = volume;
  }, [volume]);
  useEffect(() => {
    scroll.current?.scrollTo({ top: 0 });
    setPlaylistEdit(null);
  }, [page, collection, selectedPlaylist]);
  keydownHandlerRef.current = (e: KeyboardEvent) => {
    if (e.key === "Escape" && !e.defaultPrevented) {
      setFullPlayer(false);
    }
    if (
      (e.ctrlKey || e.metaKey) &&
      ["f", "k"].includes(e.key.toLowerCase()) &&
      !fullPlayer
    ) {
      e.preventDefault();
      focusSearchInput();
    }
    if (
      e.code === "Space" &&
      !ytActive &&
      page !== "youtube" &&
      !["INPUT", "TEXTAREA", "BUTTON", "SELECT", "VIDEO"].includes(
        (e.target as HTMLElement).tagName,
      )
    ) {
      e.preventDefault();
      togglePlay();
    }
  };
  useEffect(() => {
    const handler = (e: KeyboardEvent) => keydownHandlerRef.current?.(e);
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, []);
  useEffect(() => {
    const urls = objectUrls.current;
    return () => {
      if (crossfadingRef.current) cancelCrossfade();
      urls.forEach(URL.revokeObjectURL);
      detachHlsDeck("A");
      detachHlsDeck("B");
      audioGraphRef.current = null;
      void audioCtxRef.current?.close();
    };
  }, []);
  useEffect(() => {
    document.documentElement.classList.toggle(
      "yt-suppress-native-surface",
      fullPlayer || (android && showRightPanel && rightTab === "queue"),
    );
    return () => {
      document.documentElement.classList.remove("yt-suppress-native-surface");
    };
  }, [fullPlayer, showRightPanel, rightTab]);

  useEffect(() => {
    if (!fullPlayer) return;
    const previous = document.activeElement as HTMLElement;
    const trap = (event: KeyboardEvent) => {
      if (event.key !== "Tab") return;
      const items = fullPlayerDialog.current?.querySelectorAll<HTMLElement>(
        "button:not(:disabled),a,input:not(:disabled)",
      );
      if (!items?.length) return;
      const first = items[0],
        last = items[items.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };
    document.addEventListener("keydown", trap);
    return () => {
      document.removeEventListener("keydown", trap);
      previous?.focus();
    };
  }, [fullPlayer]);

  function navigate(next: Page) {
    setPage(next);
    setCollection(null);
    setSelectedPlaylist(null);
    setQuery("");
    if (next === "history") {
      const revision = historyRevision.current;
      void backend
        .history()
        .then((ids) => { if (historyRevision.current === revision) setHistory(ids); })
        .catch((error) => showNotice(backendMessage(error)));
    }
  }

  // Record view changes, not individual keystrokes or playback updates.
  useEffect(() => {
    const next = { page, query, collection, selectedPlaylist };
    const previous = currentNavigation.current;
    if (!restoringNavigation.current && previous && navigationKey(previous) !== navigationKey(next)) {
      navigationHistory.current = [...navigationHistory.current.slice(-29), previous];
    }
    restoringNavigation.current = false;
    currentNavigation.current = next;
  }, [page, query, collection, selectedPlaylist]);

  useBackHandler(() => {
    if (fullPlayer) { setFullPlayer(false); return true; }
    if (playlistEdit) { setPlaylistEdit(null); return true; }
    if (creating) { setCreating(false); return true; }
    if (openTrackMenu) { setOpenTrackMenu(null); return true; }
    if (showRightPanel && rightTab === "queue" && window.matchMedia("(max-width: 1100px)").matches) {
      setRightOpen(false);
      return true;
    }
    return false;
  }, 100);

  function goBack() {
    const previous = navigationHistory.current.pop();
    if (previous) {
      restoringNavigation.current = true;
      // Invalidate an in-flight collection request before restoring another view.
      collectionRequest.current++;
      if (previous.collection) openCollection(previous.collection);
      else {
        setPage(previous.page);
        setQuery(previous.query);
        setCollection(null);
        setSelectedPlaylist(playlists.some((item) => item.id === previous.selectedPlaylist) ? previous.selectedPlaylist : null);
      }
    } else if (page !== "home" || query || collection || selectedPlaylist) {
      navigate("home");
    } else {
      showNotice("Bạn đang ở Trang chủ.");
    }
    return true;
  }
  useBackHandler(goBack);

  const standbyBoundRef = useRef(new WeakSet<HTMLAudioElement>());
  const deckHandlersRef = useRef({
    onPlay: (_deck: "A" | "B") => {},
    onPause: (_deck: "A" | "B") => {},
    onTimeUpdate: (_deck: "A" | "B") => {},
    onLoadedMetadata: (_deck: "A" | "B") => {},
    onEnded: (_deck: "A" | "B") => {},
    onError: (_deck: "A" | "B") => {},
  });

  function ensureStandbyListeners(el: HTMLAudioElement | null) {
    if (!el || standbyBoundRef.current.has(el)) return;
    standbyBoundRef.current.add(el);
    el.addEventListener("play", () => deckHandlersRef.current.onPlay("B"));
    el.addEventListener("pause", () => deckHandlersRef.current.onPause("B"));
    el.addEventListener("timeupdate", () => deckHandlersRef.current.onTimeUpdate("B"));
    el.addEventListener("loadedmetadata", () => deckHandlersRef.current.onLoadedMetadata("B"));
    el.addEventListener("ended", () => deckHandlersRef.current.onEnded("B"));
    el.addEventListener("error", () => deckHandlersRef.current.onError("B"));
  }

  function changeAura(next: AuraThemeId, control?: Element | null) {
    if (next === auraTheme && next !== "custom") return;
    const nextTheme = resolveAuraTheme(next, customAuraColor);
    triggerAuraSweep(
      control ?? null,
      "center",
      nextTheme.sweepColors,
      () => setAuraTheme(next),
      reduced,
    );
  }

  function applyCustomAuraColor(hex: string) {
    const clean = normalizeHexColor(hex, customAuraColor);
    setCustomAuraColor(clean);
    setAuraTheme("custom");
  }

  function toggleFavorite(id: string) {
    if (native && !id.startsWith("local-")) {
      void changeLibrary({
        kind: "favorite",
        id,
        enabled: !favorites.includes(id),
      });
      return;
    }
    if (id.startsWith("local-")) {
      showNotice(
        "File nhạc được yêu thích trong phiên này. Việc mở lại file sẽ tích hợp ở bản native.",
      );
    }
    setFavorites((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id],
    );
  }

  async function playCurrent() {
    if (ytActive) { ytControls.current?.play(); return; }
    if (android) {
      if (nativeReady.current === current.id) await backend.player("play").catch(e => showNotice(backendMessage(e)));
      else choose(current, queue);
      return;
    }
    if (resolvedTrack(current) && !current.url) {
      void playResolved(current, ++pendingPlayback.current, activeDeckRef.current);
      return;
    }
    if (!current.url) {
      showNotice(
        "Bài hát minh họa chưa kết nối nguồn phát. Bạn có thể mở file nhạc để nghe thử.",
      );
      return;
    }
    const intent = ++desktopPlayIntent.current;
    const request = pendingPlayback.current;
    const deck = activeDeckRef.current;
    const player = getDeckEl(deck);
    if (!player) return;
    const stale = () => intent !== desktopPlayIntent.current || request !== pendingPlayback.current ||
      playbackSourceRef.current !== "music" || activeDeckRef.current !== deck || getActiveAudio() !== player;
    ensureWebAudio(deck);
    try {
      if (audioCtxRef.current?.state === "suspended") {
        await audioCtxRef.current.resume();
      }
      if (stale()) return;
      await player.play();
    } catch {
      if (stale()) return;
      setPlaying(false);
      showNotice(
        directAudius(current)
          ? "Chưa phát được từ Audius. Hãy kiểm tra mạng và thử lại."
          : directSoundCloud(current)
            ? "Chưa phát được từ SoundCloud. Hãy kiểm tra mạng và thử lại."
            : online(current)
              ? "Chưa phát được luồng âm thanh. Hãy bấm Phát để thử lại."
              : "Không phát được file này. Hãy chọn định dạng âm thanh khác.",
      );
    }
  }

  function togglePlay() {
    if (ytActive) { ytControls.current?.toggle(); return; }
    if (android) { if (playing) void backend.player("pause").catch(e => showNotice(backendMessage(e))); else void playCurrent(); return; }
    if (playing) pauseAudio();
    else void playCurrent();
  }

  function seekTo(value: number) {
    if (ytActive) { ytControls.current?.seek(value); return; }
    if (android) { void backend.player("seek", { position: value }).catch(e => showNotice(backendMessage(e))); playbackTimeStore.setPosition(value); return; }
    const active = getActiveAudio();
    if (active && current.url && duration) {
      cancelCrossfade();
      active.currentTime = value;
      playbackTimeStore.setPosition(value);
    } else if (!current.url) {
      playbackTimeStore.setPosition(value);
    }
  }

  function flushPlayEvent(completed: boolean) {
    if (!native || !current || current.id === "idle" || current.id.startsWith("demo-")) return;
    const listenedSec = Math.round(heard.current.total);
    if (listenedSec < 1 && !completed) return;
    const earlySkip = !completed && listenedSec >= 1 && listenedSec < 10;
    const shouldCountPlay = recordedTrack.current !== current.id;
    if (shouldCountPlay && (listenedSec >= 5 || completed)) {
      recordedTrack.current = current.id;
    }
    void backend
      .recordPlayEvent({
        track: current,
        id: current.id,
        listenedSec,
        durationSec: Math.round(duration || current.duration || 0),
        completed,
        earlySkip,
        hourBucket: new Date().getHours(),
        countPlay: shouldCountPlay,
      })
      .catch(() => {});
  }

  function collectExcludeIdsAndTitles(
    queueTracks: readonly Track[],
    recentHistoryIds: readonly string[],
  ): { excludeIds: string[]; excludeTitles: string[] } {
    const idSet = new Set<string>();
    const titleSet = new Set<string>();
    for (const t of queueTracks) {
      if (t?.id) idSet.add(t.id);
      if (t?.title) titleSet.add(t.title);
    }
    for (const hid of recentHistoryIds.slice(0, 25)) {
      if (!hid) continue;
      idSet.add(hid);
      const saved = trackById.get(hid);
      if (saved?.title) titleSet.add(saved.title);
    }
    return {
      excludeIds: [...idSet],
      excludeTitles: [...titleSet].slice(0, 120),
    };
  }

  function populateRelatedRadio(
    seed: Track,
    excludeIds: string[],
    replaceAfterSeed = false,
    excludeTitles?: string[],
  ) {
    if (!native || !resolvedTrack(seed)) return;
    if (radioFetchingFor.current === seed.id && !replaceAfterSeed) return;
    radioFetchingFor.current = seed.id;
    const requestGeneration = pendingPlayback.current;
    const mergedTitles = excludeTitles ?? collectExcludeIdsAndTitles(
      queueStateRef.current.playQueue,
      history,
    ).excludeTitles;
    const mergedIds = [...new Set([...excludeIds, ...history.slice(0, 25)])];
    void backend
      .radio(seed.id, {
        title: seed.title,
        artist: seed.artist,
        excludeIds: mergedIds,
        excludeTitles: mergedTitles,
      })
      .then((related) => {
        if (
          requestGeneration !== pendingPlayback.current ||
          playbackSourceRef.current === "youtube" ||
          (android && nativeReady.current && nativeReady.current !== seed.id)
        ) {
          return;
        }
        if (!related.length) return;
        const additions = related.map(decorate);
        const cur = queueStateRef.current;
        if (replaceAfterSeed && currentTrackIdRef.current !== seed.id) return;
        if (!replaceAfterSeed && !cur.playQueue.some((t) => t.id === seed.id)) return;
        const nextQ = replaceAfterSeed
          ? appendRadioTracks(
              initQueue(
                [
                  seed,
                  ...cur.playQueue.filter((t, idx) => idx > 0 && t.id !== seed.id),
                ],
                seed.id,
                {
                  shuffle: cur.shuffle,
                  repeatMode: cur.repeatMode,
                  autoRadio: cur.autoRadio,
                  discoveryMode: false,
                },
              ),
              additions,
            )
          : appendRadioTracks(cur, additions);
        if (nextQ === cur) return;
        commitQueueState(nextQ, false);
        if (android && requestGeneration === pendingPlayback.current) {
          if (nativeReady.current === seed.id) {
            void enqueueNativePlaybackWrite(async () => {
              if (requestGeneration !== pendingPlayback.current || nativeReady.current !== seed.id ||
                  playbackSourceRef.current !== "music") return;
              await backend.startPlayer(nextQ.playQueue, seed.id, true);
            }).catch(() => {});
          } else if (!nativeReady.current) {
            pendingNativeRadioSyncRef.current = requestGeneration;
          }
        }
      })
      .catch(() => {})
      .finally(() => {
        if (radioFetchingFor.current === seed.id) radioFetchingFor.current = null;
      });
  }

  function toggleShuffleMode() {
    const prevShuffle = queueStateRef.current.shuffle;
    const nextQ = toggleQueueShuffle(queueStateRef.current);
    commitQueueState(nextQ, true);
    showNotice(!prevShuffle ? "Đã bật phát ngẫu nhiên." : "Đã tắt phát ngẫu nhiên.");
  }

  function cycleRepeatMode() {
    const order: RepeatMode[] = ["off", "all", "one"];
    const next = order[(order.indexOf(queueStateRef.current.repeatMode) + 1) % order.length];
    commitQueueState({ ...queueStateRef.current, repeatMode: next }, false);
    showNotice(
      next === "all"
        ? "Lặp toàn bộ danh sách."
        : next === "one"
          ? "Lặp lại 1 bài."
          : "Đã tắt lặp lại.",
    );
  }

  function toggleAutoRadioMode() {
    const next = !queueStateRef.current.autoRadio;
    if (!next) autoRadioGenRef.current++;
    commitQueueState({ ...queueStateRef.current, autoRadio: next }, false);
    showNotice(next ? "Đã bật Auto Radio cuối danh sách." : "Đã tắt Auto Radio.");
  }

  const refreshHomeRecommendations = useCallback((): Promise<void> => {
    if (!native) {
      showNotice("Đã làm mới gợi ý nghe nhạc hôm nay.");
      return Promise.resolve();
    }
    if (homeRecLoading) return Promise.resolve();
    const revision = historyRevision.current;
    setHomeRecLoading(true);
    return backend
      .homeRecommendations(new Date().getHours(), true)
      .then((rec) => {
        if (historyRevision.current !== revision) return;
        setHomeRec(rec);
        showNotice("Đã làm mới đề xuất theo gu nghe của bạn.");
      })
      .catch((e) => { if (historyRevision.current === revision) showNotice(backendMessage(e)); })
      .finally(() => { if (historyRevision.current === revision) setHomeRecLoading(false); });
  }, [homeRecLoading, showNotice]);

  const handlePullToRefresh = useCallback(async () => {
    if (query.trim()) {
      const tasks: Promise<void>[] = [];
      for (const fn of [
        searchRefreshRef.current.scLink,
        searchRefreshRef.current.online,
        searchRefreshRef.current.sc,
        searchRefreshRef.current.audius,
      ]) {
        if (fn) tasks.push(fn());
      }
      await Promise.all(tasks);
      return;
    }
    if (page === "youtube") {
      await ytRefreshRef.current?.();
      return;
    }
    if (page === "soundcloud") {
      await scRefreshRef.current?.();
      return;
    }
    if (page === "search") {
      await discoverRefreshRef.current?.();
      return;
    }
    if (page === "home") {
      await refreshHomeRecommendations();
    }
  }, [page, query, refreshHomeRecommendations]);

  function handleCheckUpdate() {
    if (!native) {
      showNotice("Tự động cập nhật chỉ khả dụng trên ứng dụng DMusic (Windows & Android).");
      return;
    }
    setUpdateChecking(true);
    void backend
      .checkUpdate()
      .then((info) => {
        setUpdateInfo(info);
        setUpdateDismissed(false);
        showNotice(
          info.available
            ? `Đã tìm thấy phiên bản mới v${info.latestVersion}!`
            : `Bạn đang dùng phiên bản mới nhất (v${info.currentVersion}).`,
        );
      })
      .catch((e) => showNotice(backendMessage(e)))
      .finally(() => setUpdateChecking(false));
  }

  function handleInstallUpdate() {
    if (!native || updateInstalling) return;
    setUpdateInstalling(true);
    setUpdateProgress({
      stage: "downloading",
      downloaded: 0,
      total: null,
      percent: 0,
      message: "Đang kết nối máy chủ cập nhật...",
    });
    void backend
      .installUpdate()
      .then((res) => {
        showNotice(res.message);
        if (res.status === "up_to_date") {
          setUpdateInfo((prev) => (prev ? { ...prev, available: false } : prev));
        }
      })
      .catch((e) => showNotice(backendMessage(e)))
      .finally(() => {
        setUpdateInstalling(false);
        setUpdateProgress(null);
      });
  }

  function pinSystemWidget(kind: WidgetKind = "player") {
    if (!native) {
      showNotice("Ghim widget ra màn hình khả dụng trên ứng dụng DMusic (Windows & Android).");
      return;
    }
    void backend
      .pinWidget(kind)
      .then((supported) => {
        if (!android && supported) {
          setSystemWidgetPinned(true);
          setPinnedWidgets((prev) => (prev.includes(kind) ? prev : [...prev, kind]));
        }
        showNotice(
          supported
            ? android
              ? "Xác nhận ghim widget DMusic ra màn hình chính."
              : "Đã ghim widget lên màn hình Desktop (thu nhỏ ứng dụng để xem trên nền desktop)."
            : "Nhấn giữ màn hình chính điện thoại, chọn Widget rồi chọn DMusic.",
        );
      })
      .catch((e) => showNotice(backendMessage(e)));
  }

  function unpinSystemWidget(kind: WidgetKind) {
    if (!native || android) return;
    void backend
      .unpinWidget(kind)
      .then(() => {
        setPinnedWidgets((prev) => prev.filter((k) => k !== kind));
        showNotice("Đã bỏ ghim widget khỏi Desktop.");
      })
      .catch((e) => showNotice(backendMessage(e)));
  }

  function toggleWidgetLock(kind: WidgetKind | null, locked: boolean) {
    if (!native || android) return;
    void backend
      .setWidgetLocked(kind, locked)
      .then(() => {
        showNotice(
          locked
            ? "Đã khóa bấm xuyên qua widget (bấm MỞ KHÓA ở khay hệ thống hoặc Studio để chỉnh lại)."
            : "Đã mở khóa tương tác widget.",
        );
      })
      .catch((e) => showNotice(backendMessage(e)));
  }

  function applyWidgetPack(pack: WidgetPackId) {
    if (!native || android) return;
    void backend
      .applyWidgetPack(pack)
      .then((active) => {
        setPinnedWidgets(active);
        setSystemWidgetPinned(active.length > 0);
        showNotice(
          pack === "clear"
            ? "Đã gỡ toàn bộ widget trên Desktop."
            : "Đã sắp xếp bộ widget ra góc màn hình Desktop.",
        );
      })
      .catch((e) => showNotice(backendMessage(e)));
  }

  function playPersonalMix() {
    if (!native) {
      const mixQueue = buildPersonalMixQueue({
        discover: tracks,
        shortcuts: favoriteTracks,
        rotation: personalMixSeqRef.current++,
        limit: 24,
      });
      if (mixQueue.length) {
        choose(mixQueue[0], mixQueue, { keepRadioMode: false });
        showNotice(`Đang phát Mix của bạn (${mixQueue.length} bài).`);
      } else {
        openCollection(collections[0]);
      }
      return;
    }
    const recentHistoryTracks = history
      .slice(0, 25)
      .map((id) => trackById.get(id))
      .filter((t): t is Track => Boolean(t && resolvedTrack(t)));
    const mixQueue = buildPersonalMixQueue({
      discover: (homeRec?.discover ?? []).map(decorate),
      shortcuts: (homeRec?.shortcuts ?? []).map(decorate),
      newReleases: (homeRec?.newReleases ?? []).map(decorate),
      favorites: favoriteTracks.filter(resolvedTrack),
      history: recentHistoryTracks,
      rotation: personalMixSeqRef.current++,
      limit: 24,
    });
    if (!mixQueue.length) {
      void refreshHomeRecommendations();
      showNotice("Đang chuẩn bị Mix của bạn...");
      return;
    }
    choose(mixQueue[0], mixQueue, { keepRadioMode: true });
    showNotice(`Đang phát Mix của bạn (${mixQueue.length} bài).`);
  }

  function playFavoritesList() {
    if (favoriteTracks.length) {
      choose(favoriteTracks[0], favoriteTracks);
      navigate("favorites");
    } else {
      navigate("favorites");
      showNotice("Chưa có bài hát yêu thích.");
    }
  }

  function playPlaylistById(playlistId: string) {
    const pl = playlists.find((p) => p.id === playlistId);
    if (!pl) return;
    const list = pl.ids
      .map((id) => trackById.get(id))
      .filter((t): t is Track => Boolean(t));
    if (list.length) {
      choose(list[0], list);
      navigate("library");
      setSelectedPlaylist(pl.id);
    } else {
      navigate("library");
      setSelectedPlaylist(pl.id);
      showNotice(`Playlist "${pl.name}" chưa có bài hát.`);
    }
  }

  async function prepareStandbyDeck(nextTrack: Track | null) {
    if (android || crossfadingRef.current || !nextTrack || nextTrack.id === "idle") return;
    if (
      preloadedNextRef.current?.trackId === nextTrack.id ||
      preloadingForIdRef.current === nextTrack.id
    ) {
      return;
    }
    const now = Date.now();
    for (const [k, ts] of failedPreloadRef.current) {
      if (now - ts >= 60_000) failedPreloadRef.current.delete(k);
    }
    const lastFailAt = failedPreloadRef.current.get(nextTrack.id);
    if (lastFailAt && now - lastFailAt < 60_000) {
      return;
    }
    const targetDeck = getStandbyDeck();
    const standbyEl = getDeckEl(targetDeck);
    if (!standbyEl) return;

    preloadingForIdRef.current = nextTrack.id;
    try {
      let srcUrl: string;
      let useCrossOrigin = false;
      if (resolvedTrack(nextTrack)) {
        srcUrl = await backend.playback(nextTrack.id);
        useCrossOrigin = true;
      } else if (nextTrack.url) {
        srcUrl = nextTrack.url;
      } else {
        return;
      }

      if (preloadingForIdRef.current !== nextTrack.id) return;
      ensureStandbyListeners(standbyAudio.current);
      ensureWebAudio(targetDeck);
      if (useCrossOrigin) standbyEl.crossOrigin = "anonymous";
      else standbyEl.removeAttribute("crossorigin");
      standbyEl.preload = "auto";
      standbyEl.volume = volume;
      preloadedNextRef.current = {
        trackId: nextTrack.id,
        url: srcUrl,
        ready: false,
        deck: targetDeck,
        crossOrigin: useCrossOrigin,
      };
      const markReady = () => {
        if (preloadedNextRef.current?.trackId === nextTrack.id) {
          preloadedNextRef.current.ready = true;
        }
      };
      const isHls = directSoundCloud(nextTrack) || srcUrl.includes(".m3u8");
      if (isHls) {
        const attached = await attachAudioSource(
          standbyEl,
          srcUrl,
          targetDeck,
          true,
          markReady,
          () => preloadingForIdRef.current !== nextTrack.id,
        );
        if (!attached && preloadedNextRef.current?.trackId === nextTrack.id) {
          preloadedNextRef.current = null;
          failedPreloadRef.current.set(nextTrack.id, Date.now());
          if (failedPreloadRef.current.size > 64) {
            const firstKey = failedPreloadRef.current.keys().next().value;
            if (firstKey !== undefined) failedPreloadRef.current.delete(firstKey);
          }
        }
      } else {
        detachHlsDeck(targetDeck);
        standbyEl.addEventListener("canplay", markReady, { once: true });
        standbyEl.addEventListener("loadeddata", markReady, { once: true });
        standbyEl.src = srcUrl;
        standbyEl.load();
        if (standbyEl.readyState >= 2) markReady();
      }
    } catch {
      failedPreloadRef.current.set(nextTrack.id, Date.now());
      if (failedPreloadRef.current.size > 64) {
        const firstKey = failedPreloadRef.current.keys().next().value;
        if (firstKey !== undefined) failedPreloadRef.current.delete(firstKey);
      }
      // Preload failure falls back safely to on-demand play at track end.
    } finally {
      if (preloadingForIdRef.current === nextTrack.id) {
        preloadingForIdRef.current = null;
      }
    }
  }

  function swapToPreloadedDeck(targetTrack: QueueEntry): boolean {
    const pre = preloadedNextRef.current;
    if (!pre || pre.crossfadeFailed || pre.trackId !== targetTrack.id) return false;
    const targetEl = getDeckEl(pre.deck);
    if (!targetEl || (!targetEl.src && !hlsDecksRef.current[pre.deck])) return false;

    const oldEl = getActiveAudio();
    const request = ++pendingPlayback.current;
    const intent = desktopPlayIntent.current;
    activeDeckRef.current = pre.deck;
    preloadedNextRef.current = null;
    preloadingForIdRef.current = null;
    recordedTrack.current = null;
    recorded30sTrack.current = null;
    heard.current = { last: 0, total: 0 };

    if (oldEl && oldEl !== targetEl && !oldEl.paused) {
      oldEl.pause();
      oldEl.currentTime = 0;
    }

    ensureWebAudio(pre.deck);
    const ctx = audioCtxRef.current;
    const incomingNode = pre.deck === "A" ? deckNodesRef.current.A : deckNodesRef.current.B;
    const outgoingNode = pre.deck === "A" ? deckNodesRef.current.B : deckNodesRef.current.A;
    if (ctx && incomingNode) {
      incomingNode.gain.gain.cancelScheduledValues(ctx.currentTime);
      incomingNode.gain.gain.setValueAtTime(1, ctx.currentTime);
    }
    if (ctx && outgoingNode) {
      outgoingNode.gain.gain.cancelScheduledValues(ctx.currentTime);
      outgoingNode.gain.gain.setValueAtTime(1, ctx.currentTime);
    }

    targetEl.volume = volume;
    const dur = Number.isFinite(targetEl.duration) ? targetEl.duration : targetTrack.duration;
    setCurrent({ ...targetTrack, url: pre.url });
    setDuration(dur);
    playbackTimeStore.setTime(0, dur);
    void ctx?.resume().catch(() => {});
    void targetEl.play().catch(() => {
      if (request === pendingPlayback.current && intent === desktopPlayIntent.current) {
        setPlaying(false);
        showNotice("Chưa phát được bài tiếp theo. Hãy bấm Phát để thử lại.");
      }
    });
    return true;
  }

  async function startSoftCrossfade(targetTrack: QueueEntry) {
    const pre = preloadedNextRef.current;
    if (!pre || pre.crossfadeFailed || pre.trackId !== targetTrack.id || crossfadingRef.current) return;
    const oldDeck = activeDeckRef.current;
    const oldEl = getDeckEl(oldDeck);
    const targetEl = getDeckEl(pre.deck);
    if (!oldEl || !targetEl || oldEl === targetEl || oldEl.paused || targetEl.readyState < 2) return;
    ensureWebAudio(oldDeck);
    ensureWebAudio(pre.deck);
    const ctx = audioCtxRef.current;
    const incoming = deckNodesRef.current[pre.deck]?.gain.gain;
    const outgoing = deckNodesRef.current[oldDeck]?.gain.gain;
    if (!ctx || !incoming || !outgoing) return; // ordinary end-of-track handoff

    const epoch = ++crossfadeEpoch.current;
    crossfadingRef.current = true;
    // Do not fade out the current song or move the queue until the browser
    // confirms that the standby deck actually started.
    incoming.cancelScheduledValues(ctx.currentTime);
    incoming.setValueAtTime(0, ctx.currentTime);
    targetEl.volume = volume;
    try {
      if (ctx.state === "suspended") await ctx.resume();
      if (epoch !== crossfadeEpoch.current) return;
      await targetEl.play();
    } catch {
      if (epoch === crossfadeEpoch.current) {
        pre.crossfadeFailed = true; // no retry loop on every timeupdate
        cancelCrossfade();
      }
      return;
    }
    // A cancelled promise may settle after the same element has been reused.
    // Never pause or reset a deck from an older attempt in that case.
    if (epoch !== crossfadeEpoch.current) return;
    const result = advanceNext(queueStateRef.current, "ended");
    if (pre !== preloadedNextRef.current || activeDeckRef.current !== oldDeck ||
        oldEl.paused || oldEl.ended || result.action !== "play" || result.track.id !== pre.trackId) {
      cancelCrossfade();
      return;
    }
    const remaining = (Number.isFinite(oldEl.duration) ? oldEl.duration : duration) - oldEl.currentTime;
    const fadeSec = Math.max(0.05, Math.min(CROSSFADE_DURATION_SEC, remaining));
    const now = ctx.currentTime;
    incoming.setValueAtTime(0, now);
    incoming.linearRampToValueAtTime(1, now + fadeSec);
    outgoing.cancelScheduledValues(now);
    outgoing.setValueAtTime(1, now);
    outgoing.linearRampToValueAtTime(0, now + fadeSec);

    flushPlayEvent(true); // capture the outgoing track's real counter before resetting it
    activeDeckRef.current = pre.deck;
    preloadedNextRef.current = null;
    preloadingForIdRef.current = null;
    recordedTrack.current = null;
    recorded30sTrack.current = null;
    heard.current = { last: targetEl.currentTime, total: 0 };
    const dur = Number.isFinite(targetEl.duration) ? targetEl.duration : result.track.duration;
    setCurrent({ ...result.track, url: pre.url });
    setDuration(dur);
    playbackTimeStore.setTime(targetEl.currentTime, dur);
    setPlaying(true);
    commitQueueState(result.state, false);

    crossfadeCleanupRef.current = setTimeout(() => {
      if (epoch !== crossfadeEpoch.current) return;
      crossfadeCleanupRef.current = null;
      oldEl.pause();
      oldEl.currentTime = 0;
      outgoing.cancelScheduledValues(ctx.currentTime);
      outgoing.setValueAtTime(1, ctx.currentTime);
      crossfadingRef.current = false;
    }, Math.round(fadeSec * 1000) + 60);
  }

  function handleEndOfCycleRadio(seed: Track) {
    if (!native || !resolvedTrack(seed)) {
      setPlaying(false);
      return;
    }
    const requestGeneration = pendingPlayback.current;
    const autoRadioGen = autoRadioGenRef.current;
    const isStale = () =>
      requestGeneration !== pendingPlayback.current ||
      autoRadioGen !== autoRadioGenRef.current ||
      !queueStateRef.current.autoRadio ||
      queueStateRef.current.repeatMode !== "off" ||
      playbackSourceRef.current === "youtube" ||
      currentTrackIdRef.current !== seed.id;
    const { excludeIds, excludeTitles } = collectExcludeIdsAndTitles(
      queueStateRef.current.playQueue,
      history,
    );
    void backend
      .radio(seed.id, {
        title: seed.title,
        artist: seed.artist,
        excludeIds,
        excludeTitles,
      })
      .then((related) => {
        if (isStale()) return;
        if (!related.length) {
          setPlaying(false);
          return;
        }
        const decorated = related.map(decorate);
        const cur = queueStateRef.current;
        const appended = appendRadioTracks(cur, decorated);
        const firstNew = appended.playQueue.find(
          (t) => !cur.playQueue.some((old) => old.id === t.id),
        );
        if (!firstNew) {
          setPlaying(false);
          return;
        }
        const newIdx = appended.playQueue.findIndex((t) => t.id === firstNew.id);
        const readyState = jumpToTrack(appended, newIdx);
        commitQueueState(readyState, false);
        choose(firstNew);
      })
      .catch(() => {
        if (!isStale()) setPlaying(false);
      });
  }

  function choose(
    track: Track,
    list?: Track[],
    options?: {
      radio?: boolean;
      keepRadioMode?: boolean;
      preserveQueueOrder?: boolean;
      previousAlreadyRecorded?: boolean;
    },
  ) {
    ytControls.current?.pause();
    playbackSourceRef.current = "music";
    setPlaybackSource("music");
    cancelCrossfade();
    preloadedNextRef.current = null;
    preloadingForIdRef.current = null;
    setYtPauseSignal((n) => n + 1);
    if (current.id !== track.id && !options?.previousAlreadyRecorded) {
      flushPlayEvent(false);
    }
    const request = ++pendingPlayback.current;
    recordedTrack.current = null;
    recorded30sTrack.current = null;
    heard.current = { last: 0, total: 0 };
    audio.current?.pause();
    standbyAudio.current?.pause();
    activeDeckRef.current = "A";
    setCurrent(track);
    playbackTimeStore.setTime(0, 0);
    setDuration(0);
    setPlaying(false);

    const cur = queueStateRef.current;
    const shouldStartRadio = Boolean(
      native &&
        resolvedTrack(track) &&
        (!android || !persistentLocal(track)) &&
        (options?.radio === true ||
          (options?.radio !== false && cur.autoRadio && Boolean(list && list.length === 1))),
    );

    let nextQueueState: PlaybackQueueState = cur;
    if (shouldStartRadio) {
      radioModeRef.current = true;
      nextQueueState = initQueue([track], track.id, {
        shuffle: cur.shuffle,
        repeatMode: cur.repeatMode,
        autoRadio: cur.autoRadio,
        discoveryMode: false,
      });
      commitQueueState(nextQueueState, false);
      populateRelatedRadio(track, [track.id], true);
    } else if (list) {
      radioModeRef.current = Boolean(options?.keepRadioMode);
      nextQueueState = initQueue(list, track.id, {
        shuffle: cur.shuffle,
        repeatMode: cur.repeatMode,
        autoRadio: cur.autoRadio,
        discoveryMode: false,
      });
      commitQueueState(nextQueueState, false);
    } else if (!options?.preserveQueueOrder) {
      const idxInPlay = cur.playQueue.findIndex((t) => t.id === track.id);
      if (idxInPlay >= 0) {
        nextQueueState = jumpToTrack(cur, idxInPlay);
      } else {
        nextQueueState = initQueue([track, ...cur.baseQueue], track.id, {
          shuffle: cur.shuffle,
          repeatMode: cur.repeatMode,
          autoRadio: cur.autoRadio,
          discoveryMode: false,
        });
      }
      commitQueueState(nextQueueState, false);
    }

    if (android) {
      const playlist = shouldStartRadio ? [track] : nextQueueState.playQueue;
      const sleepEpoch = androidSleepFence.capture();
      pendingNativeRadioSyncRef.current = null;
      nativeReady.current = "";
      nativeStarting.current = true;
      void enqueueNativePlaybackWrite(async () => {
        if (request !== pendingPlayback.current) return;
        try {
          await backend.startPlayer(playlist, track.id, false, { sleepEpoch, volume });
          if (request !== pendingPlayback.current) return;
          nativeReady.current = track.id;
          setCurrent({ ...track, url: "native:player" });
          if (pendingNativeRadioSyncRef.current === request) {
            pendingNativeRadioSyncRef.current = null;
            const latestQueue = queueStateRef.current.playQueue;
            if (latestQueue.length > playlist.length) {
              await backend.startPlayer(latestQueue, track.id, true);
              if (request !== pendingPlayback.current) return;
            }
          }
          await backend.player("options", {
            shuffle: false,
            repeat: nextQueueState.repeatMode === "one",
            repeatMode: nextQueueState.repeatMode,
            autoRadio: nextQueueState.autoRadio,
          });
          if (request !== pendingPlayback.current) return;
          await backend.player("volume", { volume });
          if (request !== pendingPlayback.current) return;
          await backend.player("equalizer", eqBands);
        } catch (e) { if (request === pendingPlayback.current) showNotice(backendMessage(e)); }
        finally { if (request === pendingPlayback.current) nativeStarting.current = false; }
      });
      return;
    }
    if (resolvedTrack(track)) {
      detachHlsDeck("A");
      if (audio.current?.hasAttribute("src")) {
        audio.current.removeAttribute("src");
        audio.current.load();
      }
      void playResolved(track, request, "A");
    } else if (track.url) {
      detachHlsDeck("A");
      ensureWebAudio("A");
      const player = audio.current;
      if (player) {
        player.removeAttribute("crossorigin");
        player.src = track.url;
        player.volume = volume;
        void audioCtxRef.current?.resume().catch(() => {});
        void player.play().catch(() => {
          if (request === pendingPlayback.current)
            showNotice("Không phát được file nhạc này.");
        });
      }
    } else {
      detachHlsDeck("A");
      if (audio.current?.hasAttribute("src")) {
        audio.current.removeAttribute("src");
        audio.current.load();
      }
      if (!online(track))
        showNotice("Đã chọn bài minh họa. Mở nhạc trên máy để thử trình phát.");
    }
  }

  async function playResolved(track: Track, request: number, deck: "A" | "B" = activeDeckRef.current) {
    const intent = ++desktopPlayIntent.current;
    const isStale = () =>
      request !== pendingPlayback.current || intent !== desktopPlayIntent.current;
    try {
      ensureWebAudio(deck);
      const resume = audioCtxRef.current?.resume();
      const src = await backend.playback(track.id);
      await resume;
      const player = getDeckEl(deck);
      if (isStale() || !player) return;
      setCurrent({ ...track, url: src });
      // Keep one owner of the media source. React must not rewrite src while play() waits.
      player.crossOrigin = "anonymous";
      const isHls = directSoundCloud(track) || src.includes(".m3u8");
      const attached = await attachAudioSource(
        player,
        src,
        deck,
        isHls,
        undefined,
        isStale,
      );
      if (!attached || isStale() || !player) return;
      player.volume = volume;
      await player.play();

      const nextPeek = peekNextTrack(queueStateRef.current);
      if (nextPeek) {
        void prepareStandbyDeck(nextPeek);
      }

      if (native && radioModeRef.current) {
        const idxInQueue = queueStateRef.current.playQueue.findIndex((x) => x.id === track.id);
        if (
          resolvedTrack(track) &&
          (queueStateRef.current.playQueue.length <= 2 ||
            (idxInQueue >= 0 && idxInQueue >= queueStateRef.current.playQueue.length - 2))
        ) {
          const { excludeIds, excludeTitles } = collectExcludeIdsAndTitles(
            queueStateRef.current.playQueue,
            history,
          );
          populateRelatedRadio(track, excludeIds, false, excludeTitles);
        }
      }
    } catch (error) {
      if (request === pendingPlayback.current) {
        setCurrent((current) =>
          current.id === track.id ? { ...current, url: undefined } : current,
        );
        if (getDeckEl(deck)?.error) return;
        showNotice(
          error instanceof DOMException
            ? directAudius(track)
              ? "Chưa phát được từ Audius. Hãy bấm Phát để thử lại."
              : directSoundCloud(track)
                ? "Chưa phát được từ SoundCloud. Hãy bấm Phát để thử lại."
                : online(track)
                  ? "Chưa phát được từ YouTube Music. Hãy bấm Phát để thử lại."
                  : "Chưa phát được file này. Hãy bấm Phát để thử lại."
            : backendMessage(error),
        );
      }
    }
  }

  async function openLocalPicker() {
    if (!native) {
      picker.current?.click();
      return;
    }
    try {
      const picked = await backend.pick();
      const files = (picked?.tracks ?? []).map(decorate);
      if (!files.length) return;
      applyLibrary(await backend.library());
      choose(files[0], files);
      navigate("local");
      if (picked.skippedCap > 0 || picked.failedCount > 0) {
        const parts = [`Đã thêm ${files.length} tệp âm thanh`];
        if (picked.skippedCap > 0) parts.push(`bỏ qua ${picked.skippedCap} tệp vượt giới hạn 100`);
        if (picked.failedCount > 0) parts.push(`${picked.failedCount} tệp không đọc được`);
        showNotice(`${parts.join(" · ")}.`);
      }
    } catch (error) {
      showNotice(backendMessage(error));
    }
  }

  function updatePlaybackTime(deck: "A" | "B" = activeDeckRef.current) {
    if (deck !== activeDeckRef.current) return;
    const activeEl = getDeckEl(deck);
    const next = activeEl?.currentTime ?? 0;
    playbackTimeStore.setPosition(next);
    const delta = next - heard.current.last;
    heard.current.last = next;
    if (delta > 0 && delta < 1.5 && !activeEl?.seeking)
      heard.current.total += delta;

    // Preload next deterministic track cleanly before track finishes
    const activeDur =
      activeEl && Number.isFinite(activeEl.duration) && activeEl.duration > 0
        ? activeEl.duration
        : duration;
    const remaining = activeDur > 0 ? activeDur - next : 999;
    const nextUp = peekNextTrack(queueStateRef.current);
    if (
      !android &&
      nextUp &&
      (remaining <= 18 || (activeDur > 0 && activeDur < 25 && next >= 0.08))
    ) {
      void prepareStandbyDeck(nextUp);
    }

    // Optional soft 3-second crossfade (default OFF)
    if (
      crossfadeEnabled &&
      !android &&
      !crossfadingRef.current &&
      !activeEl?.seeking &&
      queueStateRef.current.repeatMode !== "one" &&
      activeDur >= 10 &&
      remaining <= CROSSFADE_DURATION_SEC &&
      remaining > 0.25 &&
      nextUp &&
      preloadedNextRef.current?.trackId === nextUp.id
    ) {
      void startSoftCrossfade(nextUp);
    }

    if (
      !resolvedTrack(current) ||
      heard.current.total < 5 ||
      activeEl?.seeking
    )
      return;
    if (heard.current.total >= 30 && recorded30sTrack.current !== current.id) {
      recorded30sTrack.current = current.id;
      const shouldCountPlay = recordedTrack.current !== current.id;
      if (shouldCountPlay) recordedTrack.current = current.id;
      void backend
        .recordPlayEvent({
          track: current,
          id: current.id,
          listenedSec: Math.round(heard.current.total),
          durationSec: Math.round(duration || current.duration || 0),
          completed: false,
          earlySkip: false,
          hourBucket: new Date().getHours(),
          countPlay: shouldCountPlay,
        })
        .catch(() => {});
    }
    if (recordedTrack.current === current.id) return;
    recordedTrack.current = current.id;
    const revision = historyRevision.current;
    void backend
      .record(current.id)
      .then(async () => {
        const [historyIds, library] = await Promise.all([
          backend.history(),
          backend.library(),
        ]);
        if (historyRevision.current !== revision) return;
        setHistory(historyIds);
        setLibraryTracks(library.tracks.map(decorate));
      })
      .catch((error) => showNotice(backendMessage(error)));
  }

  async function exportBackup() {
    if (backupBusy.current) return;
    backupBusy.current = true;
    setExportingBackup(true);
    try {
      if (native) {
        // A dismissed picker resolves false; only an actual write deserves a success notice.
        if (await backend.saveBackup()) showNotice("Đã lưu bản sao lưu thư viện.");
        return;
      }
      const blob = new Blob([
        JSON.stringify({ version: 1, favorites, playlists, auraTheme, glassTuning }, null, 2),
      ], { type: "application/json" });
      if (blob.size > MAX_BACKUP_BYTES) {
        showNotice(backupSizeNotice);
        return;
      }
      const url = URL.createObjectURL(blob);
      try {
        const link = document.createElement("a");
        link.href = url;
        link.download = "dmusic-ui-backup-v1.json";
        link.click();
        showNotice("Đã yêu cầu tải bản sao lưu.");
      } finally {
        setTimeout(() => URL.revokeObjectURL(url), 2000);
      }
    } catch (error) {
      showNotice(backendMessage(error));
    } finally {
      backupBusy.current = false;
      setExportingBackup(false);
    }
  }

  async function importBackup(file: File) {
    // Reject oversized input before allocating a JS string or sending it over IPC.
    if (file.size > MAX_BACKUP_BYTES) {
      showNotice(backupSizeNotice);
      return;
    }
    try {
      const document = await file.text();
      const task = libraryWrites.current.then(async () =>
        applyLibrary(await backend.import(document)),
      );
      libraryWrites.current = task.catch(() => {});
      await task;
      showNotice("Đã gộp dữ liệu vào thư viện.");
    } catch (error) {
      showNotice(backendMessage(error));
    }
  }

  function skip(offset: number) {
    if (ytActive) { if (offset > 0) ytControls.current?.next(); else ytControls.current?.previous(); return; }
    if (android && nativeReady.current) {
      void backend
        .player(offset > 0 ? "next" : "previous")
        .catch((e) => showNotice(backendMessage(e)));
      return;
    }
    if (crossfadingRef.current) cancelCrossfade();
    const cur = queueStateRef.current;
    if (!cur.playQueue.length) return;
    if (offset < 0) {
      const activeEl = getActiveAudio();
      const now = Date.now();
      if (
        activeEl &&
        activeEl.currentTime > 3.5 &&
        now - lastPrevPressAt.current > 1200
      ) {
        lastPrevPressAt.current = now;
        activeEl.currentTime = 0;
        playbackTimeStore.setPosition(0);
        return;
      }
      lastPrevPressAt.current = now;
      const prevRes = stepPrevious(cur);
      if (prevRes.action === "repeat_current") {
        if (activeEl) {
          activeEl.currentTime = 0;
          void playCurrent();
        }
        return;
      }
      if (prevRes.action === "play") {
        commitQueueState(prevRes.state, false);
        choose(prevRes.track, undefined, { preserveQueueOrder: true });
      }
      return;
    }

    // Manual Next ALWAYS advances past Repeat One instead of trapping user.
    const nextRes = advanceNext(cur, "manual");
    if (nextRes.action === "play") {
      failedPreloadRef.current.delete(nextRes.track.id);
      // Both preloaded and on-demand manual skips have exactly one outgoing event.
      if (current.id !== nextRes.track.id) flushPlayEvent(false);
      commitQueueState(nextRes.state, false);
      if (!swapToPreloadedDeck(nextRes.track)) {
        choose(nextRes.track, undefined, { preserveQueueOrder: true, previousAlreadyRecorded: true });
      }
    } else if (nextRes.action === "request_radio") {
      handleEndOfCycleRadio(nextRes.seed);
    } else {
      pauseAudio();
      showNotice("Đã hết danh sách phát.");
    }
  }

  function handleTrackEnded(deck: "A" | "B") {
    if (deck !== activeDeckRef.current) return;
    if (crossfadingRef.current) cancelCrossfade();
    const activeEl = getDeckEl(deck);
    const cur = queueStateRef.current;
    const res = advanceNext(cur, "ended");
    if (res.action === "repeat_current") {
      if (activeEl) {
        activeEl.currentTime = 0;
        void playCurrent();
      }
      return;
    }
    flushPlayEvent(true);
    if (res.action === "play") {
      commitQueueState(res.state, false);
      if (!swapToPreloadedDeck(res.track)) {
        choose(res.track, undefined, { preserveQueueOrder: true, previousAlreadyRecorded: true });
      }
      return;
    }
    if (res.action === "request_radio") {
      handleEndOfCycleRadio(res.seed);
      return;
    }
    setPlaying(false);
  }

  deckHandlersRef.current = {
    onPlay: (deck) => {
      if (deck !== activeDeckRef.current) return;
      setYtPauseSignal((n) => n + 1);
      setPlaying(true);
    },
    onPause: (deck) => {
      if (deck !== activeDeckRef.current || crossfadingRef.current) return;
      setPlaying(false);
    },
    onTimeUpdate: (deck) => {
      updatePlaybackTime(deck);
    },
    onLoadedMetadata: (deck) => {
      if (deck !== activeDeckRef.current) return;
      const el = getDeckEl(deck);
      const dur = Number.isFinite(el?.duration) ? el!.duration : 0;
      setDuration(dur);
      playbackTimeStore.setTime(el?.currentTime ?? 0, dur);
      if (dur > 0 && dur < 25) {
        const nextUp = peekNextTrack(queueStateRef.current);
        if (nextUp) void prepareStandbyDeck(nextUp);
      }
    },
    onEnded: (deck) => {
      handleTrackEnded(deck);
    },
    onError: (deck) => {
      if (deck !== activeDeckRef.current) return;
      const el = getDeckEl(deck);
      if (!el?.hasAttribute("src") && !el?.src) return;
      setPlaying(false);
      if (resolvedTrack(current)) {
        setCurrent({ ...current, url: undefined });
        showNotice(
          directAudius(current)
            ? "Mất kết nối với Audius. Hãy bấm Phát để thử lại."
            : directSoundCloud(current)
              ? "Mất kết nối với SoundCloud. Hãy bấm Phát để thử lại."
              : online(current)
                ? "Mất kết nối luồng YouTube. Hãy bấm Phát để thử lại."
                : "Không đọc được file âm thanh. Hãy chọn file khác.",
        );
      } else {
        showNotice("Không đọc được file âm thanh. Hãy chọn file khác.");
      }
    },
  };

  function addFiles(files: FileList | null) {
    if (!files?.length) return;
    const next = Array.from(files)
      .filter(
        (f) =>
          f.type.startsWith("audio/") ||
          /\.(mp3|wav|ogg|m4a|flac|aac)$/i.test(f.name),
      )
      .map((f, i) => ({
        id: `local-${Date.now()}-${i}`,
        title: f.name.replace(/\.[^.]+$/, ""),
        artist: "Nhạc trên thiết bị",
        album: "Tệp cục bộ",
        duration: 0,
        image: art.night,
        accent: activeTheme.accent,
        mood: "Tệp cục bộ · Hi-Res",
        url: URL.createObjectURL(f),
      }));
    if (!next.length) {
      showNotice("Hãy chọn file âm thanh MP3, WAV, OGG, M4A hoặc FLAC.");
      return;
    }
    next.forEach((t) => objectUrls.current.add(t.url));
    setLocalTracks((prev) => [...prev, ...next]);
    choose(next[0], next);
    navigate("local");
    if (picker.current) picker.current.value = "";
  }

  function createPlaylist(e: React.FormEvent) {
    e.preventDefault();
    const name = newName.trim();
    if (!name) return;
    if (native) {
      void changeLibrary({ kind: "create", name }, (state) => {
        setNewName("");
        setCreating(false);
        setCollection(null);
        setQuery("");
        setPage("library");
        setSelectedPlaylist(state.playlists.at(-1)?.id ?? null);
      });
      return;
    }
    const item = { id: crypto.randomUUID(), name, ids: [] };
    setPlaylists((p) => [...p, item]);
    setNewName("");
    setCreating(false);
    setSelectedPlaylist(item.id);
    setCollection(null);
    setPage("library");
  }

  function getCollectionTracks(item: Collection): Promise<Track[]> {
    if (!native) return Promise.resolve(tracks);
    let pending = collectionCache.current.get(item.id);
    if (!pending) {
      pending = backend.search(item.title, "tracks").then(result => {
        if (!result.tracks.length) throw "not_found";
        return result.tracks.map(decorate);
      }).catch(error => { collectionCache.current.delete(item.id); throw error; });
      collectionCache.current.set(item.id, pending);
    }
    return pending;
  }
  function openCollection(item: Collection) {
    const request = ++collectionRequest.current;
    if (native) {
      setCollectionTracks([]); setCollectionLoading(true); setCollectionError("");
      void getCollectionTracks(item).then(list => { if (request === collectionRequest.current) setCollectionTracks(list); })
        .catch(error => { if (request === collectionRequest.current) setCollectionError(backendMessage(error)); })
        .finally(() => { if (request === collectionRequest.current) setCollectionLoading(false); });
    }
    setCollection(item);
    setSelectedPlaylist(null);
    setPage("home");
    setQuery("");
  }

  function addToPlaylist(id: string, track: Track) {
    if (native) {
      void changeLibrary({ kind: "add", playlist: id, track: track.id }, () =>
        showNotice("Đã thêm bài hát vào playlist."),
      );
      return;
    }
    setPlaylists((prev) =>
      prev.map((p) =>
        p.id === id
          ? { ...p, ids: Array.from(new Set([...p.ids, track.id])) }
          : p,
      ),
    );
    showNotice("Đã thêm bài hát vào playlist.");
  }

  async function saveCollection(item: Collection, unique: boolean) {
    if (unique && playlists.some((playlist) => playlist.name === item.title))
      return;
    if (native) {
      try {
        const list = await getCollectionTracks(item);
        await changeLibrary({ kind: "create", name: item.title, tracks: list.map(t => t.id) }, () => showNotice("Đã lưu bộ sưu tập vào thư viện."));
      } catch (error) { showNotice(backendMessage(error)); }
    } else {
      const ids = tracks.map((track) => track.id);
      setPlaylists((previous) => [
        ...previous,
        { id: crypto.randomUUID(), name: item.title, ids },
      ]);
      showNotice("Đã lưu bộ sưu tập vào thư viện.");
    }
  }

  function setSleepMinutes(minutes: number | null) {
    setSleepMinutesState(minutes);
    if (!android) setSleepRevision((revision) => revision + 1);
    if (android) {
      setSleepRemainingSec(minutes ? minutes * 60 : null);
      void backend
        .player("sleep", { seconds: (minutes ?? 0) * 60 })
        .catch((e) => showNotice(backendMessage(e)));
    }
    showNotice(
      minutes
        ? `Đã hẹn giờ tắt nhạc sau ${minutes} phút.`
        : "Đã tắt hẹn giờ tắt nhạc.",
    );
  }

  function selectEqPreset(presetId: EqPresetId) {
    const found = EQ_PRESETS.find((p) => p.id === presetId);
    if (!found) return;
    setEqPreset(presetId);
    setEqBands({ bass: found.bass, mid: found.mid, treble: found.treble });
    showNotice(`Đã chuyển EQ sang ${found.label}.`);
  }

  const activePlaylist = playlists.find((p) => p.id === selectedPlaylist);
  const matching = useMemo(() => {
    const trimmed = query.trim();
    if (!trimmed) return allTracks;
    const normQuery = normalize(trimmed);
    return normalizedTrackIndex
      .filter((entry) => entry.searchText.includes(normQuery))
      .map((entry) => entry.track);
  }, [allTracks, normalizedTrackIndex, query]);

  function updateQueue(next: QueueEntry[]) {
    const cur = queueStateRef.current;
    const currTrack = cur.playQueue[cur.currentIndex] ?? current;
    const baseQueue = next.filter((t) => !t.discovery?.suggested);
    const nextIdx = next.findIndex((t) => t.id === currTrack.id);
    commitQueueState(
      {
        ...cur,
        baseQueue,
        playQueue: next,
        currentIndex: nextIdx,
      },
      true,
    );
  }
  function openWidgetFullPlayer(tab: FullPlayerTab = "playing") {
    if (android && playbackSourceRef.current === "youtube") {
      if (tab === "lyrics") showNotice("Lời bài hát không khả dụng khi đang phát video YouTube.");
      else navigate("youtube");
      return;
    }
    setFullPlayerTab(tab);
    setFullPlayer(true);
  }
  nativeActions.current = {
    togglePlay,
    skip,
    toggleFavorite: () => {
      if (ytActive) {
        const ytTrack: Track = {
          id: ytPlayback.id,
          title: ytPlayback.title,
          artist: ytPlayback.artist,
          album: "YouTube",
          image: ytPlayback.image,
          duration: ytPlayback.duration || 0,
        };
        if (native) {
          const task = libraryWrites.current.then(async () => {
            const enabled = !favoritesRef.current.includes(ytTrack.id);
            const lib = await backend.ytToggleFavorite(ytTrack, enabled);
            applyLibrary(lib);
          });
          libraryWrites.current = task.catch((e) => {
            showNotice(backendMessage(e));
          });
        } else {
          const enabled = !favoritesRef.current.includes(ytTrack.id);
          setFavorites((prev) =>
            enabled
              ? prev.includes(ytTrack.id) ? prev : [...prev, ytTrack.id]
              : prev.filter((x) => x !== ytTrack.id),
          );
        }
        return;
      }
      if (current.id && current.id !== "idle") toggleFavorite(current.id);
    },
    seekTo,
    playTrackById: (target: string) => {
      const pool = [
        ...liveQueue.current,
        ...(homeRec?.shortcuts ?? []),
        ...(homeRec?.discover ?? []),
        ...allTracks,
      ];
      const pending = android
        ? (window as unknown as { __dmusicPendingWidgetTrack?: Track }).__dmusicPendingWidgetTrack
        : undefined;
      const found = pool.find((t) => t.id === target)
        ?? (pending?.id === target && resolvedTrack(pending) ? pending : undefined);
      if (found) {
        const savedQueue = android && !pool.some((t) => t.id === target)
          ? (window as unknown as { __dmusicPendingWidgetTracks?: Track[] }).__dmusicPendingWidgetTracks?.filter(resolvedTrack)
          : undefined;
        choose(decorate(found), savedQueue?.some((t) => t.id === target) ? savedQueue.map(decorate) : undefined);
      }
    },
    removeQueuedTrack: (id: string, index: number) => {
      const cur = queueStateRef.current;
      const latest = cur.playQueue;
      const activeId = android && nativeReady.current ? nativeReady.current : current.id;
      const activeIndex = latest.findIndex((track) => track.id === activeId);
      const target = index > activeIndex && latest[index]?.id === id
        ? index
        : latest.findIndex((track, at) => at > activeIndex && track.id === id);
      if (target >= 0) commitQueueState(removeAt(cur, target), true);
    },
    selectEqPreset,
    setSleepMinutes,
    playMix: playPersonalMix,
    playFavorites: playFavoritesList,
    playPlaylistById,
    openLyrics: () => openWidgetFullPlayer("lyrics"),
  };
  useEffect(() => {
    if (!current.id || current.id === "idle") {
      setLyricsData({ id: "", loading: false });
      return;
    }
    const cacheKey = `${current.id}:${lyricsRevision}`;
    const cached = lyricsCacheRef.current.get(cacheKey);
    if (cached) {
      setLyricsData({ id: current.id, loading: false, result: cached });
      return;
    }
    if (!native) {
      setLyricsData({
        id: current.id,
        loading: false,
        result: current.syncedLyrics
          ? {
              syncedLyrics: current.syncedLyrics,
              plainLyrics: "",
              source: "DMusic Sync",
            }
          : undefined,
      });
      return;
    }
    let cancelled = false;
    setLyricsData({ id: current.id, loading: true });
    void backend
      .lyrics(
        current.title,
        current.artist,
        Math.round(current.duration || duration || 0),
        current.id,
      )
      .then((result) => {
        if (cancelled) return;
        if (result.syncedLyrics || result.plainLyrics) {
          lyricsCacheRef.current.set(cacheKey, result);
        }
        setLyricsData({ id: current.id, loading: false, result });
      })
      .catch(() => {
        if (!cancelled) setLyricsData({ id: current.id, loading: false });
      });
    return () => {
      cancelled = true;
    };
  }, [current.id, current.title, current.artist, current.duration, lyricsRevision]);
  useEffect(() => {
    if (!android) return;
    const consumePending = (id?: string) => {
      const win = window as unknown as {
        __dmusicPendingWidgetTrackId?: string;
        __dmusicPendingWidgetTrack?: Track;
        __dmusicPendingWidgetTracks?: Track[];
        __dmusicPendingWidgetMix?: string;
        __dmusicPendingWidgetPlaylistId?: string;
        __dmusicWidgetPlayReady?: boolean;
      };
      if (win.__dmusicPendingWidgetMix === "mix") {
        win.__dmusicPendingWidgetMix = undefined;
        nativeActions.current.playMix();
      } else if (win.__dmusicPendingWidgetMix === "favorites") {
        win.__dmusicPendingWidgetMix = undefined;
        nativeActions.current.playFavorites();
      }
      if (win.__dmusicPendingWidgetPlaylistId) {
        const plId = win.__dmusicPendingWidgetPlaylistId;
        win.__dmusicPendingWidgetPlaylistId = undefined;
        nativeActions.current.playPlaylistById(plId);
      }
      const target = id || win.__dmusicPendingWidgetTrackId;
      if (!target) return;
      const pool = [
        ...liveQueue.current,
        ...(homeRec?.shortcuts ?? []),
        ...(homeRec?.discover ?? []),
        ...allTracks,
      ];
      if (pool.some((t) => t.id === target) || (win.__dmusicPendingWidgetTrack?.id === target && resolvedTrack(win.__dmusicPendingWidgetTrack))) {
        nativeActions.current.playTrackById(target);
        win.__dmusicPendingWidgetTrackId = undefined;
        win.__dmusicPendingWidgetTrack = undefined;
        win.__dmusicPendingWidgetTracks = undefined;
      }
    };
    const onWidgetPlay = (e: Event) => {
      const detail = (e as CustomEvent<string>).detail;
      if (typeof detail === "string" && detail) consumePending(detail);
    };
    const onWidgetMix = (e: Event) => {
      const detail = (e as CustomEvent<string>).detail;
      if (detail === "mix") nativeActions.current.playMix();
      else if (detail === "favorites") nativeActions.current.playFavorites();
    };
    const onWidgetPlaylist = (e: Event) => {
      const detail = (e as CustomEvent<string>).detail;
      if (typeof detail === "string" && detail) nativeActions.current.playPlaylistById(detail);
    };
    window.addEventListener("dmusic-widget-play-track", onWidgetPlay);
    window.addEventListener("dmusic-widget-play-mix", onWidgetMix);
    window.addEventListener("dmusic-widget-play-playlist", onWidgetPlaylist);
    const bridge = window as unknown as { __dmusicWidgetPlayReady?: boolean };
    bridge.__dmusicWidgetPlayReady = true;
    consumePending();
    return () => {
      bridge.__dmusicWidgetPlayReady = false;
      window.removeEventListener("dmusic-widget-play-track", onWidgetPlay);
      window.removeEventListener("dmusic-widget-play-mix", onWidgetMix);
      window.removeEventListener("dmusic-widget-play-playlist", onWidgetPlaylist);
    };
  }, [homeRec, allTracks]);
  useEffect(() => {
    if (!native || android) return;
    let disposed = false;
    const offAction = listen<string>("player-action", (e) => {
      if (disposed) return;
      if (e.payload === "toggle") nativeActions.current.togglePlay();
      if (e.payload === "previous") nativeActions.current.skip(-1);
      if (e.payload === "next") nativeActions.current.skip(1);
      if (e.payload === "favorite") nativeActions.current.toggleFavorite();
      if (e.payload === "play_mix") nativeActions.current.playMix();
      if (e.payload === "play_favorites") nativeActions.current.playFavorites();
      if (e.payload === "open_lyrics") nativeActions.current.openLyrics();
    });
    const offSeek = listen<number>("player-seek", (e) => {
      if (disposed) return;
      if (typeof e.payload === "number" && Number.isFinite(e.payload)) {
        nativeActions.current.seekTo(e.payload);
      }
    });
    const offPlayTrack = listen<string>("player-play-track", (e) => {
      if (disposed || typeof e.payload !== "string") return;
      nativeActions.current.playTrackById(e.payload);
    });
    const offRemoveTrack = listen<{ id: string; index: number }>("player-remove-track", (e) => {
      if (disposed || !e.payload?.id) return;
      nativeActions.current.removeQueuedTrack(e.payload.id, e.payload.index ?? 0);
    });
    const offSetEq = listen<EqPresetId>("player-set-eq", (e) => {
      if (disposed || typeof e.payload !== "string") return;
      nativeActions.current.selectEqPreset(e.payload);
    });
    const offSetSleep = listen<number | null>("player-set-sleep", (e) => {
      if (disposed) return;
      nativeActions.current.setSleepMinutes(e.payload ?? null);
    });
    const offPlayPlaylist = listen<string>("player-play-playlist", (e) => {
      if (disposed || typeof e.payload !== "string") return;
      nativeActions.current.playPlaylistById(e.payload);
    });
    return () => {
      disposed = true;
      void offAction.then((f) => f());
      void offSeek.then((f) => f());
      void offPlayTrack.then((f) => f());
      void offRemoveTrack.then((f) => f());
      void offSetEq.then((f) => f());
      void offSetSleep.then((f) => f());
      void offPlayPlaylist.then((f) => f());
    };
  }, []);
  const widgetQuickPicks = useMemo(() => {
    const pool = [
      ...queue,
      ...(homeRec?.shortcuts ?? []),
      ...(homeRec?.discover ?? []),
      ...allTracks,
    ];
    const seen = new Set<string>();
    const out: Array<{ id: string; title: string; artist: string; image: string }> = [];
    for (const raw of pool) {
      if (!raw || raw.id === "idle" || raw.id === current.id || seen.has(raw.id)) continue;
      seen.add(raw.id);
      out.push({
        id: raw.id,
        title: raw.title,
        artist: raw.artist,
        image: raw.image || "/dmusic-icon.png",
      });
      if (out.length >= 5) break;
    }
    return out;
  }, [queue, homeRec, allTracks, current.id]);
  const widgetQueuePayload = useMemo(() => {
    const idx = queue.findIndex((t) => t.id === current.id);
    return queue
      .slice(Math.max(0, idx + 1), Math.max(0, idx + 1) + 6)
      .map((t) => ({
        id: t.id,
        title: t.title,
        artist: t.artist,
        image: t.image || "/dmusic-icon.png",
        duration: t.duration,
      }));
  }, [queue, current.id]);
  const widgetPlaylistsPayload = useMemo(
    () => playlists.slice(0, 4).map((p) => ({ id: p.id, name: p.name, count: p.ids.length })),
    [playlists],
  );
  useEffect(() => {
    if (!android || !preferencesReady) return;
    void backend
      .syncAndroidWidgetConfig({
        appearance: widgetAppearance,
        eqPreset,
        sleepMinutes: sleepMinutes ?? 0,
        favoritesCount: favorites.length,
        playlists: widgetPlaylistsPayload,
      })
      .catch(() => {});
  }, [preferencesReady, widgetAppearance, eqPreset, sleepMinutes, favorites.length, widgetPlaylistsPayload]);
  useEffect(() => {
    // Keep the snapshot current even before the widget window is opened.
    // Pin notifications may arrive while the main WebView is starting or suspended.
    if (!native || android) return;
    let lastSentAt = 0;
    let disposed = false;
    const throttleMs = pinnedWidgets.includes("lyrics") ? 300 : 950;
    const push = (pos: number, dur: number) => {
      if (disposed) return;
      const media = ytActive ? ytPlayback : current;
      lastSentAt = Date.now();
      void invoke("publish_widget_state", {
        state: {
          id: media.id,
          title: media.title,
          artist: media.artist,
          image: media.image,
          playing: ytActive ? ytPlayback.playing : playing,
          position: pos,
          duration: dur,
          liked: ytActive ? favoritesSet.has(ytPlayback.id) : liked,
          accent: trackAccent,
          quickPicks: widgetQuickPicks,
          queue: widgetQueuePayload,
          eqPreset,
          sleepMinutes,
          sleepRemainingSec,
          syncedLyrics: ytActive ? "" : lyricsData.result?.syncedLyrics || current.syncedLyrics || "",
          plainLyrics: ytActive ? "" : lyricsData.result?.plainLyrics || "",
          lyricsHint: current.lyricsHint,
          playlists: widgetPlaylistsPayload,
          favoritesCount: favorites.length,
          appearance: widgetAppearance,
          glassTuning,
        },
      }).catch(() => {});
    };
    const sourceTime = ytActive ? youtubeTimeStore : playbackTimeStore;
    const snap = sourceTime.getSnapshot();
    push(snap.position, ytActive ? snap.duration : duration || snap.duration);
    if (!systemWidgetPinned && pinnedWidgets.length === 0) return;
    const unsub = sourceTime.subscribe(() => {
      const next = sourceTime.getSnapshot();
      const now = Date.now();
      if (now - lastSentAt >= throttleMs) {
        push(next.position, ytActive ? next.duration : duration || next.duration);
      }
    });
    return () => {
      disposed = true;
      unsub();
    };
  }, [
    systemWidgetPinned,
    ytActive,
    ytPlayback,
    pinnedWidgets,
    current,
    playing,
    duration,
    liked,
    trackAccent,
    widgetQuickPicks,
    widgetQueuePayload,
    eqPreset,
    sleepMinutes,
    sleepRemainingSec,
    lyricsData,
    widgetPlaylistsPayload,
    favorites.length,
    widgetAppearance,
    glassTuning,
  ]);
  useEffect(() => {
    if (!openTrackMenu) return;
    const onPointerDown = (e: PointerEvent) => {
      if (!(e.target instanceof Element) || !e.target.closest(".track-menu")) {
        setOpenTrackMenu(null);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpenTrackMenu(null);
    };
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [openTrackMenu]);
  useEffect(() => {
    if (!android) return;
    const syncInsets = () => {
      void backend
        .systemInsets()
        .then(({ top, bottom }) => {
          const safeTop = Number.isFinite(top) && top > 0 ? Math.round(top) : 0;
          const safeBottom = Number.isFinite(bottom) && bottom > 0 ? Math.round(bottom) : 0;
          document.documentElement.style.setProperty("--app-safe-top", `${safeTop}px`);
          document.documentElement.style.setProperty("--app-safe-bottom", `${safeBottom}px`);
        })
        .catch(() => {});
    };
    syncInsets();
    const timer = window.setTimeout(syncInsets, 300);
    window.addEventListener("resize", syncInsets);
    window.addEventListener("orientationchange", syncInsets);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener("resize", syncInsets);
      window.removeEventListener("orientationchange", syncInsets);
    };
  }, []);
  useEffect(() => {
    if (!android) return;
    void backend.player("volume", { volume }).catch(() => {});
  }, [volume]);
  useEffect(() => {
    if (!android) return;
    void backend
      .player("options", {
        shuffle: false,
        repeat: repeatMode === "one",
        repeatMode,
        autoRadio,
      })
      .catch(() => {});
  }, [repeatMode, autoRadio]);
  useEffect(() => {
    if (!android) return;
    void backend.player("equalizer", eqBands).catch(() => {});
  }, [eqBands]);
  useEffect(() => {
    if (!android) return;
    let disposed = false;
    let timer: ReturnType<typeof setTimeout>;
    const applyState = (state: Awaited<ReturnType<typeof backend.player>>) => {
      if (disposed) return;
      const videoId = state.source === "youtube-video" ? state.id : "";
      const videoLive = state.source === "youtube-video" ? Boolean(state.live) : false;
      setNativeVideoId(previous => previous === videoId ? previous : videoId);
      setNativeVideoLive(previous => previous === videoLive ? previous : videoLive);
      const nextSleep = state.sleepRemaining > 0 ? state.sleepRemaining : null;
      setSleepRemainingSec(prev => prev === nextSleep ? prev : nextSleep);
      // Only the service's actual timer callback advances the epoch. Canceling,
      // rescheduling, or seeing <1 second left must not cancel a playback intent.
      const epoch = state.sleepEpoch ?? 0;
      const previousSleep = nativeSleepState.current;
      nativeSleepState.current = { epoch, armed: nextSleep !== null };
      if (previousSleep?.armed && nextSleep === null) setSleepMinutesState(null);
      if (previousSleep && previousSleep.epoch !== epoch) {
        pendingPlayback.current++;
        nativeStarting.current = false;
        autoRadioGenRef.current++;
        if (nextSleep === null) setSleepMinutesState(null);
      }
      const controlledVideo = state.source === "youtube-video" && ytControls.current !== null;
      if (state.id && !nativeStarting.current && !controlledVideo) {
        nativeReady.current = state.id;
        const idxInPlay = queueStateRef.current.playQueue.findIndex((t) => t.id === state.id);
        if (idxInPlay >= 0 && idxInPlay !== queueStateRef.current.currentIndex) {
          commitQueueState({ ...queueStateRef.current, currentIndex: idxInPlay }, false);
        }
        setCurrent(prev => prev.id === state.id ? (prev.url === "native:player" ? prev : { ...prev, url: "native:player" }) : { ...(liveQueue.current.find(t => t.id === state.id) ?? { id: state.id, title: state.title, artist: state.artist, image: state.image || "", duration: state.duration, album: state.source === "youtube-video" ? "YouTube" : "" }), url: "native:player" });
        setPlaying(prev => prev === state.playing ? prev : state.playing);
        if (state.cycleEnded && lastAndroidCycleEndId.current !== state.id) {
          lastAndroidCycleEndId.current = state.id;
          if (queueStateRef.current.repeatMode === "off" && queueStateRef.current.autoRadio) {
            const seed = liveQueue.current.find((t) => t.id === state.id) ?? current;
            if (resolvedTrack(seed)) {
              handleEndOfCycleRadio(seed);
            }
          }
        } else if (!state.cycleEnded) {
          lastAndroidCycleEndId.current = null;
          if (
            radioModeRef.current &&
            idxInPlay >= 0 &&
            idxInPlay >= queueStateRef.current.playQueue.length - 2
          ) {
            const activeTrack = queueStateRef.current.playQueue[idxInPlay];
            if (activeTrack && resolvedTrack(activeTrack)) {
              populateRelatedRadio(
                activeTrack,
                queueStateRef.current.playQueue.map((x) => x.id),
              );
            }
          }
        }
        if (state.eqPreset && EQ_PRESETS.some((p) => p.id === state.eqPreset)) {
          const pId = state.eqPreset;
          setEqPreset((prev) => (prev === pId ? prev : pId));
        }
        playbackTimeStore.setTime(state.position, state.duration);
        setDuration(prev => Math.abs(prev - state.duration) < 0.5 ? prev : state.duration);
        if (state.position >= 5 && recordedTrack.current !== state.id) {
          recordedTrack.current = state.id;
          const revision = historyRevision.current;
          void backend.record(state.id).then(() => backend.history()).then((ids) => {
            if (historyRevision.current === revision) setHistory(ids);
          }).catch(() => {});
        }
      }
      if (state.error && state.error !== nativeError.current) { nativeError.current = state.error; showNotice(`Không phát được nguồn nhạc (${state.error}). Hãy thử lại hoặc chọn bài khác.`); }
      if (!state.error) nativeError.current = "";
    };
    const onSharedState = (ev: Event) => {
      const detail = (ev as CustomEvent<Awaited<ReturnType<typeof backend.player>>>).detail;
      if (detail) applyState(detail);
    };
    window.addEventListener("dmusic-native-state-sync", onSharedState);
    async function poll() {
      const ytOwnsPoll = ytControls.current !== null && !nativeStarting.current;
      if (!ytOwnsPoll) {
        try {
          applyState(await backend.player("state"));
        } catch { /* The service may be starting. Retry while the UI is mounted. */ }
      }
      if (!disposed) timer = setTimeout(poll, ytOwnsPoll ? 2500 : 750);
    }
    void poll();
    return () => {
      disposed = true;
      clearTimeout(timer);
      window.removeEventListener("dmusic-native-state-sync", onSharedState);
    };
  }, []);
  useEffect(() => {
    if (android || !("mediaSession" in navigator)) return;
    const media = ytActive ? ytPlayback : current;
    navigator.mediaSession.metadata = new MediaMetadata({ title: media.title, artist: media.artist, album: ytActive ? "YouTube" : current.album, artwork: media.image ? [{ src: media.image }] : [] });
    navigator.mediaSession.playbackState = (ytActive ? ytPlayback.playing : playing) ? "playing" : "paused";
    navigator.mediaSession.setActionHandler("play", () => { void playCurrent(); });
    navigator.mediaSession.setActionHandler("pause", () => { if (ytActive) ytControls.current?.pause(); else pauseAudio(); });
    navigator.mediaSession.setActionHandler("previoustrack", () => skip(-1));
    navigator.mediaSession.setActionHandler("nexttrack", () => skip(1));
    navigator.mediaSession.setActionHandler("seekto", e => { if (e.seekTime !== undefined) seekTo(e.seekTime); });
    return () => { for (const action of ["play", "pause", "previoustrack", "nexttrack", "seekto"] as MediaSessionAction[]) navigator.mediaSession.setActionHandler(action, null); };
  }, [current, playing, queue, shuffle, ytActive, ytPlayback]);

  const widgetYouTube = android && ytActive;
  const widgetProps = {
    youtube: widgetYouTube,
    current: widgetYouTube ? { ...ytPlayback, album: "YouTube" } : current,
    queue: widgetYouTube ? [] : queue,
    quickPicks: widgetYouTube ? [] : widgetQuickPicks,
    playlists: widgetPlaylistsPayload,
    playing: widgetYouTube ? ytPlayback.playing : playing,
    duration: widgetYouTube ? ytPlayback.duration : duration,
    liked: widgetYouTube ? favoritesSet.has(ytPlayback.id) : liked,
    favoritesCount: favorites.length,
    analyser,
    reduced: effectiveReducedMotion,
    eqPreset,
    eqBands,
    sleepMinutes,
    sleepRemainingSec,
    auraTheme,
    customAuraColor,
    glassTuning,
    widgetAppearance,
    syncedLyrics: widgetYouTube ? "" : lyricsData.result?.syncedLyrics || current.syncedLyrics || "",
    plainLyrics: widgetYouTube ? "" : lyricsData.result?.plainLyrics || "",
    isAndroid: android,
    systemWidgetPinned,
    pinnedWidgets,
    lockedWidgets,
    onTogglePlay: togglePlay,
    onSkip: skip,
    onSeek: seekTo,
    onToggleFavorite: toggleFavorite,
    onChooseTrack: (t: Track) => choose(t),
    onPlayTrackById: (id: string) => nativeActions.current.playTrackById(id),
    onRemoveQueuedTrack: (id: string, index: number) =>
      nativeActions.current.removeQueuedTrack(id, index),
    onOpenCollection: openCollection,
    onSelectEqPreset: selectEqPreset,
    onSetSleepMinutes: setSleepMinutes,
    onUpdateGlassTuning: setGlassTuning,
    onUpdateWidgetAppearance: setWidgetAppearance,
    onPinSystemWidget: pinSystemWidget,
    onUnpinSystemWidget: unpinSystemWidget,
    onToggleWidgetLock: toggleWidgetLock,
    onApplyWidgetPack: applyWidgetPack,
    onPlayMix: playPersonalMix,
    onPlayFavorites: playFavoritesList,
    onPlayPlaylist: playPlaylistById,
    onOpenWidgetStudio: () => navigate("widgets"),
    onOpenFullPlayer: openWidgetFullPlayer,
  };

  const rightQueueScrollRef = useRef<HTMLDivElement>(null);
  const [rightQueueViewport, setRightQueueViewport] = useState({ scrollTop: 0, height: 520 });
  useEffect(() => {
    if (!rightOpen || rightTab !== "queue") return;
    const el = rightQueueScrollRef.current;
    if (!el) return;
    let rafId = 0;
    const sync = () => {
      rafId = 0;
      const nextTop = el.scrollTop;
      const nextH = Math.max(200, el.clientHeight || 520);
      setRightQueueViewport((prev) =>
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
  }, [rightOpen, rightTab, queue.length]);
  const rightQueueRange = computeVirtualRange(
    queue.length,
    rightQueueViewport.scrollTop,
    rightQueueViewport.height,
    58,
    8,
  );

  function trackRows(list: Track[], options?: { radioOnSelect?: boolean }) {
    const startRadio = Boolean(options?.radioOnSelect);
    return list.length ? (
      <VirtualizedTrackTable
        itemCount={list.length}
        itemHeight={64}
        overscan={10}
        heading={
          <div className="table-heading">
            <span>#</span>
            <span>Tiêu đề</span>
            <span className="album-column">Album</span>
            <span />
            <Clock3 size={15} />
            <span />
          </div>
        }
        renderRow={(i) => {
          const track = list[i];
          const menuKey = `${track.id}-${i}`;
          return (
          <div
            className={`track-row ${track.id === current.id ? "current-track" : ""}`}
            key={menuKey}
            data-track-index={i}
          >
            <button
              type="button"
              className="row-index"
              aria-label={`${resolvedTrack(track) ? "Phát" : "Chọn"} ${track.title}`}
              onClick={() => choose(track, startRadio ? undefined : list, startRadio ? { radio: true } : undefined)}
            >
              {track.id === current.id ? (
                <AudioLines size={17} />
              ) : (
                <>
                  <span>{i + 1}</span>
                  <Play className="hover-play" size={16} />
                </>
              )}
            </button>
            <button
              type="button"
              className="track-title"
              onClick={() => choose(track, startRadio ? undefined : list, startRadio ? { radio: true } : undefined)}
            >
              <Artwork src={track.image} loading="lazy" />
              <span>
                <strong>{track.title}</strong>
                <small>
                  {track.artist}
                  {track.id.startsWith("yt:")
                    ? " · YouTube"
                    : online(track)
                      ? " · YouTube Music"
                      : directSoundCloud(track)
                        ? " · SoundCloud"
                        : directAudius(track)
                          ? " · Audius"
                          : ""}
                </small>
              </span>
            </button>
            <span className="album-column">{track.album}</span>
            <IconButton
              label={
                favoritesSet.has(track.id)
                  ? `Bỏ yêu thích ${track.title}`
                  : `Yêu thích ${track.title}`
              }
              active={favoritesSet.has(track.id)}
              onClick={() => toggleFavorite(track.id)}
            >
              <Heart
                size={16}
                fill={favoritesSet.has(track.id) ? "currentColor" : "none"}
              />
            </IconButton>
            <span className="track-time">
              {track.duration ? time(track.duration) : "—"}
            </span>
            <div className="track-menu">
              <button
                type="button"
                className="icon-button track-more-trigger"
                aria-label={`Tùy chọn ${track.title}`}
                aria-expanded={openTrackMenu === track.id}
                onClick={(e) => {
                  e.stopPropagation();
                  setOpenTrackMenu((prev) => (prev === track.id ? null : track.id));
                }}
              >
                <Ellipsis size={18} />
              </button>
              {openTrackMenu === track.id && (
                <div
                  className="track-popover-menu css-glass-widget"
                  role="dialog"
                  aria-label={`Menu ${track.title}`}
                  onClick={(e) => e.stopPropagation()}
                >
                  <div className="track-popover-title">{track.title}</div>
                  <div className="popover-action-list">
                    {native && resolvedTrack(track) && (
                      <button
                        type="button"
                        className="popover-action-btn"
                        onClick={() => {
                          setOpenTrackMenu(null);
                          choose(track, undefined, { radio: true });
                          showNotice("Đang tạo Radio các bài hát liên quan...");
                        }}
                      >
                        <Radio size={15} /> Phát Radio liên quan
                      </button>
                    )}
                    {online(track) && (
                      <button
                        type="button"
                        className="popover-action-btn"
                        onClick={() => {
                          setOpenTrackMenu(null);
                          void backend
                            .open(track.id)
                            .catch((error) => showNotice(backendMessage(error)));
                        }}
                      >
                        <Play size={15} /> Mở YouTube Music
                      </button>
                    )}
                    <button
                      type="button"
                      className="popover-action-btn"
                      onClick={() => {
                        setOpenTrackMenu(null);
                        const nextQ = appendManualTrack(queueStateRef.current, track);
                        if (nextQ === queueStateRef.current) {
                          showNotice("Bài hát đã có trong hàng đợi.");
                        } else {
                          commitQueueState(nextQ, true);
                          showNotice("Đã thêm vào hàng đợi.");
                        }
                      }}
                    >
                      <ListMusic size={15} /> Thêm vào hàng đợi
                    </button>
                    {playlists.map((p) => (
                      <button
                        key={p.id}
                        type="button"
                        className="popover-action-btn"
                        onClick={() => {
                          setOpenTrackMenu(null);
                          addToPlaylist(p.id, track);
                        }}
                      >
                        <Plus size={15} />
                        <span>Thêm vào {p.name}</span>
                      </button>
                    ))}
                    {native &&
                      activePlaylist &&
                      ([-1, 1] as const).map((offset) => (
                        <button
                          key={offset}
                          type="button"
                          className="popover-action-btn"
                          onClick={() => {
                            setOpenTrackMenu(null);
                            void changeLibrary({
                              kind: "move",
                              playlist: activePlaylist.id,
                              track: track.id,
                              offset,
                            });
                          }}
                        >
                          {offset === -1
                            ? "Đưa lên một vị trí"
                            : "Đưa xuống một vị trí"}
                        </button>
                      ))}
                    {activePlaylist && (
                      <button
                        type="button"
                        className="popover-action-btn is-danger"
                        onClick={() => {
                          setOpenTrackMenu(null);
                          if (native) {
                            void changeLibrary({
                              kind: "remove",
                              playlist: activePlaylist.id,
                              track: track.id,
                            });
                            return;
                          }
                          setPlaylists((prev) =>
                            prev.map((p) =>
                              p.id === activePlaylist.id
                                ? {
                                    ...p,
                                    ids: p.ids.filter((id) => id !== track.id),
                                  }
                                : p,
                            ),
                          );
                        }}
                      >
                        <X size={15} /> Xóa khỏi playlist
                      </button>
                    )}
                  </div>
                </div>
              )}
            </div>
          </div>
          );
        }}
      />
    ) : (
      <div className="empty-state">
        <Music2 size={36} />
        <h2>
          {query ? "Chưa tìm thấy bài hát" : "Một khoảng trống cho âm nhạc"}
        </h2>
        <p>
          {query
            ? "Thử tên bài hát hoặc nghệ sĩ khác trong bộ dữ liệu mẫu."
            : "Thêm bài hát yêu thích để tạo nên không gian của bạn."}
        </p>
        <button
          type="button"
          className="text-action"
          onClick={() => navigate("home")}
        >
          Khám phá âm nhạc <ArrowRight size={16} />
        </button>
      </div>
    );
  }

  function renderContent() {
    const trimmedQuery = query.trim();
    if (trimmedQuery && isSoundCloudUrl(trimmedQuery)) {
      return (
        <>
          <div className="page-title">
            <h1>Mở liên kết SoundCloud</h1>
            <p>Phát trực tiếp bài hát hoặc mở playlist từ đường dẫn bạn dán</p>
          </div>
          <SoundCloudLinkCard
            url={trimmedQuery}
            onPlayTrack={(track, list) => choose(track, list)}
            onOpenPlaylist={openSoundCloudPlaylist}
            onRegisterRefresh={registerScLinkRefresh}
          />
        </>
      );
    }
    if (native && trimmedQuery) {
      const savedMatches = matching.filter((track) => !track.id.startsWith("demo-"));
      return (
        <>
          <div className="search-tabs-wrap">
            <GlassTabs
              aria-label="Nguồn nhạc"
              className="content-tabs"
              highlightClassName="bg-[#f3eef1]"
              value={searchSource}
              onValueChange={setSearchSource}
              options={[
                { value: "all", label: "Tất cả" },
                { value: "youtube", label: "YouTube Music & YT" },
                { value: "soundcloud", label: "SoundCloud" },
                { value: "audius", label: "Audius" },
              ]}
            />
          </div>
          {searchSource === "audius" ? (
            <>
              <div className="page-title">
                <h1>Kết quả tìm kiếm</h1>
                <p>{trimmedQuery}</p>
              </div>
              <AudiusCatalog
                query={trimmedQuery}
                renderTracks={trackRows}
                onRegisterRefresh={registerAudiusRefresh}
              />
              {savedMatches.length > 0 && (
                <section className="catalog-section">
                  <div className="section-heading"><h2>Trong thư viện của bạn</h2></div>
                  {trackRows(savedMatches)}
                </section>
              )}
            </>
          ) : searchSource === "soundcloud" ? (
            <>
              <div className="page-title">
                <h1>Kết quả tìm kiếm</h1>
                <p>{trimmedQuery}</p>
              </div>
              <SoundCloudCatalog
                query={trimmedQuery}
                renderTracks={trackRows}
                onOpenPlaylist={openSoundCloudPlaylist}
                onRegisterRefresh={registerScSearchRefresh}
              />
              {savedMatches.length > 0 && (
                <section className="catalog-section">
                  <div className="section-heading"><h2>Trong thư viện của bạn</h2></div>
                  {trackRows(savedMatches)}
                </section>
              )}
            </>
          ) : searchSource === "all" ? (
            <>
              <OnlineCatalog
                query={query}
                enabled={providerEnabled}
                local={savedMatches}
                renderTracks={trackRows}
                onRegisterRefresh={registerOnlineSearchRefresh}
              />
              <SoundCloudCatalog
                query={trimmedQuery}
                compact
                renderTracks={trackRows}
                onOpenPlaylist={openSoundCloudPlaylist}
                onRegisterRefresh={registerScSearchRefresh}
              />
            </>
          ) : (
            <OnlineCatalog
              query={query}
              enabled={providerEnabled}
              local={savedMatches}
              renderTracks={trackRows}
              onRegisterRefresh={registerOnlineSearchRefresh}
            />
          )}
        </>
      );
    }
    if (query.trim()) {
      return (
        <>
          <div className="page-title">
            <h1>Kết quả tìm kiếm</h1>
            <p>{matching.length} bài hát trong bản xem trước</p>
          </div>
          {trackRows(matching)}
        </>
      );
    }
    if (page === "search") {
      return (
        <DiscoverView
          enabled={providerEnabled}
          ready={discoverReady}
          artists={discoverArtists}
          filter={discoverFilter}
          homeRec={homeRec}
          homeRecResetKey={homeRecResetKey}
          libraryTracks={libraryTracks}
          history={history}
          favorites={favorites}
          onHomeRec={acceptDiscoverRecommendations}
          onFilter={setDiscoverFilter}
          onOpenSettings={() => navigate("settings")}
          onScrollToTop={scrollToTop}
          onRegisterRefresh={registerDiscoverRefresh}
          onPlay={(list) => { if (list[0]) choose(list[0], list, { radio: false }); }}
          onSave={async (name, list) => {
            await changeLibrary(
              { kind: "create", name, tracks: list.map((track) => track.id) },
              () => showNotice("Đã lưu vào thư viện dưới dạng playlist."),
            );
          }}
          renderTracks={trackRows}
        />
      );
    }

    if (page === "widgets") {
      return <WidgetStudioPage {...widgetProps} />;
    }

    if (page === "youtube") {
      return null;
    }

    if (page === "soundcloud") {
      return (
        <SoundCloudView
          renderTracks={trackRows}
          onPlayTrack={(track, list) => choose(track, list)}
          onPlayPlaylist={(list) => list[0] && choose(list[0], list, { radio: false })}
          initialPlaylist={pendingScPlaylist}
          onClearInitialPlaylist={() => setPendingScPlaylist(null)}
          onRegisterRefresh={registerScRefresh}
        />
      );
    }

    if (page === "settings") {
      return (
        <>
          <div className="page-title">
            <h1>Cài đặt</h1>
            <p>
              Không gian âm nhạc & quang học Liquid Glass, theo cách của bạn.
            </p>
          </div>

          {native && !android && (
            <div className="settings-group">
              <h2>Chạy nền & Đóng cửa sổ</h2>
              <p>Chọn hành động mặc định khi bạn bấm nút đóng (×) trên cửa sổ DMusic. Mở lại hoặc thoát ứng dụng từ biểu tượng DMusic dưới khay hệ thống.</p>
              <div className="close-behavior-row" role="radiogroup" aria-label="Hành động khi đóng cửa sổ">
                {(
                  [
                    { value: "ask", label: "Hỏi mỗi lần" },
                    { value: "tray", label: "Thu nhỏ vào khay" },
                    { value: "exit", label: "Thoát ứng dụng" },
                  ] as const
                ).map((opt) => (
                  <button
                    key={opt.value}
                    type="button"
                    role="radio"
                    aria-checked={closeBehavior === opt.value}
                    className={`widget-chip ${closeBehavior === opt.value ? "is-active" : ""}`}
                    onClick={() => {
                      setCloseBehavior(opt.value);
                      void backend
                        .setCloseBehavior(opt.value)
                        .then(() => {
                          showNotice(
                            opt.value === "ask"
                              ? "Sẽ hỏi khi đóng cửa sổ."
                              : opt.value === "tray"
                                ? "Mặc định thu nhỏ vào khay hệ thống."
                                : "Mặc định thoát hẳn ứng dụng.",
                          );
                        })
                        .catch((e) => showNotice(backendMessage(e)));
                    }}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
              <GlassButton onClick={() => void backend.hideMainWindow().catch((e) => showNotice(backendMessage(e)))}>
                Ẩn xuống khay hệ thống
              </GlassButton>
            </div>
          )}
          <div className="settings-group">
            <h2>Chủ đề ánh sáng Aura</h2>
            <p>
              Chọn từ 12 bảng màu đa sắc hoặc tự pha bất kỳ màu nào với hiệu ứng sóng khúc xạ mượt mà.
            </p>
            <div className="aura-picker-grid">
              {AURA_THEME_LIST.map((t) => (
                <button
                  key={t.id}
                  type="button"
                  aria-pressed={auraTheme === t.id}
                  className={`aura-theme-card ${auraTheme === t.id ? "is-active" : ""}`}
                  onClick={(e) => changeAura(t.id, e.currentTarget)}
                >
                  {auraTheme === t.id && (
                    <span className="aura-active-badge" aria-hidden="true">
                      Đang dùng
                    </span>
                  )}
                  <span className="aura-swatches">
                    {t.swatchColors.map((hex, i) => (
                      <i key={i} style={{ background: hex }} />
                    ))}
                  </span>
                  <strong>{t.name}</strong>
                  <small>{t.subtitle}</small>
                </button>
              ))}
              <div className={`aura-theme-card aura-custom-card ${auraTheme === "custom" ? "is-active" : ""}`}>
                <div className="aura-custom-card-head">
                  <span className="aura-swatches">
                    {resolveAuraTheme("custom", customAuraColor).swatchColors.map((hex, i) => (
                      <i key={i} style={{ background: hex }} />
                    ))}
                  </span>
                  <input
                    type="color"
                    aria-label="Màu chủ đề tự do"
                    className="aura-color-input"
                    value={customAuraColor}
                    onChange={(e) => applyCustomAuraColor(e.target.value)}
                  />
                </div>
                <strong>Màu tự chọn</strong>
                <small>{customAuraColor.toUpperCase()}</small>
              </div>
            </div>
          </div>

          <div className="settings-group">
            <h2>Phát nhạc & Âm thanh</h2>
            <div className="setting-row">
              <span>
                <strong>Auto Radio cuối danh sách</strong>
                <small>
                  Hết vòng danh sách (khi không lặp lại toàn bộ) sẽ tự nối nhạc liên quan hợp gu.
                </small>
              </span>
              <GlassSwitch
                label="Auto Radio cuối danh sách"
                checked={autoRadio}
                onChange={(v) => {
                  if (!v) autoRadioGenRef.current++;
                  commitQueueState({ ...queueStateRef.current, autoRadio: v }, false);
                }}
                color={activeTheme.accent}
                size="md"
                theme="dark"
              />
            </div>
            {!android && (
              <div className="setting-row">
                <span>
                  <strong>Chồng tiếng nhẹ (3 giây)</strong>
                  <small>
                    Chuẩn bị sẵn bài kế tiếp luôn hoạt động; bật tùy chọn này để hòa âm nhẹ 3 giây cuối bài (mặc định tắt).
                  </small>
                </span>
                <GlassSwitch
                  label="Chồng tiếng nhẹ (3 giây)"
                  checked={crossfadeEnabled}
                  onChange={setCrossfadeEnabled}
                  color={activeTheme.accent}
                  size="md"
                  theme="dark"
                />
              </div>
            )}
          </div>

          <div className="settings-group">
            <h2>Giao diện & trải nghiệm</h2>
            <div className="setting-row">
              <span>
                <strong>Giảm hiệu ứng</strong>
                <small>
                  Giảm chuyển động và chuyển sang bề mặt kính CSS tiết kiệm pin.
                </small>
              </span>
              <GlassSwitch
                label="Giảm hiệu ứng"
                checked={reduced}
                onChange={setReduced}
                color={activeTheme.accent}
                size="md"
                theme="dark"
              />
            </div>
            <div className="setting-row">
              <span>
                <strong>Kính động trực tiếp (Live Glass)</strong>
                <small>Áp dụng cho thẻ xem trước / hiệu ứng kính động (4 panel khung dùng opt-in tĩnh để tiết kiệm GPU).</small>
              </span>
              <GlassSwitch
                label="Kính động trực tiếp (Live Glass)"
                checked={glassTuning.liveGlass}
                onChange={(liveGlass) =>
                  setGlassTuning((prev) => ({ ...prev, liveGlass }))
                }
                color="#3cc8ff"
                size="md"
                theme="dark"
              />
            </div>
            <div className="setting-row">
              <span>
                <strong>{android ? "Widget màn hình chính" : "Widget nền Desktop"}</strong>
                <small>
                  {android
                    ? "Ghim mini-player DMusic trực tiếp ra màn hình chính điện thoại."
                    : "Ghim mini-player DMusic cố định trên màn hình Desktop Windows."}
                </small>
              </span>
              <GlassButton
                size="sm"
                material="clear"
                icon={systemWidgetPinned && !android ? <PinOff size={15} /> : <Pin size={15} />}
                iconPosition="start"
                onClick={() => pinSystemWidget()}
              >
                {android
                  ? "Ghim ra màn hình chính"
                  : systemWidgetPinned
                    ? "Đang ghim trên Desktop"
                    : "Ghim ra Desktop"}
              </GlassButton>
            </div>
          </div>

          <div className="settings-group">
            <h2>Cập nhật ứng dụng</h2>
            <div className="setting-row">
              <span>
                <strong>DMusic v{appVersion}</strong>
                <small>
                  {updateInfo?.available
                    ? `Đã có phiên bản mới v${updateInfo.latestVersion}${updateInfo.notes ? ` · ${updateInfo.notes}` : ""}`
                    : "Tự động kiểm tra và cập nhật không cần tải lại thủ công."}
                </small>
              </span>
              <div className="update-actions-row">
                <button
                  type="button"
                  className="secondary-action"
                  disabled={updateChecking || updateInstalling}
                  onClick={handleCheckUpdate}
                >
                  <RefreshCw size={14} className={updateChecking ? "spin" : undefined} />{" "}
                  {updateChecking ? "Đang kiểm tra…" : "Kiểm tra cập nhật"}
                </button>
                {updateInfo?.available && (
                  <GlassButton
                    size="sm"
                    material="tinted"
                    className="bg-[#d83943] text-white"
                    disabled={updateInstalling}
                    icon={<Download size={14} />}
                    iconPosition="start"
                    onClick={handleInstallUpdate}
                  >
                    {updateInstalling
                      ? "Đang cập nhật…"
                      : android
                        ? "Tải & Cài đặt APK"
                        : "Cập nhật & Khởi động lại"}
                  </GlassButton>
                )}
              </div>
            </div>
            {updateProgress && (
              <div className="update-progress-wrap" role="status" aria-live="polite">
                <div className="update-progress-bar">
                  <span style={{ width: `${updateProgress.percent ?? 15}%` }} />
                </div>
                <small>
                  {updateProgress.message}
                  {updateProgress.percent !== null ? ` (${updateProgress.percent}%)` : ""}
                </small>
              </div>
            )}
          </div>

          {native && (
            <div className="settings-group">
              <h2>Nguồn trực tuyến</h2>
              <div className="setting-row">
                <span>
                  YouTube Music <small>Nguồn metadata thử nghiệm</small>
                </span>
                <GlassSwitch
                  label="Bật nguồn YouTube Music"
                  checked={providerEnabled}
                  onChange={(enabled) => {
                    void backend
                      .setProvider(enabled)
                      .then(() => setProviderEnabled(enabled))
                      .catch((error) => showNotice(backendMessage(error)));
                  }}
                />
              </div>
            </div>
          )}

          <div className="settings-group">
            <h2>Dữ liệu thư viện</h2>
            <p>
              {native
                ? "Sao lưu yêu thích và playlist thành JSON. Tệp nhạc trên thiết bị được giữ riêng."
                : "Xuất dữ liệu dùng thử thành JSON."}
            </p>
            <GlassButton
              size="md"
              material="tinted"
              className="bg-[#d83943] text-white"
              aria-busy={exportingBackup}
              disabled={exportingBackup}
              icon={<ArrowDownToLine size={16} />}
              onClick={() => void exportBackup()}
            >
              {exportingBackup ? "Đang xuất file" : "Xuất thư viện"}
            </GlassButton>
            {native && (
              <button
                className="secondary-action"
                onClick={() => importPicker.current?.click()}
              >
                Gộp bản sao lưu JSON
              </button>
            )}
          </div>
        </>
      );
    }

    if (page === "local") {
      return (
        <>
          <div className="page-title title-with-action">
            <div>
              <h1>Nhạc trên thiết bị</h1>
              <p>{deviceTracks.length} bài hát · Chỉ trên máy này</p>
            </div>
            <GlassButton
              size="md"
              material="clear"
              icon={<FolderOpen size={16} />}
              iconPosition="start"
              onClick={() => void openLocalPicker()}
            >
              Mở file nhạc
            </GlassButton>
          </div>
          {trackRows(deviceTracks)}
        </>
      );
    }

    if (page === "favorites") {
      return (
        <>
          <div className="collection-hero favorite-hero">
            <div className="large-heart">
              <Heart size={64} fill="currentColor" />
            </div>
            <div>
              <h1>Bài hát yêu thích</h1>
              <p>Những giai điệu bạn muốn giữ lại.</p>
              <span>
                Thư viện của bạn <b>·</b> {favoriteTracks.length} bài hát
              </span>
            </div>
          </div>
          {trackRows(favoriteTracks)}
        </>
      );
    }

    if (page === "history") {
      return (
        <>
          <div className="page-title">
            <h1>Lịch sử nghe</h1>
          </div>
          {history.length > 0 && (
            <button
              className="secondary-action"
              onClick={() => {
                if (window.confirm("Xóa lịch sử nghe trên thiết bị?"))
                  void backend
                    .clearHistory()
                    .then(() => {
                      const revision = ++historyRevision.current;
                      setHistory([]);
                      setHomeRec(null);
                      setHomeRecLoading(false);
                      setHomeRecResetKey(revision);
                    })
                    .catch((error) => showNotice(backendMessage(error)));
              }}
            >
              Xóa lịch sử
            </button>
          )}
          {trackRows(
            history.flatMap((id) => {
              const found = trackById.get(id);
              return found ? [found] : [];
            }),
          )}
        </>
      );
    }

    if (activePlaylist) {
      return (
        <>
          <div className="collection-hero">
            <div className="playlist-placeholder">
              <Music2 size={64} />
            </div>
            <div>
              <h1>{activePlaylist.name}</h1>
              <p>Playlist của bạn</p>
              <span>{activePlaylist.ids.length} bài hát</span>
            </div>
          </div>
          {native && (
            <div className="playlist-controls">
              {playlistEdit === null && (
                <>
                  <button
                    className="secondary-action"
                    onClick={() => {
                      setPlaylistName(activePlaylist.name);
                      setPlaylistEdit("rename");
                    }}
                  >
                    Đổi tên
                  </button>
                  <button
                    className="secondary-action"
                    onClick={() => setPlaylistEdit("delete")}
                  >
                    Xóa playlist
                  </button>
                </>
              )}
              {playlistEdit === "rename" && (
                <form
                  className="create-form"
                  onSubmit={(event) => {
                    event.preventDefault();
                    void changeLibrary(
                      {
                        kind: "rename",
                        id: activePlaylist.id,
                        name: playlistName,
                      },
                      () => setPlaylistEdit(null),
                    );
                  }}
                >
                  <input
                    aria-label="Tên playlist mới"
                    maxLength={80}
                    value={playlistName}
                    onChange={(event) => setPlaylistName(event.target.value)}
                  />
                  <button className="secondary-action" type="submit">
                    Lưu tên
                  </button>
                  <button
                    className="secondary-action"
                    type="button"
                    onClick={() => setPlaylistEdit(null)}
                  >
                    Hủy
                  </button>
                </form>
              )}
              {playlistEdit === "delete" && (
                <>
                  <span>Xóa “{activePlaylist.name}”?</span>
                  <button
                    className="secondary-action"
                    onClick={() =>
                      void changeLibrary(
                        { kind: "delete", id: activePlaylist.id },
                        () => setSelectedPlaylist(null),
                      )
                    }
                  >
                    Xác nhận xóa
                  </button>
                  <button
                    className="secondary-action"
                    onClick={() => setPlaylistEdit(null)}
                  >
                    Hủy
                  </button>
                </>
              )}
            </div>
          )}
          {trackRows(
            activePlaylist.ids.flatMap((id) => {
              const found = trackById.get(id);
              return found ? [found] : [];
            }),
          )}
        </>
      );
    }

    if (collection) {
      return (
        <>
          <div className="collection-hero">
            <Cover collection={collection} />
            <div>
              <h1>{collection.title}</h1>
              <p>{collection.subtitle}</p>
              <span>
                DMusic <b>·</b> {native ? "Tuyển chọn từ YouTube Music" : "Bộ sưu tập minh họa"} <b>·</b> {native ? collectionTracks.length : tracks.length} bài
                hát
              </span>
              <div className="collection-actions">
                <GlassButton
                  size="lg"
                  material="tinted"
                  className="bg-[#d83943] text-white"
                  onClick={() => { const list = native ? collectionTracks : tracks; if (list[0]) choose(list[0], list); }}
                  disabled={native && !collectionTracks.length}
                  icon={<Play size={18} fill="currentColor" />}
                  iconPosition="start"
                >
                  Phát bộ sưu tập
                </GlassButton>
                <IconButton
                  label="Thêm bộ sưu tập vào thư viện"
                  onClick={() => saveCollection(collection, false)}
                >
                  <Plus size={22} />
                </IconButton>
              </div>
            </div>
          </div>
          {collectionLoading && <p role="status">Đang tải bộ sưu tập…</p>}
          {collectionError && <div role="alert"><p>{collectionError}</p><button className="secondary-action" onClick={() => openCollection(collection)}>Thử lại</button></div>}
          {trackRows(native ? collectionTracks : tracks)}
        </>
      );
    }

    if (page === "library") {
      return (
        <>
          <div className="page-title title-with-action">
            <div>
              <h1>Thư viện của bạn</h1>
              <p>Mọi giai điệu thân quen, ở một nơi.</p>
            </div>
            <GlassButton
              size="md"
              material="clear"
              icon={<Plus size={16} />}
              iconPosition="start"
              onClick={() => setCreating(true)}
            >
              Tạo playlist
            </GlassButton>
          </div>
          <div className="library-grid">
            {native && (
              <button
                type="button"
                className="library-tile album-card"
                onClick={() => navigate("history")}
              >
                <div className="playlist-placeholder">
                  <Clock3 size={44} />
                </div>
                <strong>Lịch sử nghe</strong>
              </button>
            )}
            <button
              type="button"
              className="library-tile album-card"
              onClick={() => navigate("favorites")}
            >
              <div className="large-heart">
                <Heart size={44} fill="currentColor" />
              </div>
              <strong>Bài hát yêu thích</strong>
              <small>{favorites.length} bài hát</small>
            </button>
            {playlists.map((p) => (
              <button
                type="button"
                className="library-tile album-card"
                key={p.id}
                onClick={() => setSelectedPlaylist(p.id)}
              >
                <div className="playlist-placeholder">
                  <Music2 size={44} />
                </div>
                <strong>{p.name}</strong>
                <small>{p.ids.length} bài hát</small>
              </button>
            ))}
          </div>
          <h2 className="section-title">Nhạc trên thiết bị</h2>
          {trackRows(deviceTracks)}
        </>
      );
    }

    const greetingText =
      native && homeRec?.greeting ? homeRec.greeting : timeOfDayGreeting();
    const quickPickPool = native
      ? [
          ...(homeRec?.shortcuts ?? []),
          ...(homeRec?.discover ?? []),
        ]
          .map(decorate)
          .concat(libraryTracks)
      : tracks;
    const quickPickTracks = [
      ...new Map(quickPickPool.map((t) => [t.id, t])).values(),
    ].slice(0, 4);
    const heroArt =
      current.image && current.id !== "idle"
        ? current.image
        : quickPickTracks[0]?.image || art.city;

    return (
      <>
        <section className="hero home-hero-hub" aria-label="Bảng điều khiển trang chủ">
          <img
            className="hero-image"
            src={heroArt}
            crossOrigin="anonymous"
            referrerPolicy="no-referrer"
            alt=""
            aria-hidden="true"
          />
          <div
            className="hero-overlay"
            style={{
              background: `linear-gradient(110deg, rgba(10,10,18,0.88) 0%, rgba(16,13,26,0.72) 56%, ${activeTheme.accent}2c 100%), linear-gradient(0deg, rgba(7,7,14,0.68) 0%, transparent 60%)`,
            }}
          />
          <div className="hero-copy">
            <h1>{greetingText}</h1>
            <p>
              {native && homeRec?.subtitle
                ? homeRec.subtitle
                : "Chọn nhanh bài hát hoặc bật Mix cá nhân hóa ngay tức thì."}
            </p>
            <div className="hero-actions">
              <GlassButton
                size="lg"
                material="tinted"
                className="bg-[#d83943] text-white"
                icon={<Play size={17} fill="currentColor" />}
                iconPosition="start"
                onClick={playPersonalMix}
              >
                Phát Mix của bạn
              </GlassButton>
              <GlassButton
                size="lg"
                material="clear"
                className="hero-refresh"
                aria-label="Làm mới đề xuất"
                disabled={homeRecLoading}
                icon={
                  <RefreshCw
                    size={16}
                    className={homeRecLoading ? "spin" : undefined}
                  />
                }
                iconPosition="start"
                onClick={() => {
                  if (native) {
                    refreshHomeRecommendations();
                  } else {
                    showNotice("Đã làm mới gợi ý nghe nhạc hôm nay.");
                  }
                }}
              >
                <span className="hero-refresh-label">Làm mới đề xuất</span>
              </GlassButton>
            </div>
            <div className="hero-stat-pills" aria-label="Lối tắt thư viện">
              <button
                type="button"
                className="hero-stat-pill"
                onClick={() => navigate("favorites")}
              >
                <Heart size={13} /> Yêu thích ({favorites.length})
              </button>
              <button
                type="button"
                className="hero-stat-pill"
                onClick={() => navigate("library")}
              >
                <ListMusic size={13} /> Playlist ({playlists.length})
              </button>
              <button
                type="button"
                className="hero-stat-pill"
                onClick={() => navigate("widgets")}
              >
                <LayoutGrid size={13} /> <span className="hero-studio-label">Studio Widget</span>
              </button>
            </div>
          </div>

          {quickPickTracks.length > 0 && (
            <div className="hero-quick-grid" aria-label="Phát nhanh">
              {quickPickTracks.map((t) => {
                const isActive = t.id === current.id;
                return (
                  <button
                    type="button"
                    key={`hero-pick-${t.id}`}
                    className={`hero-pick-tile ${isActive ? "is-active" : ""}`}
                    onClick={() =>
                      choose(t, native ? undefined : tracks, { radio: native })
                    }
                  >
                    <Artwork src={t.image} loading="lazy" />
                    <span className="hero-pick-meta">
                      <strong>{t.title}</strong>
                      <small>{t.artist}</small>
                    </span>
                    <span className="hero-pick-play" aria-hidden="true">
                      <Play size={14} fill="currentColor" />
                    </span>
                  </button>
                );
              })}
            </div>
          )}
        </section>

        <HomeWidgetDeck {...widgetProps} />

        {native && homeRec && homeRec.shortcuts.length > 0 && (
          <section className="recent-section" aria-label="Nghe lại nhanh">
            <div className="section-heading">
              <h2>Nghe lại nhanh</h2>
              <button
                type="button"
                className="section-link-btn"
                disabled={homeRecLoading}
                onClick={refreshHomeRecommendations}
              >
                <RefreshCw size={14} className={homeRecLoading ? "spin" : undefined} /> Làm mới đề xuất
              </button>
            </div>
            <div className="recent-grid">
              {homeRec.shortcuts.slice(0, 8).map((t) => (
                <button
                  type="button"
                  key={`sc-${t.id}`}
                  className="recent-item"
                  onClick={() => choose(decorate(t), undefined, { radio: true })}
                >
                  <Artwork src={t.image} loading="lazy" />
                  <span className="recent-copy">
                    <strong>{t.title}</strong>
                    <small>{t.artist}</small>
                  </span>
                  <span className="recent-play">
                    <Play size={16} fill="currentColor" />
                  </span>
                </button>
              ))}
            </div>
          </section>
        )}

        {native && homeRec && homeRec.discover.length > 0 && (
          <section aria-label="Khám phá dành riêng cho bạn">
            <div className="section-heading">
              <div>
                <h2>Khám phá dành riêng cho bạn</h2>
                <p>Pha trộn từ bài hát bạn nghe nhiều và khám phá mới mỗi ngày.</p>
              </div>
              <div className="section-arrows">
                <IconButton
                  label="Đề xuất trước"
                  onClick={() =>
                    document
                      .getElementById("discover-shelf")
                      ?.scrollBy({ left: -320, behavior: "smooth" })
                  }
                >
                  <ChevronLeft size={18} />
                </IconButton>
                <IconButton
                  label="Đề xuất tiếp theo"
                  onClick={() =>
                    document
                      .getElementById("discover-shelf")
                      ?.scrollBy({ left: 320, behavior: "smooth" })
                  }
                >
                  <ChevronRight size={18} />
                </IconButton>
              </div>
            </div>
            <div className="collection-shelf" id="discover-shelf">
              {homeRec.discover.map((t) => (
                <button
                  type="button"
                  className="album-card"
                  key={`disc-${t.id}`}
                  onClick={() => choose(decorate(t), undefined, { radio: true })}
                >
                  <div className="album-art">
                    <Artwork src={t.image} loading="lazy" />
                    <span className="album-play">
                      <Play size={20} fill="currentColor" />
                    </span>
                  </div>
                  <strong>{t.title}</strong>
                  <small>{t.artist}</small>
                </button>
              ))}
            </div>
          </section>
        )}

        {native && homeRec && homeRec.newReleases.length > 0 && (
          <section className="songs-section" aria-label="Mới phát hành">
            <div className="section-heading">
              <div>
                <h2>Mới phát hành</h2>
                <p>Từ kênh bạn theo dõi và nghệ sĩ yêu thích</p>
              </div>
              <span className="sample-label">28 ngày qua</span>
            </div>
            {trackRows(homeRec.newReleases.map(decorate), { radioOnSelect: true })}
          </section>
        )}

        {!native && (
          <section className="songs-section" aria-label="Gợi ý hôm nay">
            <div className="section-heading">
              <h2>Gợi ý hôm nay</h2>
              <span className="sample-label">Bản xem trước</span>
            </div>
            {trackRows(tracks)}
          </section>
        )}
      </>
    );
  }

  const nowPlaying = (
    <>
      <div className="now-art">
        <Artwork
          src={current.image}
          alt={`Ảnh bìa ${current.title}`}
        />
        <div className="art-tint" />
        <div className="now-art-top">
          <span className="now-art-pill">
            <i style={{ background: trackAccent }} />
            {playing ? "Đang phát" : "Aura"}
          </span>
          <span className="art-monogram">d.</span>
        </div>
        <div className="now-art-spectrum">
          <AudioSpectrum
            analyser={analyser}
            playing={playing}
            accent={trackAccent}
            bars={16}
            height={26}
            reduced={effectiveReducedMotion}
          />
        </div>
      </div>

      <div className="now-title">
        <div>
          <h2>{current.title}</h2>
          <p>{current.artist}</p>
        </div>
        <IconButton
          label={liked ? "Bỏ yêu thích" : "Yêu thích"}
          active={liked}
          onClick={() => toggleFavorite(current.id)}
        >
          <Heart size={21} fill={liked ? "currentColor" : "none"} />
        </IconButton>
      </div>

      <div className="source-label">
        <span className={current.url || resolvedTrack(current) ? "status-local" : "status-demo"} />
        {current.id.startsWith("yt:")
          ? "YouTube · Phát trong DMusic"
          : online(current)
            ? "YouTube Music · Phát trong DMusic"
            : directSoundCloud(current)
              ? "SoundCloud · Phát trong DMusic"
              : directAudius(current)
                ? "Audius · Phát trong DMusic"
                : current.url || persistentLocal(current)
                  ? "Tệp âm thanh trên thiết bị"
                  : "Bài hát minh họa"}
      </div>

      <div className="next-heading">
        <h3>Tiếp theo</h3>
        <button
          type="button"
          onClick={() => {
            setRightTab("queue");
            setRightOpen(true);
          }}
        >
          Hàng đợi <ArrowRight size={14} />
        </button>
      </div>
      <div className="next-list">
        {queue
          .slice(
            Math.max(0, currentIndex + 1),
            Math.max(0, currentIndex + 1) + 3,
          )
          .map((t, i) => (
            <button
              type="button"
              key={`${t.id}-${i}`}
              className="next-track"
              onClick={() => choose(t)}
            >
              <Artwork src={t.image} loading="lazy" />
              <span>
                <strong>{t.title}</strong>
                <small>{t.artist}</small>
              </span>
              <span className="next-time">
                {t.duration ? time(t.duration) : "—"}
              </span>
            </button>
          ))}
      </div>

      <button
        type="button"
        className="device-card"
        onClick={() => pinSystemWidget()}
      >
        <Laptop size={18} />
        <span>
          <strong>
            {android
              ? "Ghim ra màn hình chính"
              : systemWidgetPinned
                ? "Đang ghim trên Desktop"
                : "Ghim ra Desktop"}
          </strong>
          <small>
            {android
              ? "Đặt widget DMusic trên màn hình chính"
              : "Đặt mini-player trên nền Desktop Windows"}
          </small>
        </span>
        {systemWidgetPinned && !android ? <PinOff size={16} /> : <Pin size={16} />}
      </button>
    </>
  );

  const footerTrack = ytActive ? { ...current, id: ytPlayback.id, title: ytPlayback.title, artist: `YouTube · ${ytPlayback.artist}`, image: ytPlayback.image, duration: ytPlayback.duration } : current;
  const footerPlaying = ytActive ? ytPlayback.playing : playing;
  const footerVolume = ytActive ? ytPlayback.volume : volume;
  const openNativeVideoWatch = useCallback((videoId: string, titleStr: string, artistStr: string, imageStr: string, dur: number, live: boolean) => {
    const cleanId = videoId.replace(/^ytm?:/, "");
    if (!cleanId) return;
    setYtOpenWatchRequest({
      video: {
        id: cleanId,
        title: titleStr || "YouTube",
        channelId: "",
        channelName: artistStr || "YouTube",
        channelAvatar: "",
        channelVerified: false,
        thumbnail: imageStr || "",
        duration: dur || 0,
        viewCount: null,
        publishedAt: null,
        publishedText: "",
        isLive: live,
      },
      seq: Date.now(),
    });
    setYtMounted(true);
    navigate("youtube");
  }, [navigate]);

  useEffect(() => {
    if (!android) return;
    const onShowNative = () => {
      if (ytControls.current) {
        ytControls.current.restore();
      } else if (nativeVideoId === currentTrackIdRef.current) {
        openNativeVideoWatch(
          nativeVideoId,
          current.title,
          current.artist,
          current.image || "",
          current.duration || 0,
          nativeVideoLive,
        );
      }
    };
    window.addEventListener("dmusic-show-native-video", onShowNative);
    return () => window.removeEventListener("dmusic-show-native-video", onShowNative);
  }, [nativeVideoId, nativeVideoLive, current.title, current.artist, current.image, current.duration, openNativeVideoWatch]);

  const openActivePlayer = () => {
    if (ytActive) ytControls.current?.restore();
    else if (android && nativeVideoId === current.id) {
      openNativeVideoWatch(
        nativeVideoId,
        current.title,
        current.artist,
        current.image || "",
        current.duration || 0,
        nativeVideoLive,
      );
    } else setFullPlayer(true);
  };
  const setActiveVolume = (value: number) => {
    const next = Math.max(0, Math.min(1, value));
    if (ytActive) {
      if (next > 0) lastYtVolumeRef.current = next;
      ytControls.current?.setVolume(next);
    } else {
      if (next > 0) lastMusicVolumeRef.current = next;
      setVolume(next);
    }
  };
  const toggleActiveMute = () => {
    if (footerVolume > 0) {
      if (ytActive) lastYtVolumeRef.current = footerVolume;
      else lastMusicVolumeRef.current = footerVolume;
      setActiveVolume(0);
    } else {
      const restored = ytActive
        ? lastYtVolumeRef.current
        : lastMusicVolumeRef.current;
      setActiveVolume(restored > 0 ? restored : 1);
    }
  };

  return (
    <GlassEffectsProvider
      reduced={reduced}
      tuning={glassTuning}
      tintColor={activeTheme.glassTint}
    >
      <div
        className={`app-shell ${showRightPanel ? "" : "right-hidden"}`}
        data-windows-video={ytActive && native && !android && /Windows/i.test(navigator.userAgent) || undefined}
        style={
          {
            "--accent": activeTheme.accent,
            "--accent-soft": activeTheme.accentSoft,
            "--track-accent": trackAccent,
          } as CSSProperties
        }
      >
        <AuroraBackdrop theme={activeTheme} current={current} />
        <a className="skip-link" href="#main-content">
          Đến nội dung
        </a>
        <input
          type="file"
          ref={picker}
          accept="audio/*,.flac,.m4a"
          multiple
          hidden
          onChange={(e) => addFiles(e.target.files)}
        />
        {native && (
          <input
            type="file"
            accept=".json,application/json"
            aria-label="File dự phòng JSON"
            ref={importPicker}
            hidden
            onChange={(event) => {
              const file = event.target.files?.[0];
              if (file) void importBackup(file);
              event.target.value = "";
            }}
          />
        )}
        <audio
          ref={audio}
          crossOrigin="anonymous"
          onPlay={() => deckHandlersRef.current.onPlay("A")}
          onPause={() => deckHandlersRef.current.onPause("A")}
          onTimeUpdate={() => deckHandlersRef.current.onTimeUpdate("A")}
          onLoadedMetadata={() => deckHandlersRef.current.onLoadedMetadata("A")}
          onEnded={() => deckHandlersRef.current.onEnded("A")}
          onError={() => deckHandlersRef.current.onError("A")}
        />

        <header className="topbar" data-tauri-drag-region>
          <button
            type="button"
            className="brand"
            onClick={() => navigate("home")}
            aria-label="DMusic — Trang chủ"
          >
            <span className="brand-icon">
              <img src="/dmusic-icon.png" alt="" className="brand-logo-img" />
            </span>
            <span>
              DMusic<span className="brand-dot">.</span>
            </span>
          </button>

          <div className="top-center" data-tauri-drag-region>
            <div className="desktop-nav-group">
              <GlassButtonGroup aria-label="Điều hướng nhanh" size="md">
                <GlassButtonGroupItem
                  aria-label="Về trang chủ"
                  onClick={() => navigate("home")}
                >
                  <Home size={18} />
                </GlassButtonGroupItem>
                <GlassButtonGroupItem
                  aria-label="Mở YouTube"
                  onClick={() => navigate("youtube")}
                >
                  <Tv size={18} />
                </GlassButtonGroupItem>
                <GlassButtonGroupItem
                  aria-label="Mở Studio Widget"
                  onClick={() => navigate("widgets")}
                >
                  <LayoutGrid size={18} />
                </GlassButtonGroupItem>
              </GlassButtonGroup>
            </div>

            <div className="search-field-wrap" ref={searchBoxRef}>
              <GlassInput
                aria-label="Tìm bài hát, nghệ sĩ"
                size="md"
                value={query}
                placeholder={
                  android
                    ? "Tìm nhạc hoặc dán link..."
                    : "Tìm bài hát, nghệ sĩ hoặc dán link SoundCloud..."
                }
                clearable
                clearLabel="Xóa tìm kiếm"
                start={<Search size={18} />}
                end={<kbd className="search-kbd">Ctrl K</kbd>}
                className="dmusic-glass-input w-full"
                onValueChange={(next) => {
                  setQuery(next);
                  setCollection(null);
                  setSelectedPlaylist(null);
                }}
              />
            </div>
          </div>

          <div className="top-actions">
            <div className="aura-quick-bar" aria-label="Chuyển màu Aura">
              {AURA_QUICK_THEMES.map((t) => (
                <button
                  key={t.id}
                  type="button"
                  title={t.name}
                  aria-label={`Chủ đề ${t.name}`}
                  className={`aura-dot-btn ${auraTheme === t.id ? "is-active" : ""}`}
                  style={{ background: t.accent }}
                  onClick={(e) => changeAura(t.id, e.currentTarget)}
                />
              ))}
              {!AURA_QUICK_THEMES.some((t) => t.id === auraTheme) && (
                <button
                  type="button"
                  title={activeTheme.name}
                  aria-label={`Chủ đề ${activeTheme.name}`}
                  className="aura-dot-btn is-active"
                  style={{ background: activeTheme.accent }}
                  onClick={(e) => changeAura(auraTheme, e.currentTarget)}
                />
              )}
            </div>

            <div className="desktop-only-action">
              <IconButton
                label={android ? "Ghim ra màn hình chính" : "Ghim widget ra Desktop"}
                active={systemWidgetPinned && !android}
                onClick={() => pinSystemWidget()}
              >
                {systemWidgetPinned && !android ? <PinOff size={18} /> : <Pin size={18} />}
              </IconButton>
            </div>

            <div className="desktop-only-action">
              <GlassPopover from="top">
                <GlassPopoverTrigger
                  aria-label="Bảng màu giao diện"
                  className="topbar-menu-trigger !h-10 w-10 !px-0"
                >
                  <Palette size={17} />
                </GlassPopoverTrigger>
                <GlassPopoverContent
                  over="edge"
                  align="end"
                  side="bottom"
                  className="aura-palette-popover"
                >
                  <div className="aura-palette-head">
                    <GlassPopoverTitle className="text-[14px] font-semibold">
                      Bảng màu Aura
                    </GlassPopoverTitle>
                    <span
                      className="aura-active-pill"
                      style={{
                        borderColor: `${activeTheme.accent}66`,
                        color: activeTheme.accentSoft,
                      }}
                    >
                      {activeTheme.name}
                    </span>
                  </div>
                  <div className="aura-swatch-grid" role="group" aria-label="Bảng màu đa sắc">
                    {AURA_THEME_LIST.map((t) => (
                      <button
                        key={t.id}
                        type="button"
                        aria-label={`Chọn màu ${t.name}`}
                        title={`${t.name} · ${t.subtitle}`}
                        className={`aura-color-tile ${auraTheme === t.id ? "is-active" : ""}`}
                        onClick={(e) => changeAura(t.id, e.currentTarget)}
                      >
                        <span
                          className="aura-color-orb"
                          style={{
                            background: `linear-gradient(135deg, ${t.accent} 0%, ${t.swatchColors[2]} 100%)`,
                          }}
                        >
                          {auraTheme === t.id && <Check size={13} strokeWidth={3} />}
                        </span>
                        <span className="aura-color-name">{t.name.split(" ")[0]}</span>
                      </button>
                    ))}
                  </div>
                  <div className="aura-custom-picker">
                    <div className="aura-custom-header">
                      <span>Màu tự chọn toàn phổ</span>
                      <code>{activeTheme.accent.toUpperCase()}</code>
                    </div>
                    <div className="aura-custom-controls">
                      <input
                        type="range"
                        min={0}
                        max={360}
                        value={hexToHsl(auraTheme === "custom" ? customAuraColor : activeTheme.accent)[0]}
                        aria-label="Thanh dải màu tự do"
                        className="aura-hue-slider"
                        onChange={(e) => {
                          const hue = Number(e.target.value);
                          applyCustomAuraColor(hslToHex(hue, 86, 62));
                        }}
                      />
                      <input
                        type="color"
                        value={auraTheme === "custom" ? customAuraColor : activeTheme.accent}
                        aria-label="Chọn màu tự do"
                        className="aura-color-input"
                        onChange={(e) => applyCustomAuraColor(e.target.value)}
                      />
                    </div>
                  </div>
                </GlassPopoverContent>
              </GlassPopover>
            </div>

            <button
              type="button"
              className="avatar"
              aria-label="Mở cài đặt"
              onClick={() => navigate("settings")}
            >
              <Settings size={20} aria-hidden="true" />
            </button>

            {native && !android && (
              <div className="window-controls" aria-label="Điều khiển cửa sổ">
                <button
                  type="button"
                  className="window-ctrl-btn"
                  aria-label="Thu nhỏ cửa sổ"
                  title="Thu nhỏ"
                  onClick={() => void getCurrentWindow().minimize().catch(() => {})}
                >
                  <Minus size={15} />
                </button>
                <button
                  type="button"
                  className="window-ctrl-btn"
                  aria-label={windowMaximized ? "Khôi phục kích thước cửa sổ" : "Phóng to cửa sổ"}
                  title={windowMaximized ? "Khôi phục" : "Phóng to"}
                  onClick={() => void getCurrentWindow().toggleMaximize().catch(() => {})}
                >
                  {windowMaximized ? <Copy size={13} /> : <Square size={13} />}
                </button>
                <button
                  type="button"
                  className="window-ctrl-btn is-close"
                  aria-label="Đóng cửa sổ"
                  title="Đóng cửa sổ"
                  onClick={() => void getCurrentWindow().close().catch(() => {})}
                >
                  <X size={16} />
                </button>
              </div>
            )}
          </div>
        </header>

        <GlassPanel className="sidebar-glass" blur={11}>
          <aside className="sidebar">
            <div className="sidebar-header">
              <span>
                <Library size={20} /> Thư viện của bạn
              </span>
              <IconButton
                label="Tạo playlist"
                onClick={() => setCreating(!creating)}
              >
                <Plus size={20} />
              </IconButton>
            </div>
            <nav className="main-nav" aria-label="Điều hướng">
              <button
                type="button"
                className={page === "home" ? "nav-active" : ""}
                onClick={() => navigate("home")}
              >
                <Home size={19} /> Trang chủ
              </button>
              <button
                type="button"
                className={page === "youtube" ? "nav-active" : ""}
                onClick={() => navigate("youtube")}
              >
                <Tv size={19} /> YouTube
              </button>
              <button
                type="button"
                className={page === "soundcloud" ? "nav-active" : ""}
                onClick={() => navigate("soundcloud")}
              >
                <Cloud size={19} /> SoundCloud
              </button>
              <button
                type="button"
                className={page === "search" ? "nav-active" : ""}
                onClick={() => navigate("search")}
              >
                <Compass size={19} /> Khám phá
              </button>
              <button
                type="button"
                className={page === "widgets" ? "nav-active" : ""}
                onClick={() => navigate("widgets")}
              >
                <LayoutGrid size={19} /> Widget
                <span className="nav-new-pill">Mới</span>
              </button>
              <button
                type="button"
                className={page === "favorites" ? "nav-active" : ""}
                onClick={() => navigate("favorites")}
              >
                <Heart size={19} /> Bài hát yêu thích{" "}
                <small>{favorites.length}</small>
              </button>
              <button
                type="button"
                className={page === "local" ? "nav-active" : ""}
                onClick={() => navigate("local")}
              >
                <FolderOpen size={19} /> Nhạc trên thiết bị
              </button>
            </nav>

            <div className="sidebar-divider" />
            <div className="playlist-heading">
              <span>PLAYLIST CỦA BẠN</span>
              <IconButton
                label="Xem tất cả playlist"
                onClick={() => navigate("library")}
              >
                <ListMusic size={16} />
              </IconButton>
            </div>
            {creating && (
              <form className="create-form" onSubmit={createPlaylist}>
                <input
                  aria-label="Tên playlist"
                  placeholder="Tên playlist mới"
                  autoFocus
                  maxLength={80}
                  value={newName}
                  onChange={(e) => setNewName(e.target.value)}
                />
                <button
                  type="submit"
                  aria-label="Lưu playlist"
                  disabled={!newName.trim()}
                >
                  <Check size={17} />
                </button>
                <IconButton
                  label="Hủy tạo playlist"
                  onClick={() => setCreating(false)}
                >
                  <X size={16} />
                </IconButton>
              </form>
            )}
            <div className="sidebar-playlists">
              <button
                type="button"
                className={`playlist-entry ${page === "favorites" ? "entry-active" : ""}`}
                onClick={() => navigate("favorites")}
              >
                <span className="liked-art">
                  <Heart size={20} fill="currentColor" />
                </span>
                <span>
                  <strong>Bài hát yêu thích</strong>
                  <small>
                    Playlist <i /> {favorites.length} bài hát
                  </small>
                </span>
              </button>
              {playlists.map((p) => (
                <button
                  type="button"
                  className={`playlist-entry ${selectedPlaylist === p.id ? "entry-active" : ""}`}
                  key={p.id}
                  onClick={() => {
                    navigate("library");
                    setSelectedPlaylist(p.id);
                  }}
                >
                  <span className="small-playlist-art">
                    <Music2 size={20} />
                  </span>
                  <span>
                    <strong>{p.name}</strong>
                    <small>
                      Playlist <i /> {p.ids.length} bài hát
                    </small>
                  </span>
                </button>
              ))}
              {collections.slice(0, 3).map((c) => (
                <button
                  type="button"
                  className="playlist-entry"
                  key={c.id}
                  onClick={() => openCollection(c)}
                >
                  <Cover collection={c} small />
                  <span>
                    <strong>{c.title}</strong>
                    <small>
                      Bộ sưu tập <i /> DMusic
                    </small>
                  </span>
                </button>
              ))}
            </div>
            <button
              type="button"
              className="add-playlist"
              onClick={() => setCreating(true)}
            >
              <Plus size={17} /> Tạo playlist của riêng bạn
            </button>
            <div className="sidebar-bottom">
              <button
                type="button"
                className="import-card"
                onClick={() => void openLocalPicker()}
              >
                <span className="import-icon">
                  <Music2 size={18} />
                </span>
                <span>
                  <strong>Nhạc của bạn. Ở đây.</strong>
                  <small>Mở file nhạc trên thiết bị</small>
                </span>
                <Plus size={16} />
              </button>
              <div className="sidebar-footer">
                <button type="button" onClick={() => navigate("settings")}>
                  <Settings2 size={16} /> Cài đặt
                </button>
                <span>DMusic v{appVersion}</span>
              </div>
            </div>
          </aside>
        </GlassPanel>

        <GlassPanel
          className="content-glass"
          blur={9}
          {...(page === "youtube" && !query.trim() ? { "data-youtube-active": "true" } : {})}
        >
          <main
            className="main-content"
            id="main-content"
            ref={scroll}
            data-youtube-active={page === "youtube" && !query.trim() ? "true" : undefined}
          >
            <PullToRefresh
              scrollRef={scroll}
              enabled={
                Boolean(query.trim())
                  ? native || isSoundCloudUrl(query.trim())
                  : (page === "youtube" && !ytWatchOpen) ||
                    page === "home" ||
                    page === "soundcloud" ||
                    (page === "search" && native && discoverReady && providerEnabled)
              }
              onRefresh={handlePullToRefresh}
            />
            {updateInfo?.available && !updateDismissed && (
              <div className="update-banner" role="status" aria-live="polite">
                <div className="update-banner-copy">
                  <Sparkles size={16} />
                  <span>
                    <strong>Phiên bản mới v{updateInfo.latestVersion}</strong> đã sẵn sàng
                    {updateInfo.notes ? ` · ${updateInfo.notes}` : ""}
                  </span>
                </div>
                <div className="update-banner-actions">
                  <GlassButton
                    size="sm"
                    material="tinted"
                    className="bg-[#d83943] text-white"
                    disabled={updateInstalling}
                    onClick={handleInstallUpdate}
                  >
                    {updateInstalling ? "Đang tải…" : "Cập nhật ngay"}
                  </GlassButton>
                  <button
                    type="button"
                    className="icon-button"
                    aria-label="Ẩn thông báo cập nhật"
                    onClick={() => setUpdateDismissed(true)}
                  >
                    <X size={15} />
                  </button>
                </div>
                {updateProgress && (
                  <div className="update-progress-bar">
                    <span style={{ width: `${updateProgress.percent ?? 15}%` }} />
                  </div>
                )}
              </div>
            )}
            {creating && (
              <form
                className="create-form mobile-create"
                onSubmit={createPlaylist}
              >
                <input
                  aria-label="Tên playlist"
                  placeholder="Tên playlist mới"
                  autoFocus
                  maxLength={80}
                  value={newName}
                  onChange={(e) => setNewName(e.target.value)}
                />
                <button
                  type="submit"
                  aria-label="Lưu playlist"
                  disabled={!newName.trim()}
                >
                  <Check size={20} />
                </button>
                <IconButton
                  label="Hủy tạo playlist"
                  onClick={() => setCreating(false)}
                >
                  <X size={19} />
                </IconButton>
              </form>
            )}
            {(collection || selectedPlaylist) && (
              <button
                type="button"
                className="back-link"
                onClick={goBack}
              >
                <ArrowLeft size={16} /> Quay lại
              </button>
            )}
            {(page === "youtube" || ytMounted) && (
              <div style={page === "youtube" && !query.trim() ? undefined : { display: "none" }}>
                <Suspense fallback={<p role="status">Đang mở YouTube…</p>}>
                  <YouTubeView
                    activeTab={page === "youtube" && !query.trim()}
                    pauseSignal={ytPauseSignal}
                    accent={trackAccent}
                    onPauseAudio={activateYouTube}
                    playbackControlRef={ytControls}
                    onPlaybackChange={receiveYouTubePlayback}
                    onNotify={showNotice}
                    onScrollToTop={scrollToTop}
                    onRegisterRefresh={registerYtRefresh}
                    onRestoreTab={() => navigate("youtube")}
                    onMiniStateChange={setYtMiniActive}
                    onWatchOpenChange={setYtWatchOpen}
                    openWatchRequest={ytOpenWatchRequest}
                    onWatchRequestHandled={acknowledgeYtWatchRequest}
                    tabsSnapshot={ytTabsSnapshot}
                  />
                </Suspense>
              </div>
            )}
            {renderContent()}
            {!(page === "youtube" && !query.trim()) && (
              <footer className="content-footer">
                <AudioLines size={16} />
                <span>Không gian kính lỏng · Giai điệu của riêng bạn.</span>
                <span>DMusic</span>
              </footer>
            )}
          </main>
        </GlassPanel>

        {showRightPanel && (
          <GlassPanel
            className={`right-glass ${rightTab === "queue" ? "queue-drawer" : ""}`}
            blur={11}
          >
            <aside
              className={`right-panel ${rightTab === "queue" ? "queue-visible" : ""}`}
            >
              <div className="right-header">
                <GlassTabs
                  aria-label="Chuyển bảng phải"
                  size="sm"
                  value={rightTab}
                  onValueChange={(next) =>
                    setRightTab(next as "playing" | "queue" | "lyrics")
                  }
                  highlightClassName="bg-white/90"
                  options={[
                    { value: "playing", label: "Đang chọn" },
                    { value: "queue", label: "Hàng đợi" },
                    { value: "lyrics", label: "Lời bài hát" },
                  ]}
                  className="right-glass-tabs"
                />
                <IconButton
                  label="Đóng bảng đang phát"
                  onClick={() => setRightOpen(false)}
                >
                  <X size={18} />
                </IconButton>
              </div>
              {rightTab === "playing" ? (
                nowPlaying
              ) : rightTab === "lyrics" ? (
                <div className="queue-content right-lyrics-panel">
                  <h2>
                    Lời bài hát
                    {(lyricsData.result?.source || current.syncedLyrics) && (
                      <span>{lyricsData.result?.source || "DMusic Sync"}</span>
                    )}
                    <button
                      type="button"
                      className="right-lyrics-expand"
                      onClick={() => {
                        setFullPlayerTab("lyrics");
                        setFullPlayer(true);
                      }}
                    >
                      <Maximize2 size={13} /> Phóng to
                    </button>
                  </h2>
                  {lyricsData.loading ? (
                    <p className="muted">Đang tìm lời bài hát…</p>
                  ) : lyricsData.result?.syncedLyrics || current.syncedLyrics ? (
                    <SyncedLyricsView
                      syncedLyrics={lyricsData.result?.syncedLyrics || current.syncedLyrics || ""}
                      onSeek={seekTo}
                      variant="compact"
                      reduced={reduced}
                    />
                  ) : lyricsData.result?.plainLyrics ? (
                    <pre className="plain-lyrics-text">
                      {lyricsData.result.plainLyrics}
                    </pre>
                  ) : (
                    <p className="muted">
                      Chưa tìm thấy lời cho "{current.title}".
                    </p>
                  )}
                </div>
              ) : (
                <div className="queue-content">
                  <h2>
                    Hàng đợi của bạn <span>{queue.length}</span>
                  </h2>
                  <div className="queue-mode-bar" role="group" aria-label="Chế độ hàng đợi">
                    <button
                      type="button"
                      className={`queue-mode-pill ${autoRadio ? "is-active" : ""}`}
                      aria-pressed={autoRadio}
                      title="Tự nối Radio khi hết vòng danh sách"
                      onClick={toggleAutoRadioMode}
                    >
                      <Radio size={13} />
                      <span>Auto Radio</span>
                    </button>
                  </div>
                  <div
                    ref={rightQueueScrollRef}
                    className="queue-scroll-viewport"
                    data-virtualized={queue.length > 0 ? "true" : "false"}
                    data-total-rows={queue.length}
                  >
                    {rightQueueRange.topPad > 0 && (
                      <div aria-hidden="true" style={{ height: rightQueueRange.topPad, flexShrink: 0 }} />
                    )}
                    {queue.slice(rightQueueRange.start, rightQueueRange.end).map((t, offset) => {
                      const i = rightQueueRange.start + offset;
                      return (
                        <div
                          className={`queue-item ${t.id === current.id ? "queue-current" : ""}`}
                          key={`${t.id}-${i}`}
                          data-queue-index={i}
                        >
                          <button
                            type="button"
                            className="next-track"
                            onClick={() => choose(t)}
                          >
                            <Artwork src={t.image} loading="lazy" />
                            <span>
                              <span className="queue-title-row">
                                <strong>{t.title}</strong>
                              </span>
                              <small>{t.artist}</small>
                            </span>
                          </button>
                          <IconButton
                            label={`Xóa ${t.title} khỏi hàng đợi`}
                            onClick={() =>
                              commitQueueState(removeAt(queueStateRef.current, i), true)
                            }
                          >
                            <X size={15} />
                          </IconButton>
                        </div>
                      );
                    })}
                    {rightQueueRange.bottomPad > 0 && (
                      <div aria-hidden="true" style={{ height: rightQueueRange.bottomPad, flexShrink: 0 }} />
                    )}
                    {!queue.length && (
                      <p className="muted">Chưa có bài hát trong hàng đợi.</p>
                    )}
                  </div>
                </div>
              )}
            </aside>
          </GlassPanel>
        )}

        <GlassPanel className="player-glass" blur={12}>
          <footer className="player" data-playback-source={ytActive ? "youtube" : "music"} data-youtube-minimized={ytMiniActive}>
            <div className="player-track">
              <button
                type="button"
                className="player-art"
                onClick={openActivePlayer}
                aria-label={ytActive || (android && nativeVideoId === current.id) ? "Mở lại video YouTube" : "Mở màn hình bài hát"}
              >
                <Artwork src={footerTrack.image} />
                <Expand size={18} />
              </button>
              <button
                type="button"
                className="player-track-info"
                onClick={openActivePlayer}
              >
                <strong>{footerTrack.title}</strong>
                <small>{footerTrack.artist}</small>
              </button>
              <IconButton
                label={
                  ytActive ? "Xem video YouTube đang phát" : liked ? "Bỏ yêu thích bài hiện tại" : "Yêu thích bài hiện tại"
                }
                active={!ytActive && liked}
                onClick={() => { if (ytActive) openActivePlayer(); else toggleFavorite(current.id); }}
              >
                {ytActive ? <Tv size={18} /> : <Heart size={18} fill={liked ? "currentColor" : "none"} />}
              </IconButton>
            </div>

            <div className="transport">
              <div className="transport-buttons">
                <IconButton
                  label={shuffle ? "Tắt phát ngẫu nhiên" : "Phát ngẫu nhiên"}
                  active={shuffle}
                  onClick={toggleShuffleMode}
                  disabled={ytActive}
                >
                  <Shuffle size={17} />
                </IconButton>
                <IconButton
                  label="Bài trước"
                  onClick={() => skip(-1)}
                  disabled={ytActive ? !ytPlayback.hasPrevious : !queue.length}
                >
                  <SkipBack size={20} fill="currentColor" />
                </IconButton>
                <GlassButton
                  aria-label={footerPlaying ? "Tạm dừng" : "Phát nhạc"}
                  size="md"
                  material="tinted"
                  className="transport-play bg-[#f3edf0] text-[#1a121b] !px-0 w-10"
                  onClick={togglePlay}
                >
                  {footerPlaying ? (
                    <Pause size={19} fill="currentColor" />
                  ) : (
                    <Play size={19} fill="currentColor" />
                  )}
                </GlassButton>
                <IconButton
                  label="Bài tiếp theo"
                  onClick={() => skip(1)}
                  disabled={ytActive ? !ytPlayback.hasNext : !queue.length}
                >
                  <SkipForward size={20} fill="currentColor" />
                </IconButton>
                <IconButton
                  label={
                    repeatMode === "one"
                      ? "Lặp lại: Một bài"
                      : repeatMode === "all"
                        ? "Lặp lại: Toàn bộ danh sách"
                        : "Lặp lại: Tắt"
                  }
                  active={repeatMode !== "off"}
                  onClick={cycleRepeatMode}
                  disabled={ytActive}
                >
                  {repeatMode === "one" ? <Repeat1 size={18} /> : <Repeat size={18} />}
                </IconButton>
              </div>
              <PlayerProgressBar
                fallbackDuration={footerTrack.duration} youtube={ytActive}
                disabled={ytActive ? !(ytPlayback.duration || ytPlayback.live) : !current.url || !duration}
                live={ytActive && ytPlayback.live}
                trackAccent={trackAccent}
                onSeek={seekTo}
              />
            </div>

            <div className="player-extras">
              <IconButton
                label="Mở file nhạc"
                onClick={() => void openLocalPicker()}
              >
                <FolderOpen size={17} />
              </IconButton>
              <GlassPopover from="top">
                <GlassPopoverTrigger
                  aria-label="Mở bộ EQ và hẹn giờ"
                  className="player-eq-trigger"
                >
                  <SlidersHorizontal size={17} />
                </GlassPopoverTrigger>
                <GlassPopoverContent
                  over="edge"
                  side="top"
                  align="end"
                  className="eq-popover-content"
                >
                  <GlassPopoverTitle className="text-[14px] font-semibold">
                    Equalizer & Hẹn giờ
                  </GlassPopoverTitle>
                  <div className="deck-chip-row">
                    {EQ_PRESETS.map((p) => (
                      <button
                        key={p.id}
                        type="button"
                        className={`widget-chip ${eqPreset === p.id ? "is-active" : ""}`}
                        onClick={() => selectEqPreset(p.id)}
                      >
                        {p.label}
                      </button>
                    ))}
                  </div>
                  <div className="eq-sliders-stack">
                    <GlassRangeSlider
                      label="Bass"
                      min={-8}
                      max={8}
                      step={1}
                      value={eqBands.bass}
                      onChange={(bass) => {
                        setEqPreset("original");
                        setEqBands((prev) => ({ ...prev, bass }));
                      }}
                      size="sm"
                      color={activeTheme.accent}
                      theme="dark"
                      lensScale={0.74}
                    />
                    <GlassRangeSlider
                      label="Mid"
                      min={-8}
                      max={8}
                      step={1}
                      value={eqBands.mid}
                      onChange={(mid) => {
                        setEqPreset("original");
                        setEqBands((prev) => ({ ...prev, mid }));
                      }}
                      size="sm"
                      color="#3cc8ff"
                      theme="dark"
                      lensScale={0.74}
                    />
                    <GlassRangeSlider
                      label="Treble"
                      min={-8}
                      max={8}
                      step={1}
                      value={eqBands.treble}
                      onChange={(treble) => {
                        setEqPreset("original");
                        setEqBands((prev) => ({ ...prev, treble }));
                      }}
                      size="sm"
                      color="#a855f7"
                      theme="dark"
                      lensScale={0.74}
                    />
                  </div>
                  <div className="deck-sound-block">
                    <span className="deck-mini-label">
                      <Moon size={12} /> Hẹn giờ tắt nhạc
                    </span>
                    <div className="deck-chip-row">
                      {[null, 15, 30, 60].map((m) => (
                        <button
                          key={String(m)}
                          type="button"
                          className={`widget-chip ${sleepMinutes === m ? "is-active" : ""}`}
                          onClick={() => setSleepMinutes(m)}
                        >
                          {m === null ? "Tắt" : `${m}p`}
                        </button>
                      ))}
                    </div>
                  </div>
                  {!android && (
                    <div className="eq-crossfade-row">
                      <span>Chồng tiếng nhẹ (3s)</span>
                      <GlassSwitch
                        label="Chồng tiếng nhẹ 3 giây"
                        checked={crossfadeEnabled}
                        onChange={setCrossfadeEnabled}
                        color={activeTheme.accent}
                        size="sm"
                        theme="dark"
                      />
                    </div>
                  )}
                  <GlassPopoverClose variant="solid" className="mt-1">
                    Xong
                  </GlassPopoverClose>
                </GlassPopoverContent>
              </GlassPopover>
              <IconButton
                label="Hiện hàng đợi"
                active={rightOpen && rightTab === "queue"}
                onClick={() => {
                  if (page === "youtube" && !query.trim()) {
                    setPage("home");
                    setRightTab("queue");
                    setRightOpen(true);
                    return;
                  }
                  setRightOpen(!(rightOpen && rightTab === "queue"));
                  setRightTab("queue");
                }}
              >
                <ListMusic size={18} />
              </IconButton>
              <IconButton
                label={footerVolume ? "Tắt tiếng" : "Bật tiếng"}
                onClick={toggleActiveMute}
              >
                {footerVolume ? <Volume2 size={18} /> : <VolumeX size={18} />}
              </IconButton>
              <div className="glass-volume">
                <GlassRangeSlider
                  label="Âm lượng"
                  min={0}
                  max={1}
                  step={0.01}
                  value={footerVolume}
                  onChange={setActiveVolume}
                  showValue={false}
                  size="sm"
                  color="#eef0f6"
                  theme="dark"
                  restFrost={0.35}
                  lensScale={0.76}
                  dispersion={0.14}
                  rimIntensity={0.6}
                />
              </div>
              <IconButton
                label={ytActive ? "Mở lại video YouTube" : "Mở màn hình bài hát"}
                onClick={openActivePlayer}
              >
                <Maximize2 size={16} />
              </IconButton>
            </div>

            <MobileMiniProgress fallbackDuration={footerTrack.duration} youtube={ytActive} />

            <IconButton
              className="mobile-queue"
              label="Mở hàng đợi trên điện thoại"
              onClick={() => {
                if (page === "youtube" && !query.trim()) {
                  setPage("home");
                }
                setRightTab("queue");
                setRightOpen(true);
              }}
            >
              <ListMusic size={19} />
            </IconButton>
          </footer>
        </GlassPanel>

        <nav className="mobile-nav" aria-label="Điều hướng điện thoại">
          <GlassWidgetCard
            gpuCss
            blur={8}
            tint={0.36}
            className="mobile-nav-glass rounded-full"
          >
            <button
              type="button"
              className={page === "home" ? "selected" : ""}
              onClick={() => navigate("home")}
            >
              <Home size={20} />
              <span>Trang chủ</span>
            </button>
            <button
              type="button"
              className={page === "youtube" ? "selected" : ""}
              onClick={() => navigate("youtube")}
            >
              <Tv size={20} />
              <span>YouTube</span>
            </button>
            <button
              type="button"
              className={page === "search" ? "selected" : ""}
              onClick={() => navigate("search")}
            >
              <Search size={20} />
              <span>Khám phá</span>
            </button>
            <button
              type="button"
              className={page === "widgets" ? "selected" : ""}
              onClick={() => navigate("widgets")}
            >
              <LayoutGrid size={20} />
              <span>Widget</span>
            </button>
            <button
              type="button"
              className={
                page === "library" || page === "favorites" ? "selected" : ""
              }
              onClick={() => navigate("library")}
            >
              <Library size={20} />
              <span>Thư viện</span>
            </button>
          </GlassWidgetCard>
        </nav>

        {fullPlayer && (
          <FullPlayerModal
            dialogRef={fullPlayerDialog}
            current={current}
            queue={queue}
            playing={playing}
            duration={duration}
            liked={liked}
            shuffle={shuffle}
            repeatMode={repeatMode}
            autoRadio={autoRadio}
            analyser={analyser}
            reduced={effectiveReducedMotion}
            auraTheme={auraTheme}
            customAuraColor={customAuraColor}
            trackAccent={trackAccent}
            eqPreset={eqPreset}
            eqBands={eqBands}
            sleepMinutes={sleepMinutes}
            sleepRemainingSec={sleepRemainingSec}
            lyricsData={lyricsData}
            activeTab={fullPlayerTab}
            isAndroid={android}
            lyricsPinned={pinnedWidgets.includes("lyrics")}
            sourceLabel={
              current.id.startsWith("yt:")
                ? "YouTube · Phát trong DMusic"
                : online(current)
                  ? "YouTube Music · Phát trong DMusic"
                  : directSoundCloud(current)
                    ? "SoundCloud · Phát trong DMusic"
                    : directAudius(current)
                      ? "Audius · Phát trong DMusic"
                      : current.url || persistentLocal(current)
                        ? "Tệp âm thanh trên thiết bị"
                        : "Bài hát minh họa"
            }
            onChangeTab={setFullPlayerTab}
            onClose={() => setFullPlayer(false)}
            onTogglePlay={togglePlay}
            onSkip={skip}
            onSeek={seekTo}
            onToggleFavorite={toggleFavorite}
            onToggleShuffle={toggleShuffleMode}
            onCycleRepeat={cycleRepeatMode}
            onToggleAutoRadio={toggleAutoRadioMode}
            onChooseTrack={(t) => choose(t)}
            onRemoveQueuedTrack={(id, index) =>
              nativeActions.current.removeQueuedTrack(id, index)
            }
            onSelectEqPreset={selectEqPreset}
            onSetSleepMinutes={setSleepMinutes}
            onPinLyricsWidget={() => pinSystemWidget("lyrics")}
            onRetryLyrics={() => {
              lyricsCacheRef.current.clear();
              setLyricsRevision((r) => r + 1);
            }}
          />
        )}

        {native && !android && (
          <CloseWindowModal
            open={closeModalOpen}
            accentColor={activeTheme.accent}
            onClose={() => setCloseModalOpen(false)}
            onSelect={async (action, remember) => {
              setCloseModalOpen(false);
              if (remember) {
                setCloseBehavior(action);
                try {
                  await backend.setCloseBehavior(action);
                } catch {
                  // still honor immediate user choice
                }
              }
              if (action === "tray") {
                await backend.hideMainWindow().catch((e) => showNotice(backendMessage(e)));
              } else {
                await backend.quitApp().catch((e) => showNotice(backendMessage(e)));
              }
            }}
          />
        )}

        <GlassToaster
          side="bottom"
          align="center"
          offset={110}
          labels={{ less: "Thu gọn", clear: "Xóa hết" }}
        />

        {notice && reduced && (
          <div className="toast" role="status" aria-live="polite">
            <Bell size={18} />
            <span>{notice}</span>
            <IconButton label="Đóng thông báo" onClick={() => setNotice("")}>
              <X size={16} />
            </IconButton>
          </div>
        )}
      </div>
    </GlassEffectsProvider>
  );
}
