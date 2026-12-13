import { Prisma, type Unit } from "@prisma/client";
import { prisma } from "./db";
import { bottleContent } from "./liquid-stock";

/**
 * Consumption of a period between two stock snapshots (usually two closed
 * inventory counts):
 *
 *   opening stock + purchases − closing stock = consumption
 *
 * Consumption is split into what the books explain (sold at the till incl.
 * recipe ingredients, minibar, waste, withdrawals for a cost center) and the
 * rest, which nobody booked: inventory differences and corrections.
 * Quantities are returned in purchase units (bottles for liquids).
 */

type Num = number;

export type ConsumptionFigures = {
  opening: Num;
  purchases: Num;
  closing: Num;
  consumption: Num;
  sold: Num;
  minibar: Num;
  waste: Num;
  withdrawn: Num;
  explained: Num;
  unexplained: Num;
};

export type ConsumptionLine = {
  productId: string;
  sku: string;
  name: string;
  categoryId: string;
  category: string;
  /** Display unit: BOTTLE for liquids, otherwise the article's unit. */
  unit: Unit;
  qty: ConsumptionFigures;
  value: ConsumptionFigures;
  /** Unexplained share of the consumption (0–1), null without consumption. */
  unexplainedShare: number | null;
  reasonCode: string | null;
};

export type ConsumptionTotals = {
  value: ConsumptionFigures;
  /** Value change from price updates and rounding (not a loss). */
  revaluation: Num;
  unexplainedShare: number | null;
};

export type ConsumptionReport =
  | { ready: false; reason: "NOT_CLOSED" | "NO_SNAPSHOT" | "NO_OPENING" }
  | {
      ready: true;
      count: { id: string; name: string; type: string; closedAt: Date | null };
      opening: { takenAt: Date; countId: string | null; countName: string | null };
      closing: { takenAt: Date };
      days: number;
      /** Some movements are older than the valuation and were valued at today's price. */
      estimated: boolean;
      totals: ConsumptionTotals;
      previous: { countId: string | null; countName: string | null; unexplainedShare: number | null; consumptionValue: number } | null;
      byCategory: {
        categoryId: string;
        name: string;
        consumption: number;
        explained: number;
        unexplained: number;
        unexplainedShare: number | null;
      }[];
      byCostCenter: { costCenterId: string | null; name: string | null; value: number }[];
      reasons: { code: string; count: number; value: number }[];
      lines: ConsumptionLine[];
    };

const ZERO: ConsumptionFigures = {
  opening: 0,
  purchases: 0,
  closing: 0,
  consumption: 0,
  sold: 0,
  minibar: 0,
  waste: 0,
  withdrawn: 0,
  explained: 0,
  unexplained: 0,
};

function round(n: number, places = 3) {
  const f = 10 ** places;
  return Math.round(n * f) / f;
}

function share(part: number, whole: number) {
  return whole > 0.0001 ? part / whole : null;
}

type ProductInfo = {
  id: string;
  sku: string;
  name: string;
  unit: Unit;
  purchasePrice: Prisma.Decimal;
  trackLiquid: boolean;
  bottleContentMl: Prisma.Decimal | null;
  categoryId: string;
  category: { name: string };
};

/** Which bucket a movement belongs to. */
function bucket(type: string, referenceType: string | null, costCenterId: string | null) {
  if (type === "PURCHASE") return "purchases" as const;
  if (type === "SALE" && referenceType === "MinibarRecord") return "minibar" as const;
  if (type === "SALE" || type === "RETURN") return "sold" as const;
  if (type === "WASTE") return "waste" as const;
  if (type === "MANUAL_ADJUSTMENT" && costCenterId) return "withdrawn" as const;
  return "other" as const;
}

type PeriodResult = {
  lines: ConsumptionLine[];
  totals: ConsumptionTotals;
  estimated: boolean;
  byCostCenter: Map<string | null, number>;
};

