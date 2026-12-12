import { Prisma } from "@prisma/client";
import { prisma } from "./db";
import { applyStockChange } from "./stock";
import { hasPermission, type SessionUser } from "./rbac";
import { assertSessionHotelId } from "./tenant";
import { getCentralWarehouse } from "./warehouse";
import { bottlesToMl, stockUnitsValue } from "./liquid-stock";
import { getHotelInventorySettings } from "./inventory-settings";
import { selectCycleProducts } from "./inventory-cycle";
import { openPeriods } from "./inventory-periods";
import type {
  InventoryCountTypeCode,
  InventoryFrequencyCode,
  InventorySettingsJson,
} from "@prize/types";
import { takeStockSnapshot } from "./stock-snapshots";

/** Counting is possible in these states. */
const COUNTING_STATUSES = ["IN_PROGRESS", "DRAFT"];
/** Not finished yet: blind count applies, the count can be cancelled. */
const OPEN_STATUSES = ["IN_PROGRESS", "REVIEW", "DRAFT"];

function d(n: number | string | Prisma.Decimal) {
  return n instanceof Prisma.Decimal ? n : new Prisma.Decimal(n);
}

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

// ---------------------------------------------------------------------------
// Creating a count
// ---------------------------------------------------------------------------

export type CreateInventoryCountInput = {
  name: string;
  type?: InventoryCountTypeCode;
  /** @deprecated Ignored — counts always use the central Lager. */
  warehouseId?: string | null;
  /** @deprecated Use categoryIds. */
  categoryId?: string | null;
  categoryIds?: string[];
  productIds?: string[];
  scheduleId?: string | null;
  periodKey?: string | null;
};

export async function createInventoryCount(
  user: SessionUser,
  input: CreateInventoryCountInput
) {
  assertSessionHotelId(user);
  const hotelId = user.hotelId;
  const warehouse = await getCentralWarehouse(hotelId);
  const warehouseId = warehouse.id;
  void input.warehouseId;

  let type: InventoryCountTypeCode = input.type ?? "FULL";
  let categoryIds = [
    ...new Set([
      ...(input.categoryIds ?? []),
      ...(input.categoryId ? [input.categoryId] : []),
    ]),
  ];
  let productIds = input.productIds ?? [];
  let scheduleId: string | null = null;
  let periodKey: string | null = null;

  if (input.scheduleId) {
    const schedule = await prisma.inventorySchedule.findFirst({
      where: {
        id: input.scheduleId,
        organizationId: user.organizationId,
        isActive: true,
      },
    });
    if (
      !schedule ||
      (schedule.hotelIds.length > 0 && !schedule.hotelIds.includes(hotelId))
    ) {
      throw new Error("SCHEDULE_NOT_FOUND");
    }
    const periods = openPeriods(
      schedule.frequency as InventoryFrequencyCode,
      new Date(),
      schedule.graceDays
    );
    const key = input.periodKey ?? periods.current.key;
    if (key !== periods.current.key && key !== periods.previous.key) {
      throw new Error("PERIOD_NOT_OPEN");
    }
    const existing = await prisma.inventoryCount.findFirst({
      where: {
        hotelId,
        scheduleId: schedule.id,
        periodKey: key,
        status: { not: "CANCELLED" },
      },
      select: { id: true },
    });
    if (existing) throw new Error("COUNT_EXISTS_FOR_PERIOD");

    scheduleId = schedule.id;
    periodKey = key;
    type = schedule.type as InventoryCountTypeCode;
    if (type === "PARTIAL") {
      const categories = await prisma.productCategory.findMany({
        where: { hotelId, code: { in: schedule.categoryCodes } },
        select: { id: true },
      });
      categoryIds = categories.map((c) => c.id);
      productIds = [];
    }
  } else if (
    !input.type &&
    (categoryIds.length > 0 || productIds.length > 0)
  ) {
    // Old clients sent a category or a product list for a partial count.
    type = "PARTIAL";
  }

  if (type === "FULL") {
    categoryIds = [];
    productIds = [];
  }
  if (type === "PARTIAL" && categoryIds.length === 0 && productIds.length === 0) {
    throw new Error("PARTIAL_SCOPE_REQUIRED");
  }
  if (type === "CYCLE") {
    categoryIds = [];
    if (productIds.length === 0) {
      const settings = await getHotelInventorySettings(hotelId);
      const { due } = await selectCycleProducts(hotelId, settings);
      productIds = due.map((c) => c.productId);
    }
    if (productIds.length === 0) throw new Error("NOTHING_DUE");
  }

  const products = await prisma.product.findMany({
    where: {
      hotelId,
      isActive: true,
      ...(categoryIds.length ? { categoryId: { in: categoryIds } } : {}),
      ...(productIds.length ? { id: { in: productIds } } : {}),
    },
    select: { id: true },
  });
  if (products.length === 0) throw new Error("NO_PRODUCTS");

  const stocks = await prisma.stockLevel.findMany({
    where: { warehouseId, productId: { in: products.map((p) => p.id) } },
  });
  const stockMap = new Map(stocks.map((s) => [s.productId, s.quantity]));

  return prisma.inventoryCount.create({
    data: {
      hotelId,
      warehouseId,
      categoryId: categoryIds.length === 1 ? categoryIds[0]! : null,
      categoryIds,
      type,
      scheduleId,
      periodKey,
      name: input.name,
      status: "IN_PROGRESS",
      createdById: user.id,
      startedAt: new Date(),
      items: {
        create: products.map((p) => ({
          productId: p.id,
          // Refrozen at the first count entry (cut-off).
          systemQty: stockMap.get(p.id) ?? new Prisma.Decimal(0),
        })),
      },
    },
    include: { items: { include: { product: true } }, warehouse: true },
  });
}

