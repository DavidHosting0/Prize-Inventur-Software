import { NextResponse } from "next/server";
import {
  assertPermission,
  getSessionUser,
  isNextResponse,
  jsonError,
} from "@/lib/api";
import { requireHotelContext } from "@/lib/tenant";
import { createSaleSchema, paySaleSchema } from "@prize/validators";
import { cancelSale, createPendingSale, paySale, refundSale } from "@/lib/sales";
import { prisma } from "@/lib/db";

const SALE_STATUSES = ["PENDING", "PAID", "CANCELLED", "REFUNDED", "FAILED"] as const;
type SaleStatus = (typeof SALE_STATUSES)[number];

export async function GET(req: Request) {
  try {
    const user = await getSessionUser();
    if (!user) return jsonError("Unauthorized", 401);
    assertPermission(user, "pos.sell");
    const { hotelId } = await requireHotelContext(user);

    const { searchParams } = new URL(req.url);
    // One status or several, comma separated: ?status=PAID,REFUNDED
    const statuses = (searchParams.get("status") ?? "")
      .split(",")
      .map((s) => s.trim().toUpperCase())
      .filter((s): s is SaleStatus => (SALE_STATUSES as readonly string[]).includes(s));
    const limit = Math.min(100, Math.max(1, Number(searchParams.get("limit")) || 50));

    const items = await prisma.sale.findMany({
      where: {
        hotelId: hotelId,
        ...(statuses.length ? { status: { in: statuses } } : {}),
      },
      include: {
        items: true,
        payments: true,
        cashier: { select: { id: true, name: true } },
      },
      orderBy: { createdAt: "desc" },
      take: limit,
    });

    return NextResponse.json({ items });
  } catch (e) {
    if (isNextResponse(e)) return e;
    return jsonError("Server error", 500);
  }
}

export async function POST(req: Request) {
  try {
    const user = await getSessionUser();
    if (!user) return jsonError("Unauthorized", 401);
    assertPermission(user, "pos.sell");
    await requireHotelContext(user);

    const parsed = createSaleSchema.safeParse(await req.json());
    if (!parsed.success) return jsonError("Validation failed", 400);

    const sale = await createPendingSale(user, parsed.data);
    return NextResponse.json(sale, { status: 201 });
  } catch (e) {
    if (isNextResponse(e)) return e;
    if (e instanceof Error) return jsonError(e.message, 400);
    return jsonError("Server error", 500);
  }
}
