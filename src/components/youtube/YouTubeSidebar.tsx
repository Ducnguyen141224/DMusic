import { ChevronDown, ChevronUp, History, Home, Users } from "lucide-react";
import { useState } from "react";
import type { Subscription } from "../../backend";
import type { YtSection } from "../../youtubeTabs";
import { YtImage } from "./helpers";

const NAV_ITEMS: Array<{ id: YtSection; label: string; icon: typeof Home }> = [
  { id: "home", label: "Trang chủ", icon: Home },
  { id: "subscriptions", label: "Kênh đăng ký", icon: Users },
  { id: "history", label: "Lịch sử", icon: History },
];

export function YouTubeSidebar({
  isMobile,
  expanded,
  activeSection,
  activeChannelId,
  subscriptions,
  onSelectSection,
  onOpenChannel,
  onOpenChannelNewTab,
  onManageSubscriptions,
}: {
  isMobile: boolean;
  expanded: boolean;
  activeSection: YtSection | null;
  activeChannelId: string | null;
  subscriptions: Subscription[];
  onSelectSection: (section: YtSection) => void;
  onOpenChannel: (channelId: string, name?: string) => void;
  onOpenChannelNewTab: (channelId: string, name?: string) => void;
  onManageSubscriptions: () => void;
}) {
  const [showAllSubs, setShowAllSubs] = useState(false);

  if (isMobile) {
    return (
      <nav className="yt-st-mobile-nav" aria-label="Mục YouTube">
        {NAV_ITEMS.map((item) => {
          const Icon = item.icon;
          const isActive = activeSection === item.id;
          return (
            <button
              key={item.id}
              type="button"
              className={`yt-st-mobile-nav-btn ${isActive ? "is-active" : ""}`}
              aria-current={isActive ? "page" : undefined}
              onClick={() => onSelectSection(item.id)}
            >
              <Icon size={16} />
              <span>{item.label}</span>
            </button>
          );
        })}
      </nav>
    );
  }

  const visibleSubs = showAllSubs ? subscriptions : subscriptions.slice(0, 7);
  const hiddenCount = Math.max(0, subscriptions.length - 7);

  return (
    <aside
      className={`yt-st-sidebar ${expanded ? "is-expanded" : "is-collapsed"}`}
      aria-label="Thanh điều hướng YouTube"
    >
      <nav className="yt-st-nav-list" aria-label="Mục YouTube">
        {NAV_ITEMS.map((item) => {
          const Icon = item.icon;
          const isActive = activeSection === item.id;
          return (
            <button
              key={item.id}
              type="button"
              title={!expanded ? item.label : undefined}
              aria-current={isActive ? "page" : undefined}
              className={`yt-st-nav-item ${isActive ? "is-active" : ""}`}
              onClick={() => onSelectSection(item.id)}
            >
              <Icon size={18} className="yt-st-nav-icon" />
              {expanded && <span className="yt-st-nav-label">{item.label}</span>}
            </button>
          );
        })}
      </nav>

      {expanded && subscriptions.length > 0 && (
        <>
          <div className="yt-st-sidebar-divider" />
          <div className="yt-st-sidebar-subs">
            <div className="yt-st-sidebar-subs-head">
              <span>Kênh đăng ký</span>
              <button
                type="button"
                className="yt-st-sidebar-manage"
                onClick={onManageSubscriptions}
              >
                Quản lý
              </button>
            </div>
            <div className="yt-st-sidebar-subs-list">
              {visibleSubs.map((sub) => {
                const isSelected = activeChannelId === sub.channelId;
                return (
                  <button
                    key={sub.channelId}
                    type="button"
                    title={sub.name}
                    className={`yt-st-sidebar-sub-item ${isSelected ? "is-active" : ""}`}
                    onClick={(e) => {
                      if (e.ctrlKey || e.metaKey) {
                        onOpenChannelNewTab(sub.channelId, sub.name);
                      } else {
                        onOpenChannel(sub.channelId, sub.name);
                      }
                    }}
                    onAuxClick={(e) => {
                      if (e.button === 1) {
                        e.preventDefault();
                        onOpenChannelNewTab(sub.channelId, sub.name);
                      }
                    }}
                  >
                    {sub.avatar ? (
                      <YtImage src={sub.avatar} className="yt-st-sidebar-sub-avatar" loading="lazy" />
                    ) : (
                      <span className="yt-st-sidebar-sub-initial">
                        {sub.name.slice(0, 1).toUpperCase()}
                      </span>
                    )}
                    <span className="yt-st-sidebar-sub-name">{sub.name}</span>
                  </button>
                );
              })}
              {hiddenCount > 0 && (
                <button
                  type="button"
                  className="yt-st-nav-item yt-st-sidebar-more"
                  onClick={() => setShowAllSubs((v) => !v)}
                >
                  {showAllSubs ? <ChevronUp size={16} /> : <ChevronDown size={16} />}
                  <span className="yt-st-nav-label">
                    {showAllSubs ? "Thu gọn" : `Xem thêm ${hiddenCount} kênh`}
                  </span>
                </button>
              )}
            </div>
          </div>
        </>
      )}
    </aside>
  );
}
