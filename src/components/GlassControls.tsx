import {
  createContext,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import { flushSync } from "react-dom";
import { Button } from "@ui-sdk/react/button";
import { type GlassButtonProps } from "./liquid-glass/glass-button";
import { type GlassActionButtonProps } from "./liquid-glass/glass-action-button";
import {
  GlassButtonGroupItem,
  GlassButtonGroupSeparator,
  GlassButtonGroupText,
  type GlassButtonGroupProps,
} from "./liquid-glass/glass-button-group";
import { type GlassTabsProps } from "./liquid-glass/glass-tabs";
import {
  GlassCard as UpstreamCard,
  type GlassCardProps,
} from "./liquid-glass/glass-card";
import { type GlassBadgeProps } from "./liquid-glass/glass-badge";
import { type GlassInputProps } from "./liquid-glass/glass-input";
import { type GlassSearchProps } from "./liquid-glass/glass-search";
import {
  GlassPopover,
  GlassPopoverClose,
  GlassPopoverContent,
  GlassPopoverDescription,
  GlassPopoverTitle,
  GlassPopoverTrigger,
} from "./liquid-glass/glass-popover";
import {
  GlassMenu,
  GlassMenuCheckboxItem,
  GlassMenuContent,
  GlassMenuGroup,
  GlassMenuItem,
  GlassMenuLabel,
  GlassMenuRadioGroup,
  GlassMenuRadioItem,
  GlassMenuSeparator,
  GlassMenuShortcut,
  GlassMenuTrigger,
} from "./liquid-glass/glass-menu";
import {
  GlassDialog,
  GlassDialogClose,
  GlassDialogContent,
  GlassDialogDescription,
  GlassDialogFooter,
  GlassDialogIcon,
  GlassDialogTitle,
  GlassDialogTrigger,
} from "./liquid-glass/glass-dialog";
import {
  GlassAccordion,
  GlassAccordionContent,
  GlassAccordionItem,
  GlassAccordionTrigger,
} from "./liquid-glass/glass-accordion";
import {
  GlassToaster as UpstreamToaster,
  toast,
  type GlassToasterProps,
} from "./liquid-glass/glass-toast";
import { android } from "../backend";
import { GlassCounter } from "./liquid-glass/glass-counter";
import type { GlassOptics } from "./liquid-glass/glass-layer";
import { type RangeSliderProps } from "./liquid-glass/controls/RangeSlider";
import { type SwitchProps } from "./liquid-glass/controls/Switch";
import { setGlassTempo } from "./liquid-glass/engine";
import {
  sweepFrom,
  sweepPage,
  type SweepFrom,
} from "./liquid-glass/glass-sweep";

export interface GlassTuning {
  refraction: number;
  dispersion: number;
  clarity: number;
  liveGlass: boolean;
}

export const DEFAULT_GLASS_TUNING: GlassTuning = {
  refraction: 1.85,
  dispersion: 0.24,
  clarity: 0.36,
  liveGlass: true,
};

interface EffectsState {
  reduced: boolean;
  tuning: GlassTuning;
  tintColor: string;
}

const EffectsContext = createContext<EffectsState>({
  reduced: false,
  tuning: DEFAULT_GLASS_TUNING,
  tintColor: "#0e0c14",
});

export function useGlassEffects() {
  return useContext(EffectsContext);
}

const subscribeReduced = (callback: () => void) => {
  const media = matchMedia("(prefers-reduced-motion: reduce)");
  media.addEventListener("change", callback);
  return () => media.removeEventListener("change", callback);
};

export function GlassEffectsProvider({
  reduced,
  tuning = DEFAULT_GLASS_TUNING,
  tintColor = "#0e0c14",
  children,
}: {
  reduced: boolean;
  tuning?: GlassTuning;
  tintColor?: string;
  children: ReactNode;
}) {
  const systemReduced = useSyncExternalStore(
    subscribeReduced,
    () => matchMedia("(prefers-reduced-motion: reduce)").matches,
    () => false,
  );
  const isReduced = reduced || systemReduced;
  useEffect(() => {
    setGlassTempo(isReduced ? "default" : "quick");
    return () => setGlassTempo("default");
  }, [isReduced]);
  const value = useMemo<EffectsState>(
    () => ({
      reduced: isReduced,
      tuning,
      tintColor,
    }),
    [isReduced, tuning, tintColor],
  );
  return (
    <EffectsContext.Provider value={value}>{children}</EffectsContext.Provider>
  );
}

export function GlassPanel({
  children,
  className = "",
  tint,
  blur = 10,
  live = false,
  optics,
  except = ".glass-panel, .topbar, .mobile-nav",
  ...props
}: GlassCardProps) {
  const { reduced, tuning, tintColor } = useContext(EffectsContext);
  const resolvedTint = tint ?? tuning.clarity;
  const shellOptics = useMemo<GlassOptics>(
    () => ({
      tintColor,
      borderColor: "#ffffff",
      borderAlpha: 0.28,
      borderWidth: 1,
      outlineColor: "#000000",
      outlineAlpha: 0.22,
      outlineWidth: 0.5,
      bendMode: "bezel",
      bendDepth: 0.18,
      refraction: tuning.refraction,
      rimShine: 0.72,
      dispersion: tuning.dispersion,
      frostMix: 0.52,
      frostEdge: 1.1,
      saturation: 1.65,
      light: 0.65,
      fresnel: 1.2,
      caustic: 1.15,
      reflection: 0,
      mirror: 0,
      cursorLight: false,
      dark: {
        tintColor,
        tint: resolvedTint,
        borderColor: "#ffffff",
        borderAlpha: 0.28,
        outlineColor: "#000000",
        outlineAlpha: 0.22,
      },
      ...optics,
    }),
    [tintColor, tuning.refraction, tuning.dispersion, resolvedTint, optics],
  );
  const classes = `glass-panel rounded-[28px] ${className}`;
  if (reduced || android) {
    return (
      <div {...props} className={`${classes} css-glass-panel`}>
        {children}
      </div>
    );
  }
  return (
    <UpstreamCard
      {...props}
      className={classes}
      tint={resolvedTint}
      blur={blur}
      live={Boolean(live && tuning.liveGlass)}
      except={except}
      optics={shellOptics}
    >
      {children}
    </UpstreamCard>
  );
}

export function GlassWidgetCard({
  children,
  className = "",
  tint: _tint,
  blur: _blur,
  live: _live,
  optics: _optics,
  except: _except,
  gpuCss: _gpuCss,
  ...props
}: GlassCardProps & { gpuCss?: boolean }) {
  // Keep WebGL2 shaders strictly on the 4 shell GlassPanels to minimize RAM.
  return (
    <div {...props} className={`glass-widget-card css-glass-widget ${className}`}>
      {children}
    </div>
  );
}

export function GlassButton(props: GlassButtonProps) {
  const {
    children,
    icon,
    iconPosition = "end",
    size = "md",
    className = "",
    material = "clear",
    pull: _pull,
    tint: _tint,
    tempo: _tempo,
    asChild: _asChild,
    ...rest
  } = props;
  return (
    <Button
      {...rest}
      className={`css-glass-button css-glass-${size} ${material === "clear" ? "css-glass-clear" : ""} ${className}`}
    >
      {icon && iconPosition === "start" ? icon : null}
      {children}
      {icon && iconPosition === "end" ? icon : null}
    </Button>
  );
}

export function GlassActionButton(props: GlassActionButtonProps) {
  const {
    children,
    onAction,
    pendingLabel = "Đang xử lý…",
    successLabel = "Đã xong",
    errorLabel = "Thử lại",
    resetAfter = 1800,
    resetKey,
    onActionError,
    size = "md",
    className = "",
    material = "clear",
    icon,
    disabled,
    type = "button",
    sweep: _sweep,
    tint: _tint,
    ...rest
  } = props;
  const [phase, setPhase] = useState<"idle" | "pending" | "success" | "failed">("idle");
  const timerRef = useRef<number | null>(null);
  const mountedRef = useRef(true);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      if (timerRef.current !== null) window.clearTimeout(timerRef.current);
    };
  }, []);
  useEffect(() => {
    setPhase("idle");
  }, [resetKey]);
  const label =
    phase === "pending"
      ? pendingLabel
      : phase === "success"
        ? successLabel
        : phase === "failed"
          ? errorLabel
          : children;
  return (
    <button
      {...rest}
      type={type}
      disabled={disabled || phase === "pending"}
      aria-busy={phase === "pending" || undefined}
      className={`css-glass-button css-glass-${size} ${material === "clear" ? "css-glass-clear" : ""} ${phase !== "idle" ? `is-${phase}` : ""} ${className}`}
      onClick={() => {
        if (phase === "pending") return;
        if (timerRef.current !== null) {
          window.clearTimeout(timerRef.current);
          timerRef.current = null;
        }
        setPhase("pending");
        Promise.resolve()
          .then(() => onAction())
          .then(() => {
            if (!mountedRef.current) return;
            setPhase("success");
            if (resetAfter && resetAfter > 0) {
              timerRef.current = window.setTimeout(() => {
                if (mountedRef.current) setPhase("idle");
              }, resetAfter);
            }
          })
          .catch((err) => {
            if (!mountedRef.current) return;
            onActionError?.(err);
            setPhase("failed");
            if (resetAfter && resetAfter > 0) {
              timerRef.current = window.setTimeout(() => {
                if (mountedRef.current) setPhase("idle");
              }, resetAfter);
            }
          });
      }}
    >
      {label}
      {icon}
    </button>
  );
}

