import { createPortal } from "react-dom";
import { listen } from "@tauri-apps/api/event";
import {
  mergeSubscriptionChannelVideos,
  resolveWatchIsLive,
} from "../youtubeSubscriptionVideos";
import { createYouTubeWatchRequests } from "../youtubeWatchRequests";
import { useBackHandler } from "../backNavigation";
import { youtubeTimeStore } from "../playbackTime";
import { isPageVisible, onPageVisibilityChange, usePageVisible } from "../pageVisibility";
import {
  videoQualityOptions,
  WINDOWS_LIVE_MAX_HEIGHT,
  windowsAutoVideoHeight,
  windowsDashAutoRestrictions,
  windowsDashAutoTrack,
  windowsHlsAutoLevel,
  type VideoQualityOption,
  type WindowsDashTrack,
} from "../windowsVideoQuality";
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
  BellPlus,
  Check,
  ChevronDown,
  ChevronRight,
  Copy,
  ExternalLink,
  Maximize2,
  MessageSquare,
  Minimize2,
  MoreHorizontal,
  Pause,
  PictureInPicture2,
  Play,
  RectangleHorizontal,
  Scan,
  Settings,
  SkipBack,
  SkipForward,
  Subtitles,
  ThumbsUp,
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
  type RydVotes,
  type SponsorSegment,
  type StreamBackendMode,
  type Subscription,
  type VideoPlayback,
  type YtChannel,
  type YtChannelPage,
  type YtCommentPage,
  type YtFeedResult,
  type YtHistoryItem,
  type YtSearchHistoryItem,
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
import {
  addTab,
  advancePlayingVideo,
  closeTab,
  createInitialTabsState,
  goBackInActiveTab,
  goForwardInActiveTab,
  MAX_YT_TABS,
  navigateActiveTab,
  parseYouTubeUrlInput,
  retreatPlayingVideo,
  saveVideoPosition,
  selectTab,
  setPlayingTab,
  tryAddTab,
  updateTabMeta,
  type YouTubeTabsState,
  type YtSection,
  type YtTabRoute,
} from "../youtubeTabs";
import { art, time } from "../data";
import {
  computeStableVolumeGain,
  configureLimiterNode,
  YOUTUBE_LIMITER_CONFIG,
} from "../audioPipeline";
import {
  DEMO_VIDEOS,
  formatCompactCount,
  formatYtTime,
  readBoolPref,
  writeBoolPref,
} from "./youtube/helpers";
import { YouTubeHeader } from "./youtube/YouTubeHeader";
import { YouTubeTabStrip } from "./youtube/YouTubeTabStrip";
import { YouTubeSidebar } from "./youtube/YouTubeSidebar";
import {
  YouTubeCardContextMenu,
  YouTubeChannelView,
  YouTubeHistoryView,
  YouTubeHomeView,
  YouTubeSearchView,
  YouTubeSubscriptionsView,
} from "./youtube/YouTubeFeedViews";
import { YouTubeWatchView } from "./youtube/YouTubeWatchView";
import { YouTubeLiveChat } from "./YouTubeLiveChat";
import { createDeArrowScheduler } from "../youtubeDeArrowScheduler";

const DEFAULT_YT_AUTOPLAY = true;

function putBoundedRecord<T>(
  prev: Record<string, T>,
  entries: Array<[string, T]>,
  max: number,
): Record<string, T> {
  if (!entries.length) return prev;
  const next: Record<string, T> = { ...prev };
  for (const [k, v] of entries) {
    if (Object.prototype.hasOwnProperty.call(next, k)) delete next[k];
    next[k] = v;
  }
  const keys = Object.keys(next);
  if (keys.length > max) {
    for (let i = 0; i < keys.length - max; i++) {
      delete next[keys[i]];
    }
  }
  return next;
}

function isPhoneViewport(): boolean {
  if (typeof window === "undefined") return false;
  if (android) return true;
  if (!window.matchMedia) return window.innerWidth <= 760;
  return window.matchMedia("(max-width: 760px), (max-height: 520px) and (pointer: coarse)").matches;
}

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