/** Compute one period from two snapshots of the same warehouse. */
async function computePeriod(
  hotelId: string,
  warehouseId: string,
  openingSnapshotId: string,
  openingAt: Date,
  closingSnapshotId: string,
  closingAt: Date
): Promise<PeriodResult> {
  const [openingLines, closingLines, movements] = await Promise.all([
    prisma.stockSnapshotLine.findMany({
      where: { snapshotId: openingSnapshotId },
      select: { productId: true, quantity: true, value: true },
    }),
    prisma.stockSnapshotLine.findMany({
      where: { snapshotId: closingSnapshotId },
      select: { productId: true, quantity: true, value: true, unitCost: true },
    }),
    prisma.inventoryMovement.groupBy({
      by: ["productId", "type", "referenceType", "costCenterId"],
      where: {
        hotelId,
        warehouseId,
        createdAt: { gt: openingAt, lte: closingAt },
      },
      _sum: { quantity: true, value: true },
      _count: { _all: true, value: true },
    }),
  ]);

  const productIds = new Set<string>();
  for (const l of openingLines) productIds.add(l.productId);
  for (const l of closingLines) productIds.add(l.productId);
  for (const m of movements) productIds.add(m.productId);

  const products = await prisma.product.findMany({
    where: { id: { in: [...productIds] }, hotelId },
    select: {
      id: true,
      sku: true,
      name: true,
      unit: true,
      purchasePrice: true,
      trackLiquid: true,
      bottleContentMl: true,
      categoryId: true,
      category: { select: { name: true } },
    },
  });
  const byId = new Map<string, ProductInfo>(products.map((p) => [p.id, p]));
  const opening = new Map(openingLines.map((l) => [l.productId, l]));
  const closing = new Map(closingLines.map((l) => [l.productId, l]));

  type Acc = { qty: ConsumptionFigures; value: ConsumptionFigures };
  const acc = new Map<string, Acc>();
  const get = (id: string) => {
    let a = acc.get(id);
    if (!a) {
      a = { qty: { ...ZERO }, value: { ...ZERO } };
      acc.set(id, a);
    }
    return a;
  };

  let estimated = false;
  const byCostCenter = new Map<string | null, number>();

  for (const m of movements) {
    const p = byId.get(m.productId);
    if (!p) continue;
    const b = bucket(m.type, m.referenceType, m.costCenterId);
    if (b === "other") continue;
    const qty = Number(m._sum.quantity ?? 0);
    let value = Number(m._sum.value ?? 0);
    // Movements booked before values were stored: value them at today's price.
    const unvalued = m._count._all - m._count.value;
    if (unvalued > 0) {
      estimated = true;
      const content = bottleContent(p);
      const perUnit = Number(p.purchasePrice) / (content ? Number(content) : 1);
      const share = m._count._all > 0 ? unvalued / m._count._all : 1;
      value += qty * share * perUnit;
    }
    const a = get(m.productId);
    // Purchases add stock (positive); everything else is an outflow, kept positive.
    const sign = b === "purchases" ? 1 : -1;
    a.qty[b] += sign * qty;
    a.value[b] += sign * value;
    if (b !== "purchases") {
      byCostCenter.set(m.costCenterId, (byCostCenter.get(m.costCenterId) ?? 0) + sign * value);
    }
  }

  const lines: ConsumptionLine[] = [];
  const total = { ...ZERO };
  let revaluation = 0;

  for (const id of productIds) {
    const p = byId.get(id);
    if (!p) continue;
    const a = get(id);
    const o = opening.get(id);
    const c = closing.get(id);
    a.qty.opening = Number(o?.quantity ?? 0);
    a.qty.closing = Number(c?.quantity ?? 0);
    a.value.opening = Number(o?.value ?? 0);
    a.value.closing = Number(c?.value ?? 0);

    const q = a.qty;
    q.consumption = q.opening + q.purchases - q.closing;
    q.explained = q.sold + q.minibar + q.waste + q.withdrawn;
    q.unexplained = q.consumption - q.explained;

    const v = a.value;
    v.explained = v.sold + v.minibar + v.waste + v.withdrawn;
    // The loss nobody booked, valued at the price at the end of the period.
    const content = bottleContent(p);
    const unitCost = Number(c?.unitCost ?? p.purchasePrice);
    const perStockUnit = unitCost / (content ? Number(content) : 1);
    v.unexplained = q.unexplained * perStockUnit;
    v.consumption = v.explained + v.unexplained;
    // opening + purchases − closing = consumption + price changes of the stock.
    revaluation += v.opening + v.purchases - v.closing - v.consumption;

    // Nothing happened to this article in the period: leave it out.
    const idle =
      Math.abs(q.consumption) < 0.0005 &&
      Math.abs(q.purchases) < 0.0005 &&
      Math.abs(q.explained) < 0.0005;
    for (const k of Object.keys(total) as (keyof ConsumptionFigures)[]) total[k] += v[k];
    if (idle) continue;

    // Display in purchase units: bottles for liquids.
    const toDisplay = (n: number) => (content ? n / Number(content) : n);
    const displayQty = Object.fromEntries(
      (Object.keys(q) as (keyof ConsumptionFigures)[]).map((k) => [k, round(toDisplay(q[k]))])
    ) as ConsumptionFigures;
    const displayValue = Object.fromEntries(
      (Object.keys(v) as (keyof ConsumptionFigures)[]).map((k) => [k, round(v[k], 2)])
    ) as ConsumptionFigures;

    lines.push({
      productId: id,
      sku: p.sku,
      name: p.name,
      categoryId: p.categoryId,
      category: p.category.name,
      unit: content ? "BOTTLE" : p.unit,
      qty: displayQty,
      value: displayValue,
      unexplainedShare: share(q.unexplained, q.consumption),
      reasonCode: null,
    });
  }

  const totalRounded = Object.fromEntries(
    (Object.keys(total) as (keyof ConsumptionFigures)[]).map((k) => [k, round(total[k], 2)])
  ) as ConsumptionFigures;

  return {
    lines,
    estimated,
    byCostCenter,
    totals: {
      value: totalRounded,
      revaluation: round(revaluation, 2),
      unexplainedShare: share(total.unexplained, total.consumption),
    },
  };
}

