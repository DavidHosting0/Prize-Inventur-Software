import type { InputHTMLAttributes, LabelHTMLAttributes } from "react";
import { cn } from "./cn";

export function Input({
  className,
  ...props
}: InputHTMLAttributes<HTMLInputElement>) {
  return (
    <input
      className={cn(
        "h-9 w-full rounded-[var(--radius-sm)] border border-[var(--border)] bg-[var(--input-bg)] px-3 text-sm text-[var(--text)] placeholder:text-[var(--text-dim)] outline-none focus:border-[var(--primary)] focus:ring-[3px] focus:ring-[var(--primary-muted)]",
        className
      )}
      {...props}
    />
  );
}

export function Label({
  className,
  ...props
}: LabelHTMLAttributes<HTMLLabelElement>) {
  return (
    <label
      className={cn(
        "mb-1.5 block text-[12.5px] font-medium text-[var(--text-muted)]",
        className
      )}
      {...props}
    />
  );
}
