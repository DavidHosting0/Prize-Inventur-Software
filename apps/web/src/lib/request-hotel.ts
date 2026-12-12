import { cache } from "react";
import { prisma } from "./db";
import type { SessionUser } from "./rbac";
import { assertHotelAccess } from "./tenant";
import { RESERVED_PATH_SEGMENTS } from "./hotel-url";

export type ActiveHotel = {
  id: string;
  slug: string;
  name: string;
  currency: string;
  locale: string;
};

const hotelBySlug = cache(async (organizationId: string, slug: string) =>
  prisma.hotel.findFirst({
    where: { organizationId, slug },
    select: { id: true, slug: true, name: true, currency: true, locale: true },
  })
);

const mayOpen = cache(async (user: SessionUser, hotelId: string) => {
  try {
    await assertHotelAccess(user, hotelId);
    return true;
  } catch {
    return false;
  }
});

/**
 * Group accounts work in the hotel of the URL (/bern/de/…), not in one hotel
 * stored in the login. That way a switch is just a link, deep links work and
 * two tabs can show two hotels without writing into the wrong one.
 *
 * Hotel accounts keep their own hotel; the slug is ignored for them.
 * A hotel the group user may not open leaves no hotel (hotelId null), so
 * every hotel-scoped call answers 403.
 */
export async function applyRequestHotel(
  user: SessionUser,
  slug: string | null | undefined
): Promise<SessionUser> {
  if (user.accountType !== "GROUP" || !slug) return user;
  const clean = slug.trim().toLowerCase();
  if (!clean || RESERVED_PATH_SEGMENTS.has(clean)) return user;

  const hotel = await hotelBySlug(user.organizationId, clean);
  if (!hotel || !(await mayOpen(user, hotel.id))) {
    return { ...user, hotelId: null, hotelSlug: null, hotelName: "" };
  }
  return {
    ...user,
    hotelId: hotel.id,
    hotelSlug: hotel.slug,
    hotelName: hotel.name,
    currency: hotel.currency,
    hotelLocale: hotel.locale,
  };
}

/** The hotel fields of a user, for the browser. */
export function activeHotelOf(user: SessionUser): ActiveHotel | null {
  if (!user.hotelId || !user.hotelSlug) return null;
  return {
    id: user.hotelId,
    slug: user.hotelSlug,
    name: user.hotelName,
    currency: user.currency,
    locale: user.hotelLocale,
  };
}
