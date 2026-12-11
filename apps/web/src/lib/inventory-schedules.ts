import { prisma } from "./db";
import type { SessionUser } from "./rbac";
import { writeAuditLog } from "./audit";
import {
  openPeriods,
  periodStatus,
  type InventoryPeriod,
  type PeriodStatus,
} from "./inventory-periods";
import type {
  InventoryCountTypeCode,
  InventoryFrequencyCode,
} from "@prize/types";

export type InventoryScheduleInput = {
  name: string;
  type: InventoryCountTypeCode;
  frequency: InventoryFrequencyCode;
  graceDays: number;
  categoryCodes: string[];
  hotelIds: string[];
  isActive: boolean;
};

async function assertOrgHotels(organizationId: string, hotelIds: string[]) {
  if (hotelIds.length === 0) return;
  const found = await prisma.hotel.count({
    where: { id: { in: hotelIds }, organizationId },
  });
  if (found !== new Set(hotelIds).size) throw new Error("HOTEL_NOT_FOUND");
}

function validate(input: InventoryScheduleInput) {
  if (input.type === "PARTIAL" && input.categoryCodes.length === 0) {
    throw new Error("PARTIAL_SCOPE_REQUIRED");
  }
}

export async function listInventorySchedules(organizationId: string) {
  return prisma.inventorySchedule.findMany({
    where: { organizationId },
    orderBy: [{ isActive: "desc" }, { name: "asc" }],
  });
}

export async function createInventorySchedule(
  user: SessionUser,
  input: InventoryScheduleInput
) {
  validate(input);
  await assertOrgHotels(user.organizationId, input.hotelIds);
  const schedule = await prisma.inventorySchedule.create({
    data: {
      organizationId: user.organizationId,
      createdById: user.id,
      name: input.name.trim(),
      type: input.type,
      frequency: input.frequency,
      graceDays: input.graceDays,
      categoryCodes: input.type === "PARTIAL" ? input.categoryCodes : [],
      hotelIds: [...new Set(input.hotelIds)],
      isActive: input.isActive,
    },
  });
  await writeAuditLog({
    organizationId: user.organizationId,
    accountType: user.accountType,
    userId: user.id,
    action: "inventory_schedule.create",
    entity: "InventorySchedule",
    entityId: schedule.id,
    newValue: input,
  });
  return schedule;
}

export async function updateInventorySchedule(
  user: SessionUser,
  id: string,
  input: InventoryScheduleInput
) {
  const existing = await prisma.inventorySchedule.findFirst({
    where: { id, organizationId: user.organizationId },
  });
  if (!existing) throw new Error("SCHEDULE_NOT_FOUND");
  validate(input);
  await assertOrgHotels(user.organizationId, input.hotelIds);
  const schedule = await prisma.inventorySchedule.update({
    where: { id },
    data: {
      name: input.name.trim(),
      type: input.type,
      frequency: input.frequency,
      graceDays: input.graceDays,
      categoryCodes: input.type === "PARTIAL" ? input.categoryCodes : [],
      hotelIds: [...new Set(input.hotelIds)],
      isActive: input.isActive,
    },
  });
  await writeAuditLog({
    organizationId: user.organizationId,
    accountType: user.accountType,
    userId: user.id,
    action: "inventory_schedule.update",
    entity: "InventorySchedule",
    entityId: id,
    oldValue: existing,
    newValue: input,
  });
  return schedule;
}

/** Delete a schedule; counts made for it keep their period key. */
export async function deleteInventorySchedule(user: SessionUser, id: string) {
  const existing = await prisma.inventorySchedule.findFirst({
    where: { id, organizationId: user.organizationId },
  });
  if (!existing) throw new Error("SCHEDULE_NOT_FOUND");
  await prisma.inventorySchedule.delete({ where: { id } });
  await writeAuditLog({
    organizationId: user.organizationId,
    accountType: user.accountType,
    userId: user.id,
    action: "inventory_schedule.delete",
    entity: "InventorySchedule",
    entityId: id,
    oldValue: { name: existing.name },
  });
}

export type CalendarCell = {
  hotelId: string;
  periodKey: string;
  status: PeriodStatus;
  dueAt: string;
  count: {
    id: string;
    name: string;
    status: string;
    countedCount: number;
    itemCount: number;
    closedAt: string | null;
  } | null;
};

