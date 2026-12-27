import { useSyncExternalStore } from "react";

const windowVisibility = new EventTarget();
let windowHidden = false;

export function isPageVisible() {
  return !windowHidden && (typeof document === "undefined" || !document.hidden);
}

export function setWindowHidden(hidden: boolean) {
  if (windowHidden === hidden) return;
  windowHidden = hidden;
  windowVisibility.dispatchEvent(new Event("change"));
}

export function onPageVisibilityChange(listener: () => void) {
  document.addEventListener("visibilitychange", listener);
  windowVisibility.addEventListener("change", listener);
  return () => {
    document.removeEventListener("visibilitychange", listener);
    windowVisibility.removeEventListener("change", listener);
  };
}

export function usePageVisible() {
  return useSyncExternalStore(onPageVisibilityChange, isPageVisible, () => true);
}
