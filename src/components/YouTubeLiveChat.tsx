import {
  ChevronDown,
  ChevronUp,
  Crown,
  MessageSquare,
  Send,
  ShieldCheck,
  SlidersHorizontal,
  Sparkles,
  Users,
  X,
} from "lucide-react";
import { memo, useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { backend, backendMessage, native, type YtLiveChatMessage } from "../backend";
import { usePageVisible } from "../pageVisibility";
import { formatCompactCount } from "./youtube/helpers";

const DEMO_CHAT_MESSAGES: YtLiveChatMessage[] = [
  {
    id: "demo-chat-1",
    kind: "system",
    authorName: "YouTube",
    authorAvatar: "",
    badges: [],
    runs: [
      {
        kind: "text",
        text: "Chào mừng bạn đến với trò chuyện trực tiếp! Hãy giữ phép lịch sự khi trò chuyện.",
      },
    ],
    timestampText: "",
  },
  {
    id: "demo-chat-2",
    kind: "text",
    authorName: "Tui Tên Bô",
    authorAvatar: "",
    badges: [{ label: "Chủ kênh", iconUrl: "", kind: "owner" }],
    runs: [
      {
        kind: "text",
        text: "Anh em đang nghe rõ âm thanh chưa, vô bình luận giao lưu nha!",
      },
    ],
    timestampText: "20:28",
  },
  {
    id: "demo-chat-3",
    kind: "membership",
    authorName: "@MinhHoang",
    authorAvatar: "",
    badges: [{ label: "Hội viên", iconUrl: "", kind: "member" }],
    runs: [{ kind: "text", text: "Hội viên mới tháng 3 — chào cả phòng live!" }],
    timestampText: "20:29",
  },
  {
    id: "demo-chat-4",
    kind: "superchat",
    authorName: "@RamConNe",
    authorAvatar: "",
    badges: [{ label: "Hội viên", iconUrl: "", kind: "member" }],
    amount: "50.000 ₫",
    accentColor: "#e65100",
    runs: [{ kind: "text", text: "Ủng hộ Bô pha xử lý quá cháy!" }],
    timestampText: "20:30",
  },
  {
    id: "demo-chat-5",
    kind: "text",
    authorName: "@KhanhLinh",
    authorAvatar: "",
    badges: [],
    runs: [{ kind: "text", text: "Âm thanh nay trong với to rõ hơn hẳn luôn" }],
    timestampText: "20:31",
  },
];

const AVATAR_TONES = [
  "#e53935",
  "#8e24aa",
  "#3949ab",
  "#00897b",
  "#f4511e",
  "#d81b60",
  "#039be5",
  "#43a047",
] as const;

function avatarTone(name: string): string {
  let h = 0;
  for (let i = 0; i < name.length; i++) h = (h * 31 + name.charCodeAt(i)) | 0;
  return AVATAR_TONES[Math.abs(h) % AVATAR_TONES.length];
}

function formatChatTimestamp(text: string, usec?: string | null): string {
  if (text) return text;
  if (!usec) return "";
  const ms = Number(usec) / 1000;
  if (!Number.isFinite(ms) || ms <= 0) return "";
  const d = new Date(ms);
  return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
}

const ChatRow = memo(function ChatRow({
  msg,
  isSheetStyle,
}: {
  msg: YtLiveChatMessage;
  isSheetStyle: boolean;
}) {
  if (msg.kind === "system") {
    return (
      <div className="yt-chat-system">
        {msg.runs.map((r, i) =>
          r.kind === "text" ? <span key={i}>{r.text}</span> : null,
        )}
      </div>
    );
  }
  if (msg.kind === "superchat" || msg.kind === "membership") {
    return (
      <div
        className={`yt-chat-card is-${msg.kind}`}
        style={
          msg.accentColor
            ? { borderColor: `${msg.accentColor}88`, background: `${msg.accentColor}26` }
            : undefined
        }
      >
        <div className="yt-chat-card-top">
          <span className="yt-chat-avatar">
            {msg.authorAvatar ? (
              <img
                src={msg.authorAvatar}
                alt=""
                loading="lazy"
                decoding="async"
                referrerPolicy="no-referrer"
              />
            ) : (
              <span>{msg.authorName.replace(/^@/, "").slice(0, 1).toUpperCase()}</span>
            )}
          </span>
          <div className="yt-chat-card-meta">
            <strong>{msg.authorName}</strong>
            {msg.amount && <small>{msg.amount}</small>}
          </div>
        </div>
        {msg.runs.length > 0 && (
          <div className="yt-chat-card-text">
            {msg.runs.map((r, i) =>
              r.kind === "text" ? (
                <span key={i}>{r.text}</span>
              ) : (
                <img
                  key={i}
                  src={r.url}
                  alt={r.alt}
                  loading="lazy"
                  decoding="async"
                  className="yt-chat-emoji"
                  referrerPolicy="no-referrer"
                />
              ),
            )}
          </div>
        )}
      </div>
    );
  }

  const hasOwner = msg.badges.some((b) => b.kind === "owner");
  const hasMod = msg.badges.some((b) => b.kind === "moderator");
  const hasMember = msg.badges.some((b) => b.kind === "member");
  const formattedTime = !isSheetStyle
    ? formatChatTimestamp(msg.timestampText, msg.timestampUsec)
    : "";

  return (
    <div className="yt-chat-row">
      <span
        className="yt-chat-avatar"
        style={!msg.authorAvatar ? { background: avatarTone(msg.authorName) } : undefined}
      >
        {msg.authorAvatar ? (
          <img
            src={msg.authorAvatar}
            alt=""
            loading="lazy"
            decoding="async"
            referrerPolicy="no-referrer"
          />
        ) : (
          <span>{msg.authorName.replace(/^@/, "").slice(0, 1).toUpperCase()}</span>
        )}
      </span>
      <div className="yt-chat-content">
        <span
          className={`yt-chat-author ${hasOwner ? "is-owner" : hasMod ? "is-mod" : hasMember ? "is-member" : ""}`}
        >
          {msg.authorName}
          {msg.badges.map((b, bi) =>
            b.iconUrl ? (
              <img
                key={bi}
                src={b.iconUrl}
                alt={b.label}
                title={b.label}
                loading="lazy"
                decoding="async"
                className="yt-chat-badge-img"
                referrerPolicy="no-referrer"
              />
            ) : b.kind === "owner" ? (
              <Crown key={bi} size={11} aria-label={b.label} />
            ) : b.kind === "moderator" ? (
              <ShieldCheck key={bi} size={11} aria-label={b.label} />
            ) : (
              <Sparkles key={bi} size={11} aria-label={b.label} />
            ),
          )}
        </span>
        {formattedTime && <span className="yt-chat-time"> {formattedTime}</span>}
        <span className={isSheetStyle ? "yt-chat-text-inline" : "yt-chat-text"}>
          {msg.runs.map((r, i) =>
            r.kind === "text" ? (
              <span key={i}>{r.text}</span>
            ) : (
              <img
                key={i}
                src={r.url}
                alt={r.alt}
                loading="lazy"
                decoding="async"
                className="yt-chat-emoji"
                referrerPolicy="no-referrer"
              />
            ),
          )}
        </span>
      </div>
    </div>
  );
});

const ChatComposer = memo(function ChatComposer({
  videoId,
  channelId,
  initialDraft,
  onDraftChange,
  onSendMessage,
  externalSending = false,
  onDemoSend,
  onNotify,
}: {
  videoId: string;
  channelId: string;
  initialDraft: string;
  onDraftChange: (text: string) => void;
  onSendMessage?: (text: string) => Promise<void>;
  externalSending?: boolean;
  onDemoSend: (text: string) => void;
  onNotify?: (msg: string) => void;
}) {
  const [draft, setDraft] = useState(initialDraft);
  const [sending, setSending] = useState(false);
  const sendingRef = useRef(false);
  const sendSessionRef = useRef(0);
  const draftVersionRef = useRef(0);
  const isBusy = sending || externalSending;

  useEffect(() => {
    setDraft(initialDraft);
  }, [initialDraft, videoId, channelId]);

  useLayoutEffect(() => {
    return () => {
      sendSessionRef.current++;
    };
  }, []);

  return (
    <form
      className="yt-chat-composer"
      onSubmit={(e) => {
        e.preventDefault();
        const text = draft.trim();
        if (!text || sendingRef.current || externalSending) return;
        if (!native) {
          onDemoSend(text);
          setDraft("");
          onDraftChange("");
          return;
        }
        const session = sendSessionRef.current;
        const draftVersion = draftVersionRef.current;
        sendingRef.current = true;
        setSending(true);
        const promise = onSendMessage
          ? onSendMessage(text)
          : backend.ytTvSendLiveChat(channelId, videoId, text);
        void promise
          .then(() => {
            if (sendSessionRef.current !== session) return;
            if (draftVersionRef.current === draftVersion) {
              setDraft("");
              onDraftChange("");
            }
            if (!onSendMessage) {
              onNotify?.("Đã gửi tin nhắn vào trò chuyện trực tiếp.");
            }
          })
          .catch((err) => {
            if (sendSessionRef.current === session && !onSendMessage) {
              onNotify?.(backendMessage(err));
            }
          })
          .finally(() => {
            if (sendSessionRef.current !== session) return;
            sendingRef.current = false;
            setSending(false);
          });
      }}
    >
      <input
        type="text"
        maxLength={200}
        placeholder="Nhập tin nhắn…"
        aria-label="Nhập tin nhắn trực tiếp"
        value={draft}
        onChange={(e) => {
          draftVersionRef.current++;
          setDraft(e.target.value);
          onDraftChange(e.target.value);
        }}
      />
      <button
        type="submit"
        disabled={isBusy || !draft.trim()}
        aria-label="Gửi tin nhắn"
      >
        <Send size={15} />
      </button>
    </form>
  );
});

export const YouTubeLiveChat = memo(function YouTubeLiveChat({
  videoId,
  channelId,
  isLive,
  canSend = false,
  onNotify,
  defaultOpen = true,
  viewerCount = null,
  variant = "card",
  onClose,
  onSignIn,
  onAvailabilityChange,
  draftValue,
  onDraftChange,
  sendingExternal = false,
  onSendMessage,
}: {
  videoId: string;
  channelId?: string;
  isLive: boolean;
  canSend?: boolean;
  onNotify?: (msg: string) => void;
  defaultOpen?: boolean;
  viewerCount?: number | null;
  variant?: "card" | "mobile-portrait" | "fs-side";
  onClose?: () => void;
  onSignIn?: () => void;
  onAvailabilityChange?: (available: boolean) => void;
  draftValue?: string;
  onDraftChange?: (text: string) => void;
  sendingExternal?: boolean;
  onSendMessage?: (text: string) => Promise<void>;
}) {
  const [open, setOpen] = useState(defaultOpen);
  const [mode, setMode] = useState<"top" | "live">("live");
  const [modeMenuOpen, setModeMenuOpen] = useState(false);
  const [messages, setMessages] = useState<YtLiveChatMessage[]>(() =>
    native ? [] : DEMO_CHAT_MESSAGES,
  );
  const [available, setAvailable] = useState(!native || isLive);
  const [chatDisabled, setChatDisabled] = useState(false);
  const [isReplay, setIsReplay] = useState(false);
  const [hasContinuation, setHasContinuation] = useState(!native);
  const [chatError, setChatError] = useState(false);
  const [retrySeq, setRetrySeq] = useState(0);
  const [loading, setLoading] = useState(native);
  const [hasUnread, setHasUnread] = useState(false);
  const draftByKeyRef = useRef(new Map<string, string>());
  const draftKey = `${videoId}:${canSend ? "auth" : "ro"}`;
  const onAvailabilityChangeRef = useRef(onAvailabilityChange);
  onAvailabilityChangeRef.current = onAvailabilityChange;
  const resolvedInitialDraft =
    draftValue !== undefined ? draftValue : (draftByKeyRef.current.get(draftKey) ?? "");
  const handleDraftChange = useCallback(
    (text: string) => {
      if (text) draftByKeyRef.current.set(draftKey, text);
      else draftByKeyRef.current.delete(draftKey);
      onDraftChange?.(text);
    },
    [draftKey, onDraftChange],
  );

  const listRef = useRef<HTMLDivElement>(null);
  const pinnedToBottomRef = useRef(true);
  const contRef = useRef<string | null>(null);
  const modeContsRef = useRef<{ top?: string | null; live?: string | null }>({});
  const pollMsRef = useRef(2800);
  const seenIdsRef = useRef(new Set<string>());
  const consecutiveErrorsRef = useRef(0);
  const backoffStepRef = useRef(0);

  const scrollToBottom = useCallback(() => {
    const el = listRef.current;
    if (!el) return;
    el.scrollTop = el.scrollHeight;
    pinnedToBottomRef.current = true;
    setHasUnread(false);
  }, []);

  const handleDemoSend = useCallback(
    (text: string) => {
      setMessages((prev) => [
        ...prev,
        {
          id: `local-${Date.now()}`,
          kind: "text",
          authorName: "Bạn",
          authorAvatar: "",
          badges: [],
          runs: [{ kind: "text", text }],
          timestampText: "",
        },
      ]);
      requestAnimationFrame(scrollToBottom);
    },
    [scrollToBottom],
  );

  useEffect(() => {
    seenIdsRef.current.clear();
    contRef.current = null;
    modeContsRef.current = {};
    pollMsRef.current = 2800;
    pinnedToBottomRef.current = true;
    consecutiveErrorsRef.current = 0;
    backoffStepRef.current = 0;
    setHasUnread(false);
    setChatDisabled(false);
    setIsReplay(false);
    setChatError(false);
    setHasContinuation(!native);
    if (!native) {
      setMessages(isLive ? DEMO_CHAT_MESSAGES : []);
      setAvailable(isLive);
      setLoading(false);
      return;
    }
    setMessages([]);
    setAvailable(isLive);
    setLoading(true);
  }, [videoId, isLive]);

  const pageVisible = usePageVisible();
  useEffect(() => {
    if (!native || !open || !pageVisible) return;

    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;

    const appendBatch = (incoming: YtLiveChatMessage[]) => {
      if (!incoming.length) return;
      const fresh: YtLiveChatMessage[] = [];
      for (const m of incoming) {
        if (!seenIdsRef.current.has(m.id)) {
          seenIdsRef.current.add(m.id);
          fresh.push(m);
        }
      }
      if (!fresh.length) return;
      setMessages((prev) => {
        const merged = [...prev, ...fresh];
        if (merged.length > 150) {
          const trimmed = merged.slice(merged.length - 150);
          seenIdsRef.current = new Set(trimmed.map((x) => x.id));
          return trimmed;
        }
        return merged;
      });
      if (pinnedToBottomRef.current) {
        requestAnimationFrame(scrollToBottom);
      } else {
        setHasUnread(true);
      }
    };

    const poll = async (initialForMode: boolean) => {
      if (cancelled) return;
      try {
        const token = initialForMode
          ? (mode === "live"
              ? modeContsRef.current.live
              : modeContsRef.current.top) ?? null
          : contRef.current;
        const res = await backend.ytLiveChat(videoId, token, mode);
        if (cancelled) return;
        consecutiveErrorsRef.current = 0;
        backoffStepRef.current = 0;
        setChatError(false);
        setLoading(false);
        if (!res.available) {
          setChatDisabled(true);
          setIsReplay(false);
          setHasContinuation(false);
          contRef.current = null;
          if (seenIdsRef.current.size === 0) {
            setAvailable(false);
            onAvailabilityChangeRef.current?.(false);
          }
          return;
        }
        const replayMode = Boolean(res.isReplay);
        setIsReplay(replayMode);
        setChatDisabled(replayMode);
        setAvailable(true);
        onAvailabilityChangeRef.current?.(true);
        if (res.topContinuation) modeContsRef.current.top = res.topContinuation;
        if (res.liveContinuation) modeContsRef.current.live = res.liveContinuation;
        contRef.current = res.continuation ?? null;
        setHasContinuation(Boolean(contRef.current));
        pollMsRef.current = Math.max(1200, Math.min(5000, res.pollMs || 2000));
        // Always flush final batch BEFORE stopping/flagging missing continuation (N09).
        appendBatch(res.messages);
        if (!res.continuation && !replayMode) {
          if (seenIdsRef.current.size === 0) {
            setChatError(true);
          } else {
            setChatDisabled(true);
          }
          return;
        }
        if (contRef.current && !replayMode) {
          timer = setTimeout(() => void poll(false), pollMsRef.current);
        }
      } catch {
        if (cancelled) return;
        consecutiveErrorsRef.current += 1;
        backoffStepRef.current = Math.min(4, backoffStepRef.current + 1);
        if (consecutiveErrorsRef.current >= 2) {
          // Clear BOTH active and cached mode continuation tokens so expired tokens bootstrap fresh.
          contRef.current = null;
          modeContsRef.current[mode] = null;
          consecutiveErrorsRef.current = 0;
        }
        setLoading(false);
        setChatError(true);
        if (isLive) {
          const delayMs = Math.min(20000, 2000 * Math.pow(2, backoffStepRef.current));
          timer = setTimeout(() => void poll(!contRef.current), delayMs);
        }
      }
    };

    void poll(!contRef.current);
    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
    };
  }, [videoId, isLive, open, pageVisible, mode, retrySeq, scrollToBottom]);

  const isSheetStyle = variant === "mobile-portrait" || variant === "fs-side";
  const viewerLabel = viewerCount && viewerCount > 0 ? formatCompactCount(viewerCount) : "";
  const modeLabel = mode === "top" ? "Tin nhắn hàng đầu" : "Tất cả tin nhắn";
  const composerAllowed =
    isLive && !isReplay && available && !chatDisabled && (!native || hasContinuation);

  const retryLoad = () => {
    contRef.current = null;
    modeContsRef.current[mode] = null;
    consecutiveErrorsRef.current = 0;
    backoffStepRef.current = 0;
    setAvailable(true);
    setChatDisabled(false);
    setIsReplay(false);
    setChatError(false);
    setLoading(true);
    onAvailabilityChangeRef.current?.(true);
    setRetrySeq((n) => n + 1);
  };

  if (!available && !isLive) return null;

  if (variant === "mobile-portrait" && !open) {
    return (
      <button
        type="button"
        className="yt-chat-collapsed-bar"
        aria-label="Mở trò chuyện trực tiếp"
        onClick={() => setOpen(true)}
      >
        <span className="yt-chat-collapsed-left">
          <MessageSquare size={15} />
          <strong>Trò chuyện trực tiếp</strong>
          {viewerLabel && <span className="yt-chat-collapsed-count tabular-nums">{viewerLabel}</span>}
        </span>
        <span className="yt-chat-collapsed-cta">Xem</span>
      </button>
    );
  }

  return (
    <section
      className={`yt-live-chat ${isSheetStyle ? `is-${variant}` : ""} ${open ? "is-open" : "is-collapsed"}`}
      aria-label="Trò chuyện trực tiếp"
    >
      {variant === "mobile-portrait" && <span className="yt-chat-grabber" aria-hidden="true" />}
      <div className="yt-chat-head">
        <div className="yt-chat-title">
          <strong>Trò chuyện trực tiếp</strong>
          {isSheetStyle && (
            <span className="yt-chat-subtitle">
              <span>{modeLabel}</span>
              {viewerLabel && (
                <>
                  <span aria-hidden="true">·</span>
                  <Users size={11} aria-hidden="true" />
                  <span className="tabular-nums">{viewerLabel}</span>
                </>
              )}
            </span>
          )}
        </div>

        <div className="yt-chat-head-actions">
          {open && !isSheetStyle && (
            <div className="yt-chat-mode-switch" role="group" aria-label="Chế độ tin nhắn">
              <button
                type="button"
                className={mode === "top" ? "is-active" : ""}
                onClick={() => {
                  if (mode !== "top") {
                    contRef.current = null;
                    seenIdsRef.current.clear();
                    if (native) setMessages([]);
                    setMode("top");
                  }
                }}
              >
                Hàng đầu
              </button>
              <button
                type="button"
                className={mode === "live" ? "is-active" : ""}
                onClick={() => {
                  if (mode !== "live") {
                    contRef.current = null;
                    seenIdsRef.current.clear();
                    if (native) setMessages([]);
                    setMode("live");
                  }
                }}
              >
                Tất cả
              </button>
            </div>
          )}

          {open && isSheetStyle && (
            <div className="yt-chat-filter-wrap">
              <button
                type="button"
                className="yt-chat-toggle-btn"
                aria-label="Chọn chế độ trò chuyện"
                aria-expanded={modeMenuOpen}
                onClick={() => setModeMenuOpen((v) => !v)}
              >
                <SlidersHorizontal size={16} />
              </button>
              {modeMenuOpen && (
                <div className="yt-chat-mode-popover" role="menu">
                  <button
                    type="button"
                    role="menuitemradio"
                    aria-checked={mode === "top"}
                    className={mode === "top" ? "is-active" : ""}
                    onClick={() => {
                      setModeMenuOpen(false);
                      if (mode !== "top") {
                        contRef.current = null;
                        seenIdsRef.current.clear();
                        if (native) setMessages([]);
                        setMode("top");
                      }
                    }}
                  >
                    <strong>Tin nhắn hàng đầu</strong>
                    <small>Lọc bớt spam & tin nhắn ít liên quan</small>
                  </button>
                  <button
                    type="button"
                    role="menuitemradio"
                    aria-checked={mode === "live"}
                    className={mode === "live" ? "is-active" : ""}
                    onClick={() => {
                      setModeMenuOpen(false);
                      if (mode !== "live") {
                        contRef.current = null;
                        seenIdsRef.current.clear();
                        if (native) setMessages([]);
                        setMode("live");
                      }
                    }}
                  >
                    <strong>Tất cả tin nhắn</strong>
                    <small>Hiển thị mọi tin nhắn theo thời gian thực</small>
                  </button>
                </div>
              )}
            </div>
          )}

          {isSheetStyle ? (
            <button
              type="button"
              className="yt-chat-toggle-btn"
              aria-label="Đóng trò chuyện trực tiếp"
              onClick={() => {
                setModeMenuOpen(false);
                if (onClose) onClose();
                else setOpen(false);
              }}
            >
              <X size={18} />
            </button>
          ) : (
            <button
              type="button"
              className="yt-chat-toggle-btn"
              aria-expanded={open}
              aria-label={open ? "Thu gọn trò chuyện trực tiếp" : "Mở trò chuyện trực tiếp"}
              onClick={() => setOpen((v) => !v)}
            >
              {open ? <ChevronUp size={16} /> : <ChevronDown size={16} />}
            </button>
          )}
        </div>
      </div>

      {open && (
        <div className="yt-chat-body">
          <div
            ref={listRef}
            className="yt-chat-list"
            onScroll={(e) => {
              const el = e.currentTarget;
              const atBottom = el.scrollHeight - el.scrollTop - el.clientHeight < 42;
              pinnedToBottomRef.current = atBottom;
              if (atBottom && hasUnread) setHasUnread(false);
            }}
          >
            {loading && messages.length === 0 && (
              <p className="yt-chat-empty">Đang kết nối trò chuyện trực tiếp…</p>
            )}
            {!loading && (!available || chatError) && messages.length === 0 && (
              <div className="yt-chat-empty">
                <p>
                  {!available
                    ? "Trò chuyện trực tiếp hiện không khả dụng."
                    : "Không tải được trò chuyện trực tiếp lúc này."}
                </p>
                <button
                  type="button"
                  className="yt-st-pill-btn"
                  onClick={retryLoad}
                >
                  Thử lại
                </button>
              </div>
            )}
            {!loading && available && !chatError && messages.length === 0 && (
              <p className="yt-chat-empty">Chưa có tin nhắn nào trong luồng phát này.</p>
            )}

            {messages.map((msg) => (
              <ChatRow key={msg.id} msg={msg} isSheetStyle={isSheetStyle} />
            ))}
          </div>

          {hasUnread && (
            <button
              type="button"
              className="yt-chat-jump"
              onClick={scrollToBottom}
            >
              Tin nhắn mới ↓
            </button>
          )}

          {composerAllowed ? (canSend && channelId ? (
            <ChatComposer
              videoId={videoId}
              channelId={channelId}
              initialDraft={resolvedInitialDraft}
              onDraftChange={handleDraftChange}
              onSendMessage={onSendMessage}
              externalSending={sendingExternal}
              onDemoSend={handleDemoSend}
              onNotify={onNotify}
            />
          ) : isSheetStyle ? (
            <div className="yt-chat-composer is-readonly">
              <button
                type="button"
                className="yt-chat-signin-pill"
                onClick={onSignIn}
              >
                Đăng nhập để trò chuyện…
              </button>
            </div>
          ) : null) : isReplay ? (
            <div className="yt-chat-composer is-readonly">
              <span className="muted" style={{ fontSize: 12 }}>
                Đang xem lại trò chuyện trực tiếp (chỉ đọc).
              </span>
            </div>
          ) : chatDisabled && messages.length > 0 ? (
            <div className="yt-chat-composer is-readonly">
              <span className="muted" style={{ fontSize: 12 }}>
                Trò chuyện trực tiếp đã tạm tắt hoặc kết thúc.
              </span>
            </div>
          ) : null}
        </div>
      )}
    </section>
  );
});