export type CalendarSchedule = {
  id: string;
  name: string;
  type: string;
  frequency: string;
  graceDays: number;
  periods: { key: string; start: string; end: string; dueAt: string }[];
  cells: CalendarCell[];
};

function periodJson(p: InventoryPeriod) {
  return {
    key: p.key,
    start: p.start.toISOString(),
    end: p.end.toISOString(),
    dueAt: p.dueAt.toISOString(),
  };
}

/**
 * Status of every active schedule in every hotel it applies to, for the
 * previous and the current period.
 */
export async function buildInventoryCalendar(
  organizationId: string,
  hotelIds: string[],
  now = new Date()
): Promise<CalendarSchedule[]> {
  const schedules = await prisma.inventorySchedule.findMany({
    where: { organizationId, isActive: true },
    orderBy: { name: "asc" },
  });
  if (schedules.length === 0 || hotelIds.length === 0) return [];

  const counts = await prisma.inventoryCount.findMany({
    where: {
      hotelId: { in: hotelIds },
      scheduleId: { in: schedules.map((s) => s.id) },
      status: { not: "CANCELLED" },
    },
    select: {
      id: true,
      name: true,
      status: true,
      hotelId: true,
      scheduleId: true,
      periodKey: true,
      closedAt: true,
      createdAt: true,
      _count: { select: { items: true } },
    },
    orderBy: { createdAt: "desc" },
  });
  const counted = await prisma.inventoryCountItem.groupBy({
    by: ["countId"],
    where: { countId: { in: counts.map((c) => c.id) }, countedQty: { not: null } },
    _count: { _all: true },
  });
  const countedMap = new Map(counted.map((c) => [c.countId, c._count._all]));
  const byKey = new Map<string, (typeof counts)[number]>();
  for (const c of counts) {
    const key = `${c.scheduleId}|${c.hotelId}|${c.periodKey}`;
    if (!byKey.has(key)) byKey.set(key, c); // newest first
  }

  return schedules.map((s) => {
    const { previous, current } = openPeriods(
      s.frequency as InventoryFrequencyCode,
      now,
      s.graceDays
    );
    // Periods that ended before the schedule existed are not owed.
    const periods = [previous, current].filter((p) => p.end >= s.createdAt);
    const scheduleHotels =
      s.hotelIds.length > 0
        ? hotelIds.filter((h) => s.hotelIds.includes(h))
        : hotelIds;
    const cells: CalendarCell[] = [];
    for (const hotelId of scheduleHotels) {
      for (const period of periods) {
        const c = byKey.get(`${s.id}|${hotelId}|${period.key}`) ?? null;
        cells.push({
          hotelId,
          periodKey: period.key,
          status: periodStatus(period, c?.status ?? null, now),
          dueAt: period.dueAt.toISOString(),
          count: c
            ? {
                id: c.id,
                name: c.name,
                status: c.status,
                countedCount: countedMap.get(c.id) ?? 0,
                itemCount: c._count.items,
                closedAt: c.closedAt?.toISOString() ?? null,
              }
            : null,
        });
      }
    }
    return {
      id: s.id,
      name: s.name,
      type: s.type,
      frequency: s.frequency,
      graceDays: s.graceDays,
      periods: periods.map(periodJson),
      cells,
    };
  });
}

export type DueInventory = {
  scheduleId: string;
  scheduleName: string;
  type: string;
  frequency: string;
  periodKey: string;
  dueAt: string;
  status: PeriodStatus;
  countId: string | null;
};

/**
 * Schedule periods of one hotel that still need a count: the previous period
 * while it is not closed, and the current one once it is due.
 */
export async function dueInventoriesForHotel(
  organizationId: string,
  hotelId: string,
  now = new Date()
): Promise<DueInventory[]> {
  const calendar = await buildInventoryCalendar(organizationId, [hotelId], now);
  const due: DueInventory[] = [];
  for (const s of calendar) {
    for (const cell of s.cells) {
      if (cell.status === "CLOSED" || cell.status === "UPCOMING") continue;
      due.push({
        scheduleId: s.id,
        scheduleName: s.name,
        type: s.type,
        frequency: s.frequency,
        periodKey: cell.periodKey,
        dueAt: cell.dueAt,
        status: cell.status,
        countId: cell.count?.id ?? null,
      });
    }
  }
  return due.sort((a, b) => a.dueAt.localeCompare(b.dueAt));
}
