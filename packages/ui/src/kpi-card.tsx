import type { ReactNode } from "react";
import { Card } from "./card";
import { cn } from "./cn";
import { Sparkline } from "./sparkline";

type Tone = "default" | "success" | "warning" | "danger";

const hintTones: Record<Tone, string> = {
  default: "text-[var(--text-dim)]",
  success: "text-[var(--success)]",
  warning: "text-[var(--warning)]",
  danger: "text-[var(--danger)]",
};

const iconTones: Record<Tone | "primary", string> = {
  default: "bg-[var(--primary-muted)] text-[var(--primary)]",
  primary: "bg-[var(--primary-muted)] text-[var(--primary)]",
  success: "bg-[var(--success-muted)] text-[var(--success)]",
  warning: "bg-[var(--warning-muted)] text-[var(--warning)]",
  danger: "bg-[var(--danger-muted)] text-[var(--danger)]",
};

const deltaTones = {
  success: "bg-[var(--success-muted)] text-[var(--success)]",
  danger: "bg-[var(--danger-muted)] text-[var(--danger)]",
  neutral: "bg-[var(--neutral-muted)] text-[var(--text-muted)]",
};

export type KpiDelta = {
  text: string;
  tone?: keyof typeof deltaTones;
};

/**
 * Key figure: icon tile and label, a large value with an optional trend
 * line, and a footer with a change pill and a hint.
 */
export function KpiCard({
  label,
  value,
  hint,
  tone = "default",
  icon,
  iconTone,
  trend,
  delta,
  action,
  className,
}: {
  label: string;
  value: ReactNode;
  hint?: ReactNode;
  tone?: Tone;
  icon?: ReactNode;
  iconTone?: Tone | "primary";
  trend?: number[];
  delta?: KpiDelta;
  /** Top-right element, e.g. a link arrow. */
  action?: ReactNode;
  className?: string;
}) {
  return (
    <Card className={cn("flex min-w-0 flex-col px-[18px] pb-3.5 pt-4", className)}>
      <div className="flex items-center gap-2.5 text-[12.5px] font-medium text-[var(--text-muted)]">
        {icon ? (
          <span
            className={cn(
              "flex h-7 w-7 shrink-0 items-center justify-center rounded-[7px] [&>svg]:h-4 [&>svg]:w-4",
              iconTones[iconTone ?? (tone === "default" ? "primary" : tone)]
            )}
          >
            {icon}
          </span>
        ) : null}
        <span className="min-w-0 flex-1 truncate">{label}</span>
        {action}
      </div>
      <div className="mt-3 flex items-end justify-between gap-2">
        <div className="min-w-0 truncate text-[24px] font-semibold leading-[1.1] tracking-[-0.02em] text-[var(--text)] tabular-nums">
          {value}
        </div>
        {trend && trend.length > 1 ? <Sparkline values={trend} className="shrink-0" /> : null}
      </div>
      {hint || delta ? (
        <div className="mt-2 flex min-w-0 items-center gap-2 text-[12px]">
          {delta ? (
            <span
              className={cn(
                "shrink-0 rounded-full px-[7px] py-px text-[11.5px] font-medium tabular-nums",
                deltaTones[delta.tone ?? "neutral"]
              )}
            >
              {delta.text}
            </span>
          ) : null}
          {hint ? <span className={cn("min-w-0 truncate", hintTones[tone])}>{hint}</span> : null}
        </div>
      ) : null}
    </Card>
  );
}
