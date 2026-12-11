import { NextResponse } from "next/server";
import {
  assertPermission,
  getSessionUser,
  isNextResponse,
  jsonError,
} from "@/lib/api";
import { getAccessibleHotelIds, requireGroupAccount } from "@/lib/tenant";
import { prisma } from "@/lib/db";
import { stockUnitsValue } from "@/lib/liquid-stock";
import { startOfDay, startOfMonth, startOfWeek, subDays, subWeeks } from "date-fns";
import { Prisma } from "@prisma/client";

type Num = Prisma.Decimal | number | null;
const USAGE_WEEKS = 8;

export async function GET() {
  try {
    const user = await getSessionUser();
    if (!user) return jsonError("Unauthorized", 401);
    requireGroupAccount(user);
    assertPermission(user, "dashboard.view");

    const hotelIds = await getAccessibleHotelIds(user);
    if (hotelIds.length === 0) {
      return NextResponse.json({
        hotels: 0,
        totals: {
          revenueToday: 0,
          revenueWeek: 0,
          revenueMonth: 0,
          salesToday: 0,
          stockValue: 0,
          openOrders: 0,
          wasteMonth: 0,
          criticalStock: 0,
        },
        byHotel: [],
        revenueSeries: [],
        topHotels: [],
        criticalProducts: [],
        usage: { month: 0, revenueMonthNet: 0, weeks: [] },
        counts: { running: 0, review: 0, closedThisMonth: 0, valueDiffLast: 0, countedValueLast: 0 },
        differences: [],
      });
    }

    const now = new Date();
    const today = startOfDay(now);
    const week = startOfWeek(now, { weekStartsOn: 1 });
    const month = startOfMonth(now);
    const seriesStart = startOfDay(subDays(now, 13));

    const hotels = await prisma.hotel.findMany({
      where: { id: { in: hotelIds } },
      select: {
        id: true,
        name: true,
        slug: true,
        city: true,
        currency: true,
        imageUrl: true,
      },
      orderBy: { name: "asc" },
    });

    const paid = { status: "PAID" as const, hotelId: { in: hotelIds } };

    const [
      todayAgg,
      weekAgg,
      monthAgg,
      stockLevels,
      openOrders,
      wasteAgg,
      seriesSales,
    ] = await Promise.all([
      prisma.sale.aggregate({
        where: { ...paid, paidAt: { gte: today } },
        _sum: { total: true },
        _count: true,
      }),
      prisma.sale.aggregate({
        where: { ...paid, paidAt: { gte: week } },
        _sum: { total: true },
        _count: true,
      }),
      prisma.sale.aggregate({
        where: { ...paid, paidAt: { gte: month } },
        _sum: { total: true },
        _count: true,
      }),
      prisma.stockLevel.findMany({
        where: { warehouse: { hotelId: { in: hotelIds } } },
        select: {
          quantity: true,
          warehouse: { select: { hotelId: true } },
          product: {
            select: {
              id: true,
              name: true,
              purchasePrice: true,
              trackLiquid: true,
              bottleContentMl: true,
              minStock: true,
              hotelId: true,
            },
          },
        },
      }),
      prisma.purchaseOrder.count({
        where: {
          hotelId: { in: hotelIds },
          status: { in: ["DRAFT", "SUBMITTED", "ORDERED"] },
        },
      }),
      // Waste in money: quantities of kg, pieces and bottles cannot be added.
      prisma.waste.aggregate({
        where: { hotelId: { in: hotelIds }, createdAt: { gte: month } },
        _sum: { costValue: true },
      }),
      prisma.sale.findMany({
        where: { ...paid, paidAt: { gte: seriesStart } },
        select: { paidAt: true, total: true },
      }),
    ]);

    let stockValue = 0;
    let criticalStock = 0;
    const stockByHotel = new Map<string, number>();
    const criticalByHotel = new Map<string, number>();
    const qtyByProduct = new Map<
      string,
      { id: string; name: string; hotelId: string; qty: number; min: number }
    >();

    for (const row of stockLevels) {
      const hid = row.warehouse.hotelId;
      const val = Number(stockUnitsValue(row.product, row.quantity));
      stockValue += val;
      stockByHotel.set(hid, (stockByHotel.get(hid) ?? 0) + val);

      const pid = row.product.id;
      const prev = qtyByProduct.get(pid);
      const qty = (prev?.qty ?? 0) + Number(row.quantity);
      qtyByProduct.set(pid, {
        id: pid,
        name: row.product.name,
        hotelId: row.product.hotelId,
        qty,
        min: Number(row.product.minStock),
      });
    }

    for (const p of qtyByProduct.values()) {
      if (p.qty < p.min) {
        criticalStock += 1;
        criticalByHotel.set(p.hotelId, (criticalByHotel.get(p.hotelId) ?? 0) + 1);
      }
    }

    const hotelNameById = new Map(hotels.map((h) => [h.id, h.name]));
    const criticalProducts = [...qtyByProduct.values()]
      .filter((p) => p.qty < p.min)
      .sort((a, b) => b.min - b.qty - (a.min - a.qty))
      .slice(0, 8)
      .map((p) => ({
        id: p.id,
        name: p.name,
        hotelName: hotelNameById.get(p.hotelId) ?? "—",
        qty: p.qty,
        min: p.min,
      }));

    const revenueByHotel = await prisma.sale.groupBy({
      by: ["hotelId"],
      where: { ...paid, paidAt: { gte: month } },
      _sum: { total: true },
      _count: true,
    });
    const revMap = new Map(
      revenueByHotel.map((r) => [
        r.hotelId,
        { amount: Number(r._sum.total ?? 0), count: r._count },
      ])
    );

    const wasteByHotel = await prisma.waste.groupBy({
      by: ["hotelId"],
      where: { hotelId: { in: hotelIds }, createdAt: { gte: month } },
      _sum: { costValue: true },
    });
    const wasteMap = new Map(
      wasteByHotel.map((w) => [w.hotelId, Number(w._sum.costValue ?? 0)])
    );

    const byDay = new Map<string, number>();
    for (let i = 13; i >= 0; i--) {
      byDay.set(startOfDay(subDays(now, i)).toISOString().slice(0, 10), 0);
    }
    for (const sale of seriesSales) {
      if (!sale.paidAt) continue;
      const key = startOfDay(sale.paidAt).toISOString().slice(0, 10);
      if (byDay.has(key)) {
        byDay.set(key, (byDay.get(key) ?? 0) + Number(sale.total));
      }
    }

    // Cost of goods used (sales, waste, withdrawals to a cost centre), net
    // revenue and the counts of every hotel: running ones and the last closed.
    const ids = Prisma.join(hotelIds);
    const usageWhere = Prisma.sql`
      m."hotelId" IN (${ids})
      AND m.quantity < 0
      AND m.value IS NOT NULL
      AND (m.type IN ('SALE', 'WASTE') OR m."costCenterId" IS NOT NULL)
    `;
    const weeksFrom = subWeeks(week, USAGE_WEEKS - 1);
    const [usageRows, netRows, usageWeekRows, counts] = await Promise.all([
      prisma.$queryRaw<Array<{ hotelId: string; v: Num }>>`
        SELECT m."hotelId" AS "hotelId", -SUM(m.value) AS v
        FROM "InventoryMovement" m
        WHERE ${usageWhere} AND m."createdAt" >= ${month}
        GROUP BY 1
      `,
      prisma.$queryRaw<Array<{ hotelId: string; net: Num }>>`
        SELECT s."hotelId" AS "hotelId", SUM(s.total - s."taxAmount") AS net
        FROM "Sale" s
        WHERE s."hotelId" IN (${ids}) AND s.status = 'PAID' AND s."paidAt" >= ${month}
        GROUP BY 1
      `,
      prisma.$queryRaw<Array<{ wk: Date; v: Num }>>`
        SELECT date_trunc('week', m."createdAt") AS wk, -SUM(m.value) AS v
        FROM "InventoryMovement" m
        WHERE ${usageWhere} AND m."createdAt" >= ${weeksFrom}
        GROUP BY 1
      `,
      prisma.inventoryCount.findMany({
        where: {
          hotelId: { in: hotelIds },
          status: { in: ["IN_PROGRESS", "REVIEW", "CLOSED"] },
        },
        select: {
          id: true,
          hotelId: true,
          name: true,
          status: true,
          startedAt: true,
          closedAt: true,
          createdAt: true,
          snapshot: { select: { totalValue: true } },
          _count: { select: { items: true } },
        },
        orderBy: [{ closedAt: { sort: "desc", nulls: "last" } }, { createdAt: "desc" }],
      }),
    ]);
    const usageMap = new Map(usageRows.map((r) => [r.hotelId, Number(r.v ?? 0)]));
    const netMap = new Map(netRows.map((r) => [r.hotelId, Number(r.net ?? 0)]));
    const usageWeeks = Array.from({ length: USAGE_WEEKS }, (_, i) => {
      const wk = subWeeks(week, USAGE_WEEKS - 1 - i).getTime();
      return usageWeekRows
        .filter((r) => startOfWeek(new Date(r.wk), { weekStartsOn: 1 }).getTime() === wk)
        .reduce((sum, r) => sum + Number(r.v ?? 0), 0);
    });

    const running = new Map<string, (typeof counts)[number]>();
    const lastClosed = new Map<string, (typeof counts)[number]>();
    for (const c of counts) {
      if ((c.status === "IN_PROGRESS" || c.status === "REVIEW") && !running.has(c.hotelId)) {
        running.set(c.hotelId, c);
      }
      if (c.status === "CLOSED" && !lastClosed.has(c.hotelId)) lastClosed.set(c.hotelId, c);
    }
    const runningIds = [...running.values()].map((c) => c.id);
    const closedIds = [...lastClosed.values()].map((c) => c.id);
    const [countedRows, diffRows, diffItems] = await Promise.all([
      runningIds.length
        ? prisma.inventoryCountItem.groupBy({
            by: ["countId"],
            where: { countId: { in: runningIds }, countedQty: { not: null }, recountRequired: false },
            _count: true,
          })
        : Promise.resolve([]),
      closedIds.length
        ? prisma.inventoryCountItem.groupBy({
            by: ["countId"],
            where: { countId: { in: closedIds } },
            _sum: { valueDiff: true },
          })
        : Promise.resolve([]),
      closedIds.length
        ? prisma.inventoryCountItem.findMany({
            where: { countId: { in: closedIds }, valueDiff: { not: null }, NOT: { valueDiff: 0 } },
            select: {
              difference: true,
              valueDiff: true,
              count: { select: { hotelId: true } },
              product: { select: { name: true, unit: true } },
            },
            orderBy: { valueDiff: "asc" },
            take: 200,
          })
        : Promise.resolve([]),
    ]);
    const countedMap = new Map(countedRows.map((r) => [r.countId, r._count]));
    const diffMap = new Map(diffRows.map((r) => [r.countId, Number(r._sum.valueDiff ?? 0)]));
    const hotelById = new Map(hotels.map((h) => [h.id, h]));
    const differences = diffItems
      .map((i) => ({
        hotelId: i.count.hotelId,
        hotelName: hotelById.get(i.count.hotelId)?.name ?? "—",
        currency: hotelById.get(i.count.hotelId)?.currency ?? "CHF",
        productName: i.product.name,
        unit: i.product.unit,
        difference: Number(i.difference ?? 0),
        valueDiff: Number(i.valueDiff ?? 0),
      }))
      .sort((a, b) => Math.abs(b.valueDiff) - Math.abs(a.valueDiff))
      .slice(0, 6);
    const lastDiffTotal = [...lastClosed.values()].reduce((s, c) => s + (diffMap.get(c.id) ?? 0), 0);
    const lastCountedTotal = [...lastClosed.values()].reduce(
      (s, c) => s + Number(c.snapshot?.totalValue ?? 0),
      0
    );

    const byHotel = hotels.map((h) => ({
      id: h.id,
      name: h.name,
      slug: h.slug,
      city: h.city,
      currency: h.currency,
      imageUrl: h.imageUrl,
      revenueMonth: revMap.get(h.id)?.amount ?? 0,
      salesMonth: revMap.get(h.id)?.count ?? 0,
      stockValue: stockByHotel.get(h.id) ?? 0,
      criticalStock: criticalByHotel.get(h.id) ?? 0,
      wasteMonth: wasteMap.get(h.id) ?? 0,
      usageMonth: usageMap.get(h.id) ?? 0,
      revenueMonthNet: netMap.get(h.id) ?? 0,
      runningCount: running.has(h.id)
        ? {
            id: running.get(h.id)!.id,
            name: running.get(h.id)!.name,
            status: running.get(h.id)!.status,
            items: running.get(h.id)!._count.items,
            counted: countedMap.get(running.get(h.id)!.id) ?? 0,
          }
        : null,
      lastCount: lastClosed.has(h.id)
        ? {
            id: lastClosed.get(h.id)!.id,
            name: lastClosed.get(h.id)!.name,
            closedAt: lastClosed.get(h.id)!.closedAt,
            valueDiff: diffMap.get(lastClosed.get(h.id)!.id) ?? 0,
            countedValue:
              lastClosed.get(h.id)!.snapshot == null
                ? null
                : Number(lastClosed.get(h.id)!.snapshot!.totalValue),
          }
        : null,
    }));

    const topHotels = [...byHotel]
      .sort((a, b) => b.revenueMonth - a.revenueMonth)
      .slice(0, 6)
      .map((h) => ({
        name: h.name,
        revenue: h.revenueMonth,
      }));

    // Amounts in different currencies cannot be added up without exchange
    // rates: then the group totals stay empty and only per-hotel figures count.
    const currencies = [...new Set(hotels.map((h) => h.currency))];
    const currency = currencies.length === 1 ? currencies[0]! : null;
    const money = (value: number) => (currency ? value : null);

    return NextResponse.json({
      organizationId: user.organizationId,
      hotels: hotels.length,
      currency,
      currencies,
      totals: {
        revenueToday: money(Number(todayAgg._sum.total ?? 0)),
        revenueWeek: money(Number(weekAgg._sum.total ?? 0)),
        revenueMonth: money(Number(monthAgg._sum.total ?? 0)),
        salesToday: todayAgg._count,
        stockValue: money(stockValue),
        openOrders,
        wasteMonth: money(Number(wasteAgg._sum.costValue ?? 0)),
        criticalStock,
      },
      byHotel,
      revenueSeries: currency
        ? [...byDay.entries()].map(([date, amount]) => ({ date, amount }))
        : [],
      topHotels,
      criticalProducts,
      usage: {
        month: money([...usageMap.values()].reduce((s, v) => s + v, 0)),
        revenueMonthNet: money([...netMap.values()].reduce((s, v) => s + v, 0)),
        weeks: currency ? usageWeeks : [],
      },
      counts: {
        running: counts.filter((c) => c.status === "IN_PROGRESS").length,
        review: counts.filter((c) => c.status === "REVIEW").length,
        closedThisMonth: counts.filter((c) => c.status === "CLOSED" && c.closedAt && c.closedAt >= month).length,
        valueDiffLast: money(lastDiffTotal),
        countedValueLast: money(lastCountedTotal),
      },
      differences,
    });
  } catch (e) {
    if (isNextResponse(e)) return e;
    console.error(e);
    return jsonError("Server error", 500);
  }
}
