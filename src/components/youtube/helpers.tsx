import { useEffect, useState } from "react";
import { type YtVideo } from "../../backend";
import { art } from "../../data";

export const HOME_CATEGORIES: Array<{ id: string; label: string }> = [
  { id: "all", label: "Tất cả" },
  { id: "recent", label: "Mới tải lên" },
  { id: "music", label: "Âm nhạc" },
  { id: "gaming", label: "Trò chơi" },
  { id: "news", label: "Tin tức" },
  { id: "sports", label: "Thể thao" },
  { id: "live", label: "Trực tiếp" },
  { id: "learning", label: "Học tập" },
];

export const DEMO_VIDEOS: YtVideo[] = [
  {
    id: "7u4g483WTzw",
    title: "Chúng Ta Của Hiện Tại · Phiên bản Acoustic & Studio Live",
    channelId: "UClyA28-01x4z60eWQ2kiKCg",
    channelName: "Sơn Tùng M-TP Official",
    channelAvatar: art.city,
    channelVerified: true,
    thumbnail: art.city,
    duration: 302,
    viewCount: 18500000,
    publishedAt: Math.floor(Date.now() / 1000) - 3600 * 5,
    publishedText: "5 giờ trước",
    isLive: false,
  },
  {
    id: "zoEtcR5EW08",
    title: "Bước Qua Mùa Cô Đơn · Live Session giữa rừng thông",
    channelId: "UCpQ7T4P0L8z2wQvU0R2eWQA",
    channelName: "Vũ. Official",
    channelAvatar: art.forest,
    channelVerified: true,
    thumbnail: art.forest,
    duration: 286,
    viewCount: 4200000,
    publishedAt: Math.floor(Date.now() / 1000) - 86400 * 2,
    publishedText: "2 ngày trước",
    isLive: false,
  },
  {
    id: "jNQXAC9IVRw",
    title: "Livestream Giao Lưu Cùng Anh Em · Tui Tên Bô Live",
    channelId: "UC_x5XG1OV2P6uZZ5FSM9Ttw",
    channelName: "Tui Tên Bô",
    channelAvatar: art.night,
    channelVerified: true,
    thumbnail: art.night,
    duration: 0,
    viewCount: 17510,
    publishedAt: Math.floor(Date.now() / 1000),
    publishedText: "Đang phát trực tiếp",
    isLive: true,
  },
  {
    id: "dQw4w9WgXcQ",
    title: "Giai Điệu Hoàng Hôn · Acoustic Guitar & Piano",
    channelId: "UCXuqSBlHAE6Xw-yeJA0Tunw",
    channelName: "Madihu Studio",
    channelAvatar: art.sunset,
    channelVerified: true,
    thumbnail: art.sunset,
    duration: 234,
    viewCount: 1950000,
    publishedAt: Math.floor(Date.now() / 1000) - 86400 * 5,
    publishedText: "5 ngày trước",
    isLive: false,
  },
];

export function formatViews(views: number | null | undefined, isLive = false): string {
  if (!views || views <= 0) return "";
  if (isLive) {
    if (views >= 1_000_000)
      return `${(views / 1_000_000).toFixed(1).replace(".0", "")} Tr người đang xem`;
    if (views >= 1_000)
      return `${(views / 1_000).toFixed(1).replace(".0", "")} N người đang xem`;
    return `${views} người đang xem`;
  }
  if (views >= 1_000_000_000)
    return `${(views / 1_000_000_000).toFixed(1).replace(".0", "")} Tỷ lượt xem`;
  if (views >= 1_000_000)
    return `${(views / 1_000_000).toFixed(1).replace(".0", "")} Tr lượt xem`;
  if (views >= 1_000)
    return `${(views / 1_000).toFixed(1).replace(".0", "")} N lượt xem`;
  return `${views} lượt xem`;
}

export function formatCompactCount(count: number | null | undefined): string {
  if (!count || count <= 0) return "";
  if (count >= 1_000_000)
    return `${(count / 1_000_000).toFixed(1).replace(".0", "")} Tr`;
  if (count >= 1_000)
    return `${(count / 1_000).toFixed(1).replace(".0", "")} N`;
  return `${count}`;
}

export function formatSubsCount(count: number | null | undefined): string {
  if (!count || count <= 0) return "";
  if (count >= 1_000_000)
    return `${(count / 1_000_000).toFixed(2).replace(/\.?0+$/, "")} Tr người đăng ký`;
  if (count >= 1_000)
    return `${(count / 1_000).toFixed(1).replace(".0", "")} N người đăng ký`;
  return `${count} người đăng ký`;
}

export function formatYtTime(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return "0:00";
  const total = Math.floor(seconds);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  if (h > 0) {
    return `${h}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
  }
  return `${m}:${String(s).padStart(2, "0")}`;
}

export function formatRelativeTimestamp(unixSec: number): string {
  const diff = Math.max(0, Math.floor(Date.now() / 1000) - unixSec);
  if (diff < 60) return "Vừa xong";
  if (diff < 3600) return `${Math.floor(diff / 60)} phút trước`;
  if (diff < 86400) return `${Math.floor(diff / 3600)} giờ trước`;
  return `${Math.floor(diff / 86400)} ngày trước`;
}

export function readBoolPref(key: string, fallback: boolean): boolean {
  try {
    const raw = localStorage.getItem(key);
    if (raw === null) return fallback;
    return raw === "1" || raw === "true";
  } catch {
    return fallback;
  }
}

export function writeBoolPref(key: string, val: boolean) {
  try {
    localStorage.setItem(key, val ? "1" : "0");
  } catch {
    // ignore storage errors
  }
}

export function YtImage({
  src,
  alt = "",
  className,
  loading,
}: {
  src?: string;
  alt?: string;
  className?: string;
  loading?: "lazy" | "eager";
}) {
  const [failedSrc, setFailedSrc] = useState<string>();
  const [retryCount, setRetryCount] = useState(0);

  useEffect(() => {
    setFailedSrc(undefined);
    setRetryCount(0);
  }, [src]);

  useEffect(() => {
    if (!src || failedSrc !== src || retryCount >= 2) return;
    let cancelled = false;
    const retry = () => {
      if (cancelled) return;
      setRetryCount((c) => c + 1);
      setFailedSrc(undefined);
    };
    const timer = window.setTimeout(retry, retryCount === 0 ? 2200 : 5000);
    window.addEventListener("online", retry, { once: true });
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
      window.removeEventListener("online", retry);
    };
  }, [src, failedSrc, retryCount]);

  const resolved = src && src !== failedSrc ? src : art.placeholder;
  return (
    <img
      key={`${resolved}:${retryCount}`}
      src={resolved}
      alt={alt}
      className={className}
      loading={loading}
      referrerPolicy="no-referrer"
      onError={() => {
        if (resolved !== art.placeholder) setFailedSrc(resolved);
      }}
    />
  );
}