// ---------------------------------------------------------------------------
// Counting: entries per zone, summed per article
// ---------------------------------------------------------------------------

export type CountEntryInput = {
  productId: string;
  /** Purchase units: bottles for liquids, otherwise the stock unit. */
  quantity: number;
  zoneId?: string | null;
  /** Id from the counting device; the same id is never booked twice. */
  clientId?: string | null;
  /** When it was counted (offline devices); defaults to now. */
  countedAt?: Date | null;
};

export type CountEntryResult = {
  /** saved, already received (duplicate) or older than what is stored (stale). */
  status: "saved" | "duplicate" | "stale";
  item: Prisma.InventoryCountItemGetPayload<{ include: { product: true } }>;
};

/**
 * Record what was counted of one article in one zone.
 *
 * Cut-off: the book quantity is frozen with the first entry of a round, so
 * sales and receipts that happen while the count is open are kept and not
 * counted twice. All entries of a round are added up: several people may
 * count in the same zone at once, each with their own entry. A new entry of
 * the same person in the same zone replaces their earlier one (a correction).
 */
export async function recordCountEntry(
  user: SessionUser,
  countId: string,
  input: CountEntryInput
): Promise<CountEntryResult> {
  assertSessionHotelId(user);
  const hotelId = user.hotelId;
  if (!Number.isFinite(input.quantity) || input.quantity < 0) {
    throw new Error("INVALID_QUANTITY");
  }
  const now = new Date();
  const countedAt =
    input.countedAt && input.countedAt < now ? input.countedAt : now;
  const zoneId = input.zoneId ?? null;
  const clientId = input.clientId?.trim() || null;

  return prisma.$transaction(async (tx) => {
    if (clientId) {
      const seen = await tx.inventoryCountEntry.findUnique({
        where: { clientId },
        include: { item: { include: { product: true } } },
      });
      if (seen) {
        if (seen.countId !== countId) throw new Error("CLIENT_ID_CONFLICT");
        return { status: "duplicate", item: seen.item };
      }
    }

    const count = await tx.inventoryCount.findFirst({
      where: { id: countId, hotelId },
    });
    if (!count) throw new Error("COUNT_NOT_FOUND");
    if (!COUNTING_STATUSES.includes(count.status)) {
      throw new Error("COUNT_NOT_EDITABLE");
    }

    const product = await tx.product.findFirst({
      where: { id: input.productId, hotelId },
    });
    if (!product) throw new Error("PRODUCT_NOT_FOUND");

    if (zoneId) {
      const zone = await tx.inventoryZone.findFirst({
        where: { id: zoneId, hotelId, isActive: true },
        select: { id: true },
      });
      if (!zone) throw new Error("ZONE_NOT_FOUND");
    }

    const warehouse = await getCentralWarehouse(hotelId, tx);
    const warehouseId = count.warehouseId ?? warehouse.id;

    // An article that is not on the sheet yet is added.
    const created = await tx.inventoryCountItem.upsert({
      where: { countId_productId: { countId, productId: product.id } },
      create: {
        countId,
        productId: product.id,
        systemQty: await currentStockQty(tx, product.id, warehouseId),
      },
      update: {},
    });
    // Several people may count the same article in different zones.
    await tx.$queryRaw`SELECT "id" FROM "InventoryCountItem" WHERE "id" = ${created.id} FOR UPDATE`;
    const item = await tx.inventoryCountItem.findUniqueOrThrow({
      where: { id: created.id },
    });
    const round = item.round;

    let entries = await tx.inventoryCountEntry.findMany({
      where: { itemId: item.id, round },
    });

    // Counted before zones existed: keep that count as an entry without zone.
    if (entries.length === 0 && round === 1 && item.countedQty != null) {
      const any = await tx.inventoryCountEntry.count({
        where: { itemId: item.id },
      });
      if (any === 0) {
        const legacy = await tx.inventoryCountEntry.create({
          data: {
            countId,
            itemId: item.id,
            zoneId: null,
            userId: count.createdById,
            round,
            quantity: item.countedQty,
            countedAt: item.countedAt ?? count.startedAt ?? now,
          },
        });
        entries = [legacy];
      }
    }

    const firstOfRound = entries.length === 0;
    const quantity = bottlesToMl(product, input.quantity);
    const sameZone = entries.find(
      (e) => (e.zoneId ?? null) === zoneId && e.userId === user.id
    );

    if (sameZone && sameZone.countedAt > countedAt) {
      // An offline device sent a count that was overtaken by a newer one.
      const current = await tx.inventoryCountItem.findUniqueOrThrow({
        where: { id: item.id },
        include: { product: true },
      });
      return { status: "stale", item: current };
    }

    if (sameZone) {
      await tx.inventoryCountEntry.update({
        where: { id: sameZone.id },
        data: { quantity, countedAt, clientId },
      });
    } else {
      await tx.inventoryCountEntry.create({
        data: {
          countId,
          itemId: item.id,
          zoneId,
          userId: user.id,
          round,
          quantity,
          clientId,
          countedAt,
        },
      });
    }

    const sum = await tx.inventoryCountEntry.aggregate({
      where: { itemId: item.id, round },
      _sum: { quantity: true },
    });
    const counted = sum._sum.quantity ?? new Prisma.Decimal(0);
    const systemQty = firstOfRound
      ? await currentStockQty(tx, product.id, warehouseId)
      : item.systemQty;
    const difference = counted.sub(systemQty);

    const updated = await tx.inventoryCountItem.update({
      where: { id: item.id },
      data: {
        systemQty,
        countedQty: counted,
        difference,
        valueDiff: stockUnitsValue(product, difference),
        countedAt: now,
        recountRequired: false,
      },
      include: { product: true },
    });
    return { status: "saved", item: updated };
  });
}

