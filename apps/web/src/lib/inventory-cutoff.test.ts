import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { PrismaClient } from "@prisma/client";
import { createPendingSale, paySale } from "./sales";
import { createGoodsReceipt, confirmGoodsReceipt } from "./goods-receipts";
import {
  cancelInventoryCount,
  closeInventoryCount,
  countInventoryItem,
  createInventoryCount,
  submitInventoryForReview,
} from "./inventory";
import { recordWaste } from "./waste";
import { CENTRAL_WAREHOUSE_CODE } from "./warehouse";
import type { SessionUser } from "./rbac";

const prisma = new PrismaClient();

// These tests are about cut-off and valuation. The Phase 1 controls
// (recount, reasons, four eyes, high approval) are tested in
// inventory-controls.test.ts, so they are switched off here.
vi.mock("./inventory-settings", async (importOriginal) => {
  const mod = await importOriginal<typeof import("./inventory-settings")>();
  return {
    ...mod,
    getHotelInventorySettings: async (hotelId: string) => ({
      ...(await mod.getHotelInventorySettings(hotelId)),
      fourEyesApproval: false,
      recountThresholdValue: 0,
      recountThresholdPercent: 0,
      reasonThresholdValue: Number.MAX_SAFE_INTEGER,
      highApprovalThreshold: 0,
    }),
  };
});

/**
 * Phase 0 fixes against the seeded dev database: cut-off at counting, no
 * negative stock at close, cancelling, liquids in bottles, purchase prices.
 */
