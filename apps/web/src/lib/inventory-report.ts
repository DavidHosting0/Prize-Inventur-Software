import ExcelJS from "exceljs";
import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFPage } from "pdf-lib";
import { prisma } from "./db";
import { mlToBottles } from "./liquid-stock";

const TYPE_LABEL: Record<string, string> = {
  FULL: "Stichtagsinventur",
  PARTIAL: "Teilinventur",
  CYCLE: "Permanente Inventur (ABC)",
};

const STATUS_LABEL: Record<string, string> = {
  DRAFT: "Entwurf",
  IN_PROGRESS: "In Zählung",
  REVIEW: "In Prüfung",
  CLOSED: "Abgeschlossen",
  CANCELLED: "Abgebrochen",
};

const UNIT_LABEL: Record<string, string> = {
  PIECE: "Stk",
  KG: "kg",
  G: "g",
  LITER: "l",
  ML: "ml",
  BOTTLE: "Fl.",
  CARTON: "Kt.",
  PACK: "Pck.",
};

export type CountReportLine = {
  sku: string;
  name: string;
  category: string | null;
  unit: string;
  systemQty: number;
  countedQty: number | null;
  difference: number | null;
  valueDiff: number | null;
  price: number;
  reasonCode: string | null;
  reasonNote: string | null;
  recountRound: number;
};

export type CountReport = {
  hotel: { name: string; currency: string; city: string | null };
  count: {
    id: string;
    name: string;
    type: string;
    typeLabel: string;
    status: string;
    statusLabel: string;
    periodKey: string | null;
    scheduleName: string | null;
    startedAt: Date | null;
    submittedAt: Date | null;
    closedAt: Date | null;
    createdBy: string;
    submittedBy: string | null;
  };
  counters: { name: string; entries: number; zones: string[] }[];
  approvals: { level: number; name: string; at: Date; valueDiffAbs: number }[];
  entries: {
    sku: string;
    name: string;
    zone: string;
    person: string;
    round: number;
    quantity: number;
    unit: string;
    at: Date;
  }[];
  lines: CountReportLine[];
  totals: {
    items: number;
    counted: number;
    withDiff: number;
    valuePlus: number;
    valueMinus: number;
    valueAbs: number;
  };
};

type QtyProduct = {
  unit: string;
  trackLiquid: boolean;
  bottleContentMl: { toString(): string } | null;
};

/** Stock units → what people count: bottles for liquids. */
function displayQty(product: QtyProduct, qty: { toString(): string }): number {
  const bottles = mlToBottles(
    { trackLiquid: product.trackLiquid, bottleContentMl: product.bottleContentMl?.toString() ?? null },
    qty.toString()
  );
  return bottles ?? Number(qty.toString());
}

function unitLabel(product: QtyProduct): string {
  if (product.trackLiquid && product.bottleContentMl != null) return "Fl.";
  return UNIT_LABEL[product.unit] ?? product.unit;
}

