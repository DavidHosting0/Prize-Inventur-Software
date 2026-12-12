"use client";

import { useEffect, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { ChevronRight, Clock3, History, PauseCircle, Trash2, X } from "lucide-react";
import { formatMoney, toNumber } from "@/lib/money";
import { cartTotals, type CartDiscount, type CartLine } from "@/lib/pos-cart";
import { methodLabel } from "./pos-pay-dialog";

// ─── Parked orders ─────────────────────────────────────────────────────────
// Kept on this device only (localStorage, one list per hotel): a till parks a
// table's order and picks it up again later.

export type ParkedOrder = {
  id: string;
  label: string;
  createdAt: string;
  lines: CartLine[];
  discount: CartDiscount;
  freeReason: string;
};

function storageKey(slug: string) {
  return `prize-pos-parked:${slug}`;
}

function readParked(slug: string): ParkedOrder[] {
  try {
    const raw = window.localStorage.getItem(storageKey(slug));
    const parsed: unknown = raw ? JSON.parse(raw) : [];
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (o): o is ParkedOrder =>
        !!o && typeof o === "object" && Array.isArray((o as ParkedOrder).lines) && typeof (o as ParkedOrder).id === "string"
    );
  } catch {
    return [];
  }
}

export function useParkedOrders(slug: string | undefined) {
  const [orders, setOrders] = useState<ParkedOrder[]>([]);
  const loadedFor = useRef<string | null>(null);

  useEffect(() => {
    if (!slug) return;
    setOrders(readParked(slug));
    loadedFor.current = slug;
  }, [slug]);

  useEffect(() => {
    if (!slug || loadedFor.current !== slug) return;
    try {
      window.localStorage.setItem(storageKey(slug), JSON.stringify(orders));
    } catch {
      // Storage full or blocked: the parked list just lives for this tab.
    }
  }, [orders, slug]);

  return {
    orders,
    park(order: ParkedOrder) {
      setOrders((prev) => [...prev, order]);
    },
    remove(id: string) {
      setOrders((prev) => prev.filter((o) => o.id !== id));
    },
  };
}

function useOutsideClose(open: boolean, close: () => void) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    function onDoc(e: MouseEvent) {
      if (!ref.current?.contains(e.target as Node)) close();
    }
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") close();
    }
    document.addEventListener("mousedown", onDoc);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDoc);
      document.removeEventListener("keydown", onKey);
    };
  }, [open, close]);
  return ref;
}

function timeOf(iso: string, locale: string) {
  return new Date(iso).toLocaleTimeString(locale, { hour: "2-digit", minute: "2-digit" });
}

/** "14:32" for today, otherwise the date: "11.12." */
function whenOf(iso: string, locale: string) {
  const d = new Date(iso);
  const today = new Date();
  if (d.toDateString() === today.toDateString()) return timeOf(iso, locale);
  return d.toLocaleDateString(locale, { day: "2-digit", month: "2-digit" });
}