/**
 * Remove one count entry, e.g. an article two people counted on the same
 * shelf. The line is added up again from the remaining entries; with none
 * left it is open again (and due for its recount in round 2).
 */
export async function deleteCountEntry(
  user: SessionUser,
  countId: string,
  entryId: string
) {
  assertSessionHotelId(user);
  const hotelId = user.hotelId;
  const result = await prisma.$transaction(async (tx) => {
    const count = await tx.inventoryCount.findFirst({
      where: { id: countId, hotelId },
      select: { id: true, status: true },
    });
    if (!count) throw new Error("COUNT_NOT_FOUND");
    if (!COUNTING_STATUSES.includes(count.status)) {
      throw new Error("COUNT_NOT_EDITABLE");
    }
    const entry = await tx.inventoryCountEntry.findFirst({
      where: { id: entryId, countId },
    });
    if (!entry) throw new Error("ENTRY_NOT_FOUND");
    await tx.$queryRaw`SELECT "id" FROM "InventoryCountItem" WHERE "id" = ${entry.itemId} FOR UPDATE`;
    await tx.inventoryCountEntry.delete({ where: { id: entry.id } });

    const item = await tx.inventoryCountItem.findUniqueOrThrow({
      where: { id: entry.itemId },
      include: { product: true },
    });
    // An entry of an earlier round no longer counts: nothing to add up.
    if (entry.round !== item.round) return { entry, item };

    const rest = await tx.inventoryCountEntry.aggregate({
      where: { itemId: item.id, round: item.round },
      _sum: { quantity: true },
      _count: { _all: true },
    });
    const updated =
      rest._count._all === 0
        ? await tx.inventoryCountItem.update({
            where: { id: item.id },
            data: {
              countedQty: null,
              difference: null,
              valueDiff: null,
              countedAt: null,
              recountRequired: item.round > 1,
            },
            include: { product: true },
          })
        : await (async () => {
            const counted = rest._sum.quantity ?? new Prisma.Decimal(0);
            const difference = counted.sub(item.systemQty);
            return tx.inventoryCountItem.update({
              where: { id: item.id },
              data: {
                countedQty: counted,
                difference,
                valueDiff: stockUnitsValue(item.product, difference),
              },
              include: { product: true },
            });
          })();
    return { entry, item: updated };
  });

  await prisma.auditLog.create({
    data: {
      organizationId: user.organizationId,
      hotelId,
      userId: user.id,
      accountType: user.accountType,
      action: "inventory.entry.delete",
      entity: "InventoryCountEntry",
      entityId: result.entry.id,
      oldValue: {
        countId,
        productId: result.item.productId,
        zoneId: result.entry.zoneId,
        userId: result.entry.userId,
        quantity: Number(result.entry.quantity),
        round: result.entry.round,
      },
    },
  });
  return result.item;
}

