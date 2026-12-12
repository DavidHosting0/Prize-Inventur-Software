import { NextResponse } from "next/server";
import {
  assertPermission,
  getSessionUser,
  isNextResponse,
  jsonError,
} from "@/lib/api";
import { requireHotelContext } from "@/lib/tenant";
import { inventoryZoneSchema } from "@prize/validators";
import {
  deleteInventoryZone,
  updateInventoryZone,
} from "@/lib/inventory-zones";

export async function PATCH(
  req: Request,
  ctx: { params: Promise<{ id: string }> }
) {
  try {
    const user = await getSessionUser();
    if (!user) return jsonError("Unauthorized", 401);
    assertPermission(user, "settings.manage");
    await requireHotelContext(user);
    const { id } = await ctx.params;
    const parsed = inventoryZoneSchema.partial().safeParse(await req.json());
    if (!parsed.success) return jsonError("Validation failed", 400);
    return NextResponse.json(await updateInventoryZone(user, id, parsed.data));
  } catch (e) {
    if (isNextResponse(e)) return e;
    if (e instanceof Error) return jsonError(e.message, 400);
    return jsonError("Server error", 500);
  }
}

export async function DELETE(
  _req: Request,
  ctx: { params: Promise<{ id: string }> }
) {
  try {
    const user = await getSessionUser();
    if (!user) return jsonError("Unauthorized", 401);
    assertPermission(user, "settings.manage");
    await requireHotelContext(user);
    const { id } = await ctx.params;
    return NextResponse.json(await deleteInventoryZone(user, id));
  } catch (e) {
    if (isNextResponse(e)) return e;
    if (e instanceof Error) return jsonError(e.message, 400);
    return jsonError("Server error", 500);
  }
}
