"use client";

import { useTranslations } from "next-intl";
import { AlertTriangle } from "lucide-react";
import { cn } from "@prize/ui";
import type { PlausibilityWarning } from "@/lib/plausibility";

/** Amber hints under an input: the booking still works, but a number looks wrong. */
export function PlausibilityHints({
  warnings,
  format,
  className,
}: {
  warnings: PlausibilityWarning[];
  /** Formats a price for PRICE_JUMP. */
  format?: (n: number) => string;
  className?: string;
}) {
  const t = useTranslations("plausibility");
  if (warnings.length === 0) return null;
  return (
    <ul className={cn("space-y-1", className)} role="status">
      {warnings.map((w) => (
        <li
          key={w.code}
          className="flex items-start gap-1.5 rounded-[var(--radius-sm)] bg-[var(--warning-muted)] px-2 py-1 text-[12px] leading-snug text-[var(--warning)]"
        >
          <AlertTriangle className="mt-[1px] h-3.5 w-3.5 shrink-0" />
          <span>
            {w.code === "LIQUID_ML"
              ? t("LIQUID_ML", { ml: w.ml, bottles: w.bottles })
              : w.code === "PRICE_JUMP"
                ? t(w.percent > 0 ? "PRICE_UP" : "PRICE_DOWN", {
                    percent: Math.abs(w.percent),
                    ref: format ? format(w.refPrice) : String(w.refPrice),
                  })
                : w.code === "QTY_HIGH"
                  ? t("QTY_HIGH", { typical: w.typical })
                  : w.code === "NEGATIVE_RESULT"
                    ? t("NEGATIVE_RESULT", { after: w.after })
                    : w.code === "LARGE_SHARE"
                      ? t("LARGE_SHARE", { percent: w.percent })
                      : t(w.code)}
          </span>
        </li>
      ))}
    </ul>
  );
}
