import { NextResponse } from "next/server";
import {
  assertPermission,
  getSessionUser,
  isNextResponse,
  jsonError,
} from "@/lib/api";
import { requireHotelContext } from "@/lib/tenant";
import { costCenterSchema } from "@prize/validators";
import { updateCostCenter } from "@/lib/cost-centers";

/** Rename, reorder or switch off a cost center (no delete). */
export async function PATCH(req: Request, ctx: { params: Promise<{ id: string }> }) {
  try {
    const user = await getSessionUser();
    if (!user) return jsonError("Unauthorized", 401);
    assertPermission(user, "settings.manage");
    await requireHotelContext(user);
    const { id } = await ctx.params;
    const parsed = costCenterSchema.partial().safeParse(await req.json());
    if (!parsed.success) return jsonError("Validation failed", 400);
    return NextResponse.json(await updateCostCenter(user, id, parsed.data));
  } catch (e) {
    if (isNextResponse(e)) return e;
    if (e instanceof Error && e.message === "COST_CENTER_NOT_FOUND") {
      return jsonError(e.message, 404, e.message);
    }
    if (e instanceof Error) return jsonError(e.message, 400, e.message);
    return jsonError("Server error", 500);
  }
}
