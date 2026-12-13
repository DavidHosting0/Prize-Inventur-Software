"use client";

import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { useSession } from "next-auth/react";
import { useParams } from "next/navigation";
import { Download, Search } from "lucide-react";
import { Badge, Card, CardBody, CardHeader, Input, KpiCard, cn } from "@prize/ui";
import { AppShell } from "@/components/app-shell";
import { DataTablePanel } from "@/components/data-table-panel";
import { InlineAlert } from "@/components/inline-alert";
import { formatMoney } from "@/lib/money";
import type { ConsumptionReport } from "@/lib/consumption";

type Ready = Extract<ConsumptionReport, { ready: true }>;
type Line = Ready["lines"][number];

const PARTS = [
  { key: "sold", color: "var(--primary)" },
  { key: "minibar", color: "#8b5cf6" },
  { key: "waste", color: "var(--warning)" },
  { key: "withdrawn", color: "#0ea5e9" },
  { key: "unexplained", color: "var(--danger)" },
] as const;

/** Unexplained share from which a line is marked (5 %). */
const ALERT_SHARE = 0.05;

export default function ConsumptionReportView() {
  const t = useTranslations("consumption");
  const tn = useTranslations("nav");
  const { id } = useParams<{ id: string }>();
  const { data: session } = useSession();
  const currency = session?.user?.currency ?? "CHF";
  const locale = session?.user?.hotelLocale ?? "de-CH";
  const money = (n: number) => formatMoney(n, currency, locale);
  const qty = (n: number) => n.toLocaleString(locale, { maximumFractionDigits: 2 });
  const pct = (n: number | null) =>
    n == null ? "—" : `${(n * 100).toLocaleString(locale, { maximumFractionDigits: 1 })} %`;
  const date = (d: string | Date) =>
    new Date(d).toLocaleDateString(locale, { day: "2-digit", month: "2-digit", year: "numeric" });

  const [q, setQ] = useState("");
  const [onlyDiff, setOnlyDiff] = useState(true);

  const { data, isLoading } = useQuery({
    queryKey: ["consumption", id],
    queryFn: async () => {
      const res = await fetch(`/api/v1/inventory-counts/${id}/consumption`);
      if (!res.ok) throw new Error(String(res.status));
      return (await res.json()) as ConsumptionReport;
    },
  });

  const report = data?.ready ? data : null;
  const lines = useMemo(() => {
    if (!report) return [];
    const needle = q.trim().toLowerCase();
    return report.lines.filter((l) => {
      if (onlyDiff && Math.abs(l.qty.unexplained) < 0.005) return false;
      if (!needle) return true;
      return l.name.toLowerCase().includes(needle) || l.sku.toLowerCase().includes(needle);
    });
  }, [report, q, onlyDiff]);

  function exportCsv() {
    if (!report) return;
    const head = [
      "SKU", t("colArticle"), t("colGroup"), t("colUnit"), t("colOpening"), t("colPurchases"), t("colClosing"),
      t("colConsumption"), t("parts.sold"), t("parts.minibar"), t("parts.waste"), t("parts.withdrawn"),
      t("parts.unexplained"), `${t("parts.unexplained")} ${currency}`, `${t("colConsumption")} ${currency}`, t("colReason"),
    ];
    const rows = report.lines.map((l) => [
      l.sku, l.name, l.category, t(`units.${l.unit}`), l.qty.opening, l.qty.purchases, l.qty.closing,
      l.qty.consumption, l.qty.sold, l.qty.minibar, l.qty.waste, l.qty.withdrawn, l.qty.unexplained,
      l.value.unexplained, l.value.consumption, l.reasonCode ?? "",
    ]);
    const csv = [head, ...rows]
      .map((r) => r.map((c) => `"${String(c).replace(/"/g, '""')}"`).join(";"))
      .join("\n");
    const blob = new Blob(["﻿" + csv], { type: "text/csv;charset=utf-8" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `wareneinsatz-${report.count.name.replace(/[^\w-]+/g, "_")}.csv`;
    a.click();
    URL.revokeObjectURL(a.href);
  }

  return (
    <AppShell
      title={t("title")}
      subtitle={report ? report.count.name : undefined}
      breadcrumbs={[
        { label: tn("items.inventory"), href: "/inventory" },
        { label: report?.count.name ?? "…", href: `/inventory/${id}` },
        { label: t("title") },
      ]}
      actions={
        report ? (
          <button
            type="button"
            onClick={exportCsv}
            className="inline-flex h-9 items-center gap-1.5 rounded-[var(--radius-sm)] border border-[var(--border-strong)] bg-[var(--card)] px-3 text-[13px] font-medium text-[var(--text)] hover:bg-[var(--subtle)]"
          >
            <Download className="h-4 w-4" />
            {t("exportCsv")}
          </button>
        ) : null
      }
    >
      {isLoading ? <div className="py-10 text-center text-sm text-[var(--text-muted)]">…</div> : null}
      {data && !data.ready ? <InlineAlert tone="info">{t(`notReady.${data.reason}`)}</InlineAlert> : null}

      {report ? (
        <div className="space-y-4">
          <p className="text-[13px] text-[var(--text-muted)]">
            {t("period", {
              from: date(report.opening.takenAt),
              to: date(report.closing.takenAt),
              days: report.days,
            })}{" "}
            {report.opening.countName ? t("openingFrom", { name: report.opening.countName }) : null}
          </p>
          {report.estimated ? <InlineAlert tone="info">{t("estimatedHint")}</InlineAlert> : null}

          <div className="grid grid-cols-2 gap-3 desktop:grid-cols-4">
            <KpiCard label={t("kpiConsumption")} value={money(report.totals.value.consumption)} hint={t("kpiConsumptionHint")} />
            <KpiCard
              label={t("kpiExplained")}
              value={money(report.totals.value.explained)}
              hint={t("ofConsumption", {
                pct: pct(
                  report.totals.value.consumption > 0
                    ? report.totals.value.explained / report.totals.value.consumption
                    : null
                ),
              })}
            />
            <KpiCard
              label={t("kpiUnexplained")}
              value={money(report.totals.value.unexplained)}
              tone={(report.totals.unexplainedShare ?? 0) > ALERT_SHARE ? "danger" : "default"}
              hint={t("ofConsumption", { pct: pct(report.totals.unexplainedShare) })}
            />
            <KpiCard
              label={t("kpiPrevious")}
              value={report.previous ? pct(report.previous.unexplainedShare) : "—"}
              hint={
                report.previous
                  ? t("previousHint", { name: report.previous.countName ?? "—" })
                  : t("previousNone")
              }
            />
          </div>

          <Flow report={report} money={money} pct={pct} />

          <div className="grid gap-4 desktop:grid-cols-2">
            <DataTablePanel title={t("byCategory")} empty={report.byCategory.length === 0 ? t("empty") : undefined}>
              <table className="app-table">
                <thead>
                  <tr>
                    <th>{t("colGroup")}</th>
                    <th className="text-right">{t("kpiConsumption")}</th>
                    <th className="text-right">{t("parts.unexplained")}</th>
                    <th className="text-right">{t("colShare")}</th>
                  </tr>
                </thead>
                <tbody>
                  {report.byCategory.map((c) => (
                    <tr key={c.categoryId}>
                      <td>{c.name}</td>
                      <td className="text-right tabular-nums">{money(c.consumption)}</td>
                      <td className="text-right tabular-nums">{money(c.unexplained)}</td>
                      <td className="text-right tabular-nums">
                        <ShareBadge share={c.unexplainedShare} pct={pct} />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </DataTablePanel>

            <div className="space-y-4">
              <DataTablePanel title={t("byCostCenter")} empty={report.byCostCenter.length === 0 ? t("empty") : undefined}>
                <table className="app-table">
                  <thead>
                    <tr>
                      <th>{t("colCostCenter")}</th>
                      <th className="text-right">{t("kpiExplained")}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {report.byCostCenter.map((c) => (
                      <tr key={c.costCenterId ?? "none"}>
                        <td>{c.name ?? t("noCostCenter")}</td>
                        <td className="text-right tabular-nums">{money(c.value)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </DataTablePanel>
              <DataTablePanel title={t("reasons")} empty={report.reasons.length === 0 ? t("reasonsEmpty") : undefined}>
                <table className="app-table">
                  <thead>
                    <tr>
                      <th>{t("colReason")}</th>
                      <th className="text-right">{t("colLines")}</th>
                      <th className="text-right">{t("colValueDiff")}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {report.reasons.map((r) => (
                      <tr key={r.code}>
                        <td>{r.code}</td>
                        <td className="text-right tabular-nums">{r.count}</td>
                        <td className="text-right tabular-nums">{money(r.value)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </DataTablePanel>
            </div>
          </div>

          <DataTablePanel
            title={t("articles")}
            toolbar={
              <div className="relative w-full max-w-[280px]">
                <Search className="pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-[var(--text-dim)]" />
                <Input className="pl-8" placeholder={t("search")} value={q} onChange={(e) => setQ(e.target.value)} />
              </div>
            }
            toolbarRight={
              <label className="flex items-center gap-2 text-[13px] text-[var(--text-muted)]">
                <input type="checkbox" checked={onlyDiff} onChange={(e) => setOnlyDiff(e.target.checked)} />
                {t("onlyDiff")}
              </label>
            }
            empty={lines.length === 0 ? t("noLines") : undefined}
          >
            <table className="app-table">
              <thead>
                <tr>
                  <th>{t("colArticle")}</th>
                  <th className="text-right">{t("colOpening")}</th>
                  <th className="text-right">{t("colPurchases")}</th>
                  <th className="text-right">{t("colClosing")}</th>
                  <th className="text-right">{t("colConsumption")}</th>
                  <th className="text-right">{t("parts.sold")}</th>
                  <th className="text-right">{t("colOtherExplained")}</th>
                  <th className="text-right">{t("parts.unexplained")}</th>
                  <th className="text-right">{currency}</th>
                  <th className="text-right">{t("colShare")}</th>
                  <th>{t("colReason")}</th>
                </tr>
              </thead>
              <tbody>
                {lines.map((l) => (
                  <ArticleRow key={l.productId} line={l} qty={qty} money={money} pct={pct} unit={t(`units.${l.unit}`)} />
                ))}
              </tbody>
            </table>
          </DataTablePanel>
          <p className="text-[12px] text-[var(--text-dim)]">{t("footnote")}</p>
        </div>
      ) : null}
    </AppShell>
  );
}

function ShareBadge({ share, pct }: { share: number | null; pct: (n: number | null) => string }) {
  if (share == null) return <span className="text-[var(--text-dim)]">—</span>;
  const tone = share > ALERT_SHARE ? "danger" : share > 0.02 ? "warning" : "success";
  return (
    <Badge tone={tone} className="normal-case tracking-normal tabular-nums">
      {pct(share)}
    </Badge>
  );
}

function ArticleRow({
  line: l,
  qty,
  money,
  pct,
  unit,
}: {
  line: Line;
  qty: (n: number) => string;
  money: (n: number) => string;
  pct: (n: number | null) => string;
  unit: string;
}) {
  const other = l.qty.minibar + l.qty.waste + l.qty.withdrawn;
  return (
    <tr>
      <td>
        <div className="font-medium text-[var(--text)]">{l.name}</div>
        <div className="text-[11.5px] text-[var(--text-dim)]">
          {l.sku} · {l.category} · {unit}
        </div>
      </td>
      <td className="text-right tabular-nums">{qty(l.qty.opening)}</td>
      <td className="text-right tabular-nums">{qty(l.qty.purchases)}</td>
      <td className="text-right tabular-nums">{qty(l.qty.closing)}</td>
      <td className="text-right font-medium tabular-nums">{qty(l.qty.consumption)}</td>
      <td className="text-right tabular-nums">{qty(l.qty.sold)}</td>
      <td className="text-right tabular-nums">{qty(other)}</td>
      <td className={cn("text-right font-medium tabular-nums", l.qty.unexplained > 0.005 && "text-[var(--danger)]")}>
        {qty(l.qty.unexplained)}
      </td>
      <td className="text-right tabular-nums">{money(l.value.unexplained)}</td>
      <td className="text-right">
        <ShareBadge share={l.unexplainedShare} pct={pct} />
      </td>
      <td className="text-[12px] text-[var(--text-muted)]">{l.reasonCode ?? ""}</td>
    </tr>
  );
}

/** Opening + purchases − closing = consumption, and what explains it. */
function Flow({
  report,
  money,
  pct,
}: {
  report: Ready;
  money: (n: number) => string;
  pct: (n: number | null) => string;
}) {
  const t = useTranslations("consumption");
  const v = report.totals.value;
  const parts = PARTS.map((p) => ({ ...p, value: v[p.key] })).filter((p) => Math.abs(p.value) >= 0.005);
  const positive = parts.reduce((s, p) => s + Math.max(0, p.value), 0);

  return (
    <Card>
      <CardHeader>
        <div className="text-sm font-semibold text-[var(--text)]">{t("flowTitle")}</div>
      </CardHeader>
      <CardBody className="space-y-4">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2 text-[13px]">
          <FlowItem label={t("colOpening")} value={money(v.opening)} />
          <span className="text-[var(--text-dim)]">+</span>
          <FlowItem label={t("colPurchases")} value={money(v.purchases)} />
          <span className="text-[var(--text-dim)]">−</span>
          <FlowItem label={t("colClosing")} value={money(v.closing)} />
          {Math.abs(report.totals.revaluation) >= 0.5 ? (
            <>
              <span className="text-[var(--text-dim)]">{report.totals.revaluation > 0 ? "−" : "+"}</span>
              <FlowItem label={t("revaluation")} value={money(Math.abs(report.totals.revaluation))} />
            </>
          ) : null}
          <span className="text-[var(--text-dim)]">=</span>
          <FlowItem label={t("kpiConsumption")} value={money(v.consumption)} strong />
        </div>
        {positive > 0 ? (
          <>
            <div className="flex h-3 w-full overflow-hidden rounded-full bg-[var(--neutral-muted)]">
              {parts
                .filter((p) => p.value > 0)
                .map((p) => (
                  <div
                    key={p.key}
                    style={{ width: `${(p.value / positive) * 100}%`, background: p.color }}
                    title={`${t(`parts.${p.key}`)}: ${money(p.value)}`}
                  />
                ))}
            </div>
            <div className="flex flex-wrap gap-x-5 gap-y-1.5 text-[12.5px] text-[var(--text-muted)]">
              {parts.map((p) => (
                <span key={p.key} className="inline-flex items-center gap-1.5">
                  <span className="h-2.5 w-2.5 rounded-full" style={{ background: p.color }} />
                  {t(`parts.${p.key}`)}
                  <strong className="tabular-nums text-[var(--text)]">{money(p.value)}</strong>
                  <span className="tabular-nums">
                    ({pct(v.consumption > 0 ? p.value / v.consumption : null)})
                  </span>
                </span>
              ))}
            </div>
          </>
        ) : null}
        <p className="text-[12px] text-[var(--text-dim)]">{t("flowHint")}</p>
      </CardBody>
    </Card>
  );
}

function FlowItem({ label, value, strong }: { label: string; value: string; strong?: boolean }) {
  return (
    <span
      className={cn(
        "inline-flex flex-col rounded-[var(--radius-sm)] border px-3 py-1.5",
        strong ? "border-[var(--primary)] bg-[var(--primary-muted)]" : "border-[var(--border)] bg-[var(--subtle)]"
      )}
    >
      <span className="text-[11px] text-[var(--text-muted)]">{label}</span>
      <span className={cn("tabular-nums", strong ? "font-semibold text-[var(--primary)]" : "font-medium text-[var(--text)]")}>
        {value}
      </span>
    </span>
  );
}
