import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from "vitest";
import { PrismaClient } from "@prisma/client";
import type { InventorySettingsJson } from "@prize/types";
import {
  cancelInventoryCount,
  closeInventoryCount,
  countInventoryItem,
  createInventoryCount,
  recordCountEntry,
  reopenInventoryCount,
  setVarianceReason,
  submitInventoryForReview,
} from "./inventory";
import { selectCycleProducts } from "./inventory-cycle";
import { periodFor, periodStatus, previousPeriod } from "./inventory-periods";
import {
  buildInventoryCalendar,
  createInventorySchedule,
  deleteInventorySchedule,
} from "./inventory-schedules";
import { buildCountPdf, buildCountWorkbook, loadCountReport } from "./inventory-report";
import { stockUnitsValue } from "./liquid-stock";
import { CENTRAL_WAREHOUSE_CODE } from "./warehouse";
import type { SessionUser } from "./rbac";

const prisma = new PrismaClient();

/** Settings per test, on top of the hotel's stored settings. */
const settings = vi.hoisted(() => ({ value: {} as Partial<InventorySettingsJson> }));
vi.mock("./inventory-settings", async (importOriginal) => {
  const mod = await importOriginal<typeof import("./inventory-settings")>();
  return {
    ...mod,
    getHotelInventorySettings: async (hotelId: string) => ({
      ...(await mod.getHotelInventorySettings(hotelId)),
      ...settings.value,
    }),
  };
});

/** All controls off: each test switches on what it is about. */
const CONTROLS_OFF: Partial<InventorySettingsJson> = {
  fourEyesApproval: false,
  recountThresholdValue: 0,
  recountThresholdPercent: 0,
  reasonThresholdValue: Number.MAX_SAFE_INTEGER,
  highApprovalThreshold: 0,
  requireReviewBeforeClose: true,
  allowCloseWithUncounted: false,
};

/**
 * Phase 1 against the seeded dev database: zones and several counters,
 * offline entries, recount, reasons, four eyes, two-level approval, cycle
 * count, group calendar and the count report.
 */