async function previousSnapshot(hotelId: string, warehouseId: string, before: Date) {
  return prisma.stockSnapshot.findFirst({
    where: { hotelId, warehouseId, takenAt: { lt: before } },
    orderBy: { takenAt: "desc" },
    select: { id: true, takenAt: true, countId: true, count: { select: { name: true } } },
  });
}

/** Consumption report of a closed inventory count, from the count before it. */
export async function buildConsumptionReport(
  hotelId: string,
  countId: string
): Promise<ConsumptionReport> {
  const count = await prisma.inventoryCount.findFirst({
    where: { id: countId, hotelId },
    select: {
      id: true,
      name: true,
      type: true,
      status: true,
      closedAt: true,
      snapshot: { select: { id: true, takenAt: true, warehouseId: true } },
      items: { select: { productId: true, reasonCode: true, valueDiff: true, difference: true } },
    },
  });
  if (!count || count.status !== "CLOSED") return { ready: false, reason: "NOT_CLOSED" };
  const end = count.snapshot;
  if (!end) return { ready: false, reason: "NO_SNAPSHOT" };

  const start = await previousSnapshot(hotelId, end.warehouseId, end.takenAt);
  if (!start) return { ready: false, reason: "NO_OPENING" };

  const period = await computePeriod(hotelId, end.warehouseId, start.id, start.takenAt, end.id, end.takenAt);

  // The period before, for the trend of the unexplained share.
  let previous: Extract<ConsumptionReport, { ready: true }>["previous"] = null;
  const before = await previousSnapshot(hotelId, end.warehouseId, start.takenAt);
  if (before) {
    const prev = await computePeriod(hotelId, end.warehouseId, before.id, before.takenAt, start.id, start.takenAt);
    previous = {
      countId: start.countId,
      countName: start.count?.name ?? null,
      unexplainedShare: prev.totals.unexplainedShare,
      consumptionValue: prev.totals.value.consumption,
    };
  }

  // Reasons given in this count for its differences.
  const reasonByProduct = new Map<string, string>();
  const reasons = new Map<string, { code: string; count: number; value: number }>();
  for (const it of count.items) {
    if (!it.reasonCode || it.difference == null || Number(it.difference) === 0) continue;
    reasonByProduct.set(it.productId, it.reasonCode);
    const r = reasons.get(it.reasonCode) ?? { code: it.reasonCode, count: 0, value: 0 };
    r.count += 1;
    r.value = round(r.value + Number(it.valueDiff ?? 0), 2);
    reasons.set(it.reasonCode, r);
  }
  for (const l of period.lines) l.reasonCode = reasonByProduct.get(l.productId) ?? null;

  const categories = new Map<
    string,
    { categoryId: string; name: string; consumption: number; explained: number; unexplained: number }
  >();
  for (const l of period.lines) {
    const c = categories.get(l.categoryId) ?? {
      categoryId: l.categoryId,
      name: l.category,
      consumption: 0,
      explained: 0,
      unexplained: 0,
    };
    c.consumption += l.value.consumption;
    c.explained += l.value.explained;
    c.unexplained += l.value.unexplained;
    categories.set(l.categoryId, c);
  }

  const centerIds = [...period.byCostCenter.keys()].filter((id): id is string => id != null);
  const centers = centerIds.length
    ? await prisma.costCenter.findMany({ where: { id: { in: centerIds } }, select: { id: true, name: true } })
    : [];
  const centerName = new Map(centers.map((c) => [c.id, c.name]));

  return {
    ready: true,
    count: { id: count.id, name: count.name, type: count.type, closedAt: count.closedAt },
    opening: { takenAt: start.takenAt, countId: start.countId, countName: start.count?.name ?? null },
    closing: { takenAt: end.takenAt },
    days: Math.max(0, Math.round((end.takenAt.getTime() - start.takenAt.getTime()) / 86_400_000)),
    estimated: period.estimated,
    totals: period.totals,
    previous,
    byCategory: [...categories.values()]
      .map((c) => ({
        ...c,
        consumption: round(c.consumption, 2),
        explained: round(c.explained, 2),
        unexplained: round(c.unexplained, 2),
        unexplainedShare: share(c.unexplained, c.consumption),
      }))
      .sort((a, b) => b.consumption - a.consumption),
    byCostCenter: [...period.byCostCenter.entries()]
      .map(([id, value]) => ({ costCenterId: id, name: id ? (centerName.get(id) ?? null) : null, value: round(value, 2) }))
      .filter((c) => Math.abs(c.value) >= 0.005)
      .sort((a, b) => b.value - a.value),
    reasons: [...reasons.values()].sort((a, b) => a.value - b.value),
    lines: period.lines.sort((a, b) => b.value.unexplained - a.value.unexplained),
  };
}

