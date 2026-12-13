"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { useEffect, useMemo, useState } from "react";
import {
  X,
  Package,
  Truck,
  Activity,
  ArrowUpRight,
  ArrowDownRight,
  ExternalLink,
  ShoppingCart,
  SlidersHorizontal,
} from "lucide-react";
import { Badge, Button, Input, Label, buttonClassName } from "@prize/ui";
import { formatMoney, toNumber } from "@/lib/money";
import { stockValue } from "@/lib/liquid-stock-format";
import { HotelLink } from "@/components/hotel-link";
import { displayQty, stockTone } from "@/lib/stock-display";
import { InlineAlert } from "@/components/inline-alert";
import { CostCenterSelect } from "@/components/cost-center-select";
import { PlausibilityHints } from "@/components/plausibility-hints";
import { adjustmentWarnings } from "@/lib/plausibility";

type StockDetailPanelProps = {
  productId: string | null;
  onClose: () => void;
  currency: string;
  locale: string;
  canAdjust: boolean;
};

type TabId = "overview" | "movements" | "deliveries";

const MOVEMENT_LABEL_KEYS: Record<string, string> = {
  SALE: "typeSale",
  PURCHASE: "typePurchase",
  INVENTORY_ADJUSTMENT: "typeInventory",
  TRANSFER: "typeTransfer",
  WASTE: "typeWaste",
  RETURN: "typeReturn",
  MANUAL_ADJUSTMENT: "typeManual",
};

function StockSparkline({
  points,
}: {
  points: { quantityAfter: string | number }[];
}) {
  const values = points.map((p) => Number(p.quantityAfter));
  if (values.length < 2) {
    return (
      <div className="flex h-16 items-center justify-center rounded-[var(--radius-sm)] border border-dashed border-[var(--border)] text-xs text-[var(--text-dim)]">
        —
      </div>
    );
  }
  const min = Math.min(...values);
  const max = Math.max(...values);
  const span = max - min || 1;
  const w = 280;
  const h = 64;
  const pad = 4;
  const coords = values.map((v, i) => {
    const x = pad + (i / (values.length - 1)) * (w - pad * 2);
    const y = h - pad - ((v - min) / span) * (h - pad * 2);
    return `${x},${y}`;
  });
  const area = `M${pad},${h - pad} L${coords.join(" L")} L${w - pad},${h - pad} Z`;

  return (
    <svg
      viewBox={`0 0 ${w} ${h}`}
      className="h-16 w-full rounded-[var(--radius-sm)] border border-[var(--border-subtle)]"
      preserveAspectRatio="none"
      aria-hidden
    >
      <path d={area} fill="var(--primary-muted)" />
      <polyline
        points={coords.join(" ")}
        fill="none"
        stroke="var(--primary)"
        strokeWidth="2"
        strokeLinejoin="round"
        strokeLinecap="round"
      />
    </svg>
  );
}

function StockLevelBar({
  qty,
  min,
  optimal,
  max,
  format,
  labels,
}: {
  qty: number;
  min: number;
  optimal: number;
  max: number;
  format: (n: number) => string;
  labels: { min: string; target: string };
}) {
  const ceiling = Math.max(max, optimal, min, qty, 1);
  const pct = Math.min(100, (qty / ceiling) * 100);
  const minPct = Math.min(100, (min / ceiling) * 100);
  const tone = stockTone(qty, min);
  const fill =
    tone === "danger" ? "var(--danger-dot)" : tone === "warning" ? "var(--warning-dot)" : "var(--primary)";
  const end = optimal > 0 ? optimal : max;

  return (
    <div>
      <div className="relative h-1.5 overflow-hidden rounded-full bg-[#e3e8ef]">
        <div
          className="absolute inset-y-0 left-0 rounded-full transition-[width]"
          style={{ width: `${pct}%`, background: fill }}
        />
        {min > 0 ? (
          <div
            className="absolute inset-y-0 w-0.5 bg-[var(--text-dim)]"
            style={{ left: `${minPct}%` }}
            title={labels.min}
          />
        ) : null}
      </div>
      <div className="mt-1.5 flex justify-between text-[11.5px] tabular-nums text-[var(--text-dim)]">
        <span>0</span>
        {end > 0 ? <span>{optimal > 0 ? labels.target : "Max"} {format(end)}</span> : null}
      </div>
    </div>
  );
}

