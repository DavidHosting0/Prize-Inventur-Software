"use client";

import { useQuery } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { useSession } from "next-auth/react";
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { ArrowUpRight } from "lucide-react";
import { Badge, Card, CardBody, CardHeader, KpiCard } from "@prize/ui";
import { AppShell } from "@/components/app-shell";
import { DataTablePanel } from "@/components/data-table-panel";
import { HotelLink } from "@/components/hotel-link";
import { formatMoney } from "@/lib/money";

type Row =
  | { id: string; name: string; type: string; closedAt: string; stockValue: number; ready: false }
  | {
      id: string;
      name: string;
      type: string;
      closedAt: string;
      stockValue: number;
      ready: true;
      from: string;
      days: number;
      consumption: number;
      explained: number;
      unexplained: number;
      unexplainedShare: number | null;
      estimated: boolean;
    };

const ALERT_SHARE = 0.05;

export default function VariancesView() {
  const t = useTranslations("variancesPage");
  const tc = useTranslations("consumption");
  const tn = useTranslations("nav");
  const { data: session } = useSession();
  const currency = session?.user?.currency ?? "CHF";
  const locale = session?.user?.hotelLocale ?? "de-CH";
  const money = (n: number) => formatMoney(n, currency, locale);
  const pct = (n: number | null | undefined) =>
    n == null ? "—" : `${(n * 100).toLocaleString(locale, { maximumFractionDigits: 1 })} %`;
  const date = (d: string) =>
    new Date(d).toLocaleDateString(locale, { day: "2-digit", month: "2-digit", year: "2-digit" });

  const { data, isLoading } = useQuery({
    queryKey: ["analysis-variances"],
    queryFn: async () => (await (await fetch("/api/v1/analysis/variances")).json()) as { counts: Row[] },
  });
  const rows = data?.counts ?? [];
  const ready = rows.filter((r): r is Extract<Row, { ready: true }> => r.ready);
  const last = ready[0];
  const sumConsumption = ready.reduce((s, r) => s + r.consumption, 0);
  const sumUnexplained = ready.reduce((s, r) => s + r.unexplained, 0);
  const avgShare = sumConsumption > 0 ? sumUnexplained / sumConsumption : null;
  const chart = [...ready].reverse().map((r) => ({
    name: date(r.closedAt),
    share: r.unexplainedShare == null ? 0 : Math.round(r.unexplainedShare * 1000) / 10,
  }));

  return (
    <AppShell title={t("title")} subtitle={t("subtitle")} breadcrumbs={[{ label: tn("items.variances") }]}>
      <div className="space-y-4">
        <div className="grid grid-cols-2 gap-3 desktop:grid-cols-4">
          <KpiCard
            label={t("kpiLast")}
            value={last ? pct(last.unexplainedShare) : "—"}
            tone={(last?.unexplainedShare ?? 0) > ALERT_SHARE ? "danger" : "default"}
            hint={last ? last.name : t("none")}
          />
          <KpiCard
            label={t("kpiLastValue")}
            value={last ? money(last.unexplained) : "—"}
            hint={last ? t("ofConsumptionValue", { value: money(last.consumption) }) : undefined}
          />
          <KpiCard label={t("kpiAverage")} value={pct(avgShare)} hint={t("acrossCounts", { n: ready.length })} />
          <KpiCard label={t("kpiTotal")} value={money(sumUnexplained)} hint={t("acrossCounts", { n: ready.length })} />
        </div>

        {chart.length > 1 ? (
          <Card>
            <CardHeader>
              <div className="text-sm font-semibold text-[var(--text)]">{t("chartTitle")}</div>
            </CardHeader>
            <CardBody className="h-56">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={chart}>
                  <CartesianGrid stroke="var(--border-subtle)" strokeDasharray="3 3" vertical={false} />
                  <XAxis dataKey="name" tick={{ fill: "var(--text-dim)", fontSize: 10 }} />
                  <YAxis tick={{ fill: "var(--text-dim)", fontSize: 10 }} unit=" %" width={48} />
                  <Tooltip
                    formatter={(v: number) => [`${v} %`, t("chartShare")]}
                    contentStyle={{ background: "var(--card)", border: "1px solid var(--border)", borderRadius: 8, fontSize: 12 }}
                  />
                  <Bar dataKey="share" fill="var(--primary)" radius={[4, 4, 0, 0]} maxBarSize={36} />
                </BarChart>
              </ResponsiveContainer>
            </CardBody>
          </Card>
        ) : null}

        <DataTablePanel title={t("listTitle")} empty={isLoading ? "…" : rows.length === 0 ? t("empty") : undefined}>
          <table className="app-table">
            <thead>
              <tr>
                <th>{t("colCount")}</th>
                <th>{t("colPeriod")}</th>
                <th className="text-right">{tc("kpiConsumption")}</th>
                <th className="text-right">{tc("kpiExplained")}</th>
                <th className="text-right">{tc("kpiUnexplained")}</th>
                <th className="text-right">{tc("colShare")}</th>
                <th className="text-right">{t("colStockValue")}</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.id}>
                  <td>
                    <div className="font-medium text-[var(--text)]">{r.name}</div>
                    <div className="text-[11.5px] text-[var(--text-dim)]">{t(`types.${r.type}`)}</div>
                  </td>
                  <td className="whitespace-nowrap text-[12.5px] text-[var(--text-muted)]">
                    {r.ready ? `${date(r.from)} – ${date(r.closedAt)}` : date(r.closedAt)}
                  </td>
                  {r.ready ? (
                    <>
                      <td className="text-right tabular-nums">{money(r.consumption)}</td>
                      <td className="text-right tabular-nums">{money(r.explained)}</td>
                      <td className="text-right tabular-nums">{money(r.unexplained)}</td>
                      <td className="text-right">
                        {r.unexplainedShare == null ? (
                          "—"
                        ) : (
                          <Badge
                            tone={r.unexplainedShare > ALERT_SHARE ? "danger" : r.unexplainedShare > 0.02 ? "warning" : "success"}
                            className="normal-case tracking-normal tabular-nums"
                          >
                            {pct(r.unexplainedShare)}
                          </Badge>
                        )}
                      </td>
                    </>
                  ) : (
                    <td colSpan={4} className="text-[12.5px] text-[var(--text-dim)]">
                      {t("startingPoint")}
                    </td>
                  )}
                  <td className="text-right tabular-nums">{money(r.stockValue)}</td>
                  <td className="text-right">
                    {r.ready ? (
                      <HotelLink
                        href={`/inventory/${r.id}/consumption`}
                        className="inline-flex items-center gap-0.5 whitespace-nowrap text-[12.5px] font-semibold text-[var(--primary)] hover:underline"
                      >
                        {t("open")}
                        <ArrowUpRight className="h-3.5 w-3.5" />
                      </HotelLink>
                    ) : null}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </DataTablePanel>
        <p className="text-[12px] text-[var(--text-dim)]">{t("footnote")}</p>
      </div>
    </AppShell>
  );
}
