import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { PrismaClient } from "@prisma/client";
import { applyRequestHotel } from "./request-hotel";
import {
  areaFromBrowserPath,
  hotelSlugFromBrowserPath,
} from "./hotel-url";
import type { SessionUser } from "./rbac";

const prisma = new PrismaClient();

/**
 * Group accounts work in the hotel of the URL. Every request names it; the
 * server checks access, so tabs with different hotels never mix.
 */
describe("hotel of the request", () => {
  let groupAdmin: SessionUser;
  let hotelUser: SessionUser;
  const slugs: string[] = [];
  const hotels: { id: string; slug: string; name: string }[] = [];

  beforeAll(async () => {
    const org = await prisma.hotel.findUniqueOrThrow({ where: { slug: "bern" } });
    const all = await prisma.hotel.findMany({
      where: { organizationId: org.organizationId },
      orderBy: { name: "asc" },
    });
    hotels.push(...all.map((h) => ({ id: h.id, slug: h.slug, name: h.name })));
    slugs.push(...all.map((h) => h.slug));

    const g = await prisma.user.findUniqueOrThrow({
      where: { email: "group.admin@prize-radisson.ch" },
      include: { role: true },
    });
    groupAdmin = {
      id: g.id,
      email: g.email,
      name: g.name,
      username: g.username,
      roleCode: g.role.code,
      accountType: "GROUP",
      organizationId: g.organizationId,
      hotelId: null,
      hotelSlug: null,
      permissions: [],
      locale: "de",
      currency: "CHF",
      hotelLocale: "de-CH",
      hotelName: "",
    };
    const bern = all.find((h) => h.slug === "bern")!;
    hotelUser = {
      ...groupAdmin,
      id: "hotel-user",
      roleCode: "ADMIN",
      accountType: "HOTEL",
      hotelId: bern.id,
      hotelSlug: bern.slug,
      hotelName: bern.name,
    };
  });

  afterAll(() => prisma.$disconnect());

  it("puts a group account into the hotel of the URL", async () => {
    expect(hotels.length).toBeGreaterThanOrEqual(2);
    for (const hotel of hotels) {
      const user = await applyRequestHotel(groupAdmin, hotel.slug.toUpperCase());
      expect(user).toMatchObject({
        hotelId: hotel.id,
        hotelSlug: hotel.slug,
        hotelName: hotel.name,
        accountType: "GROUP",
      });
    }
    // A different hotel than the one in the login wins.
    const inFirst = { ...groupAdmin, hotelId: hotels[0]!.id, hotelSlug: hotels[0]!.slug };
    expect((await applyRequestHotel(inFirst, hotels[1]!.slug)).hotelId).toBe(hotels[1]!.id);
    // No hotel in the URL: the login decides (group pages, old clients).
    expect(await applyRequestHotel(inFirst, null)).toBe(inFirst);
  });

  it("gives no hotel for one the account may not open", async () => {
    // A group viewer without hotel links may open none.
    const viewer = { ...groupAdmin, id: "nobody-linked", roleCode: "GROUP_VIEWER" };
    const user = await applyRequestHotel(viewer, "bern");
    expect(user.hotelId).toBeNull();
    expect(user.hotelSlug).toBeNull();

    // Another organisation's slug, or a made-up one, is no hotel either.
    expect((await applyRequestHotel(groupAdmin, "gibt-es-nicht")).hotelId).toBeNull();
    const otherOrg = { ...groupAdmin, organizationId: "other-org" };
    expect((await applyRequestHotel(otherOrg, "bern")).hotelId).toBeNull();
  });

  it("keeps hotel accounts in their own hotel", async () => {
    const other = hotels.find((h) => h.slug !== "bern")!;
    expect(await applyRequestHotel(hotelUser, other.slug)).toBe(hotelUser);
  });

  it("reads hotel and area from the address", () => {
    expect(hotelSlugFromBrowserPath("/bern/de/warehouse")).toBe("bern");
    expect(hotelSlugFromBrowserPath("/zuerich/en/inventory/abc")).toBe("zuerich");
    expect(hotelSlugFromBrowserPath("/de/group/dashboard")).toBeNull();
    expect(hotelSlugFromBrowserPath("/de/login")).toBeNull();
    expect(hotelSlugFromBrowserPath("/api/v1/stock")).toBeNull();

    expect(areaFromBrowserPath("/bern/de/warehouse")).toBe("/warehouse");
    expect(areaFromBrowserPath("/bern/de/inventory/abc")).toBe("/inventory");
    expect(areaFromBrowserPath("/bern/de/count/abc")).toBe("/inventory");
    expect(areaFromBrowserPath("/bern/de")).toBe("/dashboard");
    expect(areaFromBrowserPath("/de/group/hotels")).toBe("/dashboard");
  });
});
