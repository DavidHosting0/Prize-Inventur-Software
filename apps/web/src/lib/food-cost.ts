import { Prisma } from "@prisma/client";
import { prisma } from "./db";
import { bottleContent } from "./liquid-stock";

/**
 * Food and beverage cost per cost center for one month:
 *   cost of goods (booked consumption, valued) ÷ net revenue (without VAT).
 * Sales cost is the theoretical cost of what was sold (recipes with their
 * ingredients). Waste and withdrawals are added for the booked cost; count
 * differences of the month give the actual cost of the hotel.
 */

export type FoodCostRow = {
  costCenterId: string | null;
  name: string | null;
  revenue: number;
  sold: number;
  minibar: number;
  waste: number;
  withdrawn: number;
  /** sold + minibar + waste + withdrawn */
  total: number;
  /** (sold + minibar) ÷ revenue */
  salesShare: number | null;
  /** total ÷ revenue */
  totalShare: number | null;
  /** Target share (0.28 = 28 %), from the cost center. */
  target: number | null;
};

function r2(n: number) {
  return Math.round(n * 100) / 100;
}

function share(part: number, whole: number) {
  return whole > 0.005 ? part / whole : null;
}

export function monthRange(month: string) {
  const [y, m] = month.split("-").map(Number);
  const from = new Date(y!, m! - 1, 1);
  const to = new Date(y!, m!, 1);
  return { from, to };
}

export function monthKey(d: Date) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
}

type CenterAcc = Omit<FoodCostRow, "salesShare" | "totalShare" | "total" | "target">;

