import { redirect } from "next/navigation";
import { setRequestLocale } from "next-intl/server";
import { headers } from "next/headers";
import { ActiveHotelSession } from "@/components/active-hotel-session";
import { getSessionUser } from "@/lib/api";
import { activeHotelOf } from "@/lib/request-hotel";
import { HOTEL_SLUG_HEADER, hotelAppPath, localeAppPath } from "@/lib/hotel-url";

/**
 * Counting on the phone: full screen, without the office navigation.
 * Same access rules as the rest of the hotel app.
 */
export default async function CountLayout({
  children,
  params,
}: {
  children: React.ReactNode;
  params: Promise<{ locale: string }>;
}) {
  const { locale } = await params;
  setRequestLocale(locale);
  const user = await getSessionUser();
  if (!user?.id) {
    redirect(localeAppPath(locale, "/login"));
  }
  const groupHome = localeAppPath(locale, "/group/dashboard");
  const urlSlug = (await headers()).get(HOTEL_SLUG_HEADER);
  if (!urlSlug) {
    if (user.hotelSlug) redirect(hotelAppPath(user.hotelSlug, locale, "/inventory"));
    if (user.accountType === "GROUP") redirect(groupHome);
    return children;
  }
  // The URL decides the hotel; a hotel the user may not open sends them home.
  if (!user.hotelId || user.hotelSlug !== urlSlug.toLowerCase()) {
    redirect(
      user.accountType === "GROUP" || !user.hotelSlug
        ? groupHome
        : hotelAppPath(user.hotelSlug, locale, "/inventory")
    );
  }
  return <ActiveHotelSession hotel={activeHotelOf(user)}>{children}</ActiveHotelSession>;
}
