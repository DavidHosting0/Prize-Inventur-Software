/** Client-safe liquid stock display helpers (no Prisma). */

export function formatStockQty(opts: {
  quantity: number;
  trackLiquid?: boolean;
  bottleContentMl?: number | string | null;
  bottlesLabel?: string;
}): string {
  const {
    quantity,
    trackLiquid,
    bottleContentMl,
    bottlesLabel = "Fl.",
  } = opts;
  if (!trackLiquid || bottleContentMl == null) {
    return String(Number(quantity.toFixed(3)));
  }
  const content = Number(bottleContentMl);
  if (!(content > 0)) return `${Number(quantity.toFixed(1))} ml`;
  const bottles = quantity / content;
  return `${Number(quantity.toFixed(1))} ml (≈ ${bottles.toFixed(2)} ${bottlesLabel})`;
}

/**
 * Value of a stock quantity at purchase price. Liquid products keep stock in
 * ml while purchasePrice is per bottle. Same rule as stockUnitsValue on the
 * server.
 */
export function stockValue(
  quantity: number,
  product: {
    purchasePrice: number | string;
    trackLiquid?: boolean;
    bottleContentMl?: number | string | null;
  }
): number {
  const price = Number(product.purchasePrice);
  const content = Number(product.bottleContentMl ?? 0);
  if (product.trackLiquid && content > 0) return (quantity / content) * price;
  return quantity * price;
}

export function mlToBottleInput(
  ml: number,
  bottleContentMl: number | string | null | undefined
): number {
  const content = Number(bottleContentMl ?? 0);
  if (!(content > 0)) return ml;
  return Number((ml / content).toFixed(3));
}
