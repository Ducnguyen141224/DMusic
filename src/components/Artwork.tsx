import { useState, type ImgHTMLAttributes } from "react";
import { art } from "../data";

export function Artwork({
  src,
  alt = "",
  ...props
}: Omit<ImgHTMLAttributes<HTMLImageElement>, "crossOrigin" | "onError">) {
  const [unavailable, setUnavailable] = useState<string>();
  const image = src && src !== unavailable ? src : art.placeholder;

  return (
    <img
      {...props}
      src={image}
      alt={alt}
      crossOrigin="anonymous"
      onError={() => {
        if (image !== art.placeholder) setUnavailable(image);
      }}
    />
  );
}
