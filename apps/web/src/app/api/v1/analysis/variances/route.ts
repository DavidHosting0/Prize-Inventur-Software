import { NextResponse } from "next/server";
import { assertPermission, getSessionUser, isNextResponse, jsonError } from "@/lib/api";
import { requireHotelContext } from "@/lib/tenant";
import { listCountConsumption } from "@/lib/consumption";

/** Consumption and unexplained loss of the latest closed counts. */
export async function GET() {
  try {
    const user = await getSessionUser();
    if (!user) return jsonError("Unauthorized", 401);
    assertPermission(user, "reports.view");
    const { hotelId } = await requireHotelContext(user);
    return NextResponse.json({ counts: await listCountConsumption(hotelId) });
  } catch (e) {
    if (isNextResponse(e)) return e;
    return jsonError("Server error", 500);
  }
}
