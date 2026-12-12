import { NextResponse } from "next/server";
import {
  assertPermission,
  getSessionUser,
  isNextResponse,
  jsonError,
} from "@/lib/api";
import { getAccessibleHotelIds, requireGroupAccount } from "@/lib/tenant";
import { prisma } from "@/lib/db";
import { hasPermission } from "@/lib/rbac";
import { inventoryScheduleSchema } from "@prize/validators";
import {
  buildInventoryCalendar,
  createInventorySchedule,
  listInventorySchedules,
} from "@/lib/inventory-schedules";

/** Group inventory calendar: schedules and live status per hotel. */
export async function GET() {
  try {
    const user = await getSessionUser();
    if (!user) return jsonError("Unauthorized", 401);
    requireGroupAccount(user);
    assertPermission(user, "inventory.view");

    const hotelIds = await getAccessibleHotelIds(user);
    const [hotels, schedules, calendar, categories] = await Promise.all([
      prisma.hotel.findMany({
        where: { id: { in: hotelIds } },
        select: { id: true, name: true, slug: true, city: true },
        orderBy: { name: "asc" },
      }),
      listInventorySchedules(user.organizationId),
      buildInventoryCalendar(user.organizationId, hotelIds),
      prisma.productCategory.findMany({
        where: { hotelId: { in: hotelIds } },
        select: { code: true, name: true },
        orderBy: { name: "asc" },
      }),
    ]);

    // Categories are per hotel; the schedule refers to them by code.
    const categoryCodes = new Map<string, string>();
    for (const c of categories) {
      if (!categoryCodes.has(c.code)) categoryCodes.set(c.code, c.name);
    }

    return NextResponse.json({
      hotels,
      schedules,
      calendar,
      categories: [...categoryCodes].map(([code, name]) => ({ code, name })),
      canManage: hasPermission(user, "hotels.manage"),
      now: new Date().toISOString(),
    });
  } catch (e) {
    if (isNextResponse(e)) return e;
    console.error(e);
    return jsonError("Server error", 500);
  }
}

export async function POST(req: Request) {
  try {
    const user = await getSessionUser();
    if (!user) return jsonError("Unauthorized", 401);
    requireGroupAccount(user);
    assertPermission(user, "hotels.manage");
    const parsed = inventoryScheduleSchema.safeParse(await req.json());
    if (!parsed.success) return jsonError("Validation failed", 400);
    const schedule = await createInventorySchedule(user, parsed.data);
    return NextResponse.json(schedule, { status: 201 });
  } catch (e) {
    if (isNextResponse(e)) return e;
    if (e instanceof Error) return jsonError(e.message, 400);
    return jsonError("Server error", 500);
  }
}