/** One count for an article without a zone (web page, old clients). */
export async function countInventoryItem(
  user: SessionUser,
  countId: string,
  productId: string,
  countedQty: number,
  zoneId: string | null = null
) {
  const result = await recordCountEntry(user, countId, {
    productId,
    quantity: countedQty,
    zoneId,
  });
  return result.item;
}

// ---------------------------------------------------------------------------
// Review: recount large variances, reasons
// ---------------------------------------------------------------------------

/** True when a line's variance is large enough to be counted again. */
export function needsRecount(
  item: {
    systemQty: Prisma.Decimal | number | string;
    difference: Prisma.Decimal | number | string | null;
    valueDiff: Prisma.Decimal | number | string | null;
  },
  settings: Pick<
    InventorySettingsJson,
    "recountThresholdValue" | "recountThresholdPercent"
  >
): boolean {
  if (item.difference == null) return false;
  const diff = d(item.difference).abs();
  if (diff.isZero()) return false;
  const value = d(item.valueDiff ?? 0).abs();
  if (
    settings.recountThresholdValue > 0 &&
    value.gte(settings.recountThresholdValue)
  ) {
    return true;
  }
  if (settings.recountThresholdPercent > 0) {
    const book = d(item.systemQty).abs();
    if (book.isZero()) return true;
    return diff.div(book).mul(100).gte(settings.recountThresholdPercent);
  }
  return false;
}

/** True when a line's variance needs a reason before the count is closed. */
export function needsReason(
  item: {
    difference: Prisma.Decimal | number | string | null;
    valueDiff: Prisma.Decimal | number | string | null;
    reasonCode: string | null;
  },
  settings: Pick<InventorySettingsJson, "reasonThresholdValue">
): boolean {
  if (item.reasonCode) return false;
  if (item.difference == null || d(item.difference).isZero()) return false;
  return d(item.valueDiff ?? 0).abs().gte(settings.reasonThresholdValue);
}

async function uncountedCount(
  tx: Prisma.TransactionClient,
  countId: string
): Promise<number> {
  return tx.inventoryCountItem.count({
    where: { countId, countedQty: null },
  });
}

/**
 * Hand the count over for review. Lines with a large variance are sent back
 * for one recount first; the count stays open until they are counted again.
 */
