import { NextResponse } from "next/server";
import {
  assertPermission,
  getSessionUser,
  isNextResponse,
  jsonError,
} from "@/lib/api";
import { requireHotelContext } from "@/lib/tenant";
import { prisma } from "@/lib/db";
import { displayQty } from "@/lib/stock-display";

const round3 = (n: number) => Math.round(n * 1000) / 1000;
import {
  format,
  startOfDay,
  startOfWeek,
  startOfMonth,
  subDays,
  subMonths,
  subWeeks,
} from "date-fns";
import { Prisma } from "@prisma/client";
import { stockValueSql } from "@/lib/liquid-stock";

type DashRow = {
  revenue_today: Prisma.Decimal | number | null;
  sales_today: bigint | number;
  revenue_week: Prisma.Decimal | number | null;
  revenue_month: Prisma.Decimal | number | null;
  stock_value: Prisma.Decimal | number | null;
  critical: bigint | number;
  below_min: bigint | number;
  open_counts: bigint | number;
  open_receipts: bigint | number;
  open_orders: bigint | number;
  food_waste: Prisma.Decimal | number | null;
};

type Num = Prisma.Decimal | number | null;

/** Key for "no cost centre" in maps and in the response. */
const NONE = "none";
const WEEKS = 12;

const round2 = (n: number) => Math.round(n * 100) / 100;
/** Local calendar day, so week keys are the Monday as people see it. */
const dayKey = (d: Date) => format(d, "yyyy-MM-dd");

