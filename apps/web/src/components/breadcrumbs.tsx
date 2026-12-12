"use client";

import { ChevronRight } from "lucide-react";
import { HotelLink } from "./hotel-link";

export type Crumb = {
  label: string;
  href?: string;
};

export function Breadcrumbs({ items }: { items: Crumb[] }) {
  if (!items.length) return null;
  return (
    <nav className="breadcrumb-bar" aria-label="Breadcrumb">
      {items.map((item, i) => {
        const last = i === items.length - 1;
        return (
          <span key={`${item.label}-${i}`} className="inline-flex min-w-0 items-center gap-1.5">
            {i > 0 ? (
              <span className="breadcrumb-sep" aria-hidden="true">
                <ChevronRight className="h-3 w-3" />
              </span>
            ) : null}
            {item.href && !last ? (
              <HotelLink href={item.href}>{item.label}</HotelLink>
            ) : (
              <span className="breadcrumb-current truncate" aria-current={last ? "page" : undefined}>
                {item.label}
              </span>
            )}
          </span>
        );
      })}
    </nav>
  );
}
