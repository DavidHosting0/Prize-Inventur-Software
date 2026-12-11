import { Prisma } from "@prisma/client";
import { prisma } from "./db";
import type { SessionUser } from "./rbac";
import { assertSessionHotelId } from "./tenant";
import { writeAuditLog } from "./audit";

export async function listInventoryZones(hotelId: string, includeInactive = false) {
  return prisma.inventoryZone.findMany({
    where: { hotelId, ...(includeInactive ? {} : { isActive: true }) },
    orderBy: [{ sortOrder: "asc" }, { name: "asc" }],
    select: { id: true, name: true, sortOrder: true, isActive: true },
  });
}

function isUniqueError(e: unknown) {
  return e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002";
}

export async function createInventoryZone(
  user: SessionUser,
  input: { name: string; sortOrder?: number }
) {
  assertSessionHotelId(user);
  try {
    const zone = await prisma.inventoryZone.create({
      data: {
        hotelId: user.hotelId,
        name: input.name.trim(),
        sortOrder: input.sortOrder ?? 0,
      },
    });
    await writeAuditLog({
      organizationId: user.organizationId,
      accountType: user.accountType,
      hotelId: user.hotelId,
      userId: user.id,
      action: "inventory_zone.create",
      entity: "InventoryZone",
      entityId: zone.id,
      newValue: { name: zone.name },
    });
    return zone;
  } catch (e) {
    if (isUniqueError(e)) throw new Error("ZONE_EXISTS");
    throw e;
  }
}

export async function updateInventoryZone(
  user: SessionUser,
  zoneId: string,
  input: { name?: string; sortOrder?: number; isActive?: boolean }
) {
  assertSessionHotelId(user);
  const zone = await prisma.inventoryZone.findFirst({
    where: { id: zoneId, hotelId: user.hotelId },
  });
  if (!zone) throw new Error("ZONE_NOT_FOUND");
  try {
    const updated = await prisma.inventoryZone.update({
      where: { id: zone.id },
      data: {
        ...(input.name !== undefined ? { name: input.name.trim() } : {}),
        ...(input.sortOrder !== undefined ? { sortOrder: input.sortOrder } : {}),
        ...(input.isActive !== undefined ? { isActive: input.isActive } : {}),
      },
    });
    await writeAuditLog({
      organizationId: user.organizationId,
      accountType: user.accountType,
      hotelId: user.hotelId,
      userId: user.id,
      action: "inventory_zone.update",
      entity: "InventoryZone",
      entityId: zone.id,
      oldValue: { name: zone.name, sortOrder: zone.sortOrder, isActive: zone.isActive },
      newValue: input,
    });
    return updated;
  } catch (e) {
    if (isUniqueError(e)) throw new Error("ZONE_EXISTS");
    throw e;
  }
}

/** Delete a zone; a zone with counts in its history is only deactivated. */
export async function deleteInventoryZone(user: SessionUser, zoneId: string) {
  assertSessionHotelId(user);
  const zone = await prisma.inventoryZone.findFirst({
    where: { id: zoneId, hotelId: user.hotelId },
    include: { _count: { select: { entries: true } } },
  });
  if (!zone) throw new Error("ZONE_NOT_FOUND");
  const used = zone._count.entries > 0;
  if (used) {
    await prisma.inventoryZone.update({
      where: { id: zone.id },
      data: { isActive: false },
    });
  } else {
    await prisma.inventoryZone.delete({ where: { id: zone.id } });
  }
  await writeAuditLog({
    organizationId: user.organizationId,
    accountType: user.accountType,
    hotelId: user.hotelId,
    userId: user.id,
    action: used ? "inventory_zone.deactivate" : "inventory_zone.delete",
    entity: "InventoryZone",
    entityId: zone.id,
    oldValue: { name: zone.name },
  });
  return { deleted: !used };
}
