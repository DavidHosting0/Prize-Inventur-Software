import { Prisma, type MovementType } from "@prisma/client";
import { prisma } from "./db";
import { bottleContent } from "./liquid-stock";

/** Movements that are consumption by someone (bar, kitchen …). */
const CONSUMPTION_TYPES: MovementType[] = ["SALE", "RETURN", "WASTE"];

/**
 * Atomically apply a stock delta with row lock (FOR UPDATE).
 * Prevents lost updates under concurrent POS / receiving / transfers.
 */
export async function applyStockChange(
  tx: Prisma.TransactionClient,
  input: {
    hotelId: string;
    productId: string;
    warehouseId: string;
    userId?: string | null;
    delta: Prisma.Decimal | number | string;
    type: MovementType;
    reason?: string;
    referenceType?: string;
    referenceId?: string;
    /**
     * Book at most down to 0 instead of failing (inventory adjustments:
     * the physical count wins, stock can never go negative).
     */
    clampAtZero?: boolean;
    /**
     * CHF per purchase unit for this movement, e.g. the price on a delivery.
     * Default: the article's moving average price at this moment.
     */
    unitCost?: Prisma.Decimal | number | string | null;
    /**
     * Who consumed it. Default for sales, returns and waste: the cost center
     * of the article's group; none for purchases and corrections.
     */
    costCenterId?: string | null;
  }
) {
  let delta = new Prisma.Decimal(input.delta);
  let reason = input.reason;

  // Every movement keeps its value, so consumption can be valued later at
  // the price of the day it happened.
  const product = await tx.product.findUnique({
    where: { id: input.productId },
    select: {
      purchasePrice: true,
      trackLiquid: true,
      bottleContentMl: true,
      category: { select: { costCenterId: true } },
    },
  });
  const ownCost = input.unitCost != null ? new Prisma.Decimal(input.unitCost) : null;
  const unitCost =
    ownCost && ownCost.gt(0) ? ownCost : new Prisma.Decimal(product?.purchasePrice ?? 0);
  const content = product ? bottleContent(product) : null;
  const costCenterId =
    input.costCenterId !== undefined
      ? input.costCenterId
      : CONSUMPTION_TYPES.includes(input.type)
        ? (product?.category?.costCenterId ?? null)
        : null;
  const valueFields = (qty: Prisma.Decimal) => ({
    unitCost,
    value: (content ? qty.div(content) : qty).mul(unitCost).toDecimalPlaces(4),
    costCenterId,
  });

  const locked = await tx.$queryRaw<Array<{ id: string; quantity: Prisma.Decimal }>>`
    SELECT id, quantity FROM "StockLevel"
    WHERE "productId" = ${input.productId}
      AND "warehouseId" = ${input.warehouseId}
    FOR UPDATE
  `;

  let before = new Prisma.Decimal(0);

  if (locked[0]) {
    before = new Prisma.Decimal(locked[0].quantity.toString());
  }

  let after = before.add(delta);
  if (after.lt(0)) {
    if (!input.clampAtZero) throw new Error("INSUFFICIENT_STOCK");
    delta = before.neg();
    after = new Prisma.Decimal(0);
    reason = `${reason ?? ""} (auf 0 begrenzt)`.trim();
  }

  let stock;
  if (locked[0]) {
    stock = await tx.stockLevel.update({
      where: { id: locked[0].id },
      data: { quantity: after, lastMovementAt: new Date() },
    });
  } else {
    try {
      stock = await tx.stockLevel.create({
        data: {
          productId: input.productId,
          warehouseId: input.warehouseId,
          quantity: after,
          lastMovementAt: new Date(),
        },
      });
    } catch (e) {
      if (
        e instanceof Prisma.PrismaClientKnownRequestError &&
        e.code === "P2002"
      ) {
        const again = await tx.$queryRaw<
          Array<{ id: string; quantity: Prisma.Decimal }>
        >`
          SELECT id, quantity FROM "StockLevel"
          WHERE "productId" = ${input.productId}
            AND "warehouseId" = ${input.warehouseId}
          FOR UPDATE
        `;
        if (!again[0]) throw e;
        before = new Prisma.Decimal(again[0].quantity.toString());
        // Start again from the requested delta: the row now has a real balance.
        delta = new Prisma.Decimal(input.delta);
        reason = input.reason;
        let retryAfter = before.add(delta);
        if (retryAfter.lt(0)) {
          if (!input.clampAtZero) throw new Error("INSUFFICIENT_STOCK");
          delta = before.neg();
          retryAfter = new Prisma.Decimal(0);
          reason = `${reason ?? ""} (auf 0 begrenzt)`.trim();
        }
        stock = await tx.stockLevel.update({
          where: { id: again[0].id },
          data: { quantity: retryAfter, lastMovementAt: new Date() },
        });
        await tx.inventoryMovement.create({
          data: {
            hotelId: input.hotelId,
            productId: input.productId,
            warehouseId: input.warehouseId,
            userId: input.userId ?? null,
            type: input.type,
            quantity: delta,
            quantityBefore: before,
            quantityAfter: retryAfter,
            reason,
            referenceType: input.referenceType,
            referenceId: input.referenceId,
            ...valueFields(delta),
          },
        });
        return stock;
      }
      throw e;
    }
  }

  await tx.inventoryMovement.create({
    data: {
      hotelId: input.hotelId,
      productId: input.productId,
      warehouseId: input.warehouseId,
      userId: input.userId ?? null,
      type: input.type,
      quantity: delta,
      quantityBefore: before,
      quantityAfter: after,
      reason,
      referenceType: input.referenceType,
      referenceId: input.referenceId,
      ...valueFields(delta),
    },
  });

  return stock;
}

export async function getStockQty(
  productId: string,
  warehouseId: string
): Promise<Prisma.Decimal> {
  const row = await prisma.stockLevel.findUnique({
    where: { productId_warehouseId: { productId, warehouseId } },
  });
  return row?.quantity ?? new Prisma.Decimal(0);
}