describe("inventory count cut-off and valuation", () => {
  let user: SessionUser;
  let hotelId: string;
  let lagerId: string;
  let supplierId: string;
  /** BAR-LIME: counted in pieces. */
  let limeId: string;
  let limePrice: string;
  /** BEV-COKE-033: liquid, 330 ml bottle, stock in ml. */
  let colaId: string;
  let colaPrice: string;

  async function setStock(productId: string, quantity: number) {
    await prisma.stockLevel.upsert({
      where: { productId_warehouseId: { productId, warehouseId: lagerId } },
      create: { productId, warehouseId: lagerId, quantity },
      update: { quantity },
    });
  }

  async function stockOf(productId: string) {
    const row = await prisma.stockLevel.findUniqueOrThrow({
      where: { productId_warehouseId: { productId, warehouseId: lagerId } },
    });
    return Number(row.quantity);
  }

  async function sell(productId: string, quantity: number) {
    const sale = await createPendingSale(user, {
      items: [{ productId, quantity }],
    });
    await paySale(user, sale.id, { method: "CASH" });
  }

  async function countOne(productId: string, countedQty: number) {
    const count = await createInventoryCount(user, {
      name: `Cut-off test ${Date.now()}`,
      productIds: [productId],
    });
    await countInventoryItem(user, count.id, productId, countedQty);
    return count.id;
  }

  async function close(countId: string) {
    await submitInventoryForReview(user, countId);
    return closeInventoryCount(user, countId);
  }

  beforeAll(async () => {
    const userRow = await prisma.user.findUniqueOrThrow({
      where: { email: "admin@demo-hotel.ch" },
      include: { role: true, hotels: { include: { hotel: true }, take: 1 } },
    });
    const hotel = userRow.hotels[0]!.hotel;
    hotelId = hotel.id;
    user = {
      id: userRow.id,
      email: userRow.email,
      name: userRow.name,
      username: userRow.username,
      roleCode: userRow.role.code,
      accountType: "HOTEL",
      organizationId: hotel.organizationId,
      hotelId: hotel.id,
      hotelSlug: hotel.slug,
      permissions: [],
      locale: "de",
      currency: hotel.currency,
      hotelLocale: hotel.locale,
      hotelName: hotel.name,
    };

    const lager = await prisma.warehouse.findFirstOrThrow({
      where: { code: CENTRAL_WAREHOUSE_CODE, hotelId },
    });
    lagerId = lager.id;
    const supplier = await prisma.supplier.findFirstOrThrow({
      where: { hotelId },
    });
    supplierId = supplier.id;

    const lime = await prisma.product.findFirstOrThrow({
      where: { sku: "BAR-LIME", hotelId },
    });
    limeId = lime.id;
    limePrice = lime.purchasePrice.toString();
    const cola = await prisma.product.findFirstOrThrow({
      where: { sku: "BEV-COKE-033", hotelId },
    });
    colaId = cola.id;
    colaPrice = cola.purchasePrice.toString();
  });

  afterAll(async () => {
    // Leave the seed prices as they were.
    await prisma.product.update({
      where: { id: limeId },
      data: { purchasePrice: limePrice },
    });
    await prisma.product.update({
      where: { id: colaId },
      data: { purchasePrice: colaPrice },
    });
    await prisma.$disconnect();
  });

  it("freezes the book quantity when a line is counted", async () => {
    await setStock(limeId, 20);
    const countId = await countOne(limeId, 18);

    const line = await prisma.inventoryCountItem.findFirstOrThrow({
      where: { countId, productId: limeId },
    });
    expect(Number(line.systemQty)).toBe(20);
    expect(Number(line.difference)).toBe(-2);

    // Sold after the shelf was counted, before the count is closed.
    await sell(limeId, 3);
    expect(await stockOf(limeId)).toBe(17);

    await close(countId);
    // The variance (−2) is booked onto today's stock, the sale is not lost.
    expect(await stockOf(limeId)).toBe(15);
  });

  it("does not book stock below zero at close", async () => {
    await setStock(limeId, 5);
    const countId = await countOne(limeId, 0);
    await sell(limeId, 2);

    await close(countId);
    expect(await stockOf(limeId)).toBe(0);

    const movement = await prisma.inventoryMovement.findFirstOrThrow({
      where: { referenceId: countId, type: "INVENTORY_ADJUSTMENT" },
    });
    expect(Number(movement.quantity)).toBe(-3);
    expect(movement.reason).toContain("auf 0 begrenzt");
  });

  it("cancels a count without touching stock", async () => {
    await setStock(limeId, 10);
    const countId = await countOne(limeId, 4);

    const cancelled = await cancelInventoryCount(user, countId);
    expect(cancelled.status).toBe("CANCELLED");
    expect(await stockOf(limeId)).toBe(10);

    await expect(closeInventoryCount(user, countId)).rejects.toThrow(
      "COUNT_NOT_EDITABLE"
    );
    await expect(
      countInventoryItem(user, countId, limeId, 1)
    ).rejects.toThrow("COUNT_NOT_EDITABLE");

    const audit = await prisma.auditLog.findFirst({
      where: { entityId: countId, action: "inventory.cancel" },
    });
    expect(audit?.organizationId).toBe(user.organizationId);
  });

  it("rejects negative counted quantities", async () => {
    const count = await createInventoryCount(user, {
      name: `Negative test ${Date.now()}`,
      productIds: [limeId],
    });
    await expect(
      countInventoryItem(user, count.id, limeId, -1)
    ).rejects.toThrow("INVALID_QUANTITY");
    await cancelInventoryCount(user, count.id);
  });

  it("counts liquids in bottles and values the variance per bottle", async () => {
    await setStock(colaId, 3300);
    const countId = await countOne(colaId, 9);

    const line = await prisma.inventoryCountItem.findFirstOrThrow({
      where: { countId, productId: colaId },
    });
    expect(Number(line.countedQty)).toBe(2970);
    expect(Number(line.difference)).toBe(-330);
    // One bottle missing, valued at the bottle price.
    expect(Number(line.valueDiff)).toBeCloseTo(-Number(colaPrice), 4);

    await close(countId);
    expect(await stockOf(colaId)).toBe(2970);
  });

  it("keeps the purchase price when a receipt has no price", async () => {
    await setStock(limeId, 10);
    await prisma.product.update({
      where: { id: limeId },
      data: { purchasePrice: 0.4 },
    });

    const free = await createGoodsReceipt(user, {
      supplierId,
      deliveryNoteNo: `DN-NOPRICE-${Date.now()}`,
      items: [
        {
          productId: limeId,
          qtyOrdered: 5,
          qtyDelivered: 5,
          qtyDamaged: 0,
          purchasePrice: 0,
        },
      ],
    });
    await confirmGoodsReceipt(user, free.id);
    let product = await prisma.product.findUniqueOrThrow({
      where: { id: limeId },
    });
    expect(Number(product.purchasePrice)).toBe(0.4);
    expect(await stockOf(limeId)).toBe(15);

    // 15 at 0.40 + 15 at 0.60 → 0.50
    const priced = await createGoodsReceipt(user, {
      supplierId,
      deliveryNoteNo: `DN-PRICE-${Date.now()}`,
      items: [
        {
          productId: limeId,
          qtyOrdered: 15,
          qtyDelivered: 15,
          qtyDamaged: 0,
          purchasePrice: 0.6,
        },
      ],
    });
    await confirmGoodsReceipt(user, priced.id);
    product = await prisma.product.findUniqueOrThrow({
      where: { id: limeId },
    });
    expect(Number(product.purchasePrice)).toBe(0.5);
  });

  it("books waste of a liquid in bottles", async () => {
    await setStock(colaId, 3300);
    const waste = await recordWaste(user, {
      productId: colaId,
      quantity: 1,
      reason: "DAMAGED",
    });
    expect(await stockOf(colaId)).toBe(2970);
    expect(Number(waste.costValue)).toBeCloseTo(Number(colaPrice), 4);
  });
});
