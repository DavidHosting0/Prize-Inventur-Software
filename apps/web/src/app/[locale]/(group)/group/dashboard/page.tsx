"use client";

import { useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import { useLocale, useTranslations } from "next-intl";
import { useSession } from "next-auth/react";
import { ArrowRight, Building2, ClipboardCheck, Receipt, Scale, Warehouse } from "lucide-react";
import { Badge, Card, CardTitle, KpiCard, buttonClassName, cn } from "@prize/ui";
import { GroupShell } from "@/components/group-shell";
import { HotelAvatar } from "@/components/hotel-switcher";
import { Link } from "@/i18n/navigation";
import { formatMoney } from "@/lib/money";
import { hotelAppPath } from "@/lib/hotel-url";

type ByHotel = {
  id: string;
  name: string;
  slug: string;
  city: string | null;
  currency: string;
  stockValue: number;
  criticalStock: number;
  usageMonth: number;
  revenueMonthNet: number;
  runningCount: { id: string; name: string; status: string; items: number; counted: number } | null;
  lastCount: {
    id: string;
    name: string;
    closedAt: string | null;
    valueDiff: number;
    countedValue: number | null;
  } | null;
};

type GroupDashboard = {
  hotels: number;
  currency?: string | null;
  currencies?: string[];
  totals: { stockValue: number | null };
  byHotel: ByHotel[];
  usage: { month: number | null; revenueMonthNet: number | null; weeks: number[] };
  counts: {
    running: number;
    review: number;
    closedThisMonth: number;
    valueDiffLast: number | null;
    countedValueLast: number | null;
  };
  differences: {
    hotelId: string;
    hotelName: string;
    currency: string;
    productName: string;
    unit: string;
    difference: number;
    valueDiff: number;
  }[];
};

export default function GroupDashboardPage() {
  const t = useTranslations("group");
  const tc = useTranslations("common");
  const { data: session } = useSession();
  const appLocale = useLocale();
  const locale = session?.user?.hotelLocale ?? "de-CH";

  const { data, isLoading } = useQuery({
    queryKey: ["group-dashboard"],
    queryFn: async () => {
      const res = await fetch("/api/v1/group/dashboard");
      if (!res.ok) throw new Error("Failed");
      return (await res.json()) as GroupDashboard;
    },
  });

  const currency = data?.currency ?? data?.byHotel?.[0]?.currency ?? "CHF";
  const mixed = (data?.currencies?.length ?? 0) > 1;
  const monthName = new Date().toLocaleDateString(locale, { month: "long" });
  const pct = useMemo(
    () => new Intl.NumberFormat(locale, { minimumFractionDigits: 1, maximumFractionDigits: 1 }),
    [locale]
  );
  const money = (v: number | null, cur = currency) => (v == null ? "—" : formatMoney(v, cur, locale));
  const signedPct = (v: number) => {
    const abs = Math.abs(v);
    const text = abs > 0 && abs < 0.1 ? abs.toLocaleString(locale, { maximumFractionDigits: 2 }) : pct.format(abs);
    return `${v > 0 ? "+" : v < 0 ? "−" : ""}${text} %`;
  };

  const subtitle = data
    ? mixed
      ? t("overviewSubMixed", { n: data.hotels, month: monthName })
      : t("overviewSub", { n: data.hotels, month: monthName, currency })
    : undefined;

  const actions = (
    <>
      <Link href="/group/hotels" className={buttonClassName({ variant: "secondary" })}>
        <Building2 className="h-4 w-4 text-[var(--text-muted)]" />
        {t("manageHotels")}
      </Link>
      <Link href="/group/inventory" className={buttonClassName()}>
        <ClipboardCheck className="h-4 w-4" />
        {t("planCounts")}
      </Link>
    </>
  );

  return (
    <GroupShell title={t("overviewTitle")} subtitle={subtitle} actions={actions}>
      {isLoading || !data ? (
        <div className="text-sm text-[var(--text-muted)]">{tc("loading")}</div>
      ) : (
        <div className="space-y-4">
          {mixed ? (
            <div className="rounded-[var(--radius)] border border-[#f3e2c6] bg-[var(--warning-muted)] px-4 py-3 text-[13px] text-[var(--warning)]">
              {t("mixedCurrencies", { currencies: (data.currencies ?? []).join(", ") })}
            </div>
          ) : null}

          <div className="grid grid-cols-1 gap-4 tablet:grid-cols-2 desktop:grid-cols-4 [&>*]:min-w-0">
            <KpiCard label={t("kpiStock")} icon={<Warehouse />} value={money(data.totals.stockValue)} />
            <KpiCard
              label={t("kpiUsage", { month: monthName })}
              icon={<Receipt />}
              value={money(data.usage.month)}
              trend={data.usage.weeks}
              hint={
                data.usage.month != null && data.usage.revenueMonthNet
                  ? t("kpiFoodCost", { pct: pct.format((data.usage.month / data.usage.revenueMonthNet) * 100) })
                  : undefined
              }
            />
            <KpiCard
              label={t("kpiCounts")}
              icon={<ClipboardCheck />}
              value={
                <>
                  {data.counts.running}{" "}
                  <span className="text-[14px] font-medium tracking-normal text-[var(--text-dim)]">
                    {data.counts.running === 1 ? t("kpiCountsRunningOne") : t("kpiCountsRunning")}
                  </span>
                </>
              }
              hint={[
                data.counts.review ? t("kpiCountsReview", { n: data.counts.review }) : null,
                t("kpiCountsHint", { n: data.counts.closedThisMonth, month: monthName }),
              ]
                .filter(Boolean)
                .join(" · ")}
            />
            <DiffKpi data={data} money={money} signedPct={signedPct} />
          </div>

          <Card className="overflow-hidden">
            <div className="flex flex-wrap items-start justify-between gap-3 border-b border-[var(--border)] px-[18px] pb-3 pt-4">
              <CardTitle title={t("compareTitle")} subtitle={t("compareSub")} />
            </div>
            <div className="overflow-x-auto">
              <table className="app-table whitespace-nowrap">
                <thead>
                  <tr>
                    <th className="!pl-[18px]">{t("colHotel")}</th>
                    <th className="text-right">{t("colStock")}</th>
                    <th className="text-right">{t("colUsage")}</th>
                    <th className="text-right">{t("colRevenue")}</th>
                    <th className="min-w-[180px]">{t("colFoodCost")}</th>
                    <th className="text-right">{t("colBelowMin")}</th>
                    <th>{t("colLastCount")}</th>
                    <th className="text-right">{t("colDiff")}</th>
                    <th className="!pr-[18px]" />
                  </tr>
                </thead>
                <tbody>
                  {data.byHotel.map((h) => {
                    const href = hotelAppPath(h.slug, appLocale, "/dashboard");
                    const fc = h.revenueMonthNet > 0 ? (h.usageMonth / h.revenueMonthNet) * 100 : null;
                    const diffPct =
                      h.lastCount?.countedValue ? (h.lastCount.valueDiff / h.lastCount.countedValue) * 100 : null;
                    return (
                      <tr key={h.id}>
                        <td className="!pl-[18px]">
                          <a href={href} className="flex items-center gap-2.5">
                            <HotelAvatar name={h.name} slug={h.slug} />
                            <span>
                              <span className="block font-medium">{h.name}</span>
                              <span className="block text-[12px] text-[var(--text-dim)]">
                                {[h.city, h.currency].filter(Boolean).join(" · ")}
                              </span>
                            </span>
                          </a>
                        </td>
                        <td className="text-right">{money(h.stockValue, h.currency)}</td>
                        <td className="text-right">{money(h.usageMonth, h.currency)}</td>
                        <td className="text-right text-[var(--text-muted)]">{money(h.revenueMonthNet, h.currency)}</td>
                        <td>
                          <div className="flex items-center gap-2.5">
                            <div className="relative h-1.5 flex-1 overflow-hidden rounded-full bg-[var(--border-subtle)]">
                              {fc != null ? (
                                <span
                                  className="absolute inset-y-0 left-0 rounded-full bg-[var(--chart-1)]"
                                  style={{ width: `${Math.min(fc, 60) / 0.6}%` }}
                                />
                              ) : null}
                            </div>
                            <span className="w-[54px] text-right font-medium">
                              {fc == null ? "—" : `${pct.format(fc)} %`}
                            </span>
                          </div>
                        </td>
                        <td className={cn("text-right", h.criticalStock > 0 && "font-medium text-[var(--warning)]")}>
                          {h.criticalStock}
                        </td>
                        <td>
                          <CountBadge hotel={h} locale={locale} />
                        </td>
                        <td
                          className={cn(
                            "text-right font-medium",
                            diffPct != null && Math.abs(diffPct) >= 2
                              ? "text-[var(--danger)]"
                              : diffPct != null && Math.abs(diffPct) >= 1
                                ? "text-[var(--warning)]"
                                : ""
                          )}
                        >
                          {diffPct == null ? "—" : signedPct(diffPct)}
                        </td>
                        <td className="!pr-[18px] text-right">
                          <a
                            href={href}
                            className="inline-flex items-center gap-1 text-[12.5px] font-medium text-[var(--primary)] hover:underline"
                          >
                            {t("open")}
                            <ArrowRight className="h-3.5 w-3.5" />
                          </a>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </Card>

          <div className="grid grid-cols-1 gap-4 desktop:grid-cols-2 [&>*]:min-w-0">
            <PlanCard data={data} locale={locale} />
            <DifferencesCard data={data} money={money} />
          </div>
        </div>
      )}
    </GroupShell>
  );
}

function DiffKpi({
  data,
  money,
  signedPct,
}: {
  data: GroupDashboard;
  money: (v: number | null) => string;
  signedPct: (v: number) => string;
}) {
  const t = useTranslations("group");
  const { valueDiffLast, countedValueLast } = data.counts;
  const share = valueDiffLast != null && countedValueLast ? (valueDiffLast / countedValueLast) * 100 : null;
  const hasAny = data.byHotel.some((h) => h.lastCount);
  return (
    <KpiCard
      label={t("kpiDiff")}
      icon={<Scale />}
      iconTone={valueDiffLast != null && valueDiffLast < 0 ? "danger" : "primary"}
      value={
        !hasAny || valueDiffLast == null
          ? "—"
          : `${valueDiffLast < 0 ? "−" : valueDiffLast > 0 ? "+" : ""}${money(Math.abs(valueDiffLast))}`
      }
      delta={share != null ? { text: signedPct(share), tone: share < 0 ? "danger" : "neutral" } : undefined}
      hint={hasAny ? t("kpiDiffHint") : t("kpiDiffNone")}
    />
  );
}

function CountBadge({ hotel, locale }: { hotel: ByHotel; locale: string }) {
  const t = useTranslations("group");
  const r = hotel.runningCount;
  if (r?.status === "REVIEW") return <Badge tone="warning">{t("countReview")}</Badge>;
  if (r) {
    const p = r.items ? Math.round((r.counted / r.items) * 100) : 0;
    return <Badge tone="primary">{t("countRunning", { pct: p })}</Badge>;
  }
  if (hotel.lastCount?.closedAt) {
    return (
      <Badge tone="success">{new Date(hotel.lastCount.closedAt).toLocaleDateString(locale)}</Badge>
    );
  }
  return <Badge>{t("countNone")}</Badge>;
}

function PlanCard({ data, locale }: { data: GroupDashboard; locale: string }) {
  const t = useTranslations("group");
  return (
    <Card>
      <div className="flex items-start justify-between gap-3 px-[18px] pt-4">
        <CardTitle title={t("planTitle")} subtitle={t("planSub")} />
        <Link href="/group/inventory" className="shrink-0 text-[12.5px] font-medium text-[var(--primary)] hover:underline">
          {t("calendar")}
        </Link>
      </div>
      <div className="px-[18px] pb-3 pt-2">
        {data.byHotel.map((h, i) => {
          const r = h.runningCount;
          const p = r?.items ? Math.round((r.counted / r.items) * 100) : 0;
          const text = r
            ? r.status === "REVIEW"
              ? t("planReview", { name: r.name })
              : t("planRunning", { name: r.name, counted: r.counted, items: r.items })
            : h.lastCount?.closedAt
              ? t("planLast", { date: new Date(h.lastCount.closedAt).toLocaleDateString(locale) })
              : t("planNever");
          return (
            <div
              key={h.id}
              className={cn("flex items-center gap-3 py-2.5", i > 0 && "border-t border-[var(--border-subtle)]")}
            >
              <HotelAvatar name={h.name} slug={h.slug} />
              <div className="min-w-0 flex-1">
                <div className="truncate text-[13px] font-medium">{h.name}</div>
                <div className="truncate text-[12px] text-[var(--text-dim)]">{text}</div>
              </div>
              {r && r.status !== "REVIEW" ? (
                <>
                  <div className="progress w-[90px] mobile:hidden">
                    <span style={{ width: `${p}%` }} />
                  </div>
                  <span className="w-9 text-right text-[12.5px] text-[var(--text-muted)] tabular-nums">{p} %</span>
                </>
              ) : null}
              {r?.status === "REVIEW" ? (
                <Badge tone="warning">{t("badgeReview")}</Badge>
              ) : r ? (
                <Badge tone="primary">{t("badgeRunning")}</Badge>
              ) : h.lastCount ? (
                <Badge tone="success">{t("badgeDone")}</Badge>
              ) : (
                <Badge>{t("badgeNone")}</Badge>
              )}
            </div>
          );
        })}
      </div>
    </Card>
  );
}

function DifferencesCard({
  data,
  money,
}: {
  data: GroupDashboard;
  money: (v: number | null, cur?: string) => string;
}) {
  const t = useTranslations("group");
  return (
    <Card className="overflow-hidden">
      <div className="px-[18px] pb-3 pt-4">
        <CardTitle title={t("diffTitle")} subtitle={t("diffSub")} />
      </div>
      {data.differences.length === 0 ? (
        <div className="px-[18px] pb-8 pt-4 text-center text-[13px] text-[var(--text-dim)]">{t("diffNone")}</div>
      ) : (
        <table className="app-table whitespace-nowrap">
          <thead>
            <tr>
              <th className="!pl-[18px]">{t("colItem")}</th>
              <th>{t("colHotel")}</th>
              <th className="text-right">{t("colQty")}</th>
              <th className="!pr-[18px] text-right">{t("colValue")}</th>
            </tr>
          </thead>
          <tbody>
            {data.differences.map((d, i) => (
              <tr key={`${d.hotelId}-${d.productName}-${i}`}>
                <td className="!pl-[18px] font-medium">{d.productName}</td>
                <td className="text-[var(--text-muted)]">{d.hotelName}</td>
                <td className="text-right">
                  {d.difference > 0 ? "+" : d.difference < 0 ? "−" : ""}
                  {Math.abs(d.difference).toLocaleString()}
                </td>
                <td
                  className={cn(
                    "!pr-[18px] text-right font-medium",
                    d.valueDiff < 0 ? "text-[var(--danger)]" : "text-[var(--success)]"
                  )}
                >
                  {d.valueDiff < 0 ? "−" : "+"}
                  {money(Math.abs(d.valueDiff), d.currency)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </Card>
  );
}
