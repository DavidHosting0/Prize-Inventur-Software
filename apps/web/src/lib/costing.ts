import { Prisma } from "@prisma/client";
import { applyStockChange } from "./stock";
import { bottleContent, bottlesToMl, type LiquidProductFields } from "./liquid-stock";

function d(n: number | string | Prisma.Decimal) {
  return n instanceof Prisma.Decimal ? n : new Prisma.Decimal(n);
}

/**
 * Moving average purchase price (gleitender Durchschnittspreis), per purchase
 * unit (piece, kg, bottle …).
 *
 * - A receipt without a price (≤ 0) never changes the price.
 * - With no stock or no price yet, the receipt price is taken as is.
 * - Stock is in stock units (ml for liquids) and converted to purchase units.
 */
export function movingAveragePrice(input: {
  product: LiquidProductFields;
  /** Stock in stock units before the receipt. */
  stockBefore: Prisma.Decimal | number | string;
  /** Received quantity in purchase units (bottles for liquids). */
  receivedQty: Prisma.Decimal | number | string;
  oldPrice: Prisma.Decimal | number | string;
  receiptPrice: Prisma.Decimal | number | string;
}): Prisma.Decimal {
  const oldPrice = d(input.oldPrice);
  const receiptPrice = d(input.receiptPrice);
  const received = d(input.receivedQty);
  if (receiptPrice.lte(0) || received.lte(0)) return oldPrice;

  const content = bottleContent(input.product);
  const before = d(input.stockBefore);
  const oldUnits = content ? before.div(content) : before;
  if (oldUnits.lte(0) || oldPrice.lte(0)) return receiptPrice;

  return oldUnits
    .mul(oldPrice)
    .add(received.mul(receiptPrice))
    .div(oldUnits.add(received))
    .toDecimalPlaces(4);
}

/**
 * Book one received line onto the Lager and update the product price.
 * Used by manual goods receipts and by delivery-note scans so both book the
 * same way: purchase units → stock units, moving average price, no 0 prices.
 */
export async function bookReceiptLine(
  tx: Prisma.TransactionClient,
  input: {
    hotelId: string;
    warehouseId: string;
    userId: string;
    supplierId: string;
    productId: string;
    /** Received quantity in purchase units (bottles for liquids). */
    receivedQty: Prisma.Decimal;
    /** Price per purchase unit on the receipt; ≤ 0 means "unknown". */
    receiptPrice: Prisma.Decimal;
    supplierSku?: string | null;
    reason: string;
    referenceId: string;
  }
) {
  const product = await tx.product.findFirst({
    where: { id: input.productId, hotelId: input.hotelId },
    select: {
      id: true,
      trackLiquid: true,
      bottleContentMl: true,
      purchasePrice: true,
    },
  });
  if (!product) throw new Error("PRODUCT_NOT_FOUND");

  const stockQty = bottlesToMl(product, input.receivedQty);
  const stock = await applyStockChange(tx, {
    hotelId: input.hotelId,
    productId: product.id,
    warehouseId: input.warehouseId,
    userId: input.userId,
    delta: stockQty,
    type: "PURCHASE",
    // Valued at what was paid; without a price at the average price.
    unitCost: input.receiptPrice.gt(0) ? input.receiptPrice : null,
    reason: input.reason,
    referenceType: "GoodsReceipt",
    referenceId: input.referenceId,
  });

  const newPrice = movingAveragePrice({
    product,
    stockBefore: stock.quantity.sub(stockQty),
    receivedQty: input.receivedQty,
    oldPrice: product.purchasePrice,
    receiptPrice: input.receiptPrice,
  });
  if (!newPrice.eq(product.purchasePrice)) {
    await tx.product.update({
      where: { id: product.id },
      data: { purchasePrice: newPrice },
    });
  }

  // Price history only for real supplier prices.
  if (input.receiptPrice.gt(0)) {
    await tx.supplierProduct.create({
      data: {
        supplierId: input.supplierId,
        productId: product.id,
        purchasePrice: input.receiptPrice,
        supplierSku: input.supplierSku ?? null,
      },
    });
  }
}
