import { backupSizeNotice } from "./backupLimits";
import { convertFileSrc, invoke, isTauri } from "@tauri-apps/api/core";
import { androidSleepFence } from "./androidPlaybackLifecycle";
import { art, type EqPresetId, type Track, type WidgetKind, type WidgetPackId } from "./data";

export const native = isTauri();
export const android = native && /Android/i.test(navigator.userAgent);
export type PickLocalResult = {
  tracks: Track[];
  totalSelected: number;
  skippedCap: number;
  failedCount: number;
};

export type HomeRecommendations = {
  greeting: string;
  subtitle: string;
  shortcuts: Track[];
  affinityIds?: string[];
  skippedIds?: string[];
  discover: Track[];
  newReleases: Track[];
  source: CatalogSource;
};
export type CloseBehavior = "ask" | "tray" | "exit";

export type AppUpdateInfo = {
  available: boolean;
  currentVersion: string;
  latestVersion: string;
  notes: string;
  pubDate: string | null;
  downloadUrl: string | null;
  sha256: string | null;
  platform: string;
};
export type AppUpdateProgress = {
  stage: "downloading" | "installing";
  downloaded: number;
  total: number | null;
  percent: number | null;
  message: string;
};
export type AppUpdateInstallResult = {
  status: "restarting" | "installer_launched" | "needs_permission" | "up_to_date";
  message: string;
};
export type NativePlayerState = {
  id: string;
  title: string;
  artist: string;
  image?: string;
  source?: "music" | "youtube-video";
  live?: boolean;
  volume?: number;
  playing: boolean;
  position: number;
  duration: number;
  buffered?: number;
  buffering?: boolean;
  ended?: boolean;
  speed?: number;
  videoWidth?: number;
  videoHeight?: number;
  qualities?: Array<{ height: number; bitrate: number }>;
  selectedQuality?: number;
  sleepRemaining: number;
  sleepEpoch?: number;
  eqPreset?: EqPresetId;
  cycleEnded?: boolean;
  repeatMode?: string;
  error: string;
};
export type NativeVideoSurface = {
  visible: boolean;
  id?: string;
  x?: number;
  y?: number;
  width?: number;
  height?: number;
  stageX?: number;
  stageY?: number;
  stageWidth?: number;
  stageHeight?: number;
  viewportWidth?: number;
  viewportHeight?: number;
  cornerRadius?: number;
  zoomScale?: number;
  fillZoom?: boolean;
  miniMode?: boolean;
  miniCorner?: "br" | "bl" | "tr" | "tl";
  safeTopDp?: number;
  safeBottomDp?: number;
};
export type CatalogKind = "tracks" | "videos" | "albums" | "artists" | "playlists";
export type LyricsResult = {
  syncedLyrics: string;
  plainLyrics: string;
  source: string | null;
};
export type CatalogEntry = {
  id: string;
  title: string;
  subtitle: string;
  image: string;
};
export type CatalogSource = "live" | "cache" | "stale_cache";
export type CatalogResults = {
  tracks: Track[];
  entries: CatalogEntry[];
  nextCursor: string | null;
  source: CatalogSource;
};
export type CatalogDetail = {
  entry: CatalogEntry;
  tracks: Track[];
  source: CatalogSource;
};
export type AudiusResults = { tracks: Track[]; source: CatalogSource };
export type SoundCloudPlaylist = {
  id: string;
  title: string;
  subtitle: string;
  image: string;
  trackCount: number;
  permalinkUrl: string;
};
export type SoundCloudResults = {
  tracks: Track[];
  playlists: SoundCloudPlaylist[];
  source: CatalogSource;
};
export type SoundCloudSection = {
  id: string;
  title: string;
  playlists: SoundCloudPlaylist[];
  tracks: Track[];
};
export type SoundCloudHome = {
  sections: SoundCloudSection[];
  tracks: Track[];
  source: CatalogSource;
};
export type SoundCloudPlaylistDetail = {
  playlist: SoundCloudPlaylist;
  tracks: Track[];
  source: CatalogSource;
};
export type SoundCloudResolveResult =
  | { kind: "track"; track: Track }
  | { kind: "playlist"; detail: SoundCloudPlaylistDetail };
