import { NextResponse } from "next/server";
import { assertPermission, getSessionUser, isNextResponse, jsonError } from "@/lib/api";
import { requireHotelContext } from "@/lib/tenant";
import { loadValuation } from "@/lib/valuation";

/** Stock value today, by group, top articles, slow movers and history. */
export async function GET() {
  try {
    const user = await getSessionUser();
    if (!user) return jsonError("Unauthorized", 401);
    assertPermission(user, "reports.view");
    const { hotelId } = await requireHotelContext(user);
    return NextResponse.json(await loadValuation(hotelId));
  } catch (e) {
    if (isNextResponse(e)) return e;
    return jsonError("Server error", 500);
  }
}
