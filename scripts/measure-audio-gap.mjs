import { chromium } from "@playwright/test";
import { spawn } from "node:child_process";

const BASE_URL = "http://127.0.0.1:1420";

function makeSineWav(freqHz, seconds = 2.4, sampleRate = 16000) {
  const numSamples = Math.floor(seconds * sampleRate);
  const dataBytes = numSamples * 2;
  const buf = Buffer.alloc(44 + dataBytes);
  buf.write("RIFF", 0);
  buf.writeUInt32LE(36 + dataBytes, 4);
  buf.write("WAVEfmt ", 8);
  buf.writeUInt32LE(16, 16);
  buf.writeUInt16LE(1, 20);
  buf.writeUInt16LE(1, 22);
  buf.writeUInt32LE(sampleRate, 24);
  buf.writeUInt32LE(sampleRate * 2, 28);
  buf.writeUInt16LE(2, 32);
  buf.writeUInt16LE(16, 34);
  buf.write("data", 36);
  buf.writeUInt32LE(dataBytes, 40);
  for (let i = 0; i < numSamples; i++) {
    const sample = Math.round(
      Math.sin((2 * Math.PI * freqHz * i) / sampleRate) * 12000,
    );
    buf.writeInt16LE(sample, 44 + i * 2);
  }
  return buf;
}

async function isServerUp() {
  try {
    const res = await fetch(BASE_URL);
    return res.ok;
  } catch {
    return false;
  }
}

async function ensureDevServer() {
  if (await isServerUp()) return null;
  const child = spawn(
    process.platform === "win32" ? "npm.cmd" : "npm",
    ["run", "dev", "--", "--port", "1420"],
    {
      stdio: "ignore",
      shell: process.platform === "win32",
    },
  );
  const deadline = Date.now() + 30_000;
  while (Date.now() < deadline) {
    if (await isServerUp()) return child;
    await new Promise((r) => setTimeout(r, 300));
  }
  child.kill();
  throw new Error("Vite dev server failed to start in time");
}

function median(values) {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 !== 0
    ? sorted[mid]
    : (sorted[mid - 1] + sorted[mid]) / 2;
}

async function runMeasurement(crossfadeOn = false) {
  const browser = await chromium.launch({
    channel: process.env.DMUSIC_BROWSER || "chrome",
    headless: true,
    args: ["--autoplay-policy=no-user-gesture-required"],
  });
  const context = await browser.newContext({
    viewport: { width: 1280, height: 800 },
  });

  // Track every HTMLAudioElement (both DOM and off-DOM new Audio)
  await context.addInitScript(() => {
    const tracked = new WeakSet();
    window.__dmusicGapEvents = [];
    function attach(el, kind) {
      if (!el || tracked.has(el)) return;
      tracked.add(el);
      el.addEventListener("ended", () => {
        window.__dmusicGapEvents.push({
          type: "ended",
          kind,
          src: el.currentSrc || el.src || "",
          t: performance.now(),
        });
      });
      el.addEventListener("playing", () => {
        window.__dmusicGapEvents.push({
          type: "playing",
          kind,
          src: el.currentSrc || el.src || "",
          currentTime: el.currentTime,
          t: performance.now(),
        });
      });
    }
    const OrigAudio = window.Audio;
    window.Audio = function (...args) {
      const el = new OrigAudio(...args);
      attach(el, "standby");
      return el;
    };
    window.Audio.prototype = OrigAudio.prototype;
    const origPlay = HTMLMediaElement.prototype.play;
    HTMLMediaElement.prototype.play = function (...args) {
      attach(this, document.contains(this) ? "dom" : "offdom");
      return origPlay.apply(this, args);
    };
  });

  const wav1 = makeSineWav(440, 2.4);
  const wav2 = makeSineWav(554.37, 2.4);
  const gaps = [];
  const crossfadeOverlaps = [];

  try {
    for (let run = 1; run <= 3; run++) {
      const page = await context.newPage();
      await page.goto(BASE_URL, { waitUntil: "domcontentloaded" });
      await page.waitForSelector(".glass-panel");

      if (crossfadeOn) {
        await page.getByRole("button", { name: "Mở cài đặt", exact: true }).click();
        const sw = page.getByRole("switch", { name: /Chồng tiếng nhẹ/ });
        if ((await sw.count()) > 0) {
          const checked = await sw.getAttribute("aria-checked");
          if (checked !== "true") await sw.click();
        }
        await page.getByRole("button", { name: "DMusic — Trang chủ" }).click();
      }

      // Use longer clip (11s) when testing 3s crossfade so crossfade threshold (duration >= 10s) activates
      const clip1 = crossfadeOn ? makeSineWav(440, 10.5) : wav1;
      const clip2 = crossfadeOn ? makeSineWav(554.37, 4.0) : wav2;

      await page.locator("input[type=file]").setInputFiles([
        { name: `track-a-${run}.wav`, mimeType: "audio/wav", buffer: clip1 },
        { name: `track-b-${run}.wav`, mimeType: "audio/wav", buffer: clip2 },
      ]);

      // Wait until first track starts playing, then jump near end (1.9s on 2.4s, or 6.2s on 10.5s)
      await page.waitForFunction(
        () =>
          window.__dmusicGapEvents.some((e) => e.type === "playing"),
        { timeout: 6000 },
      );

      // Fast-forward close to transition point to measure real transition time without wasting wall time
      await page.evaluate((cf) => {
        const a = document.querySelector("audio");
        if (a && a.duration > 2) {
          a.currentTime = cf ? Math.max(0.2, a.duration - 4.2) : Math.max(0.2, a.duration - 0.55);
        }
      }, crossfadeOn);

      // Wait for at least 2 playing events with distinct srcs
      await page.waitForFunction(
        () => {
          const evs = window.__dmusicGapEvents;
          const playings = evs.filter((e) => e.type === "playing");
          if (playings.length < 2) return false;
          const firstSrc = playings[0].src;
          return playings.some((p) => p.src && p.src !== firstSrc);
        },
        { timeout: 10000 },
      );

      const events = await page.evaluate(() => window.__dmusicGapEvents);
      const firstPlay = events.find((e) => e.type === "playing");
      const secondPlay = events.find(
        (e) => e.type === "playing" && e.src && e.src !== firstPlay?.src,
      );
      const firstEnded = events.find(
        (e) => e.type === "ended" && e.src === firstPlay?.src,
      );

      if (crossfadeOn && secondPlay && !firstEnded) {
        crossfadeOverlaps.push({
          run,
          startedBeforeEnd: true,
          secondStartMsAfterFirst: Number((secondPlay.t - firstPlay.t).toFixed(2)),
        });
      } else if (firstEnded && secondPlay) {
        const gapMs = Number((secondPlay.t - firstEnded.t).toFixed(2));
        gaps.push(gapMs);
      }

      await page.close();
    }
  } finally {
    await browser.close();
  }

  return {
    crossfadeOn,
    runs: gaps.length || crossfadeOverlaps.length,
    gapsMs: gaps,
    medianGapMs: gaps.length ? Number(median(gaps).toFixed(2)) : null,
    maxGapMs: gaps.length ? Number(Math.max(...gaps).toFixed(2)) : null,
    crossfadeOverlaps,
  };
}

const spawned = await ensureDevServer();
try {
  const modeArg = process.argv.includes("--crossfade");
  const result = await runMeasurement(modeArg);
  console.log(JSON.stringify(result, null, 2));
} finally {
  spawned?.kill();
}