export type Playlist = { id: string; name: string; ids: string[] };
export type LibraryState = {
  favorites: string[];
  playlists: Playlist[];
  tracks: Track[];
};
export type LibraryAction =
  | { kind: "favorite"; id: string; enabled: boolean }
  | { kind: "create"; name: string; tracks?: string[] }
  | { kind: "rename"; id: string; name: string }
  | { kind: "delete"; id: string }
  | { kind: "add" | "remove"; playlist: string; track: string }
  | { kind: "move"; playlist: string; track: string; offset: -1 | 1 };

export type YtSearchKind = "videos" | "channels";

export type YtVideo = {
  id: string;
  title: string;
  channelId: string;
  channelName: string;
  channelAvatar: string;
  channelVerified: boolean;
  thumbnail: string;
  duration: number;
  viewCount: number | null;
  publishedAt: number | null;
  publishedText: string;
  isLive: boolean;
};

export type YtChannel = {
  id: string;
  name: string;
  handle: string | null;
  avatar: string;
  banner: string;
  subscriberCount: number | null;
  videoCount: number | null;
  description: string;
  verified: boolean;
};

export type YtFeedResult = {
  videos: YtVideo[];
  channels: YtChannel[];
  source: CatalogSource;
  continuation?: string | null;
  feedOrigin?: string | null;
};

export type YtTvAccount = {
  name: string;
  handle: string;
  avatar: string;
};

export type YtTvStatus = {
  connected: boolean;
  account?: YtTvAccount | null;
  lastSyncedAt?: number | null;
};

export type YtTvDeviceCode = {
  deviceCode: string;
  userCode: string;
  verificationUrl: string;
  interval: number;
  expiresIn: number;
  loginEpoch?: number;
};

export type YtTvPollResult = {
  status: "pending" | "slow_down" | "approved" | "expired" | "denied" | "cancelled" | "error";
  account?: YtTvAccount | null;
  error?: string | null;
  committed?: boolean;
};

export type DeArrowBranding = {
  title?: string;
  thumbnailTime?: number;
  thumbnailUrl?: string;
};

export type RydVotes = {
  likes: number;
  dislikes: number;
  views: number;
  rating: number;
};

export type IpFamily = "auto" | "ipv4" | "ipv6";

export type YtChapter = {
  name: string;
  position: number;
};

export type YtWatchDetail = {
  id: string;
  title: string;
  description: string;
  channelId: string;
  channelName: string;
  channelAvatar: string;
  channelSubscribers: number | null;
  channelVerified: boolean;
  viewCount: number;
  likeCount: number | null;
  publishedText: string;
  isLive: boolean;
  chapters: YtChapter[];
  recommended: YtVideo[];
  source: CatalogSource;
};

export type YtChannelPage = {
  channel: YtChannel;
  videos: YtVideo[];
  source: CatalogSource;
  liveTabComplete?: boolean;
};

export type Subscription = {
  channelId: string;
  name: string;
  avatar: string;
  handle: string;
  subscribedAt: number;
};

export type SponsorSegment = {
  start: number;
  end: number;
  category: string;
  action?: string;
  uuid?: string;
};

export type VideoSubtitle = {
  lang: string;
  label: string;
  url: string;
};

export type YtStoryboard = {
  urlTemplate: string;
  width: number;
  height: number;
  count: number;
  cols: number;
  rows: number;
  intervalMs: number;
};

export type YtComment = {
  id: string;
  author: string;
  authorAvatar: string;
  text: string;
  publishedText: string;
  likeText: string;
  replyCount: number;
  isOwner: boolean;
};

export type YtCommentPage = {
  comments: YtComment[];
  continuation?: string | null;
  totalText: string;
  topToken?: string | null;
  newestToken?: string | null;
};

export type StreamBackendMode = "auto" | "ytdlp_first" | "innertube_first";

export type VideoPlayback = {
  kind: "hls" | "dash" | "direct";
  url: string;
  subtitles: VideoSubtitle[];
  loudnessDb?: number | null;
  storyboard?: YtStoryboard | null;
};

export type YtChatRun =
  | { kind: "text"; text: string }
  | { kind: "emoji"; url: string; alt: string };

export type YtChatBadge = {
  label: string;
  iconUrl: string;
  kind: "owner" | "moderator" | "member" | "verified" | "other";
};

export type YtLiveChatMessage = {
  id: string;
  kind: "text" | "superchat" | "membership" | "system";
  authorName: string;
  authorAvatar: string;
  badges: YtChatBadge[];
  runs: YtChatRun[];
  amount?: string | null;
  accentColor?: string | null;
  timestampText: string;
  timestampUsec?: string | null;
};

