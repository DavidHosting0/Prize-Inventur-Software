"use client";

import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { useSession } from "next-auth/react";
import { useParams } from "next/navigation";
import { ArrowLeft, Printer, RotateCcw, X } from "lucide-react";
import { PosTerminalShell } from "@/components/pos-terminal-shell";
import { HotelLink } from "@/components/hotel-link";
import { formatMoney, toNumber } from "@/lib/money";

type SaleItem = {
  id: string;
  nameSnapshot: string;
  quantity: string;
  unitPrice: string;
  lineTotal: string;
  vatRate: string;
  isComplimentary?: boolean;
};

type Sale = {
  id: string;
  transactionNo: string;
  status: "PENDING" | "PAID" | "CANCELLED" | "REFUNDED" | "FAILED";
  subtotal: string;
  discountAmount: string;
  total: string;
  discountType: string | null;
  discountReason: string | null;
  voucherCode: string | null;
  roomReference: string | null;
  guestName: string | null;
  notes: string | null;
  paidAt: string | null;
  createdAt: string;
  cashier?: { name: string } | null;
  items: SaleItem[];
  payments: { method: string; reference?: string | null; cardBrand?: string | null; amount: string }[];
  refunds?: { id: string; reason: string | null; createdAt: string; user?: { name: string } | null }[];
};

const METHOD_KEYS: Record<string, string> = {
  CASH: "cash",
  CARD: "card",
  CARD_OFFLINE: "cardOffline",
  TWINT: "twint",
  OFFLINE: "offlineSettle",
  OTHER: "other",
};

const STATUS_TONE: Record<Sale["status"], string> = {
  PAID: "pos-mini-badge-ok",
  REFUNDED: "",
  PENDING: "pos-mini-badge-info",
  CANCELLED: "",
  FAILED: "",
};

/** VAT per rate. Line totals are before the order discount, so it is spread over them. */
function vatBreakdown(sale: Sale) {
  const subtotal = toNumber(sale.subtotal);
  const factor = subtotal > 0 ? toNumber(sale.total) / subtotal : 0;
  const byRate = new Map<number, number>();
  for (const item of sale.items) {
    const rate = toNumber(item.vatRate);
    byRate.set(rate, (byRate.get(rate) ?? 0) + toNumber(item.lineTotal) * factor);
  }
  return [...byRate.entries()]
    .filter(([, gross]) => gross > 0)
    .sort(([a], [b]) => b - a)
    .map(([rate, gross]) => {
      const vat = gross - gross / (1 + rate / 100);
      return { rate, gross, vat, net: gross - vat };
    });
}

