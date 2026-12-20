import { memo, type CSSProperties } from "react";
import type { AuraTheme, Track } from "../data";
import { Artwork } from "./Artwork";

/**
 * Pure-DOM ambient aurora backdrop designed specifically for liquid-glass dom-snapshot.ts.
 * ZERO CSS filter: blur(), ZERO transform: rotate(), ZERO conic-gradient, ZERO pseudo-elements.
 * Every radial bloom, crisp floating orb, and fine luminous ring is directly painted and refracted
 * by WebGL2 GlassCard/GlassButton/GlassTabs bevels with real chromatic dispersion.
 */
export const AuroraBackdrop = memo(function AuroraBackdrop({
  theme,
  current,
}: {
  theme: AuraTheme;
  current: Track;
}) {
  const trackAccent = current.accent ?? theme.accent;
  const baseStyle: CSSProperties = {
    backgroundColor: theme.base,
    backgroundImage: [
      `radial-gradient(ellipse 56% 52% at 50% 42%, ${trackAccent}2e 0%, ${trackAccent}0d 38%, transparent 72%)`,
      ...theme.gradients,
    ].join(", "),
  };

  return (
    <div className="ambient-backdrop" aria-hidden="true" style={baseStyle}>
      <Artwork className="ambient-art" src={current.image} />
      {theme.orbs.map((orb, i) => (
        <span
          key={`${theme.id}-${i}`}
          className="ambient-orb"
          style={{
            left: orb.left,
            top: orb.top,
            width: `${orb.size}px`,
            height: `${orb.size}px`,
            background: orb.background,
            opacity: orb.opacity,
          }}
        />
      ))}
      <span
        className="ambient-ring ambient-ring-lg"
        style={{ borderColor: `${theme.accent}33` }}
      />
      <span
        className="ambient-ring ambient-ring-sm"
        style={{ borderColor: `${trackAccent}3d` }}
      />
      <span
        className="ambient-horizon"
        style={{
          background: `linear-gradient(90deg, transparent 0%, ${theme.accent}55 24%, #ffffff38 50%, ${trackAccent}55 76%, transparent 100%)`,
        }}
      />
    </div>
  );
});
