import { prisma } from "./db";
import { bottleContent, stockUnitsValue } from "./liquid-stock";

/** Small bottles (up to this content) are sold whole: a rest is suspicious. */
export const SMALL_BOTTLE_ML = 500;

export type StockAnomaly = {
  productId: string;
  sku: string;
  name: string;
  unit: string;
  /** In purchase units (bottles for liquids). */
  quantity: number;
  code: "NEGATIVE" | "SMALL_BOTTLE_REST" | "OVER_MAX" | "NO_PRICE";
  /** Rest in ml, or max stock, depending on the code. */
  detail: number | null;
};

/** Days without any movement from which stock counts as slow-moving. */
export const SLOW_MOVER_DAYS = 60;

/**
 * Stock value of a hotel today (moving average price), split by group,
 * the most valuable articles, slow movers and the value at each closed count.
 */
export async function loadValuation(hotelId: string) {
  const since = new Date(Date.now() - SLOW_MOVER_DAYS * 86_400_000);
  const [levels, snapshots, recent] = await Promise.all([
    prisma.stockLevel.findMany({
      where: { warehouse: { hotelId }, quantity: { not: 0 }, product: { hotelId } },
      select: {
        quantity: true,
        lastMovementAt: true,
        product: {
          select: {
            id: true,
            sku: true,
            name: true,
            unit: true,
            purchasePrice: true,
            trackLiquid: true,
            bottleContentMl: true,
            maxStock: true,
            isActive: true,
            category: { select: { id: true, name: true } },
          },
        },
      },
    }),
    prisma.stockSnapshot.findMany({
      where: { hotelId },
      orderBy: { takenAt: "desc" },
      take: 24,
      select: { takenAt: true, totalValue: true, count: { select: { id: true, name: true } } },
    }),
    // Last consumption (sale, waste …) per article, for slow movers.
    prisma.inventoryMovement.groupBy({
      by: ["productId"],
      where: { hotelId, type: { in: ["SALE", "WASTE", "MANUAL_ADJUSTMENT"] }, createdAt: { gte: since } },
      _max: { createdAt: true },
    }),
  ]);

  const usedRecently = new Set(recent.map((r) => r.productId));
  const byCategory = new Map<string, { id: string; name: string; value: number; articles: number }>();
  const articles = [];
  let total = 0;

  const anomalies: StockAnomaly[] = [];
  for (const l of levels) {
    const p = l.product;
    const content = bottleContent(p);
    const per = content ? Number(content) : 1;
    const shown = Math.round((Number(l.quantity) / per) * 1000) / 1000;
    const base = { productId: p.id, sku: p.sku, name: p.name, unit: content ? "BOTTLE" : p.unit, quantity: shown };
    if (Number(l.quantity) < 0) {
      anomalies.push({ ...base, code: "NEGATIVE", detail: null });
      continue;
    }
    const rest = content ? Number(l.quantity) % Number(content) : 0;
    if (content && Number(content) <= SMALL_BOTTLE_ML && rest >= 1 && Number(content) - rest >= 1) {
      anomalies.push({ ...base, code: "SMALL_BOTTLE_REST", detail: Math.round(rest) });
    }
    const max = Number(p.maxStock);
    if (max > 0 && Number(l.quantity) > max * 3) {
      anomalies.push({ ...base, code: "OVER_MAX", detail: Math.round((max / per) * 100) / 100 });
    }
    if (Number(p.purchasePrice) <= 0) anomalies.push({ ...base, code: "NO_PRICE", detail: null });

    const value = Number(stockUnitsValue(p, l.quantity));
    total += value;
    const c = byCategory.get(p.category.id) ?? { id: p.category.id, name: p.category.name, value: 0, articles: 0 };
    c.value += value;
    c.articles += 1;
    byCategory.set(p.category.id, c);
    articles.push({
      productId: p.id,
      sku: p.sku,
      name: p.name,
      category: p.category.name,
      unit: content ? "BOTTLE" : p.unit,
      quantity: Math.round((content ? Number(l.quantity) / Number(content) : Number(l.quantity)) * 1000) / 1000,
      unitCost: Number(p.purchasePrice),
      value: Math.round(value * 100) / 100,
      lastMovementAt: l.lastMovementAt,
      slow: !usedRecently.has(p.id),
      isActive: p.isActive,
    });
  }
  articles.sort((a, b) => b.value - a.value);
  const slow = articles.filter((a) => a.slow);

  return {
    total: Math.round(total * 100) / 100,
    articleCount: articles.length,
    byCategory: [...byCategory.values()]
      .map((c) => ({ ...c, value: Math.round(c.value * 100) / 100, share: total > 0 ? c.value / total : 0 }))
      .sort((a, b) => b.value - a.value),
    top: articles.slice(0, 15),
    slowMovers: slow.slice(0, 30),
    slowValue: Math.round(slow.reduce((s, a) => s + a.value, 0) * 100) / 100,
    slowDays: SLOW_MOVER_DAYS,
    anomalies: anomalies.slice(0, 50),
    anomalyCount: anomalies.length,
    history: snapshots
      .map((s) => ({ takenAt: s.takenAt, value: Number(s.totalValue), countId: s.count?.id ?? null, countName: s.count?.name ?? null }))
      .reverse(),
  };
}
