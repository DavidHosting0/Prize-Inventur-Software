import { NextResponse } from "next/server";
import {
  assertPermission,
  getSessionUser,
  isNextResponse,
  jsonError,
} from "@/lib/api";
import { requireHotelContext } from "@/lib/tenant";
import { inventoryBarcodeLearnSchema } from "@prize/validators";
import { BarcodeTakenError, learnBarcode } from "@/lib/inventory-barcodes";

/** Link a scanned code to an article while counting. */
export async function POST(
  req: Request,
  ctx: { params: Promise<{ id: string }> }
) {
  try {
    const user = await getSessionUser();
    if (!user) return jsonError("Unauthorized", 401);
    assertPermission(user, "inventory.edit");
    await requireHotelContext(user);
    const { id } = await ctx.params;
    const parsed = inventoryBarcodeLearnSchema.safeParse(await req.json());
    if (!parsed.success) return jsonError("Validation failed", 400);
    const result = await learnBarcode(user, id, parsed.data);
    return NextResponse.json(result, {
      status: result.status === "saved" ? 201 : 200,
    });
  } catch (e) {
    if (isNextResponse(e)) return e;
    if (e instanceof BarcodeTakenError) {
      return NextResponse.json(
        { error: e.message, code: e.message, productName: e.productName },
        { status: 409 }
      );
    }
    if (e instanceof Error) return jsonError(e.message, 400, e.message);
    return jsonError("Server error", 500);
  }
}