export async function loadCountReport(
  hotelId: string,
  countId: string
): Promise<CountReport | null> {
  const count = await prisma.inventoryCount.findFirst({
    where: { id: countId, hotelId },
    include: {
      hotel: { select: { name: true, currency: true, city: true } },
      createdBy: { select: { name: true } },
      submittedBy: { select: { name: true } },
      schedule: { select: { name: true } },
      items: {
        include: {
          product: {
            select: {
              sku: true,
              name: true,
              unit: true,
              trackLiquid: true,
              bottleContentMl: true,
              purchasePrice: true,
              category: { select: { name: true } },
            },
          },
        },
      },
      entries: {
        include: {
          zone: { select: { name: true } },
          user: { select: { name: true } },
          item: {
            select: {
              product: {
                select: {
                  sku: true,
                  name: true,
                  unit: true,
                  trackLiquid: true,
                  bottleContentMl: true,
                },
              },
            },
          },
        },
        orderBy: { countedAt: "asc" },
      },
      approvals: {
        include: { user: { select: { name: true } } },
        orderBy: { createdAt: "asc" },
      },
    },
  });
  if (!count) return null;

  const lines: CountReportLine[] = count.items
    .map((i) => ({
      sku: i.product.sku,
      name: i.product.name,
      category: i.product.category?.name ?? null,
      unit: unitLabel(i.product),
      systemQty: displayQty(i.product, i.systemQty),
      countedQty: i.countedQty == null ? null : displayQty(i.product, i.countedQty),
      difference: i.difference == null ? null : displayQty(i.product, i.difference),
      valueDiff: i.valueDiff == null ? null : Number(i.valueDiff),
      price: Number(i.product.purchasePrice),
      reasonCode: i.reasonCode,
      reasonNote: i.reasonNote,
      recountRound: i.round,
    }))
    .sort(
      (a, b) =>
        (a.category ?? "").localeCompare(b.category ?? "", "de") ||
        a.name.localeCompare(b.name, "de")
    );

  const counters = new Map<string, { name: string; entries: number; zones: Set<string> }>();
  for (const e of count.entries) {
    const row = counters.get(e.userId) ?? { name: e.user.name, entries: 0, zones: new Set<string>() };
    row.entries += 1;
    row.zones.add(e.zone?.name ?? "Ohne Zone");
    counters.set(e.userId, row);
  }

  let valuePlus = 0;
  let valueMinus = 0;
  for (const l of lines) {
    if (l.valueDiff == null) continue;
    if (l.valueDiff > 0) valuePlus += l.valueDiff;
    else valueMinus += l.valueDiff;
  }

  return {
    hotel: count.hotel,
    count: {
      id: count.id,
      name: count.name,
      type: count.type,
      typeLabel: TYPE_LABEL[count.type] ?? count.type,
      status: count.status,
      statusLabel: STATUS_LABEL[count.status] ?? count.status,
      periodKey: count.periodKey,
      scheduleName: count.schedule?.name ?? null,
      startedAt: count.startedAt,
      submittedAt: count.submittedAt,
      closedAt: count.closedAt,
      createdBy: count.createdBy.name,
      submittedBy: count.submittedBy?.name ?? null,
    },
    counters: [...counters.values()].map((c) => ({
      name: c.name,
      entries: c.entries,
      zones: [...c.zones].sort((a, b) => a.localeCompare(b, "de")),
    })),
    approvals: count.approvals.map((a) => ({
      level: a.level,
      name: a.user.name,
      at: a.createdAt,
      valueDiffAbs: Number(a.valueDiffAbs),
    })),
    entries: count.entries.map((e) => ({
      sku: e.item.product.sku,
      name: e.item.product.name,
      zone: e.zone?.name ?? "Ohne Zone",
      person: e.user.name,
      round: e.round,
      quantity: displayQty(e.item.product, e.quantity),
      unit: unitLabel(e.item.product),
      at: e.countedAt,
    })),
    lines,
    totals: {
      items: lines.length,
      counted: lines.filter((l) => l.countedQty != null).length,
      withDiff: lines.filter((l) => l.difference != null && l.difference !== 0).length,
      valuePlus,
      valueMinus,
      valueAbs: valuePlus - valueMinus,
    },
  };
}

// ---------------------------------------------------------------------------
// Formatting
// ---------------------------------------------------------------------------

