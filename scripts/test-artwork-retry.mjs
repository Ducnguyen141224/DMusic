// Build the real Artwork component, with a local synthetic image endpoint.
// Reproduce: the preflight image loads, but the displayed image fails each time.
import { build } from "vite";
import { chromium, expect } from "@playwright/test";
import assert from "node:assert/strict";
const virtual = "virtual:dmusic-artwork-harness";
const built = await build({
  logLevel: "error",
  define: { "process.env.NODE_ENV": JSON.stringify("production") },
  plugins: [{
    name: "artwork-test-harness",
    resolveId(id) {
      const normalized = id.replace(/\\/g, "/");
      if (normalized === virtual || normalized.endsWith("/" + virtual)) return "\0" + virtual;
    },
    load(id) {
      if (id !== "\0" + virtual) return;
      return `
        import React from "react";
        import { createRoot } from "react-dom/client";
        import { Artwork } from "/src/components/Artwork.tsx";
        const root = createRoot(document.querySelector("#app"));
        window.renderCover = (src) => root.render(React.createElement(Artwork, { src, alt: "Artwork" }));
        window.renderCover("/broken-one.png");
      `;
    },
  }],
  build: { write: false, lib: { entry: virtual, name: "Fixture", formats: ["iife"], fileName: "fixture" } },
});
const bundle = (Array.isArray(built) ? built[0] : built).output.find(o => o.type === "chunk").code;
const browser = await chromium.launch(process.env.DMUSIC_CHROMIUM_PATH
  ? { executablePath: process.env.DMUSIC_CHROMIUM_PATH }
  : { channel: process.env.DMUSIC_BROWSER || "chromium" });
try {
  const p = await browser.newPage();
  p.on("pageerror", e => console.error("Artwork fixture:", e.message));
  await p.addInitScript(() => {
    window.probes = [];
    // Count manual probes, not DOM <img> loads. A transient success must consume a retry too.
    window.Image = class extends Image {
      set src(value) {
        window.probes.push(value);
        queueMicrotask(() => this.onload?.(new Event("load")));
      }
    };
  });
  let attempts = 0;
  await p.route("**/*", route => {
    const {pathname, hostname} = new URL(route.request().url());
    if (hostname !== "artwork.invalid") return route.abort();
    if (pathname === "/") return route.fulfill({contentType:"text/html",body:'<div id="app"></div><script src="/bundle.js"></script>'});
    if (pathname === "/bundle.js") return route.fulfill({contentType:"text/javascript",body:bundle});
    if (pathname === "/broken-one.png") attempts++;
    return route.abort();
  });
  await p.clock.install();
  await p.goto("http://artwork.invalid");
  const img = p.getByAltText("Artwork");
  await expect(img).toHaveAttribute("src", "/dmusic-icon.png");
  for (let attempt=1; attempt<=2; attempt++) {
    await p.clock.runFor(4100);
    await expect.poll(() => p.evaluate(() => window.probes.length)).toBe(attempt);
    await expect.poll(() => attempts).toBe(attempt+1);
    await expect(img).toHaveAttribute("src", "/dmusic-icon.png");
  }
  await p.clock.runFor(6000);
  assert.equal(await p.evaluate(() => window.probes.length), 2, "A successful probe must not restart the retry budget");
  assert.equal(attempts, 3, "One initial display load plus two display retries only");
  await p.evaluate(() => window.renderCover("/broken-two.png"));
  await expect(img).toHaveAttribute("src", "/dmusic-icon.png");
  await p.clock.runFor(2200);
  await expect.poll(() => p.evaluate(() => window.probes.includes("/broken-two.png"))).toBe(true);
  console.log("PASS Artwork bounded retry after probe success/display failure; new source gets its own budget");
} finally { await browser.close(); }
