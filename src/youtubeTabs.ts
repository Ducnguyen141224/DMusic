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
  title: string;
  isLive?: boolean;
  scrollTop: number;
  resumeTime?: number;
};

export type YouTubeTabsState = {
  tabs: YouTubeBrowserTab[];
  activeTabId: string;
  playingTabId: string | null;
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
  };
}

export function addTab(
  state: YouTubeTabsState,
  route: YtTabRoute = { kind: "section", section: "home", category: "all" },
  activate = true,
  customId?: string,
): YouTubeTabsState {
  if (state.tabs.length >= MAX_YT_TABS) {
    // Reuse the active tab if maxed out when activating; otherwise keep state unchanged.
    if (!activate) return state;
    return navigateActiveTab(state, route);
  }
  const tab = createTab(route, customId);
  return {
    tabs: [...state.tabs, tab],
    activeTabId: activate ? tab.id : state.activeTabId,
    playingTabId: state.playingTabId,
  };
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
    },
    closedPlayingTab,
  };
}

export function navigateActiveTab(
  state: YouTubeTabsState,
  route: YtTabRoute,
  opts?: { replace?: boolean; preserveScroll?: number },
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
    return {
      ...tab,
      route,
      backStack: nextBack,
      forwardStack: opts?.replace ? tab.forwardStack : [],
      title: tabLabelForRoute(route),
      isLive: route.kind === "watch" ? Boolean(route.video.isLive) : undefined,
      scrollTop: opts?.preserveScroll ?? 0,
      resumeTime: route.kind === "watch" ? undefined : tab.resumeTime,
    };
  });
  return {
    ...state,
    tabs,
  };
}

export function goBackInActiveTab(state: YouTubeTabsState): YouTubeTabsState {
  const active = state.tabs.find((t) => t.id === state.activeTabId);
  if (!active || active.backStack.length === 0) return state;
  const prev = active.backStack[active.backStack.length - 1];
  const tabs = state.tabs.map((tab) => {
    if (tab.id !== active.id) return tab;
    return {
      ...tab,
      route: prev,
      backStack: tab.backStack.slice(0, -1),
      forwardStack: [...tab.forwardStack.slice(-24), tab.route],
      title: tabLabelForRoute(prev),
      isLive: prev.kind === "watch" ? Boolean(prev.video.isLive) : undefined,
      scrollTop: 0,
    };
  });
  return { ...state, tabs };
}

export function goForwardInActiveTab(state: YouTubeTabsState): YouTubeTabsState {
  const active = state.tabs.find((t) => t.id === state.activeTabId);
  if (!active || active.forwardStack.length === 0) return state;
  const next = active.forwardStack[active.forwardStack.length - 1];
  const tabs = state.tabs.map((tab) => {
    if (tab.id !== active.id) return tab;
    return {
      ...tab,
      route: next,
      backStack: [...tab.backStack.slice(-24), tab.route],
      forwardStack: tab.forwardStack.slice(0, -1),
      title: tabLabelForRoute(next),
      isLive: next.kind === "watch" ? Boolean(next.video.isLive) : undefined,
      scrollTop: 0,
    };
  });
  return { ...state, tabs };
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

export function setPlayingTab(
  state: YouTubeTabsState,
  tabId: string | null,
): YouTubeTabsState {
  if (state.playingTabId === tabId) return state;
  if (tabId !== null && !state.tabs.some((t) => t.id === tabId)) return state;
  return { ...state, playingTabId: tabId };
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