const numberFormat = new Intl.NumberFormat("de-CH", {
  minimumFractionDigits: 0,
  maximumFractionDigits: 2,
});
const moneyFormat = new Intl.NumberFormat("de-CH", {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

function fmtQty(n: number | null): string {
  return n == null ? "–" : numberFormat.format(n);
}

function fmtMoney(n: number | null): string {
  return n == null ? "–" : moneyFormat.format(n);
}

function fmtDate(d: Date | null): string {
  if (!d) return "–";
  return new Intl.DateTimeFormat("de-CH", {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone: "Europe/Zurich",
  }).format(d);
}

export function countReportFileName(report: CountReport, ext: "pdf" | "xlsx") {
  const base = report.count.name
    .normalize("NFKD")
    .replace(/[^\w\- ]+/g, "")
    .trim()
    .replace(/\s+/g, "-")
    .slice(0, 60);
  return `inventur-${base || report.count.id}.${ext}`;
}

// ---------------------------------------------------------------------------
// PDF
// ---------------------------------------------------------------------------

/** Standard PDF fonts only know Western characters (WinAnsi). */
function pdfSafe(font: PDFFont, text: string): string {
  const mapped = text
    .replace(/[‘’‚]/g, "'")
    .replace(/[“”„]/g, '"')
    .replace(/[–—]/g, "-")
    .replace(/…/g, "...")
    .replace(/≈/g, "~")
    .replace(/[  ]/g, " ");
  let out = "";
  for (const ch of mapped) {
    try {
      font.encodeText(ch);
      out += ch;
    } catch {
      out += "?";
    }
  }
  return out;
}

function fit(font: PDFFont, text: string, size: number, width: number): string {
  let t = pdfSafe(font, text);
  if (font.widthOfTextAtSize(t, size) <= width) return t;
  while (t.length > 1 && font.widthOfTextAtSize(`${t}...`, size) > width) {
    t = t.slice(0, -1);
  }
  return `${t}...`;
}

type Column = {
  title: string;
  width: number;
  align?: "right";
  value: (l: CountReportLine) => string;
};

export async function buildCountPdf(report: CountReport): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  doc.setTitle(`Inventurprotokoll ${report.count.name}`);
  doc.setAuthor(report.hotel.name);
  doc.setCreator("Prize Inventur");
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);

  // A4 landscape: room for the table.
  const W = 842;
  const H = 595;
  const M = 36;
  const ink = rgb(0.1, 0.1, 0.12);
  const muted = rgb(0.42, 0.42, 0.46);
  const rule = rgb(0.82, 0.82, 0.85);
  const cur = report.hotel.currency;

  const pages: PDFPage[] = [];
  let page!: PDFPage;
  let y = 0;

  const text = (
    s: string,
    x: number,
    size = 9,
    opts: { bold?: boolean; color?: ReturnType<typeof rgb>; width?: number; align?: "right" } = {}
  ) => {
    const f = opts.bold ? bold : font;
    const t = opts.width ? fit(f, s, size, opts.width) : pdfSafe(f, s);
    const dx = opts.align === "right" && opts.width ? opts.width - f.widthOfTextAtSize(t, size) : 0;
    page.drawText(t, { x: x + dx, y, size, font: f, color: opts.color ?? ink });
  };

  const newPage = () => {
    page = doc.addPage([W, H]);
    pages.push(page);
    y = H - M;
    text(`Inventurprotokoll - ${report.count.name}`, M, 13, { bold: true, width: W - 2 * M - 200 });
    text(report.hotel.name, W - M - 200, 10, { width: 200, align: "right" });
    y -= 14;
    text(
      `${report.count.typeLabel}  |  Status: ${report.count.statusLabel}${report.count.periodKey ? `  |  Periode ${report.count.periodKey}` : ""}`,
      M,
      9,
      { color: muted }
    );
    if (report.count.status !== "CLOSED") {
      text("ENTWURF - NICHT FREIGEGEBEN", W - M - 200, 9, {
        bold: true,
        color: rgb(0.72, 0.18, 0.12),
        width: 200,
        align: "right",
      });
    }
    y -= 10;
    page.drawLine({ start: { x: M, y }, end: { x: W - M, y }, thickness: 0.8, color: rule });
    y -= 16;
  };

  newPage();

  // Header facts
  const facts: [string, string][] = [
    ["Begonnen", fmtDate(report.count.startedAt)],
    ["Angelegt von", report.count.createdBy],
    ["Zur Prüfung", `${fmtDate(report.count.submittedAt)}${report.count.submittedBy ? ` (${report.count.submittedBy})` : ""}`],
    ["Abgeschlossen", fmtDate(report.count.closedAt)],
    ["Positionen", `${report.totals.counted} von ${report.totals.items} gezählt, ${report.totals.withDiff} mit Differenz`],
    ["Differenzen", `Plus ${fmtMoney(report.totals.valuePlus)} ${cur}  |  Minus ${fmtMoney(report.totals.valueMinus)} ${cur}  |  Summe absolut ${fmtMoney(report.totals.valueAbs)} ${cur}`],
  ];
  if (report.count.scheduleName) {
    facts.splice(1, 0, ["Konzern-Plan", report.count.scheduleName]);
  }
  for (const [k, v] of facts) {
    text(k, M, 9, { color: muted });
    text(v, M + 110, 9, { width: W - 2 * M - 110 });
    y -= 13;
  }
  if (report.counters.length > 0) {
    text("Gezählt von", M, 9, { color: muted });
    text(
      report.counters
        .map((c) => `${c.name} (${c.zones.join(", ")}; ${c.entries} Einträge)`)
        .join("   "),
      M + 110,
      9,
      { width: W - 2 * M - 110 }
    );
    y -= 13;
  }
  y -= 8;

  const columns: Column[] = [
    { title: "Artikel-Nr.", width: 70, value: (l) => l.sku },
    { title: "Artikel", width: 170, value: (l) => l.name },
    { title: "Kategorie", width: 90, value: (l) => l.category ?? "" },
    { title: "Einh.", width: 32, value: (l) => l.unit },
    { title: "Soll", width: 52, align: "right", value: (l) => fmtQty(l.systemQty) },
    { title: "Ist", width: 52, align: "right", value: (l) => fmtQty(l.countedQty) },
    { title: "Differenz", width: 56, align: "right", value: (l) => fmtQty(l.difference) },
    { title: `Wert ${cur}`, width: 64, align: "right", value: (l) => fmtMoney(l.valueDiff) },
    {
      title: "Grund",
      width: W - 2 * M - 70 - 170 - 90 - 32 - 52 - 52 - 56 - 64 - 9 * 6,
      value: (l) =>
        [l.reasonCode, l.reasonNote].filter(Boolean).join(": ") +
        (l.recountRound > 1 ? (l.reasonCode ? " (nachgezählt)" : "nachgezählt") : ""),
    },
  ];
  const gap = 6;

  const header = () => {
    let x = M;
    for (const c of columns) {
      text(c.title, x, 8, { bold: true, color: muted, width: c.width, align: c.align });
      x += c.width + gap;
    }
    y -= 5;
    page.drawLine({ start: { x: M, y }, end: { x: W - M, y }, thickness: 0.5, color: rule });
    y -= 11;
  };
  header();

  let shade = false;
  for (const line of report.lines) {
    if (y < M + 20) {
      newPage();
      header();
    }
    if (shade) {
      page.drawRectangle({ x: M - 2, y: y - 3, width: W - 2 * M + 4, height: 12, color: rgb(0.96, 0.96, 0.97) });
    }
    shade = !shade;
    let x = M;
    const hasDiff = line.difference != null && line.difference !== 0;
    for (const c of columns) {
      text(c.value(line), x, 8, {
        width: c.width,
        align: c.align,
        bold: hasDiff && (c.title === "Differenz" || c.title.startsWith("Wert")),
      });
      x += c.width + gap;
    }
    y -= 12;
  }

  // Approvals and signatures
  if (y < M + 150) newPage();
  y -= 14;
  text("Freigaben", M, 11, { bold: true });
  y -= 14;
  if (report.approvals.length === 0) {
    text("Noch keine Freigabe.", M, 9, { color: muted });
    y -= 13;
  }
  for (const a of report.approvals) {
    text(
      `${a.level === 2 ? "Freigabe Direktion / Konzern" : "Prüfung und Freigabe"}: ${a.name}, ${fmtDate(a.at)}, Differenz absolut ${fmtMoney(a.valueDiffAbs)} ${cur}`,
      M,
      9
    );
    y -= 13;
  }

  y -= 34;
  const sigW = (W - 2 * M - 2 * 30) / 3;
  const counterNames = report.counters.map((c) => c.name).join(", ");
  const firstApproval = report.approvals.find((a) => a.level === 1)?.name ?? "";
  const highApproval = report.approvals.find((a) => a.level === 2)?.name ?? "";
  const sigs: [string, string][] = [
    ["Gezählt", counterNames],
    ["Geprüft / freigegeben", firstApproval],
    ["Direktion / Konzern", highApproval],
  ];
  sigs.forEach(([label, name], i) => {
    const x = M + i * (sigW + 30);
    page.drawLine({ start: { x, y }, end: { x: x + sigW, y }, thickness: 0.6, color: ink });
    const keep = y;
    y -= 11;
    text(`${label}${name ? `: ${name}` : ""}`, x, 8, { color: muted, width: sigW });
    y -= 10;
    text("Datum, Unterschrift", x, 7, { color: muted, width: sigW });
    y = keep;
  });

  // Page numbers
  pages.forEach((p, i) => {
    const label = pdfSafe(font, `Seite ${i + 1} von ${pages.length}  |  Erstellt ${fmtDate(new Date())}`);
    p.drawText(label, {
      x: W - M - font.widthOfTextAtSize(label, 7),
      y: 18,
      size: 7,
      font,
      color: muted,
    });
  });

  return doc.save();
}

