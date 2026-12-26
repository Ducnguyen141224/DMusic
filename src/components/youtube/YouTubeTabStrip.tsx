import { History, Home, Play, Plus, Search, User, Users, X } from "lucide-react";
import type { YouTubeBrowserTab } from "../../youtubeTabs";

export function YouTubeTabStrip({
  tabs,
  activeTabId,
  playingTabId,
  onSelect,
  onClose,
  onAdd,
}: {
  tabs: YouTubeBrowserTab[];
  activeTabId: string;
  playingTabId: string | null;
  onSelect: (tabId: string) => void;
  onClose: (tabId: string) => void;
  onAdd: () => void;
}) {
  const renderIcon = (tab: YouTubeBrowserTab) => {
    const isPlaying = tab.id === playingTabId;
    if (tab.route.kind === "watch") {
      if (tab.isLive) {
        return <span className="yt-st-tab-live-dot" aria-hidden="true" />;
      }
      return (
        <Play
          size={12}
          className={`yt-st-tab-play-icon ${isPlaying ? "is-playing" : ""}`}
          fill={isPlaying ? "currentColor" : "none"}
          aria-hidden="true"
        />
      );
    }
    if (tab.route.kind === "search") return <Search size={12} aria-hidden="true" />;
    if (tab.route.kind === "channel") return <User size={12} aria-hidden="true" />;
    if (tab.route.section === "subscriptions") {
      return <Users size={12} aria-hidden="true" />;
    }
    if (tab.route.section === "history") {
      return <History size={12} aria-hidden="true" />;
    }
    return <Home size={12} aria-hidden="true" />;
  };

  return (
    <div className="yt-st-tabstrip" role="tablist" aria-label="Các tab YouTube">
      <div className="yt-st-tabstrip-scroll">
        {tabs.map((tab) => {
          const isActive = tab.id === activeTabId;
          return (
            <div
              key={tab.id}
              role="tab"
              tabIndex={isActive ? 0 : -1}
              aria-selected={isActive}
              title={tab.title}
              className={`yt-st-tab ${isActive ? "is-active" : ""}`}
              onClick={() => onSelect(tab.id)}
              onMouseDown={(e) => {
                if (e.button === 1) {
                  e.preventDefault();
                  onClose(tab.id);
                }
              }}
              onKeyDown={(e) => {
                if (e.key === "Enter" || e.key === " ") {
                  e.preventDefault();
                  onSelect(tab.id);
                }
              }}
            >
              {renderIcon(tab)}
              <span className="yt-st-tab-title">{tab.title}</span>
              <button
                type="button"
                className="yt-st-tab-close"
                aria-label={`Đóng tab ${tab.title}`}
                onClick={(e) => {
                  e.stopPropagation();
                  onClose(tab.id);
                }}
              >
                <X size={12} />
              </button>
            </div>
          );
        })}
      </div>

      <button
        type="button"
        className="yt-st-tab-add"
        aria-label="Mở tab YouTube mới"
        title="Mở tab YouTube mới"
        onClick={onAdd}
      >
        <Plus size={15} />
      </button>
    </div>
  );
}
