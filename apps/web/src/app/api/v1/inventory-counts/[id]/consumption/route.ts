import { NextResponse } from "next/server";
import { assertPermission, getSessionUser, isNextResponse, jsonError } from "@/lib/api";
import { requireHotelContext } from "@/lib/tenant";
import { buildConsumptionReport } from "@/lib/consumption";

/** Consumption of the period that ends with this closed count. */
export async function GET(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  try {
    const user = await getSessionUser();
    if (!user) return jsonError("Unauthorized", 401);
    assertPermission(user, "reports.view");
    const { hotelId } = await requireHotelContext(user);
    const { id } = await ctx.params;
    return NextResponse.json(await buildConsumptionReport(hotelId, id));
  } catch (e) {
    if (isNextResponse(e)) return e;
    return jsonError("Server error", 500);
  }
}
