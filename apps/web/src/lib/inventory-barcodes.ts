import { Prisma } from "@prisma/client";
import { prisma } from "./db";
import { barcodeLookupVariants, normalizeBarcode } from "./barcode";
import { hasPermission, type SessionUser } from "./rbac";
import { assertSessionHotelId } from "./tenant";
import { writeAuditLog } from "./audit";

const COUNTING_STATUSES = ["IN_PROGRESS", "DRAFT"];
const MAX_PACK_QTY = 10000;

/** A code that identifies an article while counting. */
export type CountCode = {
  code: string;
  /** Counting units one scan stands for (24 for a case of 24). */
  packQty: number;
  /** Learned during a count (an extra code), not the article's own field. */
  learned: boolean;
};

/** Raised when a code already belongs to another article. */
export class BarcodeTakenError extends Error {
  constructor(public productName: string) {
    super("BARCODE_TAKEN");
  }
}

function isUniqueError(e: unknown) {
  return (
    e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002"
  );
}

/**
 * Every code of the given articles: their barcode, EAN and article number,
 * plus the extra codes learned for them. The counting phone matches scans
 * against this list, so it also works without a connection.
 */
export async function countCodesByProduct(
  hotelId: string,
  products: {
    id: string;
    barcode: string | null;
    ean: string | null;
    sku: string;
  }[]
): Promise<Map<string, CountCode[]>> {
  const map = new Map<string, CountCode[]>();
  const add = (productId: string, code: CountCode) => {
    const list = map.get(productId) ?? [];
    if (!list.some((c) => c.code === code.code)) list.push(code);
    map.set(productId, list);
  };
  for (const p of products) {
    for (const raw of [p.barcode, p.ean, p.sku]) {
      const code = raw ? normalizeBarcode(raw) : "";
      if (code) add(p.id, { code, packQty: 1, learned: false });
    }
  }
  if (products.length === 0) return map;
  const extra = await prisma.productBarcode.findMany({
    where: { hotelId, productId: { in: products.map((p) => p.id) } },
    orderBy: { createdAt: "asc" },
  });
  for (const b of extra) {
    add(b.productId, {
      code: b.code,
      packQty: Number(b.packQty),
      learned: true,
    });
  }
  return map;
}

/** True when the article can be found by scanning (a real barcode, not only its number). */
export function hasScanCode(codes: CountCode[] | undefined, sku: string) {
  const own = normalizeBarcode(sku);
  return (codes ?? []).some((c) => c.code !== own);
}

/**
 * The article behind a scanned code while counting. Unlike the till lookup
 * this also finds case codes, with how many units one scan stands for.
 */
export async function findCountBarcode(hotelId: string, raw: string) {
  const normalized = normalizeBarcode(raw);
  if (!normalized) return null;
  const codes = barcodeLookupVariants(normalized);
  const product = await prisma.product.findFirst({
    where: {
      hotelId,
      OR: [
        { barcode: { in: codes } },
        { ean: { in: codes } },
        { sku: { in: codes } },
      ],
    },
    include: { category: { select: { id: true, name: true } } },
  });
  if (product) return { product, packQty: 1, learned: false };
  const extra = await prisma.productBarcode.findFirst({
    where: { hotelId, code: { in: codes } },
    include: {
      product: { include: { category: { select: { id: true, name: true } } } },
    },
  });
  if (!extra) return null;
  return {
    product: extra.product,
    packQty: Number(extra.packQty),
    learned: true,
  };
}

export type LearnBarcodeInput = {
  code: string;
  productId: string;
  packQty?: number;
};

/**
 * Link a scanned code to an article during a count, so the next count finds
 * it by scanning. A single-article code also fills the article's own barcode
 * field when that is still empty.
 */