export function StockDetailPanel({
  productId,
  onClose,
  currency,
  locale,
  canAdjust,
}: StockDetailPanelProps) {
  const t = useTranslations("stock");
  const tc = useTranslations("common");
  const tcc = useTranslations("costCenters");
  const qc = useQueryClient();
  const [tab, setTab] = useState<TabId>("overview");
  const [adjustOpen, setAdjustOpen] = useState(false);
  const [adjustQty, setAdjustQty] = useState(0);
  const [adjustReason, setAdjustReason] = useState("");
  /** Set for a withdrawal by an outlet; empty for a plain correction. */
  const [adjustCostCenter, setAdjustCostCenter] = useState("");
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setTab("overview");
    setAdjustOpen(false);
    setAdjustQty(0);
    setAdjustReason("");
    setError(null);
  }, [productId]);

  useEffect(() => {
    if (!productId) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [productId, onClose]);

  const detail = useQuery({
    queryKey: ["stock-detail", productId],
    enabled: Boolean(productId),
    queryFn: async () => {
      const res = await fetch(`/api/v1/stock/${productId}`);
      if (!res.ok) throw new Error((await res.json()).error ?? "Failed");
      return res.json();
    },
  });

  const adjust = useMutation({
    mutationFn: async () => {
      if (!productId) throw new Error("No product");
      const res = await fetch("/api/v1/stock", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          productId,
          // Entered in display units (bottles for liquids); stock is kept in ml.
          quantity: perDisplayUnit === 1 ? adjustQty : Math.round(adjustQty * perDisplayUnit * 1000) / 1000,
          reason: adjustReason || t("manualReason"),
          costCenterId: adjustCostCenter || null,
        }),
      });
      if (!res.ok) throw new Error((await res.json()).error);
      return res.json();
    },
    onSuccess: () => {
      setAdjustQty(0);
      setAdjustReason("");
      setAdjustCostCenter("");
      setError(null);
      qc.invalidateQueries({ queryKey: ["stock"] });
      qc.invalidateQueries({ queryKey: ["stock-detail", productId] });
      qc.invalidateQueries({ queryKey: ["dashboard-summary"] });
    },
    onError: (e: Error) => setError(e.message),
  });

  const product = detail.data?.product;
  const stockLevel = detail.data?.stockLevel;
  const qty = toNumber(stockLevel?.quantity ?? 0);
  const reserved = toNumber(stockLevel?.reservedQty ?? 0);
  const min = toNumber(product?.minStock ?? 0);
  const optimal = toNumber(product?.optimalStock ?? 0);
  const max = toNumber(product?.maxStock ?? 0);
  const value = product ? stockValue(qty, product) : 0;
  const bottleMl = product?.trackLiquid ? toNumber(product.bottleContentMl ?? 0) : 0;
  /** Stock units per display unit: ml per bottle for liquids, else 1. */
  const perDisplayUnit = bottleMl > 0 ? bottleMl : 1;
  const adjustHints = product
    ? adjustmentWarnings({
        delta: adjustQty,
        stock: qty / perDisplayUnit,
        trackLiquid: bottleMl > 0,
        bottleContentMl: bottleMl || null,
      })
    : [];
  const statusTone = useMemo(() => stockTone(qty, min), [qty, min]);
  const numFmt = useMemo(() => new Intl.NumberFormat(locale, { maximumFractionDigits: 1 }), [locale]);

  if (!productId) return null;

  const shown = (n: number) => (product ? displayQty(n, product).amount : n);
  const unit = product ? displayQty(qty, product).unit : "PIECE";
  const unitLabel = t.has(`unitShort.${unit}`) ? t(`unitShort.${unit}`) : unit;
  const amount = (n: number) => `${numFmt.format(shown(n))} ${unitLabel}`;
  const statusLabel =
    statusTone === "danger" ? t("statusCritical") : statusTone === "warning" ? t("statusLow") : t("statusOk");

  const tabs: { id: TabId; label: string; count?: number }[] = [
    { id: "overview", label: t("tabOverview") },
    { id: "movements", label: t("tabMovements"), count: detail.data?.movements?.length },
    { id: "deliveries", label: t("tabDeliveries"), count: detail.data?.deliveries?.length },
  ];

  return (
    <>
      <button
        type="button"
        className="fixed inset-0 z-40 bg-black/30 desktop:hidden"
        aria-label={tc("close")}
        onClick={onClose}
      />
      <aside
        role="dialog"
        aria-label={t("detailTitle")}
        className="fixed bottom-0 right-0 top-0 z-50 flex w-full max-w-[440px] flex-col border-l border-[var(--border)] bg-[var(--card)] shadow-[var(--shadow-md)] desktop:top-14 desktop:z-30 desktop:w-[360px] desktop:shadow-none"
      >
        <header className="flex items-start gap-3 px-5 pb-3 pt-5">
          <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-[10px] border border-[var(--primary-line)] bg-[var(--primary-muted)] text-[var(--primary)]">
            <Package className="h-5 w-5" />
          </div>
          <div className="min-w-0 flex-1 pt-0.5">
            {detail.isLoading || !product ? (
              <div className="text-sm text-[var(--text-muted)]">{tc("loading")}</div>
            ) : (
              <>
                <div className="truncate text-[15px] font-semibold text-[var(--text)]">{product.name}</div>
                <div className="mt-0.5 truncate font-mono text-[11.5px] text-[var(--text-dim)]">
                  {[product.sku, product.barcode].filter(Boolean).join(" · ")}
                </div>
              </>
            )}
          </div>
          <button type="button" onClick={onClose} className="icon-btn -mr-1.5 -mt-1" aria-label={tc("close")}>
            <X className="h-4 w-4" />
          </button>
        </header>

        {product ? (
          <div className="min-h-0 flex-1 overflow-y-auto px-5 pb-5">
            <div className="mb-4 flex flex-wrap gap-1.5">
              <Badge tone={statusTone}>{statusLabel}</Badge>
              {product.category?.name ? <Badge>{product.category.name}</Badge> : null}
            </div>

            <div className={`mb-4 grid gap-2 ${canAdjust ? "grid-cols-3" : "grid-cols-2"}`}>
              {canAdjust ? (
                <Button
                  variant="secondary"
                  className="justify-center px-2"
                  aria-expanded={adjustOpen}
                  onClick={() => {
                    setTab("overview");
                    setAdjustOpen((v) => !v);
                  }}
                >
                  <SlidersHorizontal className="h-4 w-4 shrink-0 text-[var(--text-muted)]" />
                  {t("correction")}
                </Button>
              ) : null}
              <HotelLink
                href="/orders"
                className={buttonClassName({ variant: "secondary", className: "justify-center px-2" })}
              >
                <ShoppingCart className="h-4 w-4 shrink-0 text-[var(--text-muted)]" />
                {t("order")}
              </HotelLink>
              <HotelLink
                href={`/products/${product.id}`}
                title={t("openProduct")}
                className={buttonClassName({ variant: "secondary", className: "justify-center px-2" })}
              >
                <ExternalLink className="h-4 w-4 shrink-0 text-[var(--text-muted)]" />
                {t("article")}
              </HotelLink>
            </div>

            {canAdjust && adjustOpen ? (
              <div className="mb-4 rounded-[var(--radius)] border border-[var(--primary-line)] bg-[var(--primary-muted)]/40 p-3">
                {error ? <InlineAlert className="!mb-2">{error}</InlineAlert> : null}
                <div className="grid grid-cols-[96px_1fr] gap-2">
                  <div>
                    <Label>
                      {t("quantity")} (+/−){bottleMl > 0 ? ` · ${unitLabel}` : ""}
                    </Label>
                    <Input
                      type="number"
                      step="any"
                      value={adjustQty}
                      onChange={(e) => setAdjustQty(Number(e.target.value) || 0)}
                    />
                  </div>
                  <div>
                    <Label>{tc("reason")}</Label>
                    <Input
                      value={adjustReason}
                      onChange={(e) => setAdjustReason(e.target.value)}
                      placeholder={t("manualReason")}
                    />
                  </div>
                </div>
                <div className="mt-2 flex items-end gap-2">
                  <div className="min-w-0 flex-1">
                    <Label>{tcc("label")}</Label>
                    <CostCenterSelect
                      value={adjustCostCenter}
                      onChange={setAdjustCostCenter}
                      emptyLabel={tcc("none")}
                    />
                  </div>
                  <Button disabled={adjustQty === 0 || adjust.isPending} onClick={() => adjust.mutate()}>
                    {t("adjust")}
                  </Button>
                </div>
                {bottleMl > 0 && adjustQty !== 0 ? (
                  <p className="mt-2 text-[12px] text-[var(--text-muted)]">
                    {t("adjustMlHint", { ml: Math.round(adjustQty * bottleMl) })}
                  </p>
                ) : null}
                <PlausibilityHints className="mt-2" warnings={adjustHints} />
              </div>
            ) : null}

            <div className="mb-4 rounded-[var(--radius)] border border-[var(--border)] bg-[var(--subtle)] px-4 py-3.5">
              <div className="flex items-baseline justify-between">
                <span className="text-[12.5px] font-medium text-[var(--text-muted)]">{t("stockLabel")}</span>
                <span className="text-[12px] tabular-nums text-[var(--text-dim)]">
                  {[
                    min > 0 ? t("minShort", { n: numFmt.format(shown(min)) }) : null,
                    optimal > 0 ? t("targetShort", { n: numFmt.format(shown(optimal)) }) : null,
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                </span>
              </div>
              <div className="mb-2.5 mt-1 text-[22px] font-semibold tabular-nums">{amount(qty)}</div>
              <StockLevelBar
                qty={qty}
                min={min}
                optimal={optimal}
                max={max}
                format={(n) => numFmt.format(shown(n))}
                labels={{ min: t("minStock"), target: t("optimalStock") }}
              />
            </div>

            <dl className="mb-5 grid grid-cols-2 gap-x-4 gap-y-3">
              {[
                [t("colAvgPrice"), `${formatMoney(toNumber(product.purchasePrice), currency, locale)} / ${unitLabel}`],
                [t("value"), formatMoney(value, currency, locale)],
                [t("reserved"), amount(reserved)],
                [t("available"), amount(Math.max(0, qty - reserved))],
                [t("supplier"), product.supplier?.name ?? "—"],
                [
                  t("lastMovement"),
                  stockLevel?.lastMovementAt ? new Date(stockLevel.lastMovementAt).toLocaleDateString(locale) : "—",
                ],
              ].map(([label, val]) => (
                <div key={label} className="min-w-0">
                  <dt className="text-[12px] text-[var(--text-dim)]">{label}</dt>
                  <dd className="truncate text-[13px] font-semibold tabular-nums">{val}</dd>
                </div>
              ))}
            </dl>

            <nav className="tab-row mb-1">
              {tabs.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setTab(item.id)}
                  data-active={tab === item.id ? "true" : undefined}
                >
                  {item.label}
                  {typeof item.count === "number" ? (
                    <span className="ml-1.5 tabular-nums text-[var(--text-dim)]">{item.count}</span>
                  ) : null}
                </button>
              ))}
            </nav>

            <div className="-mx-5">
              {detail.isError ? (
                <div className="p-4">
                  <InlineAlert>{(detail.error as Error)?.message ?? tc("error")}</InlineAlert>
                </div>
              ) : null}

              {tab === "overview" ? (
                <div className="px-5 pt-3">
                  <div className="mb-1.5 text-[12px] text-[var(--text-dim)]">{t("stockHistory")}</div>
                  <StockSparkline points={detail.data?.history ?? []} />
                </div>
              ) : null}

              {tab === "movements" ? (
                <div className="divide-y divide-[var(--border-subtle)]">
                  {(detail.data?.movements ?? []).length === 0 ? (
                    <div className="px-4 py-10 text-center text-sm text-[var(--text-muted)]">
                      {t("noMovements")}
                    </div>
                  ) : (
                    (detail.data.movements as Array<{
                      id: string;
                      type: string;
                      quantity: string;
                      quantityBefore: string;
                      quantityAfter: string;
                      reason: string | null;
                      createdAt: string;
                      user: { name: string } | null;
                    }>).map((m) => {
                      const delta = toNumber(m.quantity);
                      const positive = delta > 0;
                      const labelKey = MOVEMENT_LABEL_KEYS[m.type];
                      const typeLabel = labelKey ? t(labelKey as "typeSale") : m.type;
                      return (
                        <div key={m.id} className="flex gap-3 px-4 py-3">
                          <div
                            className={`mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-md ${
                              positive
                                ? "bg-[var(--success-muted)] text-[var(--success)]"
                                : "bg-[var(--danger-muted)] text-[var(--danger)]"
                            }`}
                          >
                            {positive ? (
                              <ArrowUpRight className="h-3.5 w-3.5" />
                            ) : (
                              <ArrowDownRight className="h-3.5 w-3.5" />
                            )}
                          </div>
                          <div className="min-w-0 flex-1">
                            <div className="flex items-start justify-between gap-2">
                              <div className="min-w-0">
                                <div className="text-sm font-medium">{typeLabel}</div>
                                <div className="truncate text-[11px] text-[var(--text-dim)]">
                                  {m.reason || m.user?.name || "—"}
                                </div>
                              </div>
                              <div className="shrink-0 text-right">
                                <div
                                  className={`text-sm font-semibold tabular-nums ${
                                    positive
                                      ? "text-[var(--success)]"
                                      : "text-[var(--danger)]"
                                  }`}
                                >
                                  {positive ? "+" : ""}
                                  {delta}
                                </div>
                                <div className="text-[10px] tabular-nums text-[var(--text-dim)]">
                                  → {toNumber(m.quantityAfter)}
                                </div>
                              </div>
                            </div>
                            <div className="mt-1 flex items-center gap-1.5 text-[10px] text-[var(--text-dim)]">
                              <Activity className="h-3 w-3" />
                              {new Date(m.createdAt).toLocaleString(locale)}
                            </div>
                          </div>
                        </div>
                      );
                    })
                  )}
                </div>
              ) : null}

              {tab === "deliveries" ? (
                <div className="divide-y divide-[var(--border-subtle)]">
                  {(detail.data?.deliveries ?? []).length === 0 ? (
                    <div className="px-4 py-10 text-center text-sm text-[var(--text-muted)]">
                      {t("noDeliveries")}
                    </div>
                  ) : (
                    (detail.data.deliveries as Array<{
                      id: string;
                      qtyOrdered: string;
                      qtyDelivered: string;
                      qtyDamaged: string;
                      qtyMissing: string;
                      purchasePrice: string;
                      expiryDate: string | null;
                      batchNo: string | null;
                      goodsReceipt: {
                        id: string;
                        deliveryNoteNo: string | null;
                        status: string;
                        receivedAt: string;
                        confirmedAt: string | null;
                        supplier: { name: string };
                      };
                    }>).map((d) => (
                      <div key={d.id} className="px-4 py-3">
                        <div className="flex items-start gap-3">
                          <div className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-md bg-[var(--primary-muted)] text-[var(--primary)]">
                            <Truck className="h-3.5 w-3.5" />
                          </div>
                          <div className="min-w-0 flex-1">
                            <div className="flex items-start justify-between gap-2">
                              <div>
                                <div className="text-sm font-medium">
                                  {d.goodsReceipt.supplier.name}
                                </div>
                                <div className="text-[11px] text-[var(--text-dim)]">
                                  {d.goodsReceipt.deliveryNoteNo
                                    ? `${t("deliveryNote")} ${d.goodsReceipt.deliveryNoteNo}`
                                    : t("noDeliveryNote")}
                                </div>
                              </div>
                              <Badge
                                tone={
                                  d.goodsReceipt.status === "CONFIRMED"
                                    ? "success"
                                    : d.goodsReceipt.status === "CANCELLED"
                                      ? "danger"
                                      : "warning"
                                }
                              >
                                {d.goodsReceipt.status}
                              </Badge>
                            </div>
                            <div className="mt-2 grid grid-cols-3 gap-2 text-[11px]">
                              <div>
                                <div className="text-[var(--text-dim)]">
                                  {t("qtyDelivered")}
                                </div>
                                <div className="font-semibold tabular-nums">
                                  {toNumber(d.qtyDelivered)}
                                </div>
                              </div>
                              <div>
                                <div className="text-[var(--text-dim)]">
                                  {t("qtyOrdered")}
                                </div>
                                <div className="font-semibold tabular-nums">
                                  {toNumber(d.qtyOrdered)}
                                </div>
                              </div>
                              <div>
                                <div className="text-[var(--text-dim)]">
                                  {t("purchasePrice")}
                                </div>
                                <div className="font-semibold tabular-nums">
                                  {formatMoney(
                                    toNumber(d.purchasePrice),
                                    currency,
                                    locale
                                  )}
                                </div>
                              </div>
                            </div>
                            {(toNumber(d.qtyDamaged) > 0 ||
                              toNumber(d.qtyMissing) > 0 ||
                              d.batchNo ||
                              d.expiryDate) && (
                              <div className="mt-1.5 text-[10px] text-[var(--text-dim)]">
                                {toNumber(d.qtyDamaged) > 0
                                  ? `${t("qtyDamaged")}: ${toNumber(d.qtyDamaged)} · `
                                  : ""}
                                {toNumber(d.qtyMissing) > 0
                                  ? `${t("qtyMissing")}: ${toNumber(d.qtyMissing)} · `
                                  : ""}
                                {d.batchNo ? `${t("batchNo")}: ${d.batchNo} · ` : ""}
                                {d.expiryDate
                                  ? `${t("expiry")}: ${new Date(d.expiryDate).toLocaleDateString(locale)}`
                                  : ""}
                              </div>
                            )}
                            <div className="mt-1 text-[10px] text-[var(--text-dim)]">
                              {new Date(
                                d.goodsReceipt.confirmedAt ??
                                  d.goodsReceipt.receivedAt
                              ).toLocaleString(locale)}
                            </div>
                          </div>
                        </div>
                      </div>
                    ))
                  )}
                </div>
              ) : null}
            </div>
          </div>
        ) : null}
      </aside>
    </>
  );
}