/** Short summary per closed count for the variance overview. */
export async function listCountConsumption(hotelId: string, limit = 24) {
  const counts = await prisma.inventoryCount.findMany({
    where: { hotelId, status: "CLOSED", snapshot: { isNot: null } },
    orderBy: { closedAt: "desc" },
    take: limit,
    select: {
      id: true,
      name: true,
      type: true,
      closedAt: true,
      snapshot: { select: { id: true, takenAt: true, warehouseId: true, totalValue: true } },
    },
  });
  const rows = [];
  for (const c of counts) {
    const end = c.snapshot!;
    const start = await previousSnapshot(hotelId, end.warehouseId, end.takenAt);
    if (!start) {
      rows.push({
        id: c.id,
        name: c.name,
        type: c.type,
        closedAt: c.closedAt,
        stockValue: Number(end.totalValue),
        ready: false as const,
      });
      continue;
    }
    const p = await computePeriod(hotelId, end.warehouseId, start.id, start.takenAt, end.id, end.takenAt);
    rows.push({
      id: c.id,
      name: c.name,
      type: c.type,
      closedAt: c.closedAt,
      stockValue: Number(end.totalValue),
      ready: true as const,
      from: start.takenAt,
      days: Math.max(0, Math.round((end.takenAt.getTime() - start.takenAt.getTime()) / 86_400_000)),
      consumption: p.totals.value.consumption,
      explained: p.totals.value.explained,
      unexplained: p.totals.value.unexplained,
      unexplainedShare: p.totals.unexplainedShare,
      estimated: p.estimated,
    });
  }
  return rows;
}
