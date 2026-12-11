import { Prisma } from "@prisma/client";
import { prisma } from "./db";
import { applyStockChange } from "./stock";
import { hasPermission, type SessionUser } from "./rbac";
import { assertSessionHotelId } from "./tenant";
import { getCentralWarehouse } from "./warehouse";
import { bottlesToMl, stockUnitsValue } from "./liquid-stock";
import { getHotelInventorySettings } from "./inventory-settings";
import type { InventorySettingsJson } from "@prize/types";

export async function createInventoryCount(
  user: SessionUser,
  input: {
    name: string;
    warehouseId?: string | null;
    categoryId?: string | null;
    productIds?: string[];
  }
) {
  assertSessionHotelId(user);
  const warehouse = await getCentralWarehouse(user.hotelId);
  const warehouseId = warehouse.id;
  void input.warehouseId;

  const products = await prisma.product.findMany({
    where: {
      hotelId: user.hotelId,
      isActive: true,
      ...(input.categoryId ? { categoryId: input.categoryId } : {}),
      ...(input.productIds?.length ? { id: { in: input.productIds } } : {}),
    },
  });

  const stocks = await prisma.stockLevel.findMany({
    where: {
      warehouseId,
      productId: { in: products.map((p) => p.id) },
    },
  });
  const stockMap = new Map(stocks.map((s) => [s.productId, s.quantity]));

  return prisma.inventoryCount.create({
    data: {
      hotelId: user.hotelId,
      warehouseId,
      categoryId: input.categoryId ?? null,
      name: input.name,
      status: "IN_PROGRESS",
      createdById: user.id,
      startedAt: new Date(),
      items: {
        create: products.map((p) => ({
          productId: p.id,
          systemQty: stockMap.get(p.id) ?? new Prisma.Decimal(0),
        })),
      },
    },
    include: {
      items: { include: { product: true } },
      warehouse: true,
    },
  });
}

const EDITABLE_STATUSES = ["IN_PROGRESS", "REVIEW", "DRAFT"];

async function currentStockQty(
  tx: Prisma.TransactionClient,
  productId: string,
  warehouseId: string
): Promise<Prisma.Decimal> {
  const stock = await tx.stockLevel.findUnique({
    where: { productId_warehouseId: { productId, warehouseId } },
  });
  return stock?.quantity ?? new Prisma.Decimal(0);
}

/**
 * Record a physical count for one product.
 *
 * Cut-off rule: the book quantity is taken at the moment of counting, not
 * when the count was started. Closing books (counted − book at count time)
 * onto the stock as it is then, so sales and receipts that happen while the
 * count is open are kept, not counted twice.
 */
export async function countInventoryItem(
  user: SessionUser,
  countId: string,
  productId: string,
  countedQty: number
) {
  assertSessionHotelId(user);
  const hotelId = user.hotelId;
  if (!Number.isFinite(countedQty) || countedQty < 0) {
    throw new Error("INVALID_QUANTITY");
  }

  return prisma.$transaction(async (tx) => {
    const count = await tx.inventoryCount.findFirst({
      where: { id: countId, hotelId },
    });
    if (!count) throw new Error("COUNT_NOT_FOUND");
    if (!EDITABLE_STATUSES.includes(count.status)) {
      throw new Error("COUNT_NOT_EDITABLE");
    }

    const product = await tx.product.findFirst({
      where: { id: productId, hotelId },
    });
    if (!product) throw new Error("PRODUCT_NOT_FOUND");

    const warehouse = await getCentralWarehouse(hotelId, tx);
    const warehouseId = count.warehouseId ?? warehouse.id;
    const bookQty = await currentStockQty(tx, productId, warehouseId);

    // Liquid products: UI enters bottles; store countedQty in ml (stock unit).
    const counted = bottlesToMl(product, countedQty);
    const difference = counted.sub(bookQty);
    const data = {
      systemQty: bookQty,
      countedQty: counted,
      difference,
      valueDiff: stockUnitsValue(product, difference),
      countedAt: new Date(),
    };

    // A product that was not on the original count sheet is added.
    return tx.inventoryCountItem.upsert({
      where: { countId_productId: { countId, productId } },
      create: { countId, productId, ...data },
      update: data,
      include: { product: true },
    });
  });
}