export type YtLiveChatResponse = {
  available: boolean;
  isReplay: boolean;
  mode: string;
  continuation?: string | null;
  topContinuation?: string | null;
  liveContinuation?: string | null;
  pollMs: number;
  messages: YtLiveChatMessage[];
};

export type YtHistoryItem = YtVideo & {
  progressSec: number;
  watchedAt: number;
};

export type YtSearchHistoryItem = {
  query: string;
  searchedAt: number;
};

export const decorate = (track: Track): Track => ({
  ...track,
  image:
    track.image ||
    (online(track) || directAudius(track) || directSoundCloud(track)
      ? art.placeholder
      : art.night),
});
export const online = (track: Track) =>
  track.id.startsWith("ytm:") || track.id.startsWith("yt:");
export const directAudius = (track: Track) => track.id.startsWith("audius:");
export const directSoundCloud = (track: Track) => track.id.startsWith("sc:");
export const persistentLocal = (track: Track) => track.id.startsWith("local:");
export const resolvedTrack = (track: Track) =>
  online(track) ||
  directAudius(track) ||
  directSoundCloud(track) ||
  persistentLocal(track);

export function isSoundCloudUrl(raw: string): boolean {
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 512 || /\s/.test(trimmed)) return false;
  const normalized = /^https?:\/\//i.test(trimmed)
    ? trimmed
    : /^(www\.|m\.|on\.)?soundcloud\.com\//i.test(trimmed)
      ? `https://${trimmed}`
      : "";
  if (!normalized) return false;
  try {
    const parsed = new URL(normalized);
    return (
      ["soundcloud.com", "www.soundcloud.com", "m.soundcloud.com", "on.soundcloud.com"].includes(
        parsed.hostname.toLowerCase(),
      ) && parsed.pathname.length > 1
    );
  } catch {
    return false;
  }
}

