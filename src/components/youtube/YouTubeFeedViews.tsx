import {
  Bell,
  Check,
  CheckCircle2,
  ChevronDown,
  Copy,
  Eye,
  EyeOff,
  ExternalLink,
  History,
  MoreVertical,
  Pause,
  Play,
  Plus,
  RefreshCw,
  Search,
  Trash2,
  Tv,
  UserCircle2,
  Users,
  X,
} from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useBackHandler } from "../../backNavigation";
import type {
  Subscription,
  YtChannel,
  YtChannelPage,
  YtFeedResult,
  YtHistoryItem,
  YtSearchHistoryItem,
  YtSearchKind,
  YtVideo,
} from "../../backend";
import { time } from "../../data";
import {
  HOME_CATEGORIES,
  YtImage,
  formatRelativeTimestamp,
  formatSubsCount,
  formatViews,
} from "./helpers";

export type SubsContentFilter = "all" | "videos" | "shorts" | "live";
export type HistorySubTab = "youtube" | "local" | "searches";
export type ChannelSort = "latest" | "popular" | "oldest";
export type ChannelSubTab = "videos" | "live";

type CardMenuState = {
  video: YtVideo;
  x: number;
  y: number;
};

export function YouTubeVideoCard({
  video,
  hideAvatar = false,
  progressSec = 0,
  onOpen,
  onOpenNewTab,
  onOpenChannel,
  onOpenContextMenu,
  onHoverStart,
  onHoverEnd,
}: {
  video: YtVideo;
  hideAvatar?: boolean;
  progressSec?: number;
  onOpen: (v: YtVideo) => void;
  onOpenNewTab: (v: YtVideo) => void;
  onOpenChannel: (channelId: string, name?: string) => void;
  onOpenContextMenu?: (e: React.MouseEvent, v: YtVideo) => void;
  onHoverStart?: (v: YtVideo) => void;
  onHoverEnd?: () => void;
}) {
  const progressPct =
    !video.isLive && video.duration > 0 && progressSec > 3
      ? Math.min(100, (progressSec / video.duration) * 100)
      : 0;

  return (
    <article
      className="yt-card yt-st-card"
      data-yt-video-id={video.id}
      onMouseEnter={() => onHoverStart?.(video)}
      onMouseLeave={() => onHoverEnd?.()}
      onContextMenu={(e) => {
        if (!onOpenContextMenu) return;
        e.preventDefault();
        onOpenContextMenu(e, video);
      }}
    >
      <div className="yt-st-thumb-wrap">
        <button
          type="button"
          className="yt-thumb-btn yt-st-thumb-btn"
          aria-label={`Xem ${video.title}`}
          onClick={(e) => {
            if (e.ctrlKey || e.metaKey) onOpenNewTab(video);
            else onOpen(video);
          }}
          onAuxClick={(e) => {
            if (e.button === 1) {
              e.preventDefault();
              onOpenNewTab(video);
            }
          }}
        >
          <YtImage src={video.thumbnail} loading="lazy" />
          {video.isLive ? (
            <span className="yt-duration is-live yt-st-badge-live">TRỰC TIẾP</span>
          ) : video.duration > 0 ? (
            <span className="yt-duration yt-st-badge-dur tabular-nums">
              {time(video.duration)}
            </span>
          ) : null}
          {progressPct > 0 && (
            <span className="yt-st-progress-track" aria-hidden="true">
              <span style={{ width: `${progressPct}%` }} />
            </span>
          )}
        </button>

        <button
          type="button"
          className="yt-st-card-newtab-btn"
          aria-label={`Mở ${video.title} trong tab mới`}
          title="Mở trong tab mới"
          onClick={(e) => {
            e.stopPropagation();
            onOpenNewTab(video);
          }}
        >
          <Plus size={14} />
        </button>
      </div>

      <div className="yt-st-card-body">
        {!hideAvatar && (
          <button
            type="button"
            className="yt-avatar-btn yt-st-card-avatar"
            aria-label={`Mở kênh ${video.channelName}`}
            onClick={() => onOpenChannel(video.channelId, video.channelName)}
          >
            {video.channelAvatar ? (
              <YtImage src={video.channelAvatar} loading="lazy" />
            ) : (
              <span>{video.channelName.slice(0, 1).toUpperCase()}</span>
            )}
          </button>
        )}

        <div className="yt-st-card-meta">
          <button
            type="button"
            className="yt-st-card-title"
            onClick={(e) => {
              if (e.ctrlKey || e.metaKey) onOpenNewTab(video);
              else onOpen(video);
            }}
            onAuxClick={(e) => {
              if (e.button === 1) {
                e.preventDefault();
                onOpenNewTab(video);
              }
            }}
          >
            {video.isLive && (
              <span className="yt-st-live-prefix-dot" aria-hidden="true" />
            )}
            {video.title}
          </button>

          {!hideAvatar && (
            <button
              type="button"
              className="yt-st-card-channel"
              onClick={() => onOpenChannel(video.channelId, video.channelName)}
            >
              <span>{video.channelName}</span>
              {video.channelVerified && (
                <CheckCircle2 size={12} aria-hidden="true" />
              )}
            </button>
          )}

          <div className="yt-st-card-stats tabular-nums">
            {[
              formatViews(video.viewCount, video.isLive),
              video.isLive ? "" : video.publishedText,
            ]
              .filter(Boolean)
              .join(" · ")}
          </div>
        </div>

        <button
          type="button"
          className="yt-st-card-mobile-more"
          aria-label={`Tùy chọn cho ${video.title}`}
          onClick={(e) => {
            e.stopPropagation();
            if (onOpenContextMenu) {
              const r = e.currentTarget.getBoundingClientRect();
              onOpenContextMenu(
                { ...e, clientX: r.left, clientY: r.bottom } as React.MouseEvent,
                video,
              );
            } else {
              onOpenNewTab(video);
            }
          }}
        >
          <MoreVertical size={17} />
        </button>
      </div>
    </article>
  );
}

