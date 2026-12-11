"use client";

import { useQuery } from "@tanstack/react-query";
import { useSession } from "next-auth/react";
import { useLocale, useTranslations } from "next-intl";
import { Building2, Check, ChevronsUpDown, LayoutGrid, Search } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { areaFromBrowserPath, hotelAppPath, localeAppPath } from "@/lib/hotel-url";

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
    return (
      <div className="chrome-btn hidden !min-h-[2.35rem] text-right tablet:inline-flex desktop:inline-flex">
        <Building2 className="h-3.5 w-3.5 text-[var(--accent)]" />
        <span>
          <div className="font-semibold leading-tight text-[var(--text)]">
            {session?.user?.hotelName}
          </div>
          <div className="text-[10px] font-medium text-[var(--text-dim)]">
            {session?.user?.currency}
          </div>
        </span>
      </div>
    );
  }

  const title = currentSlug ? (current?.name ?? session?.user?.hotelName) : t("allHotels");
  const subtitle = currentSlug
    ? [current?.city, session?.user?.currency].filter(Boolean).join(" · ")
    : t("selectHotel");

  return (
    <div className="relative" ref={ref}>
      <button
        type="button"
        onClick={toggle}
        aria-expanded={open}
        aria-haspopup="listbox"
        className="chrome-btn !min-h-[2.35rem] text-left"
      >
        <Building2 className="h-3.5 w-3.5 text-[var(--accent)]" />
        <span className="min-w-0">
          <div className="max-w-[12rem] truncate font-semibold leading-tight text-[var(--text)]">
            {title}
          </div>
          <div className="text-[10px] font-medium text-[var(--text-dim)]">{subtitle}</div>
        </span>
        <ChevronsUpDown className="h-3.5 w-3.5 text-[var(--text-dim)]" />
      </button>
      {open ? (
        <div className="absolute right-0 z-50 mt-2 w-72 rounded-md border border-[var(--border)] bg-[var(--card)] shadow-xl">
          {list.length > 5 ? (
            <div className="flex items-center gap-2 border-b border-[var(--border)] px-3 py-2">
              <Search className="h-3.5 w-3.5 text-[var(--text-dim)]" />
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
                className="w-full bg-transparent text-sm text-[var(--text)] outline-none placeholder:text-[var(--text-dim)]"
              />
            </div>
          ) : null}
          <a
            href={localeAppPath(locale, "/group/dashboard")}
            className="flex items-center gap-2 border-b border-[var(--border)] px-3 py-2 text-sm hover:bg-[var(--sidebar-hover)]"
          >
            <LayoutGrid className="h-3.5 w-3.5 text-[var(--text-dim)]" />
            <span className="flex-1 font-medium">{t("groupOverview")}</span>
            {!currentSlug ? <Check className="h-3.5 w-3.5 text-[var(--accent)]" /> : null}
          </a>
          <ul role="listbox" className="max-h-80 overflow-y-auto py-1">
            {hotels.isLoading ? (
              <li className="px-3 py-2 text-xs text-[var(--text-dim)]">…</li>
            ) : null}
            {!hotels.isLoading && shown.length === 0 ? (
              <li className="px-3 py-2 text-xs text-[var(--text-dim)]">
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
                    className="flex items-center gap-2 px-3 py-2 text-sm hover:bg-[var(--sidebar-hover)]"
                  >
                    <span className="min-w-0 flex-1">
                      <span className="block truncate font-medium">{h.name}</span>
                      <span className="block text-xs text-[var(--text-dim)]">
                        {[h.city, h.currency].filter(Boolean).join(" · ")}
                      </span>
                    </span>
                    {active ? <Check className="h-3.5 w-3.5 text-[var(--accent)]" /> : null}
                  </a>
                </li>
              );
            })}
          </ul>
          <div className="border-t border-[var(--border)] px-3 py-2 text-[11px] text-[var(--text-dim)]">
            {t("newTabHint")}
          </div>
        </div>
      ) : null}
    </div>
  );
}
