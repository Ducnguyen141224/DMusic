import React from "react";
import ReactDOM from "react-dom/client";
import App from "./App";
import { DesktopWidget } from "./components/DesktopWidget";
import type { WidgetKind } from "./data";
import "./styles.css";
import "./glass-theme.css";
import "./youtube-streamtube.css";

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
}

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    {widgetKind ? <DesktopWidget kind={widgetKind} /> : <App />}
  </React.StrictMode>,
);
