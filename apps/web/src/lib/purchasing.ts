import { Prisma } from "@prisma/client";
import { prisma } from "./db";
import { writeAuditLog } from "./audit";
import type { SessionUser } from "./rbac";
import { assertSessionHotelId } from "./tenant";
import { loadReorderPlan } from "./reorder";

export async function createPurchaseOrder(
  user: SessionUser,
  input: {
    supplierId: string;
    items: { productId: string; quantityOrdered: number; unitPrice: number }[];
  }
) {
  assertSessionHotelId(user);
  const supplier = await prisma.supplier.findFirst({
    where: { id: input.supplierId, hotelId: user.hotelId },
  });
  if (!supplier) throw new Error("SUPPLIER_NOT_FOUND");
  if (!input.items.length) throw new Error("NO_ITEMS");

  const po = await prisma.purchaseOrder.create({
    data: {
      hotelId: user.hotelId,
      supplierId: input.supplierId,
      status: "DRAFT",
      items: {
        create: input.items.map((i) => ({
          productId: i.productId,
          quantityOrdered: new Prisma.Decimal(i.quantityOrdered),
          unitPrice: new Prisma.Decimal(i.unitPrice),
        })),
      },
    },
    include: {
      items: { include: { product: true } },
      supplier: true,
    },
  });

  await writeAuditLog({
    hotelId: user.hotelId,
    organizationId: user.organizationId,
    accountType: user.accountType,
    userId: user.id,
    action: "purchaseOrder.create",
    entity: "PurchaseOrder",
    entityId: po.id,
    newValue: { status: "DRAFT", items: po.items.length },
  });

  return po;
}

export async function submitPurchaseOrder(user: SessionUser, id: string) {
  assertSessionHotelId(user);
  const po = await prisma.purchaseOrder.findFirst({
    where: { id, hotelId: user.hotelId },
  });
  if (!po) throw new Error("PO_NOT_FOUND");
  if (po.status !== "DRAFT") throw new Error("PO_NOT_DRAFT");

  const updated = await prisma.purchaseOrder.update({
    where: { id },
    data: { status: "ORDERED", orderedAt: new Date() },
    include: { items: { include: { product: true } }, supplier: true },
  });

  await writeAuditLog({
    hotelId: user.hotelId,
    organizationId: user.organizationId,
    accountType: user.accountType,
    userId: user.id,
    action: "purchaseOrder.submit",
    entity: "PurchaseOrder",
    entityId: id,
    oldValue: { status: "DRAFT" },
    newValue: { status: "ORDERED" },
  });

  return updated;
}

/**
 * Flat list of order suggestions in purchase units (bottles for liquids),
 * from the same plan as the reorder page.
 */
export async function getOrderSuggestions(user: SessionUser) {
  assertSessionHotelId(user);
  const plan = await loadReorderPlan(user.hotelId);
  return plan.groups.flatMap((g) =>
    g.lines.map((l) => ({
      productId: l.productId,
      name: l.name,
      sku: l.sku,
      unit: l.unit,
      currentStock: l.stock,
      minStock: l.minStock,
      optimalStock: l.optimalStock,
      suggestedQty: l.suggestedQty,
      purchasePrice: l.unitPrice,
      supplierId: g.supplierId,
    }))
  );
}
