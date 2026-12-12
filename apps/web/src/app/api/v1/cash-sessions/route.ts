import { NextResponse } from "next/server";
import {
  assertPermission,
  getSessionUser,
  isNextResponse,
  jsonError,
} from "@/lib/api";
import { requireHotelContext } from "@/lib/tenant";
import { prisma } from "@/lib/db";
import { cashCloseSchema } from "@prize/validators";
import { writeAuditLog } from "@/lib/audit";
import { startOfDay } from "date-fns";
import type { Prisma } from "@prisma/client";

type BrandTotal = { brand: string; count: number; amount: number };

function brandTotals(payments: { cardBrand: string | null; amount: unknown }[]): BrandTotal[] {
  const map = new Map<string, BrandTotal>();
  for (const p of payments) {
    const brand = p.cardBrand?.trim() || "—";
    const row = map.get(brand) ?? { brand, count: 0, amount: 0 };
    row.count += 1;
    row.amount = Math.round((row.amount + Number(p.amount)) * 100) / 100;
    map.set(brand, row);
  }
  return [...map.values()].sort((a, b) => b.amount - a.amount);
}

export async function GET() {
  try {
    const user = await getSessionUser();
    if (!user) return jsonError("Unauthorized", 401);
    assertPermission(user, "cash.close");
    const { hotelId } = await requireHotelContext(user);

    const session = await prisma.cashSession.findFirst({
      where: {
        status: "OPEN",
        cashRegister: { hotelId: hotelId },
      },
      include: {
        cashRegister: true,
        openedBy: { select: { id: true, name: true } },
      },
      orderBy: { openedAt: "desc" },
    });

    if (!session) {
      return NextResponse.json({ session: null, totals: null });
    }

    const [payments, refunds] = await Promise.all([
      prisma.payment.findMany({
        where: {
          sale: {
            hotelId: hotelId,
            status: "PAID",
            cashSessionId: session.id,
          },
        },
        select: { method: true, amount: true, saleId: true, cardBrand: true },
      }),
      prisma.refund.findMany({
        where: { sale: { hotelId: hotelId, cashSessionId: session.id } },
        select: { amount: true },
      }),
    ]);

    const totals = { CASH: 0, CARD: 0, CARD_OFFLINE: 0, TWINT: 0, OFFLINE: 0, OTHER: 0, TOTAL: 0 };
    const counts = { CASH: 0, CARD: 0, CARD_OFFLINE: 0, TWINT: 0, OFFLINE: 0, OTHER: 0 };
    for (const p of payments) {
      totals[p.method] += Number(p.amount);
      totals.TOTAL += Number(p.amount);
      counts[p.method] += 1;
    }

    return NextResponse.json({
      session,
      totals,
      counts,
      salesCount: new Set(payments.map((p) => p.saleId)).size,
      // Offline card takings per brand, to check against the separate card device.
      cardBrands: brandTotals(payments.filter((p) => p.method === "CARD_OFFLINE")),
      refunds: {
        count: refunds.length,
        amount: refunds.reduce((sum, r) => sum + Number(r.amount), 0),
      },
      expectedCash: totals.CASH,
    });
  } catch (e) {
    if (isNextResponse(e)) return e;
    return jsonError("Server error", 500);
  }
}

export async function POST(req: Request) {
  try {
    const user = await getSessionUser();
    if (!user) return jsonError("Unauthorized", 401);
    assertPermission(user, "cash.close");
    const { hotelId } = await requireHotelContext(user);

    const parsed = cashCloseSchema.safeParse(await req.json());
    if (!parsed.success) return jsonError("Validation failed", 400);

    const session = await prisma.cashSession.findFirst({
      where: {
        status: "OPEN",
        cashRegister: { hotelId: hotelId },
      },
      include: { cashRegister: true },
      orderBy: { openedAt: "desc" },
    });
    if (!session) return jsonError("No open session", 400);

    const payments = await prisma.payment.findMany({
      where: {
        sale: {
          hotelId: hotelId,
          status: "PAID",
          cashSessionId: session.id,
        },
      },
    });

    const totalsByMethod: Record<string, unknown> = {
      CASH: 0,
      CARD: 0,
      CARD_OFFLINE: 0,
      TWINT: 0,
      OFFLINE: 0,
      OTHER: 0,
    };
    for (const p of payments) {
      totalsByMethod[p.method] =
        Number(totalsByMethod[p.method] ?? 0) + Number(p.amount);
    }
    const offlineBrands = brandTotals(payments.filter((p) => p.method === "CARD_OFFLINE"));
    if (offlineBrands.length > 0) totalsByMethod.CARD_OFFLINE_BRANDS = offlineBrands;

    const expectedCash = Number(totalsByMethod.CASH ?? 0);
    const countedCash = parsed.data.countedCash;
    const cashDifference = countedCash - expectedCash;

    const closed = await prisma.cashSession.update({
      where: { id: session.id },
      data: {
        status: "CLOSED",
        closedAt: new Date(),
        expectedCash,
        countedCash,
        cashDifference,
        totalsByMethod: totalsByMethod as Prisma.InputJsonValue,
        notes: parsed.data.notes ?? null,
      },
    });

    await writeAuditLog({
      hotelId: hotelId,
      organizationId: user.organizationId,
      accountType: user.accountType,
      userId: user.id,
      action: "cash.close",
      entity: "CashSession",
      entityId: session.id,
      newValue: {
        expectedCash,
        countedCash,
        cashDifference,
        totalsByMethod,
      },
    });

    return NextResponse.json(closed);
  } catch (e) {
    if (isNextResponse(e)) return e;
    return jsonError("Server error", 500);
  }
}
