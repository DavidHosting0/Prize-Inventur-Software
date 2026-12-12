import { NextResponse } from "next/server";
import {
  assertPermission,
  getSessionUser,
  isNextResponse,
  jsonError,
} from "@/lib/api";
import { requireHotelContext } from "@/lib/tenant";
import { prisma } from "@/lib/db";
import { getHotelInventorySettings } from "@/lib/inventory-settings";
import { selectCycleProducts } from "@/lib/inventory-cycle";
import { dueInventoriesForHotel } from "@/lib/inventory-schedules";

/**
 * What the hotel should count: due periods from the group calendar, the
 * articles due for the cycle count, and the categories for partial counts.
 */
export async function GET() {
  try {
    const user = await getSessionUser();
    if (!user) return jsonError("Unauthorized", 401);
    assertPermission(user, "inventory.view");
    const { hotelId, organizationId } = await requireHotelContext(user);

    const settings = await getHotelInventorySettings(hotelId);
    const [due, cycle, categories] = await Promise.all([
      dueInventoriesForHotel(organizationId, hotelId),
      selectCycleProducts(hotelId, settings),
      prisma.productCategory.findMany({
        where: { hotelId },
        select: {
          id: true,
          name: true,
          code: true,
          _count: { select: { products: { where: { isActive: true } } } },
        },
        orderBy: { name: "asc" },
      }),
    ]);

    const products = await prisma.product.findMany({
      where: { id: { in: cycle.due.map((c) => c.productId) } },
      select: { id: true, name: true, sku: true },
    });
    const names = new Map(products.map((p) => [p.id, p]));

    return NextResponse.json({
      due,
      cycle: {
        totalDue: cycle.totalDue,
        maxItems: settings.cycleMaxItems,
        intervals: settings.cycleIntervalDays,
        items: cycle.due.map((c) => ({
          productId: c.productId,
          name: names.get(c.productId)?.name ?? "",
          sku: names.get(c.productId)?.sku ?? null,
          abc: c.abc,
          lastCountedAt: c.lastCountedAt,
        })),
      },
      categories: categories.map((c) => ({
        id: c.id,
        name: c.name,
        code: c.code,
        productCount: c._count.products,
      })),
    });
  } catch (e) {
    if (isNextResponse(e)) return e;
    console.error(e);
    return jsonError("Server error", 500);
  }
}