export const backend = {
  library: () => invoke<LibraryState>("get_library"),
  change: (action: LibraryAction) =>
    invoke<LibraryState>("change_library", { action }),
  search: (query: string, kind: CatalogKind, refresh = false) =>
    invoke<CatalogResults>("search_catalog", { query, kind, refresh }),
  audius: (query: string, refresh = false) =>
    invoke<AudiusResults>("list_audius", { query, refresh }),
  scSearch: (query: string, refresh = false) =>
    invoke<SoundCloudResults>("soundcloud_search", { query, refresh }),
  scHome: (refresh = false) =>
    invoke<SoundCloudHome>("soundcloud_home", { refresh }),
  scPlaylist: (id: string, refresh = false) =>
    invoke<SoundCloudPlaylistDetail>("soundcloud_playlist", { id, refresh }),
  scResolveUrl: (url: string) =>
    invoke<SoundCloudResolveResult>("soundcloud_resolve_url", { url }),
  more: (cursor: string) => invoke<CatalogResults>("more_results", { cursor }),
  detail: (id: string, kind: CatalogKind, refresh = false) =>
    invoke<CatalogDetail>("catalog_detail", { id, kind, refresh }),
  charts: (refresh = false) =>
    invoke<CatalogResults>("catalog_charts", { refresh }),
  radio: (
    id: string,
    opts?: { title?: string; artist?: string; excludeIds?: string[]; excludeTitles?: string[] },
  ) =>
    invoke<Track[]>("catalog_radio", {
      id,
      title: opts?.title ?? null,
      artist: opts?.artist ?? null,
      excludeIds: opts?.excludeIds ?? null,
      excludeTitles: opts?.excludeTitles ?? null,
    }),
  homeRecommendations: (localHour: number, refresh = false) =>
    invoke<HomeRecommendations>("get_home_recommendations", {
      localHour,
      refresh,
    }),
  recordPlayEvent: (payload: {
    track?: Track;
    id: string;
    listenedSec: number;
    durationSec: number;
    completed: boolean;
    earlySkip: boolean;
    hourBucket: number;
    countPlay?: boolean;
  }) => invoke<void>("record_play_event", payload),
  openExternalUrl: (url: string) => invoke<void>("open_external_url", { url }),
  appVersion: () => invoke<string>("get_app_version"),
  checkUpdate: () => invoke<AppUpdateInfo>("check_app_update"),
  installUpdate: () => invoke<AppUpdateInstallResult>("install_app_update"),
  widgetPinned: () => invoke<boolean>("widget_pinned"),
  lyrics: (title: string, artist: string, duration: number, id: string) =>
    invoke<LyricsResult>("get_lyrics", { title, artist, duration, id }),
  provider: () => invoke<boolean>("get_provider_enabled"),
  setProvider: (enabled: boolean) =>
    invoke<void>("set_provider_enabled", { enabled }),
  preferences: <T>() => invoke<T | null>("get_preferences"),
  setPreferences: (preferences: object) =>
    invoke<void>("set_preferences", { preferences }),
  closeBehavior: () => invoke<CloseBehavior>("get_close_behavior"),
  setCloseBehavior: (behavior: CloseBehavior) =>
    invoke<CloseBehavior>("set_close_behavior", { behavior }),
  hideMainWindow: () => invoke<void>("hide_main_window"),
  quitApp: () => invoke<void>("quit_app"),
  pick: () => invoke<PickLocalResult>("pick_local_files"),
  playback: async (id: string) => {
    const decision = await invoke<
      | { kind: "local"; path: string }
      | { kind: "stream"; url: string }
      | { kind: "external" | "unavailable" }
    >("request_playback", { id });
    if (decision.kind === "local") return convertFileSrc(decision.path);
    if (decision.kind === "stream") return decision.url;
    throw "media_unavailable";
  },
  open: (id: string) => invoke<void>("open_source", { id }),
  record: (id: string) => invoke<void>("record_play", { id }),
  history: () => invoke<string[]>("get_history"),
  clearHistory: () => invoke<void>("clear_history"),
  export: () => invoke<object>("export_library"),
  import: (document: string) =>
    invoke<LibraryState>("import_library", { document }),
  ytTrending: (refresh = false) =>
    invoke<YtFeedResult>("youtube_trending", { refresh }),
  ytHome: (refresh = false) => invoke<YtFeedResult>("youtube_home", { refresh }),
  ytHistory: (refresh = false) =>
    invoke<YtFeedResult>("youtube_history", { refresh }),
  ytCategoryFeed: (category: string, refresh = false) =>
    invoke<YtFeedResult>("youtube_category_feed", { category, refresh }),
  ytMusicFeed: (refresh = false) =>
    invoke<YtFeedResult>("youtube_music_feed", { refresh }),
  ytFeedContinue: (kind: "home" | "subscriptions" | "history", token: string) =>
    invoke<YtFeedResult>("youtube_feed_continue", { kind, token }),
  ytRecordWatchHistory: (video: YtVideo, progressSec = 0) =>
    invoke<void>("yt_record_watch_history", { video, progressSec }),
  ytLocalWatchHistory: (limit = 100) =>
    invoke<YtHistoryItem[]>("yt_local_watch_history", { limit }),
  ytRemoveWatchHistory: (videoId: string) =>
    invoke<void>("yt_remove_watch_history", { videoId }),
  ytClearWatchHistory: () => invoke<void>("yt_clear_watch_history"),
  ytRecordSearchHistory: (query: string) =>
    invoke<void>("yt_record_search_history", { query }),
  ytSearchHistory: (limit = 50) =>
    invoke<YtSearchHistoryItem[]>("yt_search_history", { limit }),
  ytRemoveSearchHistory: (query: string) =>
    invoke<void>("yt_remove_search_history", { query }),
  ytClearSearchHistory: () => invoke<void>("yt_clear_search_history"),
  ytHistoryPaused: () => invoke<boolean>("yt_history_paused"),
  ytSetHistoryPaused: (paused: boolean) =>
    invoke<boolean>("yt_set_history_paused", { paused }),
  ytTvStatus: () => invoke<YtTvStatus>("yt_tv_status"),
  ytTvBeginLogin: () => invoke<number>("yt_tv_begin_login"),
  ytTvStartLogin: (attemptId?: number) =>
    invoke<YtTvDeviceCode>("yt_tv_start_login", {
      attemptId: attemptId ?? null,
    }),
  ytTvPollLogin: (deviceCode: string, loginEpoch?: number) =>
    invoke<YtTvPollResult>("yt_tv_poll_login", {
      deviceCode,
      loginEpoch: loginEpoch ?? null,
    }),
  ytTvCancelLogin: (attemptId?: number) =>
    invoke<number>("yt_tv_cancel_login", {
      attemptId: attemptId ?? null,
    }),
  ytTvDisconnect: () => invoke<void>("yt_tv_disconnect"),
  ytToggleFavorite: (track: Track, enabled: boolean) =>
    invoke<LibraryState>("yt_toggle_favorite", { track, enabled }),
  ytLegacyOAuthStatus: () => invoke<{ present: boolean }>("yt_legacy_oauth_status"),
  ytLegacyOAuthDisconnect: () => invoke<void>("yt_legacy_oauth_disconnect"),
  ytTvSyncChannels: () => invoke<Subscription[]>("yt_tv_sync_channels"),
  ytComments: (id: string, continuation?: string | null, sort: "top" | "newest" = "top") =>
    invoke<YtCommentPage>("youtube_comments", {
      id,
      continuation: continuation ?? null,
      sort,
    }),
  ytSearchSuggestions: (query: string) =>
    invoke<string[]>("youtube_search_suggestions", { query }),
  ytTvLikeVideo: (id: string, kind: "like" | "dislike" | "removelike") =>
    invoke<void>("yt_tv_like_video", { id, kind }),
  ytTvSubscribeChannel: (channelId: string, on: boolean) =>
    invoke<void>("yt_tv_subscribe_channel", { channelId, on }),
  ytTvSendLiveChat: (channelId: string, videoId: string, message: string) =>
    invoke<void>("yt_tv_send_live_chat", { channelId, videoId, message }),
  ytStreamBackendMode: () =>
    invoke<StreamBackendMode>("youtube_stream_backend_mode"),
  ytSetStreamBackendMode: (mode: StreamBackendMode) =>
    invoke<StreamBackendMode>("youtube_set_stream_backend_mode", { mode }),
  ytDeArrowBatch: (ids: string[]) =>
    invoke<Record<string, DeArrowBranding>>("youtube_dearrow_batch", { ids }),
  ytRydVotes: (id: string) => invoke<RydVotes | null>("youtube_ryd_votes", { id }),
  ytSponsorViewed: (uuid: string) =>
    invoke<void>("youtube_sponsor_viewed", { uuid }),
  ytPrefetchStream: (id: string, live = false) =>
    invoke<void>("youtube_prefetch_stream", { id, live }),
  ytIpFamilyStatus: () => invoke<IpFamily>("youtube_ip_family_status"),
  ytSetIpFamily: (family: IpFamily) =>
    invoke<IpFamily>("youtube_set_ip_family", { family }),
  pinWidget: (kind: WidgetKind = "player") =>
    invoke<boolean>("pin_system_widget", { kind }),
  unpinWidget: (kind: WidgetKind) =>
    invoke<void>("unpin_system_widget", { kind }),
  pinnedWidgets: () =>
    invoke<{
      pinned: WidgetKind[];
      locked: Record<string, boolean>;
      desktopMode: Record<string, boolean>;
    }>("get_pinned_widgets"),
  setWidgetLocked: (kind: WidgetKind | null, locked: boolean) =>
    invoke<void>("set_widget_locked", { kind, locked }),
  applyWidgetPack: (pack: WidgetPackId) =>
    invoke<WidgetKind[]>("apply_widget_pack", { pack }),
  syncAndroidWidgetConfig: (config: object) =>
    invoke<void>("sync_android_widget_config", { config }),
  systemInsets: () => invoke<{ top: number; bottom: number }>("system_insets"),
  setVideoFullscreen: (enabled: boolean, manual = true) =>
    invoke<void>("set_video_fullscreen", { enabled, manual }),
  setKeepScreenOn: (enabled: boolean) => invoke<void>("set_keep_screen_on", { enabled }),
  setPipState: (
    active: boolean,
    playing: boolean,
    aspectWidth = 16,
    aspectHeight = 9,
    videoId = "",
  ) =>
    invoke<void>("set_pip_state", {
      active,
      playing,
      aspectWidth,
      aspectHeight,
      videoId,
    }),
  enterPip: () => invoke<boolean>("enter_pip"),
  setVideoSurface: (surface: NativeVideoSurface) => invoke<void>("set_video_surface", { surface }),
  openYouTube: (id: string, title: string, artist: string) => invoke<void>("open_youtube_player", { id, title, artist }),
  player: (action: string, payload?: object) => invoke<NativePlayerState>("native_player", {
    action,
    payload: action === "video_control" && payload && "command" in payload &&
      (payload.command === "play" || payload.command === "live_edge")
      ? { ...payload, sleepEpoch: androidSleepFence.capture() } : payload,
  }).then(state => { androidSleepFence.observe(state?.sleepEpoch); return state; }),
  startPlayer: (
    tracks: Track[],
    id: string,
    update = false,
    opts?: { sleepEpoch?: number; volume?: number },
  ) =>
    invoke<void>("start_native_playback", {
      tracks,
      id,
      update,
      sleepEpoch: opts?.sleepEpoch ?? null,
      volume: opts?.volume ?? null,
    }),
  startVideo: (track: Track, playback: VideoPlayback, live: boolean, show: boolean, sleepEpoch: number, startPositionSec = 0) =>
    invoke<{ started: boolean; sleepEpoch: number }>("start_native_video", { track, url: playback.url, kind: playback.kind, live, show, sleepEpoch, startPositionSec })
      .then(reply => { androidSleepFence.observe(reply.sleepEpoch); return reply.started; }),
  saveBackup: () => invoke<boolean>("save_library_backup"),
  ytSubscriptionsFeed: (refresh = false, includeShorts = false) =>
    invoke<YtFeedResult>("youtube_subscriptions_feed", { refresh, includeShorts }),
  ytSearch: (query: string, kind: YtSearchKind, refresh = false) =>
    invoke<YtFeedResult>("youtube_search", { query, kind, refresh }),
  ytChannel: (idOrUrl: string, refresh = false) =>
    invoke<YtChannelPage>("youtube_channel", { idOrUrl, refresh }),
  ytWatch: (id: string, refresh = false) =>
    invoke<YtWatchDetail>("youtube_watch", { id, refresh }),
  ytSponsorSegments: (id: string) =>
    invoke<SponsorSegment[]>("youtube_sponsor_segments", { id }),
  ytLiveChat: (
    id: string,
    continuation?: string | null,
    mode?: "top" | "live",
  ) =>
    invoke<YtLiveChatResponse>("youtube_live_chat", {
      id,
      continuation: continuation ?? null,
      mode: mode ?? null,
    }),
  subscriptions: () => invoke<Subscription[]>("list_subscriptions"),
  subscribe: (subscription: Subscription) =>
    invoke<Subscription[]>("subscribe_channel", { subscription }),
  unsubscribe: (channelId: string) =>
    invoke<Subscription[]>("unsubscribe_channel", { channelId }),
  importSubscriptionsCsv: (csv: string) =>
    invoke<Subscription[]>("import_subscriptions_csv", { csv }),
  videoPlayback: (id: string, live = false, refresh = false) =>
    invoke<VideoPlayback>("request_video_playback", { id, live, refresh }),
};

