"use client";

import { Fragment, useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { useSession } from "next-auth/react";
import { ChevronDown, Download, LayoutList, Plus, Rows3, Search } from "lucide-react";
import { Badge, Button, Card, buttonClassName, cn } from "@prize/ui";
import { AppShell } from "@/components/app-shell";
import { HotelLink } from "@/components/hotel-link";
import { KeyboardTable } from "@/components/keyboard-table";
import { StockDetailPanel } from "@/components/stock-detail-panel";
import { useDebouncedValue } from "@/hooks/use-debounced-value";
import { formatMoney, toNumber } from "@/lib/money";
import { stockValue as stockValueOf } from "@/lib/liquid-stock-format";
import { displayQty, stockTone } from "@/lib/stock-display";

type StockStatus = "all" | "critical" | "low" | "ok";

type StockRow = {
  id: string;
  productId: string;
  quantity: string;
  reservedQty: string;
  lastMovementAt: string | null;
  product: {
    name: string;
    sku: string;
    barcode: string | null;
    unit: string;
    minStock: string;
    optimalStock: string;
    maxStock: string;
    purchasePrice: string;
    trackLiquid?: boolean;
    bottleContentMl?: string | null;
    isActive: boolean;
    category: { name: string } | null;
    supplier: { name: string } | null;
  };
};

const PAGE_SIZE = 200;

function csvCell(v: string | number) {
  const s = String(v);
  return /[";\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export default function WarehousePage() {
  const t = useTranslations("stock");
  const tc = useTranslations("common");
  const tn = useTranslations("nav");
  const { data: session } = useSession();
  const [q, setQ] = useState("");
  const debouncedQ = useDebouncedValue(q, 250);
  const [statusFilter, setStatusFilter] = useState<StockStatus>("all");
  const [category, setCategory] = useState("");
  const [grouped, setGrouped] = useState(true);
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());
  const [selectedProductId, setSelectedProductId] = useState<string | null>(null);
  const currency = session?.user?.currency ?? "CHF";
  const locale = session?.user?.hotelLocale ?? "de-CH";
  const canAdjust =
    session?.user?.roleCode === "ADMIN" ||
    (session?.user?.permissions ?? []).includes("stock.adjust");

  const stock = useQuery({
    queryKey: ["stock", debouncedQ],
    queryFn: async () => {
      const params = new URLSearchParams({ pageSize: String(PAGE_SIZE) });
      if (debouncedQ) params.set("q", debouncedQ);
      const res = await fetch(`/api/v1/stock?${params}`);
      if (!res.ok) throw new Error("Failed");
      return res.json();
    },
  });

  const items = (stock.data?.items ?? []) as StockRow[];
  const total = (stock.data?.total ?? items.length) as number;
  const lagerName = stock.data?.warehouse?.name ?? "Lager";
  const lagerValue = (stock.data?.summary?.stockValue ?? 0) as number;

  const qtyFmt = useMemo(
    () => new Intl.NumberFormat(locale, { maximumFractionDigits: 1 }),
    [locale]
  );
  const money = (n: number) => formatMoney(n, currency, locale);
  const unitShort = (u: string) => (t.has(`unitShort.${u}`) ? t(`unitShort.${u}`) : u);
  const timeFmt = (iso: string | null) => {
    if (!iso) return "—";
    const d = new Date(iso);
    const now = new Date();
    const day = (x: Date) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
    const diff = Math.round((day(now) - day(d)) / 86_400_000);
    const time = d.toLocaleTimeString(locale, { hour: "2-digit", minute: "2-digit" });
    if (diff === 0) return t("todayAt", { time });
    if (diff === 1) return t("yesterday");
    if (diff < 7) return `${d.toLocaleDateString(locale, { weekday: "short" })} ${time}`;
    return d.toLocaleDateString(locale);
  };

  const categories = useMemo(
    () =>
      [...new Set(items.map((s) => s.product.category?.name ?? ""))].sort((a, b) =>
        a === "" ? 1 : b === "" ? -1 : a.localeCompare(b, locale)
      ),
    [items, locale]
  );

  const inCategory = useMemo(
    () => items.filter((s) => !category || (s.product.category?.name ?? "") === category),
    [items, category]
  );

  const counts = useMemo(() => {
    const c = { all: inCategory.length, critical: 0, low: 0, ok: 0 };
    for (const s of inCategory) {
      const tone = stockTone(toNumber(s.quantity), toNumber(s.product.minStock));
      if (tone === "danger") c.critical += 1;
      else if (tone === "warning") c.low += 1;
      else c.ok += 1;
    }
    return c;
  }, [inCategory]);

  const filtered = useMemo(
    () =>
      inCategory.filter((s) => {
        const tone = stockTone(toNumber(s.quantity), toNumber(s.product.minStock));
        if (statusFilter === "critical") return tone === "danger";
        if (statusFilter === "low") return tone === "warning";
        if (statusFilter === "ok") return tone === "success";
        return true;
      }),
    [inCategory, statusFilter]
  );

  const groups = useMemo(() => {
    if (!grouped) return [{ key: "", label: "", rows: filtered, value: 0 }];
    const map = new Map<string, StockRow[]>();
    for (const s of filtered) {
      const key = s.product.category?.name ?? "";
      map.set(key, [...(map.get(key) ?? []), s]);
    }
    return [...map.entries()]
      .sort(([a], [b]) => (a === "" ? 1 : b === "" ? -1 : a.localeCompare(b, locale)))
      .map(([key, rows]) => ({
        key,
        label: key || t("noCategory"),
        rows,
        value: rows.reduce((sum, s) => sum + stockValueOf(toNumber(s.quantity), s.product), 0),
      }));
  }, [filtered, grouped, locale, t]);

  /** Rows in screen order, for ↑↓ + Enter. */
  const visibleRows = groups.flatMap((g) => (grouped && collapsed.has(g.key) ? [] : g.rows));

  const toggleGroup = (key: string) =>
    setCollapsed((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });

  const exportCsv = () => {
    const header = [t("sku"), tc("product"), t("category"), t("quantity"), t("unit"), t("minStock"), t("colAvgPrice"), t("value")];
    const lines = filtered.map((s) => {
      const qty = toNumber(s.quantity);
      const shown = displayQty(qty, s.product);
      const min = displayQty(toNumber(s.product.minStock), s.product).amount;
      return [
        s.product.sku,
        s.product.name,
        s.product.category?.name ?? "",
        Number(shown.amount.toFixed(3)),
        unitShort(shown.unit),
        Number(min.toFixed(3)),
        toNumber(s.product.purchasePrice).toFixed(2),
        stockValueOf(qty, s.product).toFixed(2),
      ]
        .map(csvCell)
        .join(";");
    });
    const blob = new Blob(["﻿" + [header.map(csvCell).join(";"), ...lines].join("\r\n")], {
      type: "text/csv;charset=utf-8",
    });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `bestand-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(a.href);
  };

  const statusChips: { id: StockStatus; label: string; count: number; dot?: string }[] = [
    { id: "all", label: tc("all"), count: counts.all },
    { id: "critical", label: t("statusCritical"), count: counts.critical, dot: "var(--danger-dot)" },
    { id: "low", label: t("statusLow"), count: counts.low, dot: "var(--warning-dot)" },
    { id: "ok", label: t("statusOk"), count: counts.ok, dot: "var(--success-dot)" },
  ];

  let kbdIndex = -1;

  return (
    <AppShell
      title={t("title")}
      subtitle={
        stock.data
          ? t("pageSub", { n: total, warehouse: lagerName, value: money(lagerValue) })
          : t("subtitle")
      }
      breadcrumbs={[{ label: tn("items.warehouse") }]}
      actions={
        <>
          <Button variant="secondary" onClick={exportCsv} disabled={!filtered.length}>
            <Download className="h-4 w-4 text-[var(--text-muted)]" />
            {t("export")}
          </Button>
          <HotelLink href="/products" className={buttonClassName()}>
            <Plus className="h-4 w-4" />
            {t("newProduct")}
          </HotelLink>
        </>
      }
    >
      <div className={cn(selectedProductId && "desktop:pr-[376px]")}>
        <Card className="overflow-hidden">
          <div className="flex flex-wrap items-center gap-2 border-b border-[var(--border)] px-3.5 py-3">
            <label className="relative w-full tablet:w-[240px] desktop:w-[260px]">
              <Search className="pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-[var(--text-dim)]" />
              <input
                className="h-8 w-full rounded-[var(--radius-sm)] border border-[var(--border)] bg-[var(--card)] pl-8 pr-2.5 text-[13px] outline-none focus-visible:outline-none placeholder:text-[var(--text-dim)] focus:border-[var(--primary)] focus:ring-[3px] focus:ring-[var(--primary-muted)]"
                placeholder={t("searchPlaceholder")}
                value={q}
                onChange={(e) => setQ(e.target.value)}
                aria-label={tc("search")}
              />
            </label>
            <label className="relative">
              <select
                className="filter-chip h-8 appearance-none pr-7"
                data-active={category ? "true" : undefined}
                value={category}
                onChange={(e) => setCategory(e.target.value)}
                aria-label={t("category")}
              >
                <option value="">{t("allCategories")}</option>
                {categories.map((c) => (
                  <option key={c || "none"} value={c}>
                    {c || t("noCategory")}
                  </option>
                ))}
              </select>
              <ChevronDown className="pointer-events-none absolute right-2 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[var(--text-dim)]" />
            </label>
            <div className="flex flex-wrap items-center gap-1.5">
              {statusChips.map((f) => (
                <button
                  key={f.id}
                  type="button"
                  className="filter-chip h-8"
                  data-active={statusFilter === f.id ? "true" : undefined}
                  onClick={() => setStatusFilter(f.id)}
                >
                  {f.dot ? <span className="h-1.5 w-1.5 rounded-full" style={{ background: f.dot }} /> : null}
                  {f.label}
                  <span className="tabular-nums text-[var(--text-dim)]">{f.count}</span>
                </button>
              ))}
            </div>
            <div className="ml-auto inline-flex overflow-hidden rounded-[var(--radius-sm)] border border-[var(--border)] shadow-[var(--shadow-sm)]">
              {[
                { on: true, icon: LayoutList, label: t("groupByCategory") },
                { on: false, icon: Rows3, label: t("flatList") },
              ].map(({ on, icon: Icon, label }) => (
                <button
                  key={label}
                  type="button"
                  aria-pressed={grouped === on}
                  onClick={() => setGrouped(on)}
                  className={cn(
                    "inline-flex h-8 items-center gap-1.5 border-r border-[var(--border)] px-2.5 text-[12.5px] last:border-r-0",
                    grouped === on
                      ? "bg-[var(--subtle)] font-medium text-[var(--text)]"
                      : "bg-[var(--card)] text-[var(--text-muted)] hover:text-[var(--text)]"
                  )}
                >
                  <Icon className="h-4 w-4" />
                  <span className="mobile:hidden">{label}</span>
                </button>
              ))}
            </div>
          </div>

          {stock.isLoading ? (
            <div className="px-4 py-10 text-center text-sm text-[var(--text-muted)]">{tc("loading")}</div>
          ) : filtered.length === 0 ? (
            <div className="px-4 py-10 text-center text-sm text-[var(--text-muted)]">{tc("noRows")}</div>
          ) : (
            <div className="overflow-x-auto">
              <table className="app-table whitespace-nowrap">
                <thead>
                  <tr>
                    <th className="!pl-[18px]">{t("article")}</th>
                    <th className="text-right">{t("stockLabel")}</th>
                    <th className="text-right">{t("colAvgPrice")}</th>
                    <th className="text-right">{t("value")}</th>
                    <th>{tc("status")}</th>
                    <th className="!pr-[18px]">{t("colLastBooking")}</th>
                  </tr>
                </thead>
                <KeyboardTable
                  onActivate={(index) => {
                    const s = visibleRows[index];
                    if (s) setSelectedProductId(s.productId);
                  }}
                >
                  {groups.map((g) => {
                    const isCollapsed = grouped && collapsed.has(g.key);
                    return (
                      <Fragment key={g.key || "none"}>
                        {grouped ? (
                          <tr
                            className="cursor-pointer bg-[var(--subtle)] hover:bg-[var(--sidebar-hover)]"
                            onClick={() => toggleGroup(g.key)}
                          >
                            <td className="!pl-3.5" colSpan={3}>
                              <span className="inline-flex items-center gap-2 font-semibold">
                                <ChevronDown
                                  className={cn(
                                    "h-4 w-4 text-[var(--text-dim)] transition-transform",
                                    isCollapsed && "-rotate-90"
                                  )}
                                />
                                {g.label}
                                <span className="font-normal text-[var(--text-dim)]">
                                  {t("groupCount", { n: g.rows.length })}
                                </span>
                              </span>
                            </td>
                            <td className="text-right font-semibold">{money(g.value)}</td>
                            <td colSpan={2} />
                          </tr>
                        ) : null}
                        {isCollapsed
                          ? null
                          : g.rows.map((s) => {
                              kbdIndex += 1;
                              const qty = toNumber(s.quantity);
                              const min = toNumber(s.product.minStock);
                              const shown = displayQty(qty, s.product);
                              const shownMin = displayQty(min, s.product).amount;
                              const price = toNumber(s.product.purchasePrice);
                              const tone = stockTone(qty, min);
                              const selected = selectedProductId === s.productId;
                              return (
                                <tr
                                  key={s.id}
                                  data-kbd-row
                                  data-kbd-index={kbdIndex}
                                  aria-selected={selected}
                                  className="cursor-pointer"
                                  onClick={() => setSelectedProductId(s.productId)}
                                >
                                  <td className={cn("!pl-[18px]", grouped && "!pl-[42px]")}>
                                    <div className="font-medium leading-tight">{s.product.name}</div>
                                    <div className="mt-0.5 font-mono text-[11.5px] text-[var(--text-dim)]">
                                      {s.product.sku}
                                    </div>
                                  </td>
                                  <td className="text-right">
                                    <div
                                      className={cn(
                                        "font-medium tabular-nums",
                                        tone === "danger" && "text-[var(--danger)]"
                                      )}
                                    >
                                      {qtyFmt.format(shown.amount)} {unitShort(shown.unit)}
                                    </div>
                                    {min > 0 ? (
                                      <div className="text-[11.5px] text-[var(--text-dim)] tabular-nums">
                                        {t("minShort", { n: qtyFmt.format(shownMin) })}
                                      </div>
                                    ) : null}
                                  </td>
                                  <td className="text-right text-[var(--text-muted)] tabular-nums">
                                    {money(price)}
                                  </td>
                                  <td className="text-right font-medium tabular-nums">
                                    {money(stockValueOf(qty, s.product))}
                                  </td>
                                  <td>
                                    <Badge tone={tone}>
                                      {tone === "danger"
                                        ? t("statusCritical")
                                        : tone === "warning"
                                          ? t("statusLow")
                                          : t("statusOk")}
                                    </Badge>
                                  </td>
                                  <td className="!pr-[18px] text-[var(--text-dim)]">
                                    {timeFmt(s.lastMovementAt)}
                                  </td>
                                </tr>
                              );
                            })}
                      </Fragment>
                    );
                  })}
                </KeyboardTable>
              </table>
            </div>
          )}

          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--border)] px-[18px] py-2.5 text-[12.5px] text-[var(--text-muted)]">
            <span>
              {stock.isFetching && !stock.isLoading ? "… " : null}
              {t("countRows", { shown: filtered.length, total })}
            </span>
            {total > items.length ? (
              <span className="text-[var(--text-dim)]">{t("moreRows", { n: items.length })}</span>
            ) : (
              <span className="hidden text-[var(--text-dim)] desktop:inline">
                <kbd className="kbd">↑↓</kbd> <kbd className="kbd">Enter</kbd>
              </span>
            )}
          </div>
        </Card>
      </div>

      <StockDetailPanel
        productId={selectedProductId}
        onClose={() => setSelectedProductId(null)}
        currency={currency}
        locale={locale}
        canAdjust={canAdjust}
      />
    </AppShell>
  );
}
