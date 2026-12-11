import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { PrismaClient } from "@prisma/client";
import {
  cancelInventoryCount,
  countInventoryItem,
  createInventoryCount,
  deleteCountEntry,
} from "./inventory";
import {
  BarcodeTakenError,
  countCodesByProduct,
  findCountBarcode,
  learnBarcode,
  removeLearnedBarcode,
} from "./inventory-barcodes";
import { findProductByBarcode, findProductOrPackByBarcode } from "./barcode";
import { buildReviewLines, rematchLine } from "./delivery-note-match";
import { loadCountLive } from "./inventory-live";
import type { SessionUser } from "./rbac";

const prisma = new PrismaClient();

/**
 * Counting together against the seeded dev database: several people in one
 * zone, removing an entry, learning barcodes during the first count and the
 * supervisor's live view.
 */
describe("shared counting and barcode learning", () => {
  let admin: SessionUser;
  let bar: SessionUser;
  let hotelId: string;
  let zoneId: string;
  let zoneName: string;
  /** Article without any code (cleared for the test, restored afterwards). */
  let plainId: string;
  let plainName: string;
  let limeId: string;
  const original = new Map<string, { barcode: string | null; ean: string | null }>();
  const countIds: string[] = [];
  const stamp = Date.now().toString().slice(-10);
  const code = (n: number) => `29${stamp}${n}`;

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

  async function newCount(productIds: string[]) {
    const count = await createInventoryCount(admin, {
      name: `Gemeinsam-Test ${Date.now()}`,
      type: "PARTIAL",
      productIds,
    });
    countIds.push(count.id);
    return count.id;
  }

  async function line(countId: string, productId: string) {
    return prisma.inventoryCountItem.findUniqueOrThrow({
      where: { countId_productId: { countId, productId } },
    });
  }

  beforeAll(async () => {
    const hotel = await prisma.hotel.findUniqueOrThrow({ where: { slug: "bern" } });
    hotelId = hotel.id;
    admin = await sessionFor("admin@demo-hotel.ch", hotel);
    bar = await sessionFor("bar@demo-hotel.ch", hotel);

    const plain = await prisma.product.findFirstOrThrow({ where: { sku: "BF-BUTTER", hotelId } });
    const lime = await prisma.product.findFirstOrThrow({ where: { sku: "BAR-LIME", hotelId } });
    plainId = plain.id;
    plainName = plain.name;
    limeId = lime.id;
    for (const p of [plain, lime]) original.set(p.id, { barcode: p.barcode, ean: p.ean });
    // A first count: these articles have no barcode yet.
    await prisma.product.updateMany({
      where: { id: { in: [plainId, limeId] } },
      data: { barcode: null, ean: null },
    });

    zoneName = `Test-Keller-${stamp}`;
    zoneId = (await prisma.inventoryZone.create({ data: { hotelId, name: zoneName } })).id;
  });

  afterAll(async () => {
    await prisma.productBarcode.deleteMany({ where: { countId: { in: countIds } } });
    for (const [id, codes] of original) {
      await prisma.product.update({ where: { id }, data: codes });
    }
    for (const id of countIds) {
      const c = await prisma.inventoryCount.findUnique({ where: { id } });
      if (c && c.status !== "CLOSED" && c.status !== "CANCELLED") {
        await cancelInventoryCount(admin, id);
      }
    }
    await prisma.inventoryCountEntry.updateMany({ where: { zoneId }, data: { zoneId: null } });
    await prisma.inventoryZone.delete({ where: { id: zoneId } });
    await prisma.$disconnect();
  });

  it("adds up several people in the same zone; each corrects only their own count", async () => {
    const countId = await newCount([plainId]);
    await countInventoryItem(admin, countId, plainId, 3, zoneId);
    await countInventoryItem(bar, countId, plainId, 2, zoneId);
    expect(Number((await line(countId, plainId)).countedQty)).toBe(5);

    // The bar corrects its count: the admin's count stays.
    await countInventoryItem(bar, countId, plainId, 4, zoneId);
    const item = await line(countId, plainId);
    expect(Number(item.countedQty)).toBe(7);
    expect(await prisma.inventoryCountEntry.count({ where: { itemId: item.id } })).toBe(2);
  });

  it("removes an entry and adds the rest up again; with none left the line is open", async () => {
    const countId = await newCount([plainId]);
    await countInventoryItem(admin, countId, plainId, 3, zoneId);
    await countInventoryItem(bar, countId, plainId, 2, zoneId);
    const item = await line(countId, plainId);
    const entries = await prisma.inventoryCountEntry.findMany({ where: { itemId: item.id } });
    const barEntry = entries.find((e) => e.userId === bar.id)!;
    const adminEntry = entries.find((e) => e.userId === admin.id)!;

    await deleteCountEntry(admin, countId, barEntry.id);
    expect(Number((await line(countId, plainId)).countedQty)).toBe(3);

    await deleteCountEntry(admin, countId, adminEntry.id);
    const open = await line(countId, plainId);
    expect(open.countedQty).toBeNull();
    expect(open.difference).toBeNull();

    await countInventoryItem(admin, countId, plainId, 1, zoneId);
    const again = await prisma.inventoryCountEntry.findFirstOrThrow({ where: { itemId: item.id } });
    await cancelInventoryCount(admin, countId);
    await expect(deleteCountEntry(admin, countId, again.id)).rejects.toThrow("COUNT_NOT_EDITABLE");
  });

  it("learns a barcode during the count, finds it next time and can undo it", async () => {
    const countId = await newCount([plainId]);

    const single = await learnBarcode(bar, countId, { code: code(1), productId: plainId });
    expect(single.status).toBe("saved");
    expect(single.barcode?.copiedToProduct).toBe(true);
    // The article's own field was empty, so it now has the code too.
    expect((await prisma.product.findUniqueOrThrow({ where: { id: plainId } })).barcode).toBe(code(1));
    expect((await findCountBarcode(hotelId, code(1)))?.product.id).toBe(plainId);
    expect((await findProductByBarcode(hotelId, code(1)))?.id).toBe(plainId);

    // A case of 24: found while counting, not at the till.
    const pack = await learnBarcode(bar, countId, { code: code(2), productId: plainId, packQty: 24 });
    expect(pack.barcode?.copiedToProduct).toBe(false);
    expect((await findCountBarcode(hotelId, code(2)))?.packQty).toBe(24);
    expect(await findProductByBarcode(hotelId, code(2))).toBeNull();
    expect((await learnBarcode(bar, countId, { code: code(2), productId: plainId, packQty: 24 })).status).toBe("exists");

    // A code belongs to one article only.
    await expect(learnBarcode(bar, countId, { code: code(1), productId: limeId })).rejects.toThrow(BarcodeTakenError);
    try {
      await learnBarcode(bar, countId, { code: code(1), productId: limeId });
    } catch (e) {
      expect((e as BarcodeTakenError).productName).toBe(plainName);
    }

    const plain = await prisma.product.findUniqueOrThrow({ where: { id: plainId } });
    const codes = (await countCodesByProduct(hotelId, [plain])).get(plainId) ?? [];
    expect(codes.map((c) => c.code)).toEqual(expect.arrayContaining([code(1), code(2)]));
    expect(codes.find((c) => c.code === code(2))?.packQty).toBe(24);

    // Undo: only whoever learned it, or a reviewer.
    const adminRow = await learnBarcode(admin, countId, { code: code(3), productId: plainId });
    await expect(removeLearnedBarcode(bar, countId, adminRow.barcode!.id)).rejects.toThrow("FORBIDDEN");
    await removeLearnedBarcode(bar, countId, single.barcode!.id);
    expect((await prisma.product.findUniqueOrThrow({ where: { id: plainId } })).barcode).toBeNull();
    expect(await findCountBarcode(hotelId, code(1))).toBeNull();
    await removeLearnedBarcode(admin, countId, pack.barcode!.id);
    expect(await findCountBarcode(hotelId, code(2))).toBeNull();
  });

  it("receives a case with all its units: scan and delivery note", async () => {
    const countId = await newCount([plainId]);
    await learnBarcode(bar, countId, { code: code(6), productId: plainId });
    await learnBarcode(bar, countId, { code: code(7), productId: plainId, packQty: 24 });

    // Scanning at the receiving desk: a case is the article with 24 units.
    expect(await findProductOrPackByBarcode(hotelId, code(6))).toMatchObject({ packQty: 1, product: { id: plainId } });
    expect(await findProductOrPackByBarcode(hotelId, code(7))).toMatchObject({ packQty: 24, product: { id: plainId } });
    // The till still only knows single items.
    expect(await findProductByBarcode(hotelId, code(7))).toBeNull();
    expect(await findProductOrPackByBarcode(hotelId, "0000000000000")).toBeNull();

    // A delivery note lists 2 cases at 48.00 a case: 48 units at 2.00.
    const [line] = await buildReviewLines({
      hotelId,
      lines: [{ productName: "Butter Karton", ean: code(7), quantity: 2, unit: "Karton", purchasePrice: 48 }],
    });
    expect(line).toMatchObject({
      productId: plainId,
      matchMethod: "ean_case",
      quantity: 48,
      purchasePrice: 2,
      packQty: 24,
    });
    expect(line!.unit).not.toBe("CARTON");

    // Matching the line again does not convert it twice.
    const again = await rematchLine(hotelId, line!);
    expect(again).toMatchObject({ productId: plainId, quantity: 48, purchasePrice: 2, packQty: 24 });

    // A single item's code on the note stays as it is.
    const [single] = await buildReviewLines({
      hotelId,
      lines: [{ productName: "Butter", ean: code(6), quantity: 5, purchasePrice: 2 }],
    });
    expect(single).toMatchObject({ productId: plainId, quantity: 5, purchasePrice: 2, packQty: null });
  });

  it("only learns while the count is open", async () => {
    const countId = await newCount([plainId]);
    await cancelInventoryCount(admin, countId);
    await expect(learnBarcode(bar, countId, { code: code(4), productId: plainId })).rejects.toThrow("COUNT_NOT_EDITABLE");
  });

  it("shows the supervisor who counts where, what may be double and what is open", async () => {
    const countId = await newCount([plainId, limeId]);
    await countInventoryItem(admin, countId, plainId, 2, zoneId);
    await countInventoryItem(bar, countId, plainId, 1, zoneId);
    await learnBarcode(bar, countId, { code: code(5), productId: limeId });

    const live = await loadCountLive(admin, countId);
    expect(live).not.toBeNull();
    expect(live!.totals.items).toBe(2);
    expect(live!.totals.counted).toBe(1);
    expect(live!.totals.entries).toBe(2);
    expect(live!.totals.activeCounters).toBe(2);
    expect(live!.counters.map((c) => c.name).sort()).toEqual([admin.name, bar.name].sort());
    expect(live!.zones).toHaveLength(1);
    expect(live!.zones[0]!.name).toBe(zoneName);
    expect(live!.doubles).toHaveLength(1);
    expect(live!.doubles[0]!.entries).toHaveLength(2);
    expect(live!.open.map((o) => o.itemId)).toEqual([(await line(countId, limeId)).id]);
    expect(live!.open[0]!.hasCode).toBe(true);
    expect(live!.learned.map((l) => l.code)).toEqual([code(5)]);
    expect(live!.feed).toHaveLength(2);
  });
});
