import { NextResponse } from "next/server";
import {
  assertPermission,
  getSessionUser,
  isNextResponse,
  jsonError,
} from "@/lib/api";
import { requireHotelContext } from "@/lib/tenant";
import { costCenterAssignSchema } from "@prize/validators";
import { assignCostCenter } from "@/lib/cost-centers";

/** Which cost center a till or an article group books its consumption to. */
export async function POST(req: Request) {
  try {
    const user = await getSessionUser();
    if (!user) return jsonError("Unauthorized", 401);
    assertPermission(user, "settings.manage");
    await requireHotelContext(user);
    const parsed = costCenterAssignSchema.safeParse(await req.json());
    if (!parsed.success) return jsonError("Validation failed", 400);
    return NextResponse.json(await assignCostCenter(user, parsed.data));
  } catch (e) {
    if (isNextResponse(e)) return e;
    if (e instanceof Error) return jsonError(e.message, 400, e.message);
    return jsonError("Server error", 500);
  }
}