describe("inventory controls (phase 1)", () => {
  let admin: SessionUser;
  let bar: SessionUser;
  let fb: SessionUser;
  let group: SessionUser;
  let hotelId: string;
  let lagerId: string;
  let limeId: string;
  let limePrice: number;
  let colaId: string;
  const zoneIds: string[] = [];
  const countIds: string[] = [];
  const originalStock = new Map<string, number>();

  async function sessionFor(email: string, hotel: { id: string; slug: string; currency: string; locale: string; name: string; organizationId: string }): Promise<SessionUser> {
    const u = await prisma.user.findUniqueOrThrow({
      where: { email },
      include: { role: { include: { permissions: { include: { permission: true } } } } },
    });
    return {
      id: u.id,
      email: u.email,
      name: u.name,
      username: u.username,
      roleCode: u.role.code,
      accountType: u.accountType,
      organizationId: hotel.organizationId,
      hotelId: hotel.id,
      hotelSlug: hotel.slug,
      permissions: u.role.permissions.map((p) => p.permission.code) as SessionUser["permissions"],
      locale: "de",
      currency: hotel.currency,
      hotelLocale: hotel.locale,
      hotelName: hotel.name,
    };
  }

  async function setStock(productId: string, quantity: number) {
    if (!originalStock.has(productId)) {
      const row = await prisma.stockLevel.findUnique({
        where: { productId_warehouseId: { productId, warehouseId: lagerId } },
      });
      originalStock.set(productId, Number(row?.quantity ?? 0));
    }
    await prisma.stockLevel.upsert({
      where: { productId_warehouseId: { productId, warehouseId: lagerId } },
      create: { productId, warehouseId: lagerId, quantity },
      update: { quantity },
    });
  }

  async function newCount(productIds: string[]) {
    const count = await createInventoryCount(admin, {
      name: `Phase-1-Test ${Date.now()}`,
      type: "PARTIAL",
      productIds,
    });
    countIds.push(count.id);
    return count.id;
  }

  async function item(countId: string, productId: string) {
    return prisma.inventoryCountItem.findUniqueOrThrow({
      where: { countId_productId: { countId, productId } },
    });
  }

  beforeAll(async () => {
    const hotel = await prisma.hotel.findUniqueOrThrow({ where: { slug: "bern" } });
    hotelId = hotel.id;
    admin = await sessionFor("admin@demo-hotel.ch", hotel);
    bar = await sessionFor("bar@demo-hotel.ch", hotel);
    fb = await sessionFor("fb@demo-hotel.ch", hotel);
    group = await sessionFor("group.admin@prize-radisson.ch", hotel);

    lagerId = (
      await prisma.warehouse.findFirstOrThrow({
        where: { code: CENTRAL_WAREHOUSE_CODE, hotelId },
      })
    ).id;
    const lime = await prisma.product.findFirstOrThrow({ where: { sku: "BAR-LIME", hotelId } });
    limeId = lime.id;
    limePrice = Number(lime.purchasePrice);
    colaId = (await prisma.product.findFirstOrThrow({ where: { sku: "BEV-COKE-033", hotelId } })).id;

    const stamp = Date.now();
    for (const name of ["Keller", "Bar"]) {
      const zone = await prisma.inventoryZone.create({
        data: { hotelId, name: `Test-${name}-${stamp}` },
      });
      zoneIds.push(zone.id);
    }
  });

  beforeEach(() => {
    settings.value = { ...CONTROLS_OFF };
  });

  afterAll(async () => {
    for (const id of countIds) {
      const c = await prisma.inventoryCount.findUnique({ where: { id } });
      if (c && c.status !== "CLOSED" && c.status !== "CANCELLED") {
        await cancelInventoryCount(admin, id);
      }
    }
    // Test zones go away; entries keep their numbers without a zone.
    await prisma.inventoryCountEntry.updateMany({
      where: { zoneId: { in: zoneIds } },
      data: { zoneId: null },
    });
    await prisma.inventoryZone.deleteMany({ where: { id: { in: zoneIds } } });
    for (const [productId, quantity] of originalStock) {
      await prisma.stockLevel.update({
        where: { productId_warehouseId: { productId, warehouseId: lagerId } },
        data: { quantity },
      });
    }
    await prisma.$disconnect();
  });

  it("adds up the zones of several people; a zone's correction replaces its count", async () => {
    await setStock(limeId, 10);
    const countId = await newCount([limeId]);
    const [keller, barZone] = zoneIds as [string, string];

    await countInventoryItem(admin, countId, limeId, 3, keller);
    await countInventoryItem(bar, countId, limeId, 2, barZone);
    expect(Number((await item(countId, limeId)).countedQty)).toBe(5);

    await countInventoryItem(admin, countId, limeId, 4, keller);
    const line = await item(countId, limeId);
    expect(Number(line.countedQty)).toBe(6);
    expect(Number(line.difference)).toBe(-4);
    expect(await prisma.inventoryCountEntry.count({ where: { itemId: line.id } })).toBe(2);
  });

  it("freezes the book quantity at the first entry of a round", async () => {
    await setStock(limeId, 10);
    const countId = await newCount([limeId]);
    await countInventoryItem(admin, countId, limeId, 4, zoneIds[0]!);
    await setStock(limeId, 12); // a receipt while the count is open
    await countInventoryItem(bar, countId, limeId, 5, zoneIds[1]!);
    const line = await item(countId, limeId);
    expect(Number(line.systemQty)).toBe(10);
    expect(Number(line.countedQty)).toBe(9);
  });

  it("books an offline entry once and ignores one that was overtaken", async () => {
    await setStock(limeId, 10);
    const countId = await newCount([limeId]);
    const clientId = `test-${Date.now()}-a`;

    const first = await recordCountEntry(bar, countId, {
      productId: limeId,
      quantity: 7,
      zoneId: zoneIds[0],
      clientId,
    });
    expect(first.status).toBe("saved");
    const again = await recordCountEntry(bar, countId, {
      productId: limeId,
      quantity: 7,
      zoneId: zoneIds[0],
      clientId,
    });
    expect(again.status).toBe("duplicate");

    const old = await recordCountEntry(bar, countId, {
      productId: limeId,
      quantity: 99,
      zoneId: zoneIds[0],
      clientId: `test-${Date.now()}-b`,
      countedAt: new Date(Date.now() - 60 * 60 * 1000),
    });
    expect(old.status).toBe("stale");
    expect(Number((await item(countId, limeId)).countedQty)).toBe(7);
  });

  it("keeps a count made before zones existed as an entry without zone", async () => {
    await setStock(limeId, 10);
    const countId = await newCount([limeId]);
    const line = await item(countId, limeId);
    await prisma.inventoryCountItem.update({
      where: { id: line.id },
      data: { countedQty: 3, countedAt: new Date() },
    });
    await countInventoryItem(admin, countId, limeId, 2, zoneIds[0]!);
    expect(Number((await item(countId, limeId)).countedQty)).toBe(5);
  });

  it("sends large variances back for one recount", async () => {
    settings.value = { ...CONTROLS_OFF, recountThresholdValue: 0.01 };
    await setStock(limeId, 10);
    const countId = await newCount([limeId]);
    await countInventoryItem(bar, countId, limeId, 5, zoneIds[0]!);

    const first = await submitInventoryForReview(bar, countId);
    expect(first.recount).toBe(1);
    expect(first.status).toBe("IN_PROGRESS");
    await expect(submitInventoryForReview(bar, countId)).rejects.toThrow("RECOUNT_PENDING");

    // Second round: only the new count counts.
    await countInventoryItem(bar, countId, limeId, 6);
    const line = await item(countId, limeId);
    expect(line.round).toBe(2);
    expect(line.recountRequired).toBe(false);
    expect(Number(line.countedQty)).toBe(6);

    const second = await submitInventoryForReview(bar, countId);
    expect(second.recount).toBe(0);
    expect(second.status).toBe("REVIEW");
  });

  it("needs a reason and a second person to close", async () => {
    settings.value = { ...CONTROLS_OFF, fourEyesApproval: true, reasonThresholdValue: 0 };
    await setStock(limeId, 10);
    const countId = await newCount([limeId]);
    await countInventoryItem(admin, countId, limeId, 8);
    await submitInventoryForReview(admin, countId);

    await expect(closeInventoryCount(admin, countId)).rejects.toThrow("FOUR_EYES_REQUIRED");
    await expect(closeInventoryCount(fb, countId)).rejects.toThrow("REASONS_MISSING");
    await expect(
      setVarianceReason(fb, countId, { productId: limeId, reasonCode: "Gibt es nicht" })
    ).rejects.toThrow("INVALID_REASON");

    await setVarianceReason(fb, countId, {
      productId: limeId,
      reasonCode: "Zählfehler",
      reasonNote: "Kiste im Keller übersehen",
    });
    const result = await closeInventoryCount(fb, countId);
    expect(result).toMatchObject({ status: "CLOSED", awaitingHighApproval: false });
    const approvals = await prisma.inventoryCountApproval.findMany({ where: { countId } });
    expect(approvals).toHaveLength(1);
    expect(approvals[0]).toMatchObject({ userId: fb.id, level: 1 });
    expect(Number(approvals[0]!.valueDiffAbs)).toBeCloseTo(2 * limePrice, 2);
  });

  it("freezes stock and value of the whole Lager when a count closes", async () => {
    await setStock(limeId, 10);
    const countId = await newCount([limeId]);
    await countInventoryItem(admin, countId, limeId, 7);
    await submitInventoryForReview(admin, countId);
    await closeInventoryCount(admin, countId);

    const snapshot = await prisma.stockSnapshot.findUniqueOrThrow({
      where: { countId },
      include: { lines: true },
    });
    expect(snapshot).toMatchObject({ hotelId, warehouseId: lagerId, kind: "COUNT_CLOSE" });

    // Every article with stock, not only the counted ones, at its value.
    const levels = await prisma.stockLevel.findMany({
      where: { warehouseId: lagerId, quantity: { not: 0 } },
      include: { product: true },
    });
    expect(snapshot.lines).toHaveLength(levels.length);
    const expected = levels.reduce(
      (sum, l) => sum + Number(stockUnitsValue(l.product, l.quantity).toDecimalPlaces(4)),
      0
    );
    expect(Number(snapshot.totalValue)).toBeCloseTo(expected, 2);

    const lime = snapshot.lines.find((l) => l.productId === limeId)!;
    expect(Number(lime.quantity)).toBe(7);
    expect(Number(lime.value)).toBeCloseTo(7 * limePrice, 4);

    // The variance itself is booked with its value.
    const adjustment = await prisma.inventoryMovement.findFirstOrThrow({
      where: { referenceId: countId, type: "INVENTORY_ADJUSTMENT" },
    });
    expect(Number(adjustment.value)).toBeCloseTo(-3 * limePrice, 4);
  });

  it("waits for management when the total variance is high", async () => {
    settings.value = { ...CONTROLS_OFF, fourEyesApproval: true, highApprovalThreshold: 0.01 };
    await setStock(limeId, 10);
    const countId = await newCount([limeId]);
    await countInventoryItem(admin, countId, limeId, 9);
    await submitInventoryForReview(admin, countId);

    const first = await closeInventoryCount(fb, countId);
    expect(first).toMatchObject({ status: "REVIEW", awaitingHighApproval: true });
    await expect(closeInventoryCount(fb, countId)).rejects.toThrow("HIGH_APPROVAL_REQUIRED");
    expect(
      await prisma.notification.count({
        where: { hotelId, type: "inventory.approval", body: { contains: "Phase-1-Test" } },
      })
    ).toBeGreaterThan(0);

    // Reopening voids the approvals given so far.
    await reopenInventoryCount(admin, countId);
    expect(await prisma.inventoryCountApproval.count({ where: { countId } })).toBe(0);
    await submitInventoryForReview(admin, countId);
    await closeInventoryCount(fb, countId);

    const final = await closeInventoryCount(group, countId);
    expect(final).toMatchObject({ status: "CLOSED", awaitingHighApproval: false });
    const levels = (
      await prisma.inventoryCountApproval.findMany({
        where: { countId },
        orderBy: { createdAt: "asc" },
      })
    ).map((a) => a.level);
    expect(levels).toEqual([1, 2]);
  });

  it("picks the articles due for the cycle count, A first", async () => {
    const result = await selectCycleProducts(hotelId, {
      cycleIntervalDays: { A: 30, B: 90, C: 180 },
      cycleMaxItems: 5,
    });
    expect(result.due.length).toBeLessThanOrEqual(5);
    expect(result.totalDue).toBeGreaterThanOrEqual(result.due.length);
    const rank = { A: 0, B: 1, C: 2 };
    for (let i = 1; i < result.due.length; i++) {
      expect(rank[result.due[i]!.abc]).toBeGreaterThanOrEqual(rank[result.due[i - 1]!.abc]);
    }
    // Lime was counted and closed above, so it is not due again.
    expect(result.due.some((d) => d.productId === limeId && d.lastCountedAt)).toBe(false);

    settings.value = { ...CONTROLS_OFF, cycleMaxItems: 3 };
    const count = await createInventoryCount(admin, { name: `Phase-1-Test Zyklus ${Date.now()}`, type: "CYCLE" });
    countIds.push(count.id);
    expect(count.type).toBe("CYCLE");
    expect(count.items.length).toBeGreaterThan(0);
    expect(count.items.length).toBeLessThanOrEqual(3);
  });

  it("works out periods and their status", () => {
    const now = new Date(2026, 11, 11, 12);
    const month = periodFor("MONTHLY", now, 5);
    expect(month.key).toBe("2026-12");
    expect(month.dueAt.getFullYear()).toBe(2027);
    expect(month.dueAt.getDate()).toBe(5);
    expect(periodFor("WEEKLY", now, 0).key).toBe("2026-W50");
    expect(periodFor("QUARTERLY", now, 0).key).toBe("2026-Q4");
    expect(periodFor("YEARLY", now, 0).key).toBe("2026");
    expect(previousPeriod("MONTHLY", new Date(2027, 0, 3), 5).key).toBe("2026-12");

    const nov = periodFor("MONTHLY", new Date(2026, 10, 15), 5);
    expect(periodStatus(nov, "CLOSED", now)).toBe("CLOSED");
    expect(periodStatus(nov, null, now)).toBe("OVERDUE");
    expect(periodStatus(nov, "IN_PROGRESS", now)).toBe("OVERDUE");
    expect(periodStatus(month, null, now)).toBe("UPCOMING");
    expect(periodStatus(month, null, new Date(2026, 11, 28))).toBe("DUE");
    expect(periodStatus(month, "REVIEW", now)).toBe("REVIEW");
  });

  it("shows a group schedule per hotel and allows one count per period", async () => {
    const schedule = await createInventorySchedule(group, {
      name: `Phase-1-Test Plan ${Date.now()}`,
      type: "PARTIAL",
      frequency: "MONTHLY",
      graceDays: 5,
      categoryCodes: ["BAR"],
      hotelIds: [hotelId],
      isActive: true,
    });
    try {
      let calendar = await buildInventoryCalendar(group.organizationId, [hotelId]);
      let entry = calendar.find((c) => c.id === schedule.id)!;
      expect(entry.cells).toHaveLength(1);
      expect(entry.cells[0]!.count).toBeNull();

      const count = await createInventoryCount(bar, {
        name: "Plan-Inventur",
        scheduleId: schedule.id,
      });
      countIds.push(count.id);
      expect(count.type).toBe("PARTIAL");
      expect(count.periodKey).toBe(entry.cells[0]!.periodKey);
      await expect(
        createInventoryCount(bar, { name: "Noch einmal", scheduleId: schedule.id })
      ).rejects.toThrow("COUNT_EXISTS_FOR_PERIOD");

      calendar = await buildInventoryCalendar(group.organizationId, [hotelId]);
      entry = calendar.find((c) => c.id === schedule.id)!;
      expect(entry.cells[0]!.status).toBe("IN_PROGRESS");
      expect(entry.cells[0]!.count?.id).toBe(count.id);
    } finally {
      await deleteInventorySchedule(group, schedule.id);
    }
  });

  it("builds the count report as PDF and Excel", async () => {
    await setStock(colaId, 3300);
    const countId = await newCount([limeId, colaId]);
    await countInventoryItem(admin, countId, colaId, 8.5, zoneIds[0]!);
    await countInventoryItem(bar, countId, limeId, 4, zoneIds[1]!);

    const report = await loadCountReport(hotelId, countId);
    expect(report).not.toBeNull();
    const cola = report!.lines.find((l) => l.sku === "BEV-COKE-033")!;
    expect(cola.unit).toBe("Fl.");
    expect(cola.systemQty).toBe(10);
    expect(cola.countedQty).toBe(8.5);
    expect(report!.counters.map((c) => c.name).sort()).toEqual([admin.name, bar.name].sort());

    const pdf = Buffer.from(await buildCountPdf(report!));
    expect(pdf.subarray(0, 4).toString()).toBe("%PDF");
    const xlsx = Buffer.from(await buildCountWorkbook(report!));
    expect(xlsx.subarray(0, 2).toString()).toBe("PK");
  });
});
