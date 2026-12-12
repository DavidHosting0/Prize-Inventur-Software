import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { Prisma, PrismaClient } from "@prisma/client";
import { applyStockChange } from "./stock";
import { bookReceiptLine } from "./costing";
import { createPendingSale, paySale } from "./sales";
import { recordWaste } from "./waste";
import { recordMinibarConsumption } from "./minibar";
import {
  assignCostCenter,
  createCostCenter,
  ensureDefaultCostCenters,
  resolveCostCenterId,
  updateCostCenter,
} from "./cost-centers";
import { CENTRAL_WAREHOUSE_CODE } from "./warehouse";
import type { SessionUser } from "./rbac";

const prisma = new PrismaClient();

/**
 * Step A of the analysis against the seeded dev database: every movement
 * keeps its value and, for consumption, its cost center.
 */
describe("movement value and cost centers", () => {
  let admin: SessionUser;
  let hotelId: string;
  let lagerId: string;
  let supplierId: string;
  let registerId: string;
  const ids: Record<string, string> = {};
  const centers: Record<string, string> = {};
  const createdCenters: string[] = [];
  const original = {
    stock: new Map<string, number>(),
    price: new Map<string, Prisma.Decimal>(),
    categoryCenter: new Map<string, string | null>(),
    registerCenter: null as string | null,
  };
  const stamp = Date.now().toString().slice(-8);

  async function setStock(productId: string, quantity: number) {
    if (!original.stock.has(productId)) {
      const row = await prisma.stockLevel.findUnique({
        where: { productId_warehouseId: { productId, warehouseId: lagerId } },
      });
      original.stock.set(productId, Number(row?.quantity ?? 0));
    }
    await prisma.stockLevel.upsert({
      where: { productId_warehouseId: { productId, warehouseId: lagerId } },
      create: { productId, warehouseId: lagerId, quantity },
      update: { quantity },
    });
  }

  async function setCategoryCenter(productId: string, costCenterId: string | null) {
    const p = await prisma.product.findUniqueOrThrow({ where: { id: productId } });
    if (!original.categoryCenter.has(p.categoryId)) {
      const c = await prisma.productCategory.findUniqueOrThrow({ where: { id: p.categoryId } });
      original.categoryCenter.set(p.categoryId, c.costCenterId);
    }
    await prisma.productCategory.update({ where: { id: p.categoryId }, data: { costCenterId } });
  }

  async function lastMovement(where: Prisma.InventoryMovementWhereInput) {
    return prisma.inventoryMovement.findFirstOrThrow({ where, orderBy: { createdAt: "desc" } });
  }

  beforeAll(async () => {
    const hotel = await prisma.hotel.findUniqueOrThrow({ where: { slug: "bern" } });
    hotelId = hotel.id;
    const u = await prisma.user.findUniqueOrThrow({
      where: { email: "admin@demo-hotel.ch" },
      include: { role: { include: { permissions: { include: { permission: true } } } } },
    });
    admin = {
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
    lagerId = (
      await prisma.warehouse.findFirstOrThrow({ where: { code: CENTRAL_WAREHOUSE_CODE, hotelId } })
    ).id;
    supplierId = (await prisma.supplier.findFirstOrThrow({ where: { hotelId } })).id;
    const register = await prisma.cashRegister.findFirstOrThrow({ where: { hotelId, isActive: true } });
    registerId = register.id;
    original.registerCenter = register.costCenterId;

    for (const [key, sku] of [
      ["gin", "BAR-GIN-07"],
      ["water", "BEV-WATER-05"],
      ["lime", "BAR-LIME"],
      ["choc", "MB-CHOC"],
    ] as const) {
      const p = await prisma.product.findFirstOrThrow({ where: { hotelId, sku } });
      ids[key] = p.id;
      original.price.set(p.id, p.purchasePrice);
    }

    await ensureDefaultCostCenters(hotelId);
    for (const c of await prisma.costCenter.findMany({ where: { hotelId } })) {
      centers[c.code] = c.id;
    }
  });

  afterAll(async () => {
    for (const [productId, quantity] of original.stock) {
      await prisma.stockLevel.update({
        where: { productId_warehouseId: { productId, warehouseId: lagerId } },
        data: { quantity },
      });
    }
    for (const [id, purchasePrice] of original.price) {
      await prisma.product.update({ where: { id }, data: { purchasePrice } });
    }
    for (const [id, costCenterId] of original.categoryCenter) {
      await prisma.productCategory.update({ where: { id }, data: { costCenterId } });
    }
    await prisma.cashRegister.update({
      where: { id: registerId },
      data: { costCenterId: original.registerCenter },
    });
    await prisma.costCenter.deleteMany({ where: { id: { in: createdCenters } } });
    await prisma.$disconnect();
  });

  it("values a purchase at the price paid and later movements at the average price", async () => {
    await setStock(ids.gin!, 7000); // 10 bottles
    await prisma.product.update({ where: { id: ids.gin! }, data: { purchasePrice: 20 } });

    await prisma.$transaction((tx) =>
      bookReceiptLine(tx, {
        hotelId,
        warehouseId: lagerId,
        userId: admin.id,
        supplierId,
        productId: ids.gin!,
        receivedQty: new Prisma.Decimal(5),
        receiptPrice: new Prisma.Decimal(26),
        reason: "Test-Wareneingang",
        referenceId: `test-${stamp}`,
      })
    );
    const purchase = await lastMovement({ productId: ids.gin!, type: "PURCHASE" });
    expect(Number(purchase.quantity)).toBe(3500);
    expect(Number(purchase.unitCost)).toBe(26);
    expect(Number(purchase.value)).toBe(130);
    expect(purchase.costCenterId).toBeNull();

    // (10 × 20 + 5 × 26) / 15 = 22 per bottle.
    await prisma.$transaction((tx) =>
      applyStockChange(tx, {
        hotelId,
        productId: ids.gin!,
        warehouseId: lagerId,
        userId: admin.id,
        delta: -350,
        type: "MANUAL_ADJUSTMENT",
        reason: "Test: halbe Flasche",
      })
    );
    const half = await lastMovement({ productId: ids.gin!, type: "MANUAL_ADJUSTMENT" });
    expect(Number(half.unitCost)).toBe(22);
    expect(Number(half.value)).toBe(-11);
    // A plain correction is nobody's consumption.
    expect(half.costCenterId).toBeNull();
  });

  it("books a sale to the till's cost center, else to the article group's", async () => {
    await setStock(ids.water!, 50);
    await prisma.product.update({ where: { id: ids.water! }, data: { purchasePrice: 0.5 } });
    await setCategoryCenter(ids.water!, centers.KITCHEN!);
    await prisma.cashRegister.update({ where: { id: registerId }, data: { costCenterId: null } });

    const sell = async () => {
      const sale = await createPendingSale(admin, {
        cashRegisterId: registerId,
        items: [{ productId: ids.water!, quantity: 2 }],
      });
      await paySale(admin, sale.id, { method: "CARD" });
      return lastMovement({ referenceId: sale.id, type: "SALE" });
    };

    const byGroup = await sell();
    expect(byGroup.costCenterId).toBe(centers.KITCHEN);
    expect(Number(byGroup.unitCost)).toBe(0.5);
    expect(Number(byGroup.value)).toBe(-1);

    await prisma.cashRegister.update({
      where: { id: registerId },
      data: { costCenterId: centers.BAR! },
    });
    const byTill = await sell();
    expect(byTill.costCenterId).toBe(centers.BAR);
  });

  it("books waste where it happened and the minibar to the minibar", async () => {
    await setStock(ids.lime!, 40);
    await setCategoryCenter(ids.lime!, centers.BAR!);

    const chosen = await recordWaste(admin, {
      productId: ids.lime!,
      quantity: 3,
      reason: "EXPIRED",
      costCenterId: centers.KITCHEN!,
    });
    const chosenMove = await lastMovement({ referenceId: chosen.id, type: "WASTE" });
    expect(chosenMove.costCenterId).toBe(centers.KITCHEN);
    expect(Number(chosenMove.value)).toBeCloseTo(-3 * Number(original.price.get(ids.lime!)), 4);

    const auto = await recordWaste(admin, { productId: ids.lime!, quantity: 1, reason: "EXPIRED" });
    expect((await lastMovement({ referenceId: auto.id, type: "WASTE" })).costCenterId).toBe(
      centers.BAR
    );

    await setStock(ids.choc!, 20);
    const record = await recordMinibarConsumption(admin, {
      productId: ids.choc!,
      quantity: 1,
      roomNumber: "101",
    });
    expect((await lastMovement({ referenceId: record.id, type: "SALE" })).costCenterId).toBe(
      centers.MINIBAR
    );
  });

  it("manages cost centers: own code, unique names, switch off, assign", async () => {
    const pool = await createCostCenter(admin, { name: `Pool Bar ${stamp}` });
    createdCenters.push(pool.id);
    expect(pool.code).toBe(`POOL_BAR_${stamp}`);
    await expect(createCostCenter(admin, { name: `pool bar ${stamp}` })).rejects.toThrow(
      "COST_CENTER_EXISTS"
    );

    const lime = await prisma.product.findUniqueOrThrow({ where: { id: ids.lime! } });
    await setCategoryCenter(ids.lime!, null);
    await assignCostCenter(admin, { kind: "category", id: lime.categoryId, costCenterId: pool.id });
    expect(
      (await prisma.productCategory.findUniqueOrThrow({ where: { id: lime.categoryId } })).costCenterId
    ).toBe(pool.id);
    await assignCostCenter(admin, { kind: "register", id: registerId, costCenterId: pool.id });
    expect(
      (await prisma.cashRegister.findUniqueOrThrow({ where: { id: registerId } })).costCenterId
    ).toBe(pool.id);

    // Switched off: not selectable any more, old bookings keep it.
    await updateCostCenter(admin, pool.id, { isActive: false });
    await expect(resolveCostCenterId(hotelId, pool.id)).rejects.toThrow("COST_CENTER_NOT_FOUND");
    await expect(
      assignCostCenter(admin, { kind: "category", id: lime.categoryId, costCenterId: pool.id })
    ).rejects.toThrow("COST_CENTER_NOT_FOUND");
    expect(await resolveCostCenterId(hotelId, undefined)).toBeUndefined();

    // Defaults are only created for a hotel that has none.
    const before = await prisma.costCenter.count({ where: { hotelId } });
    await ensureDefaultCostCenters(hotelId);
    expect(await prisma.costCenter.count({ where: { hotelId } })).toBe(before);
  });
});
