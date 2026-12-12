import { Prisma, type Unit } from "@prisma/client";

export type LiquidProductFields = {
  trackLiquid: boolean;
  bottleContentMl: Prisma.Decimal | number | string | null;
  purchasePrice?: Prisma.Decimal | number | string | null;
};

function d(n: number | string | Prisma.Decimal) {
  return n instanceof Prisma.Decimal ? n : new Prisma.Decimal(n);
}

export function bottleContent(product: LiquidProductFields): Prisma.Decimal | null {
  if (!product.trackLiquid || product.bottleContentMl == null) return null;
  const content = d(product.bottleContentMl);
  if (content.lte(0)) return null;
  return content;
}

/** Convert bottle count → stock ml when product tracks liquid. */
export function bottlesToMl(
  product: LiquidProductFields,
  bottles: number | string | Prisma.Decimal
): Prisma.Decimal {
  const content = bottleContent(product);
  if (!content) return d(bottles);
  return d(bottles).mul(content);
}

/**
 * Value of a quantity in stock units at the product's purchase price.
 * Liquid products keep stock in ml while purchasePrice is per bottle.
 */
export function stockUnitsValue(
  product: LiquidProductFields,
  qty: number | string | Prisma.Decimal
): Prisma.Decimal {
  const price = d(product.purchasePrice ?? 0);
  const content = bottleContent(product);
  const amount = d(qty);
  return content ? amount.div(content).mul(price) : amount.mul(price);
}

/**
 * Same valuation for raw SQL. Pass the stock-quantity column and the product
 * table alias, e.g. stockValueSql("sl.quantity", "p").
 */
export function stockValueSql(quantityColumn: string, productAlias: string): string {
  const p = productAlias;
  return `(CASE WHEN ${p}."trackLiquid" AND ${p}."bottleContentMl" > 0 THEN ${quantityColumn} / ${p}."bottleContentMl" ELSE ${quantityColumn} END * ${p}."purchasePrice")`;
}

/** Display helper: stock ml → approximate bottles. */
export function mlToBottles(
  product: LiquidProductFields,
  ml: number | string | Prisma.Decimal
): number | null {
  const content = bottleContent(product);
  if (!content) return null;
  return Number(d(ml).div(content).toFixed(3));
}

/** Factor to the base unit of each unit family (g, ml, item). */
const UNIT_FAMILY: Record<Unit, { family: string; factor: number }> = {
  G: { family: "mass", factor: 1 },
  KG: { family: "mass", factor: 1000 },
  ML: { family: "volume", factor: 1 },
  LITER: { family: "volume", factor: 1000 },
  // One item, whatever it is called in the recipe.
  PIECE: { family: "item", factor: 1 },
  BOTTLE: { family: "item", factor: 1 },
  // Pack sizes are not known: a carton or pack only matches itself.
  CARTON: { family: "carton", factor: 1 },
  PACK: { family: "pack", factor: 1 },
};

/**
 * Convert between units of the same family (g↔kg, ml↔l, piece↔bottle).
 * Returns null when the units cannot be converted (e.g. g → piece).
 */
export function convertUnit(
  qty: number | string | Prisma.Decimal,
  from: Unit,
  to: Unit
): Prisma.Decimal | null {
  if (from === to) return d(qty);
  const a = UNIT_FAMILY[from];
  const b = UNIT_FAMILY[to];
  if (!a || !b || a.family !== b.family) return null;
  return d(qty).mul(a.factor).div(b.factor);
}

/** Recipe unit → stock units of the product, or null if incompatible. */
function recipeToStock(
  product: LiquidProductFields & { unit?: Unit | null },
  qty: number | string | Prisma.Decimal,
  unit: Unit
): Prisma.Decimal | null {
  const amount = d(qty);
  if (product.trackLiquid) {
    const content = bottleContent(product);
    switch (unit) {
      case "ML":
        return amount;
      case "LITER":
        return amount.mul(1000);
      // A piece of a liquid product is one bottle / can.
      case "BOTTLE":
      case "PIECE":
        return content ? amount.mul(content) : amount;
      default:
        return null;
    }
  }
  if (!product.unit) return amount;
  return convertUnit(amount, unit, product.unit);
}

/** True when a recipe line's unit can be booked against the product. */
export function isRecipeUnitCompatible(
  product: LiquidProductFields & { unit?: Unit | null },
  unit: Unit
): boolean {
  return recipeToStock(product, 1, unit) != null;
}

/**
 * Recipe / pour quantity → stock delta in stock units: ml for liquid
 * products, the product's own unit otherwise (200 G on a KG product = 0.2).
 * Lines saved before units were checked and that cannot be converted are
 * booked as entered, so a sale is never blocked by an old recipe.
 */
export function recipeQtyToStockUnits(
  product: LiquidProductFields & { unit?: Unit | null },
  qty: number | string | Prisma.Decimal,
  unit: Unit
): Prisma.Decimal {
  return recipeToStock(product, qty, unit) ?? d(qty);
}

/** Purchase cost for a recipe line (price per purchase unit / bottle). */
export function recipeLineCost(
  product: LiquidProductFields & { unit?: Unit | null },
  qty: number | string | Prisma.Decimal,
  unit: Unit
): number {
  const stockQty = recipeQtyToStockUnits(product, qty, unit);
  return Number(stockUnitsValue(product, stockQty));
}

/** PRODUCT POS sale quantity (bottles sold) → stock delta magnitude in ml. */
export function productSaleQtyToStockUnits(
  product: LiquidProductFields,
  saleQty: number | string | Prisma.Decimal
): Prisma.Decimal {
  return bottlesToMl(product, saleQty);
}
