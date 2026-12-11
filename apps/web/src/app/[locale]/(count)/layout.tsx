import { auth } from "@/lib/auth";
import { redirect } from "next/navigation";
import { setRequestLocale } from "next-intl/server";
import { headers } from "next/headers";
import { prisma } from "@/lib/db";
import { hotelAppPath, localeAppPath } from "@/lib/hotel-url";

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
  const session = await auth();
  if (!session?.user?.id) {
    redirect(localeAppPath(locale, "/login"));
  }
  if (
    session.user.accountType === "GROUP" &&
    (session.user.hotelId === null || session.user.hotelId === "")
  ) {
    redirect(localeAppPath(locale, "/group/dashboard"));
  }

  const urlSlug = (await headers()).get("x-hotel-slug");
  if (!urlSlug) {
    if (session.user.hotelSlug) {
      redirect(hotelAppPath(session.user.hotelSlug, locale, "/inventory"));
    }
    return children;
  }

  const hotel = await prisma.hotel.findUnique({
    where: { slug: urlSlug },
    select: { id: true, organizationId: true },
  });
  const home = session.user.hotelSlug
    ? hotelAppPath(session.user.hotelSlug, locale, "/inventory")
    : localeAppPath(locale, "/group/dashboard");
  if (!hotel || hotel.organizationId !== session.user.organizationId) {
    redirect(home);
  }
  // The session's hotel decides the data: group users enter the hotel first.
  if (session.user.hotelId !== hotel.id) redirect(home);
  return children;
}