export function GlassButtonGroup(props: GlassButtonGroupProps) {
  return (
    <div
      role="toolbar"
      aria-label={props["aria-label"]}
      className={`css-glass-group ${props.className ?? ""}`}
    >
      {props.children}
    </div>
  );
}

export function GlassBadge(props: GlassBadgeProps) {
  return (
    <span className={`css-glass-badge ${props.className ?? ""}`}>
      {props.children}
    </span>
  );
}

export function GlassTabs<T extends string>(props: GlassTabsProps<T>) {
  return (
    <div
      role="radiogroup"
      aria-label={props["aria-label"]}
      className={`css-glass-tabs ${props.className ?? ""}`}
    >
      {props.options.map((o, index) => (
        <button
          key={o.value}
          role="radio"
          aria-checked={props.value === o.value}
          tabIndex={props.value === o.value ? 0 : -1}
          onClick={() => props.onValueChange(o.value)}
          onKeyDown={(event) => {
            const direction =
              event.key === "ArrowRight"
                ? 1
                : event.key === "ArrowLeft"
                  ? -1
                  : 0;
            if (!direction) return;
            event.preventDefault();
            const next =
              (index + direction + props.options.length) % props.options.length;
            props.onValueChange(props.options[next].value);
            (
              event.currentTarget.parentElement?.children[next] as HTMLElement
            )?.focus();
          }}
        >
          {o.icon}
          {o.label}
        </button>
      ))}
    </div>
  );
}

