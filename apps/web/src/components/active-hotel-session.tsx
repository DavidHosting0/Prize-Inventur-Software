"use client";

import { useContext, useMemo, type ReactNode } from "react";
import { SessionContext } from "next-auth/react";
import { HOTEL_SLUG_HEADER, hotelSlugFromBrowserPath } from "@/lib/hotel-url";
import type { ActiveHotel } from "@/lib/request-hotel";

/**
 * Every /api call names the hotel of the page it comes from. For group
 * accounts the server works in that hotel, so a tab on /bern/… never writes
 * into Zürich because another tab switched. Installed once, before the first
 * request of the page.
 */
function installHotelHeader() {
  const w = window as Window & { __prizeHotelHeader?: boolean };
  if (w.__prizeHotelHeader) return;
  w.__prizeHotelHeader = true;
  const original = window.fetch.bind(window);
  window.fetch = (input: RequestInfo | URL, init?: RequestInit) => {
    const slug = hotelSlugFromBrowserPath(window.location.pathname);
    if (!slug) return original(input, init);
    const raw =
      typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    const url = new URL(raw, window.location.href);
    if (url.origin !== window.location.origin || !url.pathname.startsWith("/api/v1/")) {
      return original(input, init);
    }
    const headers = new Headers(
      init?.headers ?? (input instanceof Request ? input.headers : undefined)
    );
    if (!headers.has(HOTEL_SLUG_HEADER)) headers.set(HOTEL_SLUG_HEADER, slug);
    return original(input, { ...init, headers });
  };
}

if (typeof window !== "undefined") installHotelHeader();

/**
 * Hotel name, currency and slug in the session follow the hotel of the URL
 * (resolved and access-checked on the server). Components keep reading
 * useSession(); a group account sees the hotel of this tab, not the one it
 * last logged into. hotel null: the group pages, no hotel at all.
 */
export function ActiveHotelSession({
  hotel,
  children,
}: {
  hotel: ActiveHotel | null;
  children: ReactNode;
}) {
  const ctx = useContext(SessionContext);
  const value = useMemo(() => {
    const user = ctx?.data?.user;
    if (!ctx || !user || user.accountType !== "GROUP") return ctx;
    const fields = hotel
      ? {
          hotelId: hotel.id,
          hotelSlug: hotel.slug,
          hotelName: hotel.name,
          currency: hotel.currency,
          hotelLocale: hotel.locale,
        }
      : { hotelId: null, hotelSlug: null, hotelName: "" };
    return { ...ctx, data: { ...ctx.data!, user: { ...user, ...fields } } } as typeof ctx;
  }, [ctx, hotel]);
  return <SessionContext.Provider value={value}>{children}</SessionContext.Provider>;
}