export async function learnBarcode(
  user: SessionUser,
  countId: string,
  input: LearnBarcodeInput
) {
  assertSessionHotelId(user);
  const hotelId = user.hotelId;
  const code = normalizeBarcode(input.code);
  if (!code || code.length > 64) throw new Error("INVALID_BARCODE");
  const packQty = input.packQty ?? 1;
  if (!Number.isFinite(packQty) || packQty <= 0 || packQty > MAX_PACK_QTY) {
    throw new Error("INVALID_PACK_QTY");
  }

  const count = await prisma.inventoryCount.findFirst({
    where: { id: countId, hotelId },
    select: { id: true, status: true },
  });
  if (!count) throw new Error("COUNT_NOT_FOUND");
  if (!COUNTING_STATUSES.includes(count.status)) {
    throw new Error("COUNT_NOT_EDITABLE");
  }

  const product = await prisma.product.findFirst({
    where: { id: input.productId, hotelId },
  });
  if (!product) throw new Error("PRODUCT_NOT_FOUND");
  if (!product.isActive) throw new Error("PRODUCT_INACTIVE");

  const existing = await findCountBarcode(hotelId, code);
  if (existing) {
    if (existing.product.id !== product.id) {
      throw new BarcodeTakenError(existing.product.name);
    }
    if (existing.packQty !== packQty) throw new Error("BARCODE_ALREADY_LINKED");
    return { status: "exists" as const, barcode: null };
  }

  const copyToProduct = packQty === 1 && !product.barcode;
  try {
    const barcode = await prisma.$transaction(async (tx) => {
      const row = await tx.productBarcode.create({
        data: {
          hotelId,
          productId: product.id,
          code,
          packQty,
          source: "INVENTORY",
          countId,
          copiedToProduct: copyToProduct,
          createdById: user.id,
        },
      });
      if (copyToProduct) {
        await tx.product.update({
          where: { id: product.id },
          data: { barcode: code },
        });
      }
      return row;
    });
    await writeAuditLog({
      organizationId: user.organizationId,
      accountType: user.accountType,
      hotelId,
      userId: user.id,
      action: "inventory.barcode.learn",
      entity: "Product",
      entityId: product.id,
      newValue: { code, packQty, countId, copiedToProduct: copyToProduct },
    });
    return { status: "saved" as const, barcode };
  } catch (e) {
    if (isUniqueError(e)) throw new Error("BARCODE_TAKEN");
    throw e;
  }
}

/**
 * Undo a code learned in this count: whoever learned it, or a reviewer.
 * The article's own barcode field is cleared again if it was filled by it.
 */
export async function removeLearnedBarcode(
  user: SessionUser,
  countId: string,
  barcodeId: string
) {
  assertSessionHotelId(user);
  const hotelId = user.hotelId;
  const row = await prisma.productBarcode.findFirst({
    where: { id: barcodeId, hotelId, countId },
  });
  if (!row) throw new Error("BARCODE_NOT_FOUND");
  const mayRemove =
    row.createdById === user.id ||
    hasPermission(user, "inventory.close") ||
    hasPermission(user, "inventory.approve_high");
  if (!mayRemove) throw new Error("FORBIDDEN");

  await prisma.$transaction(async (tx) => {
    await tx.productBarcode.delete({ where: { id: row.id } });
    if (row.copiedToProduct) {
      await tx.product.updateMany({
        where: { id: row.productId, barcode: row.code },
        data: { barcode: null },
      });
    }
  });
  await writeAuditLog({
    organizationId: user.organizationId,
    accountType: user.accountType,
    hotelId,
    userId: user.id,
    action: "inventory.barcode.remove",
    entity: "Product",
    entityId: row.productId,
    oldValue: { code: row.code, packQty: Number(row.packQty), countId },
  });
  return { id: row.id };
}

/** Codes learned during one count, newest first. */
export async function listLearnedBarcodes(hotelId: string, countId: string) {
  const rows = await prisma.productBarcode.findMany({
    where: { hotelId, countId },
    include: {
      product: { select: { id: true, name: true, sku: true } },
      createdBy: { select: { id: true, name: true } },
    },
    orderBy: { createdAt: "desc" },
  });
  return rows.map((r) => ({
    id: r.id,
    code: r.code,
    packQty: Number(r.packQty),
    productId: r.product.id,
    productName: r.product.name,
    sku: r.product.sku,
    userId: r.createdBy?.id ?? null,
    userName: r.createdBy?.name ?? null,
    createdAt: r.createdAt,
  }));
}
