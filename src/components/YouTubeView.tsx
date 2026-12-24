import { createPortal } from "react-dom";
import { YouTubeLiveChat } from "./YouTubeLiveChat";
import {
  mergeSubscriptionChannelVideos,
  resolveWatchIsLive,
} from "../youtubeSubscriptionVideos";
import { createYouTubeWatchRequests } from "../youtubeWatchRequests";
import { useBackHandler } from "../backNavigation";
import { youtubeTimeStore } from "../playbackTime";
import type { YouTubePlaybackControls, YouTubePlaybackState } from "../youtubePlayback";
import { createInlineVideoSurfaceWriter, enqueueNativePlaybackWrite } from "../androidPlaybackLifecycle";
import {
  memo,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  ArrowLeft,
  BellPlus,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Copy,
  ExternalLink,
  Flame,
  LogOut,
  Maximize2,
  Minimize2,
  MoreHorizontal,
  Music,
  Pause,
  Play,
  RefreshCw,
  Scan,
  Search,
  Settings,
  SkipBack,
  SkipForward,
  Subtitles,
  ThumbsDown,
  ThumbsUp,
  Tv,
  Users,
  Volume1,
  Volume2,
  VolumeX,
  X,
} from "lucide-react";
import { androidSleepFence } from "../androidPlaybackLifecycle";
import {
  backend,
  backendMessage,
  android,
  native,
  type DeArrowBranding,
  type GoogleOAuthConfig,
  type GoogleOAuthStatus,
  type RydVotes,
  type SponsorSegment,
  type StreamBackendMode,
  type Subscription,
  type VideoPlayback,
  type YtChannel,
  type YtChannelPage,
  type YtCommentPage,
  type YtFeedResult,
  type YtSearchKind,
  type YtTvDeviceCode,
  type YtTvStatus,
  type YtVideo,
  type YtWatchDetail,
} from "../backend";
import {
  applyDeArrow,
  computeSponsorMarkers,
  loadDeArrowEnabled,
  loadSponsorModes,
  saveDeArrowEnabled,
  saveSponsorModes,
  SPONSOR_CATEGORIES,
  sponsorLabel,
  type SponsorMode,
} from "../youtubeExtras";
import { art, time } from "../data";
import {
  computeStableVolumeGain,
  configureLimiterNode,
  YOUTUBE_LIMITER_CONFIG,
} from "../audioPipeline";
import {
  GlassButton,
  GlassPopover,
  GlassPopoverClose,
  GlassPopoverContent,
  GlassPopoverTrigger,
  GlassTabs,
} from "./GlassControls";

function GoogleLogoSvg() {
  return (
    <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true">
      <path
        fill="#4285F4"
        d="M23.49 12.27c0-.79-.07-1.54-.19-2.27H12v4.51h6.47c-.29 1.48-1.14 2.73-2.4 3.58v3h3.86c2.26-2.09 3.56-5.17 3.56-8.82z"
      />
      <path
        fill="#34A853"
        d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.86-3c-1.08.72-2.45 1.16-4.07 1.16-3.13 0-5.78-2.11-6.73-4.96H1.29v3.09C3.26 21.3 7.31 24 12 24z"
      />
      <path
        fill="#FBBC05"
        d="M5.27 14.29c-.25-.72-.38-1.49-.38-2.29s.14-1.57.38-2.29V6.62H1.29C.47 8.24 0 10.06 0 12s.47 3.76 1.29 5.38l3.98-3.09z"
      />
      <path
        fill="#EA4335"
        d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.31 0 3.26 2.7 1.29 6.62l3.98 3.09c.95-2.85 3.6-4.96 6.73-4.96z"
      />
    </svg>
  );
}

type YtTab = "home" | "subscriptions" | "music";

const DEMO_VIDEOS: YtVideo[] = [
  {
    id: "7u4g483WTzw",
    title: "Chúng Ta Của Hiện Tại · Phiên bản Acoustic & Studio Live",
    channelId: "UClyA28-01x4z60eWQ2kiKCg",
    channelName: "Sơn Tùng M-TP Official",
    channelAvatar: art.city,
    channelVerified: true,
    thumbnail: art.city,
    duration: 302,
    viewCount: 18500000,
    publishedAt: 1765000000,
    publishedText: "2 tuần trước",
    isLive: false,
  },
  {
    id: "zoEtcR5EW08",
    title: "Bước Qua Mùa Cô Đơn · Live Session giữa rừng thông",
    channelId: "UCpQ7T4P0L8z2wQvU0R2eWQA",
    channelName: "Vũ. Official",
    channelAvatar: art.forest,
    channelVerified: true,
    thumbnail: art.forest,
    duration: 286,
    viewCount: 4200000,
    publishedAt: 1764800000,
    publishedText: "3 tuần trước",
    isLive: false,
  },
  {
    id: "jNQXAC9IVRw",
    title: "Livestream Giao Lưu Cùng Anh Em · Tui Tên Bô Live",
    channelId: "UC_x5XG1OV2P6uZZ5FSM9Ttw",
    channelName: "Tui Tên Bô",
    channelAvatar: art.night,
    channelVerified: true,
    thumbnail: art.night,
    duration: 0,
    viewCount: 17510,
    publishedAt: 1765200000,
    publishedText: "Đang phát trực tiếp",
    isLive: true,
  },
  {
    id: "dQw4w9WgXcQ",
    title: "Giai Điệu Hoàng Hôn · Acoustic Guitar & Piano",
    channelId: "UCXuqSBlHAE6Xw-yeJA0Tunw",
    channelName: "Madihu Studio",
    channelAvatar: art.sunset,
    channelVerified: true,
    thumbnail: art.sunset,
    duration: 234,
    viewCount: 1950000,
    publishedAt: 1764100000,
    publishedText: "1 tháng trước",
    isLive: false,
  },
];

function formatViews(views: number | null | undefined): string {
  if (!views || views <= 0) return "";
  if (views >= 1_000_000_000)
    return `${(views / 1_000_000_000).toFixed(1).replace(".0", "")} Tỷ lượt xem`;
  if (views >= 1_000_000)
    return `${(views / 1_000_000).toFixed(1).replace(".0", "")} Tr lượt xem`;
  if (views >= 1_000)
    return `${(views / 1_000).toFixed(1).replace(".0", "")} N lượt xem`;
  return `${views} lượt xem`;
}

function formatCompactCount(count: number | null | undefined): string {
  if (!count || count <= 0) return "";
  if (count >= 1_000_000)
    return `${(count / 1_000_000).toFixed(1).replace(".0", "")} Tr`;
  if (count >= 1_000)
    return `${(count / 1_000).toFixed(1).replace(".0", "")} N`;
  return `${count}`;
}

function formatSubsCount(count: number | null | undefined): string {
  if (!count || count <= 0) return "";
  if (count >= 1_000_000)
    return `${(count / 1_000_000).toFixed(2).replace(/\.?0+$/, "")} Tr người đăng ký`;
  if (count >= 1_000)
    return `${(count / 1_000).toFixed(1).replace(".0", "")} N người đăng ký`;
  return `${count} người đăng ký`;
}

function YtImage({
  src,
  alt = "",
  className,
  loading,
}: {
  src?: string;
  alt?: string;
  className?: string;
  loading?: "lazy" | "eager";
}) {
  const [failed, setFailed] = useState<string>();
  const resolved = src && src !== failed ? src : art.placeholder;
  return (
    <img
      src={resolved}
      alt={alt}
      className={className}
      loading={loading}
      referrerPolicy="no-referrer"
      onError={() => {
        if (resolved !== art.placeholder) setFailed(resolved);
      }}
    />
  );
}

