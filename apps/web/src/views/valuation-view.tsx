"use client";

import { useQuery } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { useSession } from "next-auth/react";
import { Area, AreaChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { AlertTriangle } from "lucide-react";
import { Card, CardBody, CardHeader, KpiCard } from "@prize/ui";
import { AppShell } from "@/components/app-shell";
import { DataTablePanel } from "@/components/data-table-panel";
import { formatMoney } from "@/lib/money";

type Article = {
  productId: string;
  sku: string;
  name: string;
  category: string;
  unit: string;
  quantity: number;
  unitCost: number;
  value: number;
  lastMovementAt: string | null;
};

type Valuation = {
  total: number;
  articleCount: number;
  byCategory: { id: string; name: string; value: number; articles: number; share: number }[];
  top: Article[];
  slowMovers: Article[];
  slowValue: number;
  slowDays: number;
  history: { takenAt: string; value: number; countName: string | null }[];
  anomalies: {
    productId: string;
    sku: string;
    name: string;
    unit: string;
    quantity: number;
    code: "NEGATIVE" | "SMALL_BOTTLE_REST" | "OVER_MAX" | "NO_PRICE";
    detail: number | null;
  }[];
  anomalyCount: number;
};

export default function ValuationView() {
  const t = useTranslations("valuationPage");
  const tc = useTranslations("consumption");
  const tn = useTranslations("nav");
  const { data: session } = useSession();
  const currency = session?.user?.currency ?? "CHF";
  const locale = session?.user?.hotelLocale ?? "de-CH";
  const money = (n: number) => formatMoney(n, currency, locale);
  const qty = (n: number) => n.toLocaleString(locale, { maximumFractionDigits: 2 });
  const date = (d: string) =>
    new Date(d).toLocaleDateString(locale, { day: "2-digit", month: "2-digit", year: "2-digit" });

  const { data, isLoading } = useQuery({
    queryKey: ["analysis-valuation"],
    queryFn: async () => (await (await fetch("/api/v1/analysis/valuation")).json()) as Valuation,
  });

  const history = (data?.history ?? []).map((h) => ({ name: date(h.takenAt), value: h.value }));
  const lastCount = data?.history.at(-1);
  const change = lastCount && data ? data.total - lastCount.value : null;

  const articleTable = (rows: Article[], showLast: boolean) => (
    <table className="app-table">
      <thead>
        <tr>
          <th>{tc("colArticle")}</th>
          <th className="text-right">{t("colStock")}</th>
          <th className="text-right">{t("colUnitCost")}</th>
          <th className="text-right">{t("colValue")}</th>
          {showLast ? <th className="text-right">{t("colLastMovement")}</th> : null}
        </tr>
      </thead>
      <tbody>
        {rows.map((a) => (
          <tr key={a.productId}>
            <td>
              <div className="font-medium text-[var(--text)]">{a.name}</div>
              <div className="text-[11.5px] text-[var(--text-dim)]">
                {a.sku} · {a.category}
              </div>
            </td>
            <td className="text-right tabular-nums">
              {qty(a.quantity)} {tc(`units.${a.unit}`)}
            </td>
            <td className="text-right tabular-nums">{money(a.unitCost)}</td>
            <td className="text-right font-medium tabular-nums">{money(a.value)}</td>
            {showLast ? (
              <td className="text-right text-[12.5px] text-[var(--text-muted)]">
                {a.lastMovementAt ? date(a.lastMovementAt) : "—"}
              </td>
            ) : null}
          </tr>
        ))}
      </tbody>
    </table>
  );

  return (
    <AppShell title={t("title")} subtitle={t("subtitle")} breadcrumbs={[{ label: tn("items.valuation") }]}>
      <div className="space-y-4">
        <div className="grid grid-cols-2 gap-3 desktop:grid-cols-4">
          <KpiCard label={t("kpiTotal")} value={data ? money(data.total) : "—"} hint={data ? t("articles", { n: data.articleCount }) : undefined} />
          <KpiCard
            label={t("kpiSinceCount")}
            value={change == null ? "—" : `${change >= 0 ? "+" : ""}${money(change)}`}
            hint={lastCount ? t("sinceCountHint", { date: date(lastCount.takenAt) }) : t("noCount")}
          />
          <KpiCard
            label={t("kpiSlow")}
            value={data ? money(data.slowValue) : "—"}
            tone={data && data.total > 0 && data.slowValue / data.total > 0.2 ? "warning" : "default"}
            hint={data ? t("slowHint", { days: data.slowDays, n: data.slowMovers.length }) : undefined}
          />
          <KpiCard label={t("kpiGroups")} value={data ? String(data.byCategory.length) : "—"} hint={data?.byCategory[0] ? t("biggestGroup", { name: data.byCategory[0].name }) : undefined} />
        </div>

        {data && data.anomalyCount > 0 ? (
          <DataTablePanel
            title={
              <span className="inline-flex items-center gap-2">
                <AlertTriangle className="h-4 w-4 text-[var(--warning)]" />
                {t("anomaliesTitle", { n: data.anomalyCount })}
              </span>
            }
            toolbar={<span className="text-[12.5px] text-[var(--text-muted)]">{t("anomaliesHint")}</span>}
          >
            <table className="app-table">
              <thead>
                <tr>
                  <th>{tc("colArticle")}</th>
                  <th className="text-right">{t("colStock")}</th>
                  <th>{t("colIssue")}</th>
                </tr>
              </thead>
              <tbody>
                {data.anomalies.map((a) => (
                  <tr key={`${a.productId}-${a.code}`}>
                    <td>
                      <div className="font-medium text-[var(--text)]">{a.name}</div>
                      <div className="text-[11.5px] text-[var(--text-dim)]">{a.sku}</div>
                    </td>
                    <td className="whitespace-nowrap text-right tabular-nums">
                      {qty(a.quantity)} {tc(`units.${a.unit}`)}
                    </td>
                    <td className="text-[12.5px] text-[var(--text-muted)]">
                      {t(`anomaly.${a.code}`, { detail: a.detail ?? 0 })}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </DataTablePanel>
        ) : null}

        <div className="grid gap-4 desktop:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
          <Card>
            <CardHeader>
              <div className="text-sm font-semibold text-[var(--text)]">{t("historyTitle")}</div>
            </CardHeader>
            <CardBody className="h-60">
              {history.length > 1 ? (
                <ResponsiveContainer width="100%" height="100%">
                  <AreaChart data={history}>
                    <defs>
                      <linearGradient id="stockValue" x1="0" y1="0" x2="0" y2="1">
                        <stop offset="0%" stopColor="#3b82f6" stopOpacity={0.3} />
                        <stop offset="100%" stopColor="#3b82f6" stopOpacity={0} />
                      </linearGradient>
                    </defs>
                    <CartesianGrid stroke="var(--border-subtle)" strokeDasharray="3 3" vertical={false} />
                    <XAxis dataKey="name" tick={{ fill: "var(--text-dim)", fontSize: 10 }} />
                    <YAxis tick={{ fill: "var(--text-dim)", fontSize: 10 }} width={56} />
                    <Tooltip
                      formatter={(v: number) => [money(v), t("colValue")]}
                      contentStyle={{ background: "var(--card)", border: "1px solid var(--border)", borderRadius: 8, fontSize: 12 }}
                    />
                    <Area type="monotone" dataKey="value" stroke="#3b82f6" fill="url(#stockValue)" strokeWidth={2} />
                  </AreaChart>
                </ResponsiveContainer>
              ) : (
                <p className="py-16 text-center text-sm text-[var(--text-muted)]">{t("historyEmpty")}</p>
              )}
            </CardBody>
          </Card>

          <DataTablePanel title={t("byGroup")} empty={isLoading ? "…" : data?.byCategory.length === 0 ? t("empty") : undefined}>
            <table className="app-table">
              <thead>
                <tr>
                  <th>{tc("colGroup")}</th>
                  <th className="text-right">{t("colValue")}</th>
                  <th className="w-[38%]">{t("colShare")}</th>
                </tr>
              </thead>
              <tbody>
                {(data?.byCategory ?? []).map((c) => (
                  <tr key={c.id}>
                    <td>
                      {c.name}
                      <span className="ml-1 text-[11.5px] text-[var(--text-dim)]">({c.articles})</span>
                    </td>
                    <td className="text-right tabular-nums">{money(c.value)}</td>
                    <td>
                      <div className="flex items-center gap-2">
                        <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-[var(--neutral-muted)]">
                          <div className="h-full rounded-full bg-[var(--primary)]" style={{ width: `${c.share * 100}%` }} />
                        </div>
                        <span className="w-10 text-right text-[11.5px] tabular-nums text-[var(--text-muted)]">
                          {Math.round(c.share * 100)} %
                        </span>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </DataTablePanel>
        </div>

        <div className="grid gap-4 desktop:grid-cols-2">
          <DataTablePanel title={t("topTitle")} empty={data?.top.length === 0 ? t("empty") : undefined}>
            {articleTable(data?.top ?? [], false)}
          </DataTablePanel>
          <DataTablePanel
            title={t("slowTitle", { days: data?.slowDays ?? 60 })}
            empty={data && data.slowMovers.length === 0 ? t("slowEmpty") : undefined}
          >
            {articleTable(data?.slowMovers ?? [], true)}
          </DataTablePanel>
        </div>
        <p className="text-[12px] text-[var(--text-dim)]">{t("footnote")}</p>
      </div>
    </AppShell>
  );
}
