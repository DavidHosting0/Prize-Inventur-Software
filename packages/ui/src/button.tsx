import type { ButtonHTMLAttributes, ReactNode } from "react";
import { cn } from "./cn";

type Variant = "primary" | "secondary" | "ghost" | "danger" | "success";
type Size = "sm" | "md" | "lg" | "icon";

const variants: Record<Variant, string> = {
  primary:
    "bg-[var(--primary)] text-white hover:bg-[var(--primary-hover)] border-[var(--primary)] shadow-[var(--shadow-sm)]",
  secondary:
    "bg-[var(--card)] text-[var(--text)] border-[var(--border)] shadow-[var(--shadow-sm)] hover:bg-[var(--card-hover)] hover:border-[var(--border-strong)]",
  ghost:
    "bg-transparent text-[var(--text-muted)] border-transparent hover:bg-[var(--card-hover)] hover:text-[var(--text)]",
  danger:
    "bg-[var(--card)] text-[var(--danger)] border-[var(--border)] shadow-[var(--shadow-sm)] hover:bg-[var(--danger-muted)] hover:border-[var(--danger-dot)]",
  success:
    "bg-[var(--success)] text-white hover:bg-[var(--success-hover)] border-transparent",
};

const sizes: Record<Size, string> = {
  sm: "h-8 px-2.5 text-xs",
  md: "h-9 px-3 text-sm",
  lg: "h-11 px-4 text-sm",
  icon: "h-8 w-8 p-0 text-sm",
};

/** Button look for other elements, e.g. a link that acts as a button. */
export function buttonClassName({
  variant = "primary",
  size = "md",
  className,
}: { variant?: Variant; size?: Size; className?: string } = {}) {
  return cn(
    "inline-flex items-center justify-center gap-2 rounded-[var(--radius-sm)] border font-medium transition-colors disabled:opacity-50 disabled:pointer-events-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] focus-visible:ring-offset-1 focus-visible:ring-offset-[var(--bg)]",
    variants[variant],
    sizes[size],
    className
  );
}

export function Button({
  className,
  variant = "primary",
  size = "md",
  children,
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: Variant;
  size?: Size;
  children?: ReactNode;
}) {
  return (
    <button
      className={buttonClassName({ variant, size, className })}
      {...props}
    >
      {children}
    </button>
  );
}
