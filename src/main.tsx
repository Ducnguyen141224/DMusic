import React from "react";
import ReactDOM from "react-dom/client";
import { isTauri } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { getCurrentWindow } from "@tauri-apps/api/window";
import type { WidgetKind } from "./data";
import { isPageVisible, onPageVisibilityChange, setWindowHidden } from "./pageVisibility";
import "./styles.css";
import "./glass-theme.css";
import "./youtube-streamtube.css";

const App = React.lazy(() => import("./App"));
const DesktopWidget = React.lazy(() =>
  import("./components/DesktopWidget").then(({ DesktopWidget }) => ({ default: DesktopWidget })),
);

function syncPageVisibility() {
  document.documentElement.toggleAttribute("data-ui-hidden", !isPageVisible());
}

syncPageVisibility();
onPageVisibilityChange(syncPageVisibility);

const VALID_WIDGETS = new Set<WidgetKind>([
  "player",
  "compact",
  "vinyl",
  "queue",
  "sound",
  "lyrics",
  "mix",
]);

const rawWidget = new URLSearchParams(location.search).get("widget");
const widgetKind: WidgetKind | null =
  rawWidget === "1" || rawWidget === "player"
    ? "player"
    : rawWidget && VALID_WIDGETS.has(rawWidget as WidgetKind)
      ? (rawWidget as WidgetKind)
      : null;

if (widgetKind) {
  document.documentElement.classList.add(
    "desktop-widget-window",
    `dw-kind-${widgetKind}`,
  );
} else if (isTauri() && !/Android|iPhone|iPad/i.test(navigator.userAgent)) {
  let receivedWindowState = false;
  void listen<boolean>("main-window-backgrounded", ({ payload }) => {
    receivedWindowState = true;
    setWindowHidden(payload);
  }).then(async () => {
    const win = getCurrentWindow();
    const [visible, minimized] = await Promise.all([win.isVisible(), win.isMinimized()]);
    if (!receivedWindowState) setWindowHidden(visible === false || minimized === true);
  }).catch(() => {});
}

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <React.Suspense fallback={null}>
      {widgetKind ? <DesktopWidget kind={widgetKind} /> : <App />}
    </React.Suspense>
  </React.StrictMode>,
);