export default function ReceiptPage() {
  const t = useTranslations("receipt");
  const tp = useTranslations("pos");
  const params = useParams<{ id: string }>();
  const { data: session } = useSession();
  const qc = useQueryClient();
  const currency = session?.user?.currency ?? "CHF";
  const locale = session?.user?.hotelLocale ?? "de-CH";
  const user = session?.user;
  const canRefund =
    user?.roleCode === "ADMIN" ||
    user?.roleCode === "GROUP_ADMIN" ||
    (user?.permissions ?? []).includes("pos.refund");
  const [refundOpen, setRefundOpen] = useState(false);
  const [reason, setReason] = useState("");
  const money = (n: number | string) => formatMoney(n, currency, locale);

  const { data: sale, isError } = useQuery({
    queryKey: ["sale", params.id],
    queryFn: async () => {
      const res = await fetch(`/api/v1/sales/${params.id}`);
      if (!res.ok) throw new Error("Failed");
      return (await res.json()) as Sale;
    },
  });

  const refund = useMutation({
    mutationFn: async () => {
      const res = await fetch(`/api/v1/sales/${params.id}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "refund", reason: reason.trim() }),
      });
      if (!res.ok) {
        const body = await res.json().catch(() => null);
        throw new Error(
          body?.code === "FORBIDDEN" ? tp("errors.forbidden") : body?.error === "SALE_NOT_REFUNDABLE" ? t("notRefundable") : tp("errors.generic")
        );
      }
      return res.json();
    },
    onSuccess: () => {
      setRefundOpen(false);
      setReason("");
      qc.invalidateQueries({ queryKey: ["sale", params.id] });
      qc.invalidateQueries({ queryKey: ["pos-sales"] });
      qc.invalidateQueries({ queryKey: ["cash-session"] });
    },
  });

  const actions = (
    <div className="flex flex-wrap items-center gap-2 print:hidden">
      <HotelLink href="/pos" className="pos-btn pos-btn-secondary h-10">
        <ArrowLeft className="h-4 w-4 shrink-0" />
        {t("backToPos")}
      </HotelLink>
      <span className="flex-1" />
      {sale?.status === "PAID" && canRefund ? (
        <button type="button" className="pos-btn pos-btn-secondary h-10 hover:text-[var(--danger)]" onClick={() => setRefundOpen(true)}>
          <RotateCcw className="h-4 w-4 shrink-0" />
          {t("refund")}
        </button>
      ) : null}
      <button type="button" className="pos-btn pos-btn-primary h-10" onClick={() => window.print()} disabled={!sale}>
        <Printer className="h-4 w-4 shrink-0" />
        {t("print")}
      </button>
    </div>
  );

  if (!sale) {
    return (
      <PosTerminalShell title={t("title")} current="other">
        <div className="pos-page">
          <div className="pos-page-inner max-w-[560px] space-y-4">
            {actions}
            <div className="pos-card p-6 text-[13px] text-[var(--text-dim)]">{isError ? t("notFound") : "…"}</div>
          </div>
        </div>
      </PosTerminalShell>
    );
  }

  const when = new Date(sale.paidAt ?? sale.createdAt);
  const vat = vatBreakdown(sale);
  const discount = toNumber(sale.discountAmount);
  const statusKey = `status.${sale.status}`;
  const discountKind = sale.voucherCode
    ? `${t("voucher")} ${sale.voucherCode}`
    : sale.discountType === "MANUAL"
      ? t("discountManual")
      : sale.discountType === "FREE_ITEM"
        ? t("discountFree")
        : null;
  const lastRefund = sale.refunds?.[0];

  return (
    <PosTerminalShell title={t("title")} current="other">
      <div className="pos-page">
        <div className="pos-page-inner max-w-[560px] space-y-4">
          {actions}

          {sale.status === "REFUNDED" ? (
            <div className="pos-alert print:hidden">
              {t("refundedBanner", {
                when: lastRefund ? new Date(lastRefund.createdAt).toLocaleString(locale, { dateStyle: "medium", timeStyle: "short" }) : "—",
                who: lastRefund?.user?.name ?? "—",
              })}
              {lastRefund?.reason ? ` · ${lastRefund.reason}` : ""}
            </div>
          ) : null}

          <article className="pos-card p-6 print:border-0 print:p-0 print:shadow-none">
            <header className="border-b border-dashed border-[var(--border-strong)] pb-4 text-center">
              <div className="text-[16px] font-semibold text-[var(--text)]">{user?.hotelName}</div>
              <div className="mt-0.5 text-[12px] text-[var(--text-muted)]">{t("title")}</div>
              <div className="mt-2 flex items-center justify-center gap-2">
                <span className="font-mono text-[12px] text-[var(--text-muted)]">{sale.transactionNo}</span>
                <span className={`pos-mini-badge ${STATUS_TONE[sale.status]}`}>{t.has(statusKey) ? t(statusKey) : sale.status}</span>
              </div>
            </header>

            <div className="grid grid-cols-2 gap-x-4 gap-y-1 py-3 text-[12px] text-[var(--text-muted)]">
              <div>
                {t("date")}: <span className="text-[var(--text)]">{when.toLocaleDateString(locale)}</span>
              </div>
              <div className="text-right">
                {t("time")}:{" "}
                <span className="text-[var(--text)]">{when.toLocaleTimeString(locale, { hour: "2-digit", minute: "2-digit" })}</span>
              </div>
              <div>
                {t("employee")}: <span className="text-[var(--text)]">{sale.cashier?.name ?? "—"}</span>
              </div>
            </div>

            <table className="w-full border-t border-[var(--border)] text-[13px]">
              <thead>
                <tr className="text-left text-[11.5px] text-[var(--text-dim)]">
                  <th className="py-2 font-medium">{t("items")}</th>
                  <th className="py-2 text-right font-medium">{t("qty")}</th>
                  <th className="py-2 text-right font-medium">{t("unitPrice")}</th>
                  <th className="py-2 text-right font-medium">{t("amount")}</th>
                </tr>
              </thead>
              <tbody>
                {sale.items.map((item) => (
                  <tr key={item.id} className="border-t border-[var(--border-subtle)] align-top">
                    <td className="py-2 pr-2">
                      <div className="font-medium text-[var(--text)]">
                        {item.nameSnapshot}
                        {item.isComplimentary ? (
                          <span className="pos-mini-badge pos-mini-badge-ok ml-1.5 align-middle">{t("freeItem")}</span>
                        ) : null}
                      </div>
                      <div className="text-[11px] text-[var(--text-dim)]">
                        {t("vat")} {toNumber(item.vatRate)}%
                      </div>
                    </td>
                    <td className="py-2 text-right tabular-nums">{toNumber(item.quantity)}</td>
                    <td className="py-2 text-right tabular-nums">{money(item.unitPrice)}</td>
                    <td className="py-2 text-right font-medium tabular-nums text-[var(--text)]">{money(item.lineTotal)}</td>
                  </tr>
                ))}
              </tbody>
            </table>

            <div className="mt-2 space-y-1 border-t border-[var(--border)] pt-3">
              {discount > 0 ? (
                <>
                  <div className="pos-kv">
                    <span>{t("subtotal")}</span>
                    <strong>{money(sale.subtotal)}</strong>
                  </div>
                  <div className="pos-kv">
                    <span>
                      {t("discount")}
                      {discountKind ? ` · ${discountKind}` : ""}
                    </span>
                    <strong>−{money(sale.discountAmount)}</strong>
                  </div>
                </>
              ) : null}
              <div className="flex items-baseline justify-between pt-1 text-[15px] font-semibold text-[var(--text)]">
                <span>{t("grandTotal")}</span>
                <span className="text-[20px] tabular-nums">{money(sale.total)}</span>
              </div>
            </div>

            {vat.length > 0 ? (
              <table className="mt-3 w-full text-[11.5px] text-[var(--text-muted)]">
                <thead>
                  <tr className="text-left text-[var(--text-dim)]">
                    <th className="py-1 font-medium">{t("vatRate")}</th>
                    <th className="py-1 text-right font-medium">{t("net")}</th>
                    <th className="py-1 text-right font-medium">{t("vat")}</th>
                    <th className="py-1 text-right font-medium">{t("gross")}</th>
                  </tr>
                </thead>
                <tbody>
                  {vat.map((v) => (
                    <tr key={v.rate} className="border-t border-[var(--border-subtle)]">
                      <td className="py-1">{v.rate}%</td>
                      <td className="py-1 text-right tabular-nums">{money(v.net)}</td>
                      <td className="py-1 text-right tabular-nums">{money(v.vat)}</td>
                      <td className="py-1 text-right tabular-nums">{money(v.gross)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            ) : null}

            <div className="mt-4 space-y-1 border-t border-dashed border-[var(--border-strong)] pt-3 text-[12px] text-[var(--text-muted)]">
              <div>
                {t("paymentMethod")}:{" "}
                <span className="text-[var(--text)]">
                  {sale.payments
                    .map((p) => {
                      const label = tp(METHOD_KEYS[p.method] ?? "other");
                      return p.cardBrand ? `${label} · ${p.cardBrand}` : label;
                    })
                    .join(", ") || "—"}
                </span>
              </div>
              {sale.payments
                .filter((p) => p.reference && p.method !== "OFFLINE")
                .map((p, idx) => (
                  <div key={idx}>
                    {t("reference")}: {p.reference}
                  </div>
                ))}
              {sale.notes ? (
                <div className="whitespace-pre-line">
                  {t("notes")}: {sale.notes}
                </div>
              ) : null}
              {sale.discountReason ? (
                <div>
                  {t("freeReason")}: {sale.discountReason}
                </div>
              ) : null}
              {sale.roomReference ? (
                <div>
                  {t("roomRef")}: {sale.roomReference}
                </div>
              ) : null}
              {sale.guestName ? (
                <div>
                  {t("guestName")}: {sale.guestName}
                </div>
              ) : null}
            </div>
            <div className="mt-5 text-center text-[12px] text-[var(--text-dim)]">{t("thanks")}</div>
          </article>
        </div>
      </div>

      {refundOpen ? (
        <div
          className="pos-modal-backdrop"
          role="dialog"
          aria-modal="true"
          aria-label={t("refundTitle")}
          onMouseDown={(e) => e.target === e.currentTarget && !refund.isPending && setRefundOpen(false)}
        >
          <form
            className="pos-modal"
            onSubmit={(e) => {
              e.preventDefault();
              if (reason.trim() && !refund.isPending) refund.mutate();
            }}
          >
            <div className="pos-modal-head">
              <div>
                <h2 className="text-[16px] font-semibold text-[var(--text)]">{t("refundTitle")}</h2>
                <p className="text-[12px] text-[var(--text-dim)]">
                  {sale.transactionNo} · {money(sale.total)}
                </p>
              </div>
              <button type="button" className="pos-icon-btn" onClick={() => setRefundOpen(false)} aria-label={tp("close")}>
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="space-y-3 px-5 py-4">
              <p className="text-[13px] leading-relaxed text-[var(--text-muted)]">{t("refundHint")}</p>
              <label className="block">
                <span className="pos-field-label">{t("refundReason")}</span>
                <input autoFocus className="pos-input" value={reason} onChange={(e) => setReason(e.target.value)} />
              </label>
              {refund.isError ? <div className="pos-alert">{(refund.error as Error).message}</div> : null}
            </div>
            <div className="grid grid-cols-2 gap-2 px-5 pb-5">
              <button type="button" className="pos-btn pos-btn-secondary h-11" onClick={() => setRefundOpen(false)}>
                {t("cancel")}
              </button>
              <button
                type="submit"
                className="pos-btn h-11 bg-[var(--danger)] text-white hover:opacity-90"
                disabled={!reason.trim() || refund.isPending}
              >
                <RotateCcw className="h-4 w-4 shrink-0" />
                {refund.isPending ? "…" : t("refundConfirm")}
              </button>
            </div>
          </form>
        </div>
      ) : null}
    </PosTerminalShell>
  );
}
