"use client";

import { useEffect, useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { useSession } from "next-auth/react";
import { ClipboardList, PackagePlus, Truck } from "lucide-react";
import { Badge, Button, Input, KpiCard, cn } from "@prize/ui";
import { AppShell } from "@/components/app-shell";
import { DataTablePanel } from "@/components/data-table-panel";
import { InlineAlert } from "@/components/inline-alert";
import { HotelLink } from "@/components/hotel-link";
import { formatMoney } from "@/lib/money";
import type { ReorderGroup, ReorderLine } from "@/lib/reorder";

type Plan = {
  usageDays: number;
  reviewDays: number;
  watched: number;
  groups: ReorderGroup[];
  counts: { lines: number; out: number; belowMin: number; value: number };
};

const URGENCY_TONE = { OUT: "danger", BELOW_MIN: "warning", REORDER: "primary" } as const;

export default function ReorderView() {
  const t = useTranslations("reorderPage");
  const tc = useTranslations("consumption");
  const tn = useTranslations("nav");
  const { data: session } = useSession();
  const qc = useQueryClient();
  const currency = session?.user?.currency ?? "CHF";
  const locale = session?.user?.hotelLocale ?? "de-CH";
  const money = (n: number) => formatMoney(n, currency, locale);
  const qty = (n: number) => n.toLocaleString(locale, { maximumFractionDigits: 2 });
  const permissions = session?.user?.permissions ?? [];
  const isAdmin = ["ADMIN", "GROUP_ADMIN"].includes(session?.user?.roleCode ?? "");
  const canOrder = isAdmin || permissions.includes("orders.create");

  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  /** Quantity per article as typed; missing = suggestion, 0 = leave out. */
  const [edits, setEdits] = useState<Record<string, string>>({});

  const { data, isLoading } = useQuery({
    queryKey: ["reorder-plan"],
    queryFn: async () => {
      const res = await fetch("/api/v1/reorder");
      if (!res.ok) throw new Error(String(res.status));
      return (await res.json()) as Plan;
    },
  });
  useEffect(() => setEdits({}), [data]);

  const qtyOf = (l: ReorderLine) => {
    const raw = edits[l.productId];
    if (raw === undefined) return l.suggestedQty;
    const n = Number(raw.replace(",", "."));
    return Number.isFinite(n) && n > 0 ? n : 0;
  };
  const groupTotal = (g: ReorderGroup) =>
    Math.round(g.lines.reduce((s, l) => s + qtyOf(l) * l.unitPrice, 0) * 100) / 100;

  const create = useMutation({
    mutationFn: async (g: ReorderGroup) => {
      const items = g.lines
        .map((l) => ({ productId: l.productId, quantityOrdered: qtyOf(l), unitPrice: l.unitPrice }))
        .filter((i) => i.quantityOrdered > 0);
      if (!g.supplierId || items.length === 0) throw new Error(t("nothingToOrder"));
      const res = await fetch("/api/v1/purchase-orders", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ supplierId: g.supplierId, items }),
      });
      if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error ?? "ERROR");
      return { name: g.name, n: items.length };
    },
    onSuccess: (r) => {
      setError(null);
      setNotice(t("created", { supplier: r.name ?? "", n: r.n }));
      qc.invalidateQueries({ queryKey: ["reorder-plan"] });
      qc.invalidateQueries({ queryKey: ["purchase-orders"] });
      qc.invalidateQueries({ queryKey: ["po-suggestions"] });
    },
    onError: (e: Error) => {
      setNotice(null);
      setError(e.message);
    },
  });

  const counts = data?.counts;
  const suppliers = useMemo(() => (data?.groups ?? []).filter((g) => g.supplierId).length, [data]);

  return (
    <AppShell
      title={t("title")}
      subtitle={t("subtitle")}
      breadcrumbs={[{ label: tn("items.reorder") }]}
      actions={
        <HotelLink
          href="/orders"
          className="inline-flex h-9 items-center gap-1.5 rounded-[var(--radius-sm)] border border-[var(--border-strong)] bg-[var(--card)] px-3 text-[13px] font-medium text-[var(--text)] hover:bg-[var(--subtle)]"
        >
          <ClipboardList className="h-4 w-4" />
          {t("toOrders")}
        </HotelLink>
      }
    >
      <div className="space-y-4">
        {notice ? <InlineAlert tone="success">{notice}</InlineAlert> : null}
        {error ? <InlineAlert>{error}</InlineAlert> : null}

        <div className="grid grid-cols-2 gap-3 desktop:grid-cols-4">
          <KpiCard
            label={t("kpiLines")}
            value={counts ? String(counts.lines) : "—"}
            hint={data ? t("kpiLinesHint", { n: data.watched }) : undefined}
          />
          <KpiCard
            label={t("kpiOut")}
            value={counts ? String(counts.out) : "—"}
            tone={counts?.out ? "danger" : "default"}
            hint={t("kpiOutHint")}
          />
          <KpiCard
            label={t("kpiBelowMin")}
            value={counts ? String(counts.belowMin) : "—"}
            tone={counts?.belowMin ? "warning" : "default"}
            hint={t("kpiBelowMinHint")}
          />
          <KpiCard
            label={t("kpiValue")}
            value={counts ? money(counts.value) : "—"}
            hint={t("kpiValueHint", { n: suppliers })}
          />
        </div>

        {isLoading ? <div className="py-10 text-center text-sm text-[var(--text-muted)]">…</div> : null}
        {data && data.groups.length === 0 ? (
          <InlineAlert tone="success">{t("allGood", { n: data.watched })}</InlineAlert>
        ) : null}

        {(data?.groups ?? []).map((g) => {
          const total = groupTotal(g);
          const belowMinOrder = g.minOrderValue != null && total > 0 && total < g.minOrderValue;
          return (
            <DataTablePanel
              key={g.supplierId ?? "none"}
              title={
                <span className="inline-flex items-center gap-2">
                  <Truck className="h-4 w-4 text-[var(--text-dim)]" />
                  {g.name ?? t("noSupplier")}
                </span>
              }
              toolbar={
                <span className="text-[12.5px] text-[var(--text-muted)]">
                  {g.supplierId
                    ? t("supplierMeta", { days: g.leadTimeDays, n: g.lines.length })
                    : t("noSupplierHint")}
                  {g.minOrderValue != null ? ` · ${t("minOrder", { value: money(g.minOrderValue) })}` : ""}
                </span>
              }
              toolbarRight={
                g.supplierId && canOrder ? (
                  <div className="flex items-center gap-3">
                    <span
                      className={cn(
                        "text-[13px] font-semibold tabular-nums",
                        belowMinOrder ? "text-[var(--warning)]" : "text-[var(--text)]"
                      )}
                    >
                      {money(total)}
                    </span>
                    <Button size="sm" disabled={create.isPending || total <= 0} onClick={() => create.mutate(g)}>
                      <PackagePlus className="h-4 w-4" />
                      {t("createDraft")}
                    </Button>
                  </div>
                ) : null
              }
            >
              {belowMinOrder ? (
                <div className="border-b border-[var(--border)] bg-[var(--warning-muted)] px-4 py-2 text-[12.5px] text-[var(--warning)]">
                  {t("belowMinOrder", { value: money(g.minOrderValue!) })}
                </div>
              ) : null}
              <table className="app-table">
                <thead>
                  <tr>
                    <th>{tc("colArticle")}</th>
                    <th>{t("colStatus")}</th>
                    <th className="text-right">{t("colStock")}</th>
                    <th className="text-right">{t("colMin")}</th>
                    <th className="text-right">{t("colOrdered")}</th>
                    <th className="text-right">{t("colDailyUse")}</th>
                    <th className="text-right">{t("colCover")}</th>
                    <th className="w-[130px] text-right">{t("colOrder")}</th>
                    <th className="text-right">{t("colValue")}</th>
                  </tr>
                </thead>
                <tbody>
                  {g.lines.map((l) => {
                    const unit = tc(`units.${l.unit}`);
                    const q = qtyOf(l);
                    return (
                      <tr key={l.productId} className={cn(q === 0 && "opacity-50")}>
                        <td>
                          <div className="font-medium text-[var(--text)]">{l.name}</div>
                          <div className="text-[11.5px] text-[var(--text-dim)]">
                            {l.sku} · {l.category}
                          </div>
                        </td>
                        <td>
                          <Badge tone={URGENCY_TONE[l.urgency]} className="whitespace-nowrap normal-case tracking-normal">
                            {t(`urgency.${l.urgency}`)}
                          </Badge>
                        </td>
                        <td className="whitespace-nowrap text-right tabular-nums">
                          {qty(l.stock)} {unit}
                        </td>
                        <td className="text-right tabular-nums text-[var(--text-muted)]">{qty(l.minStock)}</td>
                        <td
                          className="text-right tabular-nums text-[var(--text-muted)]"
                          title={l.inDraft > 0 ? t("inDraftHint", { n: qty(l.inDraft) }) : undefined}
                        >
                          {l.onOrder + l.inDraft > 0 ? qty(l.onOrder + l.inDraft) : "—"}
                        </td>
                        <td className="text-right tabular-nums text-[var(--text-muted)]">
                          {l.dailyUse > 0 ? qty(l.dailyUse) : "—"}
                        </td>
                        <td className="whitespace-nowrap text-right tabular-nums">
                          {l.daysOfCover == null ? "—" : t("days", { n: qty(l.daysOfCover) })}
                        </td>
                        <td className="text-right">
                          {g.supplierId && canOrder ? (
                            <div className="ml-auto flex w-[118px] items-center gap-1.5">
                              <Input
                                className="h-8 text-right tabular-nums"
                                inputMode="decimal"
                                aria-label={t("qtyAria", { name: l.name })}
                                value={edits[l.productId] ?? String(l.suggestedQty)}
                                onChange={(e) => setEdits((m) => ({ ...m, [l.productId]: e.target.value }))}
                              />
                              <span className="w-8 shrink-0 text-left text-[11.5px] text-[var(--text-dim)]">{unit}</span>
                            </div>
                          ) : (
                            <span className="whitespace-nowrap tabular-nums">
                              {qty(l.suggestedQty)} {unit}
                            </span>
                          )}
                        </td>
                        <td className="text-right tabular-nums">{money(q * l.unitPrice)}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </DataTablePanel>
          );
        })}

        {data ? (
          <p className="text-[12px] text-[var(--text-dim)]">
            {t("footnote", { days: data.usageDays, review: data.reviewDays })}
          </p>
        ) : null}
      </div>
    </AppShell>
  );
}
