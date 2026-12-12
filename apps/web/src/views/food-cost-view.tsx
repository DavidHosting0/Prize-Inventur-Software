"use client";

import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { useSession } from "next-auth/react";
import {
  Bar,
  CartesianGrid,
  ComposedChart,
  Line,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { Badge, Card, CardBody, CardHeader, KpiCard } from "@prize/ui";
import { AppShell } from "@/components/app-shell";
import { DataTablePanel } from "@/components/data-table-panel";
import { InlineAlert } from "@/components/inline-alert";
import { HotelLink } from "@/components/hotel-link";
import { formatMoney } from "@/lib/money";
import type { FoodCostRow } from "@/lib/food-cost";

type FoodCost = {
  month: string;
  estimated: boolean;
  rows: FoodCostRow[];
  totals: {
    revenue: number;
    sold: number;
    minibar: number;
    waste: number;
    withdrawn: number;
    total: number;
    unexplained: number;
    salesShare: number | null;
    totalShare: number | null;
    actualShare: number | null;
    target: number | null;
  };
  byCategory: { id: string; name: string; value: number }[];
  top: { productId: string; name: string; sku: string; unit: string; qty: number; value: number }[];
  trend: { month: string; revenue: number; cost: number; salesShare: number | null; totalShare: number | null }[];
};

function thisMonth() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
}

