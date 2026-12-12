/** Stock status by the product's minimum: under half of it is critical. */
export function stockTone(qty: number, min: number): "danger" | "warning" | "success" {
  if (min > 0 && qty < min * 0.5) return "danger";
  if (min > 0 && qty < min) return "warning";
  return "success";
}

/** Shown amount and unit: liquids are kept in ml but counted in bottles. */
export function displayQty(
  qty: number,
  product: { unit: string; trackLiquid?: boolean; bottleContentMl?: string | number | null }
) {
  const content = Number(product.bottleContentMl ?? 0);
  if (product.trackLiquid && content > 0) return { amount: qty / content, unit: "BOTTLE" };
  return { amount: qty, unit: product.unit };
}
