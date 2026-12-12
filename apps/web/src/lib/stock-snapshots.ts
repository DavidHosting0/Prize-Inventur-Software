import { Prisma } from "@prisma/client";
import { stockUnitsValue } from "./liquid-stock";

/**
 * Freeze stock and value of every article in a warehouse, e.g. when an
 * inventory count is closed. Two snapshots and the movements between them
 * give the consumption of a period:
 *   opening stock + purchases − closing stock = consumption.
 * Quantities are in stock units (ml for liquids), unitCost per purchase unit.
 */
export async function takeStockSnapshot(
  tx: Prisma.TransactionClient,
  input: {
    hotelId: string;
    warehouseId: string;
    countId?: string | null;
    userId?: string | null;
    kind?: "COUNT_CLOSE";
  }
) {
  const levels = await tx.stockLevel.findMany({
    where: {
      warehouseId: input.warehouseId,
      quantity: { not: 0 },
      product: { hotelId: input.hotelId },
    },
    select: {
      productId: true,
      quantity: true,
      product: { select: { purchasePrice: true, trackLiquid: true, bottleContentMl: true } },
    },
  });

  const lines = levels.map((l) => ({
    productId: l.productId,
    quantity: l.quantity,
    unitCost: l.product.purchasePrice,
    value: stockUnitsValue(l.product, l.quantity).toDecimalPlaces(4),
  }));
  const totalValue = lines
    .reduce((sum, l) => sum.add(l.value), new Prisma.Decimal(0))
    .toDecimalPlaces(2);

  const snapshot = await tx.stockSnapshot.create({
    data: {
      hotelId: input.hotelId,
      warehouseId: input.warehouseId,
      kind: input.kind ?? "COUNT_CLOSE",
      countId: input.countId ?? null,
      totalValue,
      createdById: input.userId ?? null,
    },
  });
  if (lines.length > 0) {
    await tx.stockSnapshotLine.createMany({
      data: lines.map((l) => ({ snapshotId: snapshot.id, ...l })),
    });
  }
  return { ...snapshot, lineCount: lines.length };
}
