import { NextResponse } from "next/server";
import { assertPermission, getSessionUser, isNextResponse, jsonError } from "@/lib/api";
import { requireHotelContext } from "@/lib/tenant";
import { loadFoodCost, monthKey } from "@/lib/food-cost";

/** Food and beverage cost per cost center for a month (?month=YYYY-MM). */
export async function GET(req: Request) {
  try {
    const user = await getSessionUser();
    if (!user) return jsonError("Unauthorized", 401);
    assertPermission(user, "reports.view");
    const { hotelId } = await requireHotelContext(user);
    const param = new URL(req.url).searchParams.get("month");
    const month = param && /^\d{4}-(0[1-9]|1[0-2])$/.test(param) ? param : monthKey(new Date());
    return NextResponse.json(await loadFoodCost(hotelId, month));
  } catch (e) {
    if (isNextResponse(e)) return e;
    return jsonError("Server error", 500);
  }
}
