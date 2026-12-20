import {
  memo,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  ArrowLeft,
  BellPlus,
  Check,
  CheckCircle2,
  ExternalLink,
  Flame,
  LogOut,
  Play,
  RefreshCw,
  Search,
  Settings,
  ThumbsUp,
  Tv,
  Upload,
  UserPlus,
  Users,
  X,
} from "lucide-react";
import {
  backend,
  backendMessage,
  android,
  native,
  type GoogleOAuthConfig,
  type GoogleOAuthStatus,
  type SponsorSegment,
  type Subscription,
  type VideoPlayback,
  type YtChannel,
  type YtChannelPage,
  type YtFeedResult,
  type YtSearchKind,
  type YtVideo,
  type YtWatchDetail,
} from "../backend";
import { art, time } from "../data";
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

type YtTab = "home" | "subscriptions";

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
    title: "Ánh Đèn Thành Phố Về Đêm · Chill Lofi Mix 4K",
    channelId: "UC_x5XG1OV2P6uZZ5FSM9Ttw",
    channelName: "DMusic Visuals",
    channelAvatar: art.night,
    channelVerified: false,
    thumbnail: art.night,
    duration: 1420,
    viewCount: 380000,
    publishedAt: 1764500000,
    publishedText: "1 tháng trước",
    isLive: false,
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