export function GlassRangeSlider({
  disabled = false,
  ...props
}: RangeSliderProps & { disabled?: boolean }) {
  const min = props.min ?? 0;
  const max = props.max ?? 100;
  const value = props.value ?? min;
  const pct = max > min ? Math.max(0, Math.min(100, ((value - min) / (max - min)) * 100)) : 0;
  return (
    <input
      type="range"
      className="volume-range native-glass-range"
      aria-label={props.label}
      value={value}
      min={min}
      max={max}
      step={props.step ?? 1}
      disabled={disabled}
      style={{ "--progress": `${pct}%` } as React.CSSProperties}
      onChange={(event) => props.onChange?.(Number(event.target.value))}
    />
  );
}

export function GlassSwitch(props: SwitchProps) {
  const checked = Boolean(props.checked);
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={props.label}
      disabled={props.disabled}
      className={`toggle ${checked ? "checked" : ""}`}
      onClick={() => props.onChange?.(!checked)}
    >
      <span />
    </button>
  );
}

export function GlassInput(props: GlassInputProps) {
  const {
    start,
    end,
    clearable: _clearable,
    clearLabel = "Xóa",
    className = "",
    inputClassName = "",
    value,
    onValueChange,
    ...rest
  } = props;
  const textValue = typeof value === "string" ? value : "";
  return (
    <div className={`css-glass-input ${className}`}>
      {start}
      <input
        {...(rest as React.InputHTMLAttributes<HTMLInputElement>)}
        className={inputClassName}
        value={textValue}
        onChange={(e) => onValueChange?.(e.target.value, undefined as never)}
      />
      {textValue ? (
        <button
          type="button"
          className="css-glass-input-clear"
          aria-label={clearLabel}
          onClick={() => onValueChange?.("", undefined as never)}
        >
          ×
        </button>
      ) : (
        end
      )}
    </div>
  );
}