function formatYtTime(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return "0:00";
  const total = Math.floor(seconds);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  if (h > 0) {
    return `${h}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
  }
  return `${m}:${String(s).padStart(2, "0")}`;
}

function readBoolPref(key: string, fallback: boolean): boolean {
  try {
    const raw = localStorage.getItem(key);
    if (raw === null) return fallback;
    return raw === "1" || raw === "true";
  } catch {
    return fallback;
  }
}

function writeBoolPref(key: string, val: boolean) {
  try {
    localStorage.setItem(key, val ? "1" : "0");
  } catch {
    // ignore storage errors
  }
}

const DEFAULT_YT_AUTOPLAY = true;

function loadDemoSubs(): Subscription[] {
  try {
    const raw = localStorage.getItem("dmusic-yt-subs");
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export const YouTubeView = memo(function YouTubeView({
  activeTab = true,
  pauseSignal = 0,
  accent,
  onPauseAudio,
  onNotify,
  onScrollToTop,
  onRegisterRefresh,
  onRestoreTab,
  onMiniStateChange,
  onWatchOpenChange,
  playbackControlRef,
  onPlaybackChange,
  openWatchRequest,
}: {
  activeTab?: boolean;
  pauseSignal?: number;
  accent: string;
  onPauseAudio: () => void;
  onNotify: (msg: string) => void;
  onScrollToTop: () => void;
  onRegisterRefresh?: (handler: (() => Promise<void>) | null) => void;
  onRestoreTab?: () => void;
  onMiniStateChange?: (active: boolean) => void;
  onWatchOpenChange?: (openFullWatch: boolean) => void;
  playbackControlRef?: React.MutableRefObject<YouTubePlaybackControls | null>;
  onPlaybackChange?: (state: YouTubePlaybackState | null) => void;
  openWatchRequest?: { video: YtVideo; seq: number } | null;
}) {
  const [tab, setTab] = useState<YtTab>("home");
  const [searchInput, setSearchInput] = useState("");
  const [searchQuery, setSearchQuery] = useState("");
  const [searchKind, setSearchKind] = useState<YtSearchKind>("videos");

  const [trending, setTrending] = useState<YtFeedResult>();
  const [subsFeedSnapshot, setSubsFeedSnapshot] = useState<{
    feed: YtFeedResult;
    liveOrder: number;
  }>();
  const subsFeed = subsFeedSnapshot?.feed;
  const [searchResult, setSearchResult] = useState<YtFeedResult>();

  const [subscriptions, setSubscriptions] = useState<Subscription[]>(() =>
    native ? [] : loadDemoSubs(),
  );
  const [selectedChannelId, setSelectedChannelId] = useState<string | null>(
    null,
  );
  const [channelPillCache, setChannelPillCache] = useState<
    Record<string, { videos: YtVideo[]; request: number; liveOrder: number; complete: boolean }>
  >({});
  const [channelPillLoading, setChannelPillLoading] = useState(false);
  const selectedPillComplete = selectedChannelId !== null && channelPillCache[selectedChannelId]?.complete === true;

  const [channelPage, setChannelPage] = useState<YtChannelPage | null>(null);
  const [openingChannel, setOpeningChannel] = useState(false);
  const openVideoEpoch = useRef(0);
  const [watching, setWatching] = useState<YtVideo | null>(null);
  const [watchDetail, setWatchDetail] = useState<YtWatchDetail | null>(null);
  const [descExpanded, setDescExpanded] = useState(false);
  const [minimized, setMinimized] = useState(false);
  const [playerFullscreen, setPlayerFullscreen] = useState(false);
  const [slotRect, setSlotRect] = useState<{
    left: number;
    top: number;
    width: number;
    height: number;
    clipTop: number;
    clipBottom: number;
  } | null>(null);
  const [miniCorner, setMiniCorner] = useState<"br" | "bl" | "tr" | "tl">("br");
  const [miniDragPos, setMiniDragPos] = useState<{ x: number; y: number } | null>(null);
  const playerSlotRef = useRef<HTMLDivElement>(null);
  const localPlayerCtrlRef = useRef<YouTubePlaybackControls | null>(null);
  const playerCtrlRef = playbackControlRef ?? localPlayerCtrlRef;
  const miniDragRef = useRef<{
    active: boolean;
    dragging: boolean;
    startX: number;
    startY: number;
    originLeft: number;
    originTop: number;
    width: number;
    height: number;
  }>({
    active: false,
    dragging: false,
    startX: 0,
    startY: 0,
    originLeft: 0,
    originTop: 0,
    width: 0,
    height: 0,
  });
  const miniSuppressExpandRef = useRef(0);

  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  const [oauthOpen, setOauthOpen] = useState(false);
  const [oauthSyncing, setOauthSyncing] = useState(false);
  const [googleStatus, setGoogleStatus] = useState<GoogleOAuthStatus | null>(null);
  const [oauthConfig, setOauthConfig] = useState<GoogleOAuthConfig>({
    clientId: "",
    clientSecret: "",
  });

  const [tvStatus, setTvStatus] = useState<YtTvStatus | null>(null);
  const [tvLoginCode, setTvLoginCode] = useState<YtTvDeviceCode | null>(null);
  const [tvPolling, setTvPolling] = useState(false);
  const [musicFeed, setMusicFeed] = useState<YtFeedResult>();
  const [loadingMore, setLoadingMore] = useState(false);
  const [rydVotes, setRydVotes] = useState<RydVotes | null>(null);
  const [likeState, setLikeState] = useState<"none" | "like" | "dislike">("none");
  const [includeShorts, setIncludeShorts] = useState(false);
  const [suggestions, setSuggestions] = useState<string[]>([]);
  const [suggestOpen, setSuggestOpen] = useState(false);
  const [commentsPage, setCommentsPage] = useState<YtCommentPage | null>(null);
  const [commentsSort, setCommentsSort] = useState<"top" | "newest">("top");
  const [commentsOpen, setCommentsOpen] = useState(false);
  const [commentsLoading, setCommentsLoading] = useState(false);
  const [deArrowEnabled, setDeArrowEnabled] = useState<boolean>(() =>
    loadDeArrowEnabled(),
  );
  const [deArrowMap, setDeArrowMap] = useState<Record<string, DeArrowBranding>>({});
  const hoverPrefetchTimerRef = useRef<number | null>(null);
  const tvPollTimerRef = useRef<number | null>(null);

  const feedReqRef = useRef(0);
  const feedPageRequestRef = useRef<number | null>(null);
  const commentsReqRef = useRef(0);
  const voteReqRef = useRef(0);
  const votePendingRef = useRef(false);
  const [votePending, setVotePending] = useState(false);
  const beginFeedLoad = useCallback(() => {
    feedPageRequestRef.current = null;
    setLoadingMore(false);
    return ++feedReqRef.current;
  }, []);
  const liveEvidenceRequest = useRef(0);
  const [watchRequests] = useState(createYouTubeWatchRequests);
  useEffect(() => () => watchRequests.close(), [watchRequests]);
  const channelReqRef = useRef(0);
  const watchHistoryRef = useRef<YtVideo[]>([]);
  const [hasPrevVideo, setHasPrevVideo] = useState(false);

  const subIds = useMemo(
    () => new Set(subscriptions.map((s) => s.channelId)),
    [subscriptions],
  );

  const syncDemoSubs = useCallback((next: Subscription[]) => {
    setSubscriptions(next);
    if (!native) {
      localStorage.setItem("dmusic-yt-subs", JSON.stringify(next));
    }
  }, []);

  const tvAccountEpochRef = useRef(0);
  const [tvAccountRevision, setTvAccountRevision] = useState(0);
  const appliedFeedRevisionRef = useRef(0);
  const [subscriptionSyncRevision, setSubscriptionSyncRevision] = useState(0);
  const appliedSubSyncRevision = useRef(0);
  const visibleSubSyncRevision = tab === "subscriptions" && !searchQuery ? subscriptionSyncRevision : 0;
  const resetTvFeeds = useCallback(() => {
    ++tvAccountEpochRef.current;
    beginFeedLoad(); // Discard pending root and continuation responses for the old account.
    setTrending(undefined);
    setSubsFeedSnapshot(undefined);
    setMusicFeed(undefined);
    setSearchResult(undefined);
    setSuggestions([]);
    setSelectedChannelId(null);
    setChannelPillCache({});
    setChannelPillLoading(false);
    setTvAccountRevision(tvAccountEpochRef.current);
  }, [beginFeedLoad]);

  const loadSubscriptions = useCallback(async () => {
    const accountEpoch = tvAccountEpochRef.current;
    if (!native) {
      setSubscriptions(loadDemoSubs());
      return;
    }
    try {
      const [list, status, tv] = await Promise.all([
        backend.subscriptions(),
        backend.googleStatus(),
        backend.ytTvStatus().catch(() => null),
      ]);
      setGoogleStatus(status);
      if (tvAccountEpochRef.current === accountEpoch) {
        setSubscriptions(list);
        if (tv) setTvStatus(tv);
      }
    } catch (e) {
      if (tvAccountEpochRef.current === accountEpoch) onNotify(backendMessage(e));
    }
  }, [onNotify]);

  const tvPollGenRef = useRef(0);
  const deArrowRequestedRef = useRef(new Set<string>());
  const rydReqRef = useRef(0);
  const [tvDisconnecting, setTvDisconnecting] = useState(false);
  const tvDisconnectPendingRef = useRef(false);
  const watchingIdRef = useRef("");
  watchingIdRef.current = watching?.id ?? "";

  const stopTvPoll = useCallback(() => {
    tvPollGenRef.current += 1;
    if (tvPollTimerRef.current) {
      window.clearTimeout(tvPollTimerRef.current);
      tvPollTimerRef.current = null;
    }
    setTvPolling(false);
  }, []);

  useEffect(() => () => stopTvPoll(), [stopTvPoll]);
  useEffect(() => () => {
    if (hoverPrefetchTimerRef.current) {
      window.clearTimeout(hoverPrefetchTimerRef.current);
    }
  }, []);

  useEffect(() => {
    const onDeArrowToggle = (ev: Event) => {
      const enabled = Boolean((ev as CustomEvent<boolean>).detail);
      setDeArrowEnabled(enabled);
    };
    window.addEventListener("dmusic-yt-dearrow-changed", onDeArrowToggle);
    return () =>
      window.removeEventListener("dmusic-yt-dearrow-changed", onDeArrowToggle);
  }, []);

  const loadMusicFeed = useCallback(async (refresh = false) => {
    const req = beginFeedLoad();
    setLoading(true);
    setError("");
    if (!native) {
      setMusicFeed({ videos: DEMO_VIDEOS, channels: [], source: "live", feedOrigin: "tv_music" });
      setLoading(false);
      return;
    }
    try {
      const res = await backend.ytMusicFeed(refresh);
      if (feedReqRef.current === req) setMusicFeed(res);
    } catch (e) {
      if (feedReqRef.current === req) setError(backendMessage(e));
    } finally {
      if (feedReqRef.current === req) setLoading(false);
    }
  }, [beginFeedLoad]);

  const startTvLogin = useCallback(async () => {
    stopTvPoll();
    if (!native) {
      onNotify("Kết nối YouTube TV chỉ khả dụng trong ứng dụng DMusic.");
      return;
    }
    try {
      const gen = tvPollGenRef.current;
      const code = await backend.ytTvStartLogin();
      if (tvPollGenRef.current !== gen) return;
      setTvLoginCode(code);
      setTvPolling(true);
      void backend.openExternalUrl(code.verificationUrl).catch(() => {
        window.open(code.verificationUrl, "_blank", "noopener,noreferrer");
      });
      let pollIntervalMs = Math.max(3, code.interval || 5) * 1000;
      const pollOnce = async () => {
        if (tvPollGenRef.current !== gen) return;
        try {
          const res = await backend.ytTvPollLogin(code.deviceCode);
          if (tvPollGenRef.current !== gen) return;
          if (res.status === "approved") {
            stopTvPoll();
            setTvLoginCode(null);
            const loginGen = tvPollGenRef.current;
            const nextStatus = await backend.ytTvStatus();
            if (tvPollGenRef.current !== loginGen) return;
            setTvStatus(nextStatus);
            resetTvFeeds();
            onNotify(
              `Đã kết nối YouTube TV${res.account?.name ? ` (${res.account.name})` : ""}! Trang chủ & Kênh đăng ký sẽ lấy feed thật.`,
            );
            try {
              const synced = await backend.ytTvSyncChannels();
              if (tvPollGenRef.current === loginGen) setSubscriptions(synced);
            } catch {
              if (tvPollGenRef.current === loginGen) {
                onNotify("Đã kết nối nhưng chưa đồng bộ được danh sách kênh YouTube TV.");
              }
            }
            return;
          }
          if (res.status === "expired" || res.status === "denied" || res.status === "error") {
            stopTvPoll();
            setTvLoginCode(null);
            onNotify(
              res.status === "denied"
                ? "Bạn đã hủy cấp quyền YouTube TV."
                : res.status === "expired"
                  ? "Mã kích hoạt YouTube TV đã hết hạn. Hãy thử lại."
                  : `Không thể xác thực YouTube TV${res.error ? ` (${res.error})` : ""}. Hãy thử lại sau.`,
            );
            return;
          }
          if (res.status === "slow_down") {
            pollIntervalMs += 5000;
          }
          tvPollTimerRef.current = window.setTimeout(
            () => void pollOnce(),
            pollIntervalMs,
          );
        } catch {
          if (tvPollGenRef.current !== gen) return;
          tvPollTimerRef.current = window.setTimeout(
            () => void pollOnce(),
            pollIntervalMs + 2000,
          );
        }
      };
      tvPollTimerRef.current = window.setTimeout(() => void pollOnce(), pollIntervalMs);
    } catch (e) {
      stopTvPoll();
      onNotify(backendMessage(e));
    }
  }, [stopTvPoll, resetTvFeeds, onNotify]);

  const handleTvDisconnect = useCallback(async () => {
    if (tvDisconnectPendingRef.current) return;
    tvDisconnectPendingRef.current = true;
    setTvDisconnecting(true);
    stopTvPoll();
    try {
      await backend.ytTvDisconnect();
      setTvStatus({ connected: false, account: null, lastSyncedAt: null });
      resetTvFeeds();
      setTab((current) => current === "music" ? "home" : current);
      onNotify("Đã ngắt YouTube TV. Đang dùng feed dự phòng.");
    } catch (e) {
      onNotify(backendMessage(e));
    } finally {
      tvDisconnectPendingRef.current = false;
      setTvDisconnecting(false);
    }
  }, [stopTvPoll, resetTvFeeds, onNotify]);

  const handleTvSyncChannels = useCallback(async () => {
    const accountEpoch = tvAccountEpochRef.current;
    setOauthSyncing(true);
    try {
      const next = await backend.ytTvSyncChannels();
      if (tvAccountEpochRef.current !== accountEpoch) return;
      setSubscriptions(next);
      // Even an unchanged channel list can have new videos. Only invalidate the
      // subscriptions view: a delayed sync must not displace Home or a search.
      setSubscriptionSyncRevision((revision) => revision + 1);
      onNotify(`Đã đồng bộ YouTube TV. Hiện có ${next.length} kênh trên máy.`);
    } catch (e) {
      if (tvAccountEpochRef.current === accountEpoch) onNotify(backendMessage(e));
    } finally {
      if (tvAccountEpochRef.current === accountEpoch) setOauthSyncing(false);
    }
  }, [onNotify]);

  const loadTrending = useCallback(async (refresh = false) => {
    const req = beginFeedLoad();
    setLoading(true);
    setError("");
    if (!native) {
      setTrending({ videos: DEMO_VIDEOS, channels: [], source: "live" });
      setLoading(false);
      return;
    }
    try {
      const res = await backend.ytHome(refresh);
      if (feedReqRef.current === req) setTrending(res);
    } catch (e) {
      if (feedReqRef.current === req) setError(backendMessage(e));
    } finally {
      if (feedReqRef.current === req) setLoading(false);
    }
  }, [beginFeedLoad]);

  const loadSubsFeed = useCallback(async (refresh = false, shorts = includeShorts) => {
    const req = beginFeedLoad();
    const liveRequest = ++liveEvidenceRequest.current;
    setLoading(true);
    setError("");
    if (!native) {
      const list = loadDemoSubs();
      const ids = new Set(list.map((s) => s.channelId));
      setSubsFeedSnapshot({
        feed: {
          videos: DEMO_VIDEOS.filter((v) => ids.has(v.channelId)),
          channels: [],
          source: "live",
        },
        liveOrder: liveRequest,
      });
      setLoading(false);
      return;
    }
    try {
      const res = await backend.ytSubscriptionsFeed(refresh, shorts);
      if (feedReqRef.current === req) {
        setSubsFeedSnapshot({
          feed: res,
          liveOrder: res.source === "live" ? liveRequest : 0,
        });
      }
    } catch (e) {
      if (feedReqRef.current === req) setError(backendMessage(e));
    } finally {
      if (feedReqRef.current === req) setLoading(false);
    }
  }, [includeShorts, beginFeedLoad]);

  const runSearch = useCallback(
    async (q: string, kind: YtSearchKind, refresh = false) => {
      const trimmed = q.trim();
      if (!trimmed) {
        setSearchResult(undefined);
        return;
      }
      const req = beginFeedLoad();
      setSearchResult(undefined);
      setLoading(true);
      setError("");
      if (!native) {
        const norm = trimmed.toLowerCase();
        const vids = DEMO_VIDEOS.filter(
          (v) =>
            v.title.toLowerCase().includes(norm) ||
            v.channelName.toLowerCase().includes(norm),
        );
        const chans: YtChannel[] = DEMO_VIDEOS.filter((v) =>
          v.channelName.toLowerCase().includes(norm),
        ).map((v) => ({
          id: v.channelId,
          name: v.channelName,
          handle: null,
          avatar: v.channelAvatar,
          banner: "",
          subscriberCount: 1200000,
          videoCount: 48,
          description: "",
          verified: v.channelVerified,
        }));
        setSearchResult({
          videos: kind === "videos" ? vids : [],
          channels: kind === "channels" ? chans : [],
          source: "live",
        });
        setLoading(false);
        return;
      }
      try {
        const res = await backend.ytSearch(trimmed, kind, refresh);
        if (feedReqRef.current === req) setSearchResult(res);
      } catch (e) {
        if (feedReqRef.current === req) setError(backendMessage(e));
      } finally {
        if (feedReqRef.current === req) setLoading(false);
      }
    },
    [beginFeedLoad],
  );

  const cacheChannelPill = useCallback((page: YtChannelPage, request: number) => {
    const id = page.channel.id;
    const complete = page.liveTabComplete !== false && page.source !== "stale_cache";
    setChannelPillCache((previous) => {
      if ((previous[id]?.request ?? 0) > request) return previous;
      return {
        ...previous,
        [id]: {
          videos: page.videos,
          request,
          liveOrder: page.source === "live" && complete ? request : 0,
          complete,
        },
      };
    });
  }, []);

  useEffect(() => {
    void loadSubscriptions();
  }, [loadSubscriptions]);

  useEffect(() => {
    const refresh = appliedFeedRevisionRef.current !== tvAccountRevision;
    appliedFeedRevisionRef.current = tvAccountRevision;
    if (searchQuery) {
      void runSearch(searchQuery, searchKind, refresh);
      return;
    }
    if (tab === "home") {
      void loadTrending(refresh);
    } else if (tab === "music") {
      void loadMusicFeed(refresh);
    } else {
      const synced = appliedSubSyncRevision.current !== visibleSubSyncRevision;
      appliedSubSyncRevision.current = visibleSubSyncRevision;
      void loadSubsFeed(refresh || synced);
    }
  }, [tab, searchQuery, searchKind, tvAccountRevision, visibleSubSyncRevision, loadTrending, loadSubsFeed, loadMusicFeed, runSearch]);

  useEffect(() => {
    if (
      !native ||
      tab !== "subscriptions" ||
      searchQuery ||
      !selectedChannelId ||
      selectedPillComplete
    ) {
      return;
    }
    let cancelled = false;
    const liveRequest = ++liveEvidenceRequest.current;
    setChannelPillLoading(true);
    void backend
      .ytChannel(selectedChannelId, false)
      .then((page) => {
        if (!cancelled) cacheChannelPill(page, liveRequest);
      })
      .catch(() => {})
      .finally(() => {
        if (!cancelled) setChannelPillLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [tab, searchQuery, selectedChannelId, selectedPillComplete, cacheChannelPill]);

  async function toggleSubscribe(channel: {
    channelId: string;
    name: string;
    avatar?: string;
    handle?: string | null;
  }) {
    if (!channel.channelId) return;
    const isSub = subIds.has(channel.channelId);
    if (!native) {
      const next = isSub
        ? subscriptions.filter((s) => s.channelId !== channel.channelId)
        : [
            {
              channelId: channel.channelId,
              name: channel.name,
              avatar: channel.avatar ?? "",
              handle: channel.handle ?? "",
              subscribedAt: Math.floor(Date.now() / 1000),
            },
            ...subscriptions,
          ];
      syncDemoSubs(next);
      onNotify(
        isSub
          ? `Đã hủy đăng ký ${channel.name}`
          : `Đã đăng ký ${channel.name}`,
      );
      if (tab === "subscriptions") void loadSubsFeed(true);
      return;
    }

    const accountEpoch = tvAccountEpochRef.current;
    try {
      const next = isSub
        ? await backend.unsubscribe(channel.channelId)
        : await backend.subscribe({
            channelId: channel.channelId,
            name: channel.name,
            avatar: channel.avatar ?? "",
            handle: channel.handle ?? "",
            subscribedAt: 0,
          });
      if (tvAccountEpochRef.current !== accountEpoch) return;
      setSubscriptions(next);
      if (tab === "subscriptions" && !searchQuery) {
        setSubscriptionSyncRevision((revision) => revision + 1);
      }
      if (tvStatus?.connected) {
        try {
          await backend.ytTvSubscribeChannel(channel.channelId, !isSub);
        } catch {
          if (tvAccountEpochRef.current !== accountEpoch) return;
          onNotify(`Đã ${isSub ? "hủy đăng ký" : "đăng ký"} ${channel.name} trên máy; chưa đồng bộ lên YouTube TV.`);
          return;
        }
      }
      if (tvAccountEpochRef.current !== accountEpoch) return;
      onNotify(
        isSub
          ? `Đã hủy đăng ký ${channel.name}`
          : `Đã đăng ký ${channel.name}`,
      );
    } catch (e) {
      if (tvAccountEpochRef.current === accountEpoch) onNotify(backendMessage(e));
    }
  }

  async function openChannel(channelIdOrUrl: string) {
    if (!channelIdOrUrl) return;
    onScrollToTop();
    const request = ++channelReqRef.current;
    setOpeningChannel(true);
    if (watching) setMinimized(true);
    setError("");
    setLoading(true);
    if (!native) {
      const match =
        DEMO_VIDEOS.find((v) => v.channelId === channelIdOrUrl) ??
        DEMO_VIDEOS[0];
      setChannelPage({
        channel: {
          id: match.channelId,
          name: match.channelName,
          handle: "@demo",
          avatar: match.channelAvatar,
          banner: "",
          subscriberCount: 1500000,
          videoCount: 42,
          description: "",
          verified: match.channelVerified,
        },
        videos: DEMO_VIDEOS.filter((v) => v.channelId === match.channelId),
        source: "live",
      });
      setOpeningChannel(false);
      setLoading(false);
      return;
    }
    const liveRequest = ++liveEvidenceRequest.current;
    try {
      const page = await backend.ytChannel(channelIdOrUrl, false);
      if (request === channelReqRef.current) {
        setChannelPage(page);
        cacheChannelPill(page, liveRequest);
      }
    } catch (e) {
      if (request === channelReqRef.current) setError(backendMessage(e));
    } finally {
      if (request === channelReqRef.current) {
        setOpeningChannel(false);
        setLoading(false);
      }
    }
  }

  function closeChannel() {
    channelReqRef.current++;
    setOpeningChannel(false);
    setLoading(false);
    setChannelPage(null);
  }

  async function handleGoogleOAuthSync(e?: React.FormEvent, switchAccount = false) {
    e?.preventDefault();
    if (!native) {
      onNotify("Đăng nhập Google khả dụng trong bản Windows và Android.");
      return;
    }
    const useOverride = Boolean(e && !googleStatus?.configured);
    const trimmedId = oauthConfig.clientId.trim();
    if (!trimmedId && !googleStatus?.configured) { setOauthOpen(true); return; }
    setOauthSyncing(true);
    try {
      const override = useOverride && trimmedId ? { clientId: trimmedId, clientSecret: oauthConfig.clientSecret.trim() } : undefined;
      const next = await backend.syncGoogleSubscriptions(override, switchAccount);
      setGoogleStatus(await backend.googleStatus());
      setSelectedChannelId(null);
      setSearchQuery("");
      setSearchInput("");
      setSubscriptions(next);
      setOauthOpen(false);
      setTab("subscriptions");
      onNotify(`Đã đồng bộ ${next.length} kênh từ tài khoản Google.`);
      void loadSubsFeed(true);
    } catch (err) {
      onNotify(backendMessage(err));
    } finally {
      setOauthSyncing(false);
    }
  }

  function openWatch(video: YtVideo, opts?: { fromHistory?: boolean }) {
    openVideoEpoch.current = androidSleepFence.capture();
    onPauseAudio();
    onScrollToTop();
    if (!opts?.fromHistory && watching && watching.id !== video.id) {
      watchHistoryRef.current = [...watchHistoryRef.current.slice(-19), watching];
      setHasPrevVideo(true);
    } else if (!watching) {
      watchHistoryRef.current = [];
      setHasPrevVideo(false);
    }
    if (tab !== "home") {
      setTab("home");
      setSearchQuery("");
      setSearchInput("");
    }
    setWatching(video);
    setMinimized(false);
    setSuggestOpen(false);
    setWatchDetail((prev) => (prev?.id === video.id ? prev : null));
    setRydVotes(null);
    voteReqRef.current++;
    votePendingRef.current = false;
    setVotePending(false);
    setLikeState("none");
    commentsReqRef.current++;
    setCommentsLoading(false);
    setCommentsPage(null);
    setCommentsOpen(false);
    setCommentsSort("top");
    setDescExpanded(false);
    const req = watchRequests.open(video.id);
    if (!native) {
      setWatchDetail({
        id: video.id,
        title: video.title,
        description: "",
        channelId: video.channelId,
        channelName: video.channelName,
        channelAvatar: video.channelAvatar,
        channelSubscribers: 1800000,
        channelVerified: video.channelVerified,
        viewCount: video.viewCount ?? 0,
        likeCount: 42000,
        publishedText: video.publishedText,
        isLive: video.isLive,
        chapters: [],
        recommended: DEMO_VIDEOS.filter((v) => v.id !== video.id),
        source: "live",
      });
      return;
    }
    void backend
      .ytWatch(video.id, false)
      .then((detail) => {
        if (watchRequests.accept(req, detail)) setWatchDetail(detail);
      })
      .catch(() => {});
    const rydReq = ++rydReqRef.current;
    if (!video.isLive) {
      void backend
        .ytRydVotes(video.id)
        .then((votes) => {
          if (rydReqRef.current === rydReq && votes) setRydVotes(votes);
        })
        .catch(() => {});
    }
  }

  useEffect(() => {
    if (watching) onScrollToTop();
  }, [watching?.id, onScrollToTop]);

  useEffect(() => {
    if (channelPage) onScrollToTop();
  }, [channelPage?.channel.id, onScrollToTop]);

  const refreshActiveView = useCallback(async () => {
    if (watching) {
      if (!native) return;
      const req = watchRequests.refresh(watching.id);
      if (!req) return;
      try {
        const detail = await backend.ytWatch(watching.id, true);
        if (watchRequests.accept(req, detail)) setWatchDetail(detail);
      } catch (e) {
        if (watchRequests.shouldReportError(req)) onNotify(backendMessage(e));
      }
      return;
    }
    if (channelPage) {
      if (!native) return;
      const req = ++channelReqRef.current;
      const liveRequest = ++liveEvidenceRequest.current;
      try {
        const page = await backend.ytChannel(channelPage.channel.id, true);
        if (channelReqRef.current === req) {
          setChannelPage(page);
          cacheChannelPill(page, liveRequest);
        }
      } catch (e) {
        onNotify(backendMessage(e));
      }
      return;
    }
    if (searchQuery) {
      await runSearch(searchQuery, searchKind, true);
      return;
    }
    if (tab === "home") {
      await loadTrending(true);
      return;
    }
    if (tab === "music") {
      await loadMusicFeed(true);
      return;
    }
    const feedRequest = loadSubsFeed(true);
    if (native && selectedChannelId) {
      const liveRequest = ++liveEvidenceRequest.current;
      setChannelPillCache((previous) =>
        previous[selectedChannelId]
          ? { [selectedChannelId]: previous[selectedChannelId] }
          : {},
      );
      await Promise.all([
        feedRequest,
        backend.ytChannel(selectedChannelId, true)
          .then((page) => cacheChannelPill(page, liveRequest))
          .catch(() => {}),
      ]);
    } else {
      setChannelPillCache({});
      await feedRequest;
    }
  }, [
    watching,
    watchRequests,
    channelPage,
    searchQuery,
    searchKind,
    tab,
    selectedChannelId,
    cacheChannelPill,
    runSearch,
    loadTrending,
    loadMusicFeed,
    loadSubsFeed,
    onNotify,
  ]);

  useEffect(() => {
    if (!onRegisterRefresh) return;
    onRegisterRefresh(refreshActiveView);
    return () => onRegisterRefresh(null);
  }, [onRegisterRefresh, refreshActiveView]);

  function playPreviousVideo() {
    const prev = watchHistoryRef.current.pop();
    setHasPrevVideo(watchHistoryRef.current.length > 0);
    if (prev) {
      openWatch(prev, { fromHistory: true });
    }
  }

  function closeWatch() {
    playerCtrlRef.current?.pause();
    playerCtrlRef.current = null;
    onPlaybackChange?.(null);
    youtubeTimeStore.setTime(0, 0);
    watchRequests.close();
    rydReqRef.current++;
    commentsReqRef.current++;
    voteReqRef.current++;
    votePendingRef.current = false;
    setVotePending(false);
    setCommentsLoading(false);
    setWatching(null);
    setMinimized(false);
    setPlayerFullscreen(false);
    setSlotRect(null);
    setMiniDragPos(null);
    setWatchDetail(null);
    watchHistoryRef.current = [];
    setHasPrevVideo(false);
    document.documentElement.classList.remove("yt-is-fullscreen", "yt-native-hole");
    if (android) {
      void backend.setVideoFullscreen(false).catch(() => {});
    }
  }

  useEffect(() => {
    if (!openWatchRequest?.video?.id) return;
    openWatch(openWatchRequest.video);
  }, [openWatchRequest?.seq]);

  useEffect(() => {
    onMiniStateChange?.(Boolean(watching && minimized));
  }, [watching, minimized, onMiniStateChange]);

  useEffect(() => {
    onWatchOpenChange?.(Boolean(watching && !minimized && activeTab));
  }, [watching, minimized, activeTab, onWatchOpenChange]);

  useEffect(() => {
    if (!activeTab && watching && !minimized) {
      setMinimized(true);
    }
  }, [activeTab, watching, minimized]);

  useEffect(() => {
    return () => {
      onMiniStateChange?.(false);
      onWatchOpenChange?.(false);
    };
  }, [onMiniStateChange, onWatchOpenChange]);

  useEffect(() => {
    if (!watching || minimized || !activeTab) return;
    const slotEl = playerSlotRef.current;
    if (!slotEl) return;
    let rafId = 0;

    const measure = () => {
      rafId = 0;
      const r = slotEl.getBoundingClientRect();
      if (r.width <= 0 || r.height <= 0) return;
      const mainRect = document
        .getElementById("main-content")
        ?.getBoundingClientRect();
      const clipTop = mainRect ? Math.max(0, mainRect.top - r.top) : 0;
      const clipBottom = mainRect ? Math.max(0, r.bottom - mainRect.bottom) : 0;
      setSlotRect((prev) => {
        if (
          prev &&
          Math.abs(prev.left - r.left) < 0.5 &&
          Math.abs(prev.top - r.top) < 0.5 &&
          Math.abs(prev.width - r.width) < 0.5 &&
          Math.abs(prev.height - r.height) < 0.5 &&
          Math.abs(prev.clipTop - clipTop) < 0.5 &&
          Math.abs(prev.clipBottom - clipBottom) < 0.5
        ) {
          return prev;
        }
        return {
          left: r.left,
          top: r.top,
          width: r.width,
          height: r.height,
          clipTop,
          clipBottom,
        };
      });
    };

    const schedule = () => {
      if (!rafId) rafId = window.requestAnimationFrame(measure);
    };

    measure();
    const ro =
      typeof ResizeObserver !== "undefined" ? new ResizeObserver(schedule) : null;
    ro?.observe(slotEl);
    const mainEl = document.getElementById("main-content");
    mainEl?.addEventListener("scroll", schedule, { passive: true });
    window.addEventListener("resize", schedule, { passive: true });
    return () => {
      if (rafId) window.cancelAnimationFrame(rafId);
      ro?.disconnect();
      mainEl?.removeEventListener("scroll", schedule);
      window.removeEventListener("resize", schedule);
    };
  }, [watching?.id, minimized, activeTab, playerFullscreen]);

  useBackHandler(() => {
    if (!activeTab && !oauthOpen) return false;
    if (oauthOpen) { setOauthOpen(false); return true; }
    if (watching && !minimized) {
      setMinimized(true);
      return true;
    }
    if (channelPage || openingChannel) { closeChannel(); return true; }
    if (selectedChannelId) { setSelectedChannelId(null); return true; }
    if (tab !== "home") {
      setTab("home");
      setSearchQuery("");
      setSearchInput("");
      return true;
    }
    return false;
  }, 50);

  function scheduleHoverPrefetch(v: YtVideo) {
    if (!native) return;
    if (hoverPrefetchTimerRef.current) {
      window.clearTimeout(hoverPrefetchTimerRef.current);
    }
    hoverPrefetchTimerRef.current = window.setTimeout(() => {
      hoverPrefetchTimerRef.current = null;
      void backend.ytPrefetchStream(v.id, v.isLive).catch(() => {});
    }, 400);
  }

  function cancelHoverPrefetch() {
    if (hoverPrefetchTimerRef.current) {
      window.clearTimeout(hoverPrefetchTimerRef.current);
      hoverPrefetchTimerRef.current = null;
    }
  }

  function renderVideoCard(raw: YtVideo) {
    const v = deArrowEnabled ? applyDeArrow(raw, deArrowMap[raw.id]) : raw;
    return (
      <article
        className="yt-card"
        key={v.id}
        onMouseEnter={() => scheduleHoverPrefetch(v)}
        onMouseLeave={cancelHoverPrefetch}
      >
        <button
          type="button"
          className="yt-thumb-btn"
          aria-label={`Xem ${v.title}`}
          onClick={() => openWatch(v)}
        >
          <YtImage src={v.thumbnail} loading="lazy" />
          <span className="yt-thumb-play" aria-hidden="true">
            <Play size={22} fill="currentColor" />
          </span>
          {v.isLive ? (
            <span className="yt-duration is-live">TRỰC TIẾP</span>
          ) : v.duration > 0 ? (
            <span className="yt-duration tabular-nums">{time(v.duration)}</span>
          ) : null}
        </button>
        <div className="yt-card-body">
          <button
            type="button"
            className="yt-avatar-btn"
            aria-label={`Mở kênh ${v.channelName}`}
            onClick={() => void openChannel(v.channelId)}
          >
            {v.channelAvatar ? (
              <YtImage src={v.channelAvatar} loading="lazy" />
            ) : (
              <span>{v.channelName.slice(0, 1).toUpperCase()}</span>
            )}
          </button>
          <div className="yt-card-meta">
            <button
              type="button"
              className="yt-card-title"
              onClick={() => openWatch(v)}
            >
              {v.title}
            </button>
            <button
              type="button"
              className="yt-card-channel"
              onClick={() => void openChannel(v.channelId)}
            >
              <span>{v.channelName}</span>
              {v.channelVerified && (
                <CheckCircle2 size={13} aria-hidden="true" />
              )}
            </button>
            <div className="yt-card-stats">
              {[formatViews(v.viewCount), v.publishedText]
                .filter(Boolean)
                .join(" · ")}
            </div>
          </div>
        </div>
      </article>
    );
  }

  const activeFeed = searchQuery
    ? searchResult
    : tab === "home"
      ? trending
      : tab === "music"
        ? musicFeed
        : subsFeed;
  const displayedVideos = useMemo(() => {
    const list = activeFeed?.videos ?? [];
    if (tab === "subscriptions" && !searchQuery && selectedChannelId) {
      const feedMatches = list.filter((v) => v.channelId === selectedChannelId);
      const channel = channelPillCache[selectedChannelId];
      return mergeSubscriptionChannelVideos(
        channel?.videos ?? [],
        feedMatches,
        channel?.liveOrder ?? 0,
        subsFeedSnapshot?.liveOrder ?? 0,
      );
    }
    return list;
  }, [activeFeed, tab, searchQuery, selectedChannelId, channelPillCache, subsFeedSnapshot?.liveOrder]);

  useEffect(() => {
    if (!deArrowEnabled || !native) return;
    const candidates = [
      ...(watching?.id ? [watching.id] : []),
      ...displayedVideos.map((v) => v.id),
    ];
    const unique = [...new Set(candidates)];
    const ids = unique
      .filter((id) => !(id in deArrowMap) && !deArrowRequestedRef.current.has(id))
      .slice(0, 36);
    if (!ids.length) return;
    for (const id of ids) deArrowRequestedRef.current.add(id);
    if (deArrowRequestedRef.current.size > 400) {
      deArrowRequestedRef.current = new Set(
        [...deArrowRequestedRef.current].slice(-250),
      );
    }
    let cancelled = false;
    void backend
      .ytDeArrowBatch(ids)
      .then((batch) => {
        if (cancelled) {
          for (const id of ids) deArrowRequestedRef.current.delete(id);
          return;
        }
        if (batch && Object.keys(batch).length > 0) {
          setDeArrowMap((prev) => ({ ...prev, ...batch }));
        }
      })
      .catch(() => {
        for (const id of ids) deArrowRequestedRef.current.delete(id);
      });
    return () => {
      cancelled = true;
    };
  }, [deArrowEnabled, displayedVideos, deArrowMap, watching?.id]);

  const loadMoreFeed = useCallback(async () => {
    const cont = activeFeed?.continuation;
    if (!native || searchQuery || !cont || loading || loadingMore || feedPageRequestRef.current !== null) return;
    const kind = tab === "home" ? "home" : tab === "music" ? "music" : "subscriptions";
    const req = feedReqRef.current;
    feedPageRequestRef.current = req;
    setLoadingMore(true);
    const isCurrent = () => feedReqRef.current === req && feedPageRequestRef.current === req;
    try {
      const more = await backend.ytFeedContinue(kind, cont);
      if (!isCurrent()) return;
      const merge = (prev: YtFeedResult): YtFeedResult => {
        if (prev.continuation !== cont) return prev;
        const seen = new Set(prev.videos.map((v) => v.id));
        const added = more.videos.filter((v) => {
          if (seen.has(v.id)) return false;
          seen.add(v.id);
          return true;
        });
        return {
          ...prev,
          videos: [...prev.videos, ...added],
          source: "live",
          continuation: more.continuation === cont ? null : more.continuation ?? null,
          feedOrigin: more.feedOrigin ?? prev.feedOrigin ?? null,
        };
      };
      if (kind === "home") setTrending((prev) => prev && merge(prev));
      else if (kind === "music") setMusicFeed((prev) => prev && merge(prev));
      else {
        setSubsFeedSnapshot((prev) => prev && { ...prev, feed: merge(prev.feed) });
      }
    } catch (e) {
      if (isCurrent()) onNotify(backendMessage(e));
    } finally {
      if (isCurrent()) {
        feedPageRequestRef.current = null;
        setLoadingMore(false);
      }
    }
  }, [activeFeed?.continuation, searchQuery, loading, loadingMore, tab, onNotify]);

  const watchChannelId = watchDetail?.channelId || watching?.channelId || "";
  const watchChannelName = watchDetail?.channelName || watching?.channelName || "";
  const watchChannelAvatar =
    watchDetail?.channelAvatar || watching?.channelAvatar || "";
  const watchUpNext = useMemo(() => {
    if (!watching) return [];
    if (watchDetail?.recommended && watchDetail.recommended.length > 0) {
      return watchDetail.recommended;
    }
    const pool =
      tab === "home"
        ? trending?.videos
        : tab === "music"
          ? musicFeed?.videos
          : subsFeed?.videos;
    return pool?.filter((v) => v.id !== watching.id) ?? [];
  }, [watching, watchDetail, tab, trending, musicFeed, subsFeed]);
  useEffect(() => {
    if (!suggestOpen || !native) return;
    const q = searchInput.trim();
    if (!q && !tvStatus?.connected) {
      setSuggestions([]);
      return;
    }
    let cancelled = false;
    const t = window.setTimeout(() => {
      void backend
        .ytSearchSuggestions(q)
        .then((items) => {
          if (!cancelled) setSuggestions(items);
        })
        .catch(() => {});
    }, q ? 180 : 0);
    return () => {
      cancelled = true;
      window.clearTimeout(t);
    };
  }, [suggestOpen, searchInput, tvStatus?.connected]);

  const loadComments = useCallback(
    async (videoId: string, sort: "top" | "newest", continuation?: string | null) => {
      const req = ++commentsReqRef.current;
      if (!continuation) setCommentsPage(null);
      if (!native) {
        setCommentsLoading(false);
        setCommentsPage({
          comments: [
            {
              id: "demo-c1",
              author: "@demo",
              authorAvatar: "",
              text: "Bình luận mẫu từ InnerTube WEB.",
              publishedText: "1 giờ trước",
              likeText: "12",
              replyCount: 1,
              isOwner: false,
            },
          ],
          continuation: null,
          totalText: "1 bình luận",
        });
        return;
      }
      setCommentsLoading(true);
      try {
        const res = await backend.ytComments(videoId, continuation, sort);
        if (commentsReqRef.current !== req) return;
        setCommentsPage((prev) => {
          if (!continuation) return res;
          if (!prev || prev.continuation !== continuation) return prev;
          const seen = new Set(prev.comments.map((c) => c.id));
          const added = res.comments.filter((c) => {
            if (seen.has(c.id)) return false;
            seen.add(c.id);
            return true;
          });
          return {
            ...res,
            comments: [...prev.comments, ...added],
            continuation: res.continuation === continuation ? null : res.continuation,
            totalText: res.totalText || prev.totalText,
          };
        });
      } catch (e) {
        if (commentsReqRef.current === req) onNotify(backendMessage(e));
      } finally {
        if (commentsReqRef.current === req) setCommentsLoading(false);
      }
    },
    [onNotify],
  );

  const handleTvVote = useCallback(
    async (kind: "like" | "dislike") => {
      if (!watching || votePendingRef.current) return;
      if (!tvStatus?.connected) {
        onNotify("Kết nối YouTube TV để đồng bộ lượt thích lên tài khoản YouTube.");
        return;
      }
      const vid = watching.id;
      const prevLike = likeState;
      const next = prevLike === kind ? "removelike" : kind;
      const req = ++voteReqRef.current;
      votePendingRef.current = true;
      setVotePending(true);
      setLikeState(next === "removelike" ? "none" : next);
      try {
        await backend.ytTvLikeVideo(vid, next);
      } catch (e) {
        if (voteReqRef.current === req && watchingIdRef.current === vid) {
          setLikeState(prevLike);
          onNotify(backendMessage(e));
        }
      } finally {
        if (voteReqRef.current === req) {
          votePendingRef.current = false;
          setVotePending(false);
        }
      }
    },
    [watching, tvStatus?.connected, likeState, onNotify],
  );

  const watchLikeLabel = formatCompactCount(watchDetail?.likeCount ?? rydVotes?.likes);
  const watchDislikeLabel = formatCompactCount(
    rydVotes && rydVotes.dislikes > 0 ? rydVotes.dislikes : null,
  );

  const renderSearchForm = (fromWatch: boolean) => (
    <form
      className={`yt-search-form ${fromWatch ? "yt-watch-search" : ""}`}
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget)) setSuggestOpen(false);
      }}
      onSubmit={(e) => {
        e.preventDefault();
        const trimmed = searchInput.trim();
        setSuggestOpen(false);
        if (fromWatch) {
          if (!trimmed) return;
          closeChannel();
          setSearchQuery(trimmed);
          setMinimized(true);
          return;
        }
        setSearchQuery(trimmed);
      }}
    >
      <Search size={fromWatch ? 15 : 16} />
      <input
        type="search"
        aria-label="Tìm video hoặc kênh YouTube"
        placeholder={fromWatch ? "Tìm trên YouTube…" : "Tìm kiếm"}
        value={searchInput}
        onFocus={() => setSuggestOpen(true)}
        onChange={(e) => {
          setSearchInput(e.target.value);
          setSuggestOpen(true);
          if (!fromWatch && !e.target.value.trim()) setSearchQuery("");
        }}
      />
      {suggestOpen && suggestions.length > 0 && (
        <div className="yt-suggest-menu" role="listbox" aria-label="Gợi ý tìm kiếm">
          {suggestions.map((s) => (
            <button
              key={s}
              type="button"
              role="option"
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => {
                setSearchInput(s);
                setSearchQuery(s);
                setSuggestOpen(false);
                if (fromWatch) {
                  closeChannel();
                  setMinimized(true);
                }
              }}
            >
              <Search size={13} /> <span>{s}</span>
            </button>
          ))}
        </div>
      )}
      {searchInput && (
        <button
          type="button"
          className="yt-search-clear"
          aria-label="Xóa tìm kiếm YouTube"
          onClick={() => {
            setSearchInput("");
            if (!fromWatch) setSearchQuery("");
          }}
        >
          <X size={14} />
        </button>
      )}
      <button type="submit" className="yt-search-submit">
        Tìm
      </button>
    </form>
  );

  let pageContent: React.ReactNode;

  // 1. Watch View (YouTube 2-column layout + Live Chat + Slot Player)
  if (watching && !minimized) {
    const channelId = watchChannelId;
    const channelName = watchChannelName;
    const channelAvatar = watchChannelAvatar;
    const isSub = subIds.has(channelId);
    const upNext = watchUpNext;
    const likeLabel = watchLikeLabel;
    const chapters = watchDetail?.chapters ?? [];
    const liveStreamNow = resolveWatchIsLive(watching, watchDetail);

    pageContent = (
      <div className="yt-watch-page">
        <div className={`yt-watch-topbar${android ? "" : " is-desktop"}`}>
          <button
            type="button"
            className="back-link"
            onClick={() => setMinimized(true)}
            title="Quay lại và tiếp tục phát video thu nhỏ"
          >
            <ArrowLeft size={16} /> Quay lại
          </button>
          {!android && renderSearchForm(true)}
        </div>

        <div className="yt-watch-layout">
          <div className="yt-watch-main">
            <div className="yt-player-wrap">
              <div ref={playerSlotRef} className="yt-player-slot" />
              {chapters.length > 0 && (
                <div className="yt-chapters-strip" aria-label="Chương">
                  {chapters.map((ch, idx) => (
                    <button
                      key={`${ch.position}-${idx}`}
                      type="button"
                      className="widget-chip"
                      onClick={() => playerCtrlRef.current?.seek(ch.position)}
                    >
                      <span className="tabular-nums opacity-75">
                        {time(ch.position)}
                      </span>
                      <span>{ch.name}</span>
                    </button>
                  ))}
                </div>
              )}
            </div>

            <h1 className="yt-watch-title">
              {(deArrowEnabled && deArrowMap[watching.id]?.title) ||
                watchDetail?.title ||
                watching.title}
            </h1>

            <div className="yt-watch-channel-bar">
              <div className="yt-watch-channel-left">
                <button
                  type="button"
                  className="yt-watch-channel-info"
                  onClick={() => void openChannel(channelId)}
                >
                  {channelAvatar ? (
                    <YtImage src={channelAvatar} />
                  ) : (
                    <span className="yt-avatar-fallback">
                      {channelName.slice(0, 1).toUpperCase()}
                    </span>
                  )}
                  <span>
                    <strong>
                      <span className="yt-ch-name">{channelName}</span>
                      {(watchDetail?.channelVerified ||
                        watching.channelVerified) && <CheckCircle2 size={14} className="shrink-0" />}
                    </strong>
                    <small>
                      {formatSubsCount(watchDetail?.channelSubscribers)}
                    </small>
                  </span>
                </button>

                {channelId && (
                  <GlassButton
                    size="md"
                    material={isSub ? "clear" : "tinted"}
                    className={
                      isSub
                        ? "text-white"
                        : "bg-white text-[#121216] hover:bg-white/90"
                    }
                    icon={isSub ? <Check size={16} /> : <BellPlus size={16} />}
                    iconPosition="start"
                    onClick={() =>
                      void toggleSubscribe({
                        channelId,
                        name: channelName,
                        avatar: channelAvatar,
                      })
                    }
                  >
                    {isSub ? "Đã đăng ký" : "Đăng ký"}
                  </GlassButton>
                )}
              </div>

              <div className="yt-watch-actions-right">
                <span className="yt-action-pill yt-votes-pill">
                  <button
                    type="button"
                    className={`yt-vote-part ${likeState === "like" ? "is-active" : ""}`}
                    aria-label="Thích video"
                    aria-pressed={likeState === "like"}
                    disabled={votePending}
                    onClick={() => void handleTvVote("like")}
                  >
                    <ThumbsUp size={15} /> {likeLabel || "Thích"}
                  </button>
                  <span className="yt-vote-divider" aria-hidden="true" />
                  <button
                    type="button"
                    className={`yt-vote-part ${likeState === "dislike" ? "is-active" : ""}`}
                    aria-label="Không thích video"
                    aria-pressed={likeState === "dislike"}
                    disabled={votePending}
                    title="Ước tính từ Return YouTube Dislike"
                    onClick={() => void handleTvVote("dislike")}
                  >
                    <ThumbsDown size={15} /> {watchDislikeLabel || ""}
                  </button>
                </span>
                {native && (
                  <button
                    type="button"
                    className="yt-action-pill"
                    aria-label="Mở trên YouTube"
                    onClick={() =>
                      void backend.open(watching.id).catch(() => {})
                    }
                  >
                    <ExternalLink size={14} /> YouTube
                  </button>
                )}
              </div>
            </div>

            {(watchDetail?.viewCount ||
              watchDetail?.publishedText ||
              watchDetail?.description) && (
              <div
                className={`yt-desc-box ${descExpanded ? "is-expanded" : ""}`}
                onClick={() => {
                  if (!descExpanded && watchDetail?.description)
                    setDescExpanded(true);
                }}
              >
                <div className="yt-watch-stats-row">
                  {[
                    formatViews(watchDetail?.viewCount ?? watching.viewCount),
                    watchDetail?.publishedText || watching.publishedText,
                  ]
                    .filter(Boolean)
                    .join("  ")}
                </div>
                {watchDetail?.description && (
                  <>
                    <p
                      className={`yt-description-text ${descExpanded ? "" : "is-clamped"}`}
                    >
                      {watchDetail.description}
                    </p>
                    <button
                      type="button"
                      className="yt-desc-toggle"
                      onClick={(e) => {
                        e.stopPropagation();
                        setDescExpanded((v) => !v);
                      }}
                    >
                      {descExpanded ? "Ẩn bớt" : "...thêm"}
                    </button>
                  </>
                )}
              </div>
            )}
            {!liveStreamNow && (
              <section className="yt-comments-box" aria-label="Bình luận video">
                <div className="yt-comments-head">
                  <button
                    type="button"
                    className="yt-comments-toggle"
                    aria-expanded={commentsOpen}
                    onClick={() => {
                      const next = !commentsOpen;
                      setCommentsOpen(next);
                      if (next && !commentsPage) {
                        void loadComments(watching.id, commentsSort);
                      }
                    }}
                  >
                    <strong>
                      Bình luận{commentsPage?.totalText ? ` · ${commentsPage.totalText}` : ""}
                    </strong>
                    <ChevronDown
                      size={16}
                      style={{ transform: commentsOpen ? "rotate(180deg)" : undefined }}
                    />
                  </button>
                  {commentsOpen && (
                    <div className="yt-comments-sort">
                      <button
                        type="button"
                        className={commentsSort === "top" ? "is-active" : ""}
                        onClick={() => {
                          setCommentsSort("top");
                          void loadComments(watching.id, "top");
                        }}
                      >
                        Hàng đầu
                      </button>
                      <button
                        type="button"
                        className={commentsSort === "newest" ? "is-active" : ""}
                        onClick={() => {
                          setCommentsSort("newest");
                          void loadComments(watching.id, "newest");
                        }}
                      >
                        Mới nhất
                      </button>
                    </div>
                  )}
                </div>
                {commentsOpen && (
                  <div className="yt-comments-list">
                    {commentsLoading && !commentsPage && (
                      <small className="muted">Đang tải bình luận…</small>
                    )}
                    {!commentsLoading && commentsPage && commentsPage.comments.length === 0 && (
                      <small className="muted">Chưa có bình luận nào.</small>
                    )}
                    {commentsPage?.comments.map((c) => (
                      <article key={c.id} className="yt-comment-item">
                        {c.authorAvatar ? (
                          <img src={c.authorAvatar} alt="" referrerPolicy="no-referrer" />
                        ) : (
                          <span className="yt-avatar-fallback">
                            {c.author.replace(/^@/, "").slice(0, 1).toUpperCase()}
                          </span>
                        )}
                        <div className="yt-comment-body">
                          <div className="yt-comment-meta">
                            <strong className={c.isOwner ? "is-owner" : ""}>{c.author}</strong>
                            <small>{c.publishedText}</small>
                          </div>
                          <p>{c.text}</p>
                          {(c.likeText || c.replyCount > 0) && (
                            <small className="yt-comment-stats">
                              {c.likeText ? `👍 ${c.likeText}` : ""}
                              {c.likeText && c.replyCount > 0 ? " · " : ""}
                              {c.replyCount > 0 ? `${c.replyCount} phản hồi` : ""}
                            </small>
                          )}
                        </div>
                      </article>
                    ))}
                    {commentsPage?.continuation && (
                      <button
                        type="button"
                        className="secondary-action yt-comments-more"
                        disabled={commentsLoading}
                        onClick={() =>
                          void loadComments(watching.id, commentsSort, commentsPage.continuation)
                        }
                      >
                        {commentsLoading ? "Đang tải…" : "Tải thêm bình luận"}
                      </button>
                    )}
                  </div>
                )}
              </section>
            )}
          </div>

          <aside className="yt-watch-sidebar" aria-label="Tiếp theo">
            {liveStreamNow && (
              <YouTubeLiveChat
                key={watching.id}
                videoId={watching.id}
                channelId={channelId}
                isLive={liveStreamNow}
                canSend={Boolean(tvStatus?.connected)}
                onNotify={onNotify}
              />
            )}
            <div className="yt-next-list">
              {upNext.map((item) => (
                <button
                  type="button"
                  key={item.id}
                  className="yt-next-item"
                  onClick={() => openWatch(item)}
                >
                  <div className="yt-next-thumb">
                    <YtImage src={item.thumbnail} loading="lazy" />
                    {item.isLive ? (
                      <span className="yt-duration is-live">TRỰC TIẾP</span>
                    ) : item.duration > 0 ? (
                      <span className="yt-duration tabular-nums">
                        {time(item.duration)}
                      </span>
                    ) : null}
                  </div>
                  <span className="yt-next-meta">
                    <strong>{item.title}</strong>
                    <small>{item.channelName}</small>
                    <small>
                      {[formatViews(item.viewCount), item.publishedText]
                        .filter(Boolean)
                        .join(" · ")}
                    </small>
                  </span>
                </button>
              ))}
            </div>
          </aside>
        </div>
      </div>
    );
  } else if (channelPage) {
    // 2. Channel Page View
    const ch = channelPage.channel;
    const isSub = subIds.has(ch.id);
    pageContent = (
      <div className="yt-channel-page">
        <button
          type="button"
          className="back-link"
          onClick={closeChannel}
        >
          <ArrowLeft size={16} /> Quay lại
        </button>

        <div className="yt-channel-hero">
          {ch.banner && (
            <div className="yt-channel-banner">
              <YtImage src={ch.banner} />
            </div>
          )}
          <div className="yt-channel-head">
            <div className="yt-channel-avatar-lg">
              {ch.avatar ? (
                <YtImage src={ch.avatar} />
              ) : (
                <span>{ch.name.slice(0, 1).toUpperCase()}</span>
              )}
            </div>
            <div className="yt-channel-info">
              <h1>
                {ch.name}
                {ch.verified && <CheckCircle2 size={20} />}
              </h1>
              <p>
                {[
                  ch.handle,
                  formatSubsCount(ch.subscriberCount),
                  ch.videoCount ? `${ch.videoCount} video` : "",
                ]
                  .filter(Boolean)
                  .join(" · ")}
              </p>
              {ch.description && <small>{ch.description}</small>}
            </div>
            <GlassButton
              size="lg"
              material={isSub ? "clear" : "tinted"}
              className={
                isSub ? "text-white" : "bg-white text-[#121216] hover:bg-white/90"
              }
              icon={isSub ? <Check size={17} /> : <BellPlus size={17} />}
              iconPosition="start"
              onClick={() =>
                void toggleSubscribe({
                  channelId: ch.id,
                  name: ch.name,
                  avatar: ch.avatar,
                  handle: ch.handle,
                })
              }
            >
              {isSub ? "Đã đăng ký" : "Đăng ký"}
            </GlassButton>
          </div>
        </div>

        <div className="yt-video-grid">
          {channelPage.videos.map(renderVideoCard)}
        </div>
      </div>
    );
  } else {
    // 3. Main YouTube Feed (Trang chủ | Kênh đăng ký)
    pageContent = (
      <div className="yt-shell">
      <div className="yt-topbar">
        <div className="yt-tabs-wrap">
          <GlassTabs
            aria-label="Chế độ YouTube"
            size="md"
            value={tab}
            highlightClassName="bg-[#f3eef1]"
            className="content-tabs"
            options={[
              { value: "home", label: "Trang chủ", icon: <Flame size={15} /> },
              {
                value: "subscriptions",
                label: `Kênh đăng ký${subscriptions.length ? ` (${subscriptions.length})` : ""}`,
                icon: <Users size={15} />,
              },
              ...(tvStatus?.connected
                ? [{ value: "music", label: "Nhạc", icon: <Music size={15} /> }]
                : []),
            ]}
            onValueChange={(next) => {
              setTab(next as YtTab);
              setSearchQuery("");
              setSearchInput("");
              setSelectedChannelId(null);
            }}
          />
        </div>

        {renderSearchForm(false)}

        <div className="yt-topbar-end">
          {googleStatus?.connected ? (
            <GlassPopover from="bottom">
              <GlassPopoverTrigger
                aria-label="Tài khoản Google"
                title={googleStatus.profile?.name || googleStatus.profile?.email || "Tài khoản Google"}
                className={`yt-google-btn is-connected ${oauthSyncing ? "is-syncing" : ""}`}
              >
                {googleStatus.profile?.avatar ? (
                  <img
                    src={googleStatus.profile.avatar}
                    alt=""
                    referrerPolicy="no-referrer"
                    className="yt-google-avatar"
                  />
                ) : (
                  <span className="yt-google-monogram" aria-hidden="true">
                    {(googleStatus.profile?.name || googleStatus.profile?.email || "G")
                      .trim()
                      .charAt(0)
                      .toUpperCase()}
                  </span>
                )}
              </GlassPopoverTrigger>
              <GlassPopoverContent
                over="edge"
                side="bottom"
                align="end"
                className="yt-account-popover"
              >
                <div className="yt-account-card">
                  {googleStatus.profile?.avatar ? (
                    <img
                      src={googleStatus.profile.avatar}
                      alt=""
                      referrerPolicy="no-referrer"
                      className="yt-account-card-avatar"
                    />
                  ) : (
                    <span className="yt-account-card-monogram" aria-hidden="true">
                      {(googleStatus.profile?.name || googleStatus.profile?.email || "G")
                        .trim()
                        .charAt(0)
                        .toUpperCase()}
                    </span>
                  )}
                  <div className="yt-account-card-meta">
                    <strong>{googleStatus.profile?.name || "Tài khoản Google"}</strong>
                    <small>{googleStatus.profile?.email || "Đã đồng bộ YouTube"}</small>
                  </div>
                </div>
                <div className="popover-action-list">
                  <GlassPopoverClose
                    className="popover-action-btn"
                    disabled={oauthSyncing}
                    onClick={() => void handleGoogleOAuthSync()}
                  >
                    <RefreshCw size={15} /> {oauthSyncing ? "Đang đồng bộ…" : "Đồng bộ ngay"}
                  </GlassPopoverClose>
                  <GlassPopoverClose
                    className="popover-action-btn"
                    disabled={oauthSyncing}
                    onClick={() => void handleGoogleOAuthSync(undefined, true)}
                  >
                    <Users size={15} /> Đổi tài khoản
                  </GlassPopoverClose>
                  <GlassPopoverClose
                    className="popover-action-btn is-danger"
                    disabled={oauthSyncing}
                    onClick={() => {
                      setOauthSyncing(true);
                      void backend
                        .disconnectGoogle()
                        .then(() => backend.googleStatus())
                        .then(setGoogleStatus)
                        .then(() =>
                          onNotify("Đã ngắt kết nối Google. Dữ liệu kênh vẫn được giữ để xem offline."),
                        )
                        .catch((e) => onNotify(backendMessage(e)))
                        .finally(() => setOauthSyncing(false));
                    }}
                  >
                    <LogOut size={15} /> Ngắt kết nối
                  </GlassPopoverClose>
                </div>
              </GlassPopoverContent>
            </GlassPopover>
          ) : (
            <button
              type="button"
              className={`yt-google-btn ${oauthSyncing ? "is-syncing" : ""}`}
              aria-label="Đăng nhập Google"
              title="Đăng nhập Google để đồng bộ kênh"
              disabled={oauthSyncing}
              onClick={() => void handleGoogleOAuthSync()}
            >
              <GoogleLogoSvg />
            </button>
          )}
          {tvStatus?.connected ? (
            <GlassPopover from="bottom">
              <GlassPopoverTrigger
                className="yt-tv-btn is-connected"
                aria-label="Đã kết nối YouTube TV"
                title={tvStatus.account?.name || "Tài khoản YouTube TV"}
              >
                <Tv size={16} />
              </GlassPopoverTrigger>
              <GlassPopoverContent side="bottom" align="end" className="yt-account-popover">
                <div className="popover-action-list">
                  <GlassPopoverClose
                    className="popover-action-btn"
                    disabled={oauthSyncing || tvDisconnecting}
                    onClick={() => void handleTvSyncChannels()}
                  >
                    <RefreshCw size={15} /> Đồng bộ kênh YouTube TV
                  </GlassPopoverClose>
                  <GlassPopoverClose
                    className="popover-action-btn is-danger"
                    disabled={tvDisconnecting}
                    onClick={() => void handleTvDisconnect()}
                  >
                    <LogOut size={15} /> Ngắt YouTube TV
                  </GlassPopoverClose>
                </div>
              </GlassPopoverContent>
            </GlassPopover>
          ) : (
            <button
              type="button"
              className="yt-tv-btn"
              aria-label="Kết nối YouTube TV"
              title="Kết nối YouTube TV để xem feed cá nhân"
              disabled={tvPolling || tvDisconnecting}
              onClick={() => void startTvLogin()}
            >
              <Tv size={16} />
            </button>
          )}
        </div>
      </div>

      {searchQuery && (
        <div className="yt-subbar">
          <GlassTabs
            aria-label="Loại tìm kiếm YouTube"
            size="sm"
            value={searchKind}
            highlightClassName="bg-[#f3eef1]"
            className="content-tabs"
            options={[
              { value: "videos", label: "Video" },
              { value: "channels", label: "Kênh" },
            ]}
            onValueChange={(next) => setSearchKind(next as YtSearchKind)}
          />
        </div>
      )}

      {!searchQuery && tab === "subscriptions" && subscriptions.length > 0 && (
        <div className="yt-subs-header">
          <div
            className="yt-subs-strip"
            role="list"
            aria-label="Danh sách kênh đã đăng ký"
          >
            <button
              type="button"
              className={`yt-sub-pill ${selectedChannelId === null ? "is-active" : ""}`}
              onClick={() => setSelectedChannelId(null)}
            >
              Tất cả
            </button>
            {subscriptions.map((sub) => (
              <button
                type="button"
                key={sub.channelId}
                className={`yt-sub-pill ${selectedChannelId === sub.channelId ? "is-active" : ""}`}
                onClick={() =>
                  setSelectedChannelId((prev) =>
                    prev === sub.channelId ? null : sub.channelId,
                  )
                }
              >
                {sub.avatar ? (
                  <YtImage src={sub.avatar} />
                ) : (
                  <span className="yt-sub-initial">
                    {sub.name.slice(0, 1).toUpperCase()}
                  </span>
                )}
                <span>{sub.name}</span>
              </button>
            ))}
          </div>

          <div className="yt-subs-actions">
            {!tvStatus?.connected && (
              <button
                type="button"
                className={`yt-sub-pill ${includeShorts ? "is-active" : ""}`}
                aria-pressed={includeShorts}
                onClick={() => {
                  const next = !includeShorts;
                  setIncludeShorts(next);
                  void loadSubsFeed(true, next);
                }}
              >
                Shorts
              </button>
            )}
            {selectedChannelId && (
              <button
                type="button"
                className="secondary-action"
                onClick={() => void openChannel(selectedChannelId)}
              >
                Xem kênh
              </button>
            )}
          </div>
        </div>
      )}

      {tvLoginCode && (
        <div className="yt-oauth-panel yt-tv-code-panel" role="dialog" aria-label="Kích hoạt YouTube TV">
          <div className="yt-oauth-head">
            <strong>Kết nối YouTube TV (Feed thật)</strong>
            <button
              type="button"
              className="yt-search-clear"
              aria-label="Hủy kết nối YouTube TV"
              onClick={() => {
                stopTvPoll();
                setTvLoginCode(null);
              }}
            >
              <X size={14} />
            </button>
          </div>
          <p className="yt-tv-code-desc">
            Mở <strong>youtube.com/activate</strong> và nhập mã bên dưới để lấy Trang chủ & Kênh đăng ký thật từ YouTube:
          </p>
          <div className="yt-tv-code-row">
            <code className="yt-tv-user-code">{tvLoginCode.userCode}</code>
            <button
              type="button"
              className="secondary-action"
              onClick={() => {
                void navigator.clipboard?.writeText(tvLoginCode.userCode);
                onNotify("Đã sao chép mã kích hoạt.");
              }}
            >
              <Copy size={14} /> Chép mã
            </button>
            <a
              href={tvLoginCode.verificationUrl}
              target="_blank"
              rel="noreferrer"
              className="secondary-action"
              onClick={(e) => {
                if (!native) return;
                e.preventDefault();
                void backend.openExternalUrl(tvLoginCode.verificationUrl).catch(() => {
                  window.open(tvLoginCode.verificationUrl, "_blank", "noopener,noreferrer");
                });
              }}
            >
              <ExternalLink size={14} /> Mở trang kích hoạt
            </a>
          </div>
          <small className="muted">
            {tvPolling ? "Đang chờ bạn xác nhận trên trình duyệt..." : "Đã tạm dừng kiểm tra."}
          </small>
        </div>
      )}

      {oauthOpen && (
        <form className="yt-oauth-panel" onSubmit={handleGoogleOAuthSync}>
          <div className="yt-oauth-head">
            <strong>Đồng bộ tài khoản Google (OAuth 2.0)</strong>
            <button
              type="button"
              className="yt-search-clear"
              aria-label="Đóng"
              onClick={() => setOauthOpen(false)}
            >
              <X size={14} />
            </button>
          </div>
          <div className="yt-oauth-fields">
            <input
              aria-label="Google OAuth Client ID"
              placeholder="Google OAuth Client ID (Desktop app)"
              value={oauthConfig.clientId}
              onChange={(e) =>
                setOauthConfig((prev) => ({
                  ...prev,
                  clientId: e.target.value,
                }))
              }
            />
            <input
              type="password"
              aria-label="Google OAuth Client Secret"
              placeholder="Client Secret (nếu có)"
              value={oauthConfig.clientSecret}
              onChange={(e) =>
                setOauthConfig((prev) => ({
                  ...prev,
                  clientSecret: e.target.value,
                }))
              }
            />
            <GlassButton
              type="submit"
              size="sm"
              material="tinted"
              className="bg-white text-[#121216]"
              disabled={oauthSyncing || (!googleStatus?.configured && !oauthConfig.clientId.trim())}
            >
              {oauthSyncing ? "Đang mở trình duyệt…" : "Đăng nhập & Đồng bộ"}
            </GlassButton>
          </div>
        </form>
      )}

      {(loading || (channelPillLoading && displayedVideos.length === 0)) && (
        <p role="status" className="muted my-4">
          Đang tải…
        </p>
      )}

      {error && (
        <div className="catalog-error">
          <p role="alert">{error}</p>
          <button
            type="button"
            className="secondary-action"
            onClick={() => {
              if (searchQuery) void runSearch(searchQuery, searchKind, true);
              else if (tab === "home") void loadTrending(true);
              else if (tab === "music") void loadMusicFeed(true);
              else void loadSubsFeed(true);
            }}
          >
            Thử lại
          </button>
        </div>
      )}

      {searchQuery && searchKind === "channels" && searchResult && (
        <div className="yt-channel-results">
          {searchResult.channels.map((ch) => {
            const isSub = subIds.has(ch.id);
            return (
              <div className="yt-channel-result-card" key={ch.id}>
                <button
                  type="button"
                  className="yt-channel-result-main"
                  onClick={() => void openChannel(ch.id)}
                >
                  {ch.avatar ? (
                    <YtImage src={ch.avatar} />
                  ) : (
                    <span className="yt-avatar-fallback">
                      {ch.name.slice(0, 1).toUpperCase()}
                    </span>
                  )}
                  <span>
                    <strong>
                      {ch.name}
                      {ch.verified && <CheckCircle2 size={14} />}
                    </strong>
                    <small>
                      {[ch.handle, formatSubsCount(ch.subscriberCount)]
                        .filter(Boolean)
                        .join(" · ") || ch.description}
                    </small>
                  </span>
                </button>
                <GlassButton
                  size="sm"
                  material={isSub ? "clear" : "tinted"}
                  className={isSub ? "text-white" : "bg-white text-[#121216]"}
                  onClick={() =>
                    void toggleSubscribe({
                      channelId: ch.id,
                      name: ch.name,
                      avatar: ch.avatar,
                      handle: ch.handle,
                    })
                  }
                >
                  {isSub ? "Đã đăng ký" : "Đăng ký"}
                </GlassButton>
              </div>
            );
          })}
        </div>
      )}

      {tab === "subscriptions" &&
        !searchQuery &&
        subscriptions.length === 0 &&
        !loading && (
          <div className="empty-state">
            <Tv size={38} />
            <h2>Chưa có kênh đăng ký</h2>
            <div className="yt-empty-actions">
              <GlassButton
                size="md"
                material="tinted"
                className="bg-white text-[#121216]"
                icon={<GoogleLogoSvg />}
                iconPosition="start"
                onClick={() => void handleGoogleOAuthSync()}
              >
                Đăng nhập Google
              </GlassButton>
            </div>
          </div>
        )}

      {displayedVideos.length > 0 && (
        <>
          <div className="yt-video-grid">{displayedVideos.map(renderVideoCard)}</div>
          {!searchQuery && activeFeed?.continuation && (
            <div className="yt-load-more-wrap">
              <GlassButton
                size="md"
                material="clear"
                disabled={loading || loadingMore}
                onClick={() => void loadMoreFeed()}
              >
                {loadingMore ? "Đang tải thêm…" : "Tải thêm video"}
              </GlassButton>
            </div>
          )}
        </>
      )}

      {!loading &&
        !error &&
        displayedVideos.length === 0 &&
        !(tab === "subscriptions" && !searchQuery && subscriptions.length === 0) &&
        !(searchQuery && searchKind === "channels") && (
          <p className="muted my-6">Không có video nào.</p>
        )}
    </div>
    );
  }

  const portalStyle: React.CSSProperties = playerFullscreen
    ? {}
    : minimized
      ? miniDragPos
        ? {
            left: `${miniDragPos.x}px`,
            top: `${miniDragPos.y}px`,
            right: "auto",
            bottom: "auto",
          }
        : {}
      : slotRect
        ? {
            left: `${slotRect.left}px`,
            top: `${slotRect.top}px`,
            width: `${slotRect.width}px`,
            height: `${slotRect.height}px`,
            clipPath:
              slotRect.clipTop > 0.5 || slotRect.clipBottom > 0.5
                ? `inset(${slotRect.clipTop}px 0px ${slotRect.clipBottom}px 0px)`
                : undefined,
          }
        : { visibility: "hidden", pointerEvents: "none" };

  return (
    <>
      {pageContent}
      {watching &&
        typeof document !== "undefined" &&
        createPortal(
          <div
            className={`yt-player-portal-host ${minimized ? "is-minimized" : "is-full"} ${miniDragPos ? "is-dragging" : ""} ${playerFullscreen ? "is-fs" : ""}`}
            data-corner={minimized && !miniDragPos ? miniCorner : undefined}
            style={portalStyle}
            onClick={
              minimized
                ? (e) => {
                    if (
                      Date.now() - miniSuppressExpandRef.current < 260 ||
                      (e.target as HTMLElement).closest(".yt-ctrl-interactive")
                    ) {
                      return;
                    }
                    setMinimized(false);
                    onRestoreTab?.();
                    onScrollToTop();
                  }
                : undefined
            }
            onPointerDown={
              minimized
                ? (e) => {
                    if (
                      e.button !== 0 ||
                      (e.target as HTMLElement).closest(".yt-ctrl-interactive")
                    ) {
                      return;
                    }
                    const rect = e.currentTarget.getBoundingClientRect();
                    miniDragRef.current = {
                      active: true,
                      dragging: false,
                      startX: e.clientX,
                      startY: e.clientY,
                      originLeft: rect.left,
                      originTop: rect.top,
                      width: rect.width,
                      height: rect.height,
                    };
                  }
                : undefined
            }
            onPointerMove={
              minimized
                ? (e) => {
                    const st = miniDragRef.current;
                    if (!st.active) return;
                    const dx = e.clientX - st.startX;
                    const dy = e.clientY - st.startY;
                    if (!st.dragging && Math.hypot(dx, dy) > 8) {
                      st.dragging = true;
                      try {
                        e.currentTarget.setPointerCapture(e.pointerId);
                      } catch {
                        // ignore
                      }
                    }
                    if (!st.dragging) return;
                    const rootStyle = getComputedStyle(document.documentElement);
                    const safeTop = parseFloat(rootStyle.getPropertyValue("--app-safe-top") || "0") || 0;
                    const safeBottom = parseFloat(rootStyle.getPropertyValue("--app-safe-bottom") || "0") || 0;
                    const isNarrow = window.innerWidth <= 760;
                    const minX = isNarrow ? 10 : 12;
                    const maxX = Math.max(minX, window.innerWidth - st.width - (isNarrow ? 10 : 12));
                    const minY = isNarrow ? safeTop + 58 : 12;
                    const maxY = Math.max(minY, window.innerHeight - st.height - (isNarrow ? safeBottom + 144 : 98));
                    const nextX = Math.max(minX, Math.min(maxX, st.originLeft + dx));
                    const nextY = Math.max(minY, Math.min(maxY, st.originTop + dy));
                    setMiniDragPos({ x: nextX, y: nextY });
                  }
                : undefined
            }
            onPointerUp={
              minimized
                ? (e) => {
                    const st = miniDragRef.current;
                    if (!st.active) return;
                    st.active = false;
                    if (e.currentTarget.hasPointerCapture?.(e.pointerId)) {
                      e.currentTarget.releasePointerCapture(e.pointerId);
                    }
                    if (st.dragging) {
                      st.dragging = false;
                      miniSuppressExpandRef.current = Date.now();
                      const r = e.currentTarget.getBoundingClientRect();
                      const cx = r.left + r.width / 2;
                      const cy = r.top + r.height / 2;
                      const horiz = cx < window.innerWidth / 2 ? "l" : "r";
                      const vert = cy < window.innerHeight / 2 ? "t" : "b";
                      setMiniCorner(`${vert}${horiz}` as "br" | "bl" | "tr" | "tl");
                      setMiniDragPos(null);
                    }
                  }
                : undefined
            }
            onPointerCancel={
              minimized
                ? () => {
                    miniDragRef.current.active = false;
                    miniDragRef.current.dragging = false;
                    setMiniDragPos(null);
                  }
                : undefined
            }
          >
            <WatchVideoPlayer
              openIntentEpoch={openVideoEpoch.current}
              video={watching}
              title={watchDetail?.title || watching.title}
              channelName={watchChannelName}
              accent={accent}
              chapters={watchDetail?.chapters ?? []}
              upNext={watchUpNext}
              likeLabel={watchLikeLabel}
              isSubscribed={subIds.has(watchChannelId)}
              hasPreviousVideo={hasPrevVideo}
              minimized={minimized}
              miniLayoutKey={miniDragPos ? `${miniDragPos.x.toFixed(1)},${miniDragPos.y.toFixed(1)}` : miniCorner}
              visible={activeTab && !minimized}
              pauseSignal={pauseSignal}
              controlRef={playerCtrlRef}
              onPlaybackChange={onPlaybackChange}
              onBack={() => setMinimized(true)}
              onClose={closeWatch}
              onMinimize={() => setMinimized(true)}
              onExpand={() => {
                if (Date.now() - miniSuppressExpandRef.current < 260) return;
                setMinimized(false);
                onRestoreTab?.();
                onScrollToTop();
              }}
              onFullscreenChange={setPlayerFullscreen}
              onSelectVideo={(v) => openWatch(v)}
              onPreviousVideo={playPreviousVideo}
              onToggleSubscribe={
                watchChannelId
                  ? () =>
                      void toggleSubscribe({
                        channelId: watchChannelId,
                        name: watchChannelName,
                        avatar: watchChannelAvatar,
                      })
                  : undefined
              }
              onPauseAudio={onPauseAudio}
              onNotify={onNotify}
            />
          </div>,
          document.body,
        )}
    </>
  );
});

const HOLE_CUTOUT_SELECTORS = [
  ".ambient-backdrop",
  ".sidebar-glass",
  ".content-glass",
  ".right-glass",
  ".topbar",
  ".player-glass",
  ".mobile-nav",
] as const;

function clearHoleCutouts() {
  if (document.documentElement.classList.contains("yt-native-hole")) {
    document.documentElement.classList.remove("yt-native-hole");
  }
  for (const sel of HOLE_CUTOUT_SELECTORS) {
    const el = document.querySelector<HTMLElement>(sel);
    if (el && el.style.clipPath) el.style.clipPath = "";
  }
}

function applyHoleCutouts(
  visLeft: number,
  visTop: number,
  visRight: number,
  visBottom: number,
  fullscreen: boolean,
) {
  if (!document.documentElement.classList.contains("yt-native-hole")) {
    document.documentElement.classList.add("yt-native-hole");
  }
  if (fullscreen) {
    for (const sel of HOLE_CUTOUT_SELECTORS) {
      const el = document.querySelector<HTMLElement>(sel);
      if (el && el.style.clipPath) el.style.clipPath = "";
    }
    return;
  }
  for (const sel of HOLE_CUTOUT_SELECTORS) {
    const el = document.querySelector<HTMLElement>(sel);
    if (!el) continue;
    const r = el.getBoundingClientRect();
    if (r.width <= 0 || r.height <= 0) {
      if (el.style.clipPath) el.style.clipPath = "";
      continue;
    }
    const l = Math.max(0, visLeft - r.left);
    const t = Math.max(0, visTop - r.top);
    const ri = Math.min(r.width, visRight - r.left);
    const b = Math.min(r.height, visBottom - r.top);
    if (ri <= l + 0.5 || b <= t + 0.5) {
      if (el.style.clipPath) el.style.clipPath = "";
      continue;
    }
    const nextClip = `polygon(evenodd, 0 0, 100% 0, 100% 100%, 0 100%, 0 0, ${l.toFixed(1)}px ${t.toFixed(1)}px, ${ri.toFixed(1)}px ${t.toFixed(1)}px, ${ri.toFixed(1)}px ${b.toFixed(1)}px, ${l.toFixed(1)}px ${b.toFixed(1)}px, ${l.toFixed(1)}px ${t.toFixed(1)}px)`;
    if (el.style.clipPath !== nextClip) el.style.clipPath = nextClip;
  }
}

function parseVttTimestamp(raw: string): number {
  const clean = raw.trim().replace(",", ".");
  const parts = clean.split(":");
  if (parts.length === 2) {
    return Number(parts[0]) * 60 + Number(parts[1]);
  }
  if (parts.length === 3) {
    return Number(parts[0]) * 3600 + Number(parts[1]) * 60 + Number(parts[2]);
  }
  return Number.NaN;
}

function stripVttMarkup(line: string): string {
  return line
    .replace(/<[^>]*>/g, "")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&nbsp;/g, " ")
    .trim();
}

function parseWebVtt(raw: string): Array<{ start: number; end: number; text: string }> {
  const cues: Array<{ start: number; end: number; text: string }> = [];
  const blocks = raw.replace(/\r/g, "").split(/\n\s*\n/);
  for (const block of blocks) {
    const lines = block.split("\n").map((l) => l.trimEnd()).filter(Boolean);
    if (!lines.length) continue;
    const timingIdx = lines.findIndex((l) => l.includes("-->"));
    if (timingIdx < 0) continue;
    const timingParts = lines[timingIdx].split("-->");
    if (timingParts.length < 2) continue;
    const start = parseVttTimestamp(timingParts[0]);
    const endRaw = timingParts[1].trim().split(/\s+/)[0] ?? "";
    const end = parseVttTimestamp(endRaw);
    if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) continue;
    const text = lines
      .slice(timingIdx + 1)
      .map(stripVttMarkup)
      .filter(Boolean)
      .join("\n");
    if (text) cues.push({ start, end, text });
  }
  return cues;
}

const WatchVideoPlayer = ShakaVideoPlayer;
const inlineVideoSurface = createInlineVideoSurfaceWriter(backend.setVideoSurface);

function ShakaVideoPlayer({
  openIntentEpoch,
  video,
  title,
  channelName,
  accent,
  chapters,
  upNext,
  likeLabel,
  isSubscribed,
  hasPreviousVideo,
  minimized,
  miniLayoutKey,
  visible,
  pauseSignal,
  controlRef,
  onPlaybackChange,
  onBack,
  onClose,
  onMinimize,
  onExpand,
  onFullscreenChange,
  onSelectVideo,
  onPreviousVideo,
  onToggleSubscribe,
  onPauseAudio,
  onNotify,
}: {
  openIntentEpoch: number;
  video: YtVideo;
  title: string;
  channelName: string;
  accent: string;
  chapters: { name: string; position: number }[];
  upNext: YtVideo[];
  likeLabel: string;
  isSubscribed: boolean;
  hasPreviousVideo: boolean;
  minimized: boolean;
  miniLayoutKey?: string;
  visible: boolean;
  pauseSignal: number;
  controlRef: React.MutableRefObject<YouTubePlaybackControls | null>;
  onPlaybackChange?: (state: YouTubePlaybackState | null) => void;
  onBack: () => void;
  onClose: () => void;
  onMinimize: () => void;
  onExpand: () => void;
  onFullscreenChange?: (fs: boolean) => void;
  onSelectVideo: (v: YtVideo) => void;
  onPreviousVideo: () => void;
  onToggleSubscribe?: () => void;
  onPauseAudio: () => void;
  onNotify: (msg: string) => void;
}) {
  const stageRef = useRef<HTMLDivElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const nativeMedia = native && android;
  const desktopVideo = native && !android;
  const visibleRef = useRef(visible);
  visibleRef.current = visible;
  const playAllowedRef = useRef(true);
  const initialIntentRef = useRef(openIntentEpoch);
  initialIntentRef.current = openIntentEpoch;
  const retryIntentRef = useRef(0);
  const lastPauseSignalRef = useRef(pauseSignal);
  const pauseSignalRef = useRef(pauseSignal);
  pauseSignalRef.current = pauseSignal;
  const nativeReqRef = useRef(0);
  const nativeLaunchSeqRef = useRef(0);
  const nativeOwnedRef = useRef(false);
  const nativePausedWhileLoadingRef = useRef(false);
  const nativePlaybackRef = useRef<VideoPlayback | null>(null);
  const nativeMountedRef = useRef(true);
  const videoIdRef = useRef(video.id);
  videoIdRef.current = video.id;
  const currentTimeRef = useRef(0);
  const loadingRef = useRef(true);
  const togglePlayPauseRef = useRef<() => void>(() => {});
  const seekToRef = useRef<(t: number) => void>(() => {});
  const scrubberRef = useRef<HTMLDivElement>(null);
  const onPauseAudioRef = useRef(onPauseAudio);
  const onNotifyRef = useRef(onNotify);
  const onSelectVideoRef = useRef(onSelectVideo);
  const onBackRef = useRef(onBack);
  const onCloseRef = useRef(onClose);
  const onMinimizeRef = useRef(onMinimize);
  const onExpandRef = useRef(onExpand);
  const onFullscreenChangeRef = useRef(onFullscreenChange);
  const upNextRef = useRef(upNext);
  const titleRef = useRef(title);
  const channelNameRef = useRef(channelName);
  onPauseAudioRef.current = onPauseAudio;
  onNotifyRef.current = onNotify;
  onSelectVideoRef.current = onSelectVideo;
  onBackRef.current = onBack;
  onCloseRef.current = onClose;
  onMinimizeRef.current = onMinimize;
  onExpandRef.current = onExpand;
  onFullscreenChangeRef.current = onFullscreenChange;
  upNextRef.current = upNext;
  titleRef.current = title;
  channelNameRef.current = channelName;

  const [hasVideoFrame, setHasVideoFrame] = useState(false);
  const [nativeRetry, setNativeRetry] = useState<{ id: string; seq: number }>({ id: video.id, seq: 0 });
  const nativeRetrySeq = nativeRetry.id === video.id ? nativeRetry.seq : 0;
  const [vttCues, setVttCues] = useState<Array<{ start: number; end: number; text: string }>>([]);
  const nativeSeekGuardRef = useRef<{ target: number; ts: number }>({ target: 0, ts: 0 });
  const nativeStartedRef = useRef(false);
  const nativeEndedSentRef = useRef(false);
  const surfaceOwnerRef = useRef(Symbol("youtube-inline-video"));

  const [stableVolume, setStableVolume] = useState(() =>
    readBoolPref("dmusic-yt-stable-volume", false),
  );
  const [isCompactViewport, setIsCompactViewport] = useState(() =>
    typeof window !== "undefined" ? window.innerWidth <= 760 : false,
  );
  const minimizedRef = useRef(minimized);
  minimizedRef.current = minimized;
  const swipeRef = useRef<{
    active: boolean;
    dragging: boolean;
    startX: number;
    startY: number;
    lastY: number;
    lastTs: number;
    velY: number;
    dragY: number;
    rafId: number;
  }>({
    active: false,
    dragging: false,
    startX: 0,
    startY: 0,
    lastY: 0,
    lastTs: 0,
    velY: 0,
    dragY: 0,
    rafId: 0,
  });
  const syncSurfaceNowRef = useRef<() => void>(() => {});
  const scheduleSurfaceSyncRef = useRef<(ms?: number) => void>(() => {});
  const swipeEndTsRef = useRef(0);
  const ytAudioRef = useRef<{
    ctx: AudioContext;
    source: MediaElementAudioSourceNode;
    gain: GainNode;
    limiter: DynamicsCompressorNode;
    postTrim: GainNode;
    mode: "bypass" | "stable" | null;
  } | null>(null);

  const speedRef = useRef(1);
  const liveRef = useRef(video.isLive);
  const liveVideoIdRef = useRef(video.id);
  liveVideoIdRef.current = video.id;
  const livePausedRef = useRef(false);
  const [isLive, setIsLive] = useState(video.isLive);
  const [liveWindow, setLiveWindow] = useState({ start: 0, end: 0 });
  const autoplayRef = useRef(readBoolPref("dmusic-yt-autoplay", DEFAULT_YT_AUTOPLAY));
  const hideTimerRef = useRef<number | null>(null);
  const toastTimerRef = useRef<number | null>(null);
  const rippleTimerRef = useRef<number | null>(null);
  const lastTapRef = useRef<{ ts: number; side: "left" | "center" | "right" }>({
    ts: 0,
    side: "center",
  });
  const tapTimerRef = useRef<number | null>(null);
  const manualExitTsRef = useRef(0);
  const pinchRef = useRef<{ active: boolean; startDist: number; startScale: number }>({
    active: false,
    startDist: 0,
    startScale: 1,
  });

  const hlsRef = useRef<{
    destroy: () => void;
    liveSyncPosition?: number | null;
    currentLevel: number;
    audioTrack: number;
    audioTracks: Array<{
      id: number;
      name?: string;
      lang?: string;
      default?: boolean;
    }>;
  } | null>(null);
  const shakaRef = useRef<{
    destroy: () => Promise<void>;
    selectVariantTrack: (t: unknown, clearBuffer?: boolean) => void;
    configure: (cfg: object) => void;
    addEventListener: (name: string, fn: (ev: unknown) => void) => void;
    getVariantTracks: () => Array<{
      id: number;
      height?: number | null;
      bandwidth: number;
      active: boolean;
    }>;
  } | null>(null);

  const [playback, setPlayback] = useState<VideoPlayback | null>(null);
  const [loading, setLoading] = useState(true);
  loadingRef.current = loading;
  const [buffering, setBuffering] = useState(false);
  const [error, setError] = useState("");
  const [playing, setPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  currentTimeRef.current = currentTime;
  const [duration, setDuration] = useState(video.duration || 0);
  const [bufferedEnd, setBufferedEnd] = useState(0);
  const [scrubTime, setScrubTime] = useState<number | null>(null);

  const [controlsVisible, setControlsVisible] = useState(true);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [moreOpen, setMoreOpen] = useState(false);
  const [autoplay, setAutoplay] = useState(() =>
    readBoolPref("dmusic-yt-autoplay", DEFAULT_YT_AUTOPLAY),
  );
  autoplayRef.current = autoplay;

  const [zoomFillPref, setZoomFillPref] = useState(() =>
    readBoolPref("dmusic-yt-zoom-fill", false),
  );
  const [zoomScale, setZoomScale] = useState(1);
  const [isPinching, setIsPinching] = useState(false);
  const [videoAspect, setVideoAspect] = useState(16 / 9);
  const [stageSize, setStageSize] = useState({ w: 16, h: 9 });
  const [zoomToast, setZoomToast] = useState<string | null>(null);
  const [seekRipple, setSeekRipple] = useState<{
    side: "left" | "right";
    seconds: number;
    seq: number;
  } | null>(null);

  const [qualities, setQualities] = useState<
    Array<{ id: number; height: number; bandwidth: number }>
  >([]);
  const [selectedQuality, setSelectedQuality] = useState<number | "auto">(
    "auto",
  );
  const [audioTracks, setAudioTracks] = useState<
    Array<{ id: number; label: string }>
  >([]);
  const [selectedAudioTrack, setSelectedAudioTrack] = useState<number>(0);
  const [volume, setVolume] = useState<number>(() => {
    try {
      const raw = localStorage.getItem("dmusic-yt-volume");
      const n = raw !== null ? Number(raw) : 1;
      return Number.isFinite(n) ? Math.max(0, Math.min(1, n)) : 1;
    } catch {
      return 1;
    }
  });
  const [muted, setMuted] = useState(false);
  const lastVolumeRef = useRef(volume > 0 ? volume : 0.8);
  if (volume > 0) lastVolumeRef.current = volume;
  useEffect(() => {
    onPlaybackChange?.({
      id: `yt:${video.id}`, title, artist: channelName, image: video.thumbnail,
      playing, duration, live: isLive, volume: muted ? 0 : volume,
      hasPrevious: hasPreviousVideo, hasNext: upNext.length > 0,
    });
  }, [video.id, video.thumbnail, title, channelName, playing, duration, isLive, muted, volume, hasPreviousVideo, upNext.length, onPlaybackChange]);
  const [speed, setSpeed] = useState(1);
  speedRef.current = speed;
  const [captionsOn, setCaptionsOn] = useState(false);
  const [selectedSubLang, setSelectedSubLang] = useState<string>("off");
  const [sponsorEnabled, setSponsorEnabled] = useState(true);
  const [sbModes, setSbModes] = useState<Record<string, SponsorMode>>(() =>
    loadSponsorModes(),
  );
  const [sbAskSeg, setSbAskSeg] = useState<SponsorSegment | null>(null);
  const [deArrowOn, setDeArrowOn] = useState<boolean>(() => loadDeArrowEnabled());
  const [streamMode, setStreamMode] = useState<StreamBackendMode>("auto");
  const sponsorEnabledRef = useRef(sponsorEnabled);
  sponsorEnabledRef.current = sponsorEnabled;
  const volumeRef = useRef(volume);
  volumeRef.current = volume;
  const mutedRef = useRef(muted);
  mutedRef.current = muted;
  const [segments, setSegments] = useState<SponsorSegment[]>([]);
  const segmentsRef = useRef<SponsorSegment[]>([]);
  segmentsRef.current = segments;
  const skippedRef = useRef(new Set<string>());
  const sbModesRef = useRef(sbModes);
  sbModesRef.current = sbModes;

  useEffect(() => {
    if (!native) return;
    void backend
      .ytStreamBackendMode()
      .then((m) => setStreamMode(m))
      .catch(() => {});
  }, []);

  const fillScale = useMemo(() => {
    const sw = Math.max(1, stageSize.w);
    const sh = Math.max(1, stageSize.h);
    const stageAspect = sw / sh;
    const va = Math.max(0.5, videoAspect || 16 / 9);
    return Math.max(1, stageAspect / va, va / stageAspect);
  }, [stageSize.w, stageSize.h, videoAspect]);

  const activeChapter = useMemo(() => {
    if (!chapters.length) return null;
    const t = scrubTime ?? currentTime;
    let found = chapters[0];
    for (const ch of chapters) {
      if (ch.position <= t + 0.5) found = ch;
      else break;
    }
    return found;
  }, [chapters, currentTime, scrubTime]);

  const showZoomToast = useCallback((msg: string) => {
    setZoomToast(msg);
    if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    toastTimerRef.current = window.setTimeout(() => {
      setZoomToast(null);
      toastTimerRef.current = null;
    }, 1500);
  }, []);

  const clearHideTimer = useCallback(() => {
    if (hideTimerRef.current) {
      window.clearTimeout(hideTimerRef.current);
      hideTimerRef.current = null;
    }
  }, []);

  const scheduleHideControls = useCallback(() => {
    clearHideTimer();
    if (!playing || menuOpen || moreOpen || scrubTime !== null || loading || error) {
      return;
    }
    hideTimerRef.current = window.setTimeout(() => {
      setControlsVisible(false);
      hideTimerRef.current = null;
    }, 3500);
  }, [clearHideTimer, playing, menuOpen, moreOpen, scrubTime, loading, error]);

  useEffect(() => {
    if (controlsVisible) scheduleHideControls();
    else clearHideTimer();
    return clearHideTimer;
  }, [controlsVisible, playing, menuOpen, moreOpen, scrubTime, loading, error, scheduleHideControls, clearHideTimer]);

  // Keep stage dimensions updated for exact edge-to-edge fillScale math
  useEffect(() => {
    const el = stageRef.current;
    if (!el) return;
    const measure = () => {
      const rect = el.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) {
        setStageSize({ w: rect.width, h: rect.height });
      }
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    window.addEventListener("resize", measure);
    return () => {
      ro.disconnect();
      window.removeEventListener("resize", measure);
    };
  }, [isFullscreen]);

  // Sync HTML fullscreen class + native Android orientation/system bars
  const applyFullscreen = useCallback(
    (next: boolean, manual = false) => {
      if (!next && manual) {
        manualExitTsRef.current = Date.now();
      }
      setIsFullscreen(next);
      onFullscreenChangeRef.current?.(next);
      setMoreOpen(false);
      setMenuOpen(false);
      setControlsVisible(true);
      document.documentElement.classList.toggle("yt-is-fullscreen", next);

      if (!next) {
        setZoomScale(1);
        setIsPinching(false);
      }

      if (android) {
        void backend.setVideoFullscreen(next).catch(() => {});
        return;
      }

      if (typeof document !== "undefined") {
        if (next && stageRef.current && !document.fullscreenElement) {
          void stageRef.current.requestFullscreen?.().catch(() => {});
        } else if (!next && document.fullscreenElement) {
          void document.exitFullscreen?.().catch(() => {});
        }
      }
    },
    [],
  );

  useBackHandler(() => {
    if (moreOpen) { setMoreOpen(false); return true; }
    if (menuOpen) { setMenuOpen(false); return true; }
    if (isFullscreen) { applyFullscreen(false, true); return true; }
    return false;
  }, 80);

  // Restore saved zoom-to-fill preference when entering fullscreen
  useEffect(() => {
    if (isFullscreen) {
      setZoomScale(zoomFillPref && fillScale > 1.04 ? fillScale : 1);
    } else {
      setZoomScale(1);
    }
  }, [isFullscreen, fillScale, zoomFillPref]);

  // Listen for native Android Back button exiting fullscreen + desktop fullscreenchange
  useEffect(() => {
    const onNativeExit = () => {
      manualExitTsRef.current = Date.now();
      setIsFullscreen(false);
      onFullscreenChangeRef.current?.(false);
      setMoreOpen(false);
      setMenuOpen(false);
      setZoomScale(1);
      document.documentElement.classList.remove("yt-is-fullscreen");
    };
    const onDocFsChange = () => {
      if (!android) {
        const active = Boolean(document.fullscreenElement);
        setIsFullscreen(active);
        onFullscreenChangeRef.current?.(active);
        document.documentElement.classList.toggle("yt-is-fullscreen", active);
        if (!active) {
          setZoomScale(1);
          setMoreOpen(false);
          setMenuOpen(false);
        }
      }
    };
    window.addEventListener("dmusic-exit-video-fullscreen", onNativeExit);
    document.addEventListener("fullscreenchange", onDocFsChange);
    return () => {
      window.removeEventListener("dmusic-exit-video-fullscreen", onNativeExit);
      document.removeEventListener("fullscreenchange", onDocFsChange);
    };
  }, []);

  // Auto-enter fullscreen on coarse-pointer rotation to landscape (with manual-exit cooldown)
  useEffect(() => {
    if (typeof window === "undefined" || !window.matchMedia) return;
    const isCoarse = window.matchMedia("(pointer: coarse)").matches;
    if (!isCoarse) return;
    const mql = window.matchMedia("(orientation: landscape)");
    const onChange = (ev: MediaQueryListEvent) => {
      if (Date.now() - manualExitTsRef.current < 1600) return;
      if (ev.matches && !isFullscreen) {
        applyFullscreen(true, false);
      } else if (!ev.matches && isFullscreen) {
        applyFullscreen(false, false);
      }
    };
    mql.addEventListener?.("change", onChange);
    return () => mql.removeEventListener?.("change", onChange);
  }, [isFullscreen, applyFullscreen]);

  useEffect(() => {
    if (typeof window === "undefined" || !window.matchMedia) return;
    const mql = window.matchMedia("(max-width: 760px)");
    const sync = () => setIsCompactViewport(mql.matches);
    sync();
    mql.addEventListener?.("change", sync);
    return () => mql.removeEventListener?.("change", sync);
  }, []);

  // Keep screen awake on Android while watching inline video or livestream
  useEffect(() => {
    if (!nativeMedia) return;
    const shouldKeepAwake = (playing || isFullscreen) && !minimized && !error && visible;
    void backend.setKeepScreenOn(shouldKeepAwake).catch(() => {});
  }, [nativeMedia, playing, isFullscreen, minimized, error, visible]);

  // Guaranteed cleanup on unmount
  useEffect(() => {
    return () => {
      clearHideTimer();
      if (swipeRef.current.rafId) {
        cancelAnimationFrame(swipeRef.current.rafId);
        swipeRef.current.rafId = 0;
      }
      if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
      if (rippleTimerRef.current) window.clearTimeout(rippleTimerRef.current);
      if (tapTimerRef.current) window.clearTimeout(tapTimerRef.current);
      if (ytAudioRef.current) {
        void ytAudioRef.current.ctx.close().catch(() => {});
        ytAudioRef.current = null;
      }
      document.documentElement.classList.remove("yt-is-fullscreen");
      if (android) {
        void backend.setVideoFullscreen(false).catch(() => {});
        void backend.setKeepScreenOn(false).catch(() => {});
      }
    };
  }, [clearHideTimer]);

  useEffect(() => {
    if (pauseSignal !== lastPauseSignalRef.current) {
      lastPauseSignalRef.current = pauseSignal;
      playAllowedRef.current = false;
      livePausedRef.current = true;
      if (nativeMedia) {
        nativePausedWhileLoadingRef.current = true;
        nativeReqRef.current++;
        nativeOwnedRef.current = false;
        nativeStartedRef.current = false;
        loadingRef.current = false;
        setLoading(false);
        setBuffering(false);
        setPlaying(false);
        void backend.player("video_control", { id: `yt:${video.id}`, command: "pause" }).catch(() => {});
      } else {
        videoRef.current?.pause();
      }
    }
  }, [pauseSignal, nativeMedia, video.id]);

  const resetSwipeVisual = useCallback((animate = false) => {
    const sw = swipeRef.current;
    if (sw.rafId) {
      cancelAnimationFrame(sw.rafId);
      sw.rafId = 0;
    }
    sw.active = false;
    sw.dragging = false;
    sw.dragY = 0;
    sw.velY = 0;
    const el = stageRef.current;
    if (el) {
      el.classList.remove("is-swiping");
      el.style.transform = "";
    }
    if (animate) scheduleSurfaceSyncRef.current(280);
    else syncSurfaceNowRef.current();
  }, []);

  useEffect(() => {
    if (minimized) {
      setMenuOpen(false);
      setMoreOpen(false);
      resetSwipeVisual(false);
      if (isFullscreen) applyFullscreen(false, true);
    }
  }, [minimized, isFullscreen, applyFullscreen, resetSwipeVisual]);

  const applyStableVolumeNode = useCallback(() => {
    const nodes = ytAudioRef.current;
    if (!nodes) return;
    const disconnectAll = () => {
      for (const n of [nodes.source, nodes.gain, nodes.limiter, nodes.postTrim]) {
        try {
          n.disconnect();
        } catch {
          // ignore if not connected
        }
      }
    };
    if (!stableVolume) {
      if (nodes.mode !== "bypass") {
        disconnectAll();
        nodes.source.connect(nodes.ctx.destination);
        nodes.mode = "bypass";
      }
      if (nodes.ctx.state === "suspended") {
        void nodes.ctx.resume().catch(() => {});
      }
      return;
    }
    if (nodes.mode !== "stable") {
      disconnectAll();
      nodes.source.connect(nodes.gain);
      nodes.gain.connect(nodes.limiter);
      nodes.limiter.connect(nodes.postTrim);
      nodes.postTrim.connect(nodes.ctx.destination);
      nodes.mode = "stable";
    }
    configureLimiterNode(nodes.limiter, nodes.postTrim, YOUTUBE_LIMITER_CONFIG);
    nodes.gain.gain.value = computeStableVolumeGain(playback?.loudnessDb);
    if (nodes.ctx.state === "suspended") {
      void nodes.ctx.resume().catch(() => {});
    }
  }, [stableVolume, playback?.loudnessDb]);

  const ensureYtAudioProcessing = useCallback(() => {
    const el = videoRef.current;
    if (!native || !el) return;
    if (!stableVolume) {
      if (ytAudioRef.current) applyStableVolumeNode();
      return;
    }
    if (!ytAudioRef.current) {
      try {
        const AudioCtx =
          window.AudioContext ||
          (window as unknown as { webkitAudioContext: typeof AudioContext })
            .webkitAudioContext;
        if (!AudioCtx) return;
        const ctx = new AudioCtx();
        const source = ctx.createMediaElementSource(el);
        const gain = ctx.createGain();
        const limiter = ctx.createDynamicsCompressor();
        const postTrim = ctx.createGain();
        ytAudioRef.current = {
          ctx,
          source,
          gain,
          limiter,
          postTrim,
          mode: null,
        };
      } catch {
        return;
      }
    }
    applyStableVolumeNode();
  }, [stableVolume, applyStableVolumeNode]);

  useEffect(() => {
    if (stableVolume) {
      ensureYtAudioProcessing();
    } else {
      applyStableVolumeNode();
    }
  }, [stableVolume, ensureYtAudioProcessing, applyStableVolumeNode]);

  // Keyboard shortcuts (Desktop)
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const surfaceActive = visibleRef.current || isFullscreen;
      const canToggleSpace = surfaceActive || playAllowedRef.current;
      if (!surfaceActive && !canToggleSpace) return;
      if ((e.target as HTMLElement | null)?.closest("button")) return;
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;
      const el = videoRef.current;
      if (e.key === "Escape") {
        if (!surfaceActive) return;
        if (menuOpen) setMenuOpen(false);
        else if (moreOpen) setMoreOpen(false);
        else if (isFullscreen) applyFullscreen(false, true);
        return;
      }
      if (e.code === "Space") {
        if (!canToggleSpace) return;
        if (nativeMedia) {
          e.preventDefault();
          togglePlayPauseRef.current();
        } else if (el) {
          e.preventDefault();
          if (liveRef.current) livePausedRef.current = !el.paused;
          if (el.paused) {
            playAllowedRef.current = true;
            onPauseAudioRef.current();
            void el.play().catch(() => {});
          } else {
            el.pause();
          }
          setControlsVisible(true);
        }
        return;
      }
      if (!surfaceActive) return;
      if (e.key.toLowerCase() === "i" && !isFullscreen) {
        e.preventDefault();
        if (minimizedRef.current) onExpandRef.current();
        else onMinimizeRef.current();
        return;
      }
      if (e.key.toLowerCase() === "f") {
        e.preventDefault();
        applyFullscreen(!isFullscreen, true);
      } else if (e.key.toLowerCase() === "k") {
        if (nativeMedia) {
          e.preventDefault();
          togglePlayPauseRef.current();
        } else if (el) {
          e.preventDefault();
          if (liveRef.current) livePausedRef.current = !el.paused;
          if (el.paused) {
            playAllowedRef.current = true;
            onPauseAudioRef.current();
            void el.play().catch(() => {});
          } else {
            el.pause();
          }
          setControlsVisible(true);
        }
      } else if (e.key === "ArrowLeft" || e.key.toLowerCase() === "j") {
        if (nativeMedia) {
          e.preventDefault();
          seekToRef.current((el?.currentTime ?? currentTimeRef.current) - 10);
          setControlsVisible(true);
        } else if (el) {
          e.preventDefault();
          if (liveRef.current) seekToRef.current(el.currentTime - 10);
          else el.currentTime = Math.max(0, el.currentTime - 10);
          setControlsVisible(true);
        }
      } else if (e.key === "ArrowRight" || e.key.toLowerCase() === "l") {
        if (nativeMedia) {
          e.preventDefault();
          seekToRef.current((el?.currentTime ?? currentTimeRef.current) + 10);
          setControlsVisible(true);
        } else if (el) {
          e.preventDefault();
          if (liveRef.current) seekToRef.current(el.currentTime + 10);
          else el.currentTime = Math.min(el.duration || duration || 0, el.currentTime + 10);
          setControlsVisible(true);
        }
      } else if (e.key.toLowerCase() === "m") {
        const next = !mutedRef.current;
        mutedRef.current = next;
        let targetVol = volumeRef.current;
        if (!next && targetVol === 0) {
          const restored = lastVolumeRef.current > 0 ? lastVolumeRef.current : 0.8;
          targetVol = restored;
          volumeRef.current = restored;
          setVolume(restored);
          try {
            localStorage.setItem("dmusic-yt-volume", String(restored));
          } catch {
            // ignore
          }
        }
        setMuted(next);
        if (nativeMedia) {
          void backend.player("video_control", { id: `yt:${videoIdRef.current}`, command: "volume", volume: next ? 0 : targetVol }).catch(() => {});
        } else if (el) {
          el.muted = next;
          if (!next) el.volume = targetVol;
        }
        showZoomToast(next ? "Đã tắt tiếng" : "Đã bật tiếng");
      } else if (e.key === "ArrowUp") {
        e.preventDefault();
        const next = Math.min(1, Number((volumeRef.current + 0.05).toFixed(2)));
        volumeRef.current = next;
        lastVolumeRef.current = next;
        mutedRef.current = false;
        setVolume(next);
        setMuted(false);
        try {
          localStorage.setItem("dmusic-yt-volume", String(next));
        } catch {
          // ignore
        }
        if (nativeMedia) {
          void backend.player("video_control", { id: `yt:${videoIdRef.current}`, command: "volume", volume: next }).catch(() => {});
        } else if (el) {
          el.volume = next;
          el.muted = false;
        }
        showZoomToast(`Âm lượng ${Math.round(next * 100)}%`);
        setControlsVisible(true);
      } else if (e.key === "ArrowDown") {
        e.preventDefault();
        const next = Math.max(0, Number((volumeRef.current - 0.05).toFixed(2)));
        volumeRef.current = next;
        if (next > 0) lastVolumeRef.current = next;
        setVolume(next);
        try {
          localStorage.setItem("dmusic-yt-volume", String(next));
        } catch {
          // ignore
        }
        if (nativeMedia) {
          void backend.player("video_control", { id: `yt:${videoIdRef.current}`, command: "volume", volume: mutedRef.current ? 0 : next }).catch(() => {});
        } else if (el) el.volume = next;
        showZoomToast(`Âm lượng ${Math.round(next * 100)}%`);
        setControlsVisible(true);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [isFullscreen, menuOpen, moreOpen, applyFullscreen, duration]);

  const launchNativeVideo = useCallback(
    async (opts?: { forceRefresh?: boolean; show?: boolean; allowReuse?: boolean; intentEpoch?: number }) => {
      if (!nativeMedia) return;
      const sleepEpoch = opts?.intentEpoch ?? androidSleepFence.capture();
      const targetId = `yt:${video.id}`;
      const req = ++nativeReqRef.current;
      const myLaunchSeq = ++nativeLaunchSeqRef.current;
      const pauseAtStart = pauseSignalRef.current;
      nativePausedWhileLoadingRef.current = false;
      playAllowedRef.current = true;
      livePausedRef.current = false;
      loadingRef.current = true;
      setError("");
      setLoading(true);
      setBuffering(true);
      const stale = () =>
        !nativeMountedRef.current ||
        nativeReqRef.current !== req ||
        nativePausedWhileLoadingRef.current ||
        pauseSignalRef.current !== pauseAtStart;

      try {
        // This response may belong to an epoch newer than the tap: use it only
        // to inspect the player, never to upgrade this request's intent.
        const existing = await backend.player("state").catch(() => null);
        if (stale()) return;
        if (opts?.allowReuse) {
          if (
            existing &&
            existing.source === "youtube-video" &&
            existing.id === targetId &&
            !existing.error &&
            (existing.playing || existing.position > 0 || existing.duration > 0 || existing.buffering)
          ) {
            nativeStartedRef.current = true;
            nativeOwnedRef.current = true;
            nativeEndedSentRef.current = Boolean(existing.ended);
            const liveState = Boolean(existing.live ?? video.isLive);
            liveRef.current = liveState;
            setIsLive(liveState);
            setPlaying(Boolean(existing.playing));
            setCurrentTime(existing.position || 0);
            if (typeof existing.speed === "number" && existing.speed > 0) {
              setSpeed(existing.speed);
            }
            if (typeof existing.volume === "number" && Number.isFinite(existing.volume)) {
              const ev = Math.max(0, Math.min(1, existing.volume));
              if (ev <= 0) {
                mutedRef.current = true;
                setMuted(true);
              } else {
                mutedRef.current = false;
                volumeRef.current = ev;
                lastVolumeRef.current = ev;
                setMuted(false);
                setVolume(ev);
              }
            }
            const knownDur = existing.duration || video.duration || 0;
            setDuration(knownDur);
            setBufferedEnd(Math.max(existing.position || 0, existing.buffered ?? 0));
            setBuffering(Boolean(existing.buffering));
            if ((existing.videoWidth ?? 0) > 0 && (existing.videoHeight ?? 0) > 0) {
              setVideoAspect(existing.videoWidth! / existing.videoHeight!);
              setHasVideoFrame(true);
            } else if (existing.playing && !existing.buffering && (existing.position || 0) > 0.25) {
              setHasVideoFrame(true);
            }
            if (Array.isArray(existing.qualities) && existing.qualities.length > 0) {
              setQualities(
                existing.qualities
                  .filter((q) => q && q.height > 0)
                  .map((q) => ({ id: q.height, height: q.height, bandwidth: q.bitrate || 0 })),
              );
            }
            if (typeof existing.selectedQuality === "number") {
              setSelectedQuality(existing.selectedQuality > 0 ? existing.selectedQuality : "auto");
            }
            youtubeTimeStore.setTime(existing.position || 0, knownDur);
            loadingRef.current = false;
            setLoading(false);
            inlineVideoSurface.rebind(surfaceOwnerRef.current);
            void backend
              .videoPlayback(video.id, video.isLive)
              .then((res) => {
                if (!stale()) {
                  nativePlaybackRef.current = res;
                  setPlayback(res);
                }
              })
              .catch(() => {});
            return;
          }
        }

        let res = opts?.forceRefresh ? null : nativePlaybackRef.current;
        if (!res) {
          try {
            res = await backend.videoPlayback(video.id, video.isLive, Boolean(opts?.forceRefresh));
          } catch (err) {
            if (!stale() && err === "stream_unavailable" && !opts?.forceRefresh) {
              await new Promise((r) => setTimeout(r, 400));
              if (stale()) return;
              res = await backend.videoPlayback(video.id, video.isLive, true);
            } else {
              throw err;
            }
          }
        }
        if (stale()) return;
        nativePlaybackRef.current = res;
        setPlayback(res);
        onPauseAudioRef.current();
        await enqueueNativePlaybackWrite(async () => {
          if (stale()) return;
          const started = await backend.startVideo(
            {
              id: targetId,
              title: titleRef.current,
              artist: channelNameRef.current,
              image: video.thumbnail,
              duration: video.duration || 0,
              album: "YouTube",
            },
            res,
            video.isLive,
            opts?.show ?? true,
            sleepEpoch,
          );
          if (started === false) {
            // Expiry won the race. Do not touch a newer selection or surface.
            if (!stale()) {
              nativeOwnedRef.current = nativeStartedRef.current = false;
              loadingRef.current = false;
              setPlaying(false);
              setLoading(false);
              setBuffering(false);
              onNotifyRef.current("Hẹn giờ đã hết. Nhấn Phát để phát lại.");
            }
            return;
          }
          if (stale()) {
            // Native may already have applied the stale write. Pause it before
            // releasing the queue, so this cannot pause the newer selection.
            if (myLaunchSeq === nativeLaunchSeqRef.current) {
              nativeOwnedRef.current = false;
              nativeStartedRef.current = false;
              loadingRef.current = false;
            }
            await backend.player("video_control", { id: targetId, command: "pause" }).catch(() => {});
            return;
          }
          nativeStartedRef.current = true;
          nativeOwnedRef.current = true;
          loadingRef.current = false;
          setPlaying(true);
          setLoading(false);
          inlineVideoSurface.rebind(surfaceOwnerRef.current);
          if (mutedRef.current || volumeRef.current !== 1) {
            await backend
              .player("video_control", {
                id: targetId,
                command: "volume",
                volume: mutedRef.current ? 0 : volumeRef.current,
              })
              .catch(() => {});
          }
          if (!stale() && speedRef.current !== 1) {
            await backend
              .player("video_control", {
                id: targetId,
                command: "speed",
                speed: speedRef.current,
              })
              .catch(() => {});
          }
        });
      } catch (err) {
        if (!stale()) {
          if (opts?.forceRefresh) nativePlaybackRef.current = null;
          setError(
            err === "stream_unavailable"
              ? "Chưa lấy được luồng video YouTube. Hãy thử lại hoặc mở trình phát YouTube."
              : backendMessage(err),
          );
          setBuffering(false);
          loadingRef.current = false;
          setLoading(false);
        }
      }
    },
    [nativeMedia, video.id, video.isLive, video.thumbnail, video.duration],
  );

  useEffect(() => {
    let active = true;
    nativeMountedRef.current = true;
    nativePlaybackRef.current = null;
    nativeOwnedRef.current = false;
    nativePausedWhileLoadingRef.current = false;
    playAllowedRef.current = true;
    youtubeTimeStore.setTime(0, video.duration || 0);
    setLoading(true);
    setBuffering(nativeMedia);
    setError("");
    setPlayback(null);
    setHasVideoFrame(false);
    setVttCues([]);
    nativeStartedRef.current = false;
    nativeEndedSentRef.current = false;
    liveRef.current = video.isLive;
    livePausedRef.current = false;
    setIsLive(video.isLive);
    setLiveWindow({ start: 0, end: 0 });
    setQualities([]);
    setSelectedQuality("auto");
    setAudioTracks([]);
    setSelectedAudioTrack(0);
    setSegments([]);
    setSbAskSeg(null);
    setMenuOpen(false);
    setMoreOpen(false);
    setCurrentTime(0);
    setDuration(video.duration || 0);
    setBufferedEnd(0);
    setScrubTime(null);
    setPlaying(false);
    setCaptionsOn(false);
    setSelectedSubLang("off");
    setControlsVisible(true);
    skippedRef.current.clear();

    if (!native) {
      onPauseAudioRef.current();
      setLoading(false);
      return;
    }

    if (!video.isLive) void backend
      .ytSponsorSegments(video.id)
      .then((segs) => {
        if (active) setSegments(segs);
      })
      .catch(() => {});

    if (nativeMedia) {
      void launchNativeVideo({
        intentEpoch: nativeRetrySeq > 0 ? retryIntentRef.current : initialIntentRef.current,
        forceRefresh: nativeRetrySeq > 0,
        allowReuse: nativeRetrySeq === 0,
        show: true,
      });
      return () => {
        active = false;
        nativeMountedRef.current = false;
        nativeReqRef.current++;
      };
    }

    onPauseAudioRef.current();
    void backend
      .videoPlayback(video.id, video.isLive)
      .then((res) => {
        if (active) setPlayback(res);
      })
      .catch((err) => {
        if (active) setError(backendMessage(err));
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
      nativeMountedRef.current = false;
      nativeReqRef.current++;
    };
  }, [video.id, video.duration, video.isLive, nativeMedia, nativeRetrySeq, launchNativeVideo]);

  useEffect(() => {
    if (!nativeMedia) return;
    let disposed = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const targetId = `yt:${video.id}`;

    const pollNativeState = async () => {
      try {
        const s = await backend.player("state");
        if (disposed) return;
        if (s.source !== "youtube-video" || s.id !== targetId) {
          if (nativeOwnedRef.current || nativeStartedRef.current) {
            nativeOwnedRef.current = false;
            nativeStartedRef.current = false;
            setPlaying(false);
            setBuffering(false);
          }
        } else if (s.id === targetId) {
          nativeStartedRef.current = true;
          nativeOwnedRef.current = true;
          if (s.error) {
            nativePlaybackRef.current = null;
            setError(
              s.error === "stream_unavailable"
                ? "Chưa lấy được luồng video YouTube. Hãy thử lại hoặc mở trình phát YouTube."
                : s.error,
            );
          } else if (!loadingRef.current) {
            setError((prev) => (prev ? "" : prev));
          }
          const isBufferingNow = Boolean(s.buffering);
          setBuffering(isBufferingNow);
          setPlaying(Boolean(s.playing));

          const seekGuard = nativeSeekGuardRef.current;
          const withinSeekGuard =
            Date.now() - seekGuard.ts < 850 &&
            Math.abs((s.position || 0) - seekGuard.target) > 2;
          const pos = withinSeekGuard ? seekGuard.target : (s.position || 0);
          const dur = s.duration > 0 ? s.duration : video.duration || 0;
          setCurrentTime(pos);
          if (dur > 0) setDuration(dur);
          setBufferedEnd(Math.max(pos, s.buffered ?? pos));
          if (s.live !== undefined && Boolean(s.live) !== liveRef.current) {
            liveRef.current = Boolean(s.live);
            setIsLive(Boolean(s.live));
          }
          if ((s.videoWidth ?? 0) > 0 && (s.videoHeight ?? 0) > 0) {
            const aspect = s.videoWidth! / s.videoHeight!;
            if (Number.isFinite(aspect) && aspect > 0.2) setVideoAspect(aspect);
            setHasVideoFrame(true);
          } else if (s.playing && !isBufferingNow && pos > 0.25) {
            setHasVideoFrame(true);
          }
          if (Array.isArray(s.qualities) && s.qualities.length > 0) {
            const nextQ = s.qualities
              .filter((q) => q && q.height > 0)
              .map((q) => ({ id: q.height, height: q.height, bandwidth: q.bitrate || 0 }));
            setQualities((prev) => {
              if (
                prev.length === nextQ.length &&
                prev.every((p, idx) => p.height === nextQ[idx].height && p.bandwidth === nextQ[idx].bandwidth)
              ) {
                return prev;
              }
              return nextQ;
            });
          }
          if (typeof s.selectedQuality === "number") {
            const nextSel: number | "auto" = s.selectedQuality > 0 ? s.selectedQuality : "auto";
            setSelectedQuality((prev) => (prev === nextSel ? prev : nextSel));
          }
          if (s.live && dur > 0) {
            setLiveWindow({ start: 0, end: dur });
          }
          youtubeTimeStore.setTime(pos, dur);

          if (sponsorEnabledRef.current && !liveRef.current && segmentsRef.current.length) {
            let matchedAsk: SponsorSegment | null = null;
            let skipped = false;
            for (const seg of segmentsRef.current) {
              const mode = sbModesRef.current[seg.category] ?? "mark";
              if (mode === "off" || mode === "mark") continue;
              const key = `${seg.category}-${seg.uuid || `${seg.start}-${seg.end}`}`;
              if (pos >= seg.start && pos < seg.end - 0.8) {
                if (mode === "skip" && !skippedRef.current.has(key)) {
                  skippedRef.current.add(key);
                  nativeSeekGuardRef.current = { target: seg.end, ts: Date.now() };
                  setCurrentTime(seg.end);
                  void backend
                    .player("video_control", { id: targetId, command: "seek", position: seg.end })
                    .catch(() => {});
                  showZoomToast(`Đã bỏ qua ${sponsorLabel(seg.category)}`);
                  if (seg.uuid) void backend.ytSponsorViewed(seg.uuid).catch(() => {});
                  setSbAskSeg(null);
                  skipped = true;
                  break;
                }
                if (mode === "ask" && !skippedRef.current.has(key)) {
                  matchedAsk = seg;
                }
              }
            }
            if (!skipped) {
              setSbAskSeg((prev) =>
                prev?.uuid === matchedAsk?.uuid && prev?.start === matchedAsk?.start
                  ? prev
                  : matchedAsk,
              );
            }
          } else {
            setSbAskSeg((prev) => (prev ? null : prev));
          }

          if (s.ended && !nativeEndedSentRef.current && !liveRef.current) {
            nativeEndedSentRef.current = true;
            if (autoplayRef.current && upNextRef.current.length > 0) {
              onSelectVideoRef.current(upNextRef.current[0]);
            }
          } else if (!s.ended) {
            nativeEndedSentRef.current = false;
          }
        }
      } catch {
        // Ignore transient state poll failures while ExoPlayer prepares
      }
      if (!disposed) timer = setTimeout(() => void pollNativeState(), 450);
    };

    void pollNativeState();
    return () => {
      disposed = true;
      if (timer) clearTimeout(timer);
    };
  }, [nativeMedia, video.id, video.duration, showZoomToast]);

  useEffect(() => {
    if (!nativeMedia || !captionsOn || selectedSubLang === "off") {
      setVttCues([]);
      return;
    }
    const sub = playback?.subtitles.find((s) => s.lang === selectedSubLang);
    if (!sub?.url) {
      setVttCues([]);
      return;
    }
    let cancelled = false;
    void fetch(sub.url)
      .then((res) => (res.ok ? res.text() : ""))
      .then((text) => {
        if (!cancelled) setVttCues(text ? parseWebVtt(text) : []);
      })
      .catch(() => {
        if (!cancelled) setVttCues([]);
      });
    return () => {
      cancelled = true;
    };
  }, [nativeMedia, captionsOn, selectedSubLang, playback?.subtitles]);

  const syncNativeSurfaceNow = useCallback(() => {
    if (!nativeMedia) return;
    const stageEl = stageRef.current;
    const suppressed = document.documentElement.classList.contains("yt-suppress-native-surface");
    if (!stageEl || suppressed) {
      clearHoleCutouts();
      inlineVideoSurface.update(surfaceOwnerRef.current, { visible: false });
      return;
    }
    const stageRect = stageEl.getBoundingClientRect();
    const vwW = window.innerWidth;
    const vwH = window.innerHeight;
    if (stageRect.width < 2 || stageRect.height < 2) {
      clearHoleCutouts();
      inlineVideoSurface.update(surfaceOwnerRef.current, { visible: false });
      return;
    }
    const mainEl = document.getElementById("main-content");
    const mainRect = mainEl?.getBoundingClientRect();
    const unclippedClip = isFullscreen || minimized || !mainRect;
    const clipLeft = unclippedClip ? 0 : Math.max(0, mainRect.left);
    const clipTop = unclippedClip ? 0 : Math.max(0, mainRect.top);
    const clipRight = unclippedClip ? vwW : Math.min(vwW, mainRect.right);
    const clipBottom = unclippedClip ? vwH : Math.min(vwH, mainRect.bottom);

    const visLeft = Math.max(clipLeft, stageRect.left);
    const visTop = Math.max(clipTop, stageRect.top);
    const visRight = Math.min(clipRight, stageRect.right);
    const visBottom = Math.min(clipBottom, stageRect.bottom);
    const visW = Math.max(0, visRight - visLeft);
    const visH = Math.max(0, visBottom - visTop);

    if (visW < 2 || visH < 2) {
      clearHoleCutouts();
      inlineVideoSurface.update(surfaceOwnerRef.current, { visible: false });
      return;
    }

    applyHoleCutouts(visLeft, visTop, visRight, visBottom, isFullscreen);
    const cornerRadius = isFullscreen
      ? 0
      : parseFloat(getComputedStyle(stageEl).borderTopLeftRadius || "0") || 0;
    const isAutoFill =
      !isPinching &&
      zoomScale > 1.04 &&
      fillScale > 1.03 &&
      Math.abs(zoomScale - fillScale) < 0.08;

    inlineVideoSurface.update(surfaceOwnerRef.current, {
      visible: true,
      id: `yt:${video.id}`,
      x: visLeft,
      y: visTop,
      width: visW,
      height: visH,
      stageX: stageRect.left,
      stageY: stageRect.top,
      stageWidth: stageRect.width,
      stageHeight: stageRect.height,
      viewportWidth: vwW,
      viewportHeight: vwH,
      cornerRadius,
      zoomScale,
      fillZoom: isAutoFill,
    });
  }, [nativeMedia, video.id, isFullscreen, minimized, isPinching, zoomScale, fillScale]);

  syncSurfaceNowRef.current = syncNativeSurfaceNow;

  useLayoutEffect(() => {
    syncNativeSurfaceNow();
  }, [syncNativeSurfaceNow, miniLayoutKey, hasVideoFrame, loading, error]);

  useEffect(() => {
    if (!nativeMedia) return;
    const stageEl = stageRef.current;
    const hostEl = stageEl?.parentElement;
    const mainEl = document.getElementById("main-content");
    let rafId = 0;

    const scheduleAnimationSync = (ms = 340) => {
      cancelAnimationFrame(rafId);
      const endTs = performance.now() + ms;
      const tick = () => {
        syncNativeSurfaceNow();
        if (performance.now() < endTs) {
          rafId = requestAnimationFrame(tick);
        }
      };
      rafId = requestAnimationFrame(tick);
    };
    scheduleSurfaceSyncRef.current = scheduleAnimationSync;

    const onScrollOrResize = () => syncNativeSurfaceNow();
    const ro = new ResizeObserver(onScrollOrResize);
    if (stageEl) ro.observe(stageEl);
    if (mainEl) ro.observe(mainEl);

    let syncingObserver = false;
    const mo = new MutationObserver((mutations) => {
      if (syncingObserver) return;
      syncingObserver = true;
      try {
        syncNativeSurfaceNow();
        if (mutations.some((m) => m.target === hostEl && (m.attributeName === "class" || m.attributeName === "data-corner"))) {
          scheduleAnimationSync(280);
        }
      } finally {
        syncingObserver = false;
      }
    });
    if (hostEl) {
      mo.observe(hostEl, { attributes: true, attributeFilter: ["style", "class", "data-corner"] });
    }
    mo.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["class"],
    });

    const onOrient = () => scheduleAnimationSync(450);
    mainEl?.addEventListener("scroll", onScrollOrResize, { passive: true });
    window.addEventListener("resize", onScrollOrResize);
    window.addEventListener("orientationchange", onOrient);
    hostEl?.addEventListener("transitionend", onScrollOrResize);
    stageEl?.addEventListener("transitionend", onScrollOrResize);
    scheduleAnimationSync(360);

    return () => {
      cancelAnimationFrame(rafId);
      ro.disconnect();
      mo.disconnect();
      mainEl?.removeEventListener("scroll", onScrollOrResize);
      window.removeEventListener("resize", onScrollOrResize);
      window.removeEventListener("orientationchange", onOrient);
      hostEl?.removeEventListener("transitionend", onScrollOrResize);
      stageEl?.removeEventListener("transitionend", onScrollOrResize);
    };
  }, [nativeMedia, minimized, isFullscreen, syncNativeSurfaceNow]);

  useEffect(() => {
    if (!nativeMedia) return;
    return () => {
      clearHoleCutouts();
      inlineVideoSurface.release(surfaceOwnerRef.current);
    };
  }, [nativeMedia]);

  useEffect(() => {
    const el = videoRef.current;
    if (nativeMedia || !el || !playback) return;

    let cancelled = false;
    let liveRetryTimer: ReturnType<typeof setTimeout> | undefined;
    let liveWatchdog: ReturnType<typeof setInterval> | undefined;

    async function mountPlayer() {
      if (!el || !playback) return;
      if (hlsRef.current) {
        hlsRef.current.destroy();
        hlsRef.current = null;
      }
      if (shakaRef.current) {
        await shakaRef.current.destroy().catch(() => {});
        shakaRef.current = null;
      }

      if (playback.kind === "direct") {
        el.src = playback.url;
        el.playbackRate = speedRef.current;
        void el.play().catch(() => {});
        return;
      }

      if (playback.kind === "hls") {
        const { default: Hls } = await import("hls.js");
        if (cancelled) return;
        if (Hls.isSupported()) {
          const liveConfig = {
            lowLatencyMode: false,
            liveSyncDurationCount: 4,
            liveMaxLatencyDurationCount: Infinity,
            maxLiveSyncPlaybackRate: 1,
            maxBufferLength: 24,
            maxMaxBufferLength: 48,
            backBufferLength: 30,
            capLevelToPlayerSize: true,
            ...(android ? {
              // Some Android decoders reject the HE-AAC rendition that appears
              // first in YouTube live masters. Prefer the compatible AAC-LC group.
              audioPreference: { audioCodec: "mp4a.40.2" },
              videoPreference: { videoCodec: "avc1", preferHDR: false },
            } : {}),
          };
          const hls = new Hls({
            maxBufferLength: 30,
            maxMaxBufferLength: 60,
            backBufferLength: 30,
            fragLoadingMaxRetry: 4,
            manifestLoadingMaxRetry: 4,
            audioPreference: { audioCodec: "mp4a.40.2" },
            ...(liveRef.current ? liveConfig : {}),
          });
          hlsRef.current = hls as unknown as typeof hlsRef.current;
          let recoveredMedia = false;
          let retriedNetwork = false;
          let liveRetries = 0;
          let lastFailure = 0;
          let lastProgress = performance.now();
          let lastPosition = el.currentTime;
          let reconnecting = false;

          const recoverLive = () => {
            if (cancelled || reconnecting) return;
            if (performance.now() - lastFailure > 60_000) liveRetries = 0;
            lastFailure = performance.now();
            if (liveRetries >= 4) {
              setBuffering(false);
              setError("Livestream đang mất kết nối. Hãy thử kết nối lại.");
              return;
            }
            reconnecting = true;
            setBuffering(true);
            hls.stopLoad();
            const delay = Math.min(8_000, 1_000 * 2 ** liveRetries++);
            liveRetryTimer = setTimeout(async () => {
              try {
                const fresh = await backend.videoPlayback(video.id, true, true);
                if (cancelled) return;
                if (fresh.kind !== "hls") throw new Error("Live HLS unavailable");
                setError("");
                reconnecting = false;
                hls.loadSource(fresh.url);
                hls.startLoad(-1);
                lastProgress = performance.now();
              } catch {
                if (!cancelled) {
                  reconnecting = false;
                  recoverLive();
                }
              }
            }, delay);
          };

          hls.on(Hls.Events.LEVEL_LOADED, (_ev, { details }) => {
            if (cancelled) return;
            if (details.live && !liveRef.current) {
              liveRef.current = true;
              setIsLive(true);
              Object.assign(hls.config, liveConfig);
            }
            if (details.live) {
              const start = details.fragments[0]?.start ?? 0;
              setLiveWindow({ start, end: details.edge });
            }
          });
          hls.on(Hls.Events.FRAG_BUFFERED, () => {
            if (!liveRef.current || cancelled) return;
            reconnecting = false;
            if (el.readyState >= 3) setError("");
          });
          liveWatchdog = setInterval(() => {
            if (cancelled || !liveRef.current || livePausedRef.current) return;
            if (Math.abs(el.currentTime - lastPosition) > 0.1) {
              lastProgress = performance.now();
              lastPosition = el.currentTime;
            } else if (el.seeking || el.paused) {
              lastProgress = performance.now();
              lastPosition = el.currentTime;
            } else if (performance.now() - lastProgress > 15_000) {
              recoverLive();
            }
          }, 3_000);

          const syncHlsAudioTracks = () => {
            if (cancelled) return;
            const list = (hls.audioTracks ?? []).map((t, idx) => {
              const name = (t.name || t.lang || `Âm thanh ${idx + 1}`).trim();
              return { id: idx, label: name, raw: t };
            });
            if (!list.length) {
              setAudioTracks([]);
              return;
            }
            const scoreTrack = (t: { name?: string; lang?: string; default?: boolean }) => {
              const n = (t.name || "").toLowerCase();
              const l = (t.lang || "").toLowerCase();
              const autoDub = n.includes("dubbed-auto");
              const dubbed = autoDub || n.includes("dubbed");
              const orig = !dubbed && (n.includes("original") || n.includes("gốc"));
              return (
                (orig ? 1000 : 0) +
                (!autoDub ? 500 : 0) +
                (!dubbed ? 200 : 0) +
                (!dubbed && t.default ? 100 : 0) +
                (l === "vi" || l.startsWith("vi-") ? 10 : 0)
              );
            };
            const cur = list[hls.audioTrack];
            const best = list.reduce((a, b) =>
              scoreTrack(b.raw) > scoreTrack(a.raw) ? b : a,
            );
            if (!cur || scoreTrack(best.raw) > scoreTrack(cur.raw)) {
              hls.audioTrack = best.id;
              setSelectedAudioTrack(best.id);
            } else {
              setSelectedAudioTrack(cur.id);
            }
            setAudioTracks(list.map(({ id, label }) => ({ id, label })));
          };

          hls.on(Hls.Events.AUDIO_TRACKS_UPDATED, syncHlsAudioTracks);
          hls.on(Hls.Events.MANIFEST_PARSED, (_ev, data) => {
            if (cancelled) return;
            if (android && liveRef.current) {
              const compatible = data.levels
                .map((level, id) => ({ level, id }))
                .filter(({ level }) => level.audioCodec === "mp4a.40.2"
                  && level.videoCodec?.startsWith("avc1") && level.height <= 480)
                .sort((a, b) => b.level.height - a.level.height);
              if (compatible.length) hls.startLevel = compatible[0].id;
            }
            const byHeight = new Map<
              number,
              { id: number; height: number; bandwidth: number }
            >();
            data.levels.forEach((lvl, idx) => {
              if (!lvl.height) return;
              const bw = lvl.bitrate || 0;
              const prev = byHeight.get(lvl.height);
              if (!prev || bw > prev.bandwidth) {
                byHeight.set(lvl.height, {
                  id: idx,
                  height: lvl.height,
                  bandwidth: bw,
                });
              }
            });
            setQualities(
              [...byHeight.values()].sort((a, b) => b.height - a.height),
            );
            syncHlsAudioTracks();
            el.playbackRate = speedRef.current;
            if (!liveRef.current || !livePausedRef.current) void el.play().catch(() => {});
          });

          hls.on(Hls.Events.ERROR, (_ev, data) => {
            if (cancelled || !data.fatal) return;
            if (liveRef.current) {
              if (data.type === Hls.ErrorTypes.MEDIA_ERROR && !recoveredMedia) {
                recoveredMedia = true;
                hls.recoverMediaError();
              } else {
                recoverLive();
              }
              return;
            }
            if (data.type === Hls.ErrorTypes.NETWORK_ERROR && !retriedNetwork) {
              retriedNetwork = true;
              hls.startLoad();
              return;
            }
            if (data.type === Hls.ErrorTypes.MEDIA_ERROR && !recoveredMedia) {
              recoveredMedia = true;
              hls.recoverMediaError();
              return;
            }
            setError("Luồng video bị gián đoạn khi phát hoặc tua.");
          });

          hls.loadSource(playback.url);
          hls.attachMedia(el);
          return;
        }
        if (el.canPlayType("application/vnd.apple.mpegurl")) {
          el.src = playback.url;
          el.playbackRate = speedRef.current;
          void el.play().catch(() => {});
          return;
        }
      }

      const mod = await import("shaka-player");
      const shaka = mod.default;
      shaka.polyfill.installAll();

      if (cancelled || !shaka.Player.isBrowserSupported()) {
        return;
      }

      const player = new shaka.Player();
      await player.attach(el);
      if (cancelled) {
        await player.destroy();
        return;
      }
      shakaRef.current = player as unknown as typeof shakaRef.current;

      player.addEventListener("error", (event: unknown) => {
        const detail = (event as { detail?: { severity?: number } })?.detail;
        if (!cancelled && detail?.severity === 2) {
          setError("Luồng video bị gián đoạn khi phát hoặc tua.");
        }
      });

      player.configure({
        streaming: {
          bufferingGoal: 24,
          rebufferingGoal: 1.5,
          bufferBehind: 30,
          lowLatencyMode: false,
          retryParameters: {
            maxAttempts: 4,
            baseDelay: 350,
            backoffFactor: 1.8,
            fuzzFactor: 0.3,
            timeout: 15000,
          },
        },
        abr: { enabled: true },
      });

      await player.load(playback.url);
      if (cancelled) return;

      el.playbackRate = speedRef.current;

      const tracks = player.getVariantTracks();
      const byHeight = new Map<
        number,
        { id: number; height: number; bandwidth: number }
      >();
      for (const t of tracks) {
        if (!t.height) continue;
        const prev = byHeight.get(t.height);
        if (!prev || t.bandwidth > prev.bandwidth) {
          byHeight.set(t.height, {
            id: t.id,
            height: t.height,
            bandwidth: t.bandwidth,
          });
        }
      }
      setQualities([...byHeight.values()].sort((a, b) => b.height - a.height));
      void el.play().catch(() => {});
    }

    void mountPlayer().catch(() => {
      if (!cancelled) {
        setError("Không giải mã được luồng video.");
      }
    });

    return () => {
      cancelled = true;
      clearTimeout(liveRetryTimer);
      clearInterval(liveWatchdog);
      if (hlsRef.current) {
        hlsRef.current.destroy();
        hlsRef.current = null;
      }
      if (shakaRef.current) {
        void shakaRef.current.destroy().catch(() => {});
        shakaRef.current = null;
      }
    };
  }, [playback]);

  useEffect(() => {
    if (nativeMedia) {
      if (nativeStartedRef.current) {
        void backend
          .player("video_control", { id: `yt:${video.id}`, command: "speed", speed })
          .catch(() => {});
      }
      return;
    }
    if (videoRef.current) {
      videoRef.current.playbackRate = speed;
    }
  }, [speed, nativeMedia, video.id]);

  useEffect(() => {
    if (nativeMedia) {
      if (nativeStartedRef.current) {
        void backend
          .player("video_control", {
            id: `yt:${video.id}`,
            command: "volume",
            volume: muted ? 0 : volume,
          })
          .catch(() => {});
      }
      return;
    }
    const el = videoRef.current;
    if (!el) return;
    el.volume = volume;
    el.muted = muted;
  }, [volume, muted, playback, nativeMedia, video.id]);

  useEffect(() => {
    const el = videoRef.current;
    if (!el) return;
    const tracks = el.textTracks;
    for (let i = 0; i < tracks.length; i++) {
      const tr = tracks[i];
      if (!captionsOn || selectedSubLang === "off") {
        tr.mode = "disabled";
      } else {
        tr.mode = tr.language === selectedSubLang ? "showing" : "disabled";
      }
    }
  }, [captionsOn, selectedSubLang, playback?.subtitles]);

  function handleQualityChange(val: string) {
    if (nativeMedia) {
      const nextHeight = val === "auto" ? 0 : Math.max(0, Number(val) || 0);
      setSelectedQuality(nextHeight > 0 ? nextHeight : "auto");
      void backend
        .player("video_control", {
          id: `yt:${video.id}`,
          command: "quality",
          height: nextHeight,
        })
        .catch(() => {});
      showZoomToast(nextHeight > 0 ? `Chất lượng: ${nextHeight}p` : "Chất lượng: Tự động");
      return;
    }
    const hls = hlsRef.current;
    if (hls) {
      if (val === "auto") {
        setSelectedQuality("auto");
        hls.currentLevel = -1;
      } else {
        const idx = Number(val);
        setSelectedQuality(idx);
        hls.currentLevel = idx;
      }
      return;
    }
    const player = shakaRef.current;
    if (!player) return;
    if (val === "auto") {
      setSelectedQuality("auto");
      player.configure({ abr: { enabled: true } });
      return;
    }
    const id = Number(val);
    const track = player.getVariantTracks().find((t) => t.id === id);
    if (track) {
      setSelectedQuality(id);
      player.configure({ abr: { enabled: false } });
      player.selectVariantTrack(track, true);
    }
  }

  function togglePlayPause() {
    if (nativeMedia) {
      if (loadingRef.current && !nativeOwnedRef.current) {
        nativePausedWhileLoadingRef.current = true;
        nativeReqRef.current++;
        playAllowedRef.current = false;
        if (liveRef.current) livePausedRef.current = true;
        loadingRef.current = false;
        setLoading(false);
        setBuffering(false);
        setPlaying(false);
        setControlsVisible(true);
        return;
      }
      const nextPlay = !(nativeOwnedRef.current && playing);
      playAllowedRef.current = nextPlay;
      if (liveRef.current) livePausedRef.current = !nextPlay;
      if (nextPlay && !nativeOwnedRef.current) {
        void launchNativeVideo({ show: false });
        setControlsVisible(true);
        return;
      }
      if (nextPlay) onPauseAudioRef.current();
      setPlaying(nextPlay);
      void backend
        .player("video_control", {
          id: `yt:${video.id}`,
          command: nextPlay ? "play" : "pause",
        })
        .catch(() => {});
      setControlsVisible(true);
      return;
    }
    const el = videoRef.current;
    if (!el) {
      setPlaying((v) => !v);
      setControlsVisible(true);
      return;
    }
    if (liveRef.current) livePausedRef.current = !el.paused;
    if (el.paused) {
      playAllowedRef.current = true;
      onPauseAudioRef.current();
      void el.play().catch(() => {});
    } else {
      el.pause();
    }
    setControlsVisible(true);
  }

  function toggleCaptions() {
    const subs = playback?.subtitles ?? [];
    if (!subs.length) {
      showZoomToast("Video này không có phụ đề");
      return;
    }
    if (captionsOn) {
      setCaptionsOn(false);
      setSelectedSubLang("off");
      showZoomToast("Đã tắt phụ đề");
    } else {
      const first = subs.find((s) => s.lang.startsWith("vi")) ?? subs[0];
      setSelectedSubLang(first.lang);
      setCaptionsOn(true);
      showZoomToast(`Phụ đề: ${first.label}`);
    }
  }

  function toggleZoomFill() {
    const isCurrentlyZoomed = zoomScale > 1.05;
    if (isCurrentlyZoomed || fillScale <= 1.03) {
      setZoomScale(1);
      setZoomFillPref(false);
      writeBoolPref("dmusic-yt-zoom-fill", false);
      showZoomToast("Bản gốc");
    } else {
      setZoomScale(fillScale);
      setZoomFillPref(true);
      writeBoolPref("dmusic-yt-zoom-fill", true);
      showZoomToast("Đã thu phóng để lấp đầy");
    }
  }

  function seekTo(sec: number) {
    if (nativeMedia) {
      const dur = duration || liveWindow.end || 0;
      const clamped = Math.max(0, dur > 0 ? Math.min(dur, sec) : sec);
      nativeSeekGuardRef.current = { target: clamped, ts: Date.now() };
      setCurrentTime(clamped);
      void backend
        .player("video_control", {
          id: `yt:${video.id}`,
          command: "seek",
          position: clamped,
        })
        .catch(() => {});
      return;
    }
    if (liveRef.current) {
      const el = videoRef.current;
      if (!el || !el.seekable.length || !Number.isFinite(sec)) return;
      const start = el.seekable.start(el.seekable.length - 1);
      const end = el.seekable.end(el.seekable.length - 1);
      const next = Math.max(start, Math.min(end - 0.1, sec));
      el.currentTime = next;
      setCurrentTime(next);
      return;
    }
    const dur = videoRef.current?.duration || duration || 0;
    const clamped = Math.max(0, dur > 0 ? Math.min(dur, sec) : sec);
    if (videoRef.current) {
      videoRef.current.currentTime = clamped;
    }
    setCurrentTime(clamped);
  }
  togglePlayPauseRef.current = togglePlayPause;
  seekToRef.current = seekTo;
  controlRef.current = {
    seek: (seconds) => {
      const target = liveRef.current && liveWindow.end > liveWindow.start
        ? liveWindow.start + seconds
        : seconds;
      seekTo(target);
      const el = videoRef.current;
      const pos = el?.currentTime ?? target;
      if (liveRef.current && liveWindow.end > liveWindow.start) {
        youtubeTimeStore.setTime(
          Math.max(0, pos - liveWindow.start),
          liveWindow.end - liveWindow.start,
        );
      } else {
        youtubeTimeStore.setTime(pos, duration);
      }
    },
    toggle: togglePlayPause,
    play: () => {
      playAllowedRef.current = true;
      livePausedRef.current = false;
      if (nativeMedia && !nativeOwnedRef.current) {
        void launchNativeVideo({ show: false });
        return;
      }
      onPauseAudioRef.current();
      if (nativeMedia) {
        const epochAtTap = androidSleepFence.capture();
        const targetId = `yt:${video.id}`;
        const tapPauseSignal = pauseSignalRef.current;
        setPlaying(true);
        void backend.player("video_control", { id: targetId, command: "play" }).then((st) => {
          if (st && typeof st.sleepEpoch === "number" && st.sleepEpoch > epochAtTap && !st.playing && nativeMountedRef.current && video.id === videoIdRef.current && pauseSignalRef.current === tapPauseSignal) {
            setPlaying(false);
            onNotifyRef.current("Hẹn giờ đã hết. Nhấn Phát để phát lại.");
          }
        }).catch(() => {});
      } else {
        void videoRef.current?.play().catch(() => {});
      }
    },
    pause: () => {
      playAllowedRef.current = false;
      livePausedRef.current = true;
      if (nativeMedia) {
        nativePausedWhileLoadingRef.current = true;
        nativeReqRef.current++;
        nativeOwnedRef.current = false;
        nativeStartedRef.current = false;
        loadingRef.current = false;
        setLoading(false);
        setBuffering(false);
        setPlaying(false);
        void backend.player("video_control", { id: `yt:${video.id}`, command: "pause" }).catch(() => {});
      } else {
        videoRef.current?.pause();
      }
    },
    setVolume: (value) => {
      const next = Math.max(0, Math.min(1, value));
      if (next <= 0) {
        mutedRef.current = true;
        setMuted(true);
        if (nativeMedia) {
          void backend.player("video_control", { id: `yt:${video.id}`, command: "volume", volume: 0 }).catch(() => {});
        } else if (videoRef.current) {
          videoRef.current.muted = true;
        }
        return;
      }
      lastVolumeRef.current = next;
      volumeRef.current = next;
      mutedRef.current = false;
      setVolume(next);
      setMuted(false);
      if (nativeMedia) {
        void backend.player("video_control", { id: `yt:${video.id}`, command: "volume", volume: next }).catch(() => {});
      } else if (videoRef.current) {
        videoRef.current.volume = next;
        videoRef.current.muted = false;
      }
      try {
        localStorage.setItem("dmusic-yt-volume", String(next));
      } catch {
        // ignore
      }
    },
    previous: () => onPreviousVideo(),
    next: () => { const next = upNextRef.current[0]; if (next) onSelectVideoRef.current(next); },
    restore: () => onExpandRef.current(),
  };

  function triggerDoubleTapSeek(side: "left" | "right") {
    const delta = side === "left" ? -10 : 10;
    const base = videoRef.current?.currentTime ?? currentTime;
    seekTo(base + delta);
    setSeekRipple((prev) => ({
      side,
      seconds: prev && prev.side === side ? prev.seconds + 10 : 10,
      seq: (prev?.seq ?? 0) + 1,
    }));
    if (rippleTimerRef.current) window.clearTimeout(rippleTimerRef.current);
    rippleTimerRef.current = window.setTimeout(() => {
      setSeekRipple(null);
      rippleTimerRef.current = null;
    }, 650);
  }

  const applySwipeTransform = useCallback((rawDy: number) => {
    const el = stageRef.current;
    if (!el) return;
    const clamped = rawDy <= 180 ? Math.max(0, rawDy) : 180 + (rawDy - 180) * 0.35;
    const capped = Math.min(280, clamped);
    const scale = Math.max(0.84, 1 - capped / 920);
    swipeRef.current.dragY = capped;
    el.style.transform = `translate3d(0, ${capped.toFixed(2)}px, 0) scale(${scale.toFixed(4)})`;
    if (swipeRef.current.rafId) return;
    swipeRef.current.rafId = requestAnimationFrame(() => {
      swipeRef.current.rafId = 0;
      syncSurfaceNowRef.current();
    });
  }, []);

  const canSwipeDownRef = useRef(true);
  canSwipeDownRef.current = !minimized && !menuOpen && !moreOpen && scrubTime === null && zoomScale <= 1.04;

  // Non-passive native touchmove listener prevents WebView scroll/pull-to-refresh
  // jitter while actively dragging the video down or pinching to zoom.
  useEffect(() => {
    const el = stageRef.current;
    if (!el) return;
    const onNativeTouchMove = (ev: TouchEvent) => {
      if (pinchRef.current.active && ev.touches.length === 2) {
        ev.preventDefault();
        return;
      }
      if (!swipeRef.current.active || ev.touches.length !== 1 || !canSwipeDownRef.current) return;
      const touch = ev.touches[0];
      const dx = touch.clientX - swipeRef.current.startX;
      const dy = touch.clientY - swipeRef.current.startY;
      if (!swipeRef.current.dragging) {
        if (dy > 10 && Math.abs(dy) > Math.abs(dx) * 1.25) {
          swipeRef.current.dragging = true;
          swipeRef.current.lastY = touch.clientY;
          swipeRef.current.lastTs = performance.now();
          swipeRef.current.velY = 0;
          el.classList.add("is-swiping");
          if (tapTimerRef.current) {
            window.clearTimeout(tapTimerRef.current);
            tapTimerRef.current = null;
          }
        } else if (dy < -10 || Math.abs(dx) > Math.abs(dy) * 1.15) {
          swipeRef.current.active = false;
          return;
        }
      }
      if (swipeRef.current.dragging) {
        ev.preventDefault();
        const now = performance.now();
        const dt = now - swipeRef.current.lastTs;
        if (dt >= 8) {
          const inst = (touch.clientY - swipeRef.current.lastY) / dt;
          swipeRef.current.velY = swipeRef.current.velY * 0.35 + inst * 0.65;
          swipeRef.current.lastY = touch.clientY;
          swipeRef.current.lastTs = now;
        }
        applySwipeTransform(dy);
      }
    };
    const onVisibility = () => {
      if (document.hidden) resetSwipeVisual(false);
    };
    el.addEventListener("touchmove", onNativeTouchMove, { passive: false });
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      el.removeEventListener("touchmove", onNativeTouchMove);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [applySwipeTransform, resetSwipeVisual]);

  function handleSurfaceTouchStart(e: React.TouchEvent<HTMLDivElement>) {
    if (minimizedRef.current) return;
    if (e.touches.length === 2) {
      resetSwipeVisual(false);
      const dx = e.touches[0].clientX - e.touches[1].clientX;
      const dy = e.touches[0].clientY - e.touches[1].clientY;
      pinchRef.current = {
        active: true,
        startDist: Math.hypot(dx, dy) || 1,
        startScale: zoomScale,
      };
      setIsPinching(true);
      if (tapTimerRef.current) {
        window.clearTimeout(tapTimerRef.current);
        tapTimerRef.current = null;
      }
      return;
    }
    if (
      e.touches.length === 1 &&
      canSwipeDownRef.current &&
      !(e.target as HTMLElement).closest(".yt-ctrl-interactive")
    ) {
      const now = performance.now();
      swipeRef.current = {
        active: true,
        dragging: false,
        startX: e.touches[0].clientX,
        startY: e.touches[0].clientY,
        lastY: e.touches[0].clientY,
        lastTs: now,
        velY: 0,
        dragY: 0,
        rafId: swipeRef.current.rafId,
      };
    }
  }

  function handleSurfaceTouchMove(e: React.TouchEvent<HTMLDivElement>) {
    if (pinchRef.current.active && e.touches.length === 2) {
      const dx = e.touches[0].clientX - e.touches[1].clientX;
      const dy = e.touches[0].clientY - e.touches[1].clientY;
      const dist = Math.hypot(dx, dy);
      const ratio = dist / pinchRef.current.startDist;
      const next = Math.max(0.95, Math.min(3.0, pinchRef.current.startScale * ratio));
      setZoomScale(next);
    }
  }

  function handleSurfaceTouchEnd(cancelled = false) {
    if (pinchRef.current.active) {
      pinchRef.current.active = false;
      setIsPinching(false);
      setZoomScale((cur) => {
        if (cur < 1.08) {
          setZoomFillPref(false);
          writeBoolPref("dmusic-yt-zoom-fill", false);
          showZoomToast("Bản gốc");
          return 1;
        }
        if (fillScale > 1.05 && cur <= fillScale + 0.15) {
          setZoomFillPref(true);
          writeBoolPref("dmusic-yt-zoom-fill", true);
          showZoomToast("Đã thu phóng để lấp đầy");
          return fillScale;
        }
        setZoomFillPref(true);
        writeBoolPref("dmusic-yt-zoom-fill", true);
        showZoomToast(`${cur.toFixed(1)}x`);
        return cur;
      });
    }
    const sw = swipeRef.current;
    if (sw.active) {
      const wasDragging = sw.dragging;
      const finalDy = sw.dragY;
      const finalVel = sw.velY;
      const staleDrag = performance.now() - sw.lastTs > 140;
      const shouldMinimize =
        !cancelled &&
        wasDragging &&
        (finalDy >= 72 || (!staleDrag && finalDy >= 28 && finalVel >= 0.42));
      if (wasDragging) {
        swipeEndTsRef.current = Date.now();
      }
      resetSwipeVisual(!shouldMinimize && wasDragging);
      if (shouldMinimize) {
        if (isFullscreen) applyFullscreen(false, true);
        else onMinimizeRef.current();
        scheduleSurfaceSyncRef.current(300);
      }
    }
  }

  function handleSurfaceMouseDown(e: React.MouseEvent<HTMLDivElement>) {
    if (
      e.button !== 0 ||
      !canSwipeDownRef.current ||
      (e.target as HTMLElement).closest(".yt-ctrl-interactive")
    ) {
      return;
    }
    const startX = e.clientX;
    const startY = e.clientY;
    let lastY = startY;
    let lastTs = performance.now();
    let velY = 0;
    let dragging = false;

    const onMove = (ev: MouseEvent) => {
      const dx = ev.clientX - startX;
      const dy = ev.clientY - startY;
      if (!dragging) {
        if (dy > 14 && Math.abs(dy) > Math.abs(dx) * 1.3) {
          dragging = true;
          stageRef.current?.classList.add("is-swiping");
        } else if (dy < -12 || Math.abs(dx) > Math.abs(dy) * 1.2) {
          cleanup();
          return;
        }
      }
      if (dragging) {
        const now = performance.now();
        const dt = now - lastTs;
        if (dt >= 8) {
          const inst = (ev.clientY - lastY) / dt;
          velY = velY * 0.35 + inst * 0.65;
          lastY = ev.clientY;
          lastTs = now;
        }
        applySwipeTransform(dy);
      }
    };
    const cleanup = () => {
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
    };
    const onUp = () => {
      cleanup();
      if (!dragging) return;
      swipeEndTsRef.current = Date.now();
      const finalDy = swipeRef.current.dragY;
      const shouldMinimize = finalDy >= 72 || (performance.now() - lastTs <= 140 && finalDy >= 28 && velY >= 0.42);
      resetSwipeVisual(!shouldMinimize);
      if (shouldMinimize) {
        if (isFullscreen) applyFullscreen(false, true);
        else onMinimizeRef.current();
        scheduleSurfaceSyncRef.current(300);
      }
    };
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
  }

  function handleSurfaceClick(e: React.MouseEvent<HTMLDivElement>) {
    if (Date.now() - swipeEndTsRef.current < 260) return;
    if ((e.target as HTMLElement).closest(".yt-ctrl-interactive")) return;
    if (minimizedRef.current) {
      onExpandRef.current();
      return;
    }
    if (menuOpen) {
      setMenuOpen(false);
      return;
    }
    if (moreOpen) {
      setMoreOpen(false);
      return;
    }
    const rect = e.currentTarget.getBoundingClientRect();
    const relX = (e.clientX - rect.left) / Math.max(1, rect.width);
    const side: "left" | "center" | "right" =
      relX < 0.36 ? "left" : relX > 0.64 ? "right" : "center";
    const now = Date.now();
    if (side !== "center" && lastTapRef.current.side === side && now - lastTapRef.current.ts < 300) {
      if (tapTimerRef.current) {
        window.clearTimeout(tapTimerRef.current);
        tapTimerRef.current = null;
      }
      lastTapRef.current = { ts: now, side };
      triggerDoubleTapSeek(side);
      return;
    }
    lastTapRef.current = { ts: now, side };
    if (tapTimerRef.current) window.clearTimeout(tapTimerRef.current);
    tapTimerRef.current = window.setTimeout(() => {
      setControlsVisible((v) => !v);
      tapTimerRef.current = null;
    }, 240);
  }

  function updateScrubFromClientX(clientX: number, commit: boolean) {
    const bar = scrubberRef.current;
    const total = isLive ? liveWindow.end - liveWindow.start : videoRef.current?.duration || duration || 0;
    if (!bar || total <= 0) return;
    const rect = bar.getBoundingClientRect();
    const pct = Math.max(0, Math.min(1, (clientX - rect.left) / Math.max(1, rect.width)));
    const next = (isLive ? liveWindow.start : 0) + pct * total;
    if (commit) {
      seekTo(next);
      setScrubTime(null);
      scheduleHideControls();
    } else {
      setScrubTime(next);
      setControlsVisible(true);
      clearHideTimer();
    }
  }

  const displayTime = scrubTime ?? currentTime;
  const activeSubtitleText = useMemo(() => {
    if (!nativeMedia || !captionsOn || selectedSubLang === "off" || !vttCues.length) return "";
    return vttCues
      .filter((c) => displayTime >= c.start && displayTime <= c.end)
      .map((c) => c.text)
      .join("\n");
  }, [nativeMedia, captionsOn, selectedSubLang, vttCues, displayTime]);
  const timelineStart = isLive ? liveWindow.start : 0;
  const totalDur = isLive ? Math.max(0, liveWindow.end - timelineStart) : duration || 0;
  const playedPct = totalDur > 0 ? Math.max(0, Math.min(100, ((displayTime - timelineStart) / totalDur) * 100)) : 0;
  const bufferedPct = totalDur > 0 ? Math.max(0, Math.min(100, ((bufferedEnd - timelineStart) / totalDur) * 100)) : 0;
  const isZoomed = zoomScale > 1.04;
  const showNativePoster = loading || (!hasVideoFrame && !playing);
  const handleBackBtn = () => {
    if (isFullscreen) applyFullscreen(false, true);
    else onMinimizeRef.current();
  };

  const useSettingsBottomSheet = !isFullscreen && (android || isCompactViewport);
  const settingsMenuNode = menuOpen ? (
              <div
                className={`yt-player-menu yt-ctrl-interactive${useSettingsBottomSheet ? " is-sheet" : ""}`}
                role={useSettingsBottomSheet ? "dialog" : undefined}
                aria-modal={useSettingsBottomSheet ? true : undefined}
                aria-label="Cài đặt phát"
                onClick={(e) => e.stopPropagation()}
              >
                {useSettingsBottomSheet && <div className="yt-menu-grabber" aria-hidden="true" />}
                <div className="yt-menu-head">
                  <strong>Cài đặt phát</strong>
                  <button
                    type="button"
                    className="yt-search-clear"
                    aria-label="Đóng"
                    onClick={() => setMenuOpen(false)}
                  >
                    <X size={13} />
                  </button>
                </div>
                {qualities.length > 0 && (
                  <label>
                    <span>Chất lượng</span>
                    <select
                      aria-label="Chất lượng video"
                      value={String(selectedQuality)}
                      onChange={(e) => handleQualityChange(e.target.value)}
                    >
                      <option value="auto">Tự động</option>
                      {qualities.map((q) => (
                        <option key={q.id} value={q.id}>
                          {q.height}p
                        </option>
                      ))}
                    </select>
                  </label>
                )}
                <label>
                  <span>Tốc độ</span>
                  <select
                    aria-label="Tốc độ phát"
                    value={String(speed)}
                    onChange={(e) => setSpeed(Number(e.target.value))}
                  >
                    {[0.5, 0.75, 1, 1.25, 1.5, 1.75, 2].map((r) => (
                      <option key={r} value={r}>
                        {r}x
                      </option>
                    ))}
                  </select>
                </label>
                {audioTracks.length > 1 && (
                  <label>
                    <span>Âm thanh</span>
                    <select
                      aria-label="Ngôn ngữ âm thanh"
                      value={String(selectedAudioTrack)}
                      onChange={(e) => {
                        const idx = Number(e.target.value);
                        setSelectedAudioTrack(idx);
                        if (hlsRef.current) {
                          hlsRef.current.audioTrack = idx;
                        }
                      }}
                    >
                      {audioTracks.map((a) => (
                        <option key={a.id} value={a.id}>
                          {a.label}
                        </option>
                      ))}
                    </select>
                  </label>
                )}
                {playback && playback.subtitles.length > 0 && (
                  <label>
                    <span>Phụ đề</span>
                    <select
                      aria-label="Ngôn ngữ phụ đề"
                      value={captionsOn ? selectedSubLang : "off"}
                      onChange={(e) => {
                        const val = e.target.value;
                        if (val === "off") {
                          setCaptionsOn(false);
                          setSelectedSubLang("off");
                        } else {
                          setSelectedSubLang(val);
                          setCaptionsOn(true);
                        }
                      }}
                    >
                      <option value="off">Tắt</option>
                      {playback.subtitles.map((s) => (
                        <option key={s.url} value={s.lang}>
                          {s.label}
                        </option>
                      ))}
                    </select>
                  </label>
                )}
                {fillScale > 1.03 && (
                  <label>
                    <span>Thu phóng lấp đầy</span>
                    <input
                      type="checkbox"
                      checked={isZoomed}
                      onChange={toggleZoomFill}
                    />
                  </label>
                )}
                <label>
                  <span>Bỏ qua tài trợ</span>
                  <input
                    type="checkbox"
                    checked={sponsorEnabled}
                    onChange={(e) => setSponsorEnabled(e.target.checked)}
                  />
                </label>
                {sponsorEnabled && (
                  <details className="yt-sb-details">
                    <summary>Tùy chỉnh SponsorBlock ({SPONSOR_CATEGORIES.length})</summary>
                    <div className="yt-sb-grid">
                      {SPONSOR_CATEGORIES.map((cat) => (
                        <label key={cat.id} className="yt-sb-row">
                          <span className="yt-sb-cat-label">
                            <i
                              className="yt-sb-dot"
                              style={{ backgroundColor: cat.color }}
                            />
                            {cat.label}
                          </span>
                          <select
                            value={sbModes[cat.id] ?? cat.defaultMode}
                            onChange={(e) => {
                              const next = {
                                ...sbModes,
                                [cat.id]: e.target.value as SponsorMode,
                              };
                              setSbModes(next);
                              saveSponsorModes(next);
                            }}
                          >
                            <option value="skip">Bỏ qua</option>
                            <option value="ask">Hỏi</option>
                            <option value="mark">Đánh dấu</option>
                            <option value="off">Tắt</option>
                          </select>
                        </label>
                      ))}
                    </div>
                  </details>
                )}
                <label>
                  <span>DeArrow (tiêu đề sạch)</span>
                  <input
                    type="checkbox"
                    checked={deArrowOn}
                    onChange={(e) => {
                      const next = e.target.checked;
                      setDeArrowOn(next);
                      saveDeArrowEnabled(next);
                      window.dispatchEvent(
                        new CustomEvent("dmusic-yt-dearrow-changed", {
                          detail: next,
                        }),
                      );
                    }}
                  />
                </label>
                {native && !android && (
                  <label>
                    <span>Nguồn phát</span>
                    <select
                      aria-label="Ưu tiên nguồn phát"
                      value={streamMode}
                      onChange={(e) => {
                        const next = e.target.value as StreamBackendMode;
                        setStreamMode(next);
                        void backend.ytSetStreamBackendMode(next).catch(() => {});
                      }}
                    >
                      <option value="auto">Tự động (yt-dlp)</option>
                      <option value="innertube_first">Nhanh (InnerTube)</option>
                      <option value="ytdlp_first">Ưu tiên yt-dlp</option>
                    </select>
                  </label>
                )}
                {!nativeMedia && (
                  <label>
                    <span>Âm lượng ổn định</span>
                    <input
                      type="checkbox"
                      checked={stableVolume}
                      onChange={(e) => {
                        const next = e.target.checked;
                        setStableVolume(next);
                        writeBoolPref("dmusic-yt-stable-volume", next);
                        showZoomToast(
                          next
                            ? "Đã bật âm lượng ổn định"
                            : "Đã tắt âm lượng ổn định",
                        );
                      }}
                    />
                  </label>
                )}
              </div>
  ) : null;

  return (
    <div className={`yt-player-wrap ${minimized ? "is-minimized" : ""}`}>
      <div
        ref={stageRef}
        className={`yt-player-stage ${isFullscreen ? "is-fullscreen" : ""} ${minimized ? "is-minimized" : ""} ${controlsVisible || menuOpen || moreOpen || error ? "controls-shown" : ""}`}
        style={isFullscreen ? undefined : { borderColor: `${accent}26` }}
        onClick={handleSurfaceClick}
        onMouseDown={handleSurfaceMouseDown}
        onTouchStart={handleSurfaceTouchStart}
        onTouchMove={handleSurfaceTouchMove}
        onTouchEnd={() => handleSurfaceTouchEnd(false)}
        onTouchCancel={() => handleSurfaceTouchEnd(true)}
        onMouseMove={() => {
          if (!android && !minimized && !controlsVisible) setControlsVisible(true);
          else if (!android && !minimized) scheduleHideControls();
        }}
      >
        {nativeMedia ? (
          <div className="yt-native-surface" aria-hidden="true">
            {showNativePoster && (
              <img
                src={video.thumbnail || art.placeholder}
                alt=""
                className="yt-native-poster"
                referrerPolicy="no-referrer"
              />
            )}
          </div>
        ) : desktopVideo ? (
          <video
            ref={videoRef}
            crossOrigin="anonymous"
            className={`yt-video-el ${isPinching ? "is-pinching" : ""}`}
            style={{ transform: `scale(${zoomScale})` }}
            playsInline
            poster={video.thumbnail}
            onLoadedMetadata={(e) => {
              const el = e.currentTarget;
              el.volume = muted ? 0 : volume;
              el.muted = muted;
              if (el.videoWidth > 0 && el.videoHeight > 0) {
                setVideoAspect(el.videoWidth / el.videoHeight);
              }
              if (Number.isFinite(el.duration) && el.duration > 0) {
                setDuration(el.duration);
              }
            }}
            onDurationChange={(e) => {
              const d = e.currentTarget.duration;
              if (Number.isFinite(d) && d > 0) setDuration(d);
            }}
            onPlay={() => {
              if (!playAllowedRef.current) { videoRef.current?.pause(); return; }
              onPauseAudioRef.current();
              ensureYtAudioProcessing();
              setPlaying(true);
              setBuffering(false);
            }}
            onPause={() => setPlaying(false)}
            onVolumeChange={(e) => {
              const el = e.currentTarget;
              setMuted(el.muted);
              setVolume(el.volume);
            }}
            onWaiting={() => setBuffering(true)}
            onPlaying={() => {
              setBuffering(false);
              if (liveRef.current) setError("");
            }}
            onCanPlay={() => setBuffering(false)}
            onProgress={(e) => {
              const el = e.currentTarget;
              if (el.buffered.length > 0) {
                setBufferedEnd(el.buffered.end(el.buffered.length - 1));
              }
            }}
            onEnded={() => {
              setPlaying(false);
              setControlsVisible(true);
              if (autoplayRef.current && upNextRef.current.length > 0) {
                onSelectVideoRef.current(upNextRef.current[0]);
              }
            }}
            onTimeUpdate={(e) => {
              const el = e.currentTarget;
              const t = el.currentTime;
              if (liveRef.current && liveWindow.end > liveWindow.start) {
                youtubeTimeStore.setTime(
                  Math.max(0, t - liveWindow.start),
                  liveWindow.end - liveWindow.start,
                );
              } else {
                youtubeTimeStore.setTime(t, Number.isFinite(el.duration) ? el.duration : 0);
              }
              setCurrentTime(t);
              if (el.buffered.length > 0) {
                setBufferedEnd(el.buffered.end(el.buffered.length - 1));
              }
              if (liveRef.current || !sponsorEnabled || !segments.length) {
                if (sbAskSeg) setSbAskSeg(null);
                return;
              }
              let matchedAsk: SponsorSegment | null = null;
              for (const seg of segments) {
                const mode = sbModesRef.current[seg.category] ?? "mark";
                if (mode === "off" || mode === "mark") continue;
                const key = `${seg.category}-${seg.uuid || `${seg.start}-${seg.end}`}`;
                if (t >= seg.start && t < seg.end - 0.4) {
                  if (mode === "skip" && !skippedRef.current.has(key)) {
                    skippedRef.current.add(key);
                    el.currentTime = seg.end;
                    onNotifyRef.current(`Đã bỏ qua ${sponsorLabel(seg.category)}`);
                    if (native && seg.uuid) {
                      void backend.ytSponsorViewed(seg.uuid).catch(() => {});
                    }
                    setSbAskSeg(null);
                    return;
                  }
                  if (mode === "ask" && !skippedRef.current.has(key)) {
                    matchedAsk = seg;
                  }
                }
              }
              setSbAskSeg((prev) =>
                prev?.uuid === matchedAsk?.uuid && prev?.start === matchedAsk?.start
                  ? prev
                  : matchedAsk,
              );
            }}
          >
            {playback?.subtitles.map((s) => (
              <track
                key={s.url}
                kind="subtitles"
                src={s.url}
                srcLang={s.lang}
                label={s.label}
              />
            ))}
          </video>
        ) : (
          <div className="yt-preview-poster">
            <img
              src={video.thumbnail || art.placeholder}
              alt={title}
              className={`yt-video-el ${isPinching ? "is-pinching" : ""}`}
              style={{ transform: `scale(${zoomScale})`, objectFit: "contain" }}
              referrerPolicy="no-referrer"
            />
          </div>
        )}

        {nativeMedia && activeSubtitleText && !minimized && !error && (
          <div className="yt-subtitles-overlay" aria-live="off">
            <span className="yt-subtitles-line">{activeSubtitleText}</span>
          </div>
        )}

        {/* Double-tap seek ripple feedback */}
        {seekRipple && (
          <div
            key={seekRipple.seq}
            className={`yt-seek-ripple is-${seekRipple.side}`}
            aria-hidden="true"
          >
            <span>
              {seekRipple.side === "left" ? "« " : ""}
              {seekRipple.seconds} giây
              {seekRipple.side === "right" ? " »" : ""}
            </span>
          </div>
        )}

        {/* SponsorBlock ask-mode floating skip pill */}
        {sbAskSeg && !isLive && (
          <button
            type="button"
            className="yt-sb-ask-btn yt-ctrl-interactive"
            onClick={(e) => {
              e.stopPropagation();
              const el = videoRef.current;
              const key = `${sbAskSeg.category}-${sbAskSeg.uuid || `${sbAskSeg.start}-${sbAskSeg.end}`}`;
              skippedRef.current.add(key);
              if (nativeMedia) {
                nativeSeekGuardRef.current = { target: sbAskSeg.end, ts: Date.now() };
                setCurrentTime(sbAskSeg.end);
                void backend
                  .player("video_control", { id: `yt:${video.id}`, command: "seek", position: sbAskSeg.end })
                  .catch(() => {});
              } else if (el) {
                el.currentTime = sbAskSeg.end;
              }
              if (native && sbAskSeg.uuid) {
                void backend.ytSponsorViewed(sbAskSeg.uuid).catch(() => {});
              }
              onNotifyRef.current(`Đã bỏ qua ${sponsorLabel(sbAskSeg.category)}`);
              setSbAskSeg(null);
            }}
          >
            <SkipForward size={14} /> Bỏ qua {sponsorLabel(sbAskSeg.category)}
          </button>
        )}

        {/* Zoom / status toast pill (e.g. "Đã thu phóng để lấp đầy" / "Bản gốc") */}
        {zoomToast && (
          <div className="yt-zoom-toast" role="status">
            {zoomToast}
          </div>
        )}

        {/* Compact Floating Miniplayer Overlay (matches YouTube miniplayer) */}
        {minimized && (
          <div className="yt-mini-overlay">
            <div className="yt-mini-top">
              <button
                type="button"
                className="yt-mini-btn yt-ctrl-interactive"
                aria-label={playing ? "Tạm dừng video thu nhỏ" : "Phát video thu nhỏ"}
                onClick={(e) => {
                  e.stopPropagation();
                  togglePlayPause();
                }}
              >
                {playing ? (
                  <Pause size={18} fill="currentColor" />
                ) : (
                  <Play size={18} fill="currentColor" />
                )}
              </button>
              <button
                type="button"
                className="yt-mini-btn yt-ctrl-interactive"
                aria-label="Đóng trình phát thu nhỏ"
                onClick={(e) => {
                  e.stopPropagation();
                  onCloseRef.current();
                }}
              >
                <X size={18} />
              </button>
            </div>
            <div className="yt-mini-progress" aria-hidden="true">
              <span style={{ width: `${isLive ? 100 : playedPct}%` }} />
            </div>
          </div>
        )}

        {/* Real YouTube Mobile Overlay */}
        {!error && !minimized && (
          <div
            className={`yt-overlay ${controlsVisible || menuOpen || moreOpen ? "is-visible" : ""}`}
          >
            <div className="yt-overlay-scrim-top" />
            <div className="yt-overlay-scrim-bottom" />

            {/* Top Bar */}
            <div className="yt-ov-top">
              <div className="yt-ov-top-left">
                <button
                  type="button"
                  className="yt-ov-icon-btn yt-ctrl-interactive"
                  aria-label={isFullscreen ? "Thu nhỏ video" : "Quay lại"}
                  onClick={handleBackBtn}
                >
                  <ChevronDown size={24} />
                </button>
                <div className="yt-ov-heading">
                  <strong className="yt-ov-title">{title}</strong>
                  <small className="yt-ov-channel">
                    {channelName.startsWith("@") ? channelName : `@${channelName}`}
                  </small>
                </div>
              </div>

              <div className="yt-ov-top-right">
                <button
                  type="button"
                  role="switch"
                  aria-checked={autoplay}
                  aria-label="Tự động phát"
                  className={`yt-autoplay-switch yt-ctrl-interactive ${autoplay ? "is-on" : ""}`}
                  onClick={() => {
                    const next = !autoplay;
                    setAutoplay(next);
                    writeBoolPref("dmusic-yt-autoplay", next);
                    showZoomToast(next ? "Đã bật tự động phát" : "Đã tắt tự động phát");
                  }}
                >
                  <span className="yt-autoplay-knob">
                    {autoplay ? (
                      <Play size={10} fill="currentColor" />
                    ) : (
                      <Pause size={10} fill="currentColor" />
                    )}
                  </span>
                </button>

                {isFullscreen && fillScale > 1.03 && (
                  <button
                    type="button"
                    className={`yt-ov-icon-btn yt-ctrl-interactive ${isZoomed ? "is-active" : ""}`}
                    aria-label={isZoomed ? "Về kích thước gốc" : "Thu phóng để lấp đầy"}
                    onClick={toggleZoomFill}
                  >
                    <Scan size={20} />
                  </button>
                )}

                <button
                  type="button"
                  className={`yt-ov-icon-btn yt-cc-btn yt-ctrl-interactive ${captionsOn ? "is-active" : ""}`}
                  aria-label="Phụ đề"
                  onClick={toggleCaptions}
                >
                  <Subtitles size={21} />
                </button>

                <button
                  type="button"
                  className="yt-ov-icon-btn yt-ctrl-interactive"
                  aria-label="Cài đặt trình phát"
                  onClick={() => {
                    setMoreOpen(false);
                    setMenuOpen((v) => !v);
                  }}
                >
                  <Settings size={21} />
                </button>
              </div>
            </div>

            {/* Center Transport */}
            <div className="yt-ov-center">
              <button
                type="button"
                className="yt-center-btn is-side yt-ctrl-interactive"
                aria-label="Video trước"
                onClick={() => {
                  if ((videoRef.current?.currentTime ?? currentTime) > 3 || !hasPreviousVideo) {
                    seekTo(0);
                  } else {
                    onPreviousVideo();
                  }
                }}
              >
                <SkipBack size={22} fill="currentColor" />
              </button>

              <button
                type="button"
                className="yt-center-btn is-main yt-ctrl-interactive"
                aria-label={playing ? "Tạm dừng" : "Phát"}
                onClick={togglePlayPause}
              >
                {buffering || loading ? (
                  <span className="yt-spinner" aria-hidden="true" />
                ) : playing ? (
                  <Pause size={30} fill="currentColor" />
                ) : (
                  <Play size={30} fill="currentColor" className="translate-x-[2px]" />
                )}
              </button>

              <button
                type="button"
                className="yt-center-btn is-side yt-ctrl-interactive"
                aria-label="Video tiếp theo"
                disabled={upNext.length === 0}
                onClick={() => {
                  if (upNext.length > 0) onSelectVideo(upNext[0]);
                }}
              >
                <SkipForward size={22} fill="currentColor" />
              </button>
            </div>

            {/* Bottom Controls */}
            <div className="yt-ov-bottom">
              <div className="yt-ov-time-row">
                <div className="yt-ov-time-left">
                  {isLive ? (
                    <button
                      type="button"
                      className="yt-time-pill tabular-nums yt-ctrl-interactive"
                      aria-label="Về thời điểm trực tiếp"
                      onClick={() => {
                        livePausedRef.current = false;
                        if (nativeMedia) {
                          const epochAtTap = androidSleepFence.capture();
                          const tapPauseSignal = pauseSignalRef.current;
                          setPlaying(true);
                          void backend
                            .player("video_control", { id: `yt:${video.id}`, command: "live_edge" })
                            .then((st) => {
                              if (st && typeof st.sleepEpoch === "number" && st.sleepEpoch > epochAtTap && !st.playing && nativeMountedRef.current && video.id === videoIdRef.current && pauseSignalRef.current === tapPauseSignal) {
                                setPlaying(false);
                                onNotifyRef.current("Hẹn giờ đã hết. Nhấn Phát để phát lại.");
                              }
                            })
                            .catch(() => {});
                        } else {
                          seekTo(hlsRef.current?.liveSyncPosition ?? liveWindow.end - 12);
                          void videoRef.current?.play().catch(() => {});
                        }
                      }}
                    >
                      ● TRỰC TIẾP
                    </button>
                  ) : (
                    <span className="yt-time-pill tabular-nums">
                      {formatYtTime(displayTime)} / {formatYtTime(totalDur)}
                    </span>
                  )}
                  {activeChapter && (
                    <button
                      type="button"
                      className="yt-chapter-pill yt-ctrl-interactive"
                      onClick={() => setMenuOpen(true)}
                    >
                      <span>{activeChapter.name}</span>
                      <ChevronRight size={13} />
                    </button>
                  )}
                </div>

                <div className="yt-ov-bottom-right">
                  <div
                    className="yt-volume-group yt-ctrl-interactive"
                    onClick={(e) => e.stopPropagation()}
                  >
                    <button
                      type="button"
                      className="yt-volume-btn"
                      aria-label={muted || volume === 0 ? "Bật tiếng" : "Tắt tiếng"}
                      onClick={() => {
                        const next = !mutedRef.current;
                        mutedRef.current = next;
                        let targetVol = volumeRef.current;
                        if (!next && targetVol === 0) {
                          const restored =
                            lastVolumeRef.current > 0 ? lastVolumeRef.current : 0.8;
                          targetVol = restored;
                          volumeRef.current = restored;
                          setVolume(restored);
                          try {
                            localStorage.setItem("dmusic-yt-volume", String(restored));
                          } catch {
                            // ignore
                          }
                        }
                        setMuted(next);
                        if (nativeMedia) {
                          void backend
                            .player("video_control", {
                              id: `yt:${video.id}`,
                              command: "volume",
                              volume: next ? 0 : targetVol,
                            })
                            .catch(() => {});
                        } else if (videoRef.current) {
                          videoRef.current.muted = next;
                          if (!next) videoRef.current.volume = targetVol;
                        }
                      }}
                    >
                      {muted || volume === 0 ? (
                        <VolumeX size={18} />
                      ) : volume < 0.5 ? (
                        <Volume1 size={18} />
                      ) : (
                        <Volume2 size={18} />
                      )}
                    </button>
                    <input
                      type="range"
                      className="yt-volume-slider"
                      aria-label="Âm lượng video"
                      min={0}
                      max={1}
                      step={0.02}
                      value={muted ? 0 : volume}
                      onChange={(e) => {
                        const next = Number(e.target.value);
                        if (next > 0) lastVolumeRef.current = next;
                        setVolume(next);
                        setMuted(next === 0);
                        if (nativeMedia) {
                          void backend
                            .player("video_control", {
                              id: `yt:${video.id}`,
                              command: "volume",
                              volume: next,
                            })
                            .catch(() => {});
                        } else if (videoRef.current) {
                          videoRef.current.volume = next;
                          videoRef.current.muted = next === 0;
                        }
                        try {
                          localStorage.setItem("dmusic-yt-volume", String(next));
                        } catch {
                          // ignore
                        }
                      }}
                    />
                  </div>

                  <button
                    type="button"
                    className="yt-ov-fs-btn yt-ctrl-interactive"
                    aria-label={isFullscreen ? "Thoát toàn màn hình" : "Toàn màn hình"}
                    onClick={() => applyFullscreen(!isFullscreen, true)}
                  >
                    {isFullscreen ? <Minimize2 size={18} /> : <Maximize2 size={18} />}
                  </button>
                </div>
              </div>

              {/* Custom YouTube Crimson Scrubber */}
              <div
                ref={scrubberRef}
                role="slider"
                aria-label="Tiến độ video"
                aria-valuemin={Math.round(timelineStart)}
                aria-valuemax={Math.round(timelineStart + totalDur)}
                aria-valuenow={Math.round(displayTime)}
                tabIndex={0}
                className={`yt-scrubber yt-ctrl-interactive ${scrubTime !== null ? "is-scrubbing" : ""}`}
                onPointerDown={(e) => {
                  e.stopPropagation();
                  e.currentTarget.setPointerCapture(e.pointerId);
                  updateScrubFromClientX(e.clientX, false);
                }}
                onPointerMove={(e) => {
                  if (scrubTime === null) return;
                  e.stopPropagation();
                  updateScrubFromClientX(e.clientX, false);
                }}
                onPointerUp={(e) => {
                  if (scrubTime === null) return;
                  e.stopPropagation();
                  e.currentTarget.releasePointerCapture(e.pointerId);
                  updateScrubFromClientX(e.clientX, true);
                }}
                onPointerCancel={() => setScrubTime(null)}
                onKeyDown={(e) => {
                  if (e.key === "ArrowLeft") seekTo(currentTime - 5);
                  else if (e.key === "ArrowRight") seekTo(currentTime + 5);
                }}
              >
                {scrubTime !== null && (() => {
                  const sb = !isLive ? playback?.storyboard : null;
                  let sbStyle: React.CSSProperties | undefined;
                  if (sb && sb.intervalMs > 0 && sb.cols > 0 && sb.rows > 0) {
                    const frameIdx = Math.max(
                      0,
                      Math.min(sb.count - 1, Math.floor((scrubTime * 1000) / sb.intervalMs)),
                    );
                    const perSheet = sb.cols * sb.rows;
                    const sheetIdx = Math.floor(frameIdx / perSheet);
                    const inSheet = frameIdx % perSheet;
                    const col = inSheet % sb.cols;
                    const row = Math.floor(inSheet / sb.cols);
                    const rawUrl = sb.urlTemplate.replace("$M", String(sheetIdx));
                    const safeUrl =
                      rawUrl.startsWith("https://") && !/[\s"'\\()]/.test(rawUrl)
                        ? rawUrl
                        : "";
                    if (safeUrl) {
                      sbStyle = {
                        width: `${sb.width}px`,
                        height: `${sb.height}px`,
                        backgroundImage: `url("${safeUrl}")`,
                        backgroundSize: `${sb.cols * sb.width}px ${sb.rows * sb.height}px`,
                        backgroundPosition: `-${col * sb.width}px -${row * sb.height}px`,
                      };
                    }
                  }
                  const scrubPct =
                    totalDur > 0
                      ? Math.max(0, Math.min(100, ((scrubTime - timelineStart) / totalDur) * 100))
                      : playedPct;
                  return (
                    <div
                      className={`yt-scrub-tooltip-wrap ${sbStyle ? "has-storyboard" : ""}`}
                      style={{ left: `${scrubPct}%` }}
                    >
                      {sbStyle && <div className="yt-scrub-thumb-img" style={sbStyle} />}
                      <span className="yt-scrub-tooltip tabular-nums">
                        {formatYtTime(scrubTime)}
                      </span>
                    </div>
                  );
                })()}
                <div className="yt-scrubber-track">
                  <div
                    className="yt-scrubber-buffered"
                    style={{ width: `${bufferedPct}%` }}
                  />
                  <div
                    className="yt-scrubber-played"
                    style={{ width: `${playedPct}%` }}
                  />
                  {!isLive &&
                    sponsorEnabled &&
                    totalDur > 0 &&
                    computeSponsorMarkers(segments, sbModes, totalDur).map((m) => (
                      <i
                        key={m.key}
                        className={`yt-scrubber-sb ${m.isPoi ? "is-poi" : ""}`}
                        title={m.title}
                        style={{
                          left: `${m.leftPct}%`,
                          width: `${m.widthPct}%`,
                          backgroundColor: m.color,
                        }}
                      />
                    ))}
                  {!isLive && totalDur > 0 &&
                    chapters.slice(1).map((ch, idx) => {
                      const left = (ch.position / totalDur) * 100;
                      if (left <= 0 || left >= 100) return null;
                      return (
                        <i
                          key={`${ch.position}-${idx}`}
                          className="yt-scrubber-notch"
                          style={{ left: `${left}%` }}
                        />
                      );
                    })}
                  <span
                    className="yt-scrubber-thumb"
                    style={{ left: `${playedPct}%` }}
                  />
                </div>
              </div>

              {/* Fullscreen Bottom Action Row matching Image 2 */}
              {isFullscreen && (
                <div className="yt-ov-actions-row">
                  <div className="yt-ov-pill-bar yt-ctrl-interactive">
                    <button
                      type="button"
                      className="yt-ov-pill-btn"
                      aria-label="Thích"
                      onClick={() => showZoomToast("Đã ghi nhận lượt thích")}
                    >
                      <ThumbsUp size={17} />
                      {likeLabel && <span className="tabular-nums">{likeLabel}</span>}
                    </button>
                    {onToggleSubscribe && (
                      <button
                        type="button"
                        className={`yt-ov-pill-btn ${isSubscribed ? "is-active" : ""}`}
                        aria-label={isSubscribed ? "Đã đăng ký" : "Đăng ký kênh"}
                        onClick={onToggleSubscribe}
                      >
                        {isSubscribed ? <Check size={17} /> : <BellPlus size={17} />}
                      </button>
                    )}
                    {native && (
                      <button
                        type="button"
                        className="yt-ov-pill-btn"
                        aria-label="Mở trên YouTube"
                        onClick={() => {
                          if (android) {
                            void backend
                              .openYouTube(video.id, title, channelName)
                              .catch(() => {});
                          } else {
                            void backend.open(video.id).catch(() => {});
                          }
                        }}
                      >
                        <ExternalLink size={16} />
                      </button>
                    )}
                    <button
                      type="button"
                      className="yt-ov-pill-btn"
                      aria-label="Thêm tùy chọn"
                      onClick={() => {
                        setMoreOpen(false);
                        setMenuOpen((v) => !v);
                      }}
                    >
                      <MoreHorizontal size={18} />
                    </button>
                  </div>

                  {upNext.length > 0 && (
                    <button
                      type="button"
                      className={`yt-more-videos-pill yt-ctrl-interactive ${moreOpen ? "is-open" : ""}`}
                      onClick={() => {
                        setMenuOpen(false);
                        setMoreOpen((v) => !v);
                      }}
                    >
                      <span>Video khác</span>
                      <span className="yt-more-thumbs">
                        {upNext.slice(0, 3).map((item) => (
                          <img
                            key={item.id}
                            src={item.thumbnail || art.placeholder}
                            alt=""
                            referrerPolicy="no-referrer"
                          />
                        ))}
                      </span>
                    </button>
                  )}
                </div>
              )}
            </div>

            {/* Settings Sheet inside player stage (desktop / fullscreen only; mobile portrait renders via portal bottom sheet) */}
            {!useSettingsBottomSheet && settingsMenuNode}

            {/* Horizontal "Video khác" Drawer inside Fullscreen */}
            {isFullscreen && moreOpen && upNext.length > 0 && (
              <div
                className="yt-fs-more-drawer yt-ctrl-interactive"
                onClick={(e) => e.stopPropagation()}
              >
                <div className="yt-fs-more-head">
                  <strong>Video tiếp theo</strong>
                  <button
                    type="button"
                    className="yt-search-clear"
                    aria-label="Đóng"
                    onClick={() => setMoreOpen(false)}
                  >
                    <X size={14} />
                  </button>
                </div>
                <div className="yt-fs-more-strip">
                  {upNext.slice(0, 12).map((item) => (
                    <button
                      key={item.id}
                      type="button"
                      className="yt-fs-more-card"
                      onClick={() => {
                        setMoreOpen(false);
                        onSelectVideo(item);
                      }}
                    >
                      <div className="yt-fs-more-thumb">
                        <img
                          src={item.thumbnail || art.placeholder}
                          alt=""
                          referrerPolicy="no-referrer"
                        />
                        {item.duration > 0 && (
                          <span className="yt-duration tabular-nums">
                            {time(item.duration)}
                          </span>
                        )}
                      </div>
                      <strong>{item.title}</strong>
                      <small>{item.channelName}</small>
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}

        {error && (
          <div className="yt-player-error" role="alert">
            <p>{error}</p>
            {(nativeMedia || isLive) && (
              <button
                type="button"
                className="secondary-action yt-ctrl-interactive"
                onClick={() => {
                  setError("");
                  setBuffering(true);
                  livePausedRef.current = false;
                  if (nativeMedia) {
                    retryIntentRef.current = androidSleepFence.capture();
                    setNativeRetry((prev) => ({ id: video.id, seq: (prev.id === video.id ? prev.seq : 0) + 1 }));
                    return;
                  }
                  void backend.videoPlayback(video.id, true, true).then((fresh) => {
                    if (liveVideoIdRef.current === video.id) setPlayback(fresh);
                  }).catch(() => {
                    if (liveVideoIdRef.current !== video.id) return;
                    setBuffering(false);
                    setError("Chưa kết nối lại được livestream. Hãy thử lại.");
                  });
                }}
              >
                {isLive ? "Kết nối lại livestream" : "Thử lại"}
              </button>
            )}
            <button
              type="button"
              className="secondary-action yt-ctrl-interactive"
              onClick={() => {
                if (android) {
                  void backend
                    .openYouTube(video.id, title, channelName)
                    .catch(() => {});
                } else {
                  void backend.open(video.id).catch(() => {});
                }
              }}
            >
              <ExternalLink size={14} /> Mở trên YouTube
            </button>
          </div>
        )}
      </div>
      {useSettingsBottomSheet && menuOpen && !minimized && !error &&
        typeof document !== "undefined" &&
        createPortal(
          <div
            className="yt-player-menu-backdrop"
            onClick={() => setMenuOpen(false)}
          >
            {settingsMenuNode}
          </div>,
          document.body,
        )}
    </div>
  );
}
