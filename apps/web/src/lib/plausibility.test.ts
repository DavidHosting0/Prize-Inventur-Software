import { describe, expect, it } from "vitest";
import { adjustmentWarnings, looksLikeMl, receiptLineWarnings } from "./plausibility";

const codes = (w: { code: string }[]) => w.map((x) => x.code);

describe("plausibility checks", () => {
  it("spots millilitres typed where bottles are asked", () => {
    expect(looksLikeMl(700, 700)).toBe(true);
    expect(looksLikeMl(330, 330)).toBe(true);
    expect(looksLikeMl(24, 330)).toBe(false);
    // 120 bottles of water is a normal delivery.
    expect(looksLikeMl(120, 500)).toBe(false);
    expect(looksLikeMl(700, null)).toBe(false);
  });

  it("warns on a receipt line with ml, a price jump or more damaged than delivered", () => {
    expect(
      codes(
        receiptLineWarnings({
          qtyDelivered: 700,
          qtyDamaged: 0,
          purchasePrice: 28,
          refPrice: 28,
          trackLiquid: true,
          bottleContentMl: 700,
        })
      )
    ).toEqual(["LIQUID_ML"]);

    const jump = receiptLineWarnings({ qtyDelivered: 6, qtyDamaged: 0, purchasePrice: 280, refPrice: 28 });
    expect(jump).toEqual([{ code: "PRICE_JUMP", percent: 900, refPrice: 28 }]);

    expect(codes(receiptLineWarnings({ qtyDelivered: 6, qtyDamaged: 0, purchasePrice: 30, refPrice: 28 }))).toEqual([]);
    expect(codes(receiptLineWarnings({ qtyDelivered: 6, qtyDamaged: 0, purchasePrice: 0 }))).toEqual(["PRICE_ZERO"]);
    expect(codes(receiptLineWarnings({ qtyDelivered: 2, qtyDamaged: 3, purchasePrice: 1 }))).toEqual([
      "DAMAGED_GT_DELIVERED",
    ]);
    expect(codes(receiptLineWarnings({ qtyDelivered: 600, qtyDamaged: 0, purchasePrice: 1, typicalQty: 48 }))).toEqual([
      "QTY_HIGH",
    ]);
  });

  it("warns on corrections that empty the stock or look like ml", () => {
    expect(codes(adjustmentWarnings({ delta: -700, stock: 6, trackLiquid: true, bottleContentMl: 700 }))).toEqual([
      "LIQUID_ML",
    ]);
    expect(codes(adjustmentWarnings({ delta: -8, stock: 6 }))).toEqual(["NEGATIVE_RESULT", "LARGE_SHARE"]);
    expect(codes(adjustmentWarnings({ delta: -5, stock: 6 }))).toEqual(["LARGE_SHARE"]);
    expect(codes(adjustmentWarnings({ delta: -1, stock: 6 }))).toEqual([]);
    expect(codes(adjustmentWarnings({ delta: 3, stock: 6 }))).toEqual([]);
  });
});
