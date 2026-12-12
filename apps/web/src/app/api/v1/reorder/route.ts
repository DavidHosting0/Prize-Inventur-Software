import { NextResponse } from "next/server";
import { assertPermission, getSessionUser, isNextResponse, jsonError } from "@/lib/api";
import { requireHotelContext } from "@/lib/tenant";
import { loadReorderPlan } from "@/lib/reorder";

/** Reorder suggestions grouped by supplier, from stock, use and open orders. */
export async function GET() {
  try {
    const user = await getSessionUser();
    if (!user) return jsonError("Unauthorized", 401);
    assertPermission(user, "orders.view");
    const { hotelId } = await requireHotelContext(user);
    return NextResponse.json(await loadReorderPlan(hotelId));
  } catch (e) {
    if (isNextResponse(e)) return e;
    return jsonError("Server error", 500);
  }
}