/** Stop a count without touching stock. */
export async function cancelInventoryCount(
  user: SessionUser,
  countId: string
) {
  assertSessionHotelId(user);
  const hotelId = user.hotelId;

  return prisma.$transaction(async (tx) => {
    const count = await tx.inventoryCount.findFirst({
      where: { id: countId, hotelId },
    });
    if (!count) throw new Error("COUNT_NOT_FOUND");
    if (!EDITABLE_STATUSES.includes(count.status)) {
      throw new Error("COUNT_NOT_EDITABLE");
    }

    const updated = await tx.inventoryCount.update({
      where: { id: count.id },
      data: { status: "CANCELLED", closedAt: new Date() },
      include: { items: { include: { product: true } }, warehouse: true },
    });

    await tx.auditLog.create({
      data: {
        organizationId: user.organizationId,
        accountType: user.accountType,
        hotelId,
        userId: user.id,
        action: "inventory.cancel",
        entity: "InventoryCount",
        entityId: count.id,
        oldValue: { status: count.status },
        newValue: { status: "CANCELLED" },
      },
    });

    return updated;
  });
}

async function uncountedCount(
  tx: Prisma.TransactionClient,
  countId: string
): Promise<number> {
  return tx.inventoryCountItem.count({
    where: { countId, countedQty: null },
  });
}

export async function submitInventoryForReview(
  user: SessionUser,
  countId: string
) {
  assertSessionHotelId(user);
  const settings = await getHotelInventorySettings(user.hotelId);

  return prisma.$transaction(async (tx) => {
    const count = await tx.inventoryCount.findFirst({
      where: { id: countId, hotelId: user.hotelId },
    });
    if (!count) throw new Error("COUNT_NOT_FOUND");
    if (count.status !== "IN_PROGRESS" && count.status !== "DRAFT") {
      throw new Error("COUNT_NOT_IN_PROGRESS");
    }

    if (!settings.allowCloseWithUncounted) {
      const left = await uncountedCount(tx, countId);
      if (left > 0) throw new Error("UNCOUNTED_ITEMS_REMAIN");
    }

    const updated = await tx.inventoryCount.update({
      where: { id: count.id },
      data: { status: "REVIEW" },
      include: { items: { include: { product: true } }, warehouse: true },
    });

    await tx.auditLog.create({
      data: {
        organizationId: user.organizationId,
        accountType: user.accountType,
        hotelId: user.hotelId,
        userId: user.id,
        action: "inventory.review",
        entity: "InventoryCount",
        entityId: count.id,
        newValue: { status: "REVIEW" },
      },
    });

    return updated;
  });
}

export async function reopenInventoryCount(
  user: SessionUser,
  countId: string
) {
  assertSessionHotelId(user);

  return prisma.$transaction(async (tx) => {
    const count = await tx.inventoryCount.findFirst({
      where: { id: countId, hotelId: user.hotelId },
    });
    if (!count) throw new Error("COUNT_NOT_FOUND");
    if (count.status !== "REVIEW") throw new Error("COUNT_NOT_IN_REVIEW");

    const updated = await tx.inventoryCount.update({
      where: { id: count.id },
      data: { status: "IN_PROGRESS" },
      include: { items: { include: { product: true } }, warehouse: true },
    });

    await tx.auditLog.create({
      data: {
        organizationId: user.organizationId,
        accountType: user.accountType,
        hotelId: user.hotelId,
        userId: user.id,
        action: "inventory.reopen",
        entity: "InventoryCount",
        entityId: count.id,
        newValue: { status: "IN_PROGRESS" },
      },
    });

    return updated;
  });
}

/**
 * Uncounted line at close: either leave stock alone (null) or count it as 0
 * against the book quantity as it is right now.
 */
function applyUncountedPolicy(
  settings: InventorySettingsJson,
  item: {
    countedQty: Prisma.Decimal | null;
    product: { purchasePrice: Prisma.Decimal; trackLiquid: boolean; bottleContentMl: Prisma.Decimal | null };
  },
  bookQty: Prisma.Decimal
): {
  systemQty: Prisma.Decimal;
  countedQty: Prisma.Decimal;
  difference: Prisma.Decimal;
  valueDiff: Prisma.Decimal;
} | null {
  if (item.countedQty != null) return null;
  if (!settings.allowCloseWithUncounted) {
    throw new Error("UNCOUNTED_ITEMS_REMAIN");
  }
  if (!settings.uncountedMeansZero) {
    // Leave stock unchanged — skip adjustment
    return null;
  }
  const counted = new Prisma.Decimal(0);
  const difference = counted.sub(bookQty);
  return {
    systemQty: bookQty,
    countedQty: counted,
    difference,
    valueDiff: stockUnitsValue(item.product, difference),
  };
}

