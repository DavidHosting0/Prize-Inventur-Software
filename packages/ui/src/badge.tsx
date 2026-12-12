import type { HTMLAttributes } from "react";
import { cn } from "./cn";

type Tone = "default" | "success" | "warning" | "danger" | "primary";

const tones: Record<Tone, string> = {
  default: "bg-[var(--neutral-muted)] text-[var(--text-muted)] before:bg-[var(--text-dim)]",
  success: "bg-[var(--success-muted)] text-[var(--success)] before:bg-[var(--success-dot)]",
  warning: "bg-[var(--warning-muted)] text-[var(--warning)] before:bg-[var(--warning-dot)]",
  danger: "bg-[var(--danger-muted)] text-[var(--danger)] before:bg-[var(--danger-dot)]",
  primary: "bg-[var(--primary-muted)] text-[var(--primary)] before:bg-[var(--primary)]",
};

/** Status pill: soft background, coloured dot, normal case. */
export function Badge({
  className,
  tone = "default",
  dot = true,
  ...props
}: HTMLAttributes<HTMLSpanElement> & { tone?: Tone; dot?: boolean }) {
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1.5 whitespace-nowrap rounded-full px-2 py-px text-[11.5px] font-medium leading-[18px]",
        dot && "before:h-1.5 before:w-1.5 before:shrink-0 before:rounded-full before:content-['']",
        tones[tone],
        className
      )}
      {...props}
    />
  );
}