export function YouTubeSkeletonGrid({ count = 12, hideAvatar = false }: { count?: number; hideAvatar?: boolean }) {
  return (
    <div className={`yt-st-grid ${hideAvatar ? "is-channel-grid" : ""}`} aria-hidden="true">
      {Array.from({ length: count }).map((_, i) => (
        <div key={i} className="yt-st-skel-card">
          <div className="yt-st-skel-thumb" />
          <div className="yt-st-skel-body">
            {!hideAvatar && <div className="yt-st-skel-avatar" />}
            <div className="yt-st-skel-lines">
              <span className="is-w90" />
              <span className="is-w65" />
              <span className="is-w45" />
            </div>
          </div>
        </div>
      ))}
    </div>
  );
}

export function YouTubeCardContextMenu({
  menu,
  onClose,
  onOpenNewTab,
  onOpenChannel,
  onCopyLink,
}: {
  menu: CardMenuState | null;
  onClose: () => void;
  onOpenNewTab: (v: YtVideo) => void;
  onOpenChannel: (channelId: string, name?: string) => void;
  onCopyLink: (v: YtVideo) => void;
}) {
  useEffect(() => {
    if (!menu) return;
    const close = () => onClose();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("click", close);
    window.addEventListener("scroll", close, true);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("click", close);
      window.removeEventListener("scroll", close, true);
      window.removeEventListener("keydown", onKey);
    };
  }, [menu, onClose]);

  useBackHandler(() => {
    if (!menu) return false;
    onClose();
    return true;
  });

  if (!menu || typeof document === "undefined") return null;
  const rawX = Number.isFinite(menu.x) ? menu.x : 8;
  const rawY = Number.isFinite(menu.y) ? menu.y : 8;
  const clampedX = Math.min(rawX, window.innerWidth - 220);
  const clampedY = Math.min(rawY, window.innerHeight - 160);

  return createPortal(
    <div
      className="yt-st-ctx-menu"
      role="menu"
      style={{ left: `${Math.max(8, clampedX)}px`, top: `${Math.max(8, clampedY)}px` }}
      onClick={(e) => e.stopPropagation()}
    >
      <button
        type="button"
        role="menuitem"
        onClick={() => {
          onOpenNewTab(menu.video);
          onClose();
        }}
      >
        <Plus size={14} /> Mở trong tab mới
      </button>
      {menu.video.channelId && (
        <button
          type="button"
          role="menuitem"
          onClick={() => {
            onOpenChannel(menu.video.channelId, menu.video.channelName);
            onClose();
          }}
        >
          <Tv size={14} /> Mở kênh
        </button>
      )}
      <button
        type="button"
        role="menuitem"
        onClick={() => {
          onCopyLink(menu.video);
          onClose();
        }}
      >
        <Copy size={14} /> Sao chép liên kết
      </button>
    </div>,
    document.body,
  );
}

export function YouTubeHomeView({
  category,
  onSelectCategory,
  videos,
  loading,
  error,
  loadingMore,
  hasContinuation,
  progressMap,
  onLoadMore,
  onRetry,
  onOpenVideo,
  onOpenVideoNewTab,
  onOpenChannel,
  onOpenContextMenu,
  onHoverStart,
  onHoverEnd,
}: {
  category: string;
  onSelectCategory: (cat: string) => void;
  videos: YtVideo[];
  loading: boolean;
  error: string;
  loadingMore: boolean;
  hasContinuation: boolean;
  progressMap: Map<string, number>;
  onLoadMore: () => void;
  onRetry: () => void;
  onOpenVideo: (v: YtVideo) => void;
  onOpenVideoNewTab: (v: YtVideo) => void;
  onOpenChannel: (channelId: string, name?: string) => void;
  onOpenContextMenu: (e: React.MouseEvent, v: YtVideo) => void;
  onHoverStart: (v: YtVideo) => void;
  onHoverEnd: () => void;
}) {
  return (
    <div className="yt-st-feed-wrap">
      <div className="yt-st-chips-row" role="tablist" aria-label="Danh mục video">
        {HOME_CATEGORIES.map((cat) => {
          const active = category === cat.id;
          return (
            <button
              key={cat.id}
              type="button"
              role="tab"
              aria-selected={active}
              className={`yt-st-chip ${active ? "is-active" : ""}`}
              onClick={() => onSelectCategory(cat.id)}
            >
              {cat.label}
            </button>
          );
        })}
      </div>

      {error && (
        <div className="yt-st-error-box catalog-error">
          <p role="alert">{error}</p>
          <button type="button" className="yt-st-pill-btn" onClick={onRetry}>
            Thử lại
          </button>
        </div>
      )}

      {loading && videos.length === 0 ? (
        <YouTubeSkeletonGrid count={12} />
      ) : videos.length > 0 ? (
        <>
          <div className="yt-st-grid">
            {videos.map((v) => (
              <YouTubeVideoCard
                key={v.id}
                video={v}
                progressSec={progressMap.get(v.id) ?? 0}
                onOpen={onOpenVideo}
                onOpenNewTab={onOpenVideoNewTab}
                onOpenChannel={onOpenChannel}
                onOpenContextMenu={onOpenContextMenu}
                onHoverStart={onHoverStart}
                onHoverEnd={onHoverEnd}
              />
            ))}
          </div>
          {hasContinuation && (
            <div className="yt-st-load-more">
              <button
                type="button"
                className="yt-st-pill-btn"
                disabled={loading || loadingMore}
                onClick={onLoadMore}
              >
                {loadingMore ? "Đang tải thêm…" : "↓ Tải thêm video"}
              </button>
            </div>
          )}
        </>
      ) : !loading && !error ? (
        <div className="yt-st-empty">
          <Tv size={36} />
          <p>Chưa có video nào trong danh mục này.</p>
        </div>
      ) : null}
    </div>
  );
}