export async function GET() {
  try {
    const user = await getSessionUser();
    if (!user) return jsonError("Unauthorized", 401);
    assertPermission(user, "dashboard.view");
    const { hotelId } = await requireHotelContext(user);

    const now = new Date();
    const today = startOfDay(now);
    const week = startOfWeek(now, { weekStartsOn: 1 });
    const month = startOfMonth(now);
    const seriesFrom = startOfDay(subDays(now, 13));
    const weeksFrom = subWeeks(week, WEEKS - 1);
    const prevMonth = subMonths(month, 1);
    const prevMonthSameDay = subMonths(now, 1);
    const usageFrom = prevMonth < weeksFrom ? prevMonth : weeksFrom;

    /*
     * Cost of goods used ("Wareneinsatz"): sales, waste and withdrawals booked
     * to a cost centre. Count differences have no cost centre and are not use.
     * Movement values are signed, so outgoing stock is negative.
     */
    const usageWhere = Prisma.sql`
      m."hotelId" = ${hotelId}
      AND m.quantity < 0
      AND m.value IS NOT NULL
      AND (m.type IN ('SALE', 'WASTE') OR m."costCenterId" IS NOT NULL)
    `;

    const [
      kpiRows,
      criticalProducts,
      seriesRows,
      topProducts,
      recentMovements,
      alerts,
      usageWeekRows,
      usageMonthRows,
      revenueRows,
      costCenters,
      openCount,
    ] = await Promise.all([
      prisma.$queryRaw<DashRow[]>`
        SELECT
          (
            SELECT COALESCE(SUM(s.total), 0) FROM "Sale" s
            WHERE s."hotelId" = ${hotelId} AND s.status = 'PAID' AND s."paidAt" >= ${today}
          ) AS revenue_today,
          (
            SELECT COUNT(*)::int FROM "Sale" s
            WHERE s."hotelId" = ${hotelId} AND s.status = 'PAID' AND s."paidAt" >= ${today}
          ) AS sales_today,
          (
            SELECT COALESCE(SUM(s.total), 0) FROM "Sale" s
            WHERE s."hotelId" = ${hotelId} AND s.status = 'PAID' AND s."paidAt" >= ${week}
          ) AS revenue_week,
          (
            SELECT COALESCE(SUM(s.total), 0) FROM "Sale" s
            WHERE s."hotelId" = ${hotelId} AND s.status = 'PAID' AND s."paidAt" >= ${month}
          ) AS revenue_month,
          (
            SELECT COALESCE(SUM(${Prisma.raw(stockValueSql("sl.quantity", "p"))}), 0)
            FROM "StockLevel" sl
            INNER JOIN "Product" p ON p.id = sl."productId"
            INNER JOIN "Warehouse" w ON w.id = sl."warehouseId"
            WHERE w."hotelId" = ${hotelId}
          ) AS stock_value,
          (
            SELECT COUNT(*)::int
            FROM "StockLevel" sl
            INNER JOIN "Product" p ON p.id = sl."productId"
            INNER JOIN "Warehouse" w ON w.id = sl."warehouseId"
            WHERE w."hotelId" = ${hotelId}
              AND p."minStock" > 0 AND sl.quantity <= p."minStock" * 0.5
          ) AS critical,
          (
            SELECT COUNT(*)::int
            FROM "StockLevel" sl
            INNER JOIN "Product" p ON p.id = sl."productId"
            INNER JOIN "Warehouse" w ON w.id = sl."warehouseId"
            WHERE w."hotelId" = ${hotelId}
              AND p."minStock" > 0
              AND sl.quantity < p."minStock"
              AND sl.quantity > p."minStock" * 0.5
          ) AS below_min,
          (
            SELECT COUNT(*)::int FROM "InventoryCount" ic
            WHERE ic."hotelId" = ${hotelId}
              AND ic.status IN ('IN_PROGRESS', 'REVIEW', 'DRAFT')
          ) AS open_counts,
          (
            SELECT COUNT(*)::int FROM "GoodsReceipt" gr
            WHERE gr."hotelId" = ${hotelId} AND gr.status = 'DRAFT'
          ) AS open_receipts,
          (
            SELECT COUNT(*)::int FROM "PurchaseOrder" po
            WHERE po."hotelId" = ${hotelId}
              AND po.status IN ('DRAFT', 'ORDERED', 'PARTIAL')
          ) AS open_orders,
          (
            SELECT COALESCE(SUM(w."costValue"), 0) FROM "Waste" w
            WHERE w."hotelId" = ${hotelId} AND w."createdAt" >= ${today}
          ) AS food_waste
      `,
      prisma.$queryRaw<
        Array<{
          id: string;
          name: string;
          qty: Prisma.Decimal | number;
          min: Prisma.Decimal | number;
          unit: string;
          trackLiquid: boolean;
          bottleContentMl: Prisma.Decimal | null;
        }>
      >`
        SELECT
          p.id,
          p.name,
          sl.quantity AS qty,
          p."minStock" AS min,
          p.unit::text AS unit,
          p."trackLiquid" AS "trackLiquid",
          p."bottleContentMl" AS "bottleContentMl"
        FROM "StockLevel" sl
        INNER JOIN "Product" p ON p.id = sl."productId"
        INNER JOIN "Warehouse" w ON w.id = sl."warehouseId"
        WHERE w."hotelId" = ${hotelId}
          AND p."minStock" > 0
          AND sl.quantity < p."minStock"
        ORDER BY (sl.quantity / NULLIF(p."minStock", 0)) ASC
        LIMIT 10
      `,
      prisma.$queryRaw<Array<{ day: Date; amount: Num }>>`
        SELECT date_trunc('day', s."paidAt") AS day,
               COALESCE(SUM(s.total), 0) AS amount
        FROM "Sale" s
        WHERE s."hotelId" = ${hotelId}
          AND s.status = 'PAID'
          AND s."paidAt" >= ${seriesFrom}
        GROUP BY 1
        ORDER BY 1
      `,
      prisma.saleItem.groupBy({
        by: ["productId", "nameSnapshot"],
        where: {
          sale: { hotelId: hotelId, status: "PAID", paidAt: { gte: week } },
        },
        _sum: { quantity: true, lineTotal: true },
        orderBy: { _sum: { lineTotal: "desc" } },
        take: 5,
      }),
      prisma.inventoryMovement.findMany({
        where: { hotelId: hotelId },
        select: {
          id: true,
          type: true,
          quantity: true,
          reason: true,
          createdAt: true,
          value: true,
          product: { select: { name: true, unit: true, trackLiquid: true, bottleContentMl: true } },
          costCenter: { select: { name: true } },
          user: { select: { name: true } },
        },
        orderBy: { createdAt: "desc" },
        take: 8,
      }),
      prisma.notification.findMany({
        where: { hotelId: hotelId, isRead: false },
        select: { id: true, title: true, body: true },
        orderBy: { createdAt: "desc" },
        take: 10,
      }),
      prisma.$queryRaw<Array<{ wk: Date; cc: string | null; v: Num }>>`
        SELECT date_trunc('week', m."createdAt") AS wk,
               m."costCenterId" AS cc,
               -SUM(m.value) AS v
        FROM "InventoryMovement" m
        WHERE ${usageWhere} AND m."createdAt" >= ${weeksFrom}
        GROUP BY 1, 2
      `,
      prisma.$queryRaw<Array<{ cc: string | null; v: Num; cur: boolean }>>`
        SELECT m."costCenterId" AS cc,
               -SUM(m.value) AS v,
               (m."createdAt" >= ${month}) AS cur
        FROM "InventoryMovement" m
        WHERE ${usageWhere}
          AND m."createdAt" >= ${prevMonth}
          AND (m."createdAt" >= ${month} OR m."createdAt" < ${prevMonthSameDay})
        GROUP BY 1, 3
      `,
      // Net revenue (without VAT) per week and per cost centre of the till.
      prisma.$queryRaw<Array<{ wk: Date; cc: string | null; net: Num; cur: boolean }>>`
        SELECT date_trunc('week', s."paidAt") AS wk,
               cr."costCenterId" AS cc,
               SUM(s.total - s."taxAmount") AS net,
               (s."paidAt" >= ${month}) AS cur
        FROM "Sale" s
        LEFT JOIN "CashRegister" cr ON cr.id = s."cashRegisterId"
        WHERE s."hotelId" = ${hotelId}
          AND s.status = 'PAID'
          AND s."paidAt" >= ${usageFrom}
        GROUP BY 1, 2, 4
      `,
      prisma.costCenter.findMany({
        where: { hotelId },
        select: { id: true, name: true, isActive: true, sortOrder: true },
        orderBy: [{ sortOrder: "asc" }, { name: "asc" }],
      }),
      prisma.inventoryCount.findFirst({
        where: { hotelId, status: { in: ["IN_PROGRESS", "REVIEW"] } },
        select: { id: true },
        orderBy: { createdAt: "desc" },
      }),
    ]);

    const k = kpiRows[0];
    const byDay = new Map<string, number>();
    for (let i = 13; i >= 0; i--) {
      byDay.set(dayKey(startOfDay(subDays(now, i))), 0);
    }
    for (const row of seriesRows) {
      const key = dayKey(startOfDay(new Date(row.day)));
      if (byDay.has(key)) byDay.set(key, Number(row.amount ?? 0));
    }

    // Weekly buckets keyed by the Monday of the week.
    const weekKeys = Array.from({ length: WEEKS }, (_, i) =>
      dayKey(subWeeks(week, WEEKS - 1 - i))
    );
    const weekOf = (d: Date) => dayKey(startOfWeek(new Date(d), { weekStartsOn: 1 }));
    const ccKey = (id: string | null) => id ?? NONE;
    const add = (m: Map<string, number>, key: string, v: number) =>
      m.set(key, (m.get(key) ?? 0) + v);

    const usageWeeks = new Map(weekKeys.map((w) => [w, new Map<string, number>()]));
    for (const row of usageWeekRows) {
      const bucket = usageWeeks.get(weekOf(row.wk));
      if (bucket) add(bucket, ccKey(row.cc), Number(row.v ?? 0));
    }

    let usageMonth = 0;
    let usagePrev = 0;
    const usageByCc = new Map<string, number>();
    for (const row of usageMonthRows) {
      const v = Number(row.v ?? 0);
      if (row.cur) {
        usageMonth += v;
        add(usageByCc, ccKey(row.cc), v);
      } else {
        usagePrev += v;
      }
    }

    let revenueMonthNet = 0;
    const revenueByCc = new Map<string, number>();
    const revenueWeeks = new Map(weekKeys.map((w) => [w, 0]));
    for (const row of revenueRows) {
      const v = Number(row.net ?? 0);
      const w = weekOf(row.wk);
      if (revenueWeeks.has(w)) add(revenueWeeks, w, v);
      if (row.cur) {
        revenueMonthNet += v;
        add(revenueByCc, ccKey(row.cc), v);
      }
    }

    const ccIds = new Set<string>([
      ...costCenters.filter((c) => c.isActive).map((c) => c.id),
      ...usageByCc.keys(),
      ...revenueByCc.keys(),
      ...[...usageWeeks.values()].flatMap((m) => [...m.keys()]),
    ]);
    const ccName = new Map(costCenters.map((c) => [c.id, c.name]));

    return NextResponse.json({
      currency: user.currency,
      locale: user.hotelLocale,
      kpis: {
        revenueToday: Number(k?.revenue_today ?? 0),
        revenueWeek: Number(k?.revenue_week ?? 0),
        revenueMonth: Number(k?.revenue_month ?? 0),
        salesCount: Number(k?.sales_today ?? 0),
        stockValue: Number(k?.stock_value ?? 0),
        criticalItems: Number(k?.critical ?? 0),
        belowMin: Number(k?.below_min ?? 0),
        openInventoryCounts: Number(k?.open_counts ?? 0),
        openOrders: Number(k?.open_orders ?? 0),
        openReceipts: Number(k?.open_receipts ?? 0),
        foodWaste: Number(k?.food_waste ?? 0),
      },
      revenueSeries: [...byDay.entries()].map(([date, amount]) => ({
        date,
        amount,
      })),
      topProducts: topProducts.map((p) => ({
        productId: p.productId,
        name: p.nameSnapshot,
        qty: Number(p._sum.quantity ?? 0),
        revenue: Number(p._sum.lineTotal ?? 0),
      })),
      // Liquids are booked in ml; the dashboard shows them in bottles like the stock page.
      recentMovements: recentMovements.map(({ product, ...m }) => {
        const shown = displayQty(Number(m.quantity), {
          unit: product.unit,
          trackLiquid: product.trackLiquid,
          bottleContentMl: product.bottleContentMl?.toString() ?? null,
        });
        return {
          ...m,
          quantity: String(round3(shown.amount)),
          value: m.value == null ? null : Number(m.value),
          product: { name: product.name, unit: shown.unit },
        };
      }),
      alerts,
      criticalProducts: criticalProducts.map((p) => {
        const liquid = {
          unit: p.unit,
          trackLiquid: p.trackLiquid,
          bottleContentMl: p.bottleContentMl?.toString() ?? null,
        };
        const qty = displayQty(Number(p.qty), liquid);
        return {
          id: p.id,
          name: p.name,
          qty: round3(qty.amount),
          min: round3(displayQty(Number(p.min), liquid).amount),
          unit: qty.unit,
        };
      }),
      usage: {
        month: round2(usageMonth),
        previousMonthToDate: round2(usagePrev),
        revenueMonthNet: round2(revenueMonthNet),
        costCenters: [...ccIds].map((id) => ({
          id,
          name: id === NONE ? null : (ccName.get(id) ?? null),
          usage: round2(usageByCc.get(id) ?? 0),
          revenue: round2(revenueByCc.get(id) ?? 0),
        })),
        weeks: weekKeys.map((w) => ({
          week: w,
          byCostCenter: Object.fromEntries(
            [...(usageWeeks.get(w) ?? new Map<string, number>()).entries()].map(
              ([id, v]) => [id, round2(v)]
            )
          ),
          revenue: round2(revenueWeeks.get(w) ?? 0),
        })),
      },
      openCountId: openCount?.id ?? null,
    });
  } catch (e) {
    if (isNextResponse(e)) return e;
    console.error(e);
    return jsonError("Server error", 500);
  }
}