function parsePreviewCsv(raw: string): Subscription[] {
  const subs: Subscription[] = [];
  const seen = new Set<string>();
  for (const line of raw.replace(/^\uFEFF/, "").split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    const cols = trimmed.split(",").map((c) => c.trim().replace(/^"|"$/g, ""));
    const id = cols[0];
    if (!id || !id.startsWith("UC") || id.length < 10 || seen.has(id)) continue;
    seen.add(id);
    subs.push({
      channelId: id,
      name: cols[2] || cols[1] || id,
      avatar: "",
      handle: "",
      subscribedAt: Math.floor(Date.now() / 1000),
    });
  }
  return subs;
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
  accent,
  onPauseAudio,
  onNotify,
}: {
  accent: string;
  onPauseAudio: () => void;
  onNotify: (msg: string) => void;
}) {
  const [tab, setTab] = useState<YtTab>("home");
  const [searchInput, setSearchInput] = useState("");
  const [searchQuery, setSearchQuery] = useState("");
  const [searchKind, setSearchKind] = useState<YtSearchKind>("videos");

  const [trending, setTrending] = useState<YtFeedResult>();
  const [subsFeed, setSubsFeed] = useState<YtFeedResult>();
  const [searchResult, setSearchResult] = useState<YtFeedResult>();

  const [subscriptions, setSubscriptions] = useState<Subscription[]>(() =>
    native ? [] : loadDemoSubs(),
  );
  const [selectedChannelId, setSelectedChannelId] = useState<string | null>(
    null,
  );

  const [channelPage, setChannelPage] = useState<YtChannelPage | null>(null);
  const [watching, setWatching] = useState<YtVideo | null>(null);
  const [watchDetail, setWatchDetail] = useState<YtWatchDetail | null>(null);
  const [descExpanded, setDescExpanded] = useState(false);

  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  const [addingChannel, setAddingChannel] = useState(false);
  const [channelQuery, setChannelQuery] = useState("");

  const [oauthOpen, setOauthOpen] = useState(false);
  const [oauthSyncing, setOauthSyncing] = useState(false);
  const [googleStatus, setGoogleStatus] = useState<GoogleOAuthStatus | null>(null);
  const [oauthConfig, setOauthConfig] = useState<GoogleOAuthConfig>({
    clientId: "",
    clientSecret: "",
  });

  const csvInputRef = useRef<HTMLInputElement>(null);
  const feedReqRef = useRef(0);
  const watchReqRef = useRef(0);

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

  const loadSubscriptions = useCallback(async () => {
    if (!native) {
      setSubscriptions(loadDemoSubs());
      return;
    }
    try {
      const [list, status] = await Promise.all([backend.subscriptions(), backend.googleStatus()]);
      setSubscriptions(list);
      setGoogleStatus(status);
    } catch (e) {
      onNotify(backendMessage(e));
    }
  }, [onNotify]);

  const loadTrending = useCallback(async (refresh = false) => {
    const req = ++feedReqRef.current;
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
  }, []);

  const loadSubsFeed = useCallback(async (refresh = false) => {
    const req = ++feedReqRef.current;
    setLoading(true);
    setError("");
    if (!native) {
      const list = loadDemoSubs();
      const ids = new Set(list.map((s) => s.channelId));
      setSubsFeed({
        videos: DEMO_VIDEOS.filter((v) => ids.has(v.channelId)),
        channels: [],
        source: "live",
      });
      setLoading(false);
      return;
    }
    try {
      const res = await backend.ytSubscriptionsFeed(refresh);
      if (feedReqRef.current === req) setSubsFeed(res);
    } catch (e) {
      if (feedReqRef.current === req) setError(backendMessage(e));
    } finally {
      if (feedReqRef.current === req) setLoading(false);
    }
  }, []);

  const runSearch = useCallback(
    async (q: string, kind: YtSearchKind, refresh = false) => {
      const trimmed = q.trim();
      if (!trimmed) {
        setSearchResult(undefined);
        return;
      }
      const req = ++feedReqRef.current;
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
    [],
  );

  useEffect(() => {
    void loadSubscriptions();
  }, [loadSubscriptions]);

  useEffect(() => {
    if (searchQuery) {
      void runSearch(searchQuery, searchKind, false);
      return;
    }
    if (tab === "home") {
      void loadTrending(false);
    } else {
      void loadSubsFeed(false);
    }
  }, [tab, searchQuery, searchKind, loadTrending, loadSubsFeed, runSearch, subscriptions.map(s => s.channelId).join(",")]);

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
      setSubscriptions(next);
      onNotify(
        isSub
          ? `Đã hủy đăng ký ${channel.name}`
          : `Đã đăng ký ${channel.name}`,
      );
      if (tab === "subscriptions") {
        void loadSubsFeed(true);
      }
    } catch (e) {
      onNotify(backendMessage(e));
    }
  }

  async function openChannel(channelIdOrUrl: string) {
    if (!channelIdOrUrl) return;
    setWatching(null);
    setWatchDetail(null);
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
      setLoading(false);
      return;
    }
    try {
      const page = await backend.ytChannel(channelIdOrUrl, false);
      setChannelPage(page);
    } catch (e) {
      setError(backendMessage(e));
    } finally {
      setLoading(false);
    }
  }

  async function handleAddChannelByInput(e: React.FormEvent) {
    e.preventDefault();
    const q = channelQuery.trim();
    if (!q) return;
    setLoading(true);
    setError("");
    if (!native) {
      onNotify("Bản xem trước hỗ trợ đăng ký từ kết quả tìm kiếm.");
      setAddingChannel(false);
      setChannelQuery("");
      setLoading(false);
      return;
    }
    try {
      const page = await backend.ytChannel(q, false);
      const next = await backend.subscribe({
        channelId: page.channel.id,
        name: page.channel.name,
        avatar: page.channel.avatar,
        handle: page.channel.handle ?? "",
        subscribedAt: 0,
      });
      setSubscriptions(next);
      setAddingChannel(false);
      setChannelQuery("");
      onNotify(`Đã đăng ký ${page.channel.name}`);
      if (tab === "subscriptions") {
        void loadSubsFeed(true);
      }
    } catch (err) {
      onNotify(backendMessage(err));
    } finally {
      setLoading(false);
    }
  }

  async function handleCsvUpload(file: File) {
    if (file.size > 2_000_000) {
      onNotify("File CSV vượt quá 2 MB.");
      return;
    }
    try {
      const text = await file.text();
      if (!native) {
        const parsed = parsePreviewCsv(text);
        if (!parsed.length) {
          onNotify("Không tìm thấy Channel Id hợp lệ.");
          return;
        }
        const merged = [
          ...parsed,
          ...subscriptions.filter(
            (s) => !parsed.some((p) => p.channelId === s.channelId),
          ),
        ];
        syncDemoSubs(merged);
        onNotify(`Đã nhập ${parsed.length} kênh.`);
        void loadSubsFeed(true);
        return;
      }
      const next = await backend.importSubscriptionsCsv(text);
      setSubscriptions(next);
      onNotify(`Đã đồng bộ ${next.length} kênh đăng ký.`);
      setTab("subscriptions");
      void loadSubsFeed(true);
    } catch (e) {
      onNotify(backendMessage(e));
    }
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

  function openWatch(video: YtVideo) {
    onPauseAudio();
    if (android) {
      void backend.openYouTube(video.id, video.title, video.channelName).catch(e => onNotify(backendMessage(e)));
      return;
    }
    setWatching(video);
    setWatchDetail(null);
    setDescExpanded(false);
    const req = ++watchReqRef.current;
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
        if (watchReqRef.current === req) setWatchDetail(detail);
      })
      .catch(() => {});
  }

  function renderVideoCard(v: YtVideo) {
    return (
      <article className="yt-card" key={v.id}>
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
      : subsFeed;
  const displayedVideos = useMemo(() => {
    const list = activeFeed?.videos ?? [];
    if (tab === "subscriptions" && !searchQuery && selectedChannelId) {
      return list.filter((v) => v.channelId === selectedChannelId);
    }
    return list;
  }, [activeFeed, tab, searchQuery, selectedChannelId]);

  // 1. Watch View (YouTube 2-column layout)
  if (watching) {
    const channelId = watchDetail?.channelId || watching.channelId;
    const channelName = watchDetail?.channelName || watching.channelName;
    const channelAvatar = watchDetail?.channelAvatar || watching.channelAvatar;
    const isSub = subIds.has(channelId);
    const upNext =
      watchDetail?.recommended && watchDetail.recommended.length > 0
        ? watchDetail.recommended
        : (tab === "home" ? trending?.videos : subsFeed?.videos)?.filter(
            (v) => v.id !== watching.id,
          ) ?? [];
    const likeLabel = formatCompactCount(watchDetail?.likeCount);

    return (
      <div className="yt-watch-page">
        <div className="yt-watch-topbar">
          <button
            type="button"
            className="back-link"
            onClick={() => {
              setWatching(null);
              setWatchDetail(null);
            }}
          >
            <ArrowLeft size={16} /> Quay lại
          </button>
        </div>

        <div className="yt-watch-layout">
          <div className="yt-watch-main">
            <ShakaVideoPlayer
              video={watching}
              accent={accent}
              chapters={watchDetail?.chapters ?? []}
              onPauseAudio={onPauseAudio}
              onNotify={onNotify}
            />

            <h1 className="yt-watch-title">
              {watchDetail?.title || watching.title}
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
                      {channelName}
                      {(watchDetail?.channelVerified ||
                        watching.channelVerified) && <CheckCircle2 size={14} />}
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
                {likeLabel && (
                  <span className="yt-action-pill">
                    <ThumbsUp size={15} /> {likeLabel}
                  </span>
                )}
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
          </div>

          <aside className="yt-watch-sidebar" aria-label="Tiếp theo">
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
                    {item.duration > 0 && (
                      <span className="yt-duration tabular-nums">
                        {time(item.duration)}
                      </span>
                    )}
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
  }

  // 2. Channel Page View
  if (channelPage) {
    const ch = channelPage.channel;
    const isSub = subIds.has(ch.id);
    return (
      <div className="yt-channel-page">
        <button
          type="button"
          className="back-link"
          onClick={() => setChannelPage(null)}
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
  }

  // 3. Main YouTube Feed (Trang chủ | Kênh đăng ký)
  return (
    <div className="yt-shell">
      <input
        ref={csvInputRef}
        type="file"
        accept=".csv,text/csv"
        hidden
        aria-label="Nhập file subscriptions.csv"
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) void handleCsvUpload(f);
          e.target.value = "";
        }}
      />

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
            ]}
            onValueChange={(next) => {
              setTab(next as YtTab);
              setSearchQuery("");
              setSearchInput("");
              setSelectedChannelId(null);
            }}
          />
        </div>

        <form
          className="yt-search-form"
          onSubmit={(e) => {
            e.preventDefault();
            setSearchQuery(searchInput.trim());
          }}
        >
          <Search size={16} />
          <input
            type="search"
            aria-label="Tìm video hoặc kênh YouTube"
            placeholder="Tìm kiếm"
            value={searchInput}
            onChange={(e) => {
              setSearchInput(e.target.value);
              if (!e.target.value.trim()) setSearchQuery("");
            }}
          />
          {searchInput && (
            <button
              type="button"
              className="yt-search-clear"
              aria-label="Xóa tìm kiếm YouTube"
              onClick={() => {
                setSearchInput("");
                setSearchQuery("");
              }}
            >
              <X size={14} />
            </button>
          )}
          <button type="submit" className="yt-search-submit">
            Tìm
          </button>
        </form>

        <div className="yt-topbar-end">
          <button
            type="button"
            className="icon-button yt-refresh-icon"
            aria-label="Làm mới"
            title="Làm mới"
            disabled={loading}
            onClick={() => {
              if (searchQuery) void runSearch(searchQuery, searchKind, true);
              else if (tab === "home") void loadTrending(true);
              else void loadSubsFeed(true);
            }}
          >
            <RefreshCw size={17} />
          </button>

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

      {!searchQuery && tab === "subscriptions" && (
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
            {selectedChannelId && (
              <button
                type="button"
                className="secondary-action"
                onClick={() => void openChannel(selectedChannelId)}
              >
                Xem kênh
              </button>
            )}
            <button
              type="button"
              className="secondary-action"
              disabled={oauthSyncing}
              onClick={() => {
                if (googleStatus?.configured || oauthConfig.clientId.trim()) {
                  void handleGoogleOAuthSync();
                } else {
                  setOauthOpen((v) => !v);
                }
              }}
            >
              <RefreshCw size={14} />
              {oauthSyncing ? "Đang đồng bộ…" : "Đồng bộ Google"}
            </button>
            <button
              type="button"
              className="secondary-action"
              onClick={() => setAddingChannel((v) => !v)}
            >
              <UserPlus size={14} /> Thêm kênh
            </button>
            <button
              type="button"
              className="secondary-action"
              onClick={() => csvInputRef.current?.click()}
            >
              <Upload size={14} /> Nhập CSV
            </button>
          </div>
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

      {addingChannel && tab === "subscriptions" && (
        <form className="yt-add-channel-form" onSubmit={handleAddChannelByInput}>
          <input
            aria-label="Nhập @handle, link kênh hoặc ID UC..."
            placeholder="@handle hoặc URL kênh YouTube"
            value={channelQuery}
            onChange={(e) => setChannelQuery(e.target.value)}
            autoFocus
          />
          <GlassButton
            type="submit"
            size="sm"
            material="tinted"
            className="bg-white text-[#121216]"
          >
            Đăng ký
          </GlassButton>
          <button
            type="button"
            className="secondary-action"
            onClick={() => setAddingChannel(false)}
          >
            Hủy
          </button>
        </form>
      )}

      {tab === "home" && !searchQuery && <p className="muted my-4">{subscriptions.length ? "Video mới từ các kênh đăng ký của bạn" : "Thịnh hành YouTube · Đăng nhập để xem video từ các kênh bạn theo dõi"}</p>}
      {loading && (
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
                icon={<RefreshCw size={15} />}
                iconPosition="start"
                onClick={() => void handleGoogleOAuthSync()}
              >
                Đồng bộ Google
              </GlassButton>
              <GlassButton
                size="md"
                material="clear"
                icon={<Upload size={15} />}
                iconPosition="start"
                onClick={() => csvInputRef.current?.click()}
              >
                Nhập CSV
              </GlassButton>
              <GlassButton
                size="md"
                material="clear"
                icon={<UserPlus size={15} />}
                iconPosition="start"
                onClick={() => setAddingChannel(true)}
              >
                Thêm kênh
              </GlassButton>
            </div>
          </div>
        )}

      {displayedVideos.length > 0 && (
        <div className="yt-video-grid">{displayedVideos.map(renderVideoCard)}</div>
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
});

function ShakaVideoPlayer({
  video,
  accent,
  chapters,
  onPauseAudio,
  onNotify,
}: {
  video: YtVideo;
  accent: string;
  chapters: { name: string; position: number }[];
  onPauseAudio: () => void;
  onNotify: (msg: string) => void;
}) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const onPauseAudioRef = useRef(onPauseAudio);
  const onNotifyRef = useRef(onNotify);
  onPauseAudioRef.current = onPauseAudio;
  onNotifyRef.current = onNotify;
  const speedRef = useRef(1);
  const hlsRef = useRef<{
    destroy: () => void;
    currentLevel: number;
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
  const [error, setError] = useState("");
  const [menuOpen, setMenuOpen] = useState(false);
  const [qualities, setQualities] = useState<
    Array<{ id: number; height: number; bandwidth: number }>
  >([]);
  const [selectedQuality, setSelectedQuality] = useState<number | "auto">(
    "auto",
  );
  const [speed, setSpeed] = useState(1);
  speedRef.current = speed;
  const [sponsorEnabled, setSponsorEnabled] = useState(true);
  const [segments, setSegments] = useState<SponsorSegment[]>([]);
  const skippedRef = useRef(new Set<string>());

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError("");
    setPlayback(null);
    setQualities([]);
    setSelectedQuality("auto");
    setSegments([]);
    setMenuOpen(false);
    skippedRef.current.clear();
    onPauseAudioRef.current();

    if (!native) {
      setLoading(false);
      return;
    }

    void backend
      .videoPlayback(video.id)
      .then((res) => {
        if (active) setPlayback(res);
      })
      .catch((err) => {
        if (active) setError(backendMessage(err));
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    void backend
      .ytSponsorSegments(video.id)
      .then((segs) => {
        if (active) setSegments(segs);
      })
      .catch(() => {});

    return () => {
      active = false;
    };
  }, [video.id]);

  useEffect(() => {
    const el = videoRef.current;
    if (!el || !playback) return;

    let cancelled = false;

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
          const hls = new Hls({
            maxBufferLength: 30,
            maxMaxBufferLength: 60,
            backBufferLength: 30,
            fragLoadingMaxRetry: 4,
            manifestLoadingMaxRetry: 4,
          });
          hlsRef.current = hls as unknown as typeof hlsRef.current;
          let recoveredMedia = false;
          let retriedNetwork = false;

          hls.on(Hls.Events.MANIFEST_PARSED, (_ev, data) => {
            if (cancelled) return;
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
            el.playbackRate = speedRef.current;
            void el.play().catch(() => {});
          });

          hls.on(Hls.Events.ERROR, (_ev, data) => {
            if (cancelled || !data.fatal) return;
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
    if (videoRef.current) {
      videoRef.current.playbackRate = speed;
    }
  }, [speed]);

  function handleQualityChange(val: string) {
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

  return (
    <div className="yt-player-wrap">
      <div className="yt-player-stage" style={{ borderColor: `${accent}33` }}>
        {native ? (
          <video
            ref={videoRef}
            className="yt-video-el"
            controls
            playsInline
            poster={video.thumbnail}
            onPlay={() => onPauseAudioRef.current()}
            onTimeUpdate={() => {
              const el = videoRef.current;
              if (!el || !sponsorEnabled || !segments.length) return;
              const t = el.currentTime;
              for (const seg of segments) {
                const key = `${seg.start}-${seg.end}`;
                if (
                  t >= seg.start &&
                  t < seg.end - 0.4 &&
                  !skippedRef.current.has(key)
                ) {
                  skippedRef.current.add(key);
                  el.currentTime = seg.end;
                  onNotifyRef.current(`Đã bỏ qua ${seg.category}`);
                  break;
                }
              }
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
            <YtImage src={video.thumbnail} />
          </div>
        )}

        {native && !error && (
          <div className="yt-player-overlay-ctrl">
            <button
              type="button"
              className="yt-gear-btn"
              aria-label="Cài đặt trình phát"
              onClick={() => setMenuOpen((v) => !v)}
            >
              <Settings size={16} />
            </button>

            {menuOpen && (
              <div className="yt-player-menu">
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
                    {[0.75, 1, 1.25, 1.5, 2].map((r) => (
                      <option key={r} value={r}>
                        {r}x
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  <span>Bỏ qua tài trợ</span>
                  <input
                    type="checkbox"
                    checked={sponsorEnabled}
                    onChange={(e) => setSponsorEnabled(e.target.checked)}
                  />
                </label>
              </div>
            )}
          </div>
        )}

        {loading && (
          <div className="yt-player-loading" role="status">
            Đang tải video…
          </div>
        )}

        {error && (
          <div className="yt-player-error" role="alert">
            <p>{error}</p>
            <button
              type="button"
              className="secondary-action"
              onClick={() => void backend.open(video.id).catch(() => {})}
            >
              <ExternalLink size={14} /> Mở trên YouTube
            </button>
          </div>
        )}
      </div>

      {chapters.length > 0 && (
        <div className="yt-chapters-strip" aria-label="Chương">
          {chapters.map((ch, idx) => (
            <button
              key={`${ch.position}-${idx}`}
              type="button"
              className="widget-chip"
              onClick={() => {
                if (videoRef.current) {
                  videoRef.current.currentTime = ch.position;
                }
              }}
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
  );
}
