import { redirect } from "next/navigation";
import { setRequestLocale } from "next-intl/server";
import { headers } from "next/headers";
import { ActiveHotelSession } from "@/components/active-hotel-session";
import { getSessionUser } from "@/lib/api";
import { activeHotelOf } from "@/lib/request-hotel";
import { HOTEL_SLUG_HEADER, hotelAppPath, localeAppPath } from "@/lib/hotel-url";

/** Auth gate for the POS terminal (separate UI from office/admin). */
export default async function TerminalLayout({
  children,
  params,
}: {
  children: React.ReactNode;
  params: Promise<{ locale: string }>;
}) {
  const { locale } = await params;
  setRequestLocale(locale);
  const user = await getSessionUser();
  const urlSlug = (await headers()).get(HOTEL_SLUG_HEADER);
  if (!user?.id) {
    // Back to this hotel's till after signing in, not to a till without a hotel.
    const back = urlSlug ? hotelAppPath(urlSlug.toLowerCase(), locale, "/pos") : localeAppPath(locale, "/pos");
    redirect(`${localeAppPath(locale, "/login")}?next=${encodeURIComponent(back)}`);
  }
  const groupHome = localeAppPath(locale, "/group/dashboard");
  if (!urlSlug) {
    if (user.hotelSlug) redirect(hotelAppPath(user.hotelSlug, locale, "/pos"));
    if (user.accountType === "GROUP") redirect(groupHome);
    return children;
  }
  // The URL decides the hotel; a hotel the user may not open sends them home.
  if (!user.hotelId || user.hotelSlug !== urlSlug.toLowerCase()) {
    redirect(
      user.accountType === "GROUP" || !user.hotelSlug
        ? groupHome
        : hotelAppPath(user.hotelSlug, locale, "/pos")
    );
  }

  return <ActiveHotelSession hotel={activeHotelOf(user)}>{children}</ActiveHotelSession>;
}