export function YouTubeSubscriptionsView({
  isMobile,
  subscriptions,
  selectedChannelId,
  onSelectChannel,
  videos,
  loading,
  error,
  channelPillLoading,
  loadingMore,
  hasContinuation,
  tvConnected,
  watchedIds,
  progressMap,
  lastUpdatedText,
  onLoadMore,
  onRetry,
  onRefresh,
  onSyncTv,
  onSignIn,
  onUnsubscribe,
  onOpenChannel,
  onOpenVideo,
  onOpenVideoNewTab,
  onOpenContextMenu,
  onHoverStart,
  onHoverEnd,
  includeShorts,
  onToggleShorts,
}: {
  isMobile: boolean;
  subscriptions: Subscription[];
  selectedChannelId: string | null;
  onSelectChannel: (channelId: string | null) => void;
  videos: YtVideo[];
  loading: boolean;
  error: string;
  channelPillLoading: boolean;
  loadingMore: boolean;
  hasContinuation: boolean;
  tvConnected: boolean;
  watchedIds: Set<string>;
  progressMap: Map<string, number>;
  lastUpdatedText: string;
  onLoadMore: () => void;
  onRetry: () => void;
  onRefresh: () => void;
  onSyncTv: () => void;
  onSignIn: () => void;
  onUnsubscribe: (sub: Subscription) => void;
  onOpenChannel: (channelId: string, name?: string) => void;
  onOpenVideo: (v: YtVideo) => void;
  onOpenVideoNewTab: (v: YtVideo) => void;
  onOpenContextMenu: (e: React.MouseEvent, v: YtVideo) => void;
  onHoverStart: (v: YtVideo) => void;
  onHoverEnd: () => void;
  includeShorts: boolean;
  onToggleShorts: (next: boolean) => void;
}) {
  const [contentFilter, setContentFilter] = useState<SubsContentFilter>("all");
  const [hideWatched, setHideWatched] = useState(false);
  const [dropdownOpen, setDropdownOpen] = useState(false);
  const [manageOpen, setManageOpen] = useState(false);
  const dropdownRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!dropdownOpen) return;
    const onDocClick = (e: MouseEvent) => {
      if (!dropdownRef.current?.contains(e.target as Node)) {
        setDropdownOpen(false);
      }
    };
    window.addEventListener("click", onDocClick);
    return () => window.removeEventListener("click", onDocClick);
  }, [dropdownOpen]);

  const selectedSub = subscriptions.find((s) => s.channelId === selectedChannelId);

  const filteredVideos = useMemo(() => {
    return videos.filter((v) => {
      if (hideWatched && watchedIds.has(v.id)) return false;
      if (contentFilter === "live") return v.isLive;
      if (contentFilter === "shorts") return !v.isLive && v.duration > 0 && v.duration <= 61;
      if (contentFilter === "videos") return !v.isLive && (v.duration === 0 || v.duration > 61);
      return true;
    });
  }, [videos, hideWatched, watchedIds, contentFilter]);

  const { todayVideos, olderVideos } = useMemo(() => {
    const cutoff = Math.floor(Date.now() / 1000) - 86400;
    const today: YtVideo[] = [];
    const older: YtVideo[] = [];
    for (const v of filteredVideos) {
      if (v.isLive || (v.publishedAt && v.publishedAt >= cutoff)) {
        today.push(v);
      } else {
        older.push(v);
      }
    }
    return { todayVideos: today, olderVideos: older };
  }, [filteredVideos]);

  if (subscriptions.length === 0 && !loading) {
    return (
      <div className="yt-st-empty">
        <Tv size={40} />
        <h2>Chưa có kênh đăng ký</h2>
        <p>Đăng nhập YouTube TV để đồng bộ kênh và xem feed mới nhất.</p>
        <button type="button" className="yt-st-cta-white" onClick={onSignIn}>
          <UserCircle2 size={16} /> Sign in
        </button>
      </div>
    );
  }

  return (
    <div className="yt-st-feed-wrap">
      {isMobile && subscriptions.length > 0 && (
        <div className="yt-st-subs-strip" role="list" aria-label="Danh sách kênh đã đăng ký">
          <button
            type="button"
            className={`yt-st-sub-avatar-pill ${selectedChannelId === null ? "is-active" : ""}`}
            onClick={() => onSelectChannel(null)}
          >
            <span className="yt-st-sub-avatar-all">Tất cả</span>
          </button>
          {subscriptions.map((sub) => (
            <button
              key={sub.channelId}
              type="button"
              className={`yt-st-sub-avatar-pill ${selectedChannelId === sub.channelId ? "is-active" : ""}`}
              onClick={() =>
                onSelectChannel(selectedChannelId === sub.channelId ? null : sub.channelId)
              }
            >
              {sub.avatar ? (
                <YtImage src={sub.avatar} loading="lazy" />
              ) : (
                <span className="yt-st-sub-initial">{sub.name.slice(0, 1).toUpperCase()}</span>
              )}
              <span>{sub.name}</span>
            </button>
          ))}
        </div>
      )}

      <div className="yt-st-subs-toolbar">
        <div className="yt-st-subs-toolbar-left">
          {!isMobile && (
            <div className="yt-st-dropdown-wrap" ref={dropdownRef}>
              <button
                type="button"
                className="yt-st-chip yt-st-channel-picker"
                aria-expanded={dropdownOpen}
                onClick={() => setDropdownOpen((v) => !v)}
              >
                <span>{selectedSub ? selectedSub.name : "Tất cả kênh"}</span>
                <ChevronDown size={14} />
              </button>
              {dropdownOpen && (
                <div className="yt-st-dropdown-menu" role="listbox">
                  <button
                    type="button"
                    role="option"
                    aria-selected={selectedChannelId === null}
                    className={selectedChannelId === null ? "is-active" : ""}
                    onClick={() => {
                      onSelectChannel(null);
                      setDropdownOpen(false);
                    }}
                  >
                    Tất cả kênh ({subscriptions.length})
                  </button>
                  {subscriptions.map((sub) => (
                    <button
                      key={sub.channelId}
                      type="button"
                      role="option"
                      aria-selected={selectedChannelId === sub.channelId}
                      className={selectedChannelId === sub.channelId ? "is-active" : ""}
                      onClick={() => {
                        onSelectChannel(sub.channelId);
                        setDropdownOpen(false);
                      }}
                    >
                      {sub.avatar ? (
                        <YtImage src={sub.avatar} />
                      ) : (
                        <span className="yt-st-dropdown-initial">
                          {sub.name.slice(0, 1).toUpperCase()}
                        </span>
                      )}
                      <span>{sub.name}</span>
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}

          <div className="yt-st-subs-chips">
            {(
              [
                ["all", "Tất cả"],
                ["videos", "Video"],
                ["shorts", "Shorts"],
                ["live", "Trực tiếp"],
              ] as Array<[SubsContentFilter, string]>
            ).map(([id, label]) => (
              <button
                key={id}
                type="button"
                className={`yt-st-chip ${contentFilter === id ? "is-active" : ""}`}
                onClick={() => {
                  setContentFilter(id);
                  if (id === "shorts" && !tvConnected && !includeShorts) {
                    onToggleShorts(true);
                  }
                }}
              >
                {label}
              </button>
            ))}
            {isMobile && (
              <>
                <button
                  type="button"
                  className={`yt-st-chip ${hideWatched ? "is-active" : ""}`}
                  aria-pressed={hideWatched}
                  onClick={() => setHideWatched((v) => !v)}
                >
                  {hideWatched ? <Eye size={13} /> : <EyeOff size={13} />}
                  <span>Ẩn đã xem</span>
                </button>
                <button
                  type="button"
                  className={`yt-st-chip ${manageOpen ? "is-active" : ""}`}
                  onClick={() => setManageOpen((v) => !v)}
                >
                  <Users size={13} />
                  <span>Quản lý</span>
                </button>
              </>
            )}
          </div>
        </div>

        {!isMobile && (
          <div className="yt-st-subs-toolbar-right">
            {lastUpdatedText && (
              <span className="yt-st-updated-text">{lastUpdatedText}</span>
            )}
            <button
              type="button"
              className={`yt-st-pill-btn ${hideWatched ? "is-toggled" : ""}`}
              aria-pressed={hideWatched}
              onClick={() => setHideWatched((v) => !v)}
            >
              {hideWatched ? <Eye size={14} /> : <EyeOff size={14} />}
              <span>Ẩn đã xem</span>
            </button>
            <button type="button" className="yt-st-pill-btn" onClick={onRefresh}>
              <RefreshCw size={13} />
              <span>Làm mới</span>
            </button>
            <button
              type="button"
              className={`yt-st-pill-btn ${manageOpen ? "is-toggled" : ""}`}
              onClick={() => setManageOpen((v) => !v)}
            >
              <Users size={14} />
              <span>Quản lý</span>
            </button>
          </div>
        )}
      </div>

      {manageOpen && (
        <section className="yt-st-manage-panel" aria-label="Quản lý kênh đăng ký">
          <div className="yt-st-manage-head">
            <strong>Kênh đã đăng ký ({subscriptions.length})</strong>
            <div className="yt-st-manage-actions">
              {tvConnected && (
                <button type="button" className="yt-st-pill-btn" onClick={onSyncTv}>
                  <RefreshCw size={13} /> Đồng bộ YouTube TV
                </button>
              )}
              <button
                type="button"
                className="yt-st-icon-btn"
                aria-label="Đóng quản lý kênh"
                onClick={() => setManageOpen(false)}
              >
                <X size={16} />
              </button>
            </div>
          </div>
          <div className="yt-st-manage-grid">
            {subscriptions.map((sub) => (
              <div key={sub.channelId} className="yt-st-manage-row">
                <button
                  type="button"
                  className="yt-st-manage-channel"
                  onClick={() => {
                    setManageOpen(false);
                    onOpenChannel(sub.channelId, sub.name);
                  }}
                >
                  {sub.avatar ? (
                    <YtImage src={sub.avatar} />
                  ) : (
                    <span className="yt-st-sub-initial">{sub.name.slice(0, 1).toUpperCase()}</span>
                  )}
                  <span>{sub.name}</span>
                </button>
                <button
                  type="button"
                  className="yt-st-pill-btn"
                  onClick={() => onUnsubscribe(sub)}
                >
                  Hủy
                </button>
              </div>
            ))}
          </div>
        </section>
      )}

      {selectedChannelId && (
        <div className="yt-st-selected-ch-bar">
          <span>Đang lọc theo: <strong>{selectedSub?.name || selectedChannelId}</strong></span>
          <button
            type="button"
            className="yt-st-pill-btn"
            onClick={() => onOpenChannel(selectedChannelId, selectedSub?.name)}
          >
            Xem kênh
          </button>
        </div>
      )}

      {error && (
        <div className="yt-st-error-box catalog-error">
          <p role="alert">{error}</p>
          <button type="button" className="yt-st-pill-btn" onClick={onRetry}>
            Thử lại
          </button>
        </div>
      )}

      {(loading || channelPillLoading) && filteredVideos.length === 0 ? (
        <YouTubeSkeletonGrid count={12} />
      ) : filteredVideos.length > 0 ? (
        <>
          {todayVideos.length > 0 && (
            <section className="yt-st-group-section">
              <h2 className="yt-st-group-heading">Hôm nay</h2>
              <div className="yt-st-grid">
                {todayVideos.map((v) => (
                  <YouTubeVideoCard
                    key={v.id}
                    video={v}
                    progressSec={progressMap.get(v.id) ?? 0}
                    onOpen={onOpenVideo}
                    onOpenNewTab={onOpenVideoNewTab}
                    onOpenChannel={onOpenChannel}
                    onOpenContextMenu={onOpenContextMenu}
                    onHoverStart={onHoverStart}
                    onHoverEnd={onHoverEnd}
                  />
                ))}
              </div>
            </section>
          )}
          {olderVideos.length > 0 && (
            <section className="yt-st-group-section">
              {todayVideos.length > 0 && (
                <h2 className="yt-st-group-heading">Trước đó</h2>
              )}
              <div className="yt-st-grid">
                {olderVideos.map((v) => (
                  <YouTubeVideoCard
                    key={v.id}
                    video={v}
                    progressSec={progressMap.get(v.id) ?? 0}
                    onOpen={onOpenVideo}
                    onOpenNewTab={onOpenVideoNewTab}
                    onOpenChannel={onOpenChannel}
                    onOpenContextMenu={onOpenContextMenu}
                    onHoverStart={onHoverStart}
                    onHoverEnd={onHoverEnd}
                  />
                ))}
              </div>
            </section>
          )}
          {hasContinuation && (
            <div className="yt-st-load-more">
              <button
                type="button"
                className="yt-st-pill-btn"
                disabled={loading || loadingMore}
                onClick={onLoadMore}
              >
                {loadingMore ? "Đang tải thêm…" : "↓ Tải thêm video cũ hơn"}
              </button>
            </div>
          )}
        </>
      ) : !loading && !error ? (
        <div className="yt-st-empty">
          <p>Không có video phù hợp với bộ lọc hiện tại.</p>
        </div>
      ) : null}
    </div>
  );
}

export function YouTubeHistoryView({
  tvConnected,
  cloudHistory,
  localHistory,
  searchHistory,
  paused,
  loading,
  error,
  loadingMore,
  hasContinuation,
  onLoadMore,
  onRetry,
  onRefresh,
  onSignIn,
  onOpenVideo,
  onOpenVideoNewTab,
  onOpenChannel,
  onRunSearch,
  onRemoveWatch,
  onClearWatch,
  onTogglePaused,
  onRemoveSearch,
  onClearSearches,
}: {
  tvConnected: boolean;
  cloudHistory: YtFeedResult | undefined;
  localHistory: YtHistoryItem[];
  searchHistory: YtSearchHistoryItem[];
  paused: boolean;
  loading: boolean;
  error: string;
  loadingMore: boolean;
  hasContinuation: boolean;
  onLoadMore: () => void;
  onRetry: () => void;
  onRefresh?: () => void;
  onSignIn: () => void;
  onOpenVideo: (v: YtVideo) => void;
  onOpenVideoNewTab: (v: YtVideo) => void;
  onOpenChannel: (channelId: string, name?: string) => void;
  onRunSearch: (q: string) => void;
  onRemoveWatch: (videoId: string) => void;
  onClearWatch: () => void;
  onTogglePaused: () => void;
  onRemoveSearch: (query: string) => void;
  onClearSearches: () => void;
}) {
  const [subTab, setSubTab] = useState<HistorySubTab>("youtube");
  const [filterQuery, setFilterQuery] = useState("");

  const normFilter = filterQuery.trim().toLowerCase();

  const progressMap = useMemo(() => {
    const m = new Map<string, number>();
    for (const item of localHistory) {
      if (item.progressSec > 0) m.set(item.id, item.progressSec);
    }
    return m;
  }, [localHistory]);

  const localIdSet = useMemo(
    () => new Set(localHistory.map((item) => item.id)),
    [localHistory],
  );

  const ytRows = useMemo(() => {
    let source: YtVideo[];
    if (tvConnected && cloudHistory?.videos?.length) {
      const cloudIds = new Set(cloudHistory.videos.map((v) => v.id));
      const newerLocal = localHistory.filter((item) => !cloudIds.has(item.id));
      source = newerLocal.length > 0 ? [...newerLocal, ...cloudHistory.videos] : cloudHistory.videos;
    } else {
      source = localHistory;
    }
    if (!normFilter) return source;
    return source.filter(
      (v) =>
        v.title.toLowerCase().includes(normFilter) ||
        v.channelName.toLowerCase().includes(normFilter),
    );
  }, [tvConnected, cloudHistory, localHistory, normFilter]);

  const localRows = useMemo(() => {
    if (!normFilter) return localHistory;
    return localHistory.filter(
      (v) =>
        v.title.toLowerCase().includes(normFilter) ||
        v.channelName.toLowerCase().includes(normFilter),
    );
  }, [localHistory, normFilter]);

  const searchRows = useMemo(() => {
    if (!normFilter) return searchHistory;
    return searchHistory.filter((s) => s.query.toLowerCase().includes(normFilter));
  }, [searchHistory, normFilter]);

  const renderVideoRow = (v: YtVideo, removable: boolean) => {
    const prog = progressMap.get(v.id) ?? 0;
    const pct =
      !v.isLive && v.duration > 0 && prog > 3
        ? Math.min(100, (prog / v.duration) * 100)
        : 0;
    return (
      <article key={v.id} className="yt-st-history-row">
        <button
          type="button"
          className="yt-st-history-thumb"
          aria-label={`Xem ${v.title}`}
          onClick={(e) => {
            if (e.ctrlKey || e.metaKey) onOpenVideoNewTab(v);
            else onOpenVideo(v);
          }}
          onAuxClick={(e) => {
            if (e.button === 1) {
              e.preventDefault();
              onOpenVideoNewTab(v);
            }
          }}
        >
          <YtImage src={v.thumbnail} loading="lazy" />
          {v.isLive ? (
            <span className="yt-duration is-live yt-st-badge-live">TRỰC TIẾP</span>
          ) : v.duration > 0 ? (
            <span className="yt-duration yt-st-badge-dur tabular-nums">
              {time(v.duration)}
            </span>
          ) : null}
          {pct > 0 && (
            <span className="yt-st-progress-track" aria-hidden="true">
              <span style={{ width: `${pct}%` }} />
            </span>
          )}
        </button>

        <div className="yt-st-history-info">
          <button
            type="button"
            className="yt-st-history-title"
            onClick={() => onOpenVideo(v)}
          >
            {v.title}
          </button>
          <div className="yt-st-card-stats tabular-nums">
            {[formatViews(v.viewCount, v.isLive), v.isLive ? "" : v.publishedText]
              .filter(Boolean)
              .join(" · ")}
          </div>
          <button
            type="button"
            className="yt-st-history-channel"
            onClick={() => onOpenChannel(v.channelId, v.channelName)}
          >
            {v.channelAvatar ? (
              <YtImage src={v.channelAvatar} loading="lazy" />
            ) : (
              <span className="yt-st-sub-initial">{v.channelName.slice(0, 1).toUpperCase()}</span>
            )}
            <span>{v.channelName}</span>
          </button>
        </div>

        <div className="yt-st-history-row-actions">
          <button
            type="button"
            className="yt-st-icon-btn"
            aria-label={`Mở ${v.title} trong tab mới`}
            title="Mở trong tab mới"
            onClick={() => onOpenVideoNewTab(v)}
          >
            <Plus size={15} />
          </button>
          {removable && (
            <button
              type="button"
              className="yt-st-icon-btn"
              aria-label={`Xóa ${v.title} khỏi lịch sử thiết bị`}
              title="Xóa khỏi lịch sử thiết bị"
              onClick={() => onRemoveWatch(v.id)}
            >
              <X size={15} />
            </button>
          )}
        </div>
      </article>
    );
  };

  return (
    <div className="yt-st-history-layout">
      <div className="yt-st-history-main">
        <h1 className="yt-st-page-title">Lịch sử</h1>

        <div className="yt-st-chips-row" role="tablist" aria-label="Loại lịch sử">
          {(
            [
              ["youtube", "Lịch sử YouTube"],
              ["local", "Trên thiết bị này"],
              ["searches", "Tìm kiếm"],
            ] as Array<[HistorySubTab, string]>
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              role="tab"
              aria-selected={subTab === id}
              className={`yt-st-chip ${subTab === id ? "is-active" : ""}`}
              onClick={() => setSubTab(id)}
            >
              {label}
            </button>
          ))}
        </div>

        {subTab === "youtube" && !tvConnected && (
          <div className="yt-st-signin-banner">
            <div>
              <strong>Đồng bộ lịch sử YouTube TV</strong>
              <p>Đăng nhập để xem lịch sử xem từ tài khoản YouTube của bạn. Lịch sử trên máy vẫn hiển thị bên dưới.</p>
            </div>
            <button type="button" className="yt-st-cta-white" onClick={onSignIn}>
              <UserCircle2 size={16} /> Sign in
            </button>
          </div>
        )}

        {paused && (
          <div className="yt-st-paused-banner">
            <Pause size={15} />
            <span>Lịch sử xem & tìm kiếm trên thiết bị đang tạm dừng.</span>
          </div>
        )}

        {error && subTab === "youtube" && (
          <div className="yt-st-error-box catalog-error">
            <p role="alert">{error}</p>
            <button type="button" className="yt-st-pill-btn" onClick={onRetry}>
              Thử lại
            </button>
          </div>
        )}

        {subTab === "searches" ? (
          searchRows.length > 0 ? (
            <div className="yt-st-search-history-list">
              {searchRows.map((item) => (
                <div key={item.query} className="yt-st-search-history-row">
                  <button
                    type="button"
                    className="yt-st-search-history-main"
                    onClick={() => onRunSearch(item.query)}
                  >
                    <Search size={15} />
                    <span>{item.query}</span>
                    <small>{formatRelativeTimestamp(item.searchedAt)}</small>
                  </button>
                  <button
                    type="button"
                    className="yt-st-icon-btn"
                    aria-label={`Xóa từ khóa ${item.query}`}
                    onClick={() => onRemoveSearch(item.query)}
                  >
                    <X size={15} />
                  </button>
                </div>
              ))}
            </div>
          ) : (
            <div className="yt-st-empty">
              <Search size={32} />
              <p>Chưa có lịch sử tìm kiếm nào.</p>
            </div>
          )
        ) : loading && (subTab === "youtube" ? ytRows.length === 0 : localRows.length === 0) ? (
          <div className="yt-st-history-list">
            <p role="status" className="muted">Đang tải lịch sử…</p>
          </div>
        ) : (subTab === "youtube" ? ytRows : localRows).length > 0 ? (
          <>
            <div className="yt-st-history-list">
              {(subTab === "youtube" ? ytRows : localRows).map((v) =>
                renderVideoRow(v, subTab === "local" || !tvConnected || localIdSet.has(v.id)),
              )}
            </div>
            {subTab === "youtube" && tvConnected && hasContinuation && (
              <div className="yt-st-load-more">
                <button
                  type="button"
                  className="yt-st-pill-btn"
                  disabled={loading || loadingMore}
                  onClick={onLoadMore}
                >
                  {loadingMore ? "Đang tải thêm…" : "↓ Tải thêm lịch sử"}
                </button>
              </div>
            )}
          </>
        ) : (
          <div className="yt-st-empty">
            <History size={34} />
            <p>
              {normFilter
                ? "Không tìm thấy mục nào khớp từ khóa."
                : "Chưa có video nào trong lịch sử xem."}
            </p>
          </div>
        )}
      </div>

      <aside className="yt-st-history-side" aria-label="Quản lý lịch sử">
        <div className="yt-st-history-search-wrap">
          <Search size={14} />
          <input
            type="search"
            aria-label="Tìm trong lịch sử"
            placeholder="Tìm trong lịch sử"
            value={filterQuery}
            onChange={(e) => setFilterQuery(e.target.value)}
          />
          {filterQuery && (
            <button
              type="button"
              className="yt-st-search-clear"
              aria-label="Xóa lọc lịch sử"
              onClick={() => setFilterQuery("")}
            >
              <X size={13} />
            </button>
          )}
        </div>

        <div className="yt-st-history-actions">
          <p className="yt-st-history-scope-note muted">
            Các nút xóa dưới đây chỉ xóa trên thiết bị này, không xóa lịch sử trên tài khoản YouTube.
          </p>
          {onRefresh && (
            <button
              type="button"
              className="yt-st-pill-btn is-block"
              disabled={loading}
              onClick={onRefresh}
            >
              <RefreshCw size={15} />
              <span>{loading ? "Đang đồng bộ…" : "Làm mới lịch sử"}</span>
            </button>
          )}
          <button type="button" className="yt-st-pill-btn is-block" onClick={onClearWatch}>
            <Trash2 size={15} />
            <span>Xóa lịch sử trên thiết bị</span>
          </button>
          <button type="button" className="yt-st-pill-btn is-block" onClick={onTogglePaused}>
            {paused ? <Play size={15} /> : <Pause size={15} />}
            <span>{paused ? "Tiếp tục lưu lịch sử" : "Tạm dừng lịch sử xem"}</span>
          </button>
          <button type="button" className="yt-st-pill-btn is-block" onClick={onClearSearches}>
            <Trash2 size={15} />
            <span>Xóa lịch sử tìm kiếm</span>
          </button>
        </div>
      </aside>
    </div>
  );
}

export function YouTubeSearchView({
  isMobile,
  query,
  searchKind,
  onChangeKind,
  result,
  loading,
  error,
  subIds,
  progressMap,
  onRetry,
  onOpenVideo,
  onOpenVideoNewTab,
  onOpenChannel,
  onToggleSubscribe,
  onOpenContextMenu,
}: {
  isMobile: boolean;
  query: string;
  searchKind: YtSearchKind;
  onChangeKind: (kind: YtSearchKind) => void;
  result: YtFeedResult | undefined;
  loading: boolean;
  error: string;
  subIds: Set<string>;
  progressMap: Map<string, number>;
  onRetry: () => void;
  onOpenVideo: (v: YtVideo) => void;
  onOpenVideoNewTab: (v: YtVideo) => void;
  onOpenChannel: (channelId: string, name?: string) => void;
  onToggleSubscribe: (ch: { channelId: string; name: string; avatar?: string; handle?: string | null }) => void;
  onOpenContextMenu: (e: React.MouseEvent, v: YtVideo) => void;
}) {
  return (
    <div className="yt-st-search-page">
      <div className="yt-st-search-header">
        <div className="yt-st-chips-row" role="tablist" aria-label="Loại tìm kiếm YouTube">
          <button
            type="button"
            role="tab"
            aria-selected={searchKind === "videos"}
            className={`yt-st-chip ${searchKind === "videos" ? "is-active" : ""}`}
            onClick={() => onChangeKind("videos")}
          >
            Video
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={searchKind === "channels"}
            className={`yt-st-chip ${searchKind === "channels" ? "is-active" : ""}`}
            onClick={() => onChangeKind("channels")}
          >
            Kênh
          </button>
        </div>
        <span className="yt-st-search-caption">
          Kết quả cho “<strong>{query}</strong>”
        </span>
      </div>

      {error && (
        <div className="yt-st-error-box catalog-error">
          <p role="alert">{error}</p>
          <button type="button" className="yt-st-pill-btn" onClick={onRetry}>
            Thử lại
          </button>
        </div>
      )}

      {loading && !result && (
        <p role="status" className="muted my-4">Đang tìm kiếm…</p>
      )}

      {searchKind === "channels" && result && (
        <div className="yt-st-search-channels">
          {result.channels.map((ch: YtChannel) => {
            const isSub = subIds.has(ch.id);
            return (
              <div key={ch.id} className="yt-st-channel-result-row">
                <button
                  type="button"
                  className="yt-st-channel-result-thumb"
                  onClick={() => onOpenChannel(ch.id, ch.name)}
                >
                  {ch.avatar ? (
                    <YtImage src={ch.avatar} loading="lazy" />
                  ) : (
                    <span className="yt-st-sub-initial">{ch.name.slice(0, 1).toUpperCase()}</span>
                  )}
                </button>
                <button
                  type="button"
                  className="yt-st-channel-result-meta"
                  onClick={() => onOpenChannel(ch.id, ch.name)}
                >
                  <strong>
                    {ch.name}
                    {ch.verified && <CheckCircle2 size={14} />}
                  </strong>
                  <small>
                    {[ch.handle, formatSubsCount(ch.subscriberCount)]
                      .filter(Boolean)
                      .join(" · ")}
                  </small>
                  {ch.description && <p>{ch.description}</p>}
                </button>
                <button
                  type="button"
                  className={isSub ? "yt-st-sub-btn is-subbed" : "yt-st-cta-white"}
                  onClick={() =>
                    onToggleSubscribe({
                      channelId: ch.id,
                      name: ch.name,
                      avatar: ch.avatar,
                      handle: ch.handle,
                    })
                  }
                >
                  {isSub ? (
                    <>
                      <Bell size={14} /> Đã đăng ký
                    </>
                  ) : (
                    "Đăng ký"
                  )}
                </button>
              </div>
            );
          })}
          {!loading && result.channels.length === 0 && (
            <div className="yt-st-empty">
              <p>Không tìm thấy kênh phù hợp.</p>
            </div>
          )}
        </div>
      )}

      {searchKind === "videos" && result && (
        isMobile ? (
          <div className="yt-st-grid">
            {result.videos.map((v) => (
              <YouTubeVideoCard
                key={v.id}
                video={v}
                progressSec={progressMap.get(v.id) ?? 0}
                onOpen={onOpenVideo}
                onOpenNewTab={onOpenVideoNewTab}
                onOpenChannel={onOpenChannel}
                onOpenContextMenu={onOpenContextMenu}
              />
            ))}
          </div>
        ) : (
          <div className="yt-st-search-rows">
            {result.videos.map((v) => (
              <article
                key={v.id}
                className="yt-st-search-row"
                onContextMenu={(e) => {
                  e.preventDefault();
                  onOpenContextMenu(e, v);
                }}
              >
                <button
                  type="button"
                  className="yt-st-search-thumb"
                  aria-label={`Xem ${v.title}`}
                  onClick={(e) => {
                    if (e.ctrlKey || e.metaKey) onOpenVideoNewTab(v);
                    else onOpenVideo(v);
                  }}
                  onAuxClick={(e) => {
                    if (e.button === 1) {
                      e.preventDefault();
                      onOpenVideoNewTab(v);
                    }
                  }}
                >
                  <YtImage src={v.thumbnail} loading="lazy" />
                  {v.isLive ? (
                    <span className="yt-duration is-live yt-st-badge-live">TRỰC TIẾP</span>
                  ) : v.duration > 0 ? (
                    <span className="yt-duration yt-st-badge-dur tabular-nums">
                      {time(v.duration)}
                    </span>
                  ) : null}
                </button>

                <div className="yt-st-search-info">
                  <div className="yt-st-search-title-row">
                    <button
                      type="button"
                      className="yt-st-search-title"
                      onClick={(e) => {
                        if (e.ctrlKey || e.metaKey) onOpenVideoNewTab(v);
                        else onOpenVideo(v);
                      }}
                    >
                      {v.isLive && (
                        <span className="yt-st-live-prefix-dot" aria-hidden="true" />
                      )}
                      {v.title}
                    </button>
                    <button
                      type="button"
                      className="yt-st-icon-btn yt-st-row-newtab"
                      aria-label={`Mở ${v.title} trong tab mới`}
                      title="Mở trong tab mới"
                      onClick={() => onOpenVideoNewTab(v)}
                    >
                      <Plus size={15} />
                    </button>
                  </div>
                  <div className="yt-st-card-stats tabular-nums">
                    {[
                      formatViews(v.viewCount, v.isLive),
                      v.isLive ? "" : v.publishedText,
                    ]
                      .filter(Boolean)
                      .join(" · ")}
                  </div>
                  <button
                    type="button"
                    className="yt-st-history-channel"
                    onClick={() => onOpenChannel(v.channelId, v.channelName)}
                  >
                    {v.channelAvatar ? (
                      <YtImage src={v.channelAvatar} loading="lazy" />
                    ) : (
                      <span className="yt-st-sub-initial">
                        {v.channelName.slice(0, 1).toUpperCase()}
                      </span>
                    )}
                    <span>{v.channelName}</span>
                    {v.channelVerified && <CheckCircle2 size={12} />}
                  </button>
                </div>
              </article>
            ))}
          </div>
        )
      )}

      {!loading &&
        !error &&
        searchKind === "videos" &&
        result &&
        result.videos.length === 0 && (
          <div className="yt-st-empty">
            <p>Không tìm thấy video phù hợp.</p>
          </div>
        )}
    </div>
  );
}

export function YouTubeChannelView({
  channelPage,
  loading,
  error,
  isSubscribed,
  progressMap,
  onToggleSubscribe,
  onOpenVideo,
  onOpenVideoNewTab,
  onOpenContextMenu,
  onRetry,
}: {
  channelPage: YtChannelPage | null;
  loading: boolean;
  error: string;
  isSubscribed: boolean;
  progressMap: Map<string, number>;
  onToggleSubscribe: (ch: { channelId: string; name: string; avatar?: string; handle?: string | null }) => void;
  onOpenVideo: (v: YtVideo) => void;
  onOpenVideoNewTab: (v: YtVideo) => void;
  onOpenContextMenu: (e: React.MouseEvent, v: YtVideo) => void;
  onRetry: () => void;
}) {
  const [subTab, setSubTab] = useState<ChannelSubTab>("videos");
  const [sort, setSort] = useState<ChannelSort>("latest");
  const [bioExpanded, setBioExpanded] = useState(false);

  const displayed = useMemo(() => {
    const raw = channelPage?.videos ?? [];
    const filtered = raw.filter((v) =>
      subTab === "live" ? v.isLive : !v.isLive,
    );
    const list = filtered.length > 0 ? [...filtered] : [...raw];
    if (sort === "popular") {
      list.sort((a, b) => (b.viewCount ?? 0) - (a.viewCount ?? 0));
    } else if (sort === "oldest") {
      list.sort((a, b) => (a.publishedAt ?? 0) - (b.publishedAt ?? 0));
    } else {
      list.sort((a, b) => (b.publishedAt ?? 0) - (a.publishedAt ?? 0));
    }
    return list;
  }, [channelPage?.videos, subTab, sort]);

  if (loading && !channelPage) {
    return (
      <div className="yt-st-channel-page">
        <YouTubeSkeletonGrid count={8} hideAvatar />
      </div>
    );
  }

  if (error && !channelPage) {
    return (
      <div className="yt-st-channel-page">
        <div className="yt-st-error-box catalog-error">
          <p role="alert">{error}</p>
          <button type="button" className="yt-st-pill-btn" onClick={onRetry}>
            Thử lại
          </button>
        </div>
      </div>
    );
  }

  if (!channelPage) return null;
  const ch = channelPage.channel;
  const liveCount = channelPage.videos.filter((v) => v.isLive).length;

  return (
    <div className="yt-st-channel-page">
      {ch.banner && (
        <div className="yt-st-channel-banner">
          <YtImage src={ch.banner} />
        </div>
      )}

      <div className="yt-st-channel-head">
        <div className="yt-st-channel-avatar">
          {ch.avatar ? (
            <YtImage src={ch.avatar} />
          ) : (
            <span>{ch.name.slice(0, 1).toUpperCase()}</span>
          )}
        </div>
        <div className="yt-st-channel-meta">
          <h1>
            {ch.name}
            {ch.verified && <CheckCircle2 size={18} />}
          </h1>
          <p className="tabular-nums">
            {[
              ch.handle,
              formatSubsCount(ch.subscriberCount),
              ch.videoCount ? `${ch.videoCount} video` : "",
            ]
              .filter(Boolean)
              .join(" · ")}
          </p>
          {ch.description && (
            <div className="yt-st-channel-bio">
              <small className={bioExpanded ? "" : "is-clamped"}>{ch.description}</small>
              <button
                type="button"
                className="yt-st-bio-more"
                onClick={() => setBioExpanded((v) => !v)}
              >
                {bioExpanded ? "Thu gọn" : "Xem thêm"}
              </button>
            </div>
          )}
          <div className="yt-st-channel-actions">
            <button
              type="button"
              className={isSubscribed ? "yt-st-sub-btn is-subbed" : "yt-st-cta-white"}
              onClick={() =>
                onToggleSubscribe({
                  channelId: ch.id,
                  name: ch.name,
                  avatar: ch.avatar,
                  handle: ch.handle,
                })
              }
            >
              {isSubscribed ? (
                <>
                  <Check size={15} /> Đã đăng ký
                </>
              ) : (
                "Đăng ký"
              )}
            </button>
            <a
              href={`https://www.youtube.com/channel/${ch.id}`}
              target="_blank"
              rel="noreferrer"
              className="yt-st-icon-pill"
              aria-label="Mở kênh trên YouTube"
              title="Mở trên YouTube"
            >
              <ExternalLink size={14} />
            </a>
          </div>
        </div>
      </div>

      <div className="yt-st-channel-tabs" role="tablist">
        <button
          type="button"
          role="tab"
          aria-selected={subTab === "videos"}
          className={subTab === "videos" ? "is-active" : ""}
          onClick={() => setSubTab("videos")}
        >
          Video
        </button>
        {liveCount > 0 && (
          <button
            type="button"
            role="tab"
            aria-selected={subTab === "live"}
            className={subTab === "live" ? "is-active" : ""}
            onClick={() => setSubTab("live")}
          >
            Trực tiếp ({liveCount})
          </button>
        )}
      </div>

      <div className="yt-st-chips-row">
        {(
          [
            ["latest", "Mới nhất"],
            ["popular", "Phổ biến"],
            ["oldest", "Cũ nhất"],
          ] as Array<[ChannelSort, string]>
        ).map(([id, label]) => (
          <button
            key={id}
            type="button"
            className={`yt-st-chip ${sort === id ? "is-active" : ""}`}
            onClick={() => setSort(id)}
          >
            {label}
          </button>
        ))}
      </div>

      <div className="yt-st-grid is-channel-grid">
        {displayed.map((v) => (
          <YouTubeVideoCard
            key={v.id}
            video={v}
            hideAvatar
            progressSec={progressMap.get(v.id) ?? 0}
            onOpen={onOpenVideo}
            onOpenNewTab={onOpenVideoNewTab}
            onOpenChannel={() => {}}
            onOpenContextMenu={onOpenContextMenu}
          />
        ))}
      </div>
    </div>
  );
}
