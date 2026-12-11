import { NextResponse } from "next/server";
import {
  assertPermission,
  getSessionUser,
  isNextResponse,
  jsonError,
} from "@/lib/api";
import { requireHotelContext } from "@/lib/tenant";
import { findCountBarcode } from "@/lib/inventory-barcodes";

/**
 * The article behind a code that is not on the counting phone's list, for
 * example an article outside a partial count. Case codes are found too.
 */
export async function GET(
  req: Request,
  ctx: { params: Promise<{ id: string }> }
) {
  try {
    const user = await getSessionUser();
    if (!user) return jsonError("Unauthorized", 401);
    assertPermission(user, "inventory.view");
    const { hotelId } = await requireHotelContext(user);
    await ctx.params;
    const code = new URL(req.url).searchParams.get("code") ?? "";
    const found = await findCountBarcode(hotelId, code);
    if (!found) return jsonError("Unknown code", 404, "BARCODE_UNKNOWN");
    const p = found.product;
    if (!p.isActive) return jsonError("Inactive", 400, "PRODUCT_INACTIVE");
    return NextResponse.json({
      packQty: found.packQty,
      product: {
        id: p.id,
        name: p.name,
        sku: p.sku,
        unit: p.unit,
        trackLiquid: p.trackLiquid,
        bottleContentMl: p.bottleContentMl,
        categoryName: p.category.name,
      },
    });
  } catch (e) {
    if (isNextResponse(e)) return e;
    return jsonError("Server error", 500);
  }
}
