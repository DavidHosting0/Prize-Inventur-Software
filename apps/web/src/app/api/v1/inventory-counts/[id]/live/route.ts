import { NextResponse } from "next/server";
import {
  assertPermission,
  getSessionUser,
  isNextResponse,
  jsonError,
} from "@/lib/api";
import { requireHotelContext } from "@/lib/tenant";
import { loadCountLive } from "@/lib/inventory-live";

/** Live progress of a running count for the supervisor's screen. */
export async function GET(
  _req: Request,
  ctx: { params: Promise<{ id: string }> }
) {
  try {
    const user = await getSessionUser();
    if (!user) return jsonError("Unauthorized", 401);
    assertPermission(user, "inventory.view");
    await requireHotelContext(user);
    const { id } = await ctx.params;
    const live = await loadCountLive(user, id);
    if (!live) return jsonError("Not found", 404);
    return NextResponse.json(live, {
      headers: { "Cache-Control": "no-store" },
    });
  } catch (e) {
    if (isNextResponse(e)) return e;
    console.error(e);
    return jsonError("Server error", 500);
  }
}
