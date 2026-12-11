import { NextResponse } from "next/server";
import {
  assertPermission,
  getSessionUser,
  isNextResponse,
  jsonError,
} from "@/lib/api";
import { requireHotelContext } from "@/lib/tenant";
import {
  findProductByBarcode,
  findProductOrPackByBarcode,
  normalizeBarcode,
} from "@/lib/barcode";

/** ?packs=1: a case code is found too; packQty says how many units it holds. */
export async function GET(
  req: Request,
  ctx: { params: Promise<{ code: string }> }
) {
  try {
    const user = await getSessionUser();
    if (!user) return jsonError("Unauthorized", 401);
    assertPermission(user, "products.view");
    const { hotelId } = await requireHotelContext(user);

    const { code: raw } = await ctx.params;
    const code = normalizeBarcode(decodeURIComponent(raw));
    if (!code) return jsonError("Artikel nicht gefunden", 404, "BARCODE_UNKNOWN");

    const withPacks = new URL(req.url).searchParams.get("packs") === "1";
    const hit = withPacks
      ? await findProductOrPackByBarcode(hotelId, code)
      : await findProductByBarcode(hotelId, code).then((product) =>
          product ? { product, packQty: 1 } : null
        );

    if (!hit) return jsonError("Artikel nicht gefunden", 404, "BARCODE_UNKNOWN");
    if (!hit.product.isActive) return jsonError("Produkt deaktiviert", 400, "PRODUCT_INACTIVE");

    return NextResponse.json({ ...hit.product, packQty: hit.packQty });
  } catch (e) {
    if (isNextResponse(e)) return e;
    return jsonError("Server error", 500);
  }
}
