import { redirect } from "next/navigation";
import { setRequestLocale } from "next-intl/server";
import { AppFrame } from "@/components/app-shell";
import { ActiveHotelSession } from "@/components/active-hotel-session";
import { getSessionUser } from "@/lib/api";
import { activeHotelOf } from "@/lib/request-hotel";
import { localeAppPath } from "@/lib/hotel-url";

export default async function AppLayout({
  children,
  params,
}: {
  children: React.ReactNode;
  params: Promise<{ locale: string }>;
}) {
  const { locale } = await params;
  setRequestLocale(locale);
  // The session callback blanks the id of deleted or deactivated users.
  const user = await getSessionUser();
  if (!user?.id) {
    redirect(localeAppPath(locale, "/login"));
  }
  // Group account on a hotel it may not open (or without a hotel in the URL).
  if (user.accountType === "GROUP" && !user.hotelId) {
    redirect(localeAppPath(locale, "/group/dashboard"));
  }
  return (
    <ActiveHotelSession hotel={activeHotelOf(user)}>
      <AppFrame>{children}</AppFrame>
    </ActiveHotelSession>
  );
}
