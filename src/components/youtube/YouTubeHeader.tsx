import {
  ArrowLeft,
  ArrowRight,
  Layers,
  LogOut,
  Menu,
  Plus,
  RefreshCw,
  RotateCw,
  Search,
  UserCircle2,
  X,
} from "lucide-react";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { android, type YtTvStatus } from "../../backend";
import { useBackHandler } from "../../backNavigation";

export function YouTubeHeader({
  isMobile,
  sidebarOpen,
  onToggleSidebar,
  canGoBack,
  canGoForward,
  onBack,
  onForward,
  onReload,
  reloading,
  onNewTab,
  onGoHome,
  tabCount,
  mobileTabsOpen,
  onToggleMobileTabs,
  searchInput,
  onSearchInputChange,
  onSearchSubmit,
  onClearSearch,
  suggestions,
  suggestOpen,
  onSuggestOpenChange,
  onPickSuggestion,
  tvStatus,
  tvPolling,
  tvDisconnecting,
  oauthSyncing,
  legacyOAuthPresent,
  onSignIn,
  onSyncChannels,
  onDisconnect,
  onDisconnectLegacyOAuth,
}: {
  isMobile: boolean;
  sidebarOpen: boolean;
  onToggleSidebar: () => void;
  canGoBack: boolean;
  canGoForward: boolean;
  onBack: () => void;
  onForward: () => void;
  onReload: () => void;
  reloading: boolean;
  onNewTab: () => void;
  onGoHome: () => void;
  tabCount: number;
  mobileTabsOpen: boolean;
  onToggleMobileTabs: () => void;
  searchInput: string;
  onSearchInputChange: (next: string) => void;
  onSearchSubmit: (raw: string) => void;
  onClearSearch: () => void;
  suggestions: string[];
  suggestOpen: boolean;
  onSuggestOpenChange: (open: boolean) => void;
  onPickSuggestion: (value: string) => void;
  tvStatus: YtTvStatus | null;
  tvPolling: boolean;
  tvDisconnecting: boolean;
  oauthSyncing: boolean;
  legacyOAuthPresent?: boolean;
  onSignIn: () => void;
  onSyncChannels: () => void;
  onDisconnect: () => void;
  onDisconnectLegacyOAuth?: () => void;
}) {
  const [avatarFailed, setAvatarFailed] = useState<string>();
  const [accountOpen, setAccountOpen] = useState(false);
  const accountRef = useRef<HTMLDivElement>(null);
  const searchRef = useRef<HTMLFormElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const showSuggestions = suggestOpen && suggestions.length > 0;

  useLayoutEffect(() => {
    const form = searchRef.current;
    const menu = menuRef.current;
    if (!android || !showSuggestions || !form || !menu) return;

    // The inline SurfaceView cuts a hole through .content-glass. Anchor the
    // menu outside it, within the part of the WebView above the keyboard.
    const viewport = window.visualViewport;
    const positionMenu = () => {
      const rect = form.getBoundingClientRect();
      const top = rect.bottom + 8;
      const bottom = viewport ? viewport.offsetTop + viewport.height : window.innerHeight;
      menu.style.left = `${rect.left}px`;
      menu.style.top = `${top}px`;
      menu.style.width = `${rect.width}px`;
      menu.style.maxHeight = `${Math.max(0, bottom - top - 8)}px`;
    };
    positionMenu();
    const observer = new ResizeObserver(positionMenu);
    observer.observe(form);
    window.addEventListener("resize", positionMenu);
    viewport?.addEventListener("resize", positionMenu);
    viewport?.addEventListener("scroll", positionMenu);
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", positionMenu);
      viewport?.removeEventListener("resize", positionMenu);
      viewport?.removeEventListener("scroll", positionMenu);
    };
  }, [showSuggestions, isMobile]);
  const account = tvStatus?.account ?? null;
  const avatarSrc =
    account?.avatar && account.avatar !== avatarFailed ? account.avatar : "";
  const initial = (account?.name || account?.handle || "Y")
    .trim()
    .charAt(0)
    .toUpperCase();

  useEffect(() => {
    if (!accountOpen) return;
    const onPointerDown = (e: PointerEvent) => {
      if (!accountRef.current?.contains(e.target as Node)) {
        setAccountOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setAccountOpen(false);
    };
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [accountOpen]);

  useBackHandler(() => {
    if (!accountOpen) return false;
    setAccountOpen(false);
    return true;
  });

  const renderAccountControl = () => {
    if (tvStatus?.connected) {
      return (
        <div className="yt-st-account-wrap" ref={accountRef}>
          <button
            type="button"
            className="yt-st-avatar-trigger"
            aria-label="Tài khoản YouTube"
            aria-expanded={accountOpen}
            aria-haspopup="dialog"
            title={account?.name || "Tài khoản YouTube"}
            onClick={() => setAccountOpen((v) => !v)}
          >
            {avatarSrc ? (
              <img
                src={avatarSrc}
                alt={account?.name || "Tài khoản YouTube"}
                referrerPolicy="no-referrer"
                onError={() => setAvatarFailed(avatarSrc)}
              />
            ) : (
              <span className="yt-st-avatar-monogram" aria-hidden="true">
                {initial}
              </span>
            )}
          </button>
          {accountOpen && (
            <div
              role="dialog"
              aria-label="Menu tài khoản YouTube"
              className="yt-st-account-popover is-native"
            >
              <div className="yt-st-account-head">
                {avatarSrc ? (
                  <img
                    src={avatarSrc}
                    alt=""
                    referrerPolicy="no-referrer"
                    className="yt-st-account-card-avatar"
                    onError={() => setAvatarFailed(avatarSrc)}
                  />
                ) : (
                  <span className="yt-st-account-card-monogram" aria-hidden="true">
                    {initial}
                  </span>
                )}
                <div className="yt-st-account-meta">
                  <strong>{account?.name || "Tài khoản YouTube"}</strong>
                  <small>{account?.handle || "Đã đăng nhập YouTube TV"}</small>
                </div>
              </div>
              <div className="popover-action-list">
                <button
                  type="button"
                  className="popover-action-btn"
                  disabled={oauthSyncing || tvDisconnecting}
                  onClick={() => {
                    setAccountOpen(false);
                    onSyncChannels();
                  }}
                >
                  <RefreshCw size={15} />{" "}
                  {oauthSyncing ? "Đang đồng bộ…" : "Đồng bộ kênh đăng ký"}
                </button>
                <button
                  type="button"
                  className="popover-action-btn is-danger"
                  disabled={tvDisconnecting}
                  onClick={() => {
                    setAccountOpen(false);
                    onDisconnect();
                  }}
                >
                  <LogOut size={15} /> Đăng xuất
                </button>
                {legacyOAuthPresent && onDisconnectLegacyOAuth && (
                  <button
                    type="button"
                    className="popover-action-btn is-danger"
                    onClick={() => {
                      setAccountOpen(false);
                      onDisconnectLegacyOAuth();
                    }}
                  >
                    <LogOut size={15} /> Gỡ OAuth Google cũ
                  </button>
                )}
              </div>
            </div>
          )}
        </div>
      );
    }

    return (
      <div className="yt-st-account-wrap" ref={accountRef}>
        <button
          type="button"
          className="yt-st-signin-btn"
          aria-label="Sign in"
          disabled={tvPolling || tvDisconnecting}
          onClick={onSignIn}
        >
          <UserCircle2 size={16} />
          <span>Sign in</span>
        </button>
        {legacyOAuthPresent && onDisconnectLegacyOAuth && (
          <button
            type="button"
            className="yt-st-pill-btn"
            style={{ marginLeft: 6 }}
            title="Xóa thông tin đăng nhập Google OAuth cũ từ bản <= v0.6.3"
            onClick={onDisconnectLegacyOAuth}
          >
            Gỡ OAuth cũ
          </button>
        )}
      </div>
    );
  };

  const suggestionMenu = showSuggestions && (
    <div
      ref={menuRef}
      className={android ? "yt-st-suggest-menu is-android" : "yt-st-suggest-menu"}
      role="listbox"
      aria-label="Gợi ý tìm kiếm"
    >
      {suggestions.map((s) => (
        <button
          key={s}
          type="button"
          role="option"
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => onPickSuggestion(s)}
        >
          <Search size={14} />
          <span>{s}</span>
        </button>
      ))}
    </div>
  );

  const renderSearchBar = () => (
    <form
      ref={searchRef}
      className="yt-st-search-form"
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget) && !menuRef.current?.contains(e.relatedTarget)) {
          onSuggestOpenChange(false);
        }
      }}
      onSubmit={(e) => {
        e.preventDefault();
        onSuggestOpenChange(false);
        onSearchSubmit(searchInput);
      }}
    >
      <div className="yt-st-search-box">
        <input
          type="search"
          aria-label="Tìm video hoặc kênh YouTube"
          placeholder={
            isMobile ? "Tìm hoặc dán link..." : "Tìm kiếm hoặc dán link YouTube"
          }
          value={searchInput}
          onFocus={() => onSuggestOpenChange(true)}
          onChange={(e) => {
            onSearchInputChange(e.target.value);
            onSuggestOpenChange(true);
          }}
        />
        {searchInput && (
          <button
            type="button"
            className="yt-st-search-clear"
            aria-label="Xóa tìm kiếm YouTube"
            onClick={onClearSearch}
          >
            <X size={14} />
          </button>
        )}
        <button
          type="submit"
          className="yt-st-search-btn"
          aria-label="Tìm trên YouTube"
        >
          <Search size={16} />
        </button>
      </div>

      {android && suggestionMenu ? createPortal(suggestionMenu, document.body) : suggestionMenu}
    </form>
  );

  if (isMobile) {
    return (
      <header className="yt-st-header is-mobile">
        {renderSearchBar()}
        <button
          type="button"
          className={`yt-st-mobile-tabs-btn ${mobileTabsOpen ? "is-active" : ""}`}
          aria-label={`Quản lý ${tabCount} tab YouTube`}
          aria-expanded={mobileTabsOpen}
          onClick={onToggleMobileTabs}
        >
          <Layers size={16} />
          <span className="tabular-nums">{tabCount}</span>
        </button>
        <div className="yt-st-header-right">{renderAccountControl()}</div>
      </header>
    );
  }

  return (
    <header className="yt-st-header">
      <div className="yt-st-header-left">
        <button
          type="button"
          className="yt-st-icon-btn"
          aria-label={
            sidebarOpen
              ? "Thu gọn thanh điều hướng YouTube"
              : "Mở thanh điều hướng YouTube"
          }
          aria-expanded={sidebarOpen}
          onClick={onToggleSidebar}
        >
          <Menu size={18} />
        </button>

        <div className="yt-st-nav-cluster">
          <button
            type="button"
            className="yt-st-icon-btn"
            aria-label="Quay lại"
            title="Quay lại"
            disabled={!canGoBack}
            onClick={onBack}
          >
            <ArrowLeft size={16} />
          </button>
          <button
            type="button"
            className="yt-st-icon-btn"
            aria-label="Tiến tới"
            title="Tiến tới"
            disabled={!canGoForward}
            onClick={onForward}
          >
            <ArrowRight size={16} />
          </button>
          <button
            type="button"
            className={`yt-st-icon-btn ${reloading ? "is-spinning" : ""}`}
            aria-label="Tải lại"
            title="Tải lại"
            onClick={onReload}
          >
            <RotateCw size={15} />
          </button>
          <button
            type="button"
            className="yt-st-icon-btn"
            aria-label="Mở tab mới"
            title="Mở tab mới"
            onClick={onNewTab}
          >
            <Plus size={17} />
          </button>
        </div>

        <button
          type="button"
          className="yt-st-brand"
          aria-label="YouTube Trang chủ"
          title="YouTube"
          onClick={onGoHome}
        >
          <svg
            className="yt-st-yt-logo"
            viewBox="0 0 28 20"
            width="28"
            height="20"
            aria-hidden="true"
          >
            <path
              d="M27.4 3.1a3.5 3.5 0 0 0-2.5-2.5C22.7 0 14 0 14 0S5.3 0 3.1.6A3.5 3.5 0 0 0 .6 3.1C0 5.3 0 10 0 10s0 4.7.6 6.9a3.5 3.5 0 0 0 2.5 2.5C5.3 20 14 20 14 20s8.7 0 10.9-.6a3.5 3.5 0 0 0 2.5-2.5C28 14.7 28 10 28 10s0-4.7-.6-6.9z"
              fill="#FF0033"
            />
            <path d="M11.2 14.3 18.5 10l-7.3-4.3v8.6z" fill="#FFFFFF" />
          </svg>
        </button>
      </div>

      <div className="yt-st-header-center">{renderSearchBar()}</div>

      <div className="yt-st-header-right">{renderAccountControl()}</div>
    </header>
  );
}
