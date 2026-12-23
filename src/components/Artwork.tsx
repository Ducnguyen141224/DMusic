import { useEffect, useState, type ImgHTMLAttributes } from "react";
import { art } from "../data";

const MAX_RETRIES = 2;

export function Artwork({
  src,
  alt = "",
  ...props
}: Omit<ImgHTMLAttributes<HTMLImageElement>, "crossOrigin" | "onError" | "referrerPolicy">) {
  const [unavailable, setUnavailable] = useState<string>();
  const [retryTick, setRetryTick] = useState(0);
  const image = src && src !== unavailable ? src : art.placeholder;

  useEffect(() => {
    setRetryTick(0);
  }, [src]);

  useEffect(() => {
    if (!src || src === art.placeholder || unavailable !== src || retryTick >= MAX_RETRIES) {
      return;
    }
    let cancelled = false;
    const delay = (retryTick === 0 ? 1200 : 3200) + Math.floor(Math.random() * 800);
    let probe: HTMLImageElement | null = null;
    const timer = window.setTimeout(() => {
      probe = new Image();
      probe.crossOrigin = "anonymous";
      probe.referrerPolicy = "no-referrer";
      probe.onload = () => {
        if (!cancelled) {
          // A successful probe can still be followed by a failed displayed image.
          // Count the attempt in both cases so an intermittent host cannot loop forever.
          setRetryTick((prev) => prev + 1);
          setUnavailable((prev) => (prev === src ? undefined : prev));
        }
      };
      probe.onerror = () => {
        if (!cancelled) {
          setRetryTick((prev) => prev + 1);
        }
      };
      probe.src = src;
    }, delay);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
      if (probe) {
        probe.onload = null;
        probe.onerror = null;
      }
    };
  }, [src, unavailable, retryTick]);

  return (
    <img
      {...props}
      src={image}
      alt={alt}
      crossOrigin="anonymous"
      referrerPolicy="no-referrer"
      onError={() => {
        if (image !== art.placeholder) setUnavailable(image);
      }}
    />
  );
}
