"use client";

import { useQuery } from "@tanstack/react-query";
import { useSession } from "next-auth/react";
import { useLocale, useTranslations } from "next-intl";
import { Building2, Check, ChevronsUpDown, LayoutGrid, Search } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { areaFromBrowserPath, hotelAppPath, localeAppPath } from "@/lib/hotel-url";
import { hotelColor, hotelInitials } from "@/lib/hotel-badge";

type HotelRow = {
  id: string;
  name: string;
  slug: string;
  currency: string;
  city: string | null;
};

/** Hotels a group account can open (shared by switcher and entry buttons). */
export function useMyHotels(enabled: boolean) {
  return useQuery({
    queryKey: ["my-hotels"],
    queryFn: async () => {
      const res = await fetch("/api/v1/hotels");
      if (!res.ok) throw new Error("Failed");
      return (await res.json()) as { hotels: HotelRow[] };
    },
    enabled,
    staleTime: 5 * 60_000,
  });
}

/**
 * Group accounts switch hotels with a plain link: same area in the other
 * hotel (stock → stock), no detour over the group page, Ctrl-click opens it
 * in a new tab. The URL carries the hotel, so tabs stay independent.
 */
export function HotelSwitcher() {
  const { data: session } = useSession();
  const locale = useLocale();
  const t = useTranslations("group");
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [section, setSection] = useState("/dashboard");
  const ref = useRef<HTMLDivElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);

  const isGroup = session?.user?.accountType === "GROUP";
  const currentSlug = session?.user?.hotelSlug ?? null;
  const hotels = useMyHotels(isGroup);
  const list = useMemo(() => hotels.data?.hotels ?? [], [hotels.data]);
  const current = list.find((h) => h.slug === currentSlug);

  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return list;
    return list.filter((h) => `${h.name} ${h.city ?? ""}`.toLowerCase().includes(q));
  }, [list, query]);

  function toggle() {
    if (!open) {
      // Same area in the other hotel; details (a count, an order) belong to
      // this hotel, so their list is the target.
      setSection(currentSlug ? areaFromBrowserPath(window.location.pathname) : "/dashboard");
      setQuery("");
    }
    setOpen((v) => !v);
  }

  useEffect(() => {
    if (!open) return;
    searchRef.current?.focus();
    function onDoc(e: MouseEvent) {
      if (!ref.current?.contains(e.target as Node)) setOpen(false);
    }
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") setOpen(false);
    }
    document.addEventListener("mousedown", onDoc);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDoc);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  if (!isGroup) {
    // Hotel accounts: their hotel, no switching.
    const name = session?.user?.hotelName ?? "";
    return (
      <div className="workspace-btn pointer-events-none">
        <HotelAvatar name={name} slug={currentSlug ?? name} />
        <span className="min-w-0 mobile:hidden">
          <b className="block max-w-[14rem] truncate text-[13px] font-semibold leading-tight">{name}</b>
          <small className="block text-[11.5px] leading-tight text-[var(--text-dim)]">
            {[t("hotelLabel"), session?.user?.currency].filter(Boolean).join(" · ")}
          </small>
        </span>
      </div>
    );
  }

  const title = currentSlug ? (current?.name ?? session?.user?.hotelName ?? "") : t("groupLabel");
  const subtitle = currentSlug
    ? [current?.city, session?.user?.currency].filter(Boolean).join(" · ")
    : t("hotelCount", { n: list.length });

  return (
    <div className="relative min-w-0" ref={ref}>
      <button
        type="button"
        onClick={toggle}
        aria-expanded={open}
        aria-haspopup="listbox"
        className="workspace-btn"
      >
        {currentSlug ? (
          <HotelAvatar name={title} slug={currentSlug} />
        ) : (
          <span className="hotel-avatar bg-[var(--navy)]">
            <Building2 className="h-3.5 w-3.5" />
          </span>
        )}
        <span className="min-w-0 mobile:hidden">
          <b className="block max-w-[14rem] truncate text-[13px] font-semibold leading-tight">{title}</b>
          <small className="block text-[11.5px] leading-tight text-[var(--text-dim)]">{subtitle}</small>
        </span>
        <ChevronsUpDown className="h-4 w-4 shrink-0 text-[var(--text-dim)]" />
      </button>
      {open ? (
        <div className="popover absolute left-0 z-50 mt-2 w-[340px] max-w-[calc(100vw-2rem)]">
          <div className="flex items-center gap-2 border-b border-[var(--border-subtle)] px-3 py-2.5">
            <Search className="h-4 w-4 text-[var(--text-dim)]" />
            <input
              ref={searchRef}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && shown[0]) {
                  window.location.assign(hotelAppPath(shown[0].slug, locale, section));
                }
              }}
              placeholder={t("searchHotels")}
              aria-label={t("searchHotels")}
              className="w-full bg-transparent text-[13px] text-[var(--text)] outline-none placeholder:text-[var(--text-dim)] focus-visible:outline-none"
            />
          </div>
          <div className="popover-label">{t("groupLabel")}</div>
          <a
            href={localeAppPath(locale, "/group/dashboard")}
            className="popover-item"
            data-current={!currentSlug ? "true" : undefined}
          >
            <span className="hotel-avatar bg-[var(--navy)]">
              <LayoutGrid className="h-3.5 w-3.5" />
            </span>
            <span className="min-w-0 flex-1">
              <span className="block truncate font-medium">{t("groupOverview")}</span>
              <span className="block text-[11.5px] text-[var(--text-dim)]">{t("compareHotels")}</span>
            </span>
            {!currentSlug ? <Check className="h-4 w-4 text-[var(--primary)]" /> : null}
          </a>
          <div className="popover-label">{t("hotelsLabel")}</div>
          <ul role="listbox" className="max-h-80 overflow-y-auto pb-1.5">
            {hotels.isLoading ? (
              <li className="px-4 py-2 text-xs text-[var(--text-dim)]">…</li>
            ) : null}
            {!hotels.isLoading && shown.length === 0 ? (
              <li className="px-4 py-2 text-xs text-[var(--text-dim)]">
                {list.length ? t("noMatch") : t("noHotels")}
              </li>
            ) : null}
            {shown.map((h) => {
              const active = h.slug === currentSlug;
              return (
                <li key={h.id} role="option" aria-selected={active}>
                  <a
                    href={hotelAppPath(h.slug, locale, section)}
                    aria-current={active ? "page" : undefined}
                    className="popover-item"
                  >
                    <HotelAvatar name={h.name} slug={h.slug} />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate font-medium">{h.name}</span>
                      <span className="block text-[11.5px] text-[var(--text-dim)]">
                        {[h.city, h.currency].filter(Boolean).join(" · ")}
                      </span>
                    </span>
                    {active ? <Check className="h-4 w-4 text-[var(--primary)]" /> : null}
                  </a>
                </li>
              );
            })}
          </ul>
          <div className="flex items-center justify-between gap-3 border-t border-[var(--border-subtle)] bg-[var(--subtle)] px-3.5 py-2 text-[11.5px] text-[var(--text-dim)]">
            <span>{t("sameAreaHint")}</span>
            <span className="text-right">{t("newTabHint")}</span>
          </div>
        </div>
      ) : null}
    </div>
  );
}

/** Coloured two-letter badge for a hotel. */
export function HotelAvatar({ name, slug }: { name: string; slug: string }) {
  return (
    <span className="hotel-avatar" style={{ background: hotelColor(slug) }} aria-hidden="true">
      {hotelInitials(name)}
    </span>
  );
}
