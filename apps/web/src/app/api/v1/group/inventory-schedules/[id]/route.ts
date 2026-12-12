import { NextResponse } from "next/server";
import {
  assertPermission,
  getSessionUser,
  isNextResponse,
  jsonError,
} from "@/lib/api";
import { requireGroupAccount } from "@/lib/tenant";
import { inventoryScheduleSchema } from "@prize/validators";
import {
  deleteInventorySchedule,
  updateInventorySchedule,
} from "@/lib/inventory-schedules";

export async function PATCH(
  req: Request,
  ctx: { params: Promise<{ id: string }> }
) {
  try {
    const user = await getSessionUser();
    if (!user) return jsonError("Unauthorized", 401);
    requireGroupAccount(user);
    assertPermission(user, "hotels.manage");
    const { id } = await ctx.params;
    const parsed = inventoryScheduleSchema.safeParse(await req.json());
    if (!parsed.success) return jsonError("Validation failed", 400);
    return NextResponse.json(await updateInventorySchedule(user, id, parsed.data));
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
    requireGroupAccount(user);
    assertPermission(user, "hotels.manage");
    const { id } = await ctx.params;
    await deleteInventorySchedule(user, id);
    return NextResponse.json({ ok: true });
  } catch (e) {
    if (isNextResponse(e)) return e;
    if (e instanceof Error) return jsonError(e.message, 400);
    return jsonError("Server error", 500);
  }
}
