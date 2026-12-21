import { RefreshCw } from "lucide-react";
import { useEffect, useRef, useState } from "react";

interface PullToRefreshProps {
  scrollRef: React.RefObject<HTMLElement | null>;
  enabled: boolean;
  onRefresh: () => Promise<void> | void;
}

type PullState = "idle" | "pulling" | "ready" | "refreshing";

const THRESHOLD = 62;
const MAX_PULL = 104;
const MIN_SPIN_MS = 450;
const WHEEL_IDLE_MS = 240;

function isBlockedTarget(target: EventTarget | null): boolean {
  if (!(target instanceof Element)) return false;
  return Boolean(
    target.closest(
      "input, textarea, select, [role='slider'], .yt-player-wrap, .yt-subs-strip, .widget-deck-grid",
    ),
  );
}

function isMouseDragBlockedTarget(target: EventTarget | null): boolean {
  if (!(target instanceof Element)) return true;
  return Boolean(
    target.closest(
      "input, textarea, select, button, a, [role='slider'], [role='button'], [role='radio'], [role='tab'], .yt-player-wrap",
    ),
  );
}

export function PullToRefresh({
  scrollRef,
  enabled,
  onRefresh,
}: PullToRefreshProps) {
  const [pullY, setPullY] = useState(0);
  const [state, setState] = useState<PullState>("idle");

  const pullYRef = useRef(0);
  const stateRef = useRef<PullState>("idle");
  const enabledRef = useRef(enabled);
  const onRefreshRef = useRef(onRefresh);

  enabledRef.current = enabled;
  onRefreshRef.current = onRefresh;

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
    const el = scrollRef.current;
    if (!el) return;

    let touchActive = false;
    let startX = 0;
    let startY = 0;

    let mouseActive = false;
    let mouseDragging = false;
    let mouseStartX = 0;
    let mouseStartY = 0;

    let wheelPull = 0;
    let wheelTimer: number | null = null;

    const triggerRefresh = () => {
      if (stateRef.current === "refreshing") return;
      if (wheelTimer !== null) {
        window.clearTimeout(wheelTimer);
        wheelTimer = null;
      }
      wheelPull = 0;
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

    // 1. Touch swipe-down (Android / touchscreens)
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

    // 2. Desktop mouse drag-down on empty feed surface when scrolled to top
    const onPointerDown = (e: PointerEvent) => {
      if (
        e.pointerType !== "mouse" ||
        e.button !== 0 ||
        !canStart() ||
        isMouseDragBlockedTarget(e.target)
      ) {
        mouseActive = false;
        mouseDragging = false;
        return;
      }
      mouseActive = true;
      mouseDragging = false;
      mouseStartX = e.clientX;
      mouseStartY = e.clientY;
    };

    const onPointerMove = (e: PointerEvent) => {
      if (!mouseActive || stateRef.current === "refreshing") return;
      if ((e.buttons & 1) === 0 || el.scrollTop > 1) {
        mouseActive = false;
        mouseDragging = false;
        if (pullYRef.current > 0) setPull(0, "idle");
        return;
      }
      const dx = e.clientX - mouseStartX;
      const dy = e.clientY - mouseStartY;
      if (!mouseDragging) {
        if (dy > 14 && Math.abs(dy) > Math.abs(dx) * 1.6) {
          mouseDragging = true;
        } else if (Math.abs(dx) > 16 || dy < -10) {
          mouseActive = false;
          return;
        } else {
          return;
        }
      }
      const damped = Math.min(MAX_PULL, Math.max(0, (dy - 10) * 0.48));
      setPull(damped, damped >= THRESHOLD ? "ready" : "pulling");
    };

    const onPointerUp = () => {
      if (!mouseActive) return;
      const wasDragging = mouseDragging;
      mouseActive = false;
      mouseDragging = false;
      if (wasDragging) {
        finishPull();
      } else if (pullYRef.current > 0 && stateRef.current !== "refreshing") {
        setPull(0, "idle");
      }
    };

    // 3. Desktop trackpad / mouse-wheel overscroll up at scrollTop === 0
    const onWheel = (e: WheelEvent) => {
      if (!canStart() || isBlockedTarget(e.target)) return;
      if (e.deltaY < 0 && Math.abs(e.deltaY) >= Math.abs(e.deltaX)) {
        wheelPull = Math.min(MAX_PULL, wheelPull + Math.min(26, Math.abs(e.deltaY) * 0.28));
        setPull(wheelPull, wheelPull >= THRESHOLD ? "ready" : "pulling");
        if (wheelTimer !== null) window.clearTimeout(wheelTimer);
        wheelTimer = window.setTimeout(() => {
          wheelTimer = null;
          if (wheelPull >= THRESHOLD) {
            triggerRefresh();
          } else {
            wheelPull = 0;
            if (stateRef.current !== "refreshing") setPull(0, "idle");
          }
        }, WHEEL_IDLE_MS);
      } else if (e.deltaY > 0 && wheelPull > 0) {
        wheelPull = 0;
        if (wheelTimer !== null) {
          window.clearTimeout(wheelTimer);
          wheelTimer = null;
        }
        setPull(0, "idle");
      }
    };

    el.addEventListener("touchstart", onTouchStart, { passive: true });
    el.addEventListener("touchmove", onTouchMove, { passive: false });
    el.addEventListener("touchend", onTouchEnd, { passive: true });
    el.addEventListener("touchcancel", onTouchEnd, { passive: true });
    el.addEventListener("pointerdown", onPointerDown, { passive: true });
    window.addEventListener("pointermove", onPointerMove, { passive: true });
    window.addEventListener("pointerup", onPointerUp, { passive: true });
    window.addEventListener("pointercancel", onPointerUp, { passive: true });
    el.addEventListener("wheel", onWheel, { passive: true });

    return () => {
      if (wheelTimer !== null) window.clearTimeout(wheelTimer);
      el.removeEventListener("touchstart", onTouchStart);
      el.removeEventListener("touchmove", onTouchMove);
      el.removeEventListener("touchend", onTouchEnd);
      el.removeEventListener("touchcancel", onTouchEnd);
      el.removeEventListener("pointerdown", onPointerDown);
      window.removeEventListener("pointermove", onPointerMove);
      window.removeEventListener("pointerup", onPointerUp);
      window.removeEventListener("pointercancel", onPointerUp);
      el.removeEventListener("wheel", onWheel);
    };
  }, [scrollRef]);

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
