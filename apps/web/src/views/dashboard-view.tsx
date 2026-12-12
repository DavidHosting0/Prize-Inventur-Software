"use client";

import { useMemo, useState, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { useSession } from "next-auth/react";
import { getISOWeek } from "date-fns";
import {
  AlertTriangle,
  ArrowLeftRight,
  ArrowUpRight,
  Bell,
  ClipboardCheck,
  ClipboardList,
  Receipt,
  ShoppingCart,
  SlidersHorizontal,
  Trash2,
  Truck,
  Undo2,
  Warehouse,
} from "lucide-react";
import {
  Badge,
  Card,
  CardTitle,
  KpiCard,
  buttonClassName,
  cn,
} from "@prize/ui";
import { AppShell } from "@/components/app-shell";
import { HotelLink } from "@/components/hotel-link";
import { WeekBars } from "@/components/week-bars";
import { formatMoney } from "@/lib/money";
import { personInitials } from "@/lib/hotel-badge";

type Movement = {
  id: string;
  type: string;
  quantity: string;
  reason: string | null;
  createdAt: string;
  value: number | null;
  product: { name: string; unit: string };
  costCenter: { name: string } | null;
  user: { name: string } | null;
};

type Summary = {
  kpis: {
    stockValue: number;
    criticalItems: number;
    belowMin: number;
    openOrders: number;
    openReceipts: number;
  };
  criticalProducts: { id: string; name: string; qty: number; min: number; unit: string }[];
  alerts: { id: string; title: string; body: string }[];
  recentMovements: Movement[];
  usage: {
    month: number;
    previousMonthToDate: number;
    revenueMonthNet: number;
    costCenters: { id: string; name: string | null; usage: number; revenue: number }[];
    weeks: { week: string; byCostCenter: Record<string, number>; revenue: number }[];
  };
  openCountId: string | null;
};

type Live = {
  id: string;
  name: string;
  status: string;
  startedAt: string;
  totals: { items: number; counted: number; activeCounters: number };
  counters: { id: string; name: string; active: boolean }[];
  zones: { id: string | null; name: string | null; articles: number }[];
};

const SERIES_COLORS = [
  "var(--chart-1)",
  "var(--chart-2)",
  "var(--chart-3)",
  "var(--chart-4)",
  "#8a93a3",
  "#b7c0cc",
];
const NONE = "none";
const NONE_COLOR = "#dde2e9";

const MOVEMENT_ICONS: Record<string, typeof Truck> = {
  SALE: ShoppingCart,
  PURCHASE: Truck,
  INVENTORY_ADJUSTMENT: ClipboardCheck,
  TRANSFER: ArrowLeftRight,
  WASTE: Trash2,
  RETURN: Undo2,
  MANUAL_ADJUSTMENT: SlidersHorizontal,
};

function useRelativeTime(locale: string) {
  return useMemo(() => {
    const rtf = new Intl.RelativeTimeFormat(locale, { numeric: "auto" });
    return (iso: string) => {
      const diff = (new Date(iso).getTime() - Date.now()) / 1000;
      const abs = Math.abs(diff);
      if (abs < 60) return rtf.format(Math.round(diff), "second");
      if (abs < 3600) return rtf.format(Math.round(diff / 60), "minute");
      if (abs < 86400) return rtf.format(Math.round(diff / 3600), "hour");
      return rtf.format(Math.round(diff / 86400), "day");
    };
  }, [locale]);
}

function CardLink({ href, children }: { href: string; children: ReactNode }) {
  return (
    <HotelLink
      href={href}
      className="shrink-0 text-[12.5px] font-medium text-[var(--primary)] hover:underline"
    >
      {children}
    </HotelLink>
  );
}

function KpiArrow({ href }: { href: string }) {
  return (
    <HotelLink href={href} className="text-[var(--text-dim)] hover:text-[var(--primary)]" aria-hidden="true" tabIndex={-1}>
      <ArrowUpRight className="h-4 w-4" />
    </HotelLink>
  );
}

export default function DashboardPage() {
  const t = useTranslations("dashboard");
  const tn = useTranslations("nav");
  const tc = useTranslations("common");
  const { data: session } = useSession();
  const currency = session?.user?.currency ?? "CHF";
  const locale = session?.user?.hotelLocale ?? "de-CH";
  const [view, setView] = useState<"usage" | "revenue">("usage");
  const relative = useRelativeTime(locale);

  const { data, isLoading, dataUpdatedAt } = useQuery({
    queryKey: ["dashboard-summary"],
    queryFn: async () => {
      const res = await fetch("/api/v1/dashboard/summary");
      if (!res.ok) throw new Error("Failed");
      return (await res.json()) as Summary;
    },
  });

  const live = useQuery({
    queryKey: ["dashboard-count-live", data?.openCountId],
    queryFn: async () => {
      const res = await fetch(`/api/v1/inventory-counts/${data!.openCountId}/live`);
      if (!res.ok) throw new Error("Failed");
      return (await res.json()) as Live;
    },
    enabled: Boolean(data?.openCountId),
    refetchInterval: 20_000,
    refetchIntervalInBackground: false,
  });

  const money = (n: number) => formatMoney(n, currency, locale);
  const whole = useMemo(
    () => new Intl.NumberFormat(locale, { maximumFractionDigits: 0 }),
    [locale]
  );
  const pct = useMemo(
    () => new Intl.NumberFormat(locale, { minimumFractionDigits: 1, maximumFractionDigits: 1 }),
    [locale]
  );
  const monthName = new Date().toLocaleDateString(locale, { month: "long" });

  const hour = new Date().getHours();
  const firstName = (session?.user?.name ?? "").split(/\s+/)[0] ?? "";
  const greeting = t(
    hour < 11 ? "greetingMorning" : hour < 18 ? "greetingDay" : "greetingEvening",
    { name: firstName }
  );
  const updated = t("updated", {
    date: new Date().toLocaleDateString(locale, {
      weekday: "long",
      day: "numeric",
      month: "long",
      year: "numeric",
    }),
    time: new Date(dataUpdatedAt || Date.now()).toLocaleTimeString(locale, {
      hour: "2-digit",
      minute: "2-digit",
    }),
  });

  const actions = (
    <>
      <HotelLink href="/pos" className={buttonClassName({ variant: "secondary" })}>
        <ShoppingCart className="h-4 w-4 text-[var(--text-muted)]" />
        {t("openPos")}
      </HotelLink>
      <HotelLink href="/inventory" className={buttonClassName()}>
        <ClipboardList className="h-4 w-4" />
        {t("startCount")}
      </HotelLink>
    </>
  );

  return (
    <AppShell
      title={greeting}
      subtitle={updated}
      breadcrumbs={[{ label: tn("items.dashboard") }]}
      actions={actions}
    >
      {isLoading || !data ? (
        <div className="text-sm text-[var(--text-muted)]">{tc("loading")}</div>
      ) : (
        <Overview
          data={data}
          live={live.data ?? null}
          view={view}
          setView={setView}
          money={money}
          whole={(n) => whole.format(n)}
          percent={(n) => pct.format(n)}
          monthName={monthName}
          currency={currency}
          relative={relative}
        />
      )}
    </AppShell>
  );
}

function Overview({
  data,
  live,
  view,
  setView,
  money,
  whole,
  percent,
  monthName,
  currency,
  relative,
}: {
  data: Summary;
  live: Live | null;
  view: "usage" | "revenue";
  setView: (v: "usage" | "revenue") => void;
  money: (n: number) => string;
  whole: (n: number) => string;
  percent: (n: number) => string;
  monthName: string;
  currency: string;
  relative: (iso: string) => string;
}) {
  const t = useTranslations("dashboard");
  const k = data.kpis;
  const u = data.usage;

  const named = u.costCenters.filter((c) => c.id !== NONE);
  const none = u.costCenters.find((c) => c.id === NONE);
  const colors: Record<string, string> = { [NONE]: NONE_COLOR, revenue: "var(--chart-1)" };
  named.forEach((c, i) => (colors[c.id] = SERIES_COLORS[i % SERIES_COLORS.length]!));
  const ccLabel = (id: string) =>
    id === "revenue"
      ? t("revenueChartTitle")
      : (u.costCenters.find((c) => c.id === id)?.name ?? t("noCostCenter"));
  const order = [...named.map((c) => c.id), NONE];

  const bars = u.weeks.map((w, i) => {
    const n = getISOWeek(new Date(`${w.week}T12:00:00`));
    return {
      label: t("weekShort", { n }),
      running: i === u.weeks.length - 1,
      parts:
        view === "usage"
          ? order.map((id) => ({ key: id, value: w.byCostCenter[id] ?? 0 }))
          : [{ key: "revenue", value: w.revenue }],
    };
  });
  const lastWeek = getISOWeek(new Date());
  const anyValue = bars.some((b) => b.parts.some((p) => p.value > 0));
  const weekUsage = u.weeks.map((w) =>
    Object.values(w.byCostCenter).reduce((s, v) => s + v, 0)
  );

  const usageDelta =
    u.previousMonthToDate > 0
      ? ((u.month - u.previousMonthToDate) / u.previousMonthToDate) * 100
      : null;
  const foodCost = u.revenueMonthNet > 0 ? (u.month / u.revenueMonthNet) * 100 : null;
  const below = k.criticalItems + k.belowMin;

  const rows = [...named, ...(none && (none.usage || none.revenue) ? [none] : [])];

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-1 gap-4 tablet:grid-cols-2 desktop:grid-cols-4 [&>*]:min-w-0">
        <KpiCard
          label={t("stockValue")}
          icon={<Warehouse />}
          value={money(k.stockValue)}
          hint={t("stockValueHint")}
          action={<KpiArrow href="/warehouse" />}
        />
        <KpiCard
          label={t("usageMonth", { month: monthName })}
          icon={<Receipt />}
          value={money(u.month)}
          trend={weekUsage}
          delta={
            usageDelta == null
              ? undefined
              : {
                  text: `${usageDelta >= 0 ? "+" : "−"}${percent(Math.abs(usageDelta))} %`,
                  tone: "neutral",
                }
          }
          hint={
            foodCost != null
              ? t("foodCostHint", { pct: percent(foodCost) })
              : usageDelta != null
                ? t("vsPrevMonth")
                : undefined
          }
          action={<KpiArrow href="/reports" />}
        />
        <KpiCard
          label={t("belowMin")}
          icon={<AlertTriangle />}
          iconTone={below > 0 ? "warning" : "success"}
          value={
            <>
              {below}{" "}
              <span className="text-[14px] font-medium tracking-normal text-[var(--text-dim)]">
                {t("itemsUnit")}
              </span>
            </>
          }
          hint={k.criticalItems > 0 ? t("belowMinHint", { n: k.criticalItems }) : below === 0 ? t("belowMinNone") : undefined}
          tone={k.criticalItems > 0 ? "danger" : "default"}
          action={<KpiArrow href="/warehouse" />}
        />
        <KpiCard
          label={t("openOrders")}
          icon={<Truck />}
          value={k.openOrders}
          hint={t("openOrdersHint", { n: k.openReceipts })}
          action={<KpiArrow href="/orders" />}
        />
      </div>

      <div className="grid grid-cols-1 gap-4 desktop:grid-cols-[1.25fr_1fr] [&>*]:min-w-0">
        <Card>
          <div className="flex flex-wrap items-start justify-between gap-3 px-[18px] pt-4">
            <CardTitle
              title={view === "usage" ? t("usageChart") : t("revenueChartTitle")}
              subtitle={
                view === "usage"
                  ? t("usageChartSub", { currency })
                  : t("revenueChartSub", { currency })
              }
            />
            <div className="inline-flex shrink-0 overflow-hidden rounded-[var(--radius-sm)] border border-[var(--border)] bg-[var(--card)] shadow-[var(--shadow-sm)]">
              {(["usage", "revenue"] as const).map((v) => (
                <button
                  key={v}
                  type="button"
                  onClick={() => setView(v)}
                  aria-pressed={view === v}
                  className={cn(
                    "border-r border-[var(--border)] px-3 py-1.5 text-[12.5px] last:border-r-0",
                    view === v
                      ? "bg-[var(--subtle)] font-medium text-[var(--text)]"
                      : "text-[var(--text-muted)] hover:text-[var(--text)]"
                  )}
                >
                  {v === "usage" ? t("tabUsage") : t("tabRevenue")}
                </button>
              ))}
            </div>
          </div>
          <div className="px-[18px] pb-4 pt-2">
            {anyValue ? (
              <WeekBars
                bars={bars}
                colors={colors}
                formatValue={money}
                formatAxis={whole}
                averageLabel={(v) => t("average", { value: v })}
                seriesLabel={ccLabel}
              />
            ) : (
              <div className="flex h-[212px] items-center justify-center text-[13px] text-[var(--text-dim)]">
                {t("noUsage")}
              </div>
            )}
            <div className="mt-1 flex flex-wrap items-center gap-x-4 gap-y-1 text-[12px] text-[var(--text-muted)]">
              {view === "usage"
                ? order
                    .filter((id) => id !== NONE || u.weeks.some((w) => (w.byCostCenter[NONE] ?? 0) > 0))
                    .map((id) => (
                      <span key={id} className="inline-flex items-center gap-1.5">
                        <span className="h-[9px] w-[9px] rounded-[2px]" style={{ background: colors[id] }} />
                        {ccLabel(id)}
                      </span>
                    ))
                : null}
              <span className="ml-auto text-[var(--text-dim)]">{t("weekRunning", { n: lastWeek })}</span>
            </div>
          </div>
        </Card>

        <Card className="flex flex-col">
          <div className="flex items-start justify-between gap-3 px-[18px] pb-3 pt-4">
            <CardTitle
              title={t("foodCostTitle")}
              subtitle={t("foodCostSub", { month: monthName })}
            />
            <CardLink href="/reports">{t("toReports")}</CardLink>
          </div>
          <div className="overflow-x-auto">
          <table className="app-table whitespace-nowrap">
            <thead>
              <tr>
                <th className="!pl-[18px]">{t("colCostCenter")}</th>
                <th className="text-right">{t("colUsage")}</th>
                <th className="text-right">{t("colRevenue")}</th>
                <th className="w-[34%] min-w-[140px] !pr-[18px]">{t("colFoodCost")}</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((c) => {
                const fc = c.revenue > 0 ? (c.usage / c.revenue) * 100 : null;
                return (
                  <tr key={c.id}>
                    <td className="!pl-[18px] font-medium">{c.name ?? t("noCostCenter")}</td>
                    <td className="text-right text-[var(--text-muted)]">{whole(c.usage)}</td>
                    <td className="text-right text-[var(--text-muted)]">{whole(c.revenue)}</td>
                    <td className="!pr-[18px]">
                      <FoodCostBar value={fc} label={fc == null ? "—" : `${percent(fc)} %`} />
                    </td>
                  </tr>
                );
              })}
            </tbody>
            <tfoot>
              <tr className="bg-[var(--subtle)] font-semibold">
                <td className="!pl-[18px] border-t border-[var(--border)] px-3.5 py-2.5">{t("total")}</td>
                <td className="border-t border-[var(--border)] px-3.5 py-2.5 text-right">{whole(u.month)}</td>
                <td className="border-t border-[var(--border)] px-3.5 py-2.5 text-right">{whole(u.revenueMonthNet)}</td>
                <td className="border-t border-[var(--border)] px-3.5 py-2.5 !pr-[18px] text-right">
                  {foodCost == null ? "—" : `${percent(foodCost)} %`}
                </td>
              </tr>
            </tfoot>
          </table>
          </div>
          {u.revenueMonthNet <= 0 ? (
            <div className="px-[18px] py-3 text-[12px] text-[var(--text-dim)]">{t("noRevenue")}</div>
          ) : null}
        </Card>
      </div>

      <div className="grid grid-cols-1 gap-4 tablet:grid-cols-2 desktop:grid-cols-[1.1fr_1fr_1fr] [&>*]:min-w-0">
        <CountCard live={live} hasCount={Boolean(data.openCountId)} relative={relative} />
        <AlertsCard data={data} />
        <ActivityCard data={data} money={money} relative={relative} />
      </div>
    </div>
  );
}

