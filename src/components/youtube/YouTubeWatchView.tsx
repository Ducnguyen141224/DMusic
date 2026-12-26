import {
  Check,
  CheckCircle2,
  ChevronDown,
  ExternalLink,
  Plus,
  Share2,
  ThumbsDown,
  ThumbsUp,
} from "lucide-react";
import type {
  YtCommentPage,
  YtVideo,
  YtWatchDetail,
} from "../../backend";
import { time } from "../../data";
import { applyDeArrow, type SponsorMode } from "../../youtubeExtras";
import { YouTubeLiveChat } from "../YouTubeLiveChat";
import { YtImage, formatSubsCount, formatViews } from "./helpers";

export type { SponsorMode };

export function YouTubeWatchView({
  isMobile,
  watching,
  watchDetail,
  displayTitle,
  channelId,
  channelName,
  channelAvatar,
  isSubscribed,
  liveStreamNow,
  theaterMode,
  playerSlotRef,
  chapters,
  onSeek,
  onOpenChannel,
  onToggleSubscribe,
  likeState,
  likeLabel,
  dislikeLabel,
  votePending,
  onVote,
  onShare,
  native,
  onOpenExternal,
  descExpanded,
  onToggleDesc,
  commentsOpen,
  onToggleComments,
  commentsPage,
  commentsSort,
  commentsLoading,
  onChangeCommentsSort,
  onLoadMoreComments,
  tvConnected,
  onSignIn,
  suppressLiveChat = false,
  onNotify,
  chatDraft = "",
  onChatDraftChange,
  chatSending = false,
  onChatSend,
  upNext,
  deArrowEnabled,
  deArrowMap,
  autoplay,
  onToggleAutoplay,
  onSelectVideo,
  onOpenVideoNewTab,
}: {
  isMobile: boolean;
  watching: YtVideo;
  watchDetail: YtWatchDetail | null;
  displayTitle: string;
  channelId: string;
  channelName: string;
  channelAvatar: string;
  isSubscribed: boolean;
  liveStreamNow: boolean;
  theaterMode: boolean;
  playerSlotRef: React.RefObject<HTMLDivElement | null>;
  chapters: Array<{ name: string; position: number }>;
  onSeek: (sec: number) => void;
  onOpenChannel: (channelId: string, name?: string) => void;
  onToggleSubscribe: () => void;
  likeState: "none" | "like" | "dislike";
  likeLabel: string;
  dislikeLabel: string;
  votePending: boolean;
  onVote: (kind: "like" | "dislike") => void;
  onShare: () => void;
  native: boolean;
  onOpenExternal: () => void;
  descExpanded: boolean;
  onToggleDesc: (next: boolean) => void;
  commentsOpen: boolean;
  onToggleComments: () => void;
  commentsPage: YtCommentPage | null;
  commentsSort: "top" | "newest";
  commentsLoading: boolean;
  onChangeCommentsSort: (sort: "top" | "newest") => void;
  onLoadMoreComments: () => void;
  tvConnected: boolean;
  onSignIn?: () => void;
  suppressLiveChat?: boolean;
  onNotify: (msg: string) => void;
  chatDraft?: string;
  onChatDraftChange?: (text: string) => void;
  chatSending?: boolean;
  onChatSend?: (text: string) => Promise<void>;
  upNext: YtVideo[];
  deArrowEnabled: boolean;
  deArrowMap: Record<string, { title?: string; thumbnailTime?: number; thumbnailUrl?: string }>;
  autoplay: boolean;
  onToggleAutoplay: () => void;
  onSelectVideo: (v: YtVideo) => void;
  onOpenVideoNewTab: (v: YtVideo) => void;
}) {
  return (
    <div className={`yt-st-watch-layout ${theaterMode ? "is-theater" : ""}`}>
      <div className="yt-st-watch-main">
        <div className="yt-player-wrap">
          <div ref={playerSlotRef} className="yt-player-slot" />
          {liveStreamNow && isMobile && !suppressLiveChat && (
            <YouTubeLiveChat
              key={watching.id}
              videoId={watching.id}
              channelId={channelId}
              isLive={liveStreamNow}
              viewerCount={watchDetail?.viewCount ?? watching.viewCount}
              canSend={tvConnected}
              variant="mobile-portrait"
              onSignIn={onSignIn}
              onNotify={onNotify}
              draftValue={chatDraft}
              onDraftChange={onChatDraftChange}
              sendingExternal={chatSending}
              onSendMessage={onChatSend}
            />
          )}
          {isMobile && chapters.length > 0 && (
            <div className="yt-chapters-strip" aria-label="Chương">
              {chapters.map((ch, idx) => (
                <button
                  key={`${ch.position}-${idx}`}
                  type="button"
                  className="yt-st-chip"
                  onClick={() => onSeek(ch.position)}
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

        <div className="yt-st-watch-info">
          <h1 className="yt-watch-title yt-st-watch-title">
            {liveStreamNow && (
              <span className="yt-st-watch-title-dot" aria-hidden="true" />
            )}
            {displayTitle}
          </h1>

          <div className="yt-st-watch-channel-bar">
            <div className="yt-st-watch-channel-left">
              <button
                type="button"
                className="yt-watch-channel-info yt-st-watch-channel-info"
                onClick={() => onOpenChannel(channelId, channelName)}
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
                      watching.channelVerified) && (
                      <CheckCircle2 size={14} className="shrink-0" />
                    )}
                  </strong>
                  <small className="tabular-nums">
                    {formatSubsCount(watchDetail?.channelSubscribers)}
                  </small>
                </span>
              </button>

              {channelId && (
                <button
                  type="button"
                  className={isSubscribed ? "yt-st-sub-btn is-subbed" : "yt-st-cta-white"}
                  onClick={onToggleSubscribe}
                >
                  {isSubscribed ? (
                    <>
                      <Check size={15} /> Đã đăng ký
                    </>
                  ) : (
                    "Đăng ký"
                  )}
                </button>
              )}
            </div>

            <div className="yt-st-watch-actions">
              <span className="yt-st-action-pill yt-st-votes-pill">
                <button
                  type="button"
                  className={`yt-vote-part ${likeState === "like" ? "is-active" : ""}`}
                  aria-label="Thích video"
                  aria-pressed={likeState === "like"}
                  disabled={votePending}
                  onClick={() => onVote("like")}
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
                  onClick={() => onVote("dislike")}
                >
                  <ThumbsDown size={15} /> {dislikeLabel || ""}
                </button>
              </span>

              <button
                type="button"
                className="yt-st-action-pill"
                aria-label="Chia sẻ video"
                onClick={onShare}
              >
                <Share2 size={14} /> Chia sẻ
              </button>

              {native && (
                <button
                  type="button"
                  className="yt-st-action-pill"
                  aria-label="Mở trên YouTube"
                  onClick={onOpenExternal}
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
                if (!descExpanded && watchDetail?.description) {
                  onToggleDesc(true);
                }
              }}
            >
              <div className="yt-watch-stats-row tabular-nums">
                {[
                  formatViews(watchDetail?.viewCount ?? watching.viewCount, liveStreamNow),
                  liveStreamNow ? "" : watchDetail?.publishedText || watching.publishedText,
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
                      onToggleDesc(!descExpanded);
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
                  onClick={onToggleComments}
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
                      onClick={() => onChangeCommentsSort("top")}
                    >
                      Hàng đầu
                    </button>
                    <button
                      type="button"
                      className={commentsSort === "newest" ? "is-active" : ""}
                      onClick={() => onChangeCommentsSort("newest")}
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
                      className="yt-st-pill-btn yt-comments-more"
                      disabled={commentsLoading}
                      onClick={onLoadMoreComments}
                    >
                      {commentsLoading ? "Đang tải…" : "Tải thêm bình luận"}
                    </button>
                  )}
                </div>
              )}
            </section>
          )}
        </div>
      </div>

      <aside className="yt-st-watch-side" aria-label="Tiếp theo">
        {liveStreamNow && !isMobile && !suppressLiveChat && (
          <YouTubeLiveChat
            key={watching.id}
            videoId={watching.id}
            channelId={channelId}
            isLive={liveStreamNow}
            viewerCount={watchDetail?.viewCount ?? watching.viewCount}
            canSend={tvConnected}
            onSignIn={onSignIn}
            onNotify={onNotify}
            draftValue={chatDraft}
            onDraftChange={onChatDraftChange}
            sendingExternal={chatSending}
            onSendMessage={onChatSend}
          />
        )}

        <div className="yt-st-upnext-head">
          <h2>Tiếp theo</h2>
          <div className="yt-st-autoplay-label">
            <span>Tự động phát</span>
            <button
              type="button"
              role="switch"
              aria-checked={autoplay}
              aria-label="Tự động phát video tiếp theo"
              className={`yt-st-autoplay-toggle ${autoplay ? "is-on" : ""}`}
              onClick={onToggleAutoplay}
            >
              <span />
            </button>
          </div>
        </div>

        <div className="yt-st-next-list">
          {upNext.map((raw) => {
            const item = deArrowEnabled ? applyDeArrow(raw, deArrowMap[raw.id]) : raw;
            return (
              <div key={item.id} className="yt-st-next-item">
                <button
                  type="button"
                  className="yt-st-next-main"
                  onClick={(e) => {
                    if (e.ctrlKey || e.metaKey) onOpenVideoNewTab(item);
                    else onSelectVideo(item);
                  }}
                  onAuxClick={(e) => {
                    if (e.button === 1) {
                      e.preventDefault();
                      onOpenVideoNewTab(item);
                    }
                  }}
                >
                  <div className="yt-st-next-thumb">
                    <YtImage src={item.thumbnail} loading="lazy" />
                    {item.isLive ? (
                      <span className="yt-duration is-live yt-st-badge-live">TRỰC TIẾP</span>
                    ) : item.duration > 0 ? (
                      <span className="yt-duration yt-st-badge-dur tabular-nums">
                        {time(item.duration)}
                      </span>
                    ) : null}
                  </div>
                  <span className="yt-st-next-meta">
                    <strong>{item.title}</strong>
                    <small>{item.channelName}</small>
                    <small className="tabular-nums">
                      {[formatViews(item.viewCount, item.isLive), item.isLive ? "" : item.publishedText]
                        .filter(Boolean)
                        .join(" · ")}
                    </small>
                  </span>
                </button>
                <button
                  type="button"
                  className="yt-st-icon-btn yt-st-next-newtab"
                  aria-label={`Mở ${item.title} trong tab mới`}
                  title="Mở trong tab mới"
                  onClick={() => onOpenVideoNewTab(item)}
                >
                  <Plus size={14} />
                </button>
              </div>
            );
          })}
        </div>
      </aside>
    </div>
  );
}
