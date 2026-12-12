import { Prisma } from "@prisma/client";
import { prisma } from "./db";
import type { SessionUser } from "./rbac";
import { assertSessionHotelId } from "./tenant";
import { writeAuditLog } from "./audit";

type Db = Prisma.TransactionClient | typeof prisma;

/** Every hotel starts with these; they can be renamed or switched off. */
export const DEFAULT_COST_CENTERS = [
  { code: "BAR", name: "Bar" },
  { code: "KITCHEN", name: "Küche" },
  { code: "BREAKFAST", name: "Frühstück" },
  { code: "MINIBAR", name: "Minibar" },
] as const;

/** Create the default cost centers once, for a hotel that has none yet. */
export async function ensureDefaultCostCenters(hotelId: string, db: Db = prisma) {
  if ((await db.costCenter.count({ where: { hotelId } })) > 0) return;
  await db.costCenter.createMany({
    data: DEFAULT_COST_CENTERS.map((c, i) => ({ hotelId, code: c.code, name: c.name, sortOrder: i })),
    skipDuplicates: true,
  });
}

export async function listCostCenters(hotelId: string, includeInactive = false) {
  return prisma.costCenter.findMany({
    where: { hotelId, ...(includeInactive ? {} : { isActive: true }) },
    orderBy: [{ sortOrder: "asc" }, { name: "asc" }],
    select: { id: true, code: true, name: true, sortOrder: true, isActive: true, targetCostPercent: true },
  });
}

/** Cost centers plus which till and which article group books to which. */
export async function loadCostCenterSettings(hotelId: string) {
  const [items, registers, categories] = await Promise.all([
    listCostCenters(hotelId, true),
    prisma.cashRegister.findMany({
      where: { hotelId, isActive: true },
      orderBy: { name: "asc" },
      select: { id: true, name: true, costCenterId: true },
    }),
    prisma.productCategory.findMany({
      where: { hotelId },
      orderBy: [{ sortOrder: "asc" }, { name: "asc" }],
      select: { id: true, name: true, costCenterId: true },
    }),
  ]);
  return { items, registers, categories };
}

/** BAR_2 style code from a name, unique within the hotel. */
async function freeCode(hotelId: string, name: string) {
  const base =
    name
      .normalize("NFKD")
      .replace(/[̀-ͯ]/g, "")
      .toUpperCase()
      .replace(/[^A-Z0-9]+/g, "_")
      .replace(/^_+|_+$/g, "")
      .slice(0, 30) || "CC";
  const taken = new Set(
    (
      await prisma.costCenter.findMany({
        where: { hotelId, code: { startsWith: base } },
        select: { code: true },
      })
    ).map((c) => c.code)
  );
  if (!taken.has(base)) return base;
  let n = 2;
  while (taken.has(`${base}_${n}`)) n++;
  return `${base}_${n}`;
}

async function nameTaken(hotelId: string, name: string, exceptId?: string) {
  const same = await prisma.costCenter.findFirst({
    where: {
      hotelId,
      name: { equals: name, mode: "insensitive" },
      ...(exceptId ? { id: { not: exceptId } } : {}),
    },
    select: { id: true },
  });
  return Boolean(same);
}

export async function createCostCenter(
  user: SessionUser,
  input: { name: string; sortOrder?: number }
) {
  assertSessionHotelId(user);
  const name = input.name.trim();
  if (await nameTaken(user.hotelId, name)) throw new Error("COST_CENTER_EXISTS");
  const center = await prisma.costCenter.create({
    data: {
      hotelId: user.hotelId,
      code: await freeCode(user.hotelId, name),
      name,
      sortOrder: input.sortOrder ?? 0,
    },
  });
  await writeAuditLog({
    organizationId: user.organizationId,
    accountType: user.accountType,
    hotelId: user.hotelId,
    userId: user.id,
    action: "cost_center.create",
    entity: "CostCenter",
    entityId: center.id,
    newValue: { name: center.name, code: center.code },
  });
  return center;
}

/** Rename or switch off. There is no delete: old bookings keep their cost center. */
export async function updateCostCenter(
  user: SessionUser,
  id: string,
  input: { name?: string; sortOrder?: number; isActive?: boolean; targetCostPercent?: number | null }
) {
  assertSessionHotelId(user);
  const center = await prisma.costCenter.findFirst({ where: { id, hotelId: user.hotelId } });
  if (!center) throw new Error("COST_CENTER_NOT_FOUND");
  const name = input.name?.trim();
  if (name && (await nameTaken(user.hotelId, name, center.id))) {
    throw new Error("COST_CENTER_EXISTS");
  }
  const updated = await prisma.costCenter.update({
    where: { id: center.id },
    data: {
      ...(name ? { name } : {}),
      ...(input.sortOrder !== undefined ? { sortOrder: input.sortOrder } : {}),
      ...(input.isActive !== undefined ? { isActive: input.isActive } : {}),
      ...(input.targetCostPercent !== undefined ? { targetCostPercent: input.targetCostPercent } : {}),
    },
  });
  await writeAuditLog({
    organizationId: user.organizationId,
    accountType: user.accountType,
    hotelId: user.hotelId,
    userId: user.id,
    action: "cost_center.update",
    entity: "CostCenter",
    entityId: center.id,
    oldValue: {
      name: center.name,
      sortOrder: center.sortOrder,
      isActive: center.isActive,
      targetCostPercent: center.targetCostPercent == null ? null : Number(center.targetCostPercent),
    },
    newValue: input,
  });
  return updated;
}

/** Which cost center a till or an article group books its consumption to. */
export async function assignCostCenter(
  user: SessionUser,
  input: { kind: "register" | "category"; id: string; costCenterId: string | null }
) {
  assertSessionHotelId(user);
  const costCenterId = await resolveCostCenterId(user.hotelId, input.costCenterId);
  if (input.kind === "register") {
    const register = await prisma.cashRegister.findFirst({
      where: { id: input.id, hotelId: user.hotelId },
    });
    if (!register) throw new Error("REGISTER_NOT_FOUND");
    await prisma.cashRegister.update({ where: { id: register.id }, data: { costCenterId } });
  } else {
    const category = await prisma.productCategory.findFirst({
      where: { id: input.id, hotelId: user.hotelId },
    });
    if (!category) throw new Error("CATEGORY_NOT_FOUND");
    await prisma.productCategory.update({ where: { id: category.id }, data: { costCenterId } });
  }
  await writeAuditLog({
    organizationId: user.organizationId,
    accountType: user.accountType,
    hotelId: user.hotelId,
    userId: user.id,
    action: "cost_center.assign",
    entity: input.kind === "register" ? "CashRegister" : "ProductCategory",
    entityId: input.id,
    newValue: { costCenterId },
  });
  return { id: input.id, costCenterId };
}

/**
 * A cost center chosen in a form: it must be an active one of this hotel.
 * undefined stays undefined (let the booking decide), null means none.
 */
export async function resolveCostCenterId<T extends string | null | undefined>(
  hotelId: string,
  id: T,
  db: Db = prisma
): Promise<T> {
  if (id == null) return id;
  const center = await db.costCenter.findFirst({
    where: { id, hotelId, isActive: true },
    select: { id: true },
  });
  if (!center) throw new Error("COST_CENTER_NOT_FOUND");
  return id;
}

/** The active cost center with this code, e.g. MINIBAR. */
export async function costCenterIdByCode(hotelId: string, code: string, db: Db = prisma) {
  const center = await db.costCenter.findFirst({
    where: { hotelId, code, isActive: true },
    select: { id: true },
  });
  return center?.id ?? null;
}