function FoodCostBar({ value, label }: { value: number | null; label: string }) {
  return (
    <div className="flex items-center gap-2.5">
      <div className="relative h-1.5 flex-1 overflow-hidden rounded-full bg-[var(--border-subtle)]">
        {value != null ? (
          <span
            className="absolute inset-y-0 left-0 rounded-full bg-[var(--chart-1)]"
            style={{ width: `${Math.min(value, 60) / 0.6}%` }}
          />
        ) : null}
      </div>
      <span className="w-[54px] whitespace-nowrap text-right font-medium">{label}</span>
    </div>
  );
}

function CountCard({
  live,
  hasCount,
  relative,
}: {
  live: Live | null;
  hasCount: boolean;
  relative: (iso: string) => string;
}) {
  const t = useTranslations("dashboard");
  if (!hasCount) {
    return (
      <Card className="flex flex-col">
        <div className="px-[18px] pt-4">
          <CardTitle title={t("countTitle")} />
        </div>
        <div className="flex flex-1 flex-col items-start justify-center gap-3 px-[18px] py-6">
          <div className="text-[13px] font-medium">{t("countNone")}</div>
          <div className="text-[12.5px] text-[var(--text-dim)]">{t("countNoneHint")}</div>
          <HotelLink href="/inventory" className={buttonClassName({ variant: "secondary", size: "sm" })}>
            <ClipboardList className="h-4 w-4 text-[var(--text-muted)]" />
            {t("startCount")}
          </HotelLink>
        </div>
      </Card>
    );
  }
  if (!live) {
    return <Card className="min-h-[260px] animate-pulse" />;
  }
  const p = live.totals.items ? Math.round((live.totals.counted / live.totals.items) * 100) : 0;
  const maxZone = Math.max(...live.zones.map((z) => z.articles), 1);
  const statusKey = `countStatus${live.status}`;
  return (
    <Card className="flex flex-col">
      <div className="flex items-start justify-between gap-3 px-[18px] pt-4">
        <CardTitle
          title={live.name}
          subtitle={[
            t("countStarted", { time: relative(live.startedAt) }),
            live.totals.activeCounters ? t("countPeople", { n: live.totals.activeCounters }) : null,
          ]
            .filter(Boolean)
            .join(" · ")}
        />
        <Badge tone="primary">{t.has(statusKey) ? t(statusKey) : live.status}</Badge>
      </div>
      <div className="flex flex-1 flex-col px-[18px] pb-4 pt-3">
        <div className="mb-2 flex items-baseline justify-between">
          <span className="text-[22px] font-semibold tabular-nums">{p} %</span>
          <span className="text-[12.5px] text-[var(--text-dim)] tabular-nums">
            {t("countProgress", { counted: live.totals.counted, total: live.totals.items })}
          </span>
        </div>
        <div className="progress mb-3.5" data-done={p === 100 ? "true" : undefined}>
          <span style={{ width: `${p}%` }} />
        </div>
        <div className="space-y-1.5">
          {live.zones.slice(0, 5).map((z) => (
            <div key={z.id ?? "none"} className="grid grid-cols-[96px_1fr_72px] items-center gap-2.5 text-[13px]">
              <span className="truncate text-[var(--text-muted)]">{z.name ?? t("noZone")}</span>
              <div className="progress">
                <span style={{ width: `${(z.articles / maxZone) * 100}%` }} />
              </div>
              <span className="text-right text-[12px] text-[var(--text-dim)] tabular-nums">
                {t("zoneArticles", { n: z.articles })}
              </span>
            </div>
          ))}
        </div>
        <div className="mt-auto flex items-center justify-between border-t border-[var(--border-subtle)] pt-3">
          <div className="flex">
            {live.counters.slice(0, 5).map((c, i) => (
              <span
                key={c.id}
                title={c.name}
                className={cn(
                  "user-avatar !h-6 !w-6 border-2 border-[var(--card)] !text-[9.5px]",
                  i > 0 && "-ml-1.5"
                )}
              >
                {personInitials(c.name)}
              </span>
            ))}
          </div>
          <CardLink href={`/inventory/${live.id}/live`}>{t("liveView")} →</CardLink>
        </div>
      </div>
    </Card>
  );
}

