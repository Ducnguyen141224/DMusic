import React from "react";
import ReactDOM from "react-dom/client";
import App from "./App";
import { DesktopWidget } from "./components/DesktopWidget";
import "./styles.css";
import "./glass-theme.css";

const widgetWindow = new URLSearchParams(location.search).get("widget") === "1";
if (widgetWindow) document.documentElement.classList.add("desktop-widget-window");

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    {widgetWindow ? <DesktopWidget /> : <App />}
  </React.StrictMode>,
);
