import type { YtSearchKind, YtVideo } from "./backend";

export type YtSection = "home" | "subscriptions" | "history";

export type YtTabRoute =
  | { kind: "section"; section: YtSection; category?: string }
  | { kind: "search"; query: string; searchKind: YtSearchKind }
  | { kind: "channel"; channelId: string; channelName?: string }
  | { kind: "watch"; video: YtVideo };

export type YouTubeBrowserTab = {
  id: string;
  route: YtTabRoute;
  backStack: YtTabRoute[];
  forwardStack: YtTabRoute[];
  backScrolls?: number[];
  forwardScrolls?: number[];
  title: string;
  isLive?: boolean;
  scrollTop: number;
  resumeTime?: number;
};

export type YouTubeTabsState = {
  tabs: YouTubeBrowserTab[];
  activeTabId: string;
  playingTabId: string | null;
  playingVideo: YtVideo | null;
  videoPositions: Record<string, number>;
};

export const MAX_YT_TABS = 12;

let tabCounter = 0;

function nextTabId(): string {
  tabCounter += 1;
  return `yt-tab-${Date.now().toString(36)}-${tabCounter}`;
}

export function tabLabelForRoute(route: YtTabRoute): string {
  switch (route.kind) {
    case "section":
      if (route.section === "subscriptions") return "Kênh đăng ký";
      if (route.section === "history") return "Lịch sử";
      return "Trang chủ";
    case "search":
      return route.query.trim() || "Tìm kiếm";
    case "channel":
      return route.channelName?.trim() || "Kênh YouTube";
    case "watch":
      return route.video.title.trim() || "YouTube";
  }
}

export function isSameRoute(a: YtTabRoute, b: YtTabRoute): boolean {
  if (a.kind !== b.kind) return false;
  switch (a.kind) {
    case "section":
      return (
        b.kind === "section" &&
        a.section === b.section &&
        (a.category ?? "all") === (b.category ?? "all")
      );
    case "search":
      return (
        b.kind === "search" &&
        a.query.trim() === b.query.trim() &&
        a.searchKind === b.searchKind
      );
    case "channel":
      return b.kind === "channel" && a.channelId === b.channelId;
    case "watch":
      return b.kind === "watch" && a.video.id === b.video.id;
  }
}

export function createTab(
  route: YtTabRoute = { kind: "section", section: "home", category: "all" },
  id = nextTabId(),
): YouTubeBrowserTab {
  return {
    id,
    route,
    backStack: [],
    forwardStack: [],
    title: tabLabelForRoute(route),
    isLive: route.kind === "watch" ? Boolean(route.video.isLive) : undefined,
    scrollTop: 0,
  };
}

export function createInitialTabsState(
  initialTabId = "yt-tab-home",
): YouTubeTabsState {
  const home = createTab(
    { kind: "section", section: "home", category: "all" },
    initialTabId,
  );
  return {
    tabs: [home],
    activeTabId: home.id,
    playingTabId: null,
    playingVideo: null,
    videoPositions: {},
  };
}

export function tryAddTab(
  state: YouTubeTabsState,
  route: YtTabRoute = { kind: "section", section: "home", category: "all" },
  activate = true,
  customId?: string,
): { state: YouTubeTabsState; added: boolean } {
  if (state.tabs.length >= MAX_YT_TABS) {
    return { state, added: false };
  }
  const tab = createTab(route, customId);
  return {
    state: {
      ...state,
      tabs: [...state.tabs, tab],
      activeTabId: activate ? tab.id : state.activeTabId,
    },
    added: true,
  };
}

export function addTab(
  state: YouTubeTabsState,
  route: YtTabRoute = { kind: "section", section: "home", category: "all" },
  activate = true,
  customId?: string,
): YouTubeTabsState {
  const res = tryAddTab(state, route, activate, customId);
  if (res.added || !activate) return res.state;
  return navigateActiveTab(state, route);
}

export function selectTab(
  state: YouTubeTabsState,
  tabId: string,
): YouTubeTabsState {
  if (state.activeTabId === tabId) return state;
  if (!state.tabs.some((t) => t.id === tabId)) return state;
  return {
    ...state,
    activeTabId: tabId,
  };
}