/** Short unit label (Fl., Stk., kg) from the stock texts. */
function useUnitShort() {
  const t = useTranslations("stock");
  return (u: string) => (t.has(`unitShort.${u}`) ? t(`unitShort.${u}`) : u);
}

/** Quantities keep up to two decimals, so a rest of 0.12 bottles is not shown as 0. Hotel locale, like the stock page. */
function useQtyFormat() {
  const { data: session } = useSession();
  const locale = session?.user?.hotelLocale ?? "de-CH";
  const fmt = useMemo(() => new Intl.NumberFormat(locale, { maximumFractionDigits: 2 }), [locale]);
  return (n: number) => fmt.format(n);
}

function AlertsCard({ data }: { data: Summary }) {
  const t = useTranslations("dashboard");
  const unitShort = useUnitShort();
  const qty = useQtyFormat();
  const items = [
    ...data.criticalProducts.slice(0, 4).map((p) => ({
      id: `p-${p.id}`,
      tone: p.qty <= p.min * 0.5 ? ("bad" as const) : ("warn" as const),
      icon: AlertTriangle,
      title: t("underMin", { name: p.name }),
      body: t("belowMinItem", { qty: qty(p.qty), min: qty(p.min), unit: unitShort(p.unit) }),
      action: { label: t("order"), href: "/orders" },
    })),
    ...data.alerts.slice(0, 3).map((a) => ({
      id: `a-${a.id}`,
      tone: "info" as const,
      icon: Bell,
      title: a.title,
      body: a.body,
      action: null,
    })),
  ].slice(0, 5);
  const tones = {
    bad: "border-[#f4d3cf] bg-[var(--danger-muted)] text-[var(--danger)]",
    warn: "border-[#f3e2c6] bg-[var(--warning-muted)] text-[var(--warning)]",
    info: "border-[var(--primary-line)] bg-[var(--primary-muted)] text-[var(--primary)]",
  };
  return (
    <Card>
      <div className="flex items-start justify-between gap-3 px-[18px] pt-4">
        <CardTitle
          title={t("alerts")}
          subtitle={items.length ? t("alertsSub", { n: items.length }) : undefined}
        />
        <CardLink href="/warehouse">{t("all")}</CardLink>
      </div>
      <div className="px-[18px] pb-3 pt-1.5">
        {items.length === 0 ? (
          <div className="py-8 text-center text-[13px] text-[var(--text-dim)]">{t("alertsNone")}</div>
        ) : (
          items.map((a, i) => {
            const Icon = a.icon;
            return (
              <div
                key={a.id}
                className={cn("flex items-center gap-3 py-2.5", i > 0 && "border-t border-[var(--border-subtle)]")}
              >
                <span className={cn("flex h-8 w-8 shrink-0 items-center justify-center rounded-[8px] border", tones[a.tone])}>
                  <Icon className="h-4 w-4" />
                </span>
                <div className="min-w-0 flex-1">
                  <div className="truncate text-[13px] font-medium">{a.title}</div>
                  <div className="truncate text-[12px] text-[var(--text-dim)]">{a.body}</div>
                </div>
                {a.action ? (
                  <HotelLink
                    href={a.action.href}
                    className={buttonClassName({ variant: "secondary", size: "sm", className: "!h-7 shadow-none" })}
                  >
                    {a.action.label}
                  </HotelLink>
                ) : null}
              </div>
            );
          })
        )}
      </div>
    </Card>
  );
}

