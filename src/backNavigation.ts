import { useEffect, useRef } from "react";

type BackHandler = { priority: number; order: number; handle: () => boolean };
const handlers = new Set<BackHandler>();
let nextOrder = 0;

function onBack(event: Event) {
  if (event.defaultPrevented) return;
  // UI SDK owns menu/popover dismissal and focus restoration through Escape.
  const popup = document.querySelector<HTMLElement>("[data-glass-popup][data-open]");
  if (popup) {
    popup.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", code: "Escape", bubbles: true, cancelable: true }));
    event.preventDefault();
    return;
  }
  const ordered = [...handlers].sort((a, b) => b.priority - a.priority || b.order - a.order);
  for (const handler of ordered) {
    if (handler.handle()) {
      event.preventDefault();
      return;
    }
  }
}

/** Highest priority overlay handles Back before the page beneath it. */
export function useBackHandler(handle: () => boolean, priority = 0) {
  const latest = useRef(handle);
  latest.current = handle;
  useEffect(() => {
    const entry = { priority, order: nextOrder++, handle: () => latest.current() };
    if (!handlers.size) window.addEventListener("dmusic-back", onBack);
    handlers.add(entry);
    return () => {
      handlers.delete(entry);
      if (!handlers.size) window.removeEventListener("dmusic-back", onBack);
    };
  }, [priority]);
}
