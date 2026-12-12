import { beforeAll, describe, expect, it } from "vitest";
import { prisma } from "./db";
import { buildConsumptionReport, listCountConsumption } from "./consumption";
import { loadFoodCost, monthKey } from "./food-cost";
import { loadValuation } from "./valuation";

const near = (a: number, b: number, tolerance = 0.05) => expect(Math.abs(a - b)).toBeLessThanOrEqual(tolerance);

describe("analysis figures add up", () => {
  let hotelId: string;

  beforeAll(async () => {
    hotelId = (await prisma.hotel.findFirstOrThrow({ where: { slug: "bern" } })).id;
  });

  it("consumption report: opening + purchases − closing = consumption = explained + unexplained", async () => {
    const counts = await listCountConsumption(hotelId, 5);
    const ready = counts.find((c) => c.ready);
    if (!ready) return; // no two snapshots yet (fresh database)
    const report = await buildConsumptionReport(hotelId, ready.id);
    expect(report.ready).toBe(true);
    if (!report.ready) return;

    const v = report.totals.value;
    near(v.opening + v.purchases - v.closing - report.totals.revaluation, v.consumption);
    near(v.explained + v.unexplained, v.consumption);
    near(v.sold + v.minibar + v.waste + v.withdrawn, v.explained);

    for (const l of report.lines) {
      near(l.qty.opening + l.qty.purchases - l.qty.closing, l.qty.consumption, 0.01);
      near(l.qty.explained + l.qty.unexplained, l.qty.consumption, 0.01);
    }
    near(
      report.byCategory.reduce((s, c) => s + c.consumption, 0),
      v.consumption,
      0.1
    );
  });

  it("food cost: cost centers add up to the totals", async () => {
    const fc = await loadFoodCost(hotelId, monthKey(new Date()));
    const sum = (k: "revenue" | "total" | "sold") => fc.rows.reduce((s, r) => s + r[k], 0);
    near(sum("revenue"), fc.totals.revenue);
    near(sum("total"), fc.totals.total);
    near(sum("sold"), fc.totals.sold);
    expect(fc.trend).toHaveLength(6);
    for (const r of fc.rows) {
      near(r.sold + r.minibar + r.waste + r.withdrawn, r.total);
      if (r.revenue > 0) near(r.totalShare ?? 0, r.total / r.revenue, 0.0001);
    }
  });

  it("valuation: groups add up to the stock value", async () => {
    const v = await loadValuation(hotelId);
    near(v.byCategory.reduce((s, c) => s + c.value, 0), v.total, 0.1);
    expect(v.anomalies.every((a) => ["NEGATIVE", "SMALL_BOTTLE_REST", "OVER_MAX", "NO_PRICE"].includes(a.code))).toBe(true);
  });
});