export function closeTab(
  state: YouTubeTabsState,
  tabId: string,
): { state: YouTubeTabsState; closedPlayingTab: boolean } {
  const idx = state.tabs.findIndex((t) => t.id === tabId);
  if (idx < 0) return { state, closedPlayingTab: false };
  const closedPlayingTab = state.playingTabId === tabId;

  if (state.tabs.length === 1) {
    const fresh = createTab({ kind: "section", section: "home", category: "all" });
    return {
      state: {
        tabs: [fresh],
        activeTabId: fresh.id,
        playingTabId: null,
        playingVideo: closedPlayingTab ? null : state.playingVideo,
        videoPositions: state.videoPositions,
      },
      closedPlayingTab,
    };
  }

  const remaining = state.tabs.filter((t) => t.id !== tabId);
  const nextActive =
    state.activeTabId === tabId
      ? remaining[Math.min(idx, remaining.length - 1)].id
      : state.activeTabId;

  return {
    state: {
      tabs: remaining,
      activeTabId: nextActive,
      playingTabId: closedPlayingTab ? null : state.playingTabId,
      playingVideo: closedPlayingTab ? null : state.playingVideo,
      videoPositions: state.videoPositions,
    },
    closedPlayingTab,
  };
}

export function navigateActiveTab(
  state: YouTubeTabsState,
  route: YtTabRoute,
  opts?: { replace?: boolean; preserveScroll?: number; fromScroll?: number },
): YouTubeTabsState {
  const tabs = state.tabs.map((tab) => {
    if (tab.id !== state.activeTabId) return tab;
    if (!opts?.replace && isSameRoute(tab.route, route)) {
      if (route.kind === "watch") {
        return {
          ...tab,
          route,
          title: tabLabelForRoute(route),
          isLive: Boolean(route.video.isLive),
        };
      }
      return tab;
    }
    const nextBack = opts?.replace
      ? tab.backStack
      : [...tab.backStack.slice(-24), { ...tab.route }];
    const prevBackScrolls = tab.backScrolls ?? tab.backStack.map(() => 0);
    const nextBackScrolls = opts?.replace
      ? prevBackScrolls
      : [...prevBackScrolls.slice(-24), Math.max(0, Math.round(opts?.fromScroll ?? tab.scrollTop ?? 0))];
    return {
      ...tab,
      route,
      backStack: nextBack,
      forwardStack: opts?.replace ? tab.forwardStack : [],
      backScrolls: nextBackScrolls,
      forwardScrolls: opts?.replace ? tab.forwardScrolls : [],
      title: tabLabelForRoute(route),
      isLive: route.kind === "watch" ? Boolean(route.video.isLive) : undefined,
      scrollTop: opts?.preserveScroll ?? 0,
      resumeTime:
        route.kind === "watch"
          ? state.videoPositions[route.video.id]
          : undefined,
    };
  });
  // Decouple playback session from active route: navigating the playing tab away keeps playingVideo alive!
  const nextPlayingTabId =
    state.playingTabId === state.activeTabId && route.kind !== "watch"
      ? null
      : state.playingTabId;
  return {
    ...state,
    tabs,
    playingTabId: nextPlayingTabId,
  };
}

export function goBackInActiveTab(
  state: YouTubeTabsState,
  currentScroll?: number,
): YouTubeTabsState {
  const active = state.tabs.find((t) => t.id === state.activeTabId);
  if (!active || active.backStack.length === 0) return state;
  const prev = active.backStack[active.backStack.length - 1];
  const prevBackScrolls = active.backScrolls ?? active.backStack.map(() => 0);
  const restoredScroll = prevBackScrolls[prevBackScrolls.length - 1] ?? 0;
  const prevForwardScrolls = active.forwardScrolls ?? active.forwardStack.map(() => 0);
  const leavingScroll = Math.max(0, Math.round(currentScroll ?? active.scrollTop ?? 0));
  const tabs = state.tabs.map((tab) => {
    if (tab.id !== active.id) return tab;
    return {
      ...tab,
      route: prev,
      backStack: tab.backStack.slice(0, -1),
      forwardStack: [...tab.forwardStack.slice(-24), tab.route],
      backScrolls: prevBackScrolls.slice(0, -1),
      forwardScrolls: [...prevForwardScrolls.slice(-24), leavingScroll],
      title: tabLabelForRoute(prev),
      isLive: prev.kind === "watch" ? Boolean(prev.video.isLive) : undefined,
      scrollTop: restoredScroll,
      resumeTime:
        prev.kind === "watch"
          ? state.videoPositions[prev.video.id]
          : undefined,
    };
  });
  const nextPlayingTabId =
    state.playingTabId === active.id &&
    (prev.kind !== "watch" || prev.video.id !== state.playingVideo?.id)
      ? null
      : state.playingTabId;
  return { ...state, tabs, playingTabId: nextPlayingTabId };
}

