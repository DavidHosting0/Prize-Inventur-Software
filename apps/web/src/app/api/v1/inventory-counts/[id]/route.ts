import { NextResponse } from "next/server";
import {
  assertPermission,
  getSessionUser,
  isNextResponse,
  jsonError,
} from "@/lib/api";
import { requireHotelContext } from "@/lib/tenant";
import {
  inventoryCountItemSchema,
  inventoryEntryDeleteSchema,
  inventoryReasonSchema,
} from "@prize/validators";
import {
  cancelInventoryCount,
  closeInventoryCount,
  deleteCountEntry,
  isBlindCounter,
  maskCountItem,
  needsReason,
  recordCountEntry,
  reopenInventoryCount,
  setVarianceReason,
  submitInventoryForReview,
} from "@/lib/inventory";
import { getHotelInventorySettings } from "@/lib/inventory-settings";
import { listInventoryZones } from "@/lib/inventory-zones";
import { countCodesByProduct, hasScanCode } from "@/lib/inventory-barcodes";
import { hasPermission, type SessionUser } from "@/lib/rbac";
import { prisma } from "@/lib/db";

/** Reviewers in the hotel, or management / group for large variances. */
function assertApprover(user: SessionUser) {
  if (!hasPermission(user, "inventory.approve_high")) {
    assertPermission(user, "inventory.close");
  }
}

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
    const [count, inventorySettings, zones] = await Promise.all([
      prisma.inventoryCount.findFirst({
        where: { id, hotelId: hotelId },
        include: {
          snapshot: {
            select: { takenAt: true, totalValue: true, _count: { select: { lines: true } } },
          },
          items: {
            include: { product: true },
            orderBy: { product: { name: "asc" } },
          },
          entries: {
            include: {
              zone: { select: { name: true } },
              user: { select: { name: true } },
            },
            orderBy: { countedAt: "asc" },
          },
          approvals: {
            include: { user: { select: { name: true } } },
            orderBy: { createdAt: "asc" },
          },
          warehouse: { select: { id: true, name: true, code: true } },
          createdBy: { select: { id: true, name: true, email: true } },
          submittedBy: { select: { id: true, name: true } },
          schedule: { select: { id: true, name: true, frequency: true } },
        },
      }),
      getHotelInventorySettings(hotelId),
      listInventoryZones(hotelId),
    ]);
    if (!count) return jsonError("Not found", 404);

    const blind = isBlindCounter(user, inventorySettings, count.status);
    // Codes per article, so the counting phone can match scans by itself.
    const codes = await countCodesByProduct(
      hotelId,
      count.items.map((i) => i.product)
    );
    const itemProduct = new Map(count.items.map((i) => [i.id, i.productId]));
    const counters = new Map<string, string>();
    for (const e of count.entries) counters.set(e.userId, e.user.name);

    const { entries, approvals, ...rest } = count;
    return NextResponse.json({
      ...rest,
      items: count.items.map((i) => {
        const itemCodes = codes.get(i.productId) ?? [];
        const scan = {
          codes: itemCodes,
          hasCode: hasScanCode(itemCodes, i.product.sku),
        };
        return blind
          ? {
              ...maskCountItem(i),
              ...scan,
              reasonCode: null,
              reasonNote: null,
              reasonRequired: false,
            }
          : {
              ...i,
              ...scan,
              reasonRequired:
                i.countedQty != null && needsReason(i, inventorySettings),
            };
      }),
      entries: entries.map((e) => ({
        id: e.id,
        itemId: e.itemId,
        productId: itemProduct.get(e.itemId) ?? null,
        zoneId: e.zoneId,
        zoneName: e.zone?.name ?? null,
        userId: e.userId,
        userName: e.user.name,
        round: e.round,
        quantity: e.quantity,
        countedAt: e.countedAt,
      })),
      approvals: approvals.map((a) => ({
        id: a.id,
        level: a.level,
        userId: a.userId,
        userName: a.user.name,
        valueDiffAbs: a.valueDiffAbs,
        createdAt: a.createdAt,
      })),
      counters: [...counters].map(([userId, name]) => ({ id: userId, name })),
      awaitingHighApproval:
        count.status === "REVIEW" && approvals.some((a) => a.level === 1),
      youCounted: counters.has(user.id),
      canApproveHigh: hasPermission(user, "inventory.approve_high"),
      zones,
      blind,
      inventorySettings,
    });
  } catch (e) {
    if (isNextResponse(e)) return e;
    console.error(e);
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
      const { item } = await recordCountEntry(user, id, {
        productId: parsed.data.productId,
        quantity: parsed.data.countedQty,
        zoneId: parsed.data.zoneId ?? null,
      });
      const settings = await getHotelInventorySettings(hotelId);
      // The count is open while lines are recorded.
      const blind = isBlindCounter(user, settings, "IN_PROGRESS");
      return NextResponse.json(blind ? maskCountItem(item) : item);
    }

    if (action === "deleteEntry") {
      assertApprover(user);
      const parsed = inventoryEntryDeleteSchema.safeParse(body);
      if (!parsed.success) return jsonError("Validation failed", 400);
      const item = await deleteCountEntry(user, id, parsed.data.entryId);
      return NextResponse.json({ id: item.id, countedQty: item.countedQty });
    }

    if (action === "reason") {
      assertApprover(user);
      const parsed = inventoryReasonSchema.safeParse(body);
      if (!parsed.success) return jsonError("Validation failed", 400);
      const item = await setVarianceReason(user, id, parsed.data);
      return NextResponse.json(item);
    }

    if (action === "review") {
      assertPermission(user, "inventory.edit");
      return NextResponse.json(await submitInventoryForReview(user, id));
    }

    if (action === "reopen") {
      assertPermission(user, "inventory.edit");
      const count = await reopenInventoryCount(user, id);
      return NextResponse.json({ id: count.id, status: count.status });
    }

    if (action === "close") {
      assertApprover(user);
      return NextResponse.json(await closeInventoryCount(user, id));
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