/** Header button with the parked orders of this till. */
export function ParkedMenu({
  orders,
  currency,
  locale,
  onResume,
  onRemove,
}: {
  orders: ParkedOrder[];
  currency: string;
  locale: string;
  onResume: (order: ParkedOrder) => void;
  onRemove: (id: string) => void;
}) {
  const t = useTranslations("pos");
  const [open, setOpen] = useState(false);
  const ref = useOutsideClose(open, () => setOpen(false));

  return (
    <div ref={ref} className="relative">
      <button
        type="button"
        className="pos-head-btn"
        data-active={open}
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        title={t("parked")}
      >
        <PauseCircle className="h-4 w-4 shrink-0" />
        <span className="mobile:hidden">{t("parked")}</span>
        {orders.length > 0 ? <span className="pos-count">{orders.length}</span> : null}
      </button>
      {open ? (
        <div className="pos-popover right-0 w-[320px]">
          <div className="px-3 pb-2 pt-2.5 text-[12px] font-semibold text-[var(--text-muted)]">
            {t("parkedTitle")}
          </div>
          {orders.length === 0 ? (
            <div className="px-3 pb-4 pt-1 text-[13px] text-[var(--text-dim)]">{t("parkedEmpty")}</div>
          ) : (
            <ul className="max-h-[360px] overflow-y-auto pb-1">
              {orders.map((o) => {
                const totals = cartTotals(o.lines, o.discount);
                return (
                  <li key={o.id} className="flex items-center gap-1 px-1.5">
                    <button
                      type="button"
                      className="pos-menu-row min-w-0 flex-1"
                      onClick={() => {
                        setOpen(false);
                        onResume(o);
                      }}
                    >
                      <span className="min-w-0 flex-1 text-left">
                        <span className="block truncate text-[13px] font-semibold text-[var(--text)]">{o.label}</span>
                        <span className="block text-[11.5px] text-[var(--text-dim)]">
                          {timeOf(o.createdAt, locale)} · {t("articleCount", { count: totals.count })}
                        </span>
                      </span>
                      <span className="text-[13px] font-semibold tabular-nums text-[var(--text)]">
                        {formatMoney(totals.total, currency, locale)}
                      </span>
                    </button>
                    <button
                      type="button"
                      className="pos-icon-btn text-[var(--text-dim)] hover:text-[var(--danger)]"
                      onClick={() => onRemove(o.id)}
                      aria-label={t("parkedDelete")}
                      title={t("parkedDelete")}
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
          <div className="border-t border-[var(--border-subtle)] px-3 py-2 text-[11.5px] text-[var(--text-dim)]">
            {t("parkedDeviceHint")}
          </div>
        </div>
      ) : null}
    </div>
  );
}

/** Small popover to name an order before parking it. */
export function ParkButton({ disabled, onPark }: { disabled: boolean; onPark: (label: string) => void }) {
  const t = useTranslations("pos");
  const [open, setOpen] = useState(false);
  const [label, setLabel] = useState("");
  const ref = useOutsideClose(open, () => setOpen(false));

  return (
    <div ref={ref} className="relative">
      <button
        type="button"
        className="pos-btn pos-btn-ghost h-9 px-2.5 text-[12.5px]"
        disabled={disabled}
        onClick={() => {
          setLabel("");
          setOpen((v) => !v);
        }}
      >
        <PauseCircle className="h-4 w-4 shrink-0" />
        {t("hold")}
      </button>
      {open ? (
        <form
          className="pos-popover right-0 w-[260px] p-3"
          onSubmit={(e) => {
            e.preventDefault();
            onPark(label.trim());
            setOpen(false);
          }}
        >
          <label className="block">
            <span className="pos-field-label">{t("parkLabel")}</span>
            <input
              autoFocus
              className="pos-input"
              placeholder={t("parkLabelPlaceholder")}
              value={label}
              onChange={(e) => setLabel(e.target.value)}
            />
          </label>
          <button type="submit" className="pos-btn pos-btn-primary mt-2.5 h-10 w-full">
            {t("hold")}
          </button>
        </form>
      ) : null}
    </div>
  );
}

// ─── Recent sales ──────────────────────────────────────────────────────────

type SaleRow = {
  id: string;
  transactionNo: string;
  status: string;
  total: string;
  createdAt: string;
  paidAt: string | null;
  items: { nameSnapshot: string; quantity: string }[];
  payments: { method: string; cardBrand?: string | null }[];
  cashier?: { name?: string | null } | null;
};

export function SalesButton({ onClick }: { onClick: () => void }) {
  const t = useTranslations("pos");
  return (
    <button type="button" className="pos-head-btn" onClick={onClick} title={t("recentSales")}>
      <History className="h-4 w-4 shrink-0" />
      <span className="mobile:hidden">{t("recentSales")}</span>
    </button>
  );
}

export function SalesDrawer({
  open,
  currency,
  locale,
  onClose,
  onOpenSale,
}: {
  open: boolean;
  currency: string;
  locale: string;
  onClose: () => void;
  onOpenSale: (id: string) => void;
}) {
  const t = useTranslations("pos");
  const { data, isLoading } = useQuery({
    queryKey: ["pos-sales"],
    enabled: open,
    refetchOnMount: "always",
    queryFn: async () => {
      const res = await fetch("/api/v1/sales?status=PAID,REFUNDED&limit=40");
      if (!res.ok) throw new Error("load failed");
      return (await res.json()) as { items: SaleRow[] };
    },
  });

  useEffect(() => {
    if (!open) return;
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") onClose();
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  if (!open) return null;
  const rows = data?.items ?? [];

  return (
    <div className="pos-drawer-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <aside className="pos-drawer" aria-label={t("recentSales")}>
        <div className="pos-modal-head">
          <div>
            <h2 className="text-[15px] font-semibold text-[var(--text)]">{t("recentSales")}</h2>
            <p className="text-[12px] text-[var(--text-dim)]">{t("recentSalesHint")}</p>
          </div>
          <button type="button" className="pos-icon-btn" onClick={onClose} aria-label={t("close")}>
            <X className="h-4 w-4" />
          </button>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto p-2">
          {isLoading ? (
            <div className="p-4 text-[13px] text-[var(--text-dim)]">…</div>
          ) : rows.length === 0 ? (
            <div className="p-4 text-[13px] text-[var(--text-dim)]">{t("recentSalesEmpty")}</div>
          ) : (
            rows.map((s) => {
              const method = methodLabel(t, s.payments[0]?.method, s.payments[0]?.cardBrand);
              const summary = s.items
                .map((i) => `${toNumber(i.quantity)}× ${i.nameSnapshot}`)
                .join(", ");
              const refunded = s.status === "REFUNDED";
              return (
                <button key={s.id} type="button" className="pos-sale-row" onClick={() => onOpenSale(s.id)}>
                  <span className="pos-sale-time">
                    <Clock3 className="h-3.5 w-3.5" />
                    {whenOf(s.paidAt ?? s.createdAt, locale)}
                  </span>
                  <span className="min-w-0 flex-1 text-left">
                    <span className="block truncate text-[13px] font-medium text-[var(--text)]">{summary}</span>
                    <span className="block truncate text-[11.5px] text-[var(--text-dim)]">
                      <span className="font-mono">{s.transactionNo}</span> · {method}
                      {s.cashier?.name ? ` · ${s.cashier.name}` : ""}
                    </span>
                  </span>
                  <span className="text-right">
                    <span
                      className={
                        refunded
                          ? "block text-[13px] font-semibold tabular-nums text-[var(--text-dim)] line-through"
                          : "block text-[13px] font-semibold tabular-nums text-[var(--text)]"
                      }
                    >
                      {formatMoney(s.total, currency, locale)}
                    </span>
                    {refunded ? <span className="pos-mini-badge">{t("refunded")}</span> : null}
                  </span>
                  <ChevronRight className="h-4 w-4 shrink-0 text-[var(--text-dim)]" />
                </button>
              );
            })
          )}
        </div>
      </aside>
    </div>
  );
}