function loadDemoHistory(): YtHistoryItem[] {
  try {
    const raw = localStorage.getItem("dmusic-yt-history");
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function saveDemoHistory(items: YtHistoryItem[]) {
  if (native) return;
  try {
    localStorage.setItem("dmusic-yt-history", JSON.stringify(items.slice(0, 120)));
  } catch {
    // ignore storage errors
  }
}

function loadDemoSearches(): YtSearchHistoryItem[] {
  try {
    const raw = localStorage.getItem("dmusic-yt-searches");
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function saveDemoSearches(items: YtSearchHistoryItem[]) {
  if (native) return;
  try {
    localStorage.setItem("dmusic-yt-searches", JSON.stringify(items.slice(0, 60)));
  } catch {
    // ignore storage errors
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
  onWatchRequestHandled,
  tabsSnapshot,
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
  onWatchRequestHandled?: (seq: number) => void;
  tabsSnapshot?: React.MutableRefObject<YouTubeTabsState | null>;
}) {
  const [tabsState, setTabsState] = useState<YouTubeTabsState>(() =>
    tabsSnapshot?.current ?? createInitialTabsState(),
  );
  const tabsStateRef = useRef(tabsState);
  tabsStateRef.current = tabsState;
  useLayoutEffect(() => {
    if (tabsSnapshot) tabsSnapshot.current = tabsState;
  }, [tabsState, tabsSnapshot]);

  const currentTab =
    tabsState.tabs.find((t) => t.id === tabsState.activeTabId) ??
    tabsState.tabs[0];
  const route = currentTab.route;

  const tab: YtSection =
    route.kind === "section" ? route.section : "home";
  const homeCategory =
    route.kind === "section" && route.section === "home"
      ? route.category ?? "all"
      : "all";
  const searchQuery = route.kind === "search" ? route.query : "";
  const searchKind: YtSearchKind =
    route.kind === "search" ? route.searchKind : "videos";
  const activeRouteChannelId =
    route.kind === "channel" ? route.channelId : null;

  const playingTabObj = tabsState.playingTabId
    ? tabsState.tabs.find((t) => t.id === tabsState.playingTabId)
    : undefined;
  const watching: YtVideo | null = tabsState.playingVideo;
  const watchingOnActiveTab =
    Boolean(watching) &&
    route.kind === "watch" &&
    route.video.id === watching?.id;
  const [legacyOAuthPresent, setLegacyOAuthPresent] = useState(false);
  const channelSeqRef = useRef(new Map<string, number>());
  const channelGlobalSeqRef = useRef(0);
  const channelAliasRef = useRef(new Map<string, string>());
  const channelAppliedSeqRef = useRef(new Map<string, number>());
  const activeChannelIdRef = useRef<string | null>(null);
  activeChannelIdRef.current = activeRouteChannelId;
  const tvLoginEpochRef = useRef<number | null>(null);
  const tvActiveAttemptSeqRef = useRef(0);
  const tvPollInFlightRef = useRef<number | null>(null);
  const pendingScrollRestoreRef = useRef<{ tabId: string; routeKey: string; scrollTop: number } | null>(null);
  const [chatDrafts, setChatDrafts] = useState<Record<string, string>>({});
  const chatDraftsRef = useRef(chatDrafts);
  chatDraftsRef.current = chatDrafts;
  const [chatSendingKeys, setChatSendingKeys] = useState<Record<string, boolean>>({});
  const chatSendingRef = useRef(new Set<string>());
  const closingGhostTimerRef = useRef<number | null>(null);
  const closingGhostSeqRef = useRef(0);
  const miniEnterTimerRef = useRef<number | null>(null);
  const [closingMiniGhost, setClosingMiniGhost] = useState<{
    key: number;
    thumbnail: string;
    corner: "br" | "bl" | "tr" | "tl";
  } | null>(null);
  const [minimizingEnter, setMinimizingEnter] = useState(false);

  const [isMobile, setIsMobile] = useState(() => isPhoneViewport());
  const [sidebarOpen, setSidebarOpen] = useState(() =>
    typeof window !== "undefined" ? window.innerWidth >= 1200 : true,
  );
  const [watchDrawerOpen, setWatchDrawerOpen] = useState(false);
  const [mobileTabsOpen, setMobileTabsOpen] = useState(false);
  const [theaterMode, setTheaterMode] = useState(false);
  const [autoplayPref, setAutoplayPref] = useState(() =>
    readBoolPref("dmusic-yt-autoplay", DEFAULT_YT_AUTOPLAY),
  );

  const [searchInput, setSearchInput] = useState("");
  const [suggestions, setSuggestions] = useState<string[]>([]);
  const [suggestOpen, setSuggestOpen] = useState(false);

  const [homeFeeds, setHomeFeeds] = useState<Record<string, YtFeedResult>>({});
  const trending = homeFeeds["all"];
  const [subsFeedSnapshot, setSubsFeedSnapshot] = useState<{
    feed: YtFeedResult;
    liveOrder: number;
  }>();
  const subsFeed = subsFeedSnapshot?.feed;
  const [subsLastUpdated, setSubsLastUpdated] = useState<string>("");
  const [cloudHistory, setCloudHistory] = useState<YtFeedResult>();
  const [localHistory, setLocalHistory] = useState<YtHistoryItem[]>(() =>
    native ? [] : loadDemoHistory(),
  );
  const [searchHistory, setSearchHistory] = useState<YtSearchHistoryItem[]>(() =>
    native ? [] : loadDemoSearches(),
  );
  const [historyPaused, setHistoryPaused] = useState(false);
  const [searchResult, setSearchResult] = useState<YtFeedResult>();

  const [subscriptions, setSubscriptions] = useState<Subscription[]>(() =>
    native ? [] : loadDemoSubs(),
  );
  const [selectedChannelId, setSelectedChannelId] = useState<string | null>(null);
  const [channelPillCache, setChannelPillCache] = useState<
    Record<string, { videos: YtVideo[]; request: number; liveOrder: number; complete: boolean }>
  >({});
  const [channelPillLoading, setChannelPillLoading] = useState(false);
  const selectedPillComplete =
    selectedChannelId !== null &&
    channelPillCache[selectedChannelId]?.complete === true;

  const [channelPages, setChannelPages] = useState<Record<string, YtChannelPage>>({});
  const channelPage = activeRouteChannelId
    ? channelPages[activeRouteChannelId] ?? null
    : null;
  const [channelLoadingMap, setChannelLoadingMap] = useState<Record<string, boolean>>({});
  const [channelErrorMap, setChannelErrorMap] = useState<Record<string, string>>({});
  const channelLoading = activeRouteChannelId
    ? Boolean(channelLoadingMap[activeRouteChannelId])
    : false;
  const channelError = activeRouteChannelId
    ? channelErrorMap[activeRouteChannelId] ?? ""
    : "";

  const [cardMenu, setCardMenu] = useState<{
    video: YtVideo;
    x: number;
    y: number;
  } | null>(null);

  const openVideoEpoch = useRef(0);
  const [watchDetail, setWatchDetail] = useState<YtWatchDetail | null>(null);
  const [descExpanded, setDescExpanded] = useState(false);
  const [minimized, setMinimized] = useState(false);
  const [nativeMiniReadyId, setNativeMiniReadyId] = useState<string | null>(null);
  const lastMiniEventSeqRef = useRef(0);
  const [playerFullscreen, setPlayerFullscreen] = useState(false);
  const [slotRect, setSlotRect] = useState<{
    left: number;
    top: number;
    width: number;
    height: number;
    clipTop: number;
    clipBottom: number;
    offscreen?: boolean;
  } | null>(null);
  const [drawerBounds, setDrawerBounds] = useState<{
    left: number;
    top: number;
    width: number;
    height: number;
    borderBottomLeftRadius: string;
    borderBottomRightRadius: string;
  } | null>(null);
  const [miniCorner, setMiniCorner] = useState<"br" | "bl" | "tr" | "tl">("br");
  const miniPortalHostRef = useRef<HTMLDivElement>(null);
  const miniSurfaceTickRef = useRef<() => void>(() => {});
  const miniSurfaceAnimRef = useRef<(ms?: number) => void>(() => {});
  const miniSurfaceReleaseRef = useRef<() => void>(() => {});
  const miniSnapTimerRef = useRef<number | null>(null);
  const playerSlotRef = useRef<HTMLDivElement>(null);
  const chromeRef = useRef<HTMLDivElement>(null);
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
    dx: number;
    dy: number;
    rafId: number;
  }>({
    active: false,
    dragging: false,
    startX: 0,
    startY: 0,
    originLeft: 0,
    originTop: 0,
    width: 0,
    height: 0,
    dx: 0,
    dy: 0,
    rafId: 0,
  });
  const miniSuppressExpandRef = useRef(0);

  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  const [tvStatus, setTvStatus] = useState<YtTvStatus | null>(null);
  const [tvLoginCode, setTvLoginCode] = useState<YtTvDeviceCode | null>(null);
  const [tvPolling, setTvPolling] = useState(false);
  const [oauthSyncing, setOauthSyncing] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [rydVotes, setRydVotes] = useState<RydVotes | null>(null);
  const [likeState, setLikeState] = useState<"none" | "like" | "dislike">("none");
  const [includeShorts, setIncludeShorts] = useState(false);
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
  const lastWatchSyncRef = useRef<string>("");

  const subIds = useMemo(
    () => new Set(subscriptions.map((s) => s.channelId)),
    [subscriptions],
  );

  const watchedIds = useMemo(
    () => new Set(localHistory.map((item) => item.id)),
    [localHistory],
  );

  const progressMap = useMemo(() => {
    const map = new Map<string, number>();
    for (const item of localHistory) {
      if (item.progressSec > 0) map.set(item.id, item.progressSec);
    }
    return map;
  }, [localHistory]);

  const syncDemoSubs = useCallback((next: Subscription[]) => {
    setSubscriptions(next);
    if (!native) {
      try {
        localStorage.setItem("dmusic-yt-subs", JSON.stringify(next));
      } catch {
        // ignore
      }
    }
  }, []);

  // Viewport responsive listener (keeps Android phones in mobile layout even in landscape)
  useEffect(() => {
    if (typeof window === "undefined" || !window.matchMedia) return;
    const mql = window.matchMedia("(max-width: 760px), (max-height: 520px) and (pointer: coarse)");
    const sync = () => setIsMobile(isPhoneViewport());
    sync();
    mql.addEventListener?.("change", sync);
    window.addEventListener("orientationchange", sync);
    return () => {
      mql.removeEventListener?.("change", sync);
      window.removeEventListener("orientationchange", sync);
    };
  }, []);

  // Cancel any in-progress mini-player drag cleanly on blur/visibility change
  useEffect(() => {
    const cancelMiniDrag = () => {
      const st = miniDragRef.current;
      if (st.rafId) {
        cancelAnimationFrame(st.rafId);
        st.rafId = 0;
      }
      st.active = false;
      st.dragging = false;
      st.dx = 0;
      st.dy = 0;
      if (miniSnapTimerRef.current) {
        window.clearTimeout(miniSnapTimerRef.current);
        miniSnapTimerRef.current = null;
      }
      const host = miniPortalHostRef.current;
      if (host) {
        host.classList.remove("is-dragging", "is-snapping");
        host.style.transform = "";
      }
      miniSurfaceTickRef.current();
    };
    window.addEventListener("blur", cancelMiniDrag);
    document.addEventListener("visibilitychange", cancelMiniDrag);
    return () => {
      cancelMiniDrag();
      window.removeEventListener("blur", cancelMiniDrag);
      document.removeEventListener("visibilitychange", cancelMiniDrag);
    };
  }, []);

  // Sync search input text whenever active tab switches to/from a search route
  useEffect(() => {
    if (route.kind === "search") {
      setSearchInput(route.query);
    } else if (route.kind === "section" && route.section === "home") {
      setSearchInput("");
    }
  }, [currentTab.id, route.kind, route.kind === "search" ? route.query : ""]);

  const tvAccountEpochRef = useRef(0);
  const [tvAccountRevision, setTvAccountRevision] = useState(0);
  const appliedFeedRevisionRef = useRef(0);
  const [subscriptionSyncRevision, setSubscriptionSyncRevision] = useState(0);
  const appliedSubSyncRevision = useRef(0);
  const visibleSubSyncRevision =
    tab === "subscriptions" && !searchQuery ? subscriptionSyncRevision : 0;

  const tvReconciledAttemptRef = useRef<number | null>(null);
  const channelInFlightRef = useRef(new Map<string, Promise<void>>());

  const resetTvFeeds = useCallback(() => {
    ++tvAccountEpochRef.current;
    beginFeedLoad();
    setOauthSyncing(false);
    setChatDrafts({});
    setChatSendingKeys({});
    chatSendingRef.current.clear();
    setHomeFeeds({});
    setSubsFeedSnapshot(undefined);
    setCloudHistory(undefined);
    setSearchResult(undefined);
    setSuggestions([]);
    setSelectedChannelId(null);
    setChannelPillCache({});
    setChannelPillLoading(false);
    setTvAccountRevision(tvAccountEpochRef.current);
  }, [beginFeedLoad]);

  const refreshLocalHistoryState = useCallback(async () => {
    if (!native) {
      setLocalHistory(loadDemoHistory());
      setSearchHistory(loadDemoSearches());
      return;
    }
    try {
      const [watchHist, searchHist, paused] = await Promise.all([
        backend.ytLocalWatchHistory(100),
        backend.ytSearchHistory(50),
        backend.ytHistoryPaused(),
      ]);
      setLocalHistory(Array.isArray(watchHist) ? watchHist : []);
      setSearchHistory(Array.isArray(searchHist) ? searchHist : []);
      setHistoryPaused(Boolean(paused));
    } catch {
      // ignore local history load error
    }
  }, []);

  const loadSubscriptions = useCallback(async () => {
    const accountEpoch = tvAccountEpochRef.current;
    if (!native) {
      setSubscriptions(loadDemoSubs());
      return;
    }
    try {
      const [list, tv, legacy] = await Promise.all([
        backend.subscriptions(),
        backend.ytTvStatus().catch(() => null),
        backend.ytLegacyOAuthStatus().catch(() => null),
      ]);
      if (tvAccountEpochRef.current === accountEpoch) {
        setSubscriptions(Array.isArray(list) ? list : []);
        if (tv) setTvStatus(tv);
        if (legacy) setLegacyOAuthPresent(Boolean(legacy.present));
      }
    } catch (e) {
      if (tvAccountEpochRef.current === accountEpoch) onNotify(backendMessage(e));
    }
  }, [onNotify]);

  const tvPollGenRef = useRef(0);
  const deArrowSchedulerRef = useRef<ReturnType<typeof createDeArrowScheduler> | null>(null);
  const rydReqRef = useRef(0);
  const [tvDisconnecting, setTvDisconnecting] = useState(false);
  const tvDisconnectPendingRef = useRef(false);
  const watchingIdRef = useRef("");
  watchingIdRef.current = watching?.id ?? "";

  const routeKeyOf = useCallback((r: YtTabRoute): string => {
    if (r.kind === "section") return `section:${r.section}:${r.category ?? "all"}`;
    if (r.kind === "search") return `search:${r.searchKind}:${r.query}`;
    if (r.kind === "channel") return `channel:${r.channelId}`;
    return `watch:${r.video.id}`;
  }, []);

  const currentRouteKey = routeKeyOf(route);

  const schedulePostRenderScrollRestore = useCallback(
    (tabId: string, targetRoute: YtTabRoute, scrollTop: number) => {
      pendingScrollRestoreRef.current = {
        tabId,
        routeKey: routeKeyOf(targetRoute),
        scrollTop: Math.max(0, Math.round(scrollTop)),
      };
    },
    [routeKeyOf],
  );

  useEffect(() => {
    const req = pendingScrollRestoreRef.current;
    if (!req) return;
    if (req.tabId !== currentTab.id || req.routeKey !== currentRouteKey) return;
    if (route.kind === "watch" && !minimized) return;
    pendingScrollRestoreRef.current = null;
    const target = req.scrollTop;
    if (target <= 0) {
      onScrollToTop();
      return;
    }
    let raf1 = 0;
    let raf2 = 0;
    let timeoutId = 0;
    let cancelled = false;
    let ro: ResizeObserver | null = null;
    const mainEl = document.getElementById("main-content");
    const onUserScroll = () => {
      cancelled = true;
      ro?.disconnect();
    };
    const tryApply = () => {
      if (cancelled) return;
      const el = document.getElementById("main-content");
      if (!el) return;
      el.scrollTop = target;
      const maxScroll = Math.max(0, el.scrollHeight - el.clientHeight);
      if (maxScroll >= target - 2 && Math.abs(el.scrollTop - target) <= 2) {
        cancelled = true;
        ro?.disconnect();
        if (timeoutId) window.clearTimeout(timeoutId);
      }
    };
    mainEl?.addEventListener("wheel", onUserScroll, { passive: true, once: true });
    mainEl?.addEventListener("touchmove", onUserScroll, { passive: true, once: true });
    mainEl?.addEventListener("pointerdown", onUserScroll, { passive: true, once: true });
    tryApply();
    raf1 = window.requestAnimationFrame(() => {
      tryApply();
      raf2 = window.requestAnimationFrame(tryApply);
    });
    if (typeof ResizeObserver !== "undefined" && mainEl) {
      ro = new ResizeObserver(tryApply);
      ro.observe(mainEl);
      if (mainEl.firstElementChild) ro.observe(mainEl.firstElementChild);
    }
    timeoutId = window.setTimeout(() => {
      cancelled = true;
      ro?.disconnect();
    }, 3000);
    return () => {
      cancelled = true;
      ro?.disconnect();
      if (raf1) window.cancelAnimationFrame(raf1);
      if (raf2) window.cancelAnimationFrame(raf2);
      if (timeoutId) window.clearTimeout(timeoutId);
      mainEl?.removeEventListener("wheel", onUserScroll);
      mainEl?.removeEventListener("touchmove", onUserScroll);
      mainEl?.removeEventListener("pointerdown", onUserScroll);
    };
  }, [currentTab.id, currentRouteKey, route.kind, minimized, onScrollToTop]);

  const stopTvPoll = useCallback(() => {
    tvPollGenRef.current += 1;
    if (tvPollTimerRef.current) {
      window.clearTimeout(tvPollTimerRef.current);
      tvPollTimerRef.current = null;
    }
    setTvPolling(false);
  }, []);

  const reconcileCommittedTvLogin = useCallback(
    async (attemptLocal: number, notifyLateCommit = false) => {
      if (tvActiveAttemptSeqRef.current !== attemptLocal) return;
      if (tvReconciledAttemptRef.current === attemptLocal) return;
      tvReconciledAttemptRef.current = attemptLocal;
      try {
        const nextStatus = await backend.ytTvStatus();
        if (tvActiveAttemptSeqRef.current !== attemptLocal) return;
        setTvStatus(nextStatus);
        if (!nextStatus.connected) return;
        resetTvFeeds();
        onNotify(
          notifyLateCommit
            ? `Phiên đăng nhập YouTube TV đã hoàn tất trước khi hủy${nextStatus.account?.name ? ` (${nextStatus.account.name})` : ""}.`
            : `Đã đăng nhập YouTube TV${nextStatus.account?.name ? ` (${nextStatus.account.name})` : ""}!`,
        );
        try {
          const synced = await backend.ytTvSyncChannels();
          if (tvActiveAttemptSeqRef.current === attemptLocal && Array.isArray(synced)) {
            setSubscriptions(synced);
          }
        } catch {
          if (tvActiveAttemptSeqRef.current === attemptLocal) {
            onNotify("Đã đăng nhập nhưng chưa đồng bộ được danh sách kênh.");
          }
        }
      } catch {
        // Keep current status if reconciliation IPC fails transiently
      }
    },
    [resetTvFeeds, onNotify],
  );

  const cancelTvLogin = useCallback(() => {
    const attemptToCancel = tvLoginEpochRef.current;
    const pollWasInFlight = tvPollInFlightRef.current !== null;
    const attemptLocal = tvActiveAttemptSeqRef.current;
    stopTvPoll();
    tvLoginEpochRef.current = null;
    setTvLoginCode(null);
    if (native && attemptToCancel !== null) {
      void backend
        .ytTvCancelLogin(attemptToCancel)
        .catch(() => {})
        .finally(() => {
          if (pollWasInFlight) {
            void reconcileCommittedTvLogin(attemptLocal, true);
          }
        });
    }
  }, [stopTvPoll, reconcileCommittedTvLogin]);

  const enterMinimizedSmooth = useCallback(() => {
    if (android) {
      setMinimized(true);
      setSlotRect(null);
      return;
    }
    setMinimized((wasMinimized) => {
      if (!wasMinimized) {
        if (miniEnterTimerRef.current) window.clearTimeout(miniEnterTimerRef.current);
        setMinimizingEnter(true);
        miniEnterTimerRef.current = window.setTimeout(() => {
          miniEnterTimerRef.current = null;
          setMinimizingEnter(false);
        }, 210);
      }
      return true;
    });
    setSlotRect(null);
  }, []);

  const readCurrentScrollTop = useCallback((): number => {
    const mainEl = document.getElementById("main-content");
    return mainEl ? Math.max(0, Math.round(mainEl.scrollTop)) : 0;
  }, []);

  const applyScrollTop = useCallback(
    (target: number) => {
      if (target <= 0) {
        onScrollToTop();
        return;
      }
      requestAnimationFrame(() => {
        const mainEl = document.getElementById("main-content");
        if (mainEl) mainEl.scrollTop = target;
      });
    },
    [onScrollToTop],
  );

  useEffect(
    () => () => {
      stopTvPoll();
      if (closingGhostTimerRef.current) window.clearTimeout(closingGhostTimerRef.current);
      if (miniEnterTimerRef.current) window.clearTimeout(miniEnterTimerRef.current);
    },
    [stopTvPoll],
  );
  useEffect(
    () => () => {
      if (hoverPrefetchTimerRef.current) {
        window.clearTimeout(hoverPrefetchTimerRef.current);
      }
    },
    [],
  );

  useEffect(() => {
    const onDeArrowToggle = (ev: Event) => {
      const enabled = Boolean((ev as CustomEvent<boolean>).detail);
      setDeArrowEnabled(enabled);
    };
    window.addEventListener("dmusic-yt-dearrow-changed", onDeArrowToggle);
    return () =>
      window.removeEventListener("dmusic-yt-dearrow-changed", onDeArrowToggle);
  }, []);

  const recordLocalWatch = useCallback(
    (video: YtVideo, progressSec = 0) => {
      if (historyPaused) return;
      if (!native) {
        const now = Math.floor(Date.now() / 1000);
        setLocalHistory((prev) => {
          const existing = prev.find((p) => p.id === video.id);
          const nextProg =
            progressSec > 0 ? Math.floor(progressSec) : existing?.progressSec ?? 0;
          const nextItem: YtHistoryItem = {
            ...video,
            progressSec: nextProg,
            watchedAt: now,
          };
          const merged = [nextItem, ...prev.filter((p) => p.id !== video.id)].slice(0, 120);
          saveDemoHistory(merged);
          return merged;
        });
        return;
      }
      void backend
        .ytRecordWatchHistory(video, Math.max(0, Math.floor(progressSec)))
        .then(() => backend.ytLocalWatchHistory(100))
        .then((rows) => {
          if (Array.isArray(rows)) setLocalHistory(rows);
        })
        .catch(() => {});
    },
    [historyPaused],
  );

  const recordLocalSearch = useCallback(
    (q: string) => {
      const cleaned = q.trim();
      if (!cleaned || historyPaused) return;
      if (!native) {
        const now = Math.floor(Date.now() / 1000);
        setSearchHistory((prev) => {
          const merged = [
            { query: cleaned, searchedAt: now },
            ...prev.filter((p) => p.query !== cleaned),
          ].slice(0, 60);
          saveDemoSearches(merged);
          return merged;
        });
        return;
      }
      void backend
        .ytRecordSearchHistory(cleaned)
        .then(() => backend.ytSearchHistory(50))
        .then((rows) => {
          if (Array.isArray(rows)) setSearchHistory(rows);
        })
        .catch(() => {});
    },
    [historyPaused],
  );

  const withSavedResumeTime = useCallback((state: YouTubeTabsState): YouTubeTabsState => {
    const pv = state.playingVideo;
    if (!pv) return state;
    const snap = youtubeTimeStore.getSnapshot();
    if (snap.position > 2 && Number.isFinite(snap.position)) {
      return saveVideoPosition(state, pv.id, snap.position);
    }
    return state;
  }, []);

  const persistCurrentPlayingWatchProgress = useCallback(() => {
    const pv = tabsStateRef.current.playingVideo;
    if (!pv) return;
    const snap = youtubeTimeStore.getSnapshot();
    if (snap.position > 2 && Number.isFinite(snap.position)) {
      recordLocalWatch(pv, Math.floor(snap.position));
    }
  }, [recordLocalWatch]);

  const startTvLogin = useCallback(async () => {
    stopTvPoll();
    if (!native) {
      onNotify("Kết nối YouTube TV chỉ khả dụng trong ứng dụng DMusic.");
      return;
    }
    const gen = tvPollGenRef.current;
    const attemptLocal = ++tvActiveAttemptSeqRef.current;
    try {
      const reservedAttempt = await backend.ytTvBeginLogin();
      if (tvPollGenRef.current !== gen) {
        void backend.ytTvCancelLogin(reservedAttempt).catch(() => {});
        return;
      }
      tvLoginEpochRef.current = reservedAttempt;
      const code = await backend.ytTvStartLogin(reservedAttempt);
      if (tvPollGenRef.current !== gen) {
        void backend.ytTvCancelLogin(reservedAttempt).catch(() => {});
        return;
      }
      tvLoginEpochRef.current = code.loginEpoch || reservedAttempt;
      setTvLoginCode(code);
      setTvPolling(true);
      void backend.openExternalUrl(code.verificationUrl).catch(() => {
        window.open(code.verificationUrl, "_blank", "noopener,noreferrer");
      });
      let pollIntervalMs = Math.max(3, code.interval || 5) * 1000;
      const expiresAt = Date.now() + Math.max(60, code.expiresIn || 1800) * 1000;
      const pollOnce = async () => {
        if (tvPollGenRef.current !== gen) return;
        if (Date.now() >= expiresAt) {
          stopTvPoll();
          tvLoginEpochRef.current = null;
          setTvLoginCode(null);
          onNotify("Mã kích hoạt YouTube TV đã hết hạn. Hãy thử lại.");
          return;
        }
        tvPollInFlightRef.current = gen;
        try {
          const res = await backend.ytTvPollLogin(
            code.deviceCode,
            tvLoginEpochRef.current ?? undefined,
          );
          if (tvPollInFlightRef.current === gen) tvPollInFlightRef.current = null;
          if (res.committed === true) {
            const cancelledWhileCommitting = tvPollGenRef.current !== gen;
            if (!cancelledWhileCommitting) {
              stopTvPoll();
              tvLoginEpochRef.current = null;
              setTvLoginCode(null);
            }
            await reconcileCommittedTvLogin(attemptLocal, cancelledWhileCommitting);
            return;
          }
          if (tvPollGenRef.current !== gen) return;
          if (res.status === "cancelled") {
            stopTvPoll();
            tvLoginEpochRef.current = null;
            setTvLoginCode(null);
            return;
          }
          if (res.status === "approved") {
            stopTvPoll();
            tvLoginEpochRef.current = null;
            setTvLoginCode(null);
            await reconcileCommittedTvLogin(attemptLocal, false);
            return;
          }
          if (
            res.status === "expired" ||
            res.status === "denied" ||
            res.status === "error"
          ) {
            stopTvPoll();
            tvLoginEpochRef.current = null;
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
          if (Date.now() + pollIntervalMs >= expiresAt) {
            stopTvPoll();
            tvLoginEpochRef.current = null;
            setTvLoginCode(null);
            onNotify("Mã kích hoạt YouTube TV đã hết hạn. Hãy thử lại.");
            return;
          }
          tvPollTimerRef.current = window.setTimeout(
            () => void pollOnce(),
            pollIntervalMs,
          );
        } catch {
          if (tvPollInFlightRef.current === gen) tvPollInFlightRef.current = null;
          if (tvPollGenRef.current !== gen) return;
          if (Date.now() + pollIntervalMs + 2000 >= expiresAt) {
            stopTvPoll();
            tvLoginEpochRef.current = null;
            setTvLoginCode(null);
            onNotify("Mã kích hoạt YouTube TV đã hết hạn. Hãy thử lại.");
            return;
          }
          tvPollTimerRef.current = window.setTimeout(
            () => void pollOnce(),
            pollIntervalMs + 2000,
          );
        }
      };
      tvPollTimerRef.current = window.setTimeout(
        () => void pollOnce(),
        pollIntervalMs,
      );
    } catch (e) {
      if (tvPollGenRef.current !== gen) return;
      stopTvPoll();
      tvLoginEpochRef.current = null;
      onNotify(backendMessage(e));
    }
  }, [stopTvPoll, reconcileCommittedTvLogin, onNotify]);

  const handleTvDisconnect = useCallback(async () => {
    if (tvDisconnectPendingRef.current) return;
    tvDisconnectPendingRef.current = true;
    setTvDisconnecting(true);
    stopTvPoll();
    try {
      await backend.ytTvDisconnect();
      setTvStatus({ connected: false, account: null, lastSyncedAt: null });
      resetTvFeeds();
      onNotify("Đã đăng xuất YouTube TV. Đang dùng feed dự phòng.");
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
      const safe = Array.isArray(next) ? next : [];
      setSubscriptions(safe);
      setSubscriptionSyncRevision((revision) => revision + 1);
      onNotify(`Đã đồng bộ YouTube TV. Hiện có ${safe.length} kênh trên máy.`);
    } catch (e) {
      if (tvAccountEpochRef.current === accountEpoch) onNotify(backendMessage(e));
    } finally {
      if (tvAccountEpochRef.current === accountEpoch) setOauthSyncing(false);
    }
  }, [onNotify]);

  const loadTrending = useCallback(
    async (refresh = false, category = "all") => {
      const req = beginFeedLoad();
      setLoading(true);
      setError("");
      if (!native) {
        const list =
          category === "live"
            ? DEMO_VIDEOS.filter((v) => v.isLive)
            : category === "all" || category === "recent"
              ? DEMO_VIDEOS
              : DEMO_VIDEOS.slice(0, 3);
        setHomeFeeds((prev) => ({
          ...prev,
          [category]: { videos: list, channels: [], source: "live" },
        }));
        setLoading(false);
        return;
      }
      try {
        const res =
          category === "all"
            ? await backend.ytHome(refresh)
            : await backend.ytCategoryFeed(category, refresh);
        if (feedReqRef.current === req) {
          setHomeFeeds((prev) => ({ ...prev, [category]: res }));
        }
      } catch (e) {
        if (feedReqRef.current === req) setError(backendMessage(e));
      } finally {
        if (feedReqRef.current === req) setLoading(false);
      }
    },
    [beginFeedLoad],
  );

  const loadSubsFeed = useCallback(
    async (refresh = false, shorts = includeShorts) => {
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
        setSubsLastUpdated("Cập nhật vừa xong");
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
          setSubsLastUpdated("Cập nhật vừa xong");
        }
      } catch (e) {
        if (feedReqRef.current === req) setError(backendMessage(e));
      } finally {
        if (feedReqRef.current === req) setLoading(false);
      }
    },
    [includeShorts, beginFeedLoad],
  );

  const loadHistoryFeed = useCallback(
    async (refresh = false) => {
      const req = beginFeedLoad();
      setLoading(true);
      setError("");
      void refreshLocalHistoryState();
      if (!native) {
        setCloudHistory({
          videos: loadDemoHistory(),
          channels: [],
          source: "live",
          feedOrigin: "local",
        });
        setLoading(false);
        return;
      }
      try {
        const res = await backend.ytHistory(refresh);
        if (feedReqRef.current === req) setCloudHistory(res);
      } catch (e) {
        if (feedReqRef.current === req) setError(backendMessage(e));
      } finally {
        if (feedReqRef.current === req) setLoading(false);
      }
    },
    [beginFeedLoad, refreshLocalHistoryState],
  );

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
      return putBoundedRecord(
        previous,
        [
          [
            id,
            {
              videos: page.videos,
              request,
              liveOrder: page.source === "live" && complete ? request : 0,
              complete,
            },
          ],
        ],
        16,
      );
    });
  }, []);

  const pruneChannelMap = useCallback(<V,>(map: Map<string, V>, max = 32) => {
    if (map.size <= max) return;
    const drop = map.size - max;
    let removed = 0;
    for (const k of map.keys()) {
      map.delete(k);
      removed++;
      if (removed >= drop) break;
    }
  }, []);

  const fetchChannelIntoState = useCallback(
    async (channelIdOrUrl: string, refresh = false) => {
      if (!channelIdOrUrl) return;
      const knownCanonical = channelAliasRef.current.get(channelIdOrUrl);
      if (!refresh) {
        const existing =
          channelInFlightRef.current.get(channelIdOrUrl) ??
          (knownCanonical ? channelInFlightRef.current.get(knownCanonical) : undefined);
        if (existing) return existing;
      }
      const seq = ++channelGlobalSeqRef.current;
      channelSeqRef.current.set(channelIdOrUrl, seq);
      if (knownCanonical) {
        channelSeqRef.current.set(knownCanonical, seq);
      }
      pruneChannelMap(channelSeqRef.current, 32);
      const task = (async () => {
      setChannelErrorMap((prev) => {
        if (!prev[channelIdOrUrl] && (!knownCanonical || !prev[knownCanonical])) return prev;
        const next = { ...prev };
        delete next[channelIdOrUrl];
        if (knownCanonical) delete next[knownCanonical];
        return next;
      });
      setChannelLoadingMap((prev) =>
        putBoundedRecord(prev, [[channelIdOrUrl, true]], 16),
      );
      if (!native) {
        const match =
          DEMO_VIDEOS.find((v) => v.channelId === channelIdOrUrl) ??
          DEMO_VIDEOS[0];
        const demoPage: YtChannelPage = {
          channel: {
            id: match.channelId,
            name: match.channelName,
            handle: "@demo",
            avatar: match.channelAvatar,
            banner: "",
            subscriberCount: 1500000,
            videoCount: 42,
            description: "Kênh mẫu dùng để kiểm tra giao diện.",
            verified: match.channelVerified,
          },
          videos: DEMO_VIDEOS.filter((v) => v.channelId === match.channelId),
          source: "live",
        };
        channelAliasRef.current.set(channelIdOrUrl, demoPage.channel.id);
        channelAppliedSeqRef.current.set(demoPage.channel.id, seq);
        pruneChannelMap(channelAliasRef.current, 32);
        pruneChannelMap(channelAppliedSeqRef.current, 32);
        setChannelPages((prev) =>
          putBoundedRecord(
            prev,
            [
              [channelIdOrUrl, demoPage],
              [demoPage.channel.id, demoPage],
            ],
            16,
          ),
        );
        setChannelLoadingMap((prev) => {
          const next = { ...prev };
          delete next[channelIdOrUrl];
          delete next[demoPage.channel.id];
          return next;
        });
        return;
      }

      const liveRequest = ++liveEvidenceRequest.current;
      try {
        const page = await backend.ytChannel(channelIdOrUrl, refresh);
        if (channelSeqRef.current.get(channelIdOrUrl) !== seq) return;
        const canonicalId = page.channel.id;
        // Reject stale @handle/URL responses if a newer canonical UC... fetch already landed!
        if ((channelAppliedSeqRef.current.get(canonicalId) ?? 0) > seq) return;
        if ((channelSeqRef.current.get(canonicalId) ?? 0) > seq) return;
        channelAliasRef.current.set(channelIdOrUrl, canonicalId);
        channelAppliedSeqRef.current.set(canonicalId, seq);
        channelSeqRef.current.set(canonicalId, seq);
        pruneChannelMap(channelAliasRef.current, 32);
        pruneChannelMap(channelAppliedSeqRef.current, 32);
        pruneChannelMap(channelSeqRef.current, 32);
        setChannelPages((prev) =>
          putBoundedRecord(
            prev,
            [
              [channelIdOrUrl, page],
              [canonicalId, page],
            ],
            16,
          ),
        );
        cacheChannelPill(page, liveRequest);
        setChannelErrorMap((prev) => {
          const next = { ...prev };
          delete next[channelIdOrUrl];
          delete next[canonicalId];
          return next;
        });
      } catch (e) {
        if (channelSeqRef.current.get(channelIdOrUrl) !== seq) return;
        const mappedCanonical = channelAliasRef.current.get(channelIdOrUrl);
        if (mappedCanonical && (channelAppliedSeqRef.current.get(mappedCanonical) ?? 0) > seq) {
          return;
        }
        setChannelErrorMap((prev) =>
          putBoundedRecord(prev, [[channelIdOrUrl, backendMessage(e)]], 16),
        );
      } finally {
        if (channelSeqRef.current.get(channelIdOrUrl) === seq) {
          setChannelLoadingMap((prev) => {
            if (!prev[channelIdOrUrl]) return prev;
            const next = { ...prev };
            delete next[channelIdOrUrl];
            return next;
          });
        }
      }
      })();
      channelInFlightRef.current.set(channelIdOrUrl, task);
      if (knownCanonical) channelInFlightRef.current.set(knownCanonical, task);
      try {
        await task;
      } finally {
        if (channelInFlightRef.current.get(channelIdOrUrl) === task) {
          channelInFlightRef.current.delete(channelIdOrUrl);
        }
        if (knownCanonical && channelInFlightRef.current.get(knownCanonical) === task) {
          channelInFlightRef.current.delete(knownCanonical);
        }
      }
    },
    [cacheChannelPill, pruneChannelMap],
  );

  useEffect(() => {
    void loadSubscriptions();
    void refreshLocalHistoryState();
  }, [loadSubscriptions, refreshLocalHistoryState]);

  useEffect(() => {
    if (!native) return;
    let active = true;
    const unlistenPromise = listen<
      Array<{
        videoId: string;
        channelId: string;
        channelName: string;
        channelAvatar: string;
      }>
    >("dmusic-yt-avatars-updated", (event) => {
      if (!active || !Array.isArray(event.payload) || !event.payload.length) return;
      const byVideo = new Map<
        string,
        { channelId: string; channelName: string; channelAvatar: string }
      >();
      const byChannel = new Map<
        string,
        { channelId: string; channelName: string; channelAvatar: string }
      >();
      const isCanonicalChannelId = (id: string) => /^UC[\w-]{8,30}$/.test(id);
      for (const p of event.payload) {
        if (!p) continue;
        const info = {
          channelId: p.channelId || "",
          channelName: p.channelName || "",
          channelAvatar: p.channelAvatar || "",
        };
        if (p.videoId) {
          byVideo.set(p.videoId, info);
        }
        if (isCanonicalChannelId(info.channelId) && (info.channelAvatar || (info.channelName && info.channelName !== "YouTube"))) {
          byChannel.set(info.channelId, info);
        }
      }
      if (!byVideo.size && !byChannel.size) return;
      const patchFeed = (feed: YtFeedResult): YtFeedResult => {
        let changed = false;
        const videos = feed.videos.map((v) => {
          const patch =
            (v.channelId && isCanonicalChannelId(v.channelId)
              ? byChannel.get(v.channelId)
              : undefined) ?? byVideo.get(v.id);
          if (!patch) return v;
          if (v.channelId && patch.channelId && v.channelId !== patch.channelId) return v;
          const nextId = !v.channelId && patch.channelId ? patch.channelId : v.channelId;
          const nextName =
            (!v.channelName || v.channelName === "YouTube") &&
            patch.channelName &&
            patch.channelName !== "YouTube"
              ? patch.channelName
              : v.channelName;
          const nextAvatar =
            !v.channelAvatar && patch.channelAvatar ? patch.channelAvatar : v.channelAvatar;
          if (
            nextId === v.channelId &&
            nextName === v.channelName &&
            nextAvatar === v.channelAvatar
          ) {
            return v;
          }
          changed = true;
          return {
            ...v,
            channelId: nextId,
            channelName: nextName,
            channelAvatar: nextAvatar,
          };
        });
        return changed ? { ...feed, videos } : feed;
      };
      setHomeFeeds((prev) => {
        let any = false;
        const next: Record<string, YtFeedResult> = {};
        for (const [k, f] of Object.entries(prev)) {
          const patched = patchFeed(f);
          if (patched !== f) any = true;
          next[k] = patched;
        }
        return any ? next : prev;
      });
      setSubsFeedSnapshot((prev) => {
        if (!prev) return prev;
        const patched = patchFeed(prev.feed);
        return patched === prev.feed ? prev : { ...prev, feed: patched };
      });
      setCloudHistory((prev) => (prev ? patchFeed(prev) : prev));
      setSearchResult((prev) => (prev ? patchFeed(prev) : prev));
    });
    return () => {
      active = false;
      void unlistenPromise.then((fn) => fn());
    };
  }, []);

  useEffect(() => {
    const refresh = appliedFeedRevisionRef.current !== tvAccountRevision;
    appliedFeedRevisionRef.current = tvAccountRevision;

    if (route.kind === "search") {
      void runSearch(route.query, route.searchKind, refresh);
      return;
    }
    if (route.kind === "channel") {
      if (refresh || !channelPages[route.channelId]) {
        void fetchChannelIntoState(route.channelId, refresh);
      }
      return;
    }
    if (route.kind === "watch") return;

    if (route.section === "home") {
      const cat = route.category ?? "all";
      if (refresh || !homeFeeds[cat]?.videos.length) {
        void loadTrending(refresh, cat);
      } else {
        beginFeedLoad();
        setLoading(false);
        setError("");
      }
    } else if (route.section === "history") {
      if (refresh || !cloudHistory) {
        void loadHistoryFeed(refresh);
      } else {
        beginFeedLoad();
        setLoading(false);
        setError("");
      }
    } else {
      const synced = appliedSubSyncRevision.current !== visibleSubSyncRevision;
      appliedSubSyncRevision.current = visibleSubSyncRevision;
      if (refresh || synced || !subsFeed?.videos.length) {
        void loadSubsFeed(refresh || synced);
      } else {
        beginFeedLoad();
        setLoading(false);
        setError("");
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    route.kind,
    route.kind === "section" ? route.section : "",
    route.kind === "section" ? route.category ?? "all" : "",
    route.kind === "search" ? route.query : "",
    route.kind === "search" ? route.searchKind : "",
    route.kind === "channel" ? route.channelId : "",
    tvAccountRevision,
    visibleSubSyncRevision,
    loadTrending,
    loadSubsFeed,
    loadHistoryFeed,
    runSearch,
    fetchChannelIntoState,
  ]);

  useEffect(() => {
    if (
      !native ||
      route.kind !== "section" ||
      route.section !== "subscriptions" ||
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
  }, [route, selectedChannelId, selectedPillComplete, cacheChannelPill]);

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
          onNotify(
            `Đã ${isSub ? "hủy đăng ký" : "đăng ký"} ${channel.name} trên máy; chưa đồng bộ lên YouTube TV.`,
          );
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

  function hydrateWatchMetadata(video: YtVideo) {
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
        description: "Mô tả mẫu của video YouTube trên DMusic.",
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
        if (watchRequests.accept(req, detail)) {
          setWatchDetail(detail);
          setTabsState((prev) => {
            const targetId = prev.playingTabId;
            if (!targetId) return prev;
            const target = prev.tabs.find((t) => t.id === targetId);
            if (!target || target.route.kind !== "watch" || target.route.video.id !== detail.id) {
              return prev;
            }
            return updateTabMeta(prev, targetId, {
              title: detail.title || target.title,
              isLive: resolveWatchIsLive(target.route.video, detail),
            });
          });
        }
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

  function openWatch(
    video: YtVideo,
    opts?: { fromHistory?: boolean; inNewTab?: boolean },
  ) {
    const leavingScroll = readCurrentScrollTop();
    setMinimizingEnter(false);
    openVideoEpoch.current = androidSleepFence.capture();
    onPauseAudio();
    onScrollToTop();
    setWatchDrawerOpen(false);
    setSuggestOpen(false);

    if (watching && watching.id !== video.id) {
      persistCurrentPlayingWatchProgress();
      if (!opts?.fromHistory) {
        watchHistoryRef.current = [...watchHistoryRef.current.slice(-19), watching];
        setHasPrevVideo(true);
      }
    } else if (!watching) {
      watchHistoryRef.current = [];
      setHasPrevVideo(false);
    }

    const nextRoute: YtTabRoute = { kind: "watch", video };
    setTabsState((prev) => {
      const saved = withSavedResumeTime(prev);
      if (opts?.inNewTab) {
        const nextState = addTab(saved, nextRoute, true);
        return setPlayingTab(nextState, nextState.activeTabId);
      }
      const nextState = navigateActiveTab(saved, nextRoute, { fromScroll: leavingScroll });
      return setPlayingTab(nextState, saved.activeTabId);
    });
    setMinimized(false);
    recordLocalWatch(video, 0);
  }

  // Trigger watch detail fetch whenever the playing video changes
  useEffect(() => {
    if (!watching) {
      lastWatchSyncRef.current = "";
      return;
    }
    if (lastWatchSyncRef.current === watching.id) return;
    lastWatchSyncRef.current = watching.id;
    hydrateWatchMetadata(watching);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [watching?.id]);

  function autoplayNextVideo(nextVideo: YtVideo) {
    openVideoEpoch.current = androidSleepFence.capture();
    persistCurrentPlayingWatchProgress();
    const cur = tabsStateRef.current.playingVideo;
    if (cur && cur.id !== nextVideo.id) {
      watchHistoryRef.current = [...watchHistoryRef.current.slice(-19), cur];
      setHasPrevVideo(true);
    }
    setTabsState((prev) => advancePlayingVideo(withSavedResumeTime(prev), nextVideo));
    recordLocalWatch(nextVideo, 0);
  }

  function openWatchInBackgroundTab(video: YtVideo) {
    const res = tryAddTab(tabsStateRef.current, { kind: "watch", video }, false);
    if (!res.added) {
      onNotify(`Đã đạt giới hạn ${MAX_YT_TABS} tab YouTube.`);
      return;
    }
    setTabsState(res.state);
    onNotify(`Đã mở "${video.title}" trong tab mới.`);
  }

  function openChannel(channelIdOrUrl: string, name?: string, inNewTab = false) {
    if (!channelIdOrUrl) return;
    const leavingScroll = readCurrentScrollTop();
    const nextRoute: YtTabRoute = {
      kind: "channel",
      channelId: channelIdOrUrl,
      channelName: name,
    };
    if (inNewTab) {
      const saved = updateTabMeta(withSavedResumeTime(tabsStateRef.current), tabsStateRef.current.activeTabId, { scrollTop: leavingScroll });
      const res = tryAddTab(saved, nextRoute, true);
      if (!res.added) {
        onNotify(`Đã đạt giới hạn ${MAX_YT_TABS} tab YouTube.`);
        return;
      }
      onScrollToTop();
      setWatchDrawerOpen(false);
      activeChannelIdRef.current = channelIdOrUrl;
      if (watching && !minimized) {
        enterMinimizedSmooth();
      }
      setTabsState(res.state);
      void fetchChannelIntoState(channelIdOrUrl, false);
      return;
    }
    onScrollToTop();
    setWatchDrawerOpen(false);
    activeChannelIdRef.current = channelIdOrUrl;
    if (watching && !minimized) {
      enterMinimizedSmooth();
    }
    setTabsState((prev) => navigateActiveTab(withSavedResumeTime(prev), nextRoute, { fromScroll: leavingScroll }));
    void fetchChannelIntoState(channelIdOrUrl, false);
  }

  function navigateToSection(section: YtSection, category?: string) {
    const leavingScroll = readCurrentScrollTop();
    onScrollToTop();
    setWatchDrawerOpen(false);
    setSelectedChannelId(null);
    if (watching && !minimized) {
      enterMinimizedSmooth();
    }
    setTabsState((prev) =>
      navigateActiveTab(
        withSavedResumeTime(prev),
        {
          kind: "section",
          section,
          category: section === "home" ? category ?? "all" : undefined,
        },
        { fromScroll: leavingScroll },
      ),
    );
  }

  function submitSearchOrUrl(raw: string) {
    const trimmed = raw.trim();
    if (!trimmed) return;
    setSuggestOpen(false);
    setWatchDrawerOpen(false);
    const parsed = parseYouTubeUrlInput(trimmed);
    if (parsed) {
      if (parsed.kind === "video") {
        openWatch({
          id: parsed.videoId,
          title: "Đang tải video YouTube…",
          channelId: "",
          channelName: "YouTube",
          channelAvatar: "",
          channelVerified: false,
          thumbnail: `https://i.ytimg.com/vi/${parsed.videoId}/hqdefault.jpg`,
          duration: 0,
          viewCount: null,
          publishedAt: null,
          publishedText: "",
          isLive: false,
        });
        return;
      }
      openChannel(parsed.idOrUrl);
      return;
    }
    recordLocalSearch(trimmed);
    const leavingScroll = readCurrentScrollTop();
    if (watching && !minimized) {
      enterMinimizedSmooth();
    }
    onScrollToTop();
    setTabsState((prev) =>
      navigateActiveTab(
        withSavedResumeTime(prev),
        {
          kind: "search",
          query: trimmed,
          searchKind: "videos",
        },
        { fromScroll: leavingScroll },
      ),
    );
  }

  function handleNewTab() {
    setWatchDrawerOpen(false);
    setSuggestOpen(false);
    if (tabsStateRef.current.tabs.length >= MAX_YT_TABS) {
      onNotify(`Đã đạt giới hạn ${MAX_YT_TABS} tab YouTube.`);
      return;
    }
    const leavingScroll = readCurrentScrollTop();
    if (watching && !minimized) {
      persistCurrentPlayingWatchProgress();
      enterMinimizedSmooth();
    }
    setTabsState((prev) =>
      addTab(
        updateTabMeta(withSavedResumeTime(prev), prev.activeTabId, { scrollTop: leavingScroll }),
        { kind: "section", section: "home", category: "all" },
        true,
      ),
    );
    onScrollToTop();
  }

  function handleSelectTab(tabId: string) {
    const target = tabsStateRef.current.tabs.find((t) => t.id === tabId);
    if (!target) return;
    const isAlreadyActive = tabId === tabsStateRef.current.activeTabId;
    const shouldRestoreMiniWatch =
      target.route.kind === "watch" &&
      minimized &&
      target.id === tabsStateRef.current.playingTabId;
    if (isAlreadyActive && !shouldRestoreMiniWatch) {
      return;
    }
    const leavingScroll = readCurrentScrollTop();
    setWatchDrawerOpen(false);
    if (target.route.kind === "watch") {
      if (target.id === tabsStateRef.current.playingTabId) {
        setTabsState((prev) =>
          selectTab(updateTabMeta(prev, prev.activeTabId, { scrollTop: leavingScroll }), tabId),
        );
        setMinimized(false);
        schedulePostRenderScrollRestore(tabId, target.route, target.scrollTop ?? 0);
      } else {
        openVideoEpoch.current = androidSleepFence.capture();
        persistCurrentPlayingWatchProgress();
        const nextVideo = target.route.video;
        setTabsState((prev) => {
          const saved = updateTabMeta(withSavedResumeTime(prev), prev.activeTabId, { scrollTop: leavingScroll });
          return setPlayingTab(selectTab(saved, tabId), tabId);
        });
        recordLocalWatch(nextVideo, 0);
        setMinimized(false);
        onScrollToTop();
      }
      return;
    }
    persistCurrentPlayingWatchProgress();
    if (watching && !minimized) {
      enterMinimizedSmooth();
    }
    setTabsState((prev) =>
      selectTab(updateTabMeta(withSavedResumeTime(prev), prev.activeTabId, { scrollTop: leavingScroll }), tabId),
    );
    schedulePostRenderScrollRestore(tabId, target.route, target.scrollTop ?? 0);
  }

  const restorePlayingVideo = useCallback(() => {
    setMinimizingEnter(false);
    setTabsState((prev) => {
      const pv = prev.playingVideo;
      if (!pv) return prev;
      if (prev.playingTabId) {
        return selectTab(prev, prev.playingTabId);
      }
      const existingTab = prev.tabs.find(
        (t) => t.route.kind === "watch" && t.route.video.id === pv.id,
      );
      if (existingTab) {
        return setPlayingTab(selectTab(prev, existingTab.id), existingTab.id);
      }
      const next = navigateActiveTab(withSavedResumeTime(prev), { kind: "watch", video: pv });
      return setPlayingTab(next, next.activeTabId);
    });
    setMinimized(false);
    onRestoreTab?.();
    onScrollToTop();
  }, [onRestoreTab, onScrollToTop, withSavedResumeTime]);

  function finalizeCloseWatch(snapshotPos?: number, snapshotVideoId?: string) {
    setMinimizingEnter(false);
    const snapBefore = tabsStateRef.current;
    const savedPos =
      typeof snapshotPos === "number"
        ? snapshotPos
        : youtubeTimeStore.getSnapshot().position;
    const savedVidId = snapshotVideoId ?? snapBefore.playingVideo?.id ?? "";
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
    setMinimized(false);
    setPlayerFullscreen(false);
    setSlotRect(null);
    if (miniPortalHostRef.current) {
      miniPortalHostRef.current.classList.remove("is-dragging", "is-snapping", "is-closing", "is-minimizing-enter");
      miniPortalHostRef.current.style.transform = "";
    }
    setWatchDetail(null);
    watchHistoryRef.current = [];
    setHasPrevVideo(false);
    lastWatchSyncRef.current = "";
    setTabsState((prev) => {
      const saved =
        savedVidId && savedPos > 2 && Number.isFinite(savedPos)
          ? saveVideoPosition(prev, savedVidId, savedPos)
          : prev;
      return setPlayingTab(saved, null);
    });
    miniSurfaceReleaseRef.current();
    clearHoleCutouts();
    document.documentElement.classList.remove("yt-is-fullscreen", "yt-native-hole");
    if (android) {
      void backend.setVideoFullscreen(false).catch(() => {});
      void backend.setPipState(false, false, 16, 9, "").catch(() => {});
    }
  }

  function closeWatch() {
    persistCurrentPlayingWatchProgress();
    const savedPos = youtubeTimeStore.getSnapshot().position;
    const closingVideo = tabsStateRef.current.playingVideo;
    const savedVidId = closingVideo?.id ?? "";
    // On Android native miniMode, MainActivity animates the native PopupWindow close directly (zero CSS ghost jank).
    if (!android && minimized && closingVideo) {
      const ghostKey = ++closingGhostSeqRef.current;
      setClosingMiniGhost({
        key: ghostKey,
        thumbnail: closingVideo.thumbnail || art.placeholder,
        corner: miniCorner,
      });
      if (closingGhostTimerRef.current) window.clearTimeout(closingGhostTimerRef.current);
      closingGhostTimerRef.current = window.setTimeout(() => {
        closingGhostTimerRef.current = null;
        setClosingMiniGhost((prev) => (prev?.key === ghostKey ? null : prev));
      }, 150);
    }
    finalizeCloseWatch(savedPos, savedVidId);
  }

  useEffect(() => {
    if (!native || !android) return;
    const onMiniCorner = (ev: Event) => {
      const detail = (ev as CustomEvent<{ corner?: string; id?: string; seq?: number }>).detail;
      if (detail?.id && watchingIdRef.current && detail.id !== `yt:${watchingIdRef.current}`) {
        return;
      }
      const c = detail?.corner;
      if (c === "br" || c === "bl" || c === "tr" || c === "tl") {
        setMiniCorner(c);
      }
    };
    const onMiniReady = (ev: Event) => {
      const detail = (ev as CustomEvent<{ visible?: boolean; id?: string }>).detail;
      if (detail?.visible && detail.id) {
        const activeVideo = tabsStateRef.current.playingVideo;
        if (activeVideo && detail.id === `yt:${activeVideo.id}`) {
          setNativeMiniReadyId(detail.id);
        }
      } else {
        setNativeMiniReadyId(null);
      }
    };
    const onMiniAction = (ev: Event) => {
      const detail = (ev as CustomEvent<{ action?: string; id?: string; seq?: number; playing?: boolean }>).detail;
      const action = detail?.action;
      if (detail?.id && watchingIdRef.current && detail.id !== `yt:${watchingIdRef.current}`) {
        return;
      }
      if (typeof detail?.seq === "number") {
        if (detail.seq <= lastMiniEventSeqRef.current) return;
        lastMiniEventSeqRef.current = detail.seq;
      }
      if (action === "close") {
        setNativeMiniReadyId(null);
        closeWatch();
      } else if (action === "expand") {
        setNativeMiniReadyId(null);
        restorePlayingVideo();
      } else if (action === "state" && typeof detail?.playing === "boolean") {
        playerCtrlRef.current?.syncNativePlaying?.(detail.playing);
      } else if (action === "toggle") {
        playerCtrlRef.current?.toggle();
      }
    };
    window.addEventListener("dmusic-mini-corner", onMiniCorner);
    window.addEventListener("dmusic-mini-native-ready", onMiniReady);
    window.addEventListener("dmusic-mini-action", onMiniAction);
    return () => {
      window.removeEventListener("dmusic-mini-corner", onMiniCorner);
      window.removeEventListener("dmusic-mini-native-ready", onMiniReady);
      window.removeEventListener("dmusic-mini-action", onMiniAction);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [restorePlayingVideo]);

  function handleCloseTab(tabId: string) {
    const willClosePlaying = tabsStateRef.current.playingTabId === tabId;
    const savedPos = youtubeTimeStore.getSnapshot().position;
    const savedVidId = tabsStateRef.current.playingVideo?.id ?? "";
    if (willClosePlaying) {
      persistCurrentPlayingWatchProgress();
    }
    const baseState =
      willClosePlaying && savedVidId && savedPos > 2 && Number.isFinite(savedPos)
        ? saveVideoPosition(tabsStateRef.current, savedVidId, savedPos)
        : withSavedResumeTime(tabsStateRef.current);
    const { state: next, closedPlayingTab } = closeTab(baseState, tabId);
    if (closedPlayingTab) {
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
      setMinimized(false);
      setPlayerFullscreen(false);
      setSlotRect(null);
      if (miniPortalHostRef.current) {
        miniPortalHostRef.current.classList.remove("is-dragging", "is-snapping", "is-closing", "is-minimizing-enter");
        miniPortalHostRef.current.style.transform = "";
      }
      setWatchDetail(null);
      watchHistoryRef.current = [];
      setHasPrevVideo(false);
      lastWatchSyncRef.current = "";
      miniSurfaceReleaseRef.current();
      clearHoleCutouts();
      document.documentElement.classList.remove("yt-is-fullscreen", "yt-native-hole");
      if (android) {
        void backend.setVideoFullscreen(false).catch(() => {});
        void backend.setPipState(false, false, 16, 9, "").catch(() => {});
      }
    } else {
      const nextActive = next.tabs.find((t) => t.id === next.activeTabId);
      if (nextActive?.route.kind === "watch" && nextActive.id === next.playingTabId) {
        setMinimized(false);
      }
    }
    setTabsState(next);
  }

  function handleHistoryBack() {
    const leavingScroll = readCurrentScrollTop();
    const saved = withSavedResumeTime(tabsStateRef.current);
    const next = goBackInActiveTab(saved, leavingScroll);
    if (next === saved) return;
    setTabsState(next);
    const nextActive = next.tabs.find((t) => t.id === next.activeTabId);
    if (nextActive?.route.kind === "watch" && nextActive.id === next.playingTabId) {
      setMinimized(false);
    } else if (watching && !minimized) {
      enterMinimizedSmooth();
    }
    if (nextActive) {
      schedulePostRenderScrollRestore(nextActive.id, nextActive.route, nextActive.scrollTop ?? 0);
    }
  }

  function handleHistoryForward() {
    const leavingScroll = readCurrentScrollTop();
    const saved = withSavedResumeTime(tabsStateRef.current);
    const next = goForwardInActiveTab(saved, leavingScroll);
    if (next === saved) return;
    setTabsState(next);
    const nextActive = next.tabs.find((t) => t.id === next.activeTabId);
    if (nextActive?.route.kind === "watch" && nextActive.id === next.playingTabId) {
      setMinimized(false);
    } else if (watching && !minimized) {
      enterMinimizedSmooth();
    }
    if (nextActive) {
      schedulePostRenderScrollRestore(nextActive.id, nextActive.route, nextActive.scrollTop ?? 0);
    }
  }

  useEffect(() => {
    if (watchingOnActiveTab && !minimized) onScrollToTop();
  }, [watching?.id, watchingOnActiveTab, minimized, onScrollToTop]);

  const refreshActiveView = useCallback(async () => {
    if (watching && !minimized && watchingOnActiveTab) {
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
    if (route.kind === "channel") {
      await fetchChannelIntoState(route.channelId, true);
      return;
    }
    if (route.kind === "search") {
      await runSearch(route.query, route.searchKind, true);
      return;
    }
    if (tab === "home") {
      await loadTrending(true, homeCategory);
      return;
    }
    if (tab === "history") {
      await loadHistoryFeed(true);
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
        backend
          .ytChannel(selectedChannelId, true)
          .then((page) => cacheChannelPill(page, liveRequest))
          .catch(() => {}),
      ]);
    } else {
      setChannelPillCache({});
      await feedRequest;
    }
  }, [
    watching,
    minimized,
    watchingOnActiveTab,
    watchRequests,
    route,
    fetchChannelIntoState,
    runSearch,
    tab,
    homeCategory,
    loadTrending,
    loadHistoryFeed,
    loadSubsFeed,
    selectedChannelId,
    cacheChannelPill,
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
    if (!prev) return;
    if (watchingOnActiveTab && !minimized) {
      openWatch(prev, { fromHistory: true });
      return;
    }
    openVideoEpoch.current = androidSleepFence.capture();
    persistCurrentPlayingWatchProgress();
    setTabsState((state) => retreatPlayingVideo(withSavedResumeTime(state), prev));
    recordLocalWatch(prev, 0);
  }

  useEffect(() => {
    if (!openWatchRequest?.video?.id) return;
    openWatch(openWatchRequest.video);
    onWatchRequestHandled?.(openWatchRequest.seq);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [openWatchRequest?.seq, onWatchRequestHandled]);

  useEffect(() => {
    onMiniStateChange?.(Boolean(watching && minimized));
  }, [watching, minimized, onMiniStateChange]);

  useEffect(() => {
    onWatchOpenChange?.(Boolean(watching && watchingOnActiveTab && !minimized && activeTab));
  }, [watching, watchingOnActiveTab, minimized, activeTab, onWatchOpenChange]);

  useEffect(() => {
    if ((!activeTab || !watchingOnActiveTab) && watching && !minimized) {
      enterMinimizedSmooth();
    }
  }, [activeTab, watchingOnActiveTab, watching, minimized, enterMinimizedSmooth]);

  useEffect(() => {
    return () => {
      onMiniStateChange?.(false);
      onWatchOpenChange?.(false);
    };
  }, [onMiniStateChange, onWatchOpenChange]);

  useEffect(() => {
    if (!watching || !watchingOnActiveTab || minimized || !activeTab) return;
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
      const chromeRect = chromeRef.current?.getBoundingClientRect();
      const topBound = Math.max(mainRect?.top ?? 0, chromeRect?.bottom ?? 0);
      const bottomBound = mainRect?.bottom ?? window.innerHeight;
      const offscreen = r.bottom <= topBound || r.top >= bottomBound;
      if (offscreen) {
        setSlotRect((prev) =>
          prev?.offscreen
            ? prev
            : { left: 0, top: 0, width: 0, height: 0, clipTop: 0, clipBottom: 0, offscreen: true },
        );
        return;
      }
      const clipTop = Math.min(r.height, Math.max(0, topBound - r.top));
      const clipBottom = mainRect ? Math.min(r.height, Math.max(0, r.bottom - mainRect.bottom)) : 0;
      setSlotRect((prev) => {
        if (
          prev &&
          !prev.offscreen &&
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
          offscreen: false,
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
    if (chromeRef.current) ro?.observe(chromeRef.current);
    const rootEl = slotEl.closest(".yt-st-root");
    if (rootEl) ro?.observe(rootEl);
    const mo =
      typeof MutationObserver !== "undefined" && rootEl
        ? new MutationObserver(schedule)
        : null;
    if (mo && rootEl) mo.observe(rootEl, { childList: true });
    const mainEl = document.getElementById("main-content");
    const onOrient = () => {
      window.requestAnimationFrame(schedule);
      window.setTimeout(schedule, 120);
      window.setTimeout(schedule, 280);
    };
    mainEl?.addEventListener("scroll", schedule, { passive: true });
    window.addEventListener("resize", schedule, { passive: true });
    window.addEventListener("orientationchange", onOrient);
    window.addEventListener("dmusic-orientation-changed", onOrient);
    window.addEventListener("dmusic-pip-changed", onOrient);
    return () => {
      if (rafId) window.cancelAnimationFrame(rafId);
      ro?.disconnect();
      mo?.disconnect();
      mainEl?.removeEventListener("scroll", schedule);
      window.removeEventListener("resize", schedule);
      window.removeEventListener("orientationchange", onOrient);
      window.removeEventListener("dmusic-orientation-changed", onOrient);
      window.removeEventListener("dmusic-pip-changed", onOrient);
    };
  }, [watching?.id, watchingOnActiveTab, minimized, activeTab, playerFullscreen, theaterMode, isMobile, mobileTabsOpen, tvLoginCode]);

  // A native mini PopupWindow sits above every WebView layer, including portals.
  const hideMiniForSuggestions = android && activeTab && minimized && suggestOpen && suggestions.length > 0;
  useLayoutEffect(() => {
    if (!hideMiniForSuggestions) return;
    document.documentElement.classList.add("yt-suppress-mini-suggestions");
    return () => document.documentElement.classList.remove("yt-suppress-mini-suggestions");
  }, [hideMiniForSuggestions]);

  useEffect(() => {
    document.documentElement.classList.toggle("yt-suppress-tv-modal", Boolean(tvLoginCode));
    if (!tvLoginCode) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        cancelTvLogin();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      document.documentElement.classList.remove("yt-suppress-tv-modal");
    };
  }, [tvLoginCode, cancelTvLogin]);

  useBackHandler(() => {
    if (!activeTab) return false;
    if (watchDrawerOpen) {
      setWatchDrawerOpen(false);
      return true;
    }
    if (tvLoginCode) {
      cancelTvLogin();
      return true;
    }
    if (watching && watchingOnActiveTab && !minimized) {
      const leavingScroll = readCurrentScrollTop();
      persistCurrentPlayingWatchProgress();
      enterMinimizedSmooth();
      let next = withSavedResumeTime(tabsStateRef.current);
      for (let i = 0; i < 24; i++) {
        const act = next.tabs.find((t) => t.id === next.activeTabId);
        if (!act || act.backStack.length === 0) break;
        next = goBackInActiveTab(next, i === 0 ? leavingScroll : undefined);
        const after = next.tabs.find((t) => t.id === next.activeTabId);
        if (after && after.route.kind !== "watch") break;
      }
      const restoredTab = next.tabs.find((t) => t.id === next.activeTabId);
      if (restoredTab) {
        schedulePostRenderScrollRestore(
          restoredTab.id,
          restoredTab.route,
          restoredTab.scrollTop ?? 0,
        );
      }
      setTabsState(next);
      return true;
    }
    if (currentTab.backStack.length > 0) {
      handleHistoryBack();
      return true;
    }
    if (selectedChannelId) {
      setSelectedChannelId(null);
      return true;
    }
    if (tab !== "home") {
      navigateToSection("home", "all");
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

  const activeFeed =
    route.kind === "search"
      ? searchResult
      : tab === "home"
        ? homeFeeds[homeCategory]
        : tab === "history"
          ? cloudHistory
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
  }, [
    activeFeed,
    tab,
    searchQuery,
    selectedChannelId,
    channelPillCache,
    subsFeedSnapshot?.liveOrder,
  ]);

  const deArrowMapRef = useRef(deArrowMap);
  deArrowMapRef.current = deArrowMap;

  useEffect(() => {
    if (!deArrowEnabled || !native) {
      deArrowSchedulerRef.current?.dispose();
      deArrowSchedulerRef.current = null;
      return;
    }
    const scheduler = createDeArrowScheduler({
      fetchBatch: (ids) => backend.ytDeArrowBatch(ids),
      onResolved: (batch) => {
        setDeArrowMap((prev) =>
          putBoundedRecord(prev, Object.entries(batch), 1200),
        );
      },
      hasCached: (id) => Object.prototype.hasOwnProperty.call(deArrowMapRef.current, id),
      batchSize: 24,
      maxConcurrent: 2,
      maxAttempted: 1200,
    });
    deArrowSchedulerRef.current = scheduler;
    return () => {
      scheduler.dispose();
      if (deArrowSchedulerRef.current === scheduler) deArrowSchedulerRef.current = null;
    };
  }, [deArrowEnabled]);

  useEffect(() => {
    if (!deArrowEnabled || !native) return;
    const scheduler = deArrowSchedulerRef.current;
    if (!scheduler) return;
    // Priority: active watch + initial visible window (bounded drain covers 48/96/401+ cleanly on scroll).
    if (watching?.id) scheduler.enqueue([watching.id], true);
    if (displayedVideos.length > 0) {
      scheduler.enqueue(displayedVideos.slice(0, 48).map((v) => v.id));
    }
    if (typeof IntersectionObserver === "undefined") return;
    const rootEl = document.getElementById("main-content");
    const observer = new IntersectionObserver(
      (entries) => {
        const visibleIds: string[] = [];
        for (const entry of entries) {
          if (!entry.isIntersecting) continue;
          const id = (entry.target as HTMLElement).dataset?.ytVideoId;
          if (id) visibleIds.push(id);
        }
        if (visibleIds.length) scheduler.enqueue(visibleIds);
      },
      { root: rootEl ?? null, rootMargin: "420px 0px" },
    );
    const cards = document.querySelectorAll<HTMLElement>("[data-yt-video-id]");
    cards.forEach((el) => observer.observe(el));
    return () => observer.disconnect();
  }, [deArrowEnabled, displayedVideos, watching?.id, currentRouteKey]);

  const loadMoreFeed = useCallback(async () => {
    const cont = activeFeed?.continuation;
    if (
      !native ||
      searchQuery ||
      !cont ||
      loading ||
      loadingMore ||
      feedPageRequestRef.current !== null
    ) {
      return;
    }
    const kind: "home" | "subscriptions" | "history" =
      tab === "home" ? "home" : tab === "history" ? "history" : "subscriptions";
    const req = feedReqRef.current;
    feedPageRequestRef.current = req;
    setLoadingMore(true);
    const isCurrent = () =>
      feedReqRef.current === req && feedPageRequestRef.current === req;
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
        const mergedVideos = [...prev.videos, ...added].slice(0, 240);
        return {
          ...prev,
          videos: mergedVideos,
          source: "live",
          continuation:
            mergedVideos.length >= 240 || more.continuation === cont
              ? null
              : more.continuation ?? null,
          feedOrigin: more.feedOrigin ?? prev.feedOrigin ?? null,
        };
      };
      if (kind === "home") {
        setHomeFeeds((prev) => {
          const cur = prev[homeCategory];
          if (!cur) return prev;
          return { ...prev, [homeCategory]: merge(cur) };
        });
      } else if (kind === "history") {
        setCloudHistory((prev) => prev && merge(prev));
      } else {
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
  }, [
    activeFeed?.continuation,
    searchQuery,
    loading,
    loadingMore,
    tab,
    homeCategory,
    onNotify,
  ]);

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
        : tab === "history"
          ? cloudHistory?.videos
          : subsFeed?.videos;
    return pool?.filter((v) => v.id !== watching.id) ?? [];
  }, [watching, watchDetail, tab, trending, cloudHistory, subsFeed]);

  useEffect(() => {
    if (!suggestOpen || !native) return;
    const q = searchInput.trim();
    if (!q && !tvStatus?.connected) {
      setSuggestions([]);
      return;
    }
    let cancelled = false;
    const t = window.setTimeout(
      () => {
        void backend
          .ytSearchSuggestions(q)
          .then((items) => {
            if (!cancelled) setSuggestions(items);
          })
          .catch(() => {});
      },
      q ? 180 : 0,
    );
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
        onNotify("Đăng nhập YouTube TV để đồng bộ lượt thích lên tài khoản.");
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

  const handleCopyVideoLink = useCallback(
    async (v: YtVideo) => {
      const url = `https://youtu.be/${v.id}`;
      try {
        if (typeof navigator?.clipboard?.writeText !== "function") {
          throw new Error("clipboard_unavailable");
        }
        await navigator.clipboard.writeText(url);
        onNotify("Đã sao chép liên kết video.");
      } catch {
        onNotify(`Không thể sao chép tự động: ${url}`);
      }
    },
    [onNotify],
  );

  const showSidebarOnDesktop = !isMobile && !(watching && watchingOnActiveTab && !minimized);
  const showTabStrip = !isMobile || mobileTabsOpen;

  useEffect(() => {
    if (!watchDrawerOpen || showSidebarOnDesktop) {
      setDrawerBounds(null);
      return;
    }
    const measureDrawer = () => {
      const mainEl = document.getElementById("main-content");
      if (!mainEl) return;
      const mainRect = mainEl.getBoundingClientRect();
      const chromeRect = chromeRef.current?.getBoundingClientRect();
      const top = chromeRect
        ? Math.min(mainRect.bottom, Math.max(mainRect.top, chromeRect.bottom))
        : mainRect.top;
      const radiusHost = mainEl.parentElement ?? mainEl;
      const hostStyle = getComputedStyle(radiusHost);
      setDrawerBounds({
        left: mainRect.left,
        top,
        width: mainRect.width,
        height: Math.max(0, mainRect.bottom - top),
        borderBottomLeftRadius: hostStyle.borderBottomLeftRadius || "0px",
        borderBottomRightRadius: hostStyle.borderBottomRightRadius || "0px",
      });
    };
    measureDrawer();
    const ro =
      typeof ResizeObserver !== "undefined" ? new ResizeObserver(measureDrawer) : null;
    const mainEl = document.getElementById("main-content");
    if (mainEl) ro?.observe(mainEl);
    if (chromeRef.current) ro?.observe(chromeRef.current);
    mainEl?.addEventListener("scroll", measureDrawer, { passive: true });
    window.addEventListener("resize", measureDrawer, { passive: true });
    return () => {
      ro?.disconnect();
      mainEl?.removeEventListener("scroll", measureDrawer);
      window.removeEventListener("resize", measureDrawer);
    };
  }, [watchDrawerOpen, showSidebarOnDesktop]);
  const activeVideosForHome = useMemo(() => {
    const raw = homeFeeds[homeCategory]?.videos ?? [];
    return deArrowEnabled
      ? raw.map((v) => applyDeArrow(v, deArrowMap[v.id]))
      : raw;
  }, [homeFeeds, homeCategory, deArrowEnabled, deArrowMap]);

  const activeVideosForSubs = useMemo(() => {
    return deArrowEnabled
      ? displayedVideos.map((v) => applyDeArrow(v, deArrowMap[v.id]))
      : displayedVideos;
  }, [displayedVideos, deArrowEnabled, deArrowMap]);

  const activeSearchResult = useMemo(() => {
    if (!searchResult || !deArrowEnabled) return searchResult;
    return {
      ...searchResult,
      videos: searchResult.videos.map((v) => applyDeArrow(v, deArrowMap[v.id])),
    };
  }, [searchResult, deArrowEnabled, deArrowMap]);

  const chatAccountKey = tvStatus?.connected ? `tv:${tvAccountRevision}` : "ro";
  const activeChatDraftKey = watching ? `${watching.id}:${chatAccountKey}` : "";
  const activeChatDraft = activeChatDraftKey ? (chatDrafts[activeChatDraftKey] ?? "") : "";
  const activeChatSending = activeChatDraftKey ? Boolean(chatSendingKeys[activeChatDraftKey]) : false;

  const handleChatDraftChange = useCallback(
    (key: string, text: string) => {
      if (!key) return;
      setChatDrafts((prev) => {
        if (!text) {
          if (!(key in prev)) return prev;
          const next = { ...prev };
          delete next[key];
          return next;
        }
        if (prev[key] === text) return prev;
        return putBoundedRecord(prev, [[key, text]], 40);
      });
    },
    [],
  );

  const handleChatSend = useCallback(
    async (key: string, channelId: string, videoId: string, text: string) => {
      if (!key || chatSendingRef.current.has(key)) return;
      chatSendingRef.current.add(key);
      setChatSendingKeys((prev) => ({ ...prev, [key]: true }));
      try {
        await backend.ytTvSendLiveChat(channelId, videoId, text);
        setChatDrafts((prev) => {
          if (prev[key]?.trim() !== text.trim()) return prev;
          const next = { ...prev };
          delete next[key];
          return next;
        });
        onNotify("Đã gửi tin nhắn vào trò chuyện trực tiếp.");
      } catch (err) {
        onNotify(backendMessage(err));
        throw err;
      } finally {
        chatSendingRef.current.delete(key);
        setChatSendingKeys((prev) => {
          if (!prev[key]) return prev;
          const next = { ...prev };
          delete next[key];
          return next;
        });
      }
    },
    [onNotify],
  );

  const renderBodyContent = () => {
    if (route.kind === "watch" && watching && watchingOnActiveTab && !minimized) {
      const liveStreamNow = resolveWatchIsLive(watching, watchDetail);
      const displayTitle =
        (deArrowEnabled && deArrowMap[watching.id]?.title) ||
        watchDetail?.title ||
        watching.title;

      return (
        <YouTubeWatchView
          isMobile={isMobile}
          watching={watching}
          watchDetail={watchDetail}
          displayTitle={displayTitle}
          channelId={watchChannelId}
          channelName={watchChannelName}
          channelAvatar={watchChannelAvatar}
          isSubscribed={subIds.has(watchChannelId)}
          liveStreamNow={liveStreamNow}
          theaterMode={theaterMode && !isMobile}
          playerSlotRef={playerSlotRef}
          chapters={watchDetail?.chapters ?? []}
          onSeek={(sec) => playerCtrlRef.current?.seek(sec)}
          onOpenChannel={(id, name) => openChannel(id, name)}
          onToggleSubscribe={() =>
            void toggleSubscribe({
              channelId: watchChannelId,
              name: watchChannelName,
              avatar: watchChannelAvatar,
            })
          }
          likeState={likeState}
          likeLabel={watchLikeLabel}
          dislikeLabel={watchDislikeLabel}
          votePending={votePending}
          onVote={(kind) => void handleTvVote(kind)}
          onShare={() => handleCopyVideoLink(watching)}
          native={native}
          onOpenExternal={() => void backend.open(watching.id).catch(() => {})}
          descExpanded={descExpanded}
          onToggleDesc={setDescExpanded}
          commentsOpen={commentsOpen}
          onToggleComments={() => {
            const next = !commentsOpen;
            setCommentsOpen(next);
            if (next && !commentsPage) {
              void loadComments(watching.id, commentsSort);
            }
          }}
          commentsPage={commentsPage}
          commentsSort={commentsSort}
          commentsLoading={commentsLoading}
          onChangeCommentsSort={(sort) => {
            setCommentsSort(sort);
            void loadComments(watching.id, sort);
          }}
          onLoadMoreComments={() => {
            if (commentsPage?.continuation) {
              void loadComments(watching.id, commentsSort, commentsPage.continuation);
            }
          }}
          tvConnected={Boolean(tvStatus?.connected)}
          onSignIn={() => void startTvLogin()}
          suppressLiveChat={playerFullscreen}
          onNotify={onNotify}
          chatDraft={activeChatDraft}
          onChatDraftChange={(txt) => handleChatDraftChange(activeChatDraftKey, txt)}
          chatSending={activeChatSending}
          onChatSend={(txt) => handleChatSend(activeChatDraftKey, watchChannelId, watching.id, txt)}
          upNext={watchUpNext}
          deArrowEnabled={deArrowEnabled}
          deArrowMap={deArrowMap}
          autoplay={autoplayPref}
          onToggleAutoplay={() => {
            const next = !autoplayPref;
            setAutoplayPref(next);
            writeBoolPref("dmusic-yt-autoplay", next);
          }}
          onSelectVideo={(v) => openWatch(v)}
          onOpenVideoNewTab={(v) => openWatchInBackgroundTab(v)}
        />
      );
    }

    if (route.kind === "watch" && (!watching || !watchingOnActiveTab || minimized)) {
      const stoppedVideo = route.video;
      return (
        <div className="yt-st-stopped-watch">
          <div className="yt-st-stopped-thumb">
            <img
              src={stoppedVideo.thumbnail || art.placeholder}
              alt={stoppedVideo.title}
              referrerPolicy="no-referrer"
            />
          </div>
          <div className="yt-st-stopped-meta">
            <h1>{stoppedVideo.title}</h1>
            <p className="muted">{stoppedVideo.channelName || "YouTube"}</p>
          </div>
          <div className="yt-st-stopped-actions">
            <button
              type="button"
              className="yt-st-cta-white"
              onClick={() => openWatch(stoppedVideo)}
            >
              <Play size={15} fill="currentColor" /> Phát video này
            </button>
            {stoppedVideo.channelId && (
              <button
                type="button"
                className="yt-st-pill-btn"
                onClick={() => openChannel(stoppedVideo.channelId, stoppedVideo.channelName)}
              >
                Mở kênh
              </button>
            )}
            <button
              type="button"
              className="yt-st-pill-btn"
              onClick={() => navigateToSection("home", "all")}
            >
              Về Trang chủ
            </button>
          </div>
        </div>
      );
    }

    if (route.kind === "channel") {
      return (
        <YouTubeChannelView
          channelPage={channelPage}
          loading={channelLoading}
          error={channelError}
          isSubscribed={channelPage ? subIds.has(channelPage.channel.id) : false}
          progressMap={progressMap}
          onToggleSubscribe={(ch) => void toggleSubscribe(ch)}
          onOpenVideo={(v) => openWatch(v)}
          onOpenVideoNewTab={(v) => openWatchInBackgroundTab(v)}
          onOpenContextMenu={(e, v) => setCardMenu({ video: v, x: e.clientX, y: e.clientY })}
          onRetry={() => void fetchChannelIntoState(route.channelId, true)}
        />
      );
    }

    if (route.kind === "search") {
      return (
        <YouTubeSearchView
          isMobile={isMobile}
          query={route.query}
          searchKind={route.searchKind}
          onChangeKind={(kind) =>
            setTabsState((prev) =>
              navigateActiveTab(
                prev,
                { kind: "search", query: route.query, searchKind: kind },
                { replace: true },
              ),
            )
          }
          result={activeSearchResult}
          loading={loading}
          error={error}
          subIds={subIds}
          progressMap={progressMap}
          onRetry={() => void runSearch(route.query, route.searchKind, true)}
          onOpenVideo={(v) => openWatch(v)}
          onOpenVideoNewTab={(v) => openWatchInBackgroundTab(v)}
          onOpenChannel={(id, name) => openChannel(id, name)}
          onToggleSubscribe={(ch) => void toggleSubscribe(ch)}
          onOpenContextMenu={(e, v) => setCardMenu({ video: v, x: e.clientX, y: e.clientY })}
        />
      );
    }

    if (tab === "subscriptions") {
      return (
        <YouTubeSubscriptionsView
          isMobile={isMobile}
          subscriptions={subscriptions}
          selectedChannelId={selectedChannelId}
          onSelectChannel={setSelectedChannelId}
          videos={activeVideosForSubs}
          loading={loading}
          error={error}
          channelPillLoading={channelPillLoading}
          loadingMore={loadingMore}
          hasContinuation={Boolean(activeFeed?.continuation)}
          tvConnected={Boolean(tvStatus?.connected)}
          watchedIds={watchedIds}
          progressMap={progressMap}
          lastUpdatedText={subsLastUpdated}
          onLoadMore={() => void loadMoreFeed()}
          onRetry={() => void loadSubsFeed(true)}
          onRefresh={() => void loadSubsFeed(true)}
          onSyncTv={() => void handleTvSyncChannels()}
          onSignIn={() => void startTvLogin()}
          onUnsubscribe={(sub) =>
            void toggleSubscribe({
              channelId: sub.channelId,
              name: sub.name,
              avatar: sub.avatar,
              handle: sub.handle,
            })
          }
          onOpenChannel={(id, name) => openChannel(id, name)}
          onOpenVideo={(v) => openWatch(v)}
          onOpenVideoNewTab={(v) => openWatchInBackgroundTab(v)}
          onOpenContextMenu={(e, v) => setCardMenu({ video: v, x: e.clientX, y: e.clientY })}
          onHoverStart={scheduleHoverPrefetch}
          onHoverEnd={cancelHoverPrefetch}
          includeShorts={includeShorts}
          onToggleShorts={(next) => {
            setIncludeShorts(next);
            void loadSubsFeed(true, next);
          }}
        />
      );
    }

    if (tab === "history") {
      return (
        <YouTubeHistoryView
          tvConnected={Boolean(tvStatus?.connected)}
          cloudHistory={cloudHistory}
          localHistory={localHistory}
          searchHistory={searchHistory}
          paused={historyPaused}
          loading={loading}
          error={error}
          loadingMore={loadingMore}
          hasContinuation={Boolean(activeFeed?.continuation)}
          onLoadMore={() => void loadMoreFeed()}
          onRetry={() => void loadHistoryFeed(true)}
          onRefresh={() => void loadHistoryFeed(true)}
          onSignIn={() => void startTvLogin()}
          onOpenVideo={(v) => openWatch(v)}
          onOpenVideoNewTab={(v) => openWatchInBackgroundTab(v)}
          onOpenChannel={(id, name) => openChannel(id, name)}
          onRunSearch={(q) => submitSearchOrUrl(q)}
          onRemoveWatch={(vid) => {
            if (!native) {
              setLocalHistory((prev) => {
                const next = prev.filter((item) => item.id !== vid);
                saveDemoHistory(next);
                return next;
              });
              return;
            }
            void backend
              .ytRemoveWatchHistory(vid)
              .then(() => setLocalHistory((prev) => prev.filter((item) => item.id !== vid)))
              .catch((e) => onNotify(backendMessage(e)));
          }}
          onClearWatch={() => {
            if (!native) {
              setLocalHistory([]);
              saveDemoHistory([]);
              onNotify("Đã xóa toàn bộ lịch sử xem trên thiết bị.");
              return;
            }
            void backend
              .ytClearWatchHistory()
              .then(() => {
                setLocalHistory([]);
                onNotify("Đã xóa toàn bộ lịch sử xem trên thiết bị.");
              })
              .catch((e) => onNotify(backendMessage(e)));
          }}
          onTogglePaused={() => {
            const next = !historyPaused;
            if (!native) {
              setHistoryPaused(next);
              onNotify(next ? "Đã tạm dừng lưu lịch sử." : "Đã tiếp tục lưu lịch sử.");
              return;
            }
            void backend
              .ytSetHistoryPaused(next)
              .then((saved) => {
                setHistoryPaused(saved);
                onNotify(saved ? "Đã tạm dừng lưu lịch sử." : "Đã tiếp tục lưu lịch sử.");
              })
              .catch((e) => onNotify(backendMessage(e)));
          }}
          onRemoveSearch={(q) => {
            if (!native) {
              setSearchHistory((prev) => {
                const next = prev.filter((item) => item.query !== q);
                saveDemoSearches(next);
                return next;
              });
              return;
            }
            void backend
              .ytRemoveSearchHistory(q)
              .then(() => setSearchHistory((prev) => prev.filter((item) => item.query !== q)))
              .catch((e) => onNotify(backendMessage(e)));
          }}
          onClearSearches={() => {
            if (!native) {
              setSearchHistory([]);
              saveDemoSearches([]);
              onNotify("Đã xóa lịch sử tìm kiếm.");
              return;
            }
            void backend
              .ytClearSearchHistory()
              .then(() => {
                setSearchHistory([]);
                onNotify("Đã xóa lịch sử tìm kiếm.");
              })
              .catch((e) => onNotify(backendMessage(e)));
          }}
        />
      );
    }

    return (
      <YouTubeHomeView
        category={homeCategory}
        onSelectCategory={(cat) => navigateToSection("home", cat)}
        videos={activeVideosForHome}
        loading={loading}
        error={error}
        loadingMore={loadingMore}
        hasContinuation={Boolean(homeFeeds[homeCategory]?.continuation)}
        progressMap={progressMap}
        onLoadMore={() => void loadMoreFeed()}
        onRetry={() => void loadTrending(true, homeCategory)}
        onOpenVideo={(v) => openWatch(v)}
        onOpenVideoNewTab={(v) => openWatchInBackgroundTab(v)}
        onOpenChannel={(id, name) => openChannel(id, name)}
        onOpenContextMenu={(e, v) => setCardMenu({ video: v, x: e.clientX, y: e.clientY })}
        onHoverStart={scheduleHoverPrefetch}
        onHoverEnd={cancelHoverPrefetch}
      />
    );
  };

  const nativeMiniOwnsControls =
    minimized && android && watching !== null && (hideMiniForSuggestions || nativeMiniReadyId === `yt:${watching.id}`);
  const portalStyle: React.CSSProperties = playerFullscreen
    ? {}
    : minimized
      ? {}
      : slotRect && !slotRect.offscreen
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
    <div className="yt-st-root">
      <div className="yt-st-chrome" ref={chromeRef}>
        <YouTubeHeader
          isMobile={isMobile}
          sidebarOpen={showSidebarOnDesktop ? sidebarOpen : watchDrawerOpen}
          onToggleSidebar={() => {
            if (showSidebarOnDesktop) setSidebarOpen((v) => !v);
            else setWatchDrawerOpen((v) => !v);
          }}
          canGoBack={currentTab.backStack.length > 0}
          canGoForward={currentTab.forwardStack.length > 0}
          onBack={handleHistoryBack}
          onForward={handleHistoryForward}
          onReload={() => void refreshActiveView()}
          reloading={loading || channelLoading}
          onNewTab={handleNewTab}
          onGoHome={() => navigateToSection("home", "all")}
          tabCount={tabsState.tabs.length}
          mobileTabsOpen={mobileTabsOpen}
          onToggleMobileTabs={() => setMobileTabsOpen((v) => !v)}
          searchInput={searchInput}
          onSearchInputChange={setSearchInput}
          onSearchSubmit={submitSearchOrUrl}
          onClearSearch={() => {
            setSearchInput("");
            setSuggestOpen(false);
            if (route.kind === "search") {
              navigateToSection("home", "all");
            }
          }}
          suggestions={suggestions}
          suggestOpen={suggestOpen}
          onSuggestOpenChange={setSuggestOpen}
          onPickSuggestion={(val) => {
            setSearchInput(val);
            submitSearchOrUrl(val);
          }}
          tvStatus={tvStatus}
          tvPolling={tvPolling}
          tvDisconnecting={tvDisconnecting}
          oauthSyncing={oauthSyncing}
          legacyOAuthPresent={legacyOAuthPresent}
          onSignIn={() => void startTvLogin()}
          onSyncChannels={() => void handleTvSyncChannels()}
          onDisconnect={() => void handleTvDisconnect()}
          onDisconnectLegacyOAuth={() => {
            void backend
              .ytLegacyOAuthDisconnect()
              .then(() => {
                setLegacyOAuthPresent(false);
                onNotify("Đã gỡ thông tin đăng nhập Google OAuth cũ.");
              })
              .catch((e) => onNotify(backendMessage(e)));
          }}
        />

        {showTabStrip && (
          <YouTubeTabStrip
            tabs={tabsState.tabs}
            activeTabId={tabsState.activeTabId}
            playingTabId={tabsState.playingTabId}
            onSelect={handleSelectTab}
            onClose={handleCloseTab}
            onAdd={handleNewTab}
          />
        )}

        {isMobile && !(watching && watchingOnActiveTab && !minimized) && (
          <YouTubeSidebar
            isMobile
            expanded={false}
            activeSection={route.kind === "section" ? route.section : null}
            activeChannelId={activeRouteChannelId}
            subscriptions={subscriptions}
            onSelectSection={(s) => navigateToSection(s)}
            onOpenChannel={(id, name) => openChannel(id, name)}
            onOpenChannelNewTab={(id, name) => openChannel(id, name, true)}
            onManageSubscriptions={() => navigateToSection("subscriptions")}
          />
        )}
      </div>

      {tvLoginCode &&
        typeof document !== "undefined" &&
        createPortal(
          <div
            className="yt-st-tv-backdrop"
            role="presentation"
            onClick={(e) => {
              if (e.target === e.currentTarget) {
                cancelTvLogin();
              }
            }}
          >
            <div
              className="yt-st-tv-panel"
              role="dialog"
              aria-modal="true"
              aria-label="Kích hoạt YouTube TV"
            >
              <div className="yt-st-tv-panel-head">
                <strong>Đăng nhập YouTube TV</strong>
                <button
                  type="button"
                  className="yt-st-icon-btn"
                  aria-label="Hủy kết nối YouTube TV"
                  onClick={cancelTvLogin}
                >
                  <X size={15} />
                </button>
              </div>
              <p>
                Mở <strong>youtube.com/activate</strong> và nhập mã bên dưới để đồng bộ Trang chủ, Kênh đăng ký, Lịch sử và ảnh đại diện:
              </p>
              <div className="yt-st-tv-code-row">
                <code className="yt-st-tv-user-code">{tvLoginCode.userCode}</code>
                <button
                  type="button"
                  className="yt-st-pill-btn"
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
                  className="yt-st-cta-white"
                  style={{ textDecoration: "none" }}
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
          </div>,
          document.body,
        )}

      <div className="yt-st-body">
        {showSidebarOnDesktop && (
          <YouTubeSidebar
            isMobile={false}
            expanded={sidebarOpen}
            activeSection={route.kind === "section" ? route.section : null}
            activeChannelId={activeRouteChannelId}
            subscriptions={subscriptions}
            onSelectSection={(s) => navigateToSection(s)}
            onOpenChannel={(id, name) => openChannel(id, name)}
            onOpenChannelNewTab={(id, name) => openChannel(id, name, true)}
            onManageSubscriptions={() => navigateToSection("subscriptions")}
          />
        )}

        <div className="yt-st-main">{renderBodyContent()}</div>
      </div>

      {watchDrawerOpen &&
        !showSidebarOnDesktop &&
        typeof document !== "undefined" &&
        createPortal(
          <div
            className="yt-st-sidebar-drawer-backdrop"
            role="dialog"
            aria-modal="true"
            aria-label="Điều hướng YouTube"
            style={
              drawerBounds
                ? {
                    left: `${drawerBounds.left}px`,
                    top: `${drawerBounds.top}px`,
                    right: "auto",
                    bottom: "auto",
                    width: `${drawerBounds.width}px`,
                    height: `${drawerBounds.height}px`,
                    borderBottomLeftRadius: drawerBounds.borderBottomLeftRadius,
                    borderBottomRightRadius: drawerBounds.borderBottomRightRadius,
                  }
                : undefined
            }
            onClick={() => setWatchDrawerOpen(false)}
          >
            <div
              className="yt-st-sidebar-drawer-panel"
              onClick={(e) => e.stopPropagation()}
            >
              <YouTubeSidebar
                isMobile={false}
                expanded
                activeSection={route.kind === "section" ? route.section : null}
                activeChannelId={activeRouteChannelId}
                subscriptions={subscriptions}
                onSelectSection={(s) => navigateToSection(s)}
                onOpenChannel={(id, name) => openChannel(id, name)}
                onOpenChannelNewTab={(id, name) => openChannel(id, name, true)}
                onManageSubscriptions={() => navigateToSection("subscriptions")}
              />
            </div>
          </div>,
          document.body,
        )}

      <YouTubeCardContextMenu
        menu={cardMenu}
        onClose={() => setCardMenu(null)}
        onOpenNewTab={(v) => openWatchInBackgroundTab(v)}
        onOpenChannel={(id, name) => openChannel(id, name)}
        onCopyLink={handleCopyVideoLink}
      />

      {watching &&
        typeof document !== "undefined" &&
        createPortal(
          <div
            ref={miniPortalHostRef}
            className={`yt-player-portal-host is-st-watch ${minimized ? "is-minimized" : "is-full"} ${nativeMiniOwnsControls ? "is-native-mini" : ""} ${minimized && !android && minimizingEnter ? "is-minimizing-enter" : ""} ${playerFullscreen ? "is-fs" : ""}`}
            inert={nativeMiniOwnsControls}
            data-corner={minimized ? miniCorner : undefined}
            style={portalStyle}
            onClick={
              minimized && !android
                ? (e) => {
                    if (
                      Date.now() - miniSuppressExpandRef.current < 260 ||
                      (e.target as HTMLElement).closest(".yt-ctrl-interactive")
                    ) {
                      return;
                    }
                    restorePlayingVideo();
                    onRestoreTab?.();
                    onScrollToTop();
                  }
                : undefined
            }
            onPointerDown={
              minimized && !android
                ? (e) => {
                    if (
                      e.button !== 0 ||
                      (e.target as HTMLElement).closest(".yt-ctrl-interactive")
                    ) {
                      return;
                    }
                    const host = e.currentTarget;
                    // Read current visual rect BEFORE clearing any in-progress snap transform so re-dragging never jumps!
                    const visualRect = host.getBoundingClientRect();
                    if (miniSnapTimerRef.current) {
                      window.clearTimeout(miniSnapTimerRef.current);
                      miniSnapTimerRef.current = null;
                    }
                    host.classList.remove("is-snapping");
                    host.style.transform = "";
                    const baseRect = host.getBoundingClientRect();
                    const initialDx = visualRect.left - baseRect.left;
                    const initialDy = visualRect.top - baseRect.top;
                    if (Math.abs(initialDx) > 0.5 || Math.abs(initialDy) > 0.5) {
                      host.style.transform = `translate3d(${initialDx.toFixed(1)}px, ${initialDy.toFixed(1)}px, 0)`;
                    }
                    miniDragRef.current = {
                      active: true,
                      dragging: false,
                      startX: e.clientX - initialDx,
                      startY: e.clientY - initialDy,
                      originLeft: baseRect.left,
                      originTop: baseRect.top,
                      width: baseRect.width,
                      height: baseRect.height,
                      dx: initialDx,
                      dy: initialDy,
                      rafId: miniDragRef.current.rafId,
                    };
                  }
                : undefined
            }
            onPointerMove={
              minimized && !android
                ? (e) => {
                    const st = miniDragRef.current;
                    if (!st.active) return;
                    const rawDx = e.clientX - st.startX;
                    const rawDy = e.clientY - st.startY;
                    if (!st.dragging && Math.hypot(rawDx, rawDy) > 6) {
                      st.dragging = true;
                      e.currentTarget.classList.add("is-dragging");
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
                    const isNarrow = isPhoneViewport();
                    const minX = isNarrow ? 10 : 12;
                    const maxX = Math.max(minX, window.innerWidth - st.width - (isNarrow ? 10 : 12));
                    const minY = isNarrow ? safeTop + 58 : 12;
                    const maxY = Math.max(minY, window.innerHeight - st.height - (isNarrow ? safeBottom + 144 : 98));
                    const targetX = Math.max(minX, Math.min(maxX, st.originLeft + rawDx));
                    const targetY = Math.max(minY, Math.min(maxY, st.originTop + rawDy));
                    st.dx = targetX - st.originLeft;
                    st.dy = targetY - st.originTop;
                    const host = e.currentTarget;
                    host.style.transform = `translate3d(${st.dx.toFixed(1)}px, ${st.dy.toFixed(1)}px, 0)`;
                    if (!st.rafId) {
                      st.rafId = requestAnimationFrame(() => {
                        st.rafId = 0;
                        miniSurfaceTickRef.current();
                      });
                    }
                  }
                : undefined
            }
            onPointerUp={
              minimized && !android
                ? (e) => {
                    const st = miniDragRef.current;
                    if (!st.active) return;
                    st.active = false;
                    if (st.rafId) {
                      cancelAnimationFrame(st.rafId);
                      st.rafId = 0;
                    }
                    if (e.currentTarget.hasPointerCapture?.(e.pointerId)) {
                      e.currentTarget.releasePointerCapture(e.pointerId);
                    }
                    const host = e.currentTarget;
                    if (!st.dragging) {
                      host.classList.remove("is-dragging");
                      return;
                    }
                    st.dragging = false;
                    miniSuppressExpandRef.current = Date.now();
                    const r = host.getBoundingClientRect();
                    const cx = r.left + r.width / 2;
                    const cy = r.top + r.height / 2;
                    const horiz = cx < window.innerWidth / 2 ? "l" : "r";
                    const vert = cy < window.innerHeight / 2 ? "t" : "b";
                    const nextCorner = `${vert}${horiz}` as "br" | "bl" | "tr" | "tl";
                    const rootStyle = getComputedStyle(document.documentElement);
                    const safeTop = parseFloat(rootStyle.getPropertyValue("--app-safe-top") || "0") || 0;
                    const safeBottom = parseFloat(rootStyle.getPropertyValue("--app-safe-bottom") || "0") || 0;
                    const isNarrow = isPhoneViewport();
                    const destLeft = horiz === "l" ? (isNarrow ? 10 : 18) : window.innerWidth - st.width - (isNarrow ? 10 : 18);
                    const destTop = vert === "t" ? (isNarrow ? safeTop + 58 : 76) : window.innerHeight - st.height - (isNarrow ? safeBottom + 144 : 98);
                    const snapDx = destLeft - st.originLeft;
                    const snapDy = destTop - st.originTop;
                    host.classList.remove("is-dragging");
                    host.classList.add("is-snapping");
                    host.style.transform = `translate3d(${snapDx.toFixed(1)}px, ${snapDy.toFixed(1)}px, 0)`;
                    miniSurfaceAnimRef.current(260);
                    miniSnapTimerRef.current = window.setTimeout(() => {
                      miniSnapTimerRef.current = null;
                      host.classList.remove("is-snapping");
                      host.style.transform = "";
                      setMiniCorner(nextCorner);
                      miniSurfaceAnimRef.current(80);
                    }, 230);
                  }
                : undefined
            }
            onPointerCancel={
              minimized && !android
                ? (e) => {
                    const st = miniDragRef.current;
                    if (st.rafId) {
                      cancelAnimationFrame(st.rafId);
                      st.rafId = 0;
                    }
                    st.active = false;
                    st.dragging = false;
                    e.currentTarget.classList.remove("is-dragging", "is-snapping");
                    e.currentTarget.style.transform = "";
                    miniSurfaceTickRef.current();
                  }
                : undefined
            }
          >
            <WatchVideoPlayer
              openIntentEpoch={openVideoEpoch.current}
              video={watching}
              title={watchDetail?.title || watching.title}
              channelName={watchChannelName}
              channelId={watchChannelId}
              viewerCount={watchDetail?.viewCount ?? watching.viewCount}
              tvConnected={Boolean(tvStatus?.connected)}
              onSignIn={() => void startTvLogin()}
              chatDraft={activeChatDraft}
              onChatDraftChange={(txt) => handleChatDraftChange(activeChatDraftKey, txt)}
              chatSending={activeChatSending}
              onChatSend={(txt) => handleChatSend(activeChatDraftKey, watchChannelId, watching.id, txt)}
              miniSurfaceTickRef={miniSurfaceTickRef}
              miniSurfaceAnimRef={miniSurfaceAnimRef}
              miniSurfaceReleaseRef={miniSurfaceReleaseRef}
              accent={accent}
              chapters={watchDetail?.chapters ?? []}
              upNext={watchUpNext}
              likeLabel={watchLikeLabel}
              isSubscribed={subIds.has(watchChannelId)}
              hasPreviousVideo={hasPrevVideo}
              minimized={minimized}
              miniLayoutKey={miniCorner}
              visible={activeTab && watchingOnActiveTab && !minimized}
              pauseSignal={pauseSignal}
              controlRef={playerCtrlRef}
              onPlaybackChange={onPlaybackChange}
              onBack={enterMinimizedSmooth}
              onClose={closeWatch}
              onMinimize={enterMinimizedSmooth}
              onExpand={() => {
                if (Date.now() - miniSuppressExpandRef.current < 260) return;
                restorePlayingVideo();
              }}
              onFullscreenChange={setPlayerFullscreen}
              onSelectVideo={(v) => openWatch(v)}
              onAutoplayNext={autoplayNextVideo}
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
              theaterMode={theaterMode}
              onToggleTheater={() => setTheaterMode((v) => !v)}
              externalAutoplay={autoplayPref}
              onExternalAutoplayChange={(next) => {
                setAutoplayPref(next);
                writeBoolPref("dmusic-yt-autoplay", next);
              }}
              initialResumeTime={watching ? tabsState.videoPositions[watching.id] ?? playingTabObj?.resumeTime : undefined}
              tabId={playingTabObj?.id}
            />
          </div>,
          document.body,
        )}
      {closingMiniGhost &&
        typeof document !== "undefined" &&
        createPortal(
          <div
            key={closingMiniGhost.key}
            className="yt-player-portal-host is-st-watch is-minimized is-closing"
            data-corner={closingMiniGhost.corner}
            aria-hidden="true"
          >
            <img
              src={closingMiniGhost.thumbnail}
              alt=""
              style={{ width: "100%", height: "100%", objectFit: "cover", display: "block" }}
            />
          </div>,
          document.body,
        )}
    </div>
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

const holeCutoutCache = new Map<string, HTMLElement>();

function getHoleCutoutElements(): HTMLElement[] {
  const els: HTMLElement[] = [];
  for (const sel of HOLE_CUTOUT_SELECTORS) {
    let el = holeCutoutCache.get(sel);
    if (!el || !el.isConnected) {
      el = document.querySelector<HTMLElement>(sel) ?? undefined;
      if (el) holeCutoutCache.set(sel, el);
      else holeCutoutCache.delete(sel);
    }
    if (el) els.push(el);
  }
  return els;
}

function clearHoleCutouts() {
  if (document.documentElement.classList.contains("yt-native-hole")) {
    document.documentElement.classList.remove("yt-native-hole");
  }
  for (const el of getHoleCutoutElements()) {
    if (el.style.clipPath) el.style.clipPath = "";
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
  const els = getHoleCutoutElements();
  if (fullscreen) {
    for (const el of els) {
      if (el.style.clipPath) el.style.clipPath = "";
    }
    return;
  }
  for (const el of els) {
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
  channelId,
  viewerCount = null,
  tvConnected = false,
  onSignIn,
  miniSurfaceTickRef,
  miniSurfaceAnimRef,
  miniSurfaceReleaseRef,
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
  onAutoplayNext,
  onPreviousVideo,
  onToggleSubscribe,
  onPauseAudio,
  onNotify,
  theaterMode = false,
  onToggleTheater,
  externalAutoplay,
  onExternalAutoplayChange,
  initialResumeTime,
  tabId,
  chatDraft = "",
  onChatDraftChange,
  chatSending = false,
  onChatSend,
}: {
  openIntentEpoch: number;
  video: YtVideo;
  title: string;
  channelName: string;
  channelId?: string;
  viewerCount?: number | null;
  tvConnected?: boolean;
  onSignIn?: () => void;
  chatDraft?: string;
  onChatDraftChange?: (text: string) => void;
  chatSending?: boolean;
  onChatSend?: (text: string) => Promise<void>;
  miniSurfaceTickRef?: React.MutableRefObject<() => void>;
  miniSurfaceAnimRef?: React.MutableRefObject<(ms?: number) => void>;
  miniSurfaceReleaseRef?: React.MutableRefObject<() => void>;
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
  onAutoplayNext?: (v: YtVideo) => void;
  onPreviousVideo: () => void;
  onToggleSubscribe?: () => void;
  onPauseAudio: () => void;
  onNotify: (msg: string) => void;
  theaterMode?: boolean;
  onToggleTheater?: () => void;
  externalAutoplay?: boolean;
  onExternalAutoplayChange?: (next: boolean) => void;
  initialResumeTime?: number;
  tabId?: string;
}) {
  const fsHostRef = useRef<HTMLDivElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const nativeMedia = native && android;
  const desktopVideo = native && !android;
  const windowsVideo = desktopVideo && /Windows/i.test(navigator.userAgent);
  const windowVisible = usePageVisible();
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
  const onAutoplayNextRef = useRef(onAutoplayNext ?? onSelectVideo);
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
  onAutoplayNextRef.current = onAutoplayNext ?? onSelectVideo;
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
  const nativeLiveAutoRetryRef = useRef<{ videoId: string; count: number; lastTs: number }>({
    videoId: "",
    count: 0,
    lastTs: 0,
  });
  const recoveryResumeRef = useRef<{ videoId: string; time: number } | null>(null);
  const surfaceOwnerRef = useRef(Symbol("youtube-inline-video"));

  const [stableVolume, setStableVolume] = useState(() =>
    readBoolPref("dmusic-yt-stable-volume", false),
  );
  const [isCompactViewport, setIsCompactViewport] = useState(() => isPhoneViewport());
  const [fsChatOpen, setFsChatOpen] = useState(true);
  const [videoPixelSize, setVideoPixelSize] = useState({ w: 16, h: 9 });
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
  const liveWindowRef = useRef(liveWindow);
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

  const hlsRef = useRef<import("hls.js").default | null>(null);
  const liveQualityRef = useRef<VideoQualityOption | null>(null);
  const liveRecoveryHeight = useRef(WINDOWS_LIVE_MAX_HEIGHT);
  const shakaRef = useRef<{
    destroy: () => Promise<void>;
    selectVariantTrack: (t: unknown, clearBuffer?: boolean, safeMargin?: number) => void;
    configure: (cfg: object) => void;
    addEventListener: (name: string, fn: (ev: unknown) => void) => void;
    getVariantTracks: () => WindowsDashTrack[];
  } | null>(null);

  const [playback, setPlayback] = useState<VideoPlayback | null>(null);
  const [loading, setLoading] = useState(true);
  loadingRef.current = loading;
  const [buffering, setBuffering] = useState(false);
  const [error, setError] = useState("");
  const [playing, setPlaying] = useState(false);
  const playingRef = useRef(false);
  playingRef.current = playing;
  const bufferingRef = useRef(false);
  bufferingRef.current = buffering;
  const [currentTime, setCurrentTime] = useState(0);
  currentTimeRef.current = videoRef.current?.currentTime ?? currentTime;
  const [duration, setDuration] = useState(video.duration || 0);
  const [bufferedEnd, setBufferedEnd] = useState(0);
  const [scrubTime, setScrubTime] = useState<number | null>(null);

  const refreshVideoClock = useCallback(() => {
    const media = videoRef.current;
    if (!isPageVisible() || !media) return;
    setCurrentTime(media.currentTime);
    const ranges = media.buffered;
    setBufferedEnd(ranges.length > 0 ? ranges.end(ranges.length - 1) : 0);
    setLiveWindow(liveWindowRef.current);
  }, []);

  useEffect(() => onPageVisibilityChange(refreshVideoClock), [refreshVideoClock]);

  const [controlsVisible, setControlsVisible] = useState(true);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [moreOpen, setMoreOpen] = useState(false);
  const [autoplayState, setAutoplayState] = useState(() =>
    readBoolPref("dmusic-yt-autoplay", DEFAULT_YT_AUTOPLAY),
  );
  const autoplay = externalAutoplay ?? autoplayState;
  const setAutoplay = useCallback(
    (next: boolean) => {
      setAutoplayState(next);
      onExternalAutoplayChange?.(next);
    },
    [onExternalAutoplayChange],
  );
  autoplayRef.current = autoplay;
  const resumeAppliedRef = useRef<string>("");
  useEffect(() => {
    resumeAppliedRef.current = "";
  }, [tabId, video.id]);

  const [zoomFillPref, setZoomFillPref] = useState(() =>
    readBoolPref("dmusic-yt-zoom-fill", false),
  );
  const [zoomScale, setZoomScale] = useState(1);
  const [isPinching, setIsPinching] = useState(false);
  const [videoAspect, setVideoAspect] = useState(16 / 9);
  const [stageSize, setStageSize] = useState({ w: 16, h: 9 });
  // Live mini progress is fixed at 100%. Keep publishing to the shared
  // time store for the footer and widget without repainting the player.
  const showVideoClock = !windowsVideo || (minimized ? !isLive : controlsVisible || menuOpen || moreOpen);
  const showVideoClockRef = useRef(showVideoClock);
  showVideoClockRef.current = showVideoClock;
  useEffect(() => {
    if (windowsVideo && showVideoClock) refreshVideoClock();
  }, [windowsVideo, showVideoClock, refreshVideoClock]);

  const windowsAutoHeight = windowsAutoVideoHeight({
    renderedHeight: Math.min(stageSize.h, stageSize.w / videoAspect),
    pixelRatio: window.devicePixelRatio,
    minimized,
    fullscreen: isFullscreen,
    windowVisible,
    live: isLive,
  });
  const windowsAutoHeightRef = useRef(windowsAutoHeight);
  windowsAutoHeightRef.current = windowsAutoHeight;

  const updateHlsAutoLevel = useCallback(() => {
    const hls = hlsRef.current;
    if (windowsVideo && hls?.levels.length) {
      const limit = liveRef.current
        ? Math.min(windowsAutoHeightRef.current, liveRecoveryHeight.current)
        : windowsAutoHeightRef.current;
      hls.autoLevelCapping = windowsHlsAutoLevel(hls.levels, limit);
    }
  }, [windowsVideo]);

  useEffect(() => {
    if (!windowsVideo) return;
    updateHlsAutoLevel();
    shakaRef.current?.configure({
      abr: { restrictions: windowsDashAutoRestrictions(windowsAutoHeight) },
    });
  }, [windowsVideo, windowsAutoHeight, updateHlsAutoLevel]);
  const [zoomToast, setZoomToast] = useState<string | null>(null);
  const [seekRipple, setSeekRipple] = useState<{
    side: "left" | "right";
    seconds: number;
    seq: number;
  } | null>(null);

  const [decodedLiveHeight, setDecodedLiveHeight] = useState(0);
  const [qualities, setQualities] = useState<VideoQualityOption[]>([]);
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
  const [streamMode, setStreamMode] = useState<StreamBackendMode>("innertube_first");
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
        void backend.setVideoFullscreen(next, manual).catch(() => {});
        return;
      }

      if (typeof document !== "undefined") {
        const fsTarget = fsHostRef.current ?? stageRef.current;
        if (next && fsTarget && !document.fullscreenElement) {
          void fsTarget.requestFullscreen?.().catch(() => {});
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

  // When entering fullscreen on a livestream, open docked right Live Chat like real YouTube mobile
  useEffect(() => {
    if (isFullscreen && isLive) {
      setFsChatOpen(true);
    } else if (!isFullscreen) {
      setFsChatOpen(false);
    }
  }, [isFullscreen, isLive]);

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
    const isCoarse = android || window.matchMedia("(pointer: coarse)").matches;
    if (!isCoarse) return;
    const mql = window.matchMedia("(orientation: landscape)");
    const onChange = (ev: MediaQueryListEvent) => {
      if (
        minimizedRef.current ||
        document.documentElement.classList.contains("yt-in-pip") ||
        window.innerWidth < 320 ||
        window.innerHeight < 240
      ) {
        return;
      }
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
    const mql = window.matchMedia("(max-width: 760px), (max-height: 520px) and (pointer: coarse)");
    const sync = () => setIsCompactViewport(isPhoneViewport());
    sync();
    mql.addEventListener?.("change", sync);
    window.addEventListener("orientationchange", sync);
    return () => {
      mql.removeEventListener?.("change", sync);
      window.removeEventListener("orientationchange", sync);
    };
  }, []);

  // Keep Android system PiP params synced with current video playback & aspect ratio
  useEffect(() => {
    if (!nativeMedia) return;
    const pipActive =
      !error &&
      !loading &&
      hasVideoFrame &&
      nativeOwnedRef.current &&
      Boolean(video.id);
    void backend
      .setPipState(
        pipActive,
        playing,
        videoPixelSize.w || 16,
        videoPixelSize.h || 9,
        `yt:${video.id}`,
      )
      .catch(() => {});
  }, [nativeMedia, error, loading, hasVideoFrame, video.id, playing, videoPixelSize.w, videoPixelSize.h]);

  useEffect(() => {
    if (!nativeMedia) return;
    return () => {
      void backend.setPipState(false, false, 16, 9, "").catch(() => {});
    };
  }, [nativeMedia]);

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
    const hostEl = el?.parentElement;
    if (el) {
      el.classList.remove("is-swiping");
      if (animate) {
        el.classList.add("is-swipe-returning");
        el.style.transform = "";
        window.setTimeout(() => el.classList.remove("is-swipe-returning"), 260);
      } else {
        el.classList.remove("is-swipe-returning");
        el.style.transform = "";
      }
    }
    hostEl?.classList.remove("is-swiping-host");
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
      if (e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey) return;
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
            !video.isLive && !opts?.forceRefresh ? initialResumeTime ?? 0 : 0,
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
    liveQualityRef.current = null;
    liveRecoveryHeight.current = WINDOWS_LIVE_MAX_HEIGHT;
    livePausedRef.current = false;
    setIsLive(video.isLive);
    liveWindowRef.current = { start: 0, end: 0 };
    setLiveWindow(liveWindowRef.current);
    setDecodedLiveHeight(0);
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
    let inFlight = false;
    let pendingWake = false;
    const targetId = `yt:${video.id}`;

    const scheduleNext = () => {
      if (disposed) return;
      if (timer !== undefined) clearTimeout(timer);
      const nextDelay = document.hidden
        ? 4000
        : playingRef.current || bufferingRef.current
          ? 500
          : 2000;
      timer = setTimeout(() => {
        timer = undefined;
        void pollNativeState();
      }, nextDelay);
    };

    const pollNativeState = async () => {
      if (disposed) return;
      if (inFlight) {
        pendingWake = true;
        return;
      }
      if (timer !== undefined) {
        clearTimeout(timer);
        timer = undefined;
      }
      inFlight = true;
      try {
        const s = await backend.player("state");
        if (disposed) return;
        window.dispatchEvent(new CustomEvent("dmusic-native-state-sync", { detail: s }));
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
            const shouldAutoRetry =
              liveRef.current || /403|410|502|503|stream_unavailable|IO_BAD_HTTP_STATUS/i.test(s.error);
            const nowTs = Date.now();
            const retryState = nativeLiveAutoRetryRef.current;
            if (retryState.videoId !== video.id || nowTs - retryState.lastTs > 60_000) {
              retryState.videoId = video.id;
              retryState.count = 0;
            }
            if (shouldAutoRetry && retryState.count < 2 && !loadingRef.current) {
              retryState.count += 1;
              retryState.lastTs = nowTs;
              setError("");
              setBuffering(true);
              void launchNativeVideo({
                forceRefresh: true,
                show: false,
                intentEpoch: initialIntentRef.current,
              });
            } else {
              setError(
                s.error === "stream_unavailable"
                  ? "Chưa lấy được luồng video YouTube. Hãy thử lại hoặc mở trình phát YouTube."
                  : s.error,
              );
            }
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
            setVideoPixelSize((prev) =>
              prev.w === s.videoWidth! && prev.h === s.videoHeight!
                ? prev
                : { w: s.videoWidth!, h: s.videoHeight! },
            );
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
              onAutoplayNextRef.current(upNextRef.current[0]);
            }
          } else if (!s.ended) {
            nativeEndedSentRef.current = false;
          }
        }
      } catch {
        // Ignore transient state poll failures while ExoPlayer prepares
      } finally {
        inFlight = false;
        if (!disposed) {
          if (pendingWake) {
            pendingWake = false;
            void pollNativeState();
          } else {
            scheduleNext();
          }
        }
      }
    };

    const wakePoll = () => {
      if (disposed) return;
      if (inFlight) {
        pendingWake = true;
        return;
      }
      if (timer !== undefined) {
        clearTimeout(timer);
        timer = undefined;
      }
      void pollNativeState();
    };
    document.addEventListener("visibilitychange", wakePoll);
    window.addEventListener("dmusic-pip-changed", wakePoll);
    void pollNativeState();
    return () => {
      disposed = true;
      if (timer !== undefined) {
        clearTimeout(timer);
        timer = undefined;
      }
      document.removeEventListener("visibilitychange", wakePoll);
      window.removeEventListener("dmusic-pip-changed", wakePoll);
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
    const suppressed =
      document.documentElement.classList.contains("yt-suppress-native-surface") ||
      (minimized && document.documentElement.classList.contains("yt-suppress-mini-suggestions")) ||
      document.documentElement.classList.contains("yt-suppress-tv-modal");
    if (!stageEl || suppressed) {
      clearHoleCutouts();
      inlineVideoSurface.update(surfaceOwnerRef.current, { visible: false });
      return;
    }
    if (minimized) {
      // Native Android PopupWindow owns mini video, border, controls, drag, and snap at 0px drift!
      // Clear any leftover WebView hole cutouts once and send a single state descriptor (zero per-frame IPC).
      clearHoleCutouts();
      const rootStyle = getComputedStyle(document.documentElement);
      const safeTopDp = parseFloat(rootStyle.getPropertyValue("--app-safe-top") || "0") || 0;
      const safeBottomDp = parseFloat(rootStyle.getPropertyValue("--app-safe-bottom") || "0") || 0;
      inlineVideoSurface.update(surfaceOwnerRef.current, {
        visible: true,
        miniMode: true,
        miniCorner: (miniLayoutKey as "br" | "bl" | "tr" | "tl") || "br",
        safeTopDp,
        safeBottomDp,
        id: `yt:${video.id}`,
        viewportWidth: window.innerWidth,
        viewportHeight: window.innerHeight,
        zoomScale: 1,
        fillZoom: false,
      });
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
  }, [nativeMedia, video.id, isFullscreen, minimized, miniLayoutKey, isPinching, zoomScale, fillScale]);

  syncSurfaceNowRef.current = syncNativeSurfaceNow;
  if (miniSurfaceTickRef) miniSurfaceTickRef.current = syncNativeSurfaceNow;
  if (miniSurfaceReleaseRef) {
    miniSurfaceReleaseRef.current = () => {
      inlineVideoSurface.update(surfaceOwnerRef.current, { visible: false });
    };
  }

  useLayoutEffect(() => {
    syncNativeSurfaceNow();
  }, [syncNativeSurfaceNow, miniLayoutKey, hasVideoFrame, loading, error, fsChatOpen]);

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
    if (miniSurfaceAnimRef) miniSurfaceAnimRef.current = scheduleAnimationSync;

    const onScrollOrResize = () => syncNativeSurfaceNow();
    const ro = new ResizeObserver(onScrollOrResize);
    if (stageEl) ro.observe(stageEl);
    if (mainEl) ro.observe(mainEl);

    let syncingObserver = false;
    const mo = new MutationObserver((mutations) => {
      if (syncingObserver) return;
      const isDocClassChange = mutations.some((m) => m.target === document.documentElement);
      if (minimized && !isDocClassChange) return;
      syncingObserver = true;
      try {
        syncNativeSurfaceNow();
        if (!minimized && mutations.some((m) => m.target === hostEl && (m.attributeName === "class" || m.attributeName === "data-corner"))) {
          scheduleAnimationSync(280);
        }
      } finally {
        syncingObserver = false;
      }
    });
    if (hostEl && !minimized) {
      mo.observe(hostEl, { attributes: true, attributeFilter: ["style", "class", "data-corner"] });
    }
    mo.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["class"],
    });

    const onOrient = () => {
      if (minimized) syncNativeSurfaceNow();
      else scheduleAnimationSync(240);
    };
    const onPipChanged = () => {
      inlineVideoSurface.invalidate();
      inlineVideoSurface.rebind(surfaceOwnerRef.current);
      if (minimized) syncNativeSurfaceNow();
      else scheduleAnimationSync(160);
    };
    if (!minimized) {
      mainEl?.addEventListener("scroll", onScrollOrResize, { passive: true });
      hostEl?.addEventListener("transitionend", onScrollOrResize);
      stageEl?.addEventListener("transitionend", onScrollOrResize);
      scheduleAnimationSync(220);
    }
    window.addEventListener("resize", onScrollOrResize);
    window.addEventListener("orientationchange", onOrient);
    window.addEventListener("dmusic-orientation-changed", onOrient);
    window.addEventListener("dmusic-pip-changed", onPipChanged);

    return () => {
      cancelAnimationFrame(rafId);
      ro.disconnect();
      mo.disconnect();
      mainEl?.removeEventListener("scroll", onScrollOrResize);
      window.removeEventListener("resize", onScrollOrResize);
      window.removeEventListener("orientationchange", onOrient);
      window.removeEventListener("dmusic-orientation-changed", onOrient);
      window.removeEventListener("dmusic-pip-changed", onPipChanged);
      hostEl?.removeEventListener("transitionend", onScrollOrResize);
      stageEl?.removeEventListener("transitionend", onScrollOrResize);
    };
  }, [nativeMedia, minimized, isFullscreen, fsChatOpen, syncNativeSurfaceNow]);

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
    let playbackWatchdog: ReturnType<typeof setInterval> | undefined;
    const withCacheBust = (url: string) =>
      `${url}${url.includes("?") ? "&" : "?"}r=${Date.now()}`;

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
        if (recoveryResumeRef.current?.videoId === video.id && recoveryResumeRef.current.time > 0.5) {
          const target = recoveryResumeRef.current.time;
          recoveryResumeRef.current = null;
          el.currentTime = target;
        }
        void el.play().catch(() => {});
        return;
      }

      if (playback.kind === "hls") {
        const { default: Hls } = await import("hls.js");
        if (cancelled) return;
        if (Hls.isSupported()) {
          const liveConfig = {
            lowLatencyMode: false,
            liveSyncDurationCount: 3,
            liveMaxLatencyDurationCount: Infinity,
            maxLiveSyncPlaybackRate: 1,
            maxBufferLength: 24,
            maxMaxBufferLength: desktopVideo ? 36 : 48,
            backBufferLength: windowsVideo ? 6 : desktopVideo ? 15 : 30,
            capLevelToPlayerSize: !windowsVideo,
            ...(android ? {
              // Some Android decoders reject the HE-AAC rendition that appears
              // first in YouTube live masters. Prefer the compatible AAC-LC group.
              audioPreference: { audioCodec: "mp4a.40.2" },
              videoPreference: { videoCodec: "avc1", preferHDR: false },
            } : {}),
          };
          const hls = new Hls({
            maxBufferLength: 30,
            maxMaxBufferLength: desktopVideo ? 45 : 60,
            backBufferLength: windowsVideo ? 8 : desktopVideo ? 15 : 30,
            ...(desktopVideo ? { maxBufferSize: 40 * 1024 * 1024 } : {}),
            fragLoadingMaxRetry: 6,
            levelLoadingMaxRetry: 4,
            manifestLoadingMaxRetry: 4,
            fragLoadingTimeOut: 15000,
            levelLoadingTimeOut: 12000,
            manifestLoadingTimeOut: 12000,
            audioPreference: { audioCodec: "mp4a.40.2" },
            ...(windowsVideo ? { startLevel: -1 } : {}),
            ...(liveRef.current ? liveConfig : {}),
          });
          hlsRef.current = hls;
          let recoveredMedia = false;
          let retriedNetwork = false;
          let liveRetries = 0;
          let lastFailure = 0;
          let vodRetries = 0;
          let lastVodFailure = 0;
          let vodReconnecting = false;
          let lastHealthyReset = performance.now();
          let lastProgress = performance.now();
          let lastPosition = el.currentTime;
          let stuckSeekSince = 0;
          let nudgedVodLoad = false;
          let reconnecting = false;
          let pendingResumeTime: number | null =
            recoveryResumeRef.current?.videoId === video.id
              ? recoveryResumeRef.current.time
              : null;
          if (pendingResumeTime !== null) recoveryResumeRef.current = null;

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
            if (liveRetryTimer) clearTimeout(liveRetryTimer);
            const delay = Math.min(8_000, 1_000 * 2 ** liveRetries++);
            liveRetryTimer = setTimeout(async () => {
              liveRetryTimer = undefined;
              try {
                const fresh = await backend.videoPlayback(video.id, true, true);
                if (cancelled) return;
                if (fresh.kind !== "hls") throw new Error("Live HLS unavailable");
                setError("");
                reconnecting = false;
                hls.loadSource(withCacheBust(fresh.url));
                hls.startLoad(-1);
                lastProgress = performance.now();
                stuckSeekSince = 0;
              } catch {
                if (!cancelled) {
                  reconnecting = false;
                  recoverLive();
                }
              }
            }, delay);
          };

          const recoverVod = () => {
            if (cancelled || vodReconnecting || liveRef.current) return;
            const now = performance.now();
            if (now - lastVodFailure > 60_000) vodRetries = 0;
            lastVodFailure = now;
            if (vodRetries >= 2) {
              setBuffering(false);
              setError("Luồng video bị gián đoạn khi phát hoặc tua.");
              return;
            }
            vodReconnecting = true;
            vodRetries += 1;
            const resumeAt = Math.max(0, el.currentTime || currentTimeRef.current || 0);
            setBuffering(true);
            hls.stopLoad();
            void backend
              .videoPlayback(video.id, false, true)
              .then((fresh) => {
                if (cancelled) return;
                if (fresh.kind !== "hls") {
                  recoveryResumeRef.current = { videoId: video.id, time: resumeAt };
                  setPlayback(fresh);
                  return;
                }
                pendingResumeTime = resumeAt;
                setError("");
                vodReconnecting = false;
                nudgedVodLoad = false;
                hls.loadSource(withCacheBust(fresh.url));
                hls.startLoad(resumeAt);
                lastProgress = performance.now();
              })
              .catch(() => {
                if (!cancelled) {
                  vodReconnecting = false;
                  setBuffering(false);
                  setError("Luồng video bị gián đoạn khi phát hoặc tua.");
                }
              });
          };

          const syncQualities = () => {
            if (windowsVideo && liveRef.current && hls.levels.length &&
                hls.levels.every(level => level.height > WINDOWS_LIVE_MAX_HEIGHT)) {
              // Level zero is still selectable by hls.js even with an ABR cap.
              hls.config.autoStartLoad = false;
              hls.stopLoad();
              setQualities([]);
              setBuffering(false);
              setError("Livestream không có luồng phù hợp từ 1440p trở xuống.");
              return false;
            }
            const options = videoQualityOptions(hls.levels.map((level, id) => ({
              id, height: level.height, frameRate: level.frameRate,
              videoCodec: level.videoCodec, bandwidth: level.bitrate || 0,
            })), windowsVideo);
            if (windowsVideo && liveRef.current) {
              // Late live detection and a refreshed playlist can change level IDs.
              const allowed = options.filter(q => q.height <= WINDOWS_LIVE_MAX_HEIGHT);
              setQualities(allowed);
              const manual = liveQualityRef.current;
              if (manual) {
                const match = allowed.find(q => q.height === manual.height &&
                  q.frameRate === manual.frameRate && q.codec === manual.codec);
                liveQualityRef.current = match ?? null;
                setSelectedQuality(match?.id ?? "auto");
                if (hls.manualLevel !== (match?.id ?? -1)) hls.loadLevel = match?.id ?? -1;
              }
            } else setQualities(options);
            return true;
          };

          hls.on(Hls.Events.LEVEL_LOADED, (_ev, { details }) => {
            if (cancelled) return;
            if (details.live && !liveRef.current) {
              liveRef.current = true;
              if (windowsVideo && el.videoHeight <= WINDOWS_LIVE_MAX_HEIGHT) setDecodedLiveHeight(el.videoHeight);
              startWatchdog();
              setIsLive(true);
              Object.assign(hls.config, liveConfig);
              if (windowsVideo) {
                updateHlsAutoLevel();
                if (!syncQualities()) return;
                if (hls.levels[hls.loadLevel]?.height > WINDOWS_LIVE_MAX_HEIGHT) {
                  hls.currentLevel = -1;
                  setSelectedQuality("auto");
                }
              }
            }
            if (details.live) {
              const start = details.fragments[0]?.start ?? 0;
              liveWindowRef.current = { start, end: details.edge };
              if (showVideoClockRef.current && isPageVisible()) setLiveWindow(liveWindowRef.current);
            }
          });
          hls.on(Hls.Events.FRAG_BUFFERED, () => {
            if (cancelled) return;
            const now = performance.now();
            if (now - lastHealthyReset > 15_000) {
              recoveredMedia = false;
              retriedNetwork = false;
              lastHealthyReset = now;
            }
            if (liveRef.current) {
              reconnecting = false;
              if (el.readyState >= 3) setError("");
            } else {
              vodReconnecting = false;
              nudgedVodLoad = false;
              if (el.readyState >= 3) setError("");
            }
          });
          const checkLiveProgress = () => {
            if (cancelled || !liveRef.current) return;
            const now = performance.now();
            if (Math.abs(el.currentTime - lastPosition) > 0.1) {
              lastProgress = now;
              lastPosition = el.currentTime;
              stuckSeekSince = 0;
            } else if (el.seeking) {
              if (stuckSeekSince === 0) {
                stuckSeekSince = now;
              } else if (now - stuckSeekSince > 12_000) {
                stuckSeekSince = 0;
                hls.startLoad(-1);
                recoverLive();
              }
            } else if (el.paused && livePausedRef.current) {
              lastProgress = now;
              lastPosition = el.currentTime;
              stuckSeekSince = 0;
            } else if (now - lastProgress > 15_000) {
              if (el.paused && !livePausedRef.current && el.readyState >= 3) {
                lastProgress = now;
                void el.play().catch(() => {});
              } else {
                recoverLive();
              }
            }
          };
          const checkVodProgress = () => {
            if (cancelled || liveRef.current) return;
            if (el.paused || el.ended || !playAllowedRef.current) {
              lastProgress = performance.now();
              lastPosition = el.currentTime;
              nudgedVodLoad = false;
              return;
            }
            const now = performance.now();
            if (Math.abs(el.currentTime - lastPosition) > 0.1) {
              lastProgress = now;
              lastPosition = el.currentTime;
              nudgedVodLoad = false;
              return;
            }
            if (el.readyState >= 3 && !el.seeking) return;
            const stalledMs = now - lastProgress;
            if (stalledMs > 22_000) {
              recoverVod();
            } else if (stalledMs > 12_000 && !nudgedVodLoad) {
              nudgedVodLoad = true;
              hls.startLoad(el.currentTime);
            }
          };
          // One owner for lastProgress. The VOD timer used to reset the live
          // stall clock every four seconds, preventing automatic recovery.
          function startWatchdog() {
            clearInterval(playbackWatchdog);
            playbackWatchdog = liveRef.current
              ? setInterval(checkLiveProgress, 3_000)
              : setInterval(checkVodProgress, 4_000);
          }
          startWatchdog();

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
          if (windowsVideo) hls.on(Hls.Events.LEVEL_SWITCHING, () => {
            // hls.js may release a manual level during a nonfatal retry.
            if (!cancelled && liveRef.current && hls.autoLevelEnabled && liveQualityRef.current) {
              liveQualityRef.current = null;
              setSelectedQuality("auto");
            }
          });
          if (windowsVideo) hls.on(Hls.Events.LEVELS_UPDATED, () => {
            if (cancelled) return;
            updateHlsAutoLevel();
            syncQualities();
          });
          hls.on(Hls.Events.MANIFEST_PARSED, (_ev, data) => {
            if (cancelled) return;
            updateHlsAutoLevel();
            if (android && liveRef.current) {
              const compatible = data.levels
                .map((level, id) => ({ level, id }))
                .filter(({ level }) => level.audioCodec === "mp4a.40.2"
                  && level.videoCodec?.startsWith("avc1") && level.height <= 480)
                .sort((a, b) => b.level.height - a.level.height);
              if (compatible.length) hls.startLevel = compatible[0].id;
            }
            if (!syncQualities()) return;
            syncHlsAudioTracks();
            el.playbackRate = speedRef.current;
            if (pendingResumeTime !== null && pendingResumeTime > 0.5 && !liveRef.current) {
              const target = pendingResumeTime;
              pendingResumeTime = null;
              el.currentTime = target;
            }
            if ((!liveRef.current && playAllowedRef.current) || (liveRef.current && !livePausedRef.current)) {
              void el.play().catch(() => {});
            }
          });

          hls.on(Hls.Events.ERROR, (_ev, data) => {
            if (cancelled || !data.fatal) return;
            if (liveRef.current) {
              if (windowsVideo && (data.type === Hls.ErrorTypes.MEDIA_ERROR ||
                  data.type === Hls.ErrorTypes.NETWORK_ERROR)) {
                const failed = hls.levels[hls.loadLevel] ?? hls.levels[hls.currentLevel];
                if (failed?.height > 1080 && hls.levels.some(l => l.height > 0 && l.height <= 1080)) {
                  liveRecoveryHeight.current = 1080;
                  liveQualityRef.current = null;
                  setSelectedQuality("auto");
                  updateHlsAutoLevel();
                  hls.loadLevel = -1;
                }
              }
              if (data.type === Hls.ErrorTypes.MEDIA_ERROR && !recoveredMedia) {
                recoveredMedia = true;
                hls.recoverMediaError();
              } else {
                recoverLive();
              }
              return;
            }
            if (data.type === Hls.ErrorTypes.NETWORK_ERROR) {
              if (!retriedNetwork) {
                retriedNetwork = true;
                hls.startLoad();
                return;
              }
              recoverVod();
              return;
            }
            if (data.type === Hls.ErrorTypes.MEDIA_ERROR && !recoveredMedia) {
              recoveredMedia = true;
              hls.recoverMediaError();
              return;
            }
            recoverVod();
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
      let shakaRetries = 0;
      let lastShakaFailure = 0;
      let shakaRecovering = false;
      let shakaLastPos = el.currentTime;
      let shakaLastProgress = performance.now();

      const recoverShaka = () => {
        if (cancelled || shakaRecovering) return;
        const now = performance.now();
        if (now - lastShakaFailure > 60_000) shakaRetries = 0;
        lastShakaFailure = now;
        if (shakaRetries >= 2) {
          setBuffering(false);
          setError("Luồng video bị gián đoạn khi phát hoặc tua.");
          return;
        }
        shakaRecovering = true;
        shakaRetries += 1;
        const resumeAt = Math.max(0, el.currentTime || currentTimeRef.current || 0);
        setBuffering(true);
        void backend
          .videoPlayback(video.id, liveRef.current, true)
          .then(async (fresh) => {
            if (cancelled) return;
            if (fresh.kind !== "dash") {
              recoveryResumeRef.current = { videoId: video.id, time: resumeAt };
              setPlayback(fresh);
              return;
            }
            await player.load(withCacheBust(fresh.url), resumeAt > 0.5 ? resumeAt : undefined);
            if (cancelled) return;
            shakaRecovering = false;
            shakaLastProgress = performance.now();
            setError("");
            if (playAllowedRef.current) void el.play().catch(() => {});
          })
          .catch(() => {
            if (!cancelled) {
              shakaRecovering = false;
              setBuffering(false);
              setError("Luồng video bị gián đoạn khi phát hoặc tua.");
            }
          });
      };

      player.addEventListener("error", (event: unknown) => {
        const detail = (event as { detail?: { severity?: number } })?.detail;
        if (!cancelled && detail?.severity === 2) {
          recoverShaka();
        }
      });

      playbackWatchdog = setInterval(() => {
        if (cancelled || el.paused || el.ended || !playAllowedRef.current) {
          shakaLastProgress = performance.now();
          shakaLastPos = el.currentTime;
          return;
        }
        const now = performance.now();
        if (Math.abs(el.currentTime - shakaLastPos) > 0.1) {
          shakaLastProgress = now;
          shakaLastPos = el.currentTime;
          return;
        }
        if (el.readyState >= 3 && !el.seeking) return;
        if (now - shakaLastProgress > 15_000) {
          recoverShaka();
        }
      }, 4_000);

      player.configure({
        ...(windowsVideo && liveRef.current ? { restrictions: { maxHeight: WINDOWS_LIVE_MAX_HEIGHT } } : {}),
        streaming: {
          bufferingGoal: desktopVideo ? 20 : 24,
          rebufferingGoal: 1.5,
          bufferBehind: windowsVideo ? 8 : desktopVideo ? 15 : 30,
          ...(windowsVideo ? { dontChooseCodecs: true } : {}),
          lowLatencyMode: false,
          retryParameters: {
            maxAttempts: 4,
            baseDelay: 350,
            backoffFactor: 1.8,
            fuzzFactor: 0.3,
            timeout: 15000,
          },
        },
        abr: {
          enabled: true,
          ...(windowsVideo ? {
            restrictions: windowsDashAutoRestrictions(windowsAutoHeightRef.current),
          } : {}),
        },
      });

      const shakaStart =
        recoveryResumeRef.current?.videoId === video.id
          ? recoveryResumeRef.current.time
          : undefined;
      if (shakaStart !== undefined) recoveryResumeRef.current = null;
      await player.load(playback.url, shakaStart && shakaStart > 0.5 ? shakaStart : undefined);
      if (cancelled) return;

      el.playbackRate = speedRef.current;

      setQualities(videoQualityOptions(player.getVariantTracks(), windowsVideo));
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
      clearInterval(playbackWatchdog);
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
      if (windowsVideo && liveRef.current) {
        const manual = qualities.find(q => q.id === Number(val));
        if (val !== "auto" && (!manual || manual.height > WINDOWS_LIVE_MAX_HEIGHT)) return;
        liveQualityRef.current = manual ?? null;
        liveRecoveryHeight.current = WINDOWS_LIVE_MAX_HEIGHT;
        updateHlsAutoLevel();
      }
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
      if (windowsVideo) {
        const target = windowsDashAutoTrack(player.getVariantTracks(), windowsAutoHeightRef.current);
        // Let the lighter track start after two seconds of the existing buffer.
        if (target) player.selectVariantTrack(target, true, 2);
      }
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
      const liveWindow = liveWindowRef.current;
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
    next: () => { const next = upNextRef.current[0]; if (next) onAutoplayNextRef.current(next); },
    restore: () => onExpandRef.current(),
    syncNativePlaying: (isPlaying: boolean) => {
      playAllowedRef.current = isPlaying;
      if (liveRef.current) livePausedRef.current = !isPlaying;
      setPlaying(isPlaying);
      setControlsVisible(true);
    },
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
    const clamped = rawDy <= 110 ? Math.max(0, rawDy) : 110 + (rawDy - 110) * 0.22;
    const capped = Math.min(148, clamped);
    const scale = Math.max(0.88, 1 - capped / 1150);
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

  // Non-passive native touch listeners prevent WebView scroll/pull-to-refresh
  // jitter and guarantee swipe transform resets even if Android cancels touch.
  useEffect(() => {
    const el = stageRef.current;
    if (!el) return;
    const hostEl = el.parentElement;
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
        if (dy > 8 && Math.abs(dy) > Math.abs(dx) * 1.2) {
          swipeRef.current.dragging = true;
          swipeRef.current.lastY = touch.clientY;
          swipeRef.current.lastTs = performance.now();
          swipeRef.current.velY = 0;
          el.classList.remove("is-swipe-returning");
          el.classList.add("is-swiping");
          hostEl?.classList.add("is-swiping-host");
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
    const onNativeTouchCancel = () => resetSwipeVisual(true);
    const onVisibility = () => {
      if (document.hidden) resetSwipeVisual(false);
    };
    el.addEventListener("touchmove", onNativeTouchMove, { passive: false });
    el.addEventListener("touchcancel", onNativeTouchCancel, { passive: true });
    window.addEventListener("blur", onVisibility);
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      el.removeEventListener("touchmove", onNativeTouchMove);
      el.removeEventListener("touchcancel", onNativeTouchCancel);
      window.removeEventListener("blur", onVisibility);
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
    const now = Date.now();
    if (!android && !isCompactViewport) {
      if (lastTapRef.current.ts > 0 && now - lastTapRef.current.ts < 250) {
        if (tapTimerRef.current) {
          window.clearTimeout(tapTimerRef.current);
          tapTimerRef.current = null;
        }
        lastTapRef.current = { ts: 0, side: "center" };
        applyFullscreen(!isFullscreen, true);
        return;
      }
      lastTapRef.current = { ts: now, side: "center" };
      if (tapTimerRef.current) window.clearTimeout(tapTimerRef.current);
      tapTimerRef.current = window.setTimeout(() => {
        tapTimerRef.current = null;
        lastTapRef.current = { ts: 0, side: "center" };
        togglePlayPause();
        scheduleHideControls();
      }, 210);
      return;
    }
    const rect = e.currentTarget.getBoundingClientRect();
    const relX = (e.clientX - rect.left) / Math.max(1, rect.width);
    const side: "left" | "center" | "right" =
      relX < 0.36 ? "left" : relX > 0.64 ? "right" : "center";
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
  const sheetRef = useRef<HTMLDivElement | null>(null);
  const prevFocusRef = useRef<HTMLElement | null>(null);
  useEffect(() => {
    if (!useSettingsBottomSheet || !menuOpen) return;
    prevFocusRef.current = document.activeElement as HTMLElement | null;
    const sheet = sheetRef.current;
    const focusables = () =>
      Array.from(
        sheet?.querySelectorAll<HTMLElement>(
          'button:not([disabled]), select:not([disabled]), input:not([disabled]), [tabindex]:not([tabindex="-1"])',
        ) ?? [],
      );
    const list = focusables();
    list[0]?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        setMenuOpen(false);
        return;
      }
      if (e.key !== "Tab") return;
      const items = focusables();
      if (!items.length) return;
      const first = items[0];
      const last = items[items.length - 1];
      if (e.shiftKey && document.activeElement === first) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault();
        first.focus();
      }
    };
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("keydown", onKey);
      prevFocusRef.current?.focus?.();
    };
  }, [useSettingsBottomSheet, menuOpen]);
  const settingsMenuNode = menuOpen ? (
              <div
                ref={useSettingsBottomSheet ? sheetRef : undefined}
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
                      <option value="auto">{windowsVideo ? "Tự động (tiết kiệm GPU)" : "Tự động"}</option>
                      {qualities.map((q) => (
                        <option key={q.id} value={q.id}>
                          {q.height}p{q.frameRate ? ` · ${q.frameRate} FPS` : ""}{q.codec ? ` · ${q.codec}` : ""}
                        </option>
                      ))}
                    </select>
                  </label>
                )}
                {windowsVideo && isLive && qualities.length > 0 && (
                  <small>
                    {decodedLiveHeight > 0 && `Đang phát ${decodedLiveHeight}p · `}
                    {hlsRef.current ? "HLS" : "Nguồn phát"} tối đa {qualities[0].height}p
                  </small>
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
                      <option value="innertube_first">Mặc định (InnerTube)</option>
                      <option value="auto">Tự động (yt-dlp)</option>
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
    <div
      ref={fsHostRef}
      className={`yt-player-wrap ${minimized ? "is-minimized" : ""} ${isFullscreen && isLive && fsChatOpen ? "has-fs-chat" : ""}`}
    >
      <div
        ref={stageRef}
        className={`yt-player-stage ${isFullscreen ? "is-fullscreen" : ""} ${isFullscreen && isLive && fsChatOpen ? "has-fs-chat" : ""} ${minimized ? "is-minimized" : ""} ${controlsVisible || menuOpen || moreOpen || error ? "controls-shown" : ""}`}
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
            style={{
              transform: windowsVideo && zoomScale === 1 ? undefined : `scale(${zoomScale})`,
              willChange: windowsVideo && !isPinching ? "auto" : undefined,
            }}
            playsInline
            poster={video.thumbnail}
            onResize={windowsVideo ? (e) => {
              // Some single-rendition HLS playlists omit RESOLUTION entirely.
              const media = e.currentTarget;
              if (!liveRef.current) return;
              if (media.videoHeight <= WINDOWS_LIVE_MAX_HEIGHT) {
                setDecodedLiveHeight(media.videoHeight);
                return;
              }
              const hls = hlsRef.current;
              const level = hls?.currentLevel ?? -1;
              if (hls && level >= 0 && hls.levels.some((l, i) =>
                i !== level && l.height > 0 && l.height <= WINDOWS_LIVE_MAX_HEIGHT)) {
                liveQualityRef.current = null;
                setSelectedQuality("auto");
                hls.removeLevel(level);
                hls.currentLevel = -1;
              } else {
                hls?.stopLoad();
                media.pause();
                setError("Livestream không có luồng phù hợp từ 1440p trở xuống.");
              }
            } : undefined}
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
              if (
                initialResumeTime &&
                initialResumeTime > 2 &&
                !liveRef.current &&
                resumeAppliedRef.current !== `${tabId ?? ""}:${video.id}:${initialResumeTime}`
              ) {
                resumeAppliedRef.current = `${tabId ?? ""}:${video.id}:${initialResumeTime}`;
                el.currentTime = Math.min(el.duration || initialResumeTime, initialResumeTime);
              }
            }}
            onDurationChange={(e) => {
              const d = e.currentTarget.duration;
              if ((!windowsVideo || !liveRef.current) && Number.isFinite(d) && d > 0) setDuration(d);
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
              if (!showVideoClock || !isPageVisible()) return;
              const el = e.currentTarget;
              if (el.buffered.length > 0) {
                setBufferedEnd(el.buffered.end(el.buffered.length - 1));
              }
            }}
            onEnded={() => {
              setPlaying(false);
              setControlsVisible(true);
              if (autoplayRef.current && upNextRef.current.length > 0) {
                onAutoplayNextRef.current(upNextRef.current[0]);
              }
            }}
            onTimeUpdate={(e) => {
              const el = e.currentTarget;
              const t = el.currentTime;
              const { start, end } = liveWindowRef.current;
              if (liveRef.current && end > start) {
                youtubeTimeStore.setTime(
                  Math.max(0, t - start),
                  end - start,
                );
              } else {
                youtubeTimeStore.setTime(t, Number.isFinite(el.duration) ? el.duration : 0);
              }
              currentTimeRef.current = t;
              if (showVideoClock && isPageVisible()) {
                setCurrentTime(t);
                if (el.buffered.length > 0) {
                  setBufferedEnd(el.buffered.end(el.buffered.length - 1));
                }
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

        {/* Stream Tube Desktop Controls Bar (non-fullscreen, non-mobile) */}
        {!error && !minimized && !android && !isCompactViewport && !isFullscreen && (
          <div
            className={`yt-st-desk-overlay ${controlsVisible || menuOpen ? "is-visible" : ""}`}
          >
            <div className="yt-st-desk-scrim" />
            {(buffering || loading) && (
              <div className="yt-st-desk-center-spinner" aria-hidden="true">
                <span className="yt-spinner" />
              </div>
            )}
            <div className="yt-st-desk-bottom">
              {/* Scrubber */}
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
                {scrubTime !== null && (
                  <div
                    className="yt-scrub-tooltip-wrap"
                    style={{
                      left: `${
                        totalDur > 0
                          ? Math.max(0, Math.min(100, ((scrubTime - timelineStart) / totalDur) * 100))
                          : playedPct
                      }%`,
                    }}
                  >
                    <span className="yt-scrub-tooltip tabular-nums">
                      {formatYtTime(scrubTime)}
                    </span>
                  </div>
                )}
                <div className="yt-scrubber-track">
                  <div className="yt-scrubber-buffered" style={{ width: `${bufferedPct}%` }} />
                  <div className="yt-scrubber-played" style={{ width: `${playedPct}%` }} />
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
                  {!isLive &&
                    totalDur > 0 &&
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
                  <span className="yt-scrubber-thumb" style={{ left: `${playedPct}%` }} />
                </div>
              </div>

              <div className="yt-st-desk-row">
                <div className="yt-st-desk-left">
                  <button
                    type="button"
                    className="yt-st-desk-btn yt-ctrl-interactive"
                    aria-label={playing ? "Tạm dừng" : "Phát"}
                    onClick={togglePlayPause}
                  >
                    {playing ? (
                      <Pause size={18} fill="currentColor" />
                    ) : (
                      <Play size={18} fill="currentColor" />
                    )}
                  </button>
                  <button
                    type="button"
                    className="yt-st-desk-btn yt-ctrl-interactive"
                    aria-label="Video tiếp theo"
                    disabled={upNext.length === 0}
                    onClick={() => {
                      if (upNext.length > 0) onSelectVideo(upNext[0]);
                    }}
                  >
                    <SkipForward size={17} fill="currentColor" />
                  </button>
                  <div
                    className="yt-st-desk-vol yt-ctrl-interactive"
                    onClick={(e) => e.stopPropagation()}
                  >
                    <button
                      type="button"
                      className="yt-st-desk-btn"
                      aria-label={muted || volume === 0 ? "Bật tiếng" : "Tắt tiếng"}
                      onClick={() => {
                        const next = !mutedRef.current;
                        mutedRef.current = next;
                        let targetVol = volumeRef.current;
                        if (!next && targetVol === 0) {
                          targetVol = lastVolumeRef.current > 0 ? lastVolumeRef.current : 0.8;
                          volumeRef.current = targetVol;
                          setVolume(targetVol);
                        }
                        setMuted(next);
                        if (videoRef.current) {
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
                        if (videoRef.current) {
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
                  {isLive ? (
                    <button
                      type="button"
                      className="yt-st-desk-live-btn yt-ctrl-interactive"
                      aria-label="Về thời điểm trực tiếp"
                      onClick={() => {
                        livePausedRef.current = false;
                        seekTo(hlsRef.current?.liveSyncPosition ?? liveWindow.end - 12);
                        void videoRef.current?.play().catch(() => {});
                      }}
                    >
                      <i aria-hidden="true" /> TRỰC TIẾP
                    </button>
                  ) : (
                    <span className="yt-st-desk-time tabular-nums">
                      {formatYtTime(displayTime)} / {formatYtTime(totalDur)}
                    </span>
                  )}
                  {activeChapter && (
                    <button
                      type="button"
                      className="yt-st-desk-chapter yt-ctrl-interactive"
                      onClick={() => setMenuOpen(true)}
                    >
                      <span>• {activeChapter.name}</span>
                      <ChevronRight size={13} />
                    </button>
                  )}
                </div>

                <div className="yt-st-desk-right">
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
                  <button
                    type="button"
                    className={`yt-st-desk-btn yt-cc-btn yt-ctrl-interactive ${captionsOn ? "is-active" : ""}`}
                    aria-label="Phụ đề"
                    onClick={toggleCaptions}
                  >
                    <Subtitles size={18} />
                  </button>
                  <button
                    type="button"
                    className="yt-st-desk-btn yt-ctrl-interactive"
                    aria-label="Cài đặt trình phát"
                    onClick={() => {
                      setMoreOpen(false);
                      setMenuOpen((v) => !v);
                    }}
                  >
                    <Settings size={18} />
                  </button>
                  <button
                    type="button"
                    className="yt-st-desk-btn yt-ctrl-interactive"
                    aria-label="Thu nhỏ trình phát"
                    title="Thu nhỏ (I)"
                    onClick={() => onMinimizeRef.current()}
                  >
                    <PictureInPicture2 size={18} />
                  </button>
                  {onToggleTheater && (
                    <button
                      type="button"
                      className={`yt-st-desk-btn yt-ctrl-interactive ${theaterMode ? "is-active" : ""}`}
                      aria-label={theaterMode ? "Thoát chế độ rạp hát" : "Chế độ rạp hát"}
                      title="Chế độ rạp hát"
                      onClick={onToggleTheater}
                    >
                      <RectangleHorizontal size={19} />
                    </button>
                  )}
                  <button
                    type="button"
                    className="yt-st-desk-btn yt-ctrl-interactive"
                    aria-label="Toàn màn hình"
                    onClick={() => applyFullscreen(true, true)}
                  >
                    <Maximize2 size={17} />
                  </button>
                </div>
              </div>
            </div>
            {settingsMenuNode}
          </div>
        )}

        {/* Real YouTube Mobile / Fullscreen Overlay */}
        {!error && !minimized && (android || isCompactViewport || isFullscreen) && (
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

                {isFullscreen && isLive && (
                  <button
                    type="button"
                    className={`yt-ov-icon-btn yt-ctrl-interactive ${fsChatOpen ? "is-active" : ""}`}
                    aria-label={fsChatOpen ? "Ẩn trò chuyện trực tiếp" : "Hiện trò chuyện trực tiếp"}
                    onClick={() => setFsChatOpen((v) => !v)}
                  >
                    <MessageSquare size={20} />
                  </button>
                )}

                {nativeMedia && (
                  <button
                    type="button"
                    className="yt-ov-icon-btn yt-ctrl-interactive"
                    aria-label="Thu nhỏ ra ngoài ứng dụng"
                    title="Hình trong hình"
                    onClick={() => {
                      if (loadingRef.current || !nativeOwnedRef.current || !hasVideoFrame) {
                        onNotifyRef.current("Đang tải video, vui lòng chờ giây lát rồi thử PiP.");
                        return;
                      }
                      void backend.enterPip().then((entered) => {
                        if (!entered) {
                          onNotifyRef.current("Chưa thể mở cửa sổ nổi PiP lúc này.");
                        }
                      }).catch(() => {
                        onNotifyRef.current("Không thể mở cửa sổ nổi lúc này.");
                      });
                    }}
                  >
                    <PictureInPicture2 size={20} />
                  </button>
                )}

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
      {isFullscreen && isLive && fsChatOpen && !minimized && (
        <div
          className="yt-fs-chat-dock"
          onClick={(e) => e.stopPropagation()}
        >
          <YouTubeLiveChat
            key={video.id}
            videoId={video.id}
            channelId={channelId}
            isLive={isLive}
            viewerCount={viewerCount}
            canSend={tvConnected}
            variant="fs-side"
            draftValue={chatDraft}
            onDraftChange={onChatDraftChange}
            sendingExternal={chatSending}
            onSendMessage={onChatSend}
            onClose={() => setFsChatOpen(false)}
            onSignIn={() => {
              applyFullscreen(false, true);
              onSignIn?.();
            }}
            onNotify={onNotify}
          />
        </div>
      )}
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
