import { prisma } from "./db";
import { bottleContent } from "./liquid-stock";

/** Days of consumption the average daily use is taken from. */
export const USAGE_DAYS = 28;
/** Days an order should last beyond the delivery (order rhythm). */
export const REVIEW_DAYS = 7;

export type ReorderUrgency = "OUT" | "BELOW_MIN" | "REORDER";

export type ReorderLine = {
  productId: string;
  sku: string;
  name: string;
  category: string;
  /** Purchase unit: BOTTLE for liquids, else the article unit. */
  unit: string;
  /** All quantities in purchase units. */
  stock: number;
  minStock: number;
  optimalStock: number;
  maxStock: number;
  onOrder: number;
  inDraft: number;
  dailyUse: number;
  reorderPoint: number;
  target: number;
  suggestedQty: number;
  daysOfCover: number | null;
  urgency: ReorderUrgency;
  unitPrice: number;
  lineValue: number;
};

export type ReorderGroup = {
  supplierId: string | null;
  name: string | null;
  leadTimeDays: number;
  minOrderValue: number | null;
  lines: ReorderLine[];
  total: number;
};

const COUNTED_UNITS = new Set(["PIECE", "BOTTLE", "CARTON", "PACK"]);

/** Order quantities: whole pieces, tenths of kg / l, whole g / ml. */
export function roundOrderQty(qty: number, unit: string) {
  if (qty <= 0) return 0;
  if (COUNTED_UNITS.has(unit) || unit === "G" || unit === "ML") return Math.ceil(qty - 1e-9);
  return Math.ceil(qty * 10 - 1e-9) / 10;
}

/**
 * Pure part of the suggestion, in purchase units:
 * reorder point = min stock + use during the delivery time,
 * target = the larger of optimal stock and min + use until the next order arrives.
 */
export function suggestQty(input: {
  stock: number;
  onOrder: number;
  minStock: number;
  optimalStock: number;
  maxStock: number;
  dailyUse: number;
  leadTimeDays: number;
  unit: string;
}) {
  const { stock, onOrder, minStock, optimalStock, maxStock, dailyUse, leadTimeDays, unit } = input;
  const reorderPoint = minStock + dailyUse * leadTimeDays;
  const target = Math.max(optimalStock, minStock + dailyUse * (leadTimeDays + REVIEW_DAYS));
  const available = stock + onOrder;
  let qty = 0;
  if (reorderPoint > 0 && available <= reorderPoint + 1e-9) {
    qty = target - available;
    if (maxStock > 0) qty = Math.min(qty, maxStock - available);
  }
  return {
    reorderPoint,
    target,
    qty: roundOrderQty(Math.max(qty, 0), unit),
  };
}