function shiftMonth(month: string, by: number) {
  const [y, m] = month.split("-").map(Number);
  const d = new Date(y!, m! - 1 + by, 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
}

export default function FoodCostView() {
  const t = useTranslations("foodCostPage");
  const tc = useTranslations("consumption");
  const tn = useTranslations("nav");
  const { data: session } = useSession();
  const currency = session?.user?.currency ?? "CHF";
  const locale = session?.user?.hotelLocale ?? "de-CH";
  const money = (n: number) => formatMoney(n, currency, locale);
  const pct = (n: number | null | undefined) =>
    n == null ? "—" : `${(n * 100).toLocaleString(locale, { maximumFractionDigits: 1 })} %`;
  const monthLabel = (m: string, short = false) => {
    const [y, mo] = m.split("-").map(Number);
    return new Date(y!, mo! - 1, 1).toLocaleDateString(
      locale,
      short ? { month: "short", year: "2-digit" } : { month: "long", year: "numeric" }
    );
  };

  const [month, setMonth] = useState(thisMonth);
  const { data, isLoading } = useQuery({
    queryKey: ["analysis-food-cost", month],
    queryFn: async () => (await (await fetch(`/api/v1/analysis/food-cost?month=${month}`)).json()) as FoodCost,
    placeholderData: (prev) => prev,
  });

  const tot = data?.totals;
  const over = tot?.target != null && tot.totalShare != null && tot.totalShare > tot.target;
  const chart = (data?.trend ?? []).map((p) => ({
    name: monthLabel(p.month, true),
    revenue: p.revenue,
    cost: p.cost,
    share: p.totalShare == null ? null : Math.round(p.totalShare * 1000) / 10,
  }));

  const monthPicker = (
    <div className="flex items-center gap-1">
      <button
        type="button"
        aria-label={t("prevMonth")}
        onClick={() => setMonth((m) => shiftMonth(m, -1))}
        className="grid h-9 w-9 place-items-center rounded-[var(--radius-sm)] border border-[var(--border-strong)] bg-[var(--card)] text-[var(--text-muted)] hover:bg-[var(--subtle)]"
      >
        <ChevronLeft className="h-4 w-4" />
      </button>
      <span className="min-w-[132px] text-center text-[13px] font-semibold capitalize text-[var(--text)]">
        {monthLabel(month)}
      </span>
      <button
        type="button"
        aria-label={t("nextMonth")}
        disabled={month >= thisMonth()}
        onClick={() => setMonth((m) => shiftMonth(m, 1))}
        className="grid h-9 w-9 place-items-center rounded-[var(--radius-sm)] border border-[var(--border-strong)] bg-[var(--card)] text-[var(--text-muted)] hover:bg-[var(--subtle)] disabled:opacity-40"
      >
        <ChevronRight className="h-4 w-4" />
      </button>
    </div>
  );

  return (
    <AppShell title={t("title")} subtitle={t("subtitle")} breadcrumbs={[{ label: tn("items.foodCost") }]} actions={monthPicker}>
      <div className="space-y-4">
        {data?.estimated ? <InlineAlert tone="info">{tc("estimatedHint")}</InlineAlert> : null}

        <div className="grid grid-cols-2 gap-3 desktop:grid-cols-4">
          <KpiCard label={t("kpiRevenue")} value={tot ? money(tot.revenue) : "—"} hint={t("kpiRevenueHint")} />
          <KpiCard label={t("kpiCost")} value={tot ? money(tot.total) : "—"} hint={t("kpiCostHint")} />
          <KpiCard
            label={t("kpiShare")}
            value={tot ? pct(tot.totalShare) : "—"}
            tone={over ? "danger" : "default"}
            hint={tot?.target != null ? t("targetHint", { pct: pct(tot.target) }) : t("noTarget")}
          />
          <KpiCard
            label={t("kpiActual")}
            value={tot ? pct(tot.actualShare) : "—"}
            hint={tot ? t("kpiActualHint", { value: money(tot.unexplained) }) : undefined}
          />
        </div>

        {chart.some((c) => c.revenue > 0 || c.cost > 0) ? (
          <Card>
            <CardHeader>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="text-sm font-semibold text-[var(--text)]">{t("trendTitle")}</div>
                <div className="flex gap-4 text-[12px] text-[var(--text-muted)]">
                  <span className="inline-flex items-center gap-1.5">
                    <span className="h-2.5 w-2.5 rounded-sm bg-[#93c5fd]" />
                    {t("kpiRevenue")}
                  </span>
                  <span className="inline-flex items-center gap-1.5">
                    <span className="h-2.5 w-2.5 rounded-sm bg-[var(--primary)]" />
                    {t("kpiCost")}
                  </span>
                  <span className="inline-flex items-center gap-1.5">
                    <span className="h-0.5 w-3 rounded bg-[var(--danger)]" />
                    {t("kpiShare")}
                  </span>
                </div>
              </div>
            </CardHeader>
            <CardBody className="h-60">
              <ResponsiveContainer width="100%" height="100%">
                <ComposedChart data={chart}>
                  <CartesianGrid stroke="var(--border-subtle)" strokeDasharray="3 3" vertical={false} />
                  <XAxis dataKey="name" tick={{ fill: "var(--text-dim)", fontSize: 10 }} />
                  <YAxis yAxisId="money" tick={{ fill: "var(--text-dim)", fontSize: 10 }} width={56} />
                  <YAxis yAxisId="pct" orientation="right" unit=" %" tick={{ fill: "var(--text-dim)", fontSize: 10 }} width={48} />
                  <Tooltip
                    formatter={(v: number, key: string) =>
                      key === "share"
                        ? [`${v} %`, t("kpiShare")]
                        : [money(v), key === "revenue" ? t("kpiRevenue") : t("kpiCost")]
                    }
                    contentStyle={{ background: "var(--card)", border: "1px solid var(--border)", borderRadius: 8, fontSize: 12 }}
                  />
                  <Bar yAxisId="money" dataKey="revenue" fill="#93c5fd" radius={[4, 4, 0, 0]} maxBarSize={28} />
                  <Bar yAxisId="money" dataKey="cost" fill="var(--primary)" radius={[4, 4, 0, 0]} maxBarSize={28} />
                  <Line yAxisId="pct" type="monotone" dataKey="share" stroke="var(--danger)" strokeWidth={2} dot={{ r: 3 }} />
                </ComposedChart>
              </ResponsiveContainer>
            </CardBody>
          </Card>
        ) : null}

        <DataTablePanel
          title={t("byCostCenter")}
          actions={
            <HotelLink href="/settings" className="text-[12.5px] font-medium text-[var(--primary)] hover:underline">
              {t("editTargets")}
            </HotelLink>
          }
          empty={isLoading && !data ? "…" : data?.rows.length === 0 ? t("empty") : undefined}
        >
          <table className="app-table">
            <thead>
              <tr>
                <th>{tc("colCostCenter")}</th>
                <th className="text-right">{t("kpiRevenue")}</th>
                <th className="text-right">{tc("parts.sold")}</th>
                <th className="text-right">{tc("parts.minibar")}</th>
                <th className="text-right">{tc("parts.waste")}</th>
                <th className="text-right">{tc("parts.withdrawn")}</th>
                <th className="text-right">{t("kpiCost")}</th>
                <th className="text-right">{t("colShare")}</th>
                <th className="text-right">{t("colTarget")}</th>
              </tr>
            </thead>
            <tbody>
              {(data?.rows ?? []).map((r) => {
                const diff = r.target != null && r.totalShare != null ? r.totalShare - r.target : null;
                return (
                  <tr key={r.costCenterId ?? "none"}>
                    <td className="font-medium text-[var(--text)]">{r.name ?? tc("noCostCenter")}</td>
                    <td className="text-right tabular-nums">{money(r.revenue)}</td>
                    <td className="text-right tabular-nums">{money(r.sold)}</td>
                    <td className="text-right tabular-nums">{money(r.minibar)}</td>
                    <td className="text-right tabular-nums">{money(r.waste)}</td>
                    <td className="text-right tabular-nums">{money(r.withdrawn)}</td>
                    <td className="text-right font-medium tabular-nums">{money(r.total)}</td>
                    <td className="text-right">
                      {r.totalShare == null ? (
                        <span className="text-[12px] text-[var(--text-dim)]">{t("noRevenue")}</span>
                      ) : (
                        <Badge
                          tone={diff == null ? "default" : diff > 0.02 ? "danger" : diff > 0 ? "warning" : "success"}
                          className="normal-case tracking-normal tabular-nums"
                        >
                          {pct(r.totalShare)}
                        </Badge>
                      )}
                    </td>
                    <td className="text-right tabular-nums text-[var(--text-muted)]">{pct(r.target)}</td>
                  </tr>
                );
              })}
            </tbody>
            {data && data.rows.length > 1 ? (
              <tfoot>
                <tr className="font-semibold">
                  <td>{t("total")}</td>
                  <td className="text-right tabular-nums">{money(data.totals.revenue)}</td>
                  <td className="text-right tabular-nums">{money(data.totals.sold)}</td>
                  <td className="text-right tabular-nums">{money(data.totals.minibar)}</td>
                  <td className="text-right tabular-nums">{money(data.totals.waste)}</td>
                  <td className="text-right tabular-nums">{money(data.totals.withdrawn)}</td>
                  <td className="text-right tabular-nums">{money(data.totals.total)}</td>
                  <td className="text-right tabular-nums">{pct(data.totals.totalShare)}</td>
                  <td className="text-right tabular-nums text-[var(--text-muted)]">{pct(data.totals.target)}</td>
                </tr>
              </tfoot>
            ) : null}
          </table>
        </DataTablePanel>

        <div className="grid gap-4 desktop:grid-cols-2">
          <DataTablePanel title={t("byCategory")} empty={data?.byCategory.length === 0 ? t("empty") : undefined}>
            <table className="app-table">
              <thead>
                <tr>
                  <th>{tc("colGroup")}</th>
                  <th className="text-right">{t("kpiCost")}</th>
                  <th className="text-right">{t("colOfCost")}</th>
                </tr>
              </thead>
              <tbody>
                {(data?.byCategory ?? []).map((c) => (
                  <tr key={c.id}>
                    <td>{c.name}</td>
                    <td className="text-right tabular-nums">{money(c.value)}</td>
                    <td className="text-right tabular-nums text-[var(--text-muted)]">
                      {pct(data && data.totals.total > 0 ? c.value / data.totals.total : null)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </DataTablePanel>
          <DataTablePanel title={t("topTitle")} empty={data?.top.length === 0 ? t("empty") : undefined}>
            <table className="app-table">
              <thead>
                <tr>
                  <th>{tc("colArticle")}</th>
                  <th className="text-right">{t("colQty")}</th>
                  <th className="text-right">{t("kpiCost")}</th>
                </tr>
              </thead>
              <tbody>
                {(data?.top ?? []).map((a) => (
                  <tr key={a.productId}>
                    <td>
                      <div className="font-medium text-[var(--text)]">{a.name}</div>
                      <div className="text-[11.5px] text-[var(--text-dim)]">{a.sku}</div>
                    </td>
                    <td className="text-right tabular-nums">
                      {a.qty.toLocaleString(locale, { maximumFractionDigits: 2 })} {tc(`units.${a.unit}`)}
                    </td>
                    <td className="text-right tabular-nums">{money(a.value)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </DataTablePanel>
        </div>
        <p className="text-[12px] text-[var(--text-dim)]">{t("footnote")}</p>
      </div>
    </AppShell>
  );
}
