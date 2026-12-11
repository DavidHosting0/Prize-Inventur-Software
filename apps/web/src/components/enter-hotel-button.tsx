"use client";

import { useLocale, useTranslations } from "next-intl";
import { buttonClassName } from "@prize/ui";
import { Building2 } from "lucide-react";
import { hotelAppPath } from "@/lib/hotel-url";
import { useMyHotels } from "./hotel-switcher";

/**
 * Opens a hotel from the group pages. A plain link: the URL carries the
 * hotel, so there is no switch to wait for and Ctrl-click opens a new tab.
 */
export function EnterHotelButton({
  hotelId,
  hotelSlug,
  label,
  className,
  path = "/dashboard",
}: {
  hotelId: string;
  hotelSlug?: string;
  label?: string;
  className?: string;
  /** Page inside the hotel to open, e.g. "/inventory/<id>". */
  path?: string;
}) {
  const t = useTranslations("group");
  const locale = useLocale();
  // Only rows without a slug need the list.
  const hotels = useMyHotels(!hotelSlug);
  const slug = hotelSlug ?? hotels.data?.hotels.find((h) => h.id === hotelId)?.slug;

  return (
    <a
      href={slug ? hotelAppPath(slug, locale, path) : undefined}
      aria-disabled={!slug}
      className={buttonClassName({
        size: "sm",
        className: `${slug ? "" : "pointer-events-none opacity-50"} ${className ?? ""}`,
      })}
    >
      <Building2 className="h-3.5 w-3.5" />
      {label ?? t("openHotel")}
    </a>
  );
}
