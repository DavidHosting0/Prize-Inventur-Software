/**
 * Plausibility checks before a booking. They only warn: the person can still
 * book, but sees why a number looks wrong (ml typed as bottles, price jump …).
 */

export type PlausibilityWarning =
  | { code: "LIQUID_ML"; ml: number; bottles: number }
  | { code: "PRICE_JUMP"; percent: number; refPrice: number }
  | { code: "PRICE_ZERO" }
  | { code: "DAMAGED_GT_DELIVERED" }
  | { code: "QTY_HIGH"; typical: number }
  | { code: "NEGATIVE_RESULT"; after: number }
  | { code: "LARGE_SHARE"; percent: number };

/** Price change against the article price from which we warn (30 %). */
export const PRICE_JUMP_SHARE = 0.3;

/** Did someone type millilitres where bottles are asked? 700 for a 0.7 l bottle. */
export function looksLikeMl(qty: number, bottleContentMl: number | null | undefined) {
  if (!bottleContentMl || bottleContentMl <= 0) return false;
  return Math.abs(qty) >= Math.max(100, bottleContentMl / 2);
}

export function receiptLineWarnings(line: {
  qtyDelivered: number;
  qtyDamaged: number;
  purchasePrice: number;
  /** Article price when the line was added; null skips the price check. */
  refPrice?: number | null;
  trackLiquid?: boolean;
  bottleContentMl?: number | null;
  /** Usual order size in purchase units (e.g. max or optimal stock). */
  typicalQty?: number | null;
}): PlausibilityWarning[] {
  const out: PlausibilityWarning[] = [];
  if (line.trackLiquid && looksLikeMl(line.qtyDelivered, line.bottleContentMl)) {
    out.push({
      code: "LIQUID_ML",
      ml: line.qtyDelivered,
      bottles: Math.round((line.qtyDelivered / line.bottleContentMl!) * 100) / 100,
    });
  }
  if (line.qtyDamaged > line.qtyDelivered) out.push({ code: "DAMAGED_GT_DELIVERED" });
  if (line.purchasePrice <= 0 && line.qtyDelivered > 0) {
    out.push({ code: "PRICE_ZERO" });
  } else if (line.refPrice != null && line.refPrice > 0 && line.purchasePrice > 0) {
    const change = (line.purchasePrice - line.refPrice) / line.refPrice;
    if (Math.abs(change) > PRICE_JUMP_SHARE) {
      out.push({ code: "PRICE_JUMP", percent: Math.round(change * 100), refPrice: line.refPrice });
    }
  }
  if (line.typicalQty != null && line.typicalQty > 0 && line.qtyDelivered > line.typicalQty * 5) {
    out.push({ code: "QTY_HIGH", typical: line.typicalQty });
  }
  return out;
}

/**
 * A manual correction in display units (bottles for liquids).
 * `stock` is the current stock in the same units.
 */
export function adjustmentWarnings(input: {
  delta: number;
  stock: number;
  trackLiquid?: boolean;
  bottleContentMl?: number | null;
}): PlausibilityWarning[] {
  const out: PlausibilityWarning[] = [];
  if (input.trackLiquid && looksLikeMl(input.delta, input.bottleContentMl)) {
    out.push({
      code: "LIQUID_ML",
      ml: input.delta,
      bottles: Math.round((input.delta / input.bottleContentMl!) * 100) / 100,
    });
    // The other hints would only repeat the same typo.
    return out;
  }
  const after = input.stock + input.delta;
  if (after < 0) out.push({ code: "NEGATIVE_RESULT", after: Math.round(after * 1000) / 1000 });
  if (input.delta < 0 && input.stock > 0 && -input.delta / input.stock > 0.5 && -input.delta > 1) {
    out.push({ code: "LARGE_SHARE", percent: Math.round((-input.delta / input.stock) * 100) });
  }
  return out;
}