// ---------------------------------------------------------------------------
// Excel
// ---------------------------------------------------------------------------

export async function buildCountWorkbook(report: CountReport) {
  const wb = new ExcelJS.Workbook();
  wb.creator = "Prize Inventur";
  wb.created = new Date();
  const cur = report.hotel.currency;

  const sheet = wb.addWorksheet("Protokoll", {
    views: [{ state: "frozen", ySplit: 12 }],
    pageSetup: { orientation: "landscape", fitToPage: true, fitToWidth: 1, fitToHeight: 0 },
  });
  sheet.columns = [
    { key: "sku", width: 14 },
    { key: "name", width: 34 },
    { key: "category", width: 18 },
    { key: "unit", width: 7 },
    { key: "price", width: 12 },
    { key: "system", width: 11 },
    { key: "counted", width: 11 },
    { key: "diff", width: 11 },
    { key: "value", width: 13 },
    { key: "reason", width: 30 },
    { key: "note", width: 30 },
    { key: "round", width: 10 },
  ];

  sheet.getCell("A1").value = `Inventurprotokoll – ${report.count.name}`;
  sheet.getCell("A1").font = { bold: true, size: 14 };
  const info: [string, string][] = [
    ["Hotel", report.hotel.name],
    ["Art", report.count.typeLabel],
    ["Status", report.count.statusLabel],
    ["Periode", report.count.periodKey ?? "–"],
    ["Begonnen", fmtDate(report.count.startedAt)],
    ["Abgeschlossen", fmtDate(report.count.closedAt)],
    ["Gezählt von", report.counters.map((c) => c.name).join(", ") || "–"],
    [
      "Freigaben",
      report.approvals
        .map((a) => `${a.name} (Stufe ${a.level}, ${fmtDate(a.at)})`)
        .join(", ") || "–",
    ],
    ["Differenz absolut", `${fmtMoney(report.totals.valueAbs)} ${cur}`],
  ];
  info.forEach(([k, v], i) => {
    const row = sheet.getRow(2 + i);
    row.getCell(1).value = k;
    row.getCell(1).font = { color: { argb: "FF6B6B75" } };
    row.getCell(2).value = v;
  });

  const headerRow = sheet.getRow(12);
  headerRow.values = [
    "Artikel-Nr.",
    "Artikel",
    "Kategorie",
    "Einheit",
    `EK-Preis ${cur}`,
    "Soll",
    "Ist",
    "Differenz",
    `Wert-Diff. ${cur}`,
    "Grund",
    "Notiz",
    "Nachgezählt",
  ];
  headerRow.font = { bold: true };
  headerRow.eachCell((cell) => {
    cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFEDEDF0" } };
    cell.border = { bottom: { style: "thin", color: { argb: "FFB0B0B8" } } };
  });

  for (const l of report.lines) {
    const row = sheet.addRow({
      sku: l.sku,
      name: l.name,
      category: l.category ?? "",
      unit: l.unit,
      price: l.price,
      system: l.systemQty,
      counted: l.countedQty,
      diff: l.difference,
      value: l.valueDiff,
      reason: l.reasonCode ?? "",
      note: l.reasonNote ?? "",
      round: l.recountRound > 1 ? "ja" : "",
    });
    row.getCell("price").numFmt = "#,##0.00";
    for (const k of ["system", "counted", "diff"]) row.getCell(k).numFmt = "#,##0.###";
    row.getCell("value").numFmt = "#,##0.00;[Red]-#,##0.00";
  }
  const first = 13;
  const last = 12 + report.lines.length;
  sheet.autoFilter = { from: { row: 12, column: 1 }, to: { row: 12, column: 12 } };
  if (report.lines.length > 0) {
    const total = sheet.addRow({ name: "Summe Wert-Differenz" });
    total.font = { bold: true };
    total.getCell("value").value = { formula: `SUM(I${first}:I${last})` };
    total.getCell("value").numFmt = "#,##0.00;[Red]-#,##0.00";
  }

  const entries = wb.addWorksheet("Zähleinträge", {
    views: [{ state: "frozen", ySplit: 1 }],
  });
  entries.columns = [
    { header: "Artikel-Nr.", key: "sku", width: 14 },
    { header: "Artikel", key: "name", width: 34 },
    { header: "Zone", key: "zone", width: 18 },
    { header: "Gezählt von", key: "person", width: 22 },
    { header: "Runde", key: "round", width: 8 },
    { header: "Menge", key: "quantity", width: 11 },
    { header: "Einheit", key: "unit", width: 8 },
    { header: "Zeit", key: "at", width: 20 },
  ];
  entries.getRow(1).font = { bold: true };
  for (const e of report.entries) {
    const row = entries.addRow({ ...e, at: e.at });
    row.getCell("at").numFmt = "dd.mm.yyyy hh:mm";
    row.getCell("quantity").numFmt = "#,##0.###";
  }
  entries.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: 8 } };

  return wb.xlsx.writeBuffer();
}
