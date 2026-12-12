import { prisma } from "./db";
import { stockUnitsValue } from "./liquid-stock";
import type { InventorySettingsJson } from "@prize/types";

export type AbcClass = "A" | "B" | "C";

/** Days of consumption the ABC classes are based on. */
export const ABC_WINDOW_DAYS = 90;

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * ABC classes by consumption value (sales and waste at purchase price) over
 * the last 90 days: A = the articles that make up 80 % of the value, B = the
 * next 15 %, C = the rest and everything without consumption.
 */
export async function classifyAbc(
  hotelId: string,
  now = new Date()
): Promise<Map<string, AbcClass>> {
  const since = new Date(now.getTime() - ABC_WINDOW_DAYS * DAY_MS);
  const [products, usage] = await Promise.all([
    prisma.product.findMany({
      where: { hotelId, isActive: true },
      select: {
        id: true,
        purchasePrice: true,
        trackLiquid: true,
        bottleContentMl: true,
      },
    }),
    prisma.inventoryMovement.groupBy({
      by: ["productId"],
      where: {
        hotelId,
        type: { in: ["SALE", "WASTE"] },
        createdAt: { gte: since },
      },
      _sum: { quantity: true },
    }),
  ]);

  const used = new Map(
    usage.map((u) => [u.productId, u._sum.quantity?.abs() ?? null])
  );
  const values = products
    .map((p) => {
      const qty = used.get(p.id);
      return { id: p.id, value: qty ? Number(stockUnitsValue(p, qty)) : 0 };
    })
    .sort((a, b) => b.value - a.value);

  const total = values.reduce((s, v) => s + v.value, 0);
  const classes = new Map<string, AbcClass>();
  let cumulative = 0;
  for (const row of values) {
    if (row.value <= 0 || total <= 0) {
      classes.set(row.id, "C");
      continue;
    }
    // Class by the share reached before this article, so the article that
    // crosses 80 % still counts as A.
    const before = cumulative / total;
    cumulative += row.value;
    classes.set(row.id, before < 0.8 ? "A" : before < 0.95 ? "B" : "C");
  }
  return classes;
}

export type CycleCandidate = {
  productId: string;
  abc: AbcClass;
  lastCountedAt: Date | null;
};

/**
 * Articles due for the rolling (cycle) count: never counted, or counted
 * longer ago than the interval of their ABC class. A before B before C, the
 * longest overdue first, at most cycleMaxItems.
 */
export async function selectCycleProducts(
  hotelId: string,
  settings: Pick<InventorySettingsJson, "cycleIntervalDays" | "cycleMaxItems">,
  now = new Date()
): Promise<{ due: CycleCandidate[]; totalDue: number }> {
  const [classes, lastCounts] = await Promise.all([
    classifyAbc(hotelId, now),
    prisma.inventoryCountItem.groupBy({
      by: ["productId"],
      where: {
        countedQty: { not: null },
        count: { hotelId, status: "CLOSED" },
      },
      _max: { countedAt: true },
    }),
  ]);
  const last = new Map(
    lastCounts.map((r) => [r.productId, r._max.countedAt ?? null])
  );

  const rank: Record<AbcClass, number> = { A: 0, B: 1, C: 2 };
  const due: (CycleCandidate & { overdueDays: number })[] = [];
  for (const [productId, abc] of classes) {
    const lastCountedAt = last.get(productId) ?? null;
    const interval = settings.cycleIntervalDays[abc];
    const ageDays = lastCountedAt
      ? (now.getTime() - lastCountedAt.getTime()) / DAY_MS
      : Number.POSITIVE_INFINITY;
    if (ageDays >= interval) {
      due.push({ productId, abc, lastCountedAt, overdueDays: ageDays - interval });
    }
  }
  due.sort(
    (a, b) => rank[a.abc] - rank[b.abc] || b.overdueDays - a.overdueDays
  );
  return {
    totalDue: due.length,
    due: due
      .slice(0, settings.cycleMaxItems)
      .map(({ productId, abc, lastCountedAt }) => ({
        productId,
        abc,
        lastCountedAt,
      })),
  };
}