export function goForwardInActiveTab(
  state: YouTubeTabsState,
  currentScroll?: number,
): YouTubeTabsState {
  const active = state.tabs.find((t) => t.id === state.activeTabId);
  if (!active || active.forwardStack.length === 0) return state;
  const next = active.forwardStack[active.forwardStack.length - 1];
  const prevForwardScrolls = active.forwardScrolls ?? active.forwardStack.map(() => 0);
  const restoredScroll = prevForwardScrolls[prevForwardScrolls.length - 1] ?? 0;
  const prevBackScrolls = active.backScrolls ?? active.backStack.map(() => 0);
  const leavingScroll = Math.max(0, Math.round(currentScroll ?? active.scrollTop ?? 0));
  const tabs = state.tabs.map((tab) => {
    if (tab.id !== active.id) return tab;
    return {
      ...tab,
      route: next,
      backStack: [...tab.backStack.slice(-24), tab.route],
      forwardStack: tab.forwardStack.slice(0, -1),
      backScrolls: [...prevBackScrolls.slice(-24), leavingScroll],
      forwardScrolls: prevForwardScrolls.slice(0, -1),
      title: tabLabelForRoute(next),
      isLive: next.kind === "watch" ? Boolean(next.video.isLive) : undefined,
      scrollTop: restoredScroll,
      resumeTime:
        next.kind === "watch"
          ? state.videoPositions[next.video.id]
          : undefined,
    };
  });
  const nextPlayingTabId =
    state.playingTabId === active.id &&
    (next.kind !== "watch" || next.video.id !== state.playingVideo?.id)
      ? null
      : state.playingTabId;
  return { ...state, tabs, playingTabId: nextPlayingTabId };
}

export function updateTabMeta(
  state: YouTubeTabsState,
  tabId: string,
  patch: Partial<Pick<YouTubeBrowserTab, "title" | "isLive" | "scrollTop" | "resumeTime">>,
): YouTubeTabsState {
  let changed = false;
  const tabs = state.tabs.map((tab) => {
    if (tab.id !== tabId) return tab;
    const next = { ...tab, ...patch };
    if (
      next.title === tab.title &&
      next.isLive === tab.isLive &&
      next.scrollTop === tab.scrollTop &&
      next.resumeTime === tab.resumeTime
    ) {
      return tab;
    }
    changed = true;
    return next;
  });
  return changed ? { ...state, tabs } : state;
}

export function saveVideoPosition(
  state: YouTubeTabsState,
  videoId: string,
  pos: number,
): YouTubeTabsState {
  if (!videoId || !Number.isFinite(pos) || pos <= 2) return state;
  const rounded = Math.floor(pos);
  if (state.videoPositions[videoId] === rounded) return state;
  const nextPositions = { ...state.videoPositions, [videoId]: rounded };
  const keys = Object.keys(nextPositions);
  if (keys.length > 80) {
    delete nextPositions[keys[0]];
  }
  const tabs = state.tabs.map((tab) =>
    tab.route.kind === "watch" && tab.route.video.id === videoId
      ? { ...tab, resumeTime: rounded }
      : tab,
  );
  return { ...state, tabs, videoPositions: nextPositions };
}

export function setPlayingTab(
  state: YouTubeTabsState,
  tabId: string | null,
): YouTubeTabsState {
  if (tabId === null) {
    if (state.playingTabId === null && state.playingVideo === null) return state;
    return { ...state, playingTabId: null, playingVideo: null };
  }
  const target = state.tabs.find((t) => t.id === tabId);
  if (!target) return state;
  const nextVideo =
    target.route.kind === "watch" ? target.route.video : state.playingVideo;
  if (state.playingTabId === tabId && state.playingVideo?.id === nextVideo?.id) {
    return state;
  }
  return { ...state, playingTabId: tabId, playingVideo: nextVideo };
}

