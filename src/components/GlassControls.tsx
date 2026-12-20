import {
  createContext,
  useContext,
  useEffect,
  useMemo,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import { flushSync } from "react-dom";
import { Button } from "@ui-sdk/react/button";
import {
  GlassButton as UpstreamButton,
  type GlassButtonProps,
} from "./liquid-glass/glass-button";
import {
  GlassActionButton as UpstreamActionButton,
  type GlassActionButtonProps,
} from "./liquid-glass/glass-action-button";
import {
  GlassButtonGroup as UpstreamButtonGroup,
  GlassButtonGroupItem,
  GlassButtonGroupSeparator,
  GlassButtonGroupText,
  type GlassButtonGroupProps,
} from "./liquid-glass/glass-button-group";
import {
  GlassTabs as UpstreamTabs,
  type GlassTabsProps,
} from "./liquid-glass/glass-tabs";
import {
  GlassCard as UpstreamCard,
  type GlassCardProps,
} from "./liquid-glass/glass-card";
import {
  GlassBadge as UpstreamBadge,
  type GlassBadgeProps,
} from "./liquid-glass/glass-badge";
import {
  GlassInput as UpstreamInput,
  type GlassInputProps,
} from "./liquid-glass/glass-input";
import {
  GlassSearch as UpstreamSearch,
  type GlassSearchProps,
} from "./liquid-glass/glass-search";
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
import {
  RangeSlider as UpstreamRangeSlider,
  type RangeSliderProps,
} from "./liquid-glass/controls/RangeSlider";
import {
  Switch as UpstreamSwitch,
  type SwitchProps,
} from "./liquid-glass/controls/Switch";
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
  tint = 0.28,
  blur = 4,
  live = false,
  optics,
  except,
  gpuCss = false,
  ...props
}: GlassCardProps & { gpuCss?: boolean }) {
  const { reduced, tuning, tintColor } = useContext(EffectsContext);
  const widgetTint = Math.min(0.68, Math.max(0.14, tint));
  const isCoarse = typeof matchMedia === "function" && matchMedia("(pointer: coarse)").matches;
  const widgetOptics = useMemo<GlassOptics>(
    () => ({
      tintColor,
      borderColor: "#ffffff",
      borderAlpha: 0.38,
      borderWidth: 1.1,
      outlineColor: "#000000",
      outlineAlpha: 0.2,
      outlineWidth: 0.5,
      bendMode: "bezel",
      bendDepth: 0.26,
      refraction: Math.min(2.6, tuning.refraction * 1.2),
      rimShine: 0.88,
      dispersion: Math.min(0.6, tuning.dispersion * 1.45),
      frostMix: 0.36,
      frostEdge: 1.25,
      saturation: 1.8,
      zoom: 1.03,
      light: 0.85,
      fresnel: 1.35,
      caustic: 1.3,
      reflection: isCoarse ? 0 : 1.2,
      mirror: isCoarse ? 0 : 1.25,
      cursorLight: !isCoarse,
      dark: {
        tintColor,
        tint: widgetTint,
        borderColor: "#ffffff",
        borderAlpha: 0.38,
        outlineColor: "#000000",
        outlineAlpha: 0.2,
      },
      ...optics,
    }),
    [tintColor, tuning.refraction, tuning.dispersion, widgetTint, optics, isCoarse],
  );
  const classes = `glass-widget-card ${className}`;
  if (reduced || android || gpuCss) {
    return (
      <div {...props} className={`${classes} css-glass-widget`}>
        {children}
      </div>
    );
  }
  return (
    <UpstreamCard
      {...props}
      className={classes}
      tint={widgetTint}
      blur={blur}
      live={Boolean(live && tuning.liveGlass)}
      except={except}
      optics={widgetOptics}
    >
      {children}
    </UpstreamCard>
  );
}

export function GlassButton(props: GlassButtonProps) {
  const { reduced } = useContext(EffectsContext);
  if (!reduced && !android) return <UpstreamButton {...props} />;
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
  const { reduced } = useContext(EffectsContext);
  if (!reduced && !android) return <UpstreamActionButton {...props} />;
  const {
    children,
    onAction,
    size = "md",
    className = "",
    material = "clear",
    icon,
  } = props;
  return (
    <button
      type="button"
      className={`css-glass-button css-glass-${size} ${material === "clear" ? "css-glass-clear" : ""} ${className}`}
      onClick={() => {
        void onAction();
      }}
    >
      {children}
      {icon}
    </button>
  );
}

export function GlassButtonGroup(props: GlassButtonGroupProps) {
  const { reduced } = useContext(EffectsContext);
  if (!reduced && !android) return <UpstreamButtonGroup {...props} />;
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
  const { reduced } = useContext(EffectsContext);
  if (!reduced && !android) return <UpstreamBadge {...props} />;
  return (
    <span className={`css-glass-badge ${props.className ?? ""}`}>
      {props.children}
    </span>
  );
}

export function GlassTabs<T extends string>(props: GlassTabsProps<T>) {
  const { reduced } = useContext(EffectsContext);
  if (!reduced && !android) return <UpstreamTabs {...props} />;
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
  const { reduced } = useContext(EffectsContext);
  if (reduced || android || disabled) {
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
  return <UpstreamRangeSlider {...props} />;
}

export function GlassSwitch(props: SwitchProps) {
  const { reduced } = useContext(EffectsContext);
  if (!reduced && !android) return <UpstreamSwitch {...props} />;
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
  const { reduced } = useContext(EffectsContext);
  if (!reduced && !android) return <UpstreamInput {...props} />;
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
  const { reduced } = useContext(EffectsContext);
  if (!reduced && !android) return <UpstreamSearch {...props} />;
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
