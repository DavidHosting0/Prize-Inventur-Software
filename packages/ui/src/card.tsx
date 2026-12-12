import type { HTMLAttributes, ReactNode } from "react";
import { cn } from "./cn";

export function Card({
  className,
  children,
  ...props
}: HTMLAttributes<HTMLDivElement> & { children?: ReactNode }) {
  return (
    <div
      className={cn(
        "rounded-[var(--radius)] border border-[var(--border)] bg-[var(--card)] shadow-[var(--shadow-sm)]",
        className
      )}
      {...props}
    >
      {children}
    </div>
  );
}

export function CardHeader({
  className,
  children,
  ...props
}: HTMLAttributes<HTMLDivElement>) {
  return (
    <div
      className={cn(
        "flex items-center justify-between gap-3 rounded-t-[var(--radius)] border-b border-[var(--border-subtle)] bg-[var(--card)] px-[18px] py-3.5",
        className
      )}
      {...props}
    >
      {children}
    </div>
  );
}

/** Card heading: title with an optional grey line below. */
export function CardTitle({
  title,
  subtitle,
  className,
}: {
  title: ReactNode;
  subtitle?: ReactNode;
  className?: string;
}) {
  return (
    <div className={cn("min-w-0", className)}>
      <h3 className="m-0 truncate text-[14px] font-semibold leading-5 text-[var(--text)]">
        {title}
      </h3>
      {subtitle ? (
        <div className="truncate text-[12px] leading-4 text-[var(--text-dim)]">{subtitle}</div>
      ) : null}
    </div>
  );
}

export function CardBody({
  className,
  children,
  ...props
}: HTMLAttributes<HTMLDivElement>) {
  return (
    <div className={cn("px-[18px] py-4", className)} {...props}>
      {children}
    </div>
  );
}