function ActivityCard({
  data,
  money,
  relative,
}: {
  data: Summary;
  money: (n: number) => string;
  relative: (iso: string) => string;
}) {
  const t = useTranslations("dashboard");
  const unitShort = useUnitShort();
  const qtyFmt = useQtyFormat();
  const list = data.recentMovements.slice(0, 6);
  return (
    <Card>
      <div className="flex items-start justify-between gap-3 px-[18px] pt-4">
        <CardTitle title={t("recentActivity")} subtitle={t("activitySub")} />
        <CardLink href="/warehouse">{t("toStock")}</CardLink>
      </div>
      <div className="px-[18px] pb-4 pt-3">
        {list.length === 0 ? (
          <div className="py-8 text-center text-[13px] text-[var(--text-dim)]">{t("noActivity")}</div>
        ) : (
          list.map((m, i) => {
            const Icon = MOVEMENT_ICONS[m.type] ?? SlidersHorizontal;
            const qty = Number(m.quantity);
            const typeKey = `movement.${m.type}`;
            const meta = [
              t.has(typeKey) ? t(typeKey) : m.type,
              m.costCenter?.name,
              m.value != null && m.value !== 0 ? money(Math.abs(m.value)) : null,
              relative(m.createdAt),
            ]
              .filter(Boolean)
              .join(" · ");
            return (
              <div key={m.id} className={cn("relative flex gap-3", i < list.length - 1 && "pb-3.5")}>
                {i < list.length - 1 ? (
                  <span className="absolute bottom-0 left-[15.5px] top-8 w-px bg-[var(--border-subtle)]" />
                ) : null}
                <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-[var(--border-subtle)] bg-[var(--subtle)] text-[var(--text-muted)]">
                  <Icon className="h-4 w-4" />
                </span>
                <div className="min-w-0 flex-1">
                  <div className="flex items-baseline justify-between gap-2 text-[13px]">
                    <span className="truncate">{m.product.name}</span>
                    <span
                      className={cn(
                        "shrink-0 font-medium tabular-nums",
                        qty > 0 ? "text-[var(--success)]" : "text-[var(--text)]"
                      )}
                    >
                      {qty > 0 ? "+" : "−"}
                      {qtyFmt(Math.abs(qty))} {unitShort(m.product.unit)}
                    </span>
                  </div>
                  <div className="truncate text-[12px] text-[var(--text-dim)]">{meta}</div>
                </div>
              </div>
            );
          })
        )}
      </div>
    </Card>
  );
}
