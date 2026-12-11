import { NextResponse } from "next/server";
import {
  assertPermission,
  getSessionUser,
  isNextResponse,
  jsonError,
} from "@/lib/api";
import { requireHotelContext } from "@/lib/tenant";
import { inventoryZoneSchema } from "@prize/validators";
import { createInventoryZone, listInventoryZones } from "@/lib/inventory-zones";

/** Count zones of the hotel. ?all=1 includes inactive ones (settings). */
export async function GET(req: Request) {
  try {
    const user = await getSessionUser();
    if (!user) return jsonError("Unauthorized", 401);
    assertPermission(user, "inventory.view");
    const { hotelId } = await requireHotelContext(user);
    const all = new URL(req.url).searchParams.get("all") === "1";
    return NextResponse.json({ items: await listInventoryZones(hotelId, all) });
  } catch (e) {
    if (isNextResponse(e)) return e;
    return jsonError("Server error", 500);
  }
}

export async function POST(req: Request) {
  try {
    const user = await getSessionUser();
    if (!user) return jsonError("Unauthorized", 401);
    assertPermission(user, "settings.manage");
    await requireHotelContext(user);
    const parsed = inventoryZoneSchema.safeParse(await req.json());
    if (!parsed.success) return jsonError("Validation failed", 400);
    const zone = await createInventoryZone(user, parsed.data);
    return NextResponse.json(zone, { status: 201 });
  } catch (e) {
    if (isNextResponse(e)) return e;
    if (e instanceof Error) return jsonError(e.message, 400);
    return jsonError("Server error", 500);
  }
}
