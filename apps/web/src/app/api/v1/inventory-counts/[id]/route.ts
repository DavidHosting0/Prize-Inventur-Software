import { NextResponse } from "next/server";
import {
  assertPermission,
  getSessionUser,
  isNextResponse,
  jsonError,
} from "@/lib/api";
import { requireHotelContext } from "@/lib/tenant";
import { inventoryCountItemSchema } from "@prize/validators";
import {
  cancelInventoryCount,
  closeInventoryCount,
  countInventoryItem,
  isBlindCounter,
  maskCountItem,
  reopenInventoryCount,
  submitInventoryForReview,
} from "@/lib/inventory";
import { getHotelInventorySettings } from "@/lib/inventory-settings";
import { prisma } from "@/lib/db";

export async function GET(
  _req: Request,
  ctx: { params: Promise<{ id: string }> }
) {
  try {
    const user = await getSessionUser();
    if (!user) return jsonError("Unauthorized", 401);
    assertPermission(user, "inventory.view");
    const { hotelId } = await requireHotelContext(user);
    const { id } = await ctx.params;
    const [count, inventorySettings] = await Promise.all([
      prisma.inventoryCount.findFirst({
        where: { id, hotelId: hotelId },
        include: {
          items: {
            include: { product: true },
            orderBy: { product: { name: "asc" } },
          },
          warehouse: { select: { id: true, name: true, code: true } },
          createdBy: { select: { id: true, name: true, email: true } },
        },
      }),
      getHotelInventorySettings(hotelId),
    ]);
    if (!count) return jsonError("Not found", 404);

    const blind = isBlindCounter(user, inventorySettings, count.status);
    return NextResponse.json({
      ...count,
      items: blind ? count.items.map(maskCountItem) : count.items,
      blind,
      inventorySettings,
    });
  } catch (e) {
    if (isNextResponse(e)) return e;
    return jsonError("Server error", 500);
  }
}

export async function POST(
  req: Request,
  ctx: { params: Promise<{ id: string }> }
) {
  try {
    const user = await getSessionUser();
    if (!user) return jsonError("Unauthorized", 401);
    const { hotelId } = await requireHotelContext(user);
    const { id } = await ctx.params;
    const body = await req.json();
    const action = body.action as string;

    if (action === "count") {
      assertPermission(user, "inventory.edit");
      const parsed = inventoryCountItemSchema.safeParse(body);
      if (!parsed.success) return jsonError("Validation failed", 400);
      const item = await countInventoryItem(
        user,
        id,
        parsed.data.productId,
        parsed.data.countedQty
      );
      const settings = await getHotelInventorySettings(hotelId);
      // The count is open while lines are recorded.
      const blind = isBlindCounter(user, settings, "IN_PROGRESS");
      return NextResponse.json(blind ? maskCountItem(item) : item);
    }

    if (action === "review") {
      assertPermission(user, "inventory.edit");
      const count = await submitInventoryForReview(user, id);
      return NextResponse.json({ id: count.id, status: count.status });
    }

    if (action === "reopen") {
      assertPermission(user, "inventory.edit");
      const count = await reopenInventoryCount(user, id);
      return NextResponse.json({ id: count.id, status: count.status });
    }

    if (action === "close") {
      assertPermission(user, "inventory.close");
      const count = await closeInventoryCount(user, id);
      return NextResponse.json(count);
    }

    if (action === "cancel") {
      assertPermission(user, "inventory.close");
      const count = await cancelInventoryCount(user, id);
      return NextResponse.json({ id: count.id, status: count.status });
    }

    return jsonError("Unknown action", 400);
  } catch (e) {
    if (isNextResponse(e)) return e;
    if (e instanceof Error) return jsonError(e.message, 400);
    return jsonError("Server error", 500);
  }
}