export async function submitInventoryForReview(
  user: SessionUser,
  countId: string
) {
  assertSessionHotelId(user);
  const settings = await getHotelInventorySettings(user.hotelId);

  return prisma.$transaction(async (tx) => {
    const count = await tx.inventoryCount.findFirst({
      where: { id: countId, hotelId: user.hotelId },
      include: { items: true },
    });
    if (!count) throw new Error("COUNT_NOT_FOUND");
    if (!COUNTING_STATUSES.includes(count.status)) {
      throw new Error("COUNT_NOT_IN_PROGRESS");
    }
    if (count.items.some((i) => i.recountRequired)) {
      throw new Error("RECOUNT_PENDING");
    }
    if (!settings.allowCloseWithUncounted) {
      const left = await uncountedCount(tx, countId);
      if (left > 0) throw new Error("UNCOUNTED_ITEMS_REMAIN");
    }

    const toRecount = count.items.filter(
      (i) =>
        i.countedQty != null && i.round === 1 && needsRecount(i, settings)
    );
    if (toRecount.length > 0) {
      await tx.inventoryCountItem.updateMany({
        where: { id: { in: toRecount.map((i) => i.id) } },
        data: { round: 2, recountRequired: true },
      });
      await tx.auditLog.create({
        data: {
          organizationId: user.organizationId,
          accountType: user.accountType,
          hotelId: user.hotelId,
          userId: user.id,
          action: "inventory.recount",
          entity: "InventoryCount",
          entityId: count.id,
          newValue: { productIds: toRecount.map((i) => i.productId) },
        },
      });
      return { id: count.id, status: count.status, recount: toRecount.length };
    }

    const updated = await tx.inventoryCount.update({
      where: { id: count.id },
      data: {
        status: "REVIEW",
        submittedById: user.id,
        submittedAt: new Date(),
      },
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

    return { id: updated.id, status: updated.status, recount: 0 };
  });
}

/** Give or clear the reason for a variance (during review). */
export async function setVarianceReason(
  user: SessionUser,
  countId: string,
  input: { productId: string; reasonCode: string | null; reasonNote?: string | null }
) {
  assertSessionHotelId(user);
  const settings = await getHotelInventorySettings(user.hotelId);
  const reasonCode = input.reasonCode?.trim() || null;
  if (reasonCode && !settings.varianceReasons.includes(reasonCode)) {
    throw new Error("INVALID_REASON");
  }
  const reasonNote = input.reasonNote?.trim().slice(0, 500) || null;

  return prisma.$transaction(async (tx) => {
    const count = await tx.inventoryCount.findFirst({
      where: { id: countId, hotelId: user.hotelId },
    });
    if (!count) throw new Error("COUNT_NOT_FOUND");
    if (!OPEN_STATUSES.includes(count.status)) {
      throw new Error("COUNT_NOT_EDITABLE");
    }
    const item = await tx.inventoryCountItem.findUnique({
      where: { countId_productId: { countId, productId: input.productId } },
    });
    if (!item) throw new Error("PRODUCT_NOT_FOUND");

    const updated = await tx.inventoryCountItem.update({
      where: { id: item.id },
      data: { reasonCode, reasonNote },
      include: { product: true },
    });
    await tx.auditLog.create({
      data: {
        organizationId: user.organizationId,
        accountType: user.accountType,
        hotelId: user.hotelId,
        userId: user.id,
        action: "inventory.reason",
        entity: "InventoryCountItem",
        entityId: item.id,
        oldValue: { reasonCode: item.reasonCode, reasonNote: item.reasonNote },
        newValue: { reasonCode, reasonNote },
      },
    });
    return updated;
  });
}

// ---------------------------------------------------------------------------
// Cancel, reopen
// ---------------------------------------------------------------------------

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
    if (!OPEN_STATUSES.includes(count.status)) {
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

/** Back from review to counting. Approvals given so far no longer apply. */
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

    await tx.inventoryCountApproval.deleteMany({ where: { countId } });
    const updated = await tx.inventoryCount.update({
      where: { id: count.id },
      data: { status: "IN_PROGRESS", submittedById: null, submittedAt: null },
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

// ---------------------------------------------------------------------------
// Approval and close
// ---------------------------------------------------------------------------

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

/** Sum of |value variance| of the counted lines. */
export function totalAbsValueDiff(
  items: { valueDiff: Prisma.Decimal | number | string | null }[]
): Prisma.Decimal {
  return items.reduce(
    (s, i) => s.add(d(i.valueDiff ?? 0).abs()),
    new Prisma.Decimal(0)
  );
}

export type CloseResult = {
  id: string;
  status: string;
  /** Approved at level 1; management or the group still has to approve. */
  awaitingHighApproval: boolean;
};

/**
 * Approve and close a count.
 *
 * - Four eyes: whoever counted may not approve (hotel setting).
 * - Variances above the reason threshold need a reason.
 * - From highApprovalThreshold total variance, someone with
 *   inventory.approve_high must approve. A reviewer without it gives the
 *   first approval and the count waits for the second.
 */
export async function closeInventoryCount(
  user: SessionUser,
  countId: string
): Promise<CloseResult> {
  assertSessionHotelId(user);
  const settings = await getHotelInventorySettings(user.hotelId);

  return prisma.$transaction(async (tx) => {
    const count = await tx.inventoryCount.findFirst({
      where: { id: countId, hotelId: user.hotelId },
      include: {
        items: { include: { product: true } },
        entries: { select: { userId: true } },
        approvals: true,
      },
    });
    if (!count) throw new Error("COUNT_NOT_FOUND");
    if (count.status === "CLOSED") throw new Error("COUNT_ALREADY_CLOSED");
    if (count.status === "CANCELLED") throw new Error("COUNT_NOT_EDITABLE");

    if (settings.requireReviewBeforeClose && count.status !== "REVIEW") {
      throw new Error("REVIEW_REQUIRED");
    }
    if (count.items.some((i) => i.recountRequired)) {
      throw new Error("RECOUNT_PENDING");
    }
    if (!settings.allowCloseWithUncounted) {
      const left = await uncountedCount(tx, countId);
      if (left > 0) throw new Error("UNCOUNTED_ITEMS_REMAIN");
    }
    if (
      settings.fourEyesApproval &&
      count.entries.some((e) => e.userId === user.id)
    ) {
      throw new Error("FOUR_EYES_REQUIRED");
    }
    if (count.items.some((i) => i.countedQty != null && needsReason(i, settings))) {
      throw new Error("REASONS_MISSING");
    }

    const total = totalAbsValueDiff(
      count.items.filter((i) => i.countedQty != null)
    );
    const needsHigh =
      settings.highApprovalThreshold > 0 &&
      total.gte(settings.highApprovalThreshold);
    const canApproveHigh = hasPermission(user, "inventory.approve_high");

    if (needsHigh && !canApproveHigh) {
      if (count.approvals.some((a) => a.level === 1)) {
        throw new Error("HIGH_APPROVAL_REQUIRED");
      }
      await tx.inventoryCountApproval.create({
        data: { countId, userId: user.id, level: 1, valueDiffAbs: total },
      });
      await tx.notification.create({
        data: {
          hotelId: user.hotelId,
          type: "inventory.approval",
          title: "Inventur wartet auf Freigabe",
          body: `„${count.name}“ hat eine Gesamtdifferenz von ${total.toFixed(2)} und muss von der Direktion oder dem Konzern freigegeben werden.`,
        },
      });
      await tx.auditLog.create({
        data: {
          organizationId: user.organizationId,
          accountType: user.accountType,
          hotelId: user.hotelId,
          userId: user.id,
          action: "inventory.approve",
          entity: "InventoryCount",
          entityId: count.id,
          newValue: { level: 1, valueDiffAbs: total.toString() },
        },
      });
      return { id: count.id, status: count.status, awaitingHighApproval: true };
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

    // Stock and value at closing: the opening stock of the next period.
    await takeStockSnapshot(tx, {
      hotelId: user.hotelId,
      warehouseId,
      countId: count.id,
      userId: user.id,
    });

    await tx.inventoryCountApproval.create({
      data: {
        countId,
        userId: user.id,
        level: needsHigh ? 2 : 1,
        valueDiffAbs: total,
      },
    });

    const updated = await tx.inventoryCount.update({
      where: { id: count.id },
      data: {
        status: "CLOSED",
        closedAt: new Date(),
        warehouseId,
      },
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
        newValue: {
          status: "CLOSED",
          items: count.items.length,
          valueDiffAbs: total.toString(),
          approvalLevel: needsHigh ? 2 : 1,
        },
      },
    });

    return { id: updated.id, status: updated.status, awaitingHighApproval: false };
  });
}

// ---------------------------------------------------------------------------
// Blind count
// ---------------------------------------------------------------------------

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
  if (!OPEN_STATUSES.includes(status)) return false;
  return (
    !hasPermission(user, "inventory.close") &&
    !hasPermission(user, "inventory.approve_high")
  );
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

// ---------------------------------------------------------------------------
// Progress for lists
// ---------------------------------------------------------------------------

export type InventoryCountProgress = {
  itemCount: number;
  countedCount: number;
  diffCount: number;
  valueDiffSum: number;
  recountCount: number;
};

export async function loadInventoryProgress(
  hotelId: string | string[],
  countIds: string[]
): Promise<Map<string, InventoryCountProgress>> {
  const map = new Map<string, InventoryCountProgress>();
  for (const id of countIds) {
    map.set(id, {
      itemCount: 0,
      countedCount: 0,
      diffCount: 0,
      valueDiffSum: 0,
      recountCount: 0,
    });
  }
  if (countIds.length === 0) return map;

  const hotelIds = Array.isArray(hotelId) ? hotelId : [hotelId];
  const items = await prisma.inventoryCountItem.findMany({
    where: {
      countId: { in: countIds },
      count: { hotelId: { in: hotelIds } },
    },
    select: {
      countId: true,
      countedQty: true,
      difference: true,
      valueDiff: true,
      recountRequired: true,
    },
  });

  for (const item of items) {
    const row = map.get(item.countId);
    if (!row) continue;
    row.itemCount += 1;
    if (item.recountRequired) row.recountCount += 1;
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
