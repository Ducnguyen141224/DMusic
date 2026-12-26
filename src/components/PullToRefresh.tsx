import { RefreshCw } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { android } from "../backend";

interface PullToRefreshProps {
  scrollRef: React.RefObject<HTMLElement | null>;
  enabled: boolean;
  onRefresh: () => Promise<void> | void;
}

type PullState = "idle" | "pulling" | "ready" | "refreshing";

const THRESHOLD = 62;
const MAX_PULL = 104;
const MIN_SPIN_MS = 450;

function isBlockedTarget(target: EventTarget | null): boolean {
  if (!(target instanceof Element)) return false;
  return Boolean(
    target.closest(
      "input, textarea, select, [role='slider'], .yt-player-wrap, .yt-subs-strip, .yt-st-subs-strip, .yt-st-chips-row, .yt-st-tabstrip, .widget-deck-grid",
    ),
  );
}

function detectTouchMobile(): boolean {
  if (android) return true;
  if (typeof window === "undefined" || !window.matchMedia) return false;
  return window.matchMedia("(pointer: coarse)").matches;
}

export function PullToRefresh({
  scrollRef,
  enabled,
  onRefresh,
}: PullToRefreshProps) {
  const [isTouchMobile, setIsTouchMobile] = useState<boolean>(() => detectTouchMobile());
  const [pullY, setPullY] = useState(0);
  const [state, setState] = useState<PullState>("idle");

  const pullYRef = useRef(0);
  const stateRef = useRef<PullState>("idle");
  const enabledRef = useRef(enabled);
  const onRefreshRef = useRef(onRefresh);

  enabledRef.current = enabled;
  onRefreshRef.current = onRefresh;

  useEffect(() => {
    if (android || typeof window === "undefined" || !window.matchMedia) return;
    const mql = window.matchMedia("(pointer: coarse)");
    const sync = () => setIsTouchMobile(mql.matches);
    sync();
    mql.addEventListener?.("change", sync);
    return () => mql.removeEventListener?.("change", sync);
  }, []);

  const setPull = (nextPull: number, nextState: PullState) => {
    pullYRef.current = nextPull;
    stateRef.current = nextState;
    setPullY(nextPull);
    setState(nextState);
  };

  useEffect(() => {
    if (!enabled && stateRef.current !== "refreshing") {
      setPull(0, "idle");
    }
  }, [enabled]);

  useEffect(() => {
    if (!isTouchMobile) return;
    const el = scrollRef.current;
    if (!el) return;

    let touchActive = false;
    let startX = 0;
    let startY = 0;

    const triggerRefresh = () => {
      if (stateRef.current === "refreshing") return;
      setPull(52, "refreshing");
      const started = Date.now();
      Promise.resolve()
        .then(() => onRefreshRef.current())
        .catch(() => {})
        .finally(() => {
          const wait = Math.max(0, MIN_SPIN_MS - (Date.now() - started));
          window.setTimeout(() => {
            setPull(0, "idle");
          }, wait);
        });
    };

    const finishPull = () => {
      if (stateRef.current === "refreshing") return;
      if (pullYRef.current >= THRESHOLD) {
        triggerRefresh();
      } else {
        setPull(0, "idle");
      }
    };

    const canStart = () =>
      enabledRef.current &&
      stateRef.current !== "refreshing" &&
      el.scrollTop <= 1 &&
      !document.documentElement.classList.contains("yt-is-fullscreen");

    // Touch swipe-down only (Android / coarse-pointer mobile devices)
    const onTouchStart = (e: TouchEvent) => {
      if (!canStart() || e.touches.length !== 1 || isBlockedTarget(e.target)) {
        touchActive = false;
        return;
      }
      touchActive = true;
      startX = e.touches[0].clientX;
      startY = e.touches[0].clientY;
    };

    const onTouchMove = (e: TouchEvent) => {
      if (!touchActive || e.touches.length !== 1 || stateRef.current === "refreshing") {
        return;
      }
      if (el.scrollTop > 1) {
        touchActive = false;
        if (pullYRef.current > 0) setPull(0, "idle");
        return;
      }
      const dx = e.touches[0].clientX - startX;
      const dy = e.touches[0].clientY - startY;
      if (dy <= 6) {
        if (pullYRef.current > 0) setPull(0, "idle");
        return;
      }
      if (Math.abs(dx) > Math.abs(dy) * 1.1) {
        touchActive = false;
        if (pullYRef.current > 0) setPull(0, "idle");
        return;
      }
      if (dy > 8) {
        const damped = Math.min(MAX_PULL, (dy - 8) * 0.48);
        setPull(damped, damped >= THRESHOLD ? "ready" : "pulling");
        if (e.cancelable) e.preventDefault();
      }
    };

    const onTouchEnd = () => {
      if (!touchActive) return;
      touchActive = false;
      finishPull();
    };

    const onTouchCancel = () => {
      if (!touchActive) return;
      touchActive = false;
      if (stateRef.current !== "refreshing") {
        setPull(0, "idle");
      }
    };

    el.addEventListener("touchstart", onTouchStart, { passive: true });
    el.addEventListener("touchmove", onTouchMove, { passive: false });
    el.addEventListener("touchend", onTouchEnd, { passive: true });
    el.addEventListener("touchcancel", onTouchCancel, { passive: true });

    return () => {
      el.removeEventListener("touchstart", onTouchStart);
      el.removeEventListener("touchmove", onTouchMove);
      el.removeEventListener("touchend", onTouchEnd);
      el.removeEventListener("touchcancel", onTouchCancel);
    };
  }, [scrollRef, isTouchMobile]);

  if (!isTouchMobile) return null;

  const ratio = Math.min(1, pullY / THRESHOLD);
  const label =
    state === "refreshing"
      ? "Đang làm mới…"
      : state === "ready"
        ? "Thả để làm mới"
        : "Kéo xuống để làm mới";

  return (
    <div
      className="ptr-indicator"
      data-ptr-state={state}
      role="status"
      aria-live="polite"
      aria-hidden={state === "idle"}
      style={{
        height: state === "idle" ? 0 : `${Math.round(pullY)}px`,
        opacity: state === "idle" ? 0 : Math.min(1, 0.35 + ratio * 0.65),
      }}
    >
      <div
        className="ptr-pill"
        style={{
          transform:
            state === "idle"
              ? "translateY(-14px) scale(0.9)"
              : `translateY(0) scale(${0.92 + ratio * 0.08})`,
        }}
      >
        <span
          className="ptr-icon"
          style={
            state === "refreshing"
              ? undefined
              : { transform: `rotate(${Math.round(ratio * 220)}deg)` }
          }
        >
          <RefreshCw size={15} />
        </span>
        <span>{label}</span>
      </div>
    </div>
  );
}
