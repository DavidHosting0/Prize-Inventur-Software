import { NextResponse } from "next/server";
import {
  assertPermission,
  getSessionUser,
  isNextResponse,
  jsonError,
} from "@/lib/api";
import { requireHotelContext } from "@/lib/tenant";
import { removeLearnedBarcode } from "@/lib/inventory-barcodes";

/** Undo a code learned in this count. */
export async function DELETE(
  _req: Request,
  ctx: { params: Promise<{ id: string; barcodeId: string }> }
) {
  try {
    const user = await getSessionUser();
    if (!user) return jsonError("Unauthorized", 401);
    assertPermission(user, "inventory.edit");
    await requireHotelContext(user);
    const { id, barcodeId } = await ctx.params;
    return NextResponse.json(await removeLearnedBarcode(user, id, barcodeId));
  } catch (e) {
    if (isNextResponse(e)) return e;
    if (e instanceof Error) {
      const status =
        e.message === "FORBIDDEN" ? 403 : e.message === "BARCODE_NOT_FOUND" ? 404 : 400;
      return jsonError(e.message, status, e.message);
    }
    return jsonError("Server error", 500);
  }
}