export async function loadReorderPlan(hotelId: string) {
  const since = new Date(Date.now() - USAGE_DAYS * 86_400_000);
  const [products, usage, openItems] = await Promise.all([
    prisma.product.findMany({
      where: { hotelId, isActive: true },
      select: {
        id: true,
        sku: true,
        name: true,
        unit: true,
        trackLiquid: true,
        bottleContentMl: true,
        purchasePrice: true,
        minStock: true,
        optimalStock: true,
        maxStock: true,
        category: { select: { name: true } },
        supplier: { select: { id: true, name: true, leadTimeDays: true, minOrderValue: true, isActive: true } },
        stockLevels: { where: { warehouse: { isActive: true } }, select: { quantity: true } },
      },
    }),
    // Outflows that are real use: sales (net of refunds), minibar, waste, withdrawals.
    prisma.inventoryMovement.groupBy({
      by: ["productId"],
      where: {
        hotelId,
        createdAt: { gte: since },
        OR: [
          { type: { in: ["SALE", "RETURN", "WASTE"] } },
          { type: "MANUAL_ADJUSTMENT", costCenterId: { not: null } },
        ],
      },
      _sum: { quantity: true },
    }),
    prisma.purchaseOrderItem.findMany({
      where: { purchaseOrder: { hotelId, status: { in: ["DRAFT", "ORDERED"] } } },
      select: { productId: true, quantityOrdered: true, purchaseOrder: { select: { status: true } } },
    }),
  ]);

  const usedById = new Map(usage.map((u) => [u.productId, -Number(u._sum.quantity ?? 0)]));
  const ordered = new Map<string, { onOrder: number; inDraft: number }>();
  for (const i of openItems) {
    const o = ordered.get(i.productId) ?? { onOrder: 0, inDraft: 0 };
    if (i.purchaseOrder.status === "ORDERED") o.onOrder += Number(i.quantityOrdered);
    else o.inDraft += Number(i.quantityOrdered);
    ordered.set(i.productId, o);
  }

  const groups = new Map<string | null, ReorderGroup>();
  let watched = 0;

  for (const p of products) {
    const content = bottleContent(p);
    // Stock, min/opt/max and movements are in stock units (ml for liquids);
    // orders are in purchase units (bottles).
    const per = content ? Number(content) : 1;
    const unit = content ? "BOTTLE" : p.unit;
    const stock = p.stockLevels.reduce((s, l) => s + Number(l.quantity), 0) / per;
    const minStock = Number(p.minStock) / per;
    const optimalStock = Number(p.optimalStock) / per;
    const maxStock = Number(p.maxStock) / per;
    const dailyUse = Math.max(0, (usedById.get(p.id) ?? 0) / per / USAGE_DAYS);
    if (minStock <= 0 && optimalStock <= 0 && dailyUse <= 0) continue;
    watched++;

    const o = ordered.get(p.id) ?? { onOrder: 0, inDraft: 0 };
    const supplier = p.supplier?.isActive ? p.supplier : null;
    const leadTimeDays = supplier?.leadTimeDays ?? 2;
    const s = suggestQty({
      stock,
      onOrder: o.onOrder + o.inDraft,
      minStock,
      optimalStock,
      maxStock,
      dailyUse,
      leadTimeDays,
      unit,
    });
    if (s.qty <= 0) continue;

    const urgency: ReorderUrgency = stock <= 0 ? "OUT" : stock < minStock ? "BELOW_MIN" : "REORDER";
    const unitPrice = Number(p.purchasePrice);
    const r3 = (n: number) => Math.round(n * 1000) / 1000;
    const line: ReorderLine = {
      productId: p.id,
      sku: p.sku,
      name: p.name,
      category: p.category.name,
      unit,
      stock: r3(stock),
      minStock: r3(minStock),
      optimalStock: r3(optimalStock),
      maxStock: r3(maxStock),
      onOrder: r3(o.onOrder),
      inDraft: r3(o.inDraft),
      dailyUse: r3(dailyUse),
      reorderPoint: r3(s.reorderPoint),
      target: r3(s.target),
      suggestedQty: s.qty,
      daysOfCover: dailyUse > 0 ? Math.max(0, Math.round((stock / dailyUse) * 10) / 10) : null,
      urgency,
      unitPrice,
      lineValue: Math.round(s.qty * unitPrice * 100) / 100,
    };

    const key = supplier?.id ?? null;
    const g =
      groups.get(key) ??
      ({
        supplierId: key,
        name: supplier?.name ?? null,
        leadTimeDays,
        minOrderValue: supplier?.minOrderValue == null ? null : Number(supplier.minOrderValue),
        lines: [],
        total: 0,
      } satisfies ReorderGroup);
    g.lines.push(line);
    g.total = Math.round((g.total + line.lineValue) * 100) / 100;
    groups.set(key, g);
  }

  const rank: Record<ReorderUrgency, number> = { OUT: 0, BELOW_MIN: 1, REORDER: 2 };
  const list = [...groups.values()];
  for (const g of list) {
    g.lines.sort((a, b) => rank[a.urgency] - rank[b.urgency] || (a.daysOfCover ?? 999) - (b.daysOfCover ?? 999));
  }
  // Suppliers first (most urgent first), articles without a supplier last.
  list.sort((a, b) => {
    if (!a.supplierId !== !b.supplierId) return a.supplierId ? -1 : 1;
    return rank[a.lines[0]!.urgency] - rank[b.lines[0]!.urgency] || b.total - a.total;
  });

  const lines = list.flatMap((g) => g.lines);
  return {
    usageDays: USAGE_DAYS,
    reviewDays: REVIEW_DAYS,
    watched,
    groups: list,
    counts: {
      lines: lines.length,
      out: lines.filter((l) => l.urgency === "OUT").length,
      belowMin: lines.filter((l) => l.urgency === "BELOW_MIN").length,
      value: Math.round(lines.reduce((s, l) => s + l.lineValue, 0) * 100) / 100,
    },
  };
}