export function GlassSearch(props: GlassSearchProps) {
  return (
    <div className={`css-glass-search-fallback ${props.className ?? ""}`}>
      <p className="css-glass-search-title">{props.placeholder ?? props.label}</p>
      <div className="css-glass-search-chips">
        {props.layers.map((layer) => (
          <span key={layer.value} className="css-glass-badge">
            {layer.label}
          </span>
        ))}
      </div>
    </div>
  );
}

export function GlassToaster(props: GlassToasterProps) {
  const { reduced } = useContext(EffectsContext);
  if (reduced) return null;
  return <UpstreamToaster gather={false} {...props} />;
}

export function notifyGlass(
  message: string,
  reduced: boolean,
  fallbackSetter?: (msg: string) => void,
) {
  if (reduced) {
    fallbackSetter?.(message);
    return;
  }
  try {
    toast(message);
  } catch {
    fallbackSetter?.(message);
  }
}

export function triggerAuraSweep(
  control: Element | null,
  from: SweepFrom,
  colors: string[] | null,
  applyChange: () => void,
  reduced: boolean,
) {
  if (reduced || !control) {
    applyChange();
    return;
  }
  const change = () => {
    flushSync(() => {
      applyChange();
    });
  };
  try {
    const started = sweepPage({
      ...sweepFrom(control, from),
      colors,
      work: Promise.resolve(),
      change,
    });
    if (!started) applyChange();
  } catch {
    applyChange();
  }
}

export {
  GlassButtonGroupItem,
  GlassButtonGroupSeparator,
  GlassButtonGroupText,
  GlassPopover,
  GlassPopoverClose,
  GlassPopoverContent,
  GlassPopoverDescription,
  GlassPopoverTitle,
  GlassPopoverTrigger,
  GlassMenu,
  GlassMenuCheckboxItem,
  GlassMenuContent,
  GlassMenuGroup,
  GlassMenuItem,
  GlassMenuLabel,
  GlassMenuRadioGroup,
  GlassMenuRadioItem,
  GlassMenuSeparator,
  GlassMenuShortcut,
  GlassMenuTrigger,
  GlassDialog,
  GlassDialogClose,
  GlassDialogContent,
  GlassDialogDescription,
  GlassDialogFooter,
  GlassDialogIcon,
  GlassDialogTitle,
  GlassDialogTrigger,
  GlassAccordion,
  GlassAccordionContent,
  GlassAccordionItem,
  GlassAccordionTrigger,
  GlassCounter,
};