export async function closeInventoryCount(user: SessionUser, countId: string) {
  assertSessionHotelId(user);
  const settings = await getHotelInventorySettings(user.hotelId);

  return prisma.$transaction(async (tx) => {
    const count = await tx.inventoryCount.findFirst({
      where: { id: countId, hotelId: user.hotelId },
      include: { items: { include: { product: true } } },
    });
    if (!count) throw new Error("COUNT_NOT_FOUND");
    if (count.status === "CLOSED") throw new Error("COUNT_ALREADY_CLOSED");
    if (count.status === "CANCELLED") throw new Error("COUNT_NOT_EDITABLE");

    if (
      settings.requireReviewBeforeClose &&
      count.status !== "REVIEW"
    ) {
      throw new Error("REVIEW_REQUIRED");
    }

    if (!settings.allowCloseWithUncounted) {
      const left = await uncountedCount(tx, countId);
      if (left > 0) throw new Error("UNCOUNTED_ITEMS_REMAIN");
    }

    const warehouse = await getCentralWarehouse(user.hotelId, tx);
    const warehouseId = count.warehouseId ?? warehouse.id;

    for (const item of count.items) {
      let difference: Prisma.Decimal | null;

      if (item.countedQty == null) {
        const bookQty = await currentStockQty(tx, item.productId, warehouseId);
        const filled = applyUncountedPolicy(settings, item, bookQty);
        if (!filled) continue;
        difference = filled.difference;
        await tx.inventoryCountItem.update({
          where: { id: item.id },
          data: { ...filled, countedAt: new Date() },
        });
      } else {
        // Book quantity was frozen when the line was counted (cut-off).
        difference = item.difference ?? item.countedQty.sub(item.systemQty);
        // Value the variance at the price that applies at close.
        await tx.inventoryCountItem.update({
          where: { id: item.id },
          data: { valueDiff: stockUnitsValue(item.product, difference) },
        });
      }

      if (difference.isZero()) continue;

      // Stock moved on after counting: book the variance onto today's
      // balance. If sales were booked after the shelf was counted empty, the
      // result cannot go below 0.
      await applyStockChange(tx, {
        hotelId: user.hotelId,
        productId: item.productId,
        warehouseId,
        userId: user.id,
        delta: difference,
        type: "INVENTORY_ADJUSTMENT",
        reason: `Inventur: ${count.name}`,
        referenceType: "InventoryCount",
        referenceId: count.id,
        clampAtZero: true,
      });
    }

    const updated = await tx.inventoryCount.update({
      where: { id: count.id },
      data: {
        status: "CLOSED",
        closedAt: new Date(),
        warehouseId,
      },
      include: { items: { include: { product: true } }, warehouse: true },
    });

    await tx.auditLog.create({
      data: {
        organizationId: user.organizationId,
        accountType: user.accountType,
        hotelId: user.hotelId,
        userId: user.id,
        action: "inventory.close",
        entity: "InventoryCount",
        entityId: count.id,
        newValue: { status: "CLOSED", items: count.items.length },
      },
    });

    return updated;
  });
}

/**
 * Blind count applies to people who count but may not close: while the count
 * is open they must not see book quantities or variances.
 */
export function isBlindCounter(
  user: Pick<SessionUser, "permissions" | "roleCode">,
  settings: Pick<InventorySettingsJson, "blindCount">,
  status: string
): boolean {
  if (!settings.blindCount) return false;
  if (!EDITABLE_STATUSES.includes(status)) return false;
  return !hasPermission(user, "inventory.close");
}

/** Remove book quantity and variance from a count line. */
export function maskCountItem<T extends object>(
  item: T
): Omit<T, "systemQty" | "difference" | "valueDiff"> & {
  systemQty: null;
  difference: null;
  valueDiff: null;
} {
  return { ...item, systemQty: null, difference: null, valueDiff: null };
}

export type InventoryCountProgress = {
  itemCount: number;
  countedCount: number;
  diffCount: number;
  valueDiffSum: number;
};

export async function loadInventoryProgress(
  hotelId: string,
  countIds: string[]
): Promise<Map<string, InventoryCountProgress>> {
  const map = new Map<string, InventoryCountProgress>();
  for (const id of countIds) {
    map.set(id, {
      itemCount: 0,
      countedCount: 0,
      diffCount: 0,
      valueDiffSum: 0,
    });
  }
  if (countIds.length === 0) return map;

  const items = await prisma.inventoryCountItem.findMany({
    where: {
      countId: { in: countIds },
      count: { hotelId },
    },
    select: {
      countId: true,
      countedQty: true,
      difference: true,
      valueDiff: true,
    },
  });

  for (const item of items) {
    const row = map.get(item.countId);
    if (!row) continue;
    row.itemCount += 1;
    if (item.countedQty != null) {
      row.countedCount += 1;
      if (item.difference != null && !item.difference.isZero()) {
        row.diffCount += 1;
      }
      if (item.valueDiff != null) {
        row.valueDiffSum += Math.abs(Number(item.valueDiff));
      }
    }
  }

  return map;
}