export function advancePlayingVideo(
  state: YouTubeTabsState,
  nextVideo: YtVideo,
): YouTubeTabsState {
  const nextRoute: YtTabRoute = { kind: "watch", video: nextVideo };
  const ownerId = state.playingTabId;
  if (!ownerId) {
    return { ...state, playingVideo: nextVideo };
  }
  const owner = state.tabs.find((t) => t.id === ownerId);
  if (!owner || owner.route.kind !== "watch") {
    return { ...state, playingVideo: nextVideo };
  }
  // Advance ONLY the playing owner tab; never hijack activeTabId (e.g. a user searching in another tab!).
  const tabs = state.tabs.map((tab) => {
    if (tab.id !== ownerId) return tab;
    return {
      ...tab,
      route: nextRoute,
      backStack: [...tab.backStack.slice(-24), { ...tab.route }],
      forwardStack: [],
      title: tabLabelForRoute(nextRoute),
      isLive: Boolean(nextVideo.isLive),
      scrollTop: 0,
      resumeTime: state.videoPositions[nextVideo.id],
    };
  });
  return { ...state, tabs, playingVideo: nextVideo };
}

export function retreatPlayingVideo(
  state: YouTubeTabsState,
  prevVideo: YtVideo,
): YouTubeTabsState {
  const prevRoute: YtTabRoute = { kind: "watch", video: prevVideo };
  const ownerId = state.playingTabId;
  if (!ownerId) {
    return { ...state, playingVideo: prevVideo };
  }
  const owner = state.tabs.find((t) => t.id === ownerId);
  if (!owner || owner.route.kind !== "watch") {
    return { ...state, playingVideo: prevVideo };
  }
  // Update ONLY the playing owner tab so Previous never hijacks another active tab (e.g. Search).
  const tabs = state.tabs.map((tab) => {
    if (tab.id !== ownerId) return tab;
    return {
      ...tab,
      route: prevRoute,
      title: tabLabelForRoute(prevRoute),
      isLive: Boolean(prevVideo.isLive),
      scrollTop: 0,
      resumeTime: state.videoPositions[prevVideo.id],
    };
  });
  return { ...state, tabs, playingVideo: prevVideo };
}

const VALID_VIDEO_ID = /^[A-Za-z0-9_-]{11}$/;
const VALID_CHANNEL_ID = /^UC[A-Za-z0-9_-]{8,30}$/;

export function parseYouTubeUrlInput(
  raw: string,
): { kind: "video"; videoId: string } | { kind: "channel"; idOrUrl: string } | null {
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 512 || /\s/.test(trimmed)) return null;

  const normalized = /^https?:\/\//i.test(trimmed)
    ? trimmed
    : /^(www\.|m\.|music\.)?(youtube\.com|youtu\.be)\//i.test(trimmed)
      ? `https://${trimmed}`
      : "";
  if (!normalized) return null;

  let parsed: URL;
  try {
    parsed = new URL(normalized);
  } catch {
    return null;
  }

  const host = parsed.hostname.toLowerCase();
  const isYtHost =
    host === "youtube.com" ||
    host === "www.youtube.com" ||
    host === "m.youtube.com" ||
    host === "music.youtube.com" ||
    host === "youtu.be" ||
    host === "www.youtu.be";
  if (!isYtHost) return null;

  const parts = parsed.pathname.split("/").filter(Boolean);

  if (host === "youtu.be" || host === "www.youtu.be") {
    const id = parts[0] ?? "";
    return VALID_VIDEO_ID.test(id) ? { kind: "video", videoId: id } : null;
  }

  if (parsed.pathname === "/watch") {
    const id = parsed.searchParams.get("v") ?? "";
    return VALID_VIDEO_ID.test(id) ? { kind: "video", videoId: id } : null;
  }

  if (
    parts.length >= 2 &&
    (parts[0] === "live" || parts[0] === "shorts" || parts[0] === "embed" || parts[0] === "v")
  ) {
    return VALID_VIDEO_ID.test(parts[1]) ? { kind: "video", videoId: parts[1] } : null;
  }

  if (parts.length >= 2 && parts[0] === "channel" && VALID_CHANNEL_ID.test(parts[1])) {
    return { kind: "channel", idOrUrl: parts[1] };
  }

  if (parts.length >= 1 && parts[0].startsWith("@") && parts[0].length > 1) {
    return { kind: "channel", idOrUrl: `https://www.youtube.com/${parts[0]}` };
  }

  return null;
}
