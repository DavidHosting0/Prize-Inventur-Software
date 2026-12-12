"use client";

import type { ReactNode } from "react";
import { Breadcrumbs, type Crumb } from "./breadcrumbs";

/**
 * Page heading inside the content area: trail (hotel or group, then the
 * page's own crumbs), title, subtitle, and the page actions on the right.
 */
export function PageHeader({
  title,
  subtitle,
  breadcrumbs,
  actions,
  context,
  titleAddon,
}: {
  title: string;
  subtitle?: string;
  breadcrumbs?: Crumb[];
  actions?: ReactNode;
  /** First crumb: the hotel name, or the group. */
  context?: string;
  /** Shown next to the title, e.g. a status badge. */
  titleAddon?: ReactNode;
}) {
  const own = breadcrumbs ?? [];
  const trail: Crumb[] = [
    ...(context && own[0]?.label !== context ? [{ label: context }] : []),
    ...own,
    // A last crumb without a link already names this page.
    ...(title && own.length && !own[own.length - 1]!.href ? [] : [{ label: title }]),
  ];

  return (
    <div className="page-head">
      <div className="min-w-0 flex-1 basis-[280px]">
        {trail.length > 1 ? <Breadcrumbs items={trail} /> : null}
        <div className="flex min-w-0 items-center gap-2.5">
          <h1 className="page-title truncate">{title}</h1>
          {titleAddon}
        </div>
        {subtitle ? <p className="page-subtitle m-0">{subtitle}</p> : null}
      </div>
      {actions ? (
        <div className="flex shrink-0 flex-wrap items-center gap-2">{actions}</div>
      ) : null}
    </div>
  );
}
