"use client";

import { useEffect, useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { useSession } from "next-auth/react";
import {
  ArrowLeft,
  Banknote,
  Calculator,
  CheckCircle2,
  CreditCard,
  Keyboard,
  NotebookPen,
  RotateCcw,
  Smartphone,
  WalletCards,
} from "lucide-react";
import { PosTerminalShell } from "@/components/pos-terminal-shell";
import { HotelLink } from "@/components/hotel-link";
import { formatMoney } from "@/lib/money";
import { parseAmount, roundMoney } from "@/lib/pos-cart";

/** Notes and coins in circulation, largest first. Other currencies type the total. */
const DENOMINATIONS: Record<string, { notes: number[]; coins: number[] }> = {
  CHF: { notes: [200, 100, 50, 20, 10], coins: [5, 2, 1, 0.5, 0.2, 0.1, 0.05] },
  EUR: { notes: [500, 200, 100, 50, 20, 10, 5], coins: [2, 1, 0.5, 0.2, 0.1, 0.05, 0.02, 0.01] },
};

type Method = "CASH" | "CARD" | "CARD_OFFLINE" | "TWINT" | "OFFLINE";

type SessionData = {
  session: null | {
    id: string;
    openedAt: string;
    cashRegister: { name: string };
    openedBy?: { name: string } | null;
  };
  totals: Record<Method | "OTHER" | "TOTAL", number> | null;
  counts?: Record<Method | "OTHER", number>;
  salesCount?: number;
  /** Offline card takings per brand, to check against the separate card device. */
  cardBrands?: { brand: string; count: number; amount: number }[];
  refunds?: { count: number; amount: number };
  expectedCash?: number;
};

const METHODS: { method: Method; key: string; icon: typeof Banknote }[] = [
  { method: "CASH", key: "cash", icon: Banknote },
  { method: "CARD", key: "card", icon: CreditCard },
  { method: "CARD_OFFLINE", key: "cardOffline", icon: WalletCards },
  { method: "TWINT", key: "twint", icon: Smartphone },
  { method: "OFFLINE", key: "offlineSettle", icon: NotebookPen },
];

export default function CashClosePage() {
  const t = useTranslations("cashClose");
  const tp = useTranslations("pos");
  const { data: session } = useSession();
  const qc = useQueryClient();
  const currency = session?.user?.currency ?? "CHF";
  const locale = session?.user?.hotelLocale ?? "de-CH";
  const slug = session?.user?.hotelSlug;
  const denominations = DENOMINATIONS[currency] ?? null;
  const money = (n: number) => formatMoney(n, currency, locale);

  const [mode, setMode] = useState<"count" | "amount">(denominations ? "count" : "amount");
  const [pieces, setPieces] = useState<Record<string, string>>({});
  const [amount, setAmount] = useState("");
  const [float, setFloat] = useState("");
  const [notes, setNotes] = useState("");
  const [confirm, setConfirm] = useState(false);
  const [done, setDone] = useState<null | { expectedCash: number; countedCash: number; cashDifference: number }>(null);

  // The change float rarely changes, so this till remembers it.
  useEffect(() => {
    if (!slug) return;
    setFloat(window.localStorage.getItem(`prize-pos-float:${slug}`) ?? "");
  }, [slug]);
  useEffect(() => {
    if (!slug) return;
    window.localStorage.setItem(`prize-pos-float:${slug}`, float);
  }, [float, slug]);

  const { data, isLoading } = useQuery({
    queryKey: ["cash-session"],
    queryFn: async () => (await (await fetch("/api/v1/cash-sessions")).json()) as SessionData,
  });

  const counted = useMemo(() => {
    if (mode === "amount") return parseAmount(amount);
    if (!denominations) return null;
    let sum = 0;
    let any = false;
    for (const value of [...denominations.notes, ...denominations.coins]) {
      const n = Number.parseInt(pieces[String(value)] ?? "", 10);
      if (Number.isFinite(n) && n > 0) {
        sum += n * value;
        any = true;
      }
    }
    return any ? roundMoney(sum) : null;
  }, [mode, amount, pieces, denominations]);

  const floatAmount = parseAmount(float) ?? 0;
  const expected = data?.expectedCash ?? 0;
  const fromSales = counted == null ? null : roundMoney(counted - floatAmount);
  const difference = fromSales == null ? null : roundMoney(fromSales - expected);
  const belowFloat = fromSales != null && fromSales < 0;

  const closeMutation = useMutation({
    mutationFn: async () => {
      const parts = [notes.trim()];
      if (floatAmount > 0 && counted != null) {
        parts.push(t("floatNote", { counted: money(counted), float: money(floatAmount) }));
      }
      const res = await fetch("/api/v1/cash-sessions", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          countedCash: fromSales,
          notes: parts.filter(Boolean).join(" · ") || null,
        }),
      });
      if (!res.ok) throw new Error((await res.json().catch(() => null))?.error ?? tp("errors.generic"));
      return res.json();
    },
    onSuccess: (row) => {
      setDone({
        expectedCash: Number(row.expectedCash),
        countedCash: Number(row.countedCash),
        cashDifference: Number(row.cashDifference),
      });
      setConfirm(false);
      qc.invalidateQueries({ queryKey: ["cash-session"] });
    },
  });

  const totals = data?.totals;
  const opened = data?.session ? new Date(data.session.openedAt) : null;

  return (
    <PosTerminalShell title={t("title")} current="close">
      <div className="pos-page">
        <div className="pos-page-inner max-w-[1040px]">
          <div className="mb-5 flex flex-wrap items-start justify-between gap-3">
            <div className="min-w-0">
              <h1 className="text-[22px] font-semibold tracking-tight text-[var(--text)]">{t("title")}</h1>
              {data?.session && opened ? (
                <p className="mt-0.5 text-[13px] text-[var(--text-muted)]">
                  {t("sessionSub", {
                    register: data.session.cashRegister.name,
                    since: opened.toLocaleString(locale, {
                      weekday: "short",
                      day: "numeric",
                      month: "short",
                      hour: "2-digit",
                      minute: "2-digit",
                    }),
                    who: data.session.openedBy?.name ?? "—",
                  })}
                </p>
              ) : null}
            </div>
            <HotelLink href="/pos" className="pos-btn pos-btn-secondary h-10">
              <ArrowLeft className="h-4 w-4 shrink-0" />
              {t("backToPos")}
            </HotelLink>
          </div>

          {done ? (
            <div className="pos-card mx-auto max-w-[480px] p-6 text-center">
              <CheckCircle2 className="mx-auto h-10 w-10 text-[var(--success)]" />
              <h2 className="mt-3 text-[18px] font-semibold text-[var(--text)]">{t("closedTitle")}</h2>
              <p className="mt-1 text-[13px] text-[var(--text-muted)]">{t("closedHint")}</p>
              <div className="mt-5 space-y-1.5 text-left">
                <div className="pos-kv">
                  <span>{t("expected")}</span>
                  <strong>{money(done.expectedCash)}</strong>
                </div>
                <div className="pos-kv">
                  <span>{t("counted")}</span>
                  <strong>{money(done.countedCash)}</strong>
                </div>
                <div className="pos-kv border-t border-[var(--border)] pt-1.5">
                  <span>{t("difference")}</span>
                  <strong className={diffClass(done.cashDifference)}>{signed(done.cashDifference, money)}</strong>
                </div>
              </div>
              <HotelLink href="/pos" className="pos-btn pos-btn-primary mt-6 h-11 w-full">
                {t("backToPos")}
              </HotelLink>
            </div>
          ) : isLoading ? (
            <div className="pos-card p-6 text-[13px] text-[var(--text-dim)]">…</div>
          ) : !data?.session ? (
            <div className="pos-card p-8 text-center">
              <Banknote className="mx-auto h-8 w-8 text-[var(--text-dim)]" />
              <h2 className="mt-2 text-[15px] font-semibold text-[var(--text)]">{t("noSession")}</h2>
              <p className="mt-1 text-[13px] text-[var(--text-muted)]">{t("noSessionHint")}</p>
            </div>
          ) : (
            <div className="grid gap-4 desktop:grid-cols-[minmax(0,1fr)_420px] [&>*]:min-w-0">
              {/* Takings of this shift */}
              <section className="space-y-4">
                <div className="grid grid-cols-2 gap-3">
                  {METHODS.map(({ method, key, icon: Icon }) => {
                    const brands = method === "CARD_OFFLINE" ? (data.cardBrands ?? []) : [];
                    return (
                      <div
                        key={method}
                        className={
                          method === "CARD_OFFLINE"
                            ? "pos-card col-span-2 flex flex-wrap items-start gap-x-6 gap-y-3 p-4"
                            : "pos-card p-4"
                        }
                      >
                        <div className="min-w-[150px]">
                          <div className="flex items-center gap-2 text-[12.5px] font-medium text-[var(--text-muted)]">
                            <Icon className="h-4 w-4 shrink-0" />
                            {tp(key)}
                          </div>
                          <div className="mt-1.5 text-[22px] font-semibold tabular-nums text-[var(--text)]">
                            {money(totals?.[method] ?? 0)}
                          </div>
                          <div className="text-[12px] text-[var(--text-dim)]">
                            {t("salesCount", { count: data.counts?.[method] ?? 0 })}
                          </div>
                        </div>
                        {method === "CARD_OFFLINE" ? (
                          brands.length > 0 ? (
                            <div className="min-w-[220px] flex-1 space-y-1 border-l border-[var(--border)] pl-5 mobile:border-l-0 mobile:pl-0">
                              <div className="text-[11.5px] font-medium text-[var(--text-dim)]">{t("byCardBrand")}</div>
                              {brands.map((b) => (
                                <div key={b.brand} className="pos-kv text-[13px]">
                                  <span>
                                    {b.brand} <span className="text-[var(--text-dim)]">· {b.count}×</span>
                                  </span>
                                  <strong className="tabular-nums">{money(b.amount)}</strong>
                                </div>
                              ))}
                            </div>
                          ) : (
                            <p className="min-w-[220px] flex-1 self-center text-[12px] text-[var(--text-dim)]">
                              {t("cardOfflineHint")}
                            </p>
                          )
                        ) : null}
                      </div>
                    );
                  })}
                </div>
                <div className="pos-card space-y-1.5 p-4">
                  <div className="pos-kv">
                    <span>{t("totalTakings")}</span>
                    <strong className="text-[18px]">{money(totals?.TOTAL ?? 0)}</strong>
                  </div>
                  <div className="pos-kv">
                    <span>{t("sales")}</span>
                    <strong>{data.salesCount ?? 0}</strong>
                  </div>
                  {data.refunds && data.refunds.count > 0 ? (
                    <div className="pos-kv">
                      <span className="inline-flex items-center gap-1.5">
                        <RotateCcw className="h-3.5 w-3.5" />
                        {t("refunds", { count: data.refunds.count })}
                      </span>
                      <strong>{money(data.refunds.amount)}</strong>
                    </div>
                  ) : null}
                  <p className="pt-1 text-[12px] text-[var(--text-dim)]">{t("takingsHint")}</p>
                </div>
              </section>

              {/* Counting the cash drawer */}
              <section className="pos-card flex flex-col">
                <div className="flex items-center justify-between gap-3 border-b border-[var(--border)] px-4 py-3">
                  <h2 className="text-[15px] font-semibold text-[var(--text)]">{t("countCash")}</h2>
                  {denominations ? (
                    <div className="pos-segment !grid-cols-2 w-[220px] !p-[3px]">
                      <button type="button" className="!h-8 !flex-row" data-active={mode === "count"} onClick={() => setMode("count")}>
                        <Calculator className="h-3.5 w-3.5" />
                        {t("modeCount")}
                      </button>
                      <button type="button" className="!h-8 !flex-row" data-active={mode === "amount"} onClick={() => setMode("amount")}>
                        <Keyboard className="h-3.5 w-3.5" />
                        {t("modeAmount")}
                      </button>
                    </div>
                  ) : null}
                </div>

                <div className="space-y-4 p-4">
                  {mode === "count" && denominations ? (
                    <div className="grid grid-cols-2 gap-x-4 gap-y-1.5">
                      {[...denominations.notes, ...denominations.coins].map((value) => {
                        return (
                          <label key={value} className="flex items-center gap-2">
                            <span className="w-[44px] shrink-0 text-right text-[13px] font-semibold tabular-nums text-[var(--text)]">
                              {value >= 1 ? value : value.toFixed(2)}
                            </span>
                            <span className="shrink-0 text-[12px] text-[var(--text-dim)]">×</span>
                            <input
                              className="pos-input h-9 min-w-0 flex-1 px-2 text-center tabular-nums"
                              inputMode="numeric"
                              value={pieces[String(value)] ?? ""}
                              onChange={(e) =>
                                setPieces((prev) => ({ ...prev, [String(value)]: e.target.value.replace(/\D/g, "").slice(0, 4) }))
                              }
                              aria-label={t("piecesOf", { value: money(value) })}
                            />
                          </label>
                        );
                      })}
                    </div>
                  ) : (
                    <label className="block">
                      <span className="pos-field-label">{t("counted")}</span>
                      <input
                        className="pos-input pos-input-lg"
                        inputMode="decimal"
                        placeholder={money(0)}
                        value={amount}
                        onChange={(e) => setAmount(e.target.value)}
                      />
                    </label>
                  )}

                  <label className="block">
                    <span className="pos-field-label">{t("float")}</span>
                    <input
                      className="pos-input h-10"
                      inputMode="decimal"
                      placeholder={money(0)}
                      value={float}
                      onChange={(e) => setFloat(e.target.value)}
                    />
                    <span className="mt-1 block text-[11.5px] text-[var(--text-dim)]">{t("floatHint")}</span>
                  </label>

                  <div className="space-y-1.5 rounded-[var(--radius)] bg-[var(--subtle)] p-3">
                    <div className="pos-kv">
                      <span>{t("countedTotal")}</span>
                      <strong>{counted == null ? "—" : money(counted)}</strong>
                    </div>
                    {floatAmount > 0 ? (
                      <div className="pos-kv">
                        <span>− {t("float")}</span>
                        <strong>{money(floatAmount)}</strong>
                      </div>
                    ) : null}
                    <div className="pos-kv">
                      <span>{t("expected")}</span>
                      <strong>{money(expected)}</strong>
                    </div>
                    <div className="pos-kv border-t border-[var(--border)] pt-1.5">
                      <span className="font-medium text-[var(--text)]">{t("difference")}</span>
                      <strong className={`text-[17px] ${difference == null ? "" : diffClass(difference)}`}>
                        {difference == null ? "—" : signed(difference, money)}
                      </strong>
                    </div>
                  </div>

                  {belowFloat ? <div className="pos-alert">{t("belowFloat")}</div> : null}

                  <label className="block">
                    <span className="pos-field-label">{t("notes")}</span>
                    <input className="pos-input h-10" value={notes} onChange={(e) => setNotes(e.target.value)} />
                  </label>

                  {closeMutation.isError ? <div className="pos-alert">{(closeMutation.error as Error).message}</div> : null}

                  {confirm ? (
                    <div className="space-y-2 rounded-[var(--radius)] border border-[var(--border-strong)] p-3">
                      <p className="text-[13px] text-[var(--text)]">{t("confirmText")}</p>
                      <div className="grid grid-cols-2 gap-2">
                        <button type="button" className="pos-btn pos-btn-secondary h-11" onClick={() => setConfirm(false)}>
                          {t("cancel")}
                        </button>
                        <button
                          type="button"
                          className="pos-btn pos-btn-primary h-11"
                          disabled={closeMutation.isPending}
                          onClick={() => closeMutation.mutate()}
                        >
                          {closeMutation.isPending ? "…" : t("confirmClose")}
                        </button>
                      </div>
                    </div>
                  ) : (
                    <button
                      type="button"
                      className="pos-btn pos-btn-primary h-12 w-full text-[14.5px]"
                      disabled={counted == null || belowFloat}
                      onClick={() => setConfirm(true)}
                    >
                      {t("closeRegister")}
                    </button>
                  )}
                </div>
              </section>
            </div>
          )}
        </div>
      </div>
    </PosTerminalShell>
  );
}

function signed(n: number, money: (n: number) => string) {
  if (Math.abs(n) < 0.005) return money(0);
  return n > 0 ? `+${money(n)}` : `−${money(Math.abs(n))}`;
}

function diffClass(n: number) {
  if (Math.abs(n) < 0.005) return "text-[var(--success)]";
  return Math.abs(n) <= 5 ? "text-[var(--warning)]" : "text-[var(--danger)]";
}
