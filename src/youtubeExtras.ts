import type { SponsorSegment, YtVideo } from "./backend";

export type SponsorMode = "skip" | "ask" | "mark" | "off";

export type SponsorCategoryMeta = {
  id: string;
  label: string;
  color: string;
  defaultMode: SponsorMode;
};

export const SPONSOR_CATEGORIES: readonly SponsorCategoryMeta[] = [
  { id: "sponsor", label: "Tài trợ", color: "#00d400", defaultMode: "skip" },
  { id: "selfpromo", label: "Tự quảng bá", color: "#facc15", defaultMode: "skip" },
  { id: "interaction", label: "Nhắc tương tác", color: "#cc00ff", defaultMode: "skip" },
  { id: "intro", label: "Intro / nghỉ giữa", color: "#00e5ff", defaultMode: "skip" },
  { id: "outro", label: "Outro / kết thúc", color: "#3b82f6", defaultMode: "skip" },
  { id: "preview", label: "Tóm tắt / preview", color: "#0ea5e9", defaultMode: "mark" },
  { id: "hook", label: "Mở đầu / chào hỏi", color: "#64748b", defaultMode: "mark" },
  { id: "music_offtopic", label: "Đoạn không phải nhạc", color: "#f97316", defaultMode: "mark" },
  { id: "filler", label: "Đoạn lan man", color: "#8b5cf6", defaultMode: "mark" },
  { id: "poi_highlight", label: "Điểm nổi bật", color: "#ec4899", defaultMode: "mark" },
  { id: "exclusive_access", label: "Độc quyền", color: "#10b981", defaultMode: "mark" },
] as const;

export const SPONSOR_META_MAP: Record<string, SponsorCategoryMeta> = Object.fromEntries(
  SPONSOR_CATEGORIES.map((c) => [c.id, c]),
);

const SB_MODES_KEY = "dmusic-yt-sb-modes";
const DEARROW_KEY = "dmusic-yt-dearrow";

export function defaultSponsorModes(): Record<string, SponsorMode> {
  return Object.fromEntries(SPONSOR_CATEGORIES.map((c) => [c.id, c.defaultMode]));
}

export function loadSponsorModes(): Record<string, SponsorMode> {
  const base = defaultSponsorModes();
  try {
    const raw = localStorage.getItem(SB_MODES_KEY);
    if (!raw) return base;
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    for (const c of SPONSOR_CATEGORIES) {
      const val = parsed[c.id];
      if (val === "skip" || val === "ask" || val === "mark" || val === "off") {
        base[c.id] = val;
      }
    }
  } catch {
    // ignore storage errors
  }
  return base;
}

export function saveSponsorModes(modes: Record<string, SponsorMode>): void {
  try {
    localStorage.setItem(SB_MODES_KEY, JSON.stringify(modes));
  } catch {
    // ignore storage errors
  }
}

export function loadDeArrowEnabled(): boolean {
  try {
    return localStorage.getItem(DEARROW_KEY) === "1";
  } catch {
    return false;
  }
}

export function saveDeArrowEnabled(enabled: boolean): void {
  try {
    localStorage.setItem(DEARROW_KEY, enabled ? "1" : "0");
  } catch {
    // ignore storage errors
  }
}

export function sponsorLabel(category: string): string {
  return SPONSOR_META_MAP[category]?.label ?? category;
}

export function sponsorColor(category: string): string {
  return SPONSOR_META_MAP[category]?.color ?? "#aaaaaa";
}

export function computeSponsorMarkers(
  segments: SponsorSegment[],
  modes: Record<string, SponsorMode>,
  duration: number,
): Array<{ key: string; leftPct: number; widthPct: number; color: string; title: string; isPoi: boolean }> {
  if (!Number.isFinite(duration) || duration <= 0) return [];
  const out = [];
  for (const seg of segments) {
    const mode = modes[seg.category] ?? SPONSOR_META_MAP[seg.category]?.defaultMode ?? "mark";
    if (mode === "off") continue;
    const start = Math.max(0, Math.min(duration, seg.start));
    const end = Math.max(start, Math.min(duration, seg.end));
    const isPoi = seg.action === "poi" || end - start < 0.5;
    const leftPct = (start / duration) * 100;
    const widthPct = isPoi ? 0.6 : Math.max(0.5, ((end - start) / duration) * 100);
    if (leftPct >= 100) continue;
    out.push({
      key: `${seg.category}-${seg.uuid || `${seg.start}-${seg.end}`}`,
      leftPct,
      widthPct: Math.min(100 - leftPct, widthPct),
      color: sponsorColor(seg.category),
      title: sponsorLabel(seg.category),
      isPoi,
    });
  }
  return out;
}

export type DeArrowEntry = {
  title?: string;
  thumbnailTime?: number;
  thumbnailUrl?: string;
};

export function applyDeArrow(video: YtVideo, entry?: DeArrowEntry): YtVideo {
  if (!entry) return video;
  return {
    ...video,
    title: entry.title || video.title,
    thumbnail: entry.thumbnailUrl || video.thumbnail,
  };
}