const messages: Record<string, string> = {
  auth_required: "Phiên YouTube TV đã hết hạn hoặc bị thu hồi. Hãy đăng nhập lại.",
  auth_denied: "Chưa được cấp quyền YouTube TV. Hãy thử đăng nhập lại.",
  backup_too_large: backupSizeNotice,
  invalid_input: "Dữ liệu không hợp lệ hoặc vượt giới hạn cho phép.",
  storage: "Không đọc hoặc lưu được dữ liệu DMusic.",
  not_found: "Mục này không còn khả dụng. Hãy tải lại kết quả.",
  provider_disabled: "Nguồn YouTube Music đang tắt trong Cài đặt.",
  provider_unavailable:
    "Chưa lấy được dữ liệu YouTube Music. Hãy kiểm tra mạng rồi thử lại.",
  audius_unavailable: "Chưa kết nối được Audius. Kiểm tra mạng rồi thử lại.",
  sound_cloud_unavailable: "Chưa kết nối được SoundCloud. Kiểm tra mạng rồi thử lại.",
  soundcloud_unavailable: "Chưa kết nối được SoundCloud. Kiểm tra mạng rồi thử lại.",
  stream_unavailable: "Bài này hiện không còn mở phát công khai hoặc bị giới hạn Go+.",
  timeout: "YouTube Music không trả lời kịp. Hãy thử lại.",
  rate_limited:
    "Nguồn nhạc đang giới hạn yêu cầu. Hãy đợi một lát rồi thử lại.",
  media_unavailable:
    "Không mở được nguồn phát. Tệp có thể đã bị chuyển hoặc xóa.",
};

export function backendMessage(error: unknown) {
  return typeof error === "string" && error in messages
    ? messages[error]
    : "Không thực hiện được thao tác. Hãy thử lại.";
}
