import { NextResponse } from "next/server";
import {
  assertPermission,
  getSessionUser,
  isNextResponse,
  jsonError,
} from "@/lib/api";
import { requireHotelContext } from "@/lib/tenant";
import { prisma } from "@/lib/db";
import { isBlindCounter } from "@/lib/inventory";
import { getHotelInventorySettings } from "@/lib/inventory-settings";
import {
  buildCountPdf,
  buildCountWorkbook,
  countReportFileName,
  loadCountReport,
} from "@/lib/inventory-report";

/** Count report: ?format=pdf (with signature lines) or ?format=xlsx. */
export async function GET(
  req: Request,
  ctx: { params: Promise<{ id: string }> }
) {
  try {
    const user = await getSessionUser();
    if (!user) return jsonError("Unauthorized", 401);
    assertPermission(user, "inventory.view");
    const { hotelId } = await requireHotelContext(user);
    const { id } = await ctx.params;
    const format = (new URL(req.url).searchParams.get("format") ?? "pdf").toLowerCase();

    const [count, settings] = await Promise.all([
      prisma.inventoryCount.findFirst({
        where: { id, hotelId },
        select: { status: true },
      }),
      getHotelInventorySettings(hotelId),
    ]);
    if (!count) return jsonError("Not found", 404);
    // Book quantities stay hidden from blind counters while the count is open.
    if (isBlindCounter(user, settings, count.status)) {
      return jsonError("BLIND_COUNT", 403);
    }

    const report = await loadCountReport(hotelId, id);
    if (!report) return jsonError("Not found", 404);

    if (format === "pdf") {
      const bytes = await buildCountPdf(report);
      return new NextResponse(Buffer.from(bytes), {
        headers: {
          "Content-Type": "application/pdf",
          "Content-Disposition": `attachment; filename="${countReportFileName(report, "pdf")}"`,
        },
      });
    }
    if (format === "xlsx" || format === "excel") {
      const buffer = await buildCountWorkbook(report);
      return new NextResponse(Buffer.from(buffer), {
        headers: {
          "Content-Type":
            "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
          "Content-Disposition": `attachment; filename="${countReportFileName(report, "xlsx")}"`,
        },
      });
    }
    return jsonError("Unsupported format (pdf|xlsx)", 400);
  } catch (e) {
    if (isNextResponse(e)) return e;
    console.error(e);
    return jsonError("Server error", 500);
  }
}
