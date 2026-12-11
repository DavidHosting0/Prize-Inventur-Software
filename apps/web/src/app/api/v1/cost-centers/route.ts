import { NextResponse } from "next/server";
import {
  assertPermission,
  getSessionUser,
  isNextResponse,
  jsonError,
} from "@/lib/api";
import { requireHotelContext } from "@/lib/tenant";
import { costCenterSchema } from "@prize/validators";
import {
  createCostCenter,
  ensureDefaultCostCenters,
  listCostCenters,
  loadCostCenterSettings,
} from "@/lib/cost-centers";

/**
 * Active cost centers (for waste and withdrawal forms).
 * ?settings=1: all of them plus the till and article group assignments.
 */
export async function GET(req: Request) {
  try {
    const user = await getSessionUser();
    if (!user) return jsonError("Unauthorized", 401);
    const { hotelId } = await requireHotelContext(user);
    await ensureDefaultCostCenters(hotelId);
    if (new URL(req.url).searchParams.get("settings") === "1") {
      assertPermission(user, "settings.manage");
      return NextResponse.json(await loadCostCenterSettings(hotelId));
    }
    return NextResponse.json({ items: await listCostCenters(hotelId) });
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
    const parsed = costCenterSchema.safeParse(await req.json());
    if (!parsed.success) return jsonError("Validation failed", 400);
    return NextResponse.json(await createCostCenter(user, parsed.data), { status: 201 });
  } catch (e) {
    if (isNextResponse(e)) return e;
    if (e instanceof Error) return jsonError(e.message, 400, e.message);
    return jsonError("Server error", 500);
  }
}
