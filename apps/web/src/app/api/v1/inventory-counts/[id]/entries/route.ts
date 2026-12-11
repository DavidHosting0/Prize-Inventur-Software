import { NextResponse } from "next/server";
import {
  assertPermission,
  getSessionUser,
  isNextResponse,
  jsonError,
} from "@/lib/api";
import { requireHotelContext } from "@/lib/tenant";
import { inventoryCountEntriesSchema } from "@prize/validators";
import { recordCountEntry } from "@/lib/inventory";

/**
 * Batch upload from counting devices that worked offline. Each entry carries
 * a clientId, so sending the same batch again never books twice. Entries are
 * handled one by one: one bad line does not block the others.
 */
export async function POST(
  req: Request,
  ctx: { params: Promise<{ id: string }> }
) {
  try {
    const user = await getSessionUser();
    if (!user) return jsonError("Unauthorized", 401);
    assertPermission(user, "inventory.edit");
    await requireHotelContext(user);
    const { id } = await ctx.params;

    const parsed = inventoryCountEntriesSchema.safeParse(await req.json());
    if (!parsed.success) return jsonError("Validation failed", 400);

    // Oldest first, so a later correction of the same zone wins.
    const entries = [...parsed.data.entries].sort(
      (a, b) =>
        (a.countedAt?.getTime() ?? 0) - (b.countedAt?.getTime() ?? 0)
    );

    const results: {
      clientId: string;
      status: "saved" | "duplicate" | "stale" | "error";
      error?: string;
    }[] = [];
    for (const entry of entries) {
      try {
        const result = await recordCountEntry(user, id, {
          productId: entry.productId,
          quantity: entry.quantity,
          zoneId: entry.zoneId ?? null,
          clientId: entry.clientId,
          countedAt: entry.countedAt ?? null,
        });
        results.push({ clientId: entry.clientId, status: result.status });
      } catch (e) {
        results.push({
          clientId: entry.clientId,
          status: "error",
          error: e instanceof Error ? e.message : "ERROR",
        });
      }
    }

    return NextResponse.json({ results });
  } catch (e) {
    if (isNextResponse(e)) return e;
    if (e instanceof Error) return jsonError(e.message, 400);
    return jsonError("Server error", 500);
  }
}