async function computeMonth(hotelId: string, from: Date, to: Date) {
  const [revenueRows, minibarRows, movements, centers] = await Promise.all([
    // Net revenue per cost center, resolved like the stock movements of the sale:
    // the till's cost center, else the article group's.
    prisma.$queryRaw<{ cc: string | null; net: Prisma.Decimal | null }[]>`
      SELECT COALESCE(cr."costCenterId", pc."costCenterId") AS cc,
             SUM(si."lineTotal" / (1 + si."vatRate" / 100)
                 * CASE WHEN s.subtotal > 0 THEN s.total / s.subtotal ELSE 0 END) AS net
      FROM "SaleItem" si
      JOIN "Sale" s ON s.id = si."saleId"
      LEFT JOIN "CashRegister" cr ON cr.id = s."cashRegisterId"
      LEFT JOIN "Product" p ON p.id = si."productId"
      LEFT JOIN "ProductCategory" pc ON pc.id = p."categoryId"
      WHERE s."hotelId" = ${hotelId} AND s.status = 'PAID'
        AND s."paidAt" >= ${from} AND s."paidAt" < ${to}
      GROUP BY 1`,
    // Minibar is charged to the room at the article's sale price.
    prisma.$queryRaw<{ net: Prisma.Decimal | null }[]>`
      SELECT SUM(mr.quantity * p."salePrice" / (1 + p."vatRate" / 100)) AS net
      FROM "MinibarRecord" mr
      JOIN "Product" p ON p.id = mr."productId"
      WHERE mr."hotelId" = ${hotelId} AND mr."createdAt" >= ${from} AND mr."createdAt" < ${to}`,
    prisma.inventoryMovement.groupBy({
      by: ["costCenterId", "type", "referenceType", "productId"],
      where: { hotelId, createdAt: { gte: from, lt: to } },
      _sum: { quantity: true, value: true },
      _count: { _all: true, value: true },
    }),
    prisma.costCenter.findMany({
      where: { hotelId },
      select: { id: true, name: true, code: true, sortOrder: true, targetCostPercent: true },
    }),
  ]);

  const productIds = [...new Set(movements.map((m) => m.productId))];
  const products = await prisma.product.findMany({
    where: { id: { in: productIds } },
    select: {
      id: true,
      name: true,
      sku: true,
      unit: true,
      purchasePrice: true,
      trackLiquid: true,
      bottleContentMl: true,
      category: { select: { id: true, name: true } },
    },
  });
  const byId = new Map(products.map((p) => [p.id, p]));

  const acc = new Map<string | null, CenterAcc>();
  const center = (id: string | null) => {
    let a = acc.get(id);
    if (!a) {
      a = { costCenterId: id, name: null, revenue: 0, sold: 0, minibar: 0, waste: 0, withdrawn: 0 };
      acc.set(id, a);
    }
    return a;
  };

  for (const r of revenueRows) center(r.cc).revenue += Number(r.net ?? 0);
  const minibarCenter = centers.find((c) => c.code.toUpperCase() === "MINIBAR");
  const minibarRevenue = Number(minibarRows[0]?.net ?? 0);
  if (minibarRevenue > 0) center(minibarCenter?.id ?? null).revenue += minibarRevenue;

  let estimated = false;
  let unexplained = 0;
  const byCategory = new Map<string, { id: string; name: string; value: number }>();
  const top = new Map<string, { productId: string; name: string; sku: string; unit: string; qty: number; value: number }>();

  for (const m of movements) {
    const p = byId.get(m.productId);
    if (!p) continue;
    const qty = Number(m._sum.quantity ?? 0);
    let value = Number(m._sum.value ?? 0);
    const unvalued = m._count._all - m._count.value;
    const content = bottleContent(p);
    if (unvalued > 0) {
      estimated = true;
      const perUnit = Number(p.purchasePrice) / (content ? Number(content) : 1);
      value += qty * (unvalued / m._count._all) * perUnit;
    }
    const cost = -value; // outflows are negative movements
    let bucket: "sold" | "minibar" | "waste" | "withdrawn" | null = null;
    if (m.type === "SALE" && m.referenceType === "MinibarRecord") bucket = "minibar";
    else if (m.type === "SALE" || m.type === "RETURN") bucket = "sold";
    else if (m.type === "WASTE") bucket = "waste";
    else if (m.type === "MANUAL_ADJUSTMENT" && m.costCenterId) bucket = "withdrawn";
    else if (m.type === "INVENTORY_ADJUSTMENT" || m.type === "MANUAL_ADJUSTMENT") {
      unexplained += cost;
      continue;
    }
    if (!bucket) continue;
    center(m.costCenterId)[bucket] += cost;

    const c = byCategory.get(p.category.id) ?? { id: p.category.id, name: p.category.name, value: 0 };
    c.value += cost;
    byCategory.set(p.category.id, c);
    if (bucket === "sold") {
      const t = top.get(p.id) ?? { productId: p.id, name: p.name, sku: p.sku, unit: content ? "BOTTLE" : p.unit, qty: 0, value: 0 };
      t.qty += -qty / (content ? Number(content) : 1);
      t.value += cost;
      top.set(p.id, t);
    }
  }

  const centerInfo = new Map(centers.map((c) => [c.id, c]));
  const targetOf = (id: string | null) => {
    const v = id ? centerInfo.get(id)?.targetCostPercent : null;
    return v == null ? null : Number(v) / 100;
  };
  const rows: FoodCostRow[] = [...acc.values()]
    .map((a) => {
      const revenue = r2(a.revenue);
      const sold = r2(a.sold);
      const minibar = r2(a.minibar);
      const total = r2(a.sold + a.minibar + a.waste + a.withdrawn);
      return {
        ...a,
        name: a.costCenterId ? (centerInfo.get(a.costCenterId)?.name ?? null) : null,
        target: targetOf(a.costCenterId),
        revenue,
        sold,
        minibar,
        waste: r2(a.waste),
        withdrawn: r2(a.withdrawn),
        total,
        // Shares from the rounded amounts, so the percentage matches the figures shown next to it.
        salesShare: share(sold + minibar, revenue),
        totalShare: share(total, revenue),
      };
    })
    .filter((r) => Math.abs(r.revenue) >= 0.005 || Math.abs(r.total) >= 0.005)
    .sort((a, b) => {
      const sa = a.costCenterId ? (centerInfo.get(a.costCenterId)?.sortOrder ?? 99) : 1000;
      const sb = b.costCenterId ? (centerInfo.get(b.costCenterId)?.sortOrder ?? 99) : 1000;
      return sa - sb;
    });

  const sum = (k: keyof Pick<FoodCostRow, "revenue" | "sold" | "minibar" | "waste" | "withdrawn" | "total">) =>
    r2(rows.reduce((s, r) => s + r[k], 0));
  const revenue = sum("revenue");
  const total = sum("total");
  const sold = sum("sold");
  const minibar = sum("minibar");

  const withTarget = rows.filter((r) => r.target != null && r.revenue > 0);
  const targetRevenue = withTarget.reduce((s, r) => s + r.revenue, 0);
  const target =
    targetRevenue > 0 ? withTarget.reduce((s, r) => s + r.revenue * r.target!, 0) / targetRevenue : null;

  return {
    estimated,
    rows,
    totals: {
      revenue,
      sold,
      minibar,
      waste: sum("waste"),
      withdrawn: sum("withdrawn"),
      total,
      unexplained: r2(unexplained),
      salesShare: share(sold + minibar, revenue),
      totalShare: share(total, revenue),
      /** Including the month's count differences and corrections. */
      actualShare: share(total + unexplained, revenue),
      /** Revenue-weighted target of the cost centers that have one. */
      target,
    },
    byCategory: [...byCategory.values()]
      .map((c) => ({ ...c, value: r2(c.value) }))
      .filter((c) => Math.abs(c.value) >= 0.005)
      .sort((a, b) => b.value - a.value),
    top: [...top.values()]
      .map((t) => ({ ...t, qty: Math.round(t.qty * 100) / 100, value: r2(t.value) }))
      .sort((a, b) => b.value - a.value)
      .slice(0, 10),
  };
}

export async function loadFoodCost(hotelId: string, month: string) {
  const { from, to } = monthRange(month);
  const current = await computeMonth(hotelId, from, to);

  // Six months up to the chosen one, for the trend.
  const trend = [];
  for (let i = 5; i >= 0; i--) {
    const d = new Date(from.getFullYear(), from.getMonth() - i, 1);
    const key = monthKey(d);
    const m = i === 0 ? current : await computeMonth(hotelId, d, new Date(d.getFullYear(), d.getMonth() + 1, 1));
    trend.push({
      month: key,
      revenue: m.totals.revenue,
      cost: m.totals.total,
      salesShare: m.totals.salesShare,
      totalShare: m.totals.totalShare,
    });
  }

  return { month, from, to, ...current, trend };
}
