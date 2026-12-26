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
        {tabs.map((tab, index) => {
          const isActive = tab.id === activeTabId;
          return (
            <div
              key={tab.id}
              title={tab.title}
              className={`yt-st-tab ${isActive ? "is-active" : ""}`}
              onAuxClick={(e) => {
                if (e.button === 1) {
                  e.preventDefault();
                  onClose(tab.id);
                }
              }}
            >
              <button
                type="button"
                role="tab"
                tabIndex={isActive ? 0 : -1}
                aria-selected={isActive}
                className="yt-st-tab-main"
                onClick={() => onSelect(tab.id)}
                onKeyDown={(e) => {
                  if (e.target !== e.currentTarget) return;
                  let targetIdx = -1;
                  if (e.key === "ArrowRight") targetIdx = (index + 1) % tabs.length;
                  else if (e.key === "ArrowLeft") targetIdx = (index - 1 + tabs.length) % tabs.length;
                  else if (e.key === "Home") targetIdx = 0;
                  else if (e.key === "End") targetIdx = tabs.length - 1;
                  if (targetIdx >= 0) {
                    e.preventDefault();
                    const nextTab = tabs[targetIdx];
                    onSelect(nextTab.id);
                    const strip = e.currentTarget.closest(".yt-st-tabstrip-scroll");
                    const buttons = strip?.querySelectorAll<HTMLButtonElement>("button[role='tab']");
                    buttons?.[targetIdx]?.focus();
                  }
                }}
              >
                {renderIcon(tab)}
                <span className="yt-st-tab-title">{tab.title}</span>
              </button>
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
