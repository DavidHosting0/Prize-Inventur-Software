"use client";

import { useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { useTranslations } from "next-intl";
import { Banknote, Check, CreditCard, Delete, NotebookPen, Receipt, Smartphone, WalletCards, X } from "lucide-react";
import { formatMoney } from "@/lib/money";
import { cashChange, parseAmount, quickCashAmounts } from "@/lib/pos-cart";

export type PayMethod = "CASH" | "CARD" | "TWINT" | "CARD_OFFLINE" | "OFFLINE";

export type PaidInfo = {
  saleId: string;
  transactionNo: string;
  total: number;
  method: PayMethod;
  /** Visa, Mastercard … for an offline card payment. */
  cardBrand: string | null;
  /** Cash handed back, when the guest paid cash with more than the total. */
  change: number | null;
};

export const PAY_METHODS: { method: PayMethod; icon: typeof Banknote; key: string; hotkey?: string }[] = [
  { method: "CASH", icon: Banknote, key: "cash", hotkey: "F4" },
  { method: "CARD", icon: CreditCard, key: "card", hotkey: "F5" },
  { method: "TWINT", icon: Smartphone, key: "twint", hotkey: "F6" },
  // Card on a separate device: "Karte" will start the connected terminal itself.
  { method: "CARD_OFFLINE", icon: WalletCards, key: "cardOffline", hotkey: "F7" },
  { method: "OFFLINE", icon: NotebookPen, key: "offlineSettle", hotkey: "F8" },
];

/** "Karte offline · Visa" */
export function methodLabel(t: (key: string) => string, method: string | undefined, cardBrand?: string | null) {
  const key = PAY_METHODS.find((m) => m.method === method)?.key ?? "other";
  return cardBrand ? `${t(key)} · ${cardBrand}` : t(key);
}

function Modal({
  children,
  onClose,
  label,
  size,
}: {
  children: ReactNode;
  onClose: () => void;
  label: string;
  /** The pay dialog is wider; with the cash keypad wider still. */
  size?: "pay" | "cash";
}) {
  return (
    <div
      className="pos-modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label={label}
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="pos-modal" data-size={size}>
        {children}
      </div>
    </div>
  );
}

export function PayDialog({
  method,
  total,
  discountNote,
  currency,
  locale,
  cardBrands,
  busy,
  error,
  onMethod,
  onCancel,
  onConfirm,
}: {
  method: PayMethod;
  total: number;
  /** "incl. discount CLUB −10 % (CHF 4.15)" under the amount, when there is one. */
  discountNote?: string | null;
  cardBrands: string[];
  currency: string;
  locale: string;
  busy: boolean;
  error: string | null;
  onMethod: (m: PayMethod) => void;
  onCancel: () => void;
  onConfirm: (v: { given: number | null; reference: string | null; note: string | null; cardBrand: string | null }) => void;
}) {
  const t = useTranslations("pos");
  const [given, setGiven] = useState("");
  const [reference, setReference] = useState("");
  const [note, setNote] = useState("");
  const [brand, setBrand] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const confirmRef = useRef<HTMLButtonElement>(null);
  const brandsRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    setGiven("");
    setReference("");
    setBrand(null);
    // Card and TWINT need nothing typed: Enter confirms straight away.
    if (method === "CARD" || method === "TWINT") confirmRef.current?.focus();
    // Offline card: the brand is picked on purpose (tap or 1–9), never by a stray Enter.
    else if (method === "CARD_OFFLINE") brandsRef.current?.focus();
    else inputRef.current?.focus();
  }, [method]);

  function pickBrand(b: string) {
    setBrand(b);
    confirmRef.current?.focus();
  }

  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") {
        e.preventDefault();
        onCancel();
        return;
      }
      // F4–F8 switch the method inside the dialog, too.
      const fkey = PAY_METHODS.find((m) => m.hotkey === e.key);
      if (fkey) {
        e.preventDefault();
        onMethod(fkey.method);
        return;
      }
      const typing = e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement;
      if (method === "CARD_OFFLINE" && !typing && /^[1-9]$/.test(e.key)) {
        const b = cardBrands[Number(e.key) - 1];
        if (b) {
          e.preventDefault();
          setBrand(b);
          confirmRef.current?.focus();
        }
      }
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onCancel, onMethod, method, cardBrands]);

  const givenAmount = parseAmount(given);
  const change = givenAmount == null ? null : cashChange(total, givenAmount);
  const short = method === "CASH" && change != null && change < 0;
  const needsBrand = method === "CARD_OFFLINE" && !brand;
  const money = (n: number) => formatMoney(n, currency, locale);

  function submit(e: FormEvent) {
    e.preventDefault();
    if (busy || short || needsBrand) return;
    onConfirm({
      given: method === "CASH" ? givenAmount : null,
      reference: reference.trim() || null,
      note: note.trim() || null,
      cardBrand: method === "CARD_OFFLINE" ? brand : null,
    });
  }

  /** On-screen keypad for the cash amount (tablets have no keyboard). */
  function press(key: string) {
    setGiven((prev) => {
      if (key === "del") return prev.slice(0, -1);
      if (key === ".") return prev.includes(".") || prev.includes(",") ? prev : `${prev || "0"}.`;
      const [, decimals] = prev.replace(",", ".").split(".");
      if (decimals != null && decimals.length >= 2) return prev;
      return prev.length >= 8 ? prev : prev + key;
    });
  }

  const isCash = method === "CASH";
  const confirmLabel = busy
    ? t("paying")
    : needsBrand
      ? t("chooseCardBrand")
      : t(method === "CARD" || method === "TWINT" || method === "CARD_OFFLINE" ? "confirmPaid" : "completePayment");

  return (
    <Modal onClose={onCancel} label={t("choosePayment")} size={isCash ? "cash" : "pay"}>
      <form onSubmit={submit}>
        <div className="pos-modal-head">
          <h2 className="text-[21px] font-bold text-[var(--text)]">{t("choosePayment")}</h2>
          <button type="button" className="pos-icon-btn" onClick={onCancel} aria-label={t("close")}>
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="pos-pay-tabs">
          <div className="pos-segment" role="tablist" aria-label={t("choosePayment")}>
            {PAY_METHODS.map(({ method: m, icon: Icon, key }) => (
              <button
                key={m}
                type="button"
                role="tab"
                aria-selected={m === method}
                data-active={m === method}
                onClick={() => onMethod(m)}
              >
                <Icon className="h-4 w-4 shrink-0" />
                <span className="truncate">{t(key)}</span>
              </button>
            ))}
          </div>
        </div>

        <div className="pos-pay-body">
          <div className="min-w-0 flex-1">
            <div className="text-[13px] font-medium text-[var(--text-muted)]">{t("totalDue")}</div>
            <div className="pos-due">{money(total)}</div>
            {discountNote ? <div className="pos-due-note">{discountNote}</div> : null}

            {isCash ? (
              <div className="mt-5 space-y-3">
                <label className="block">
                  <span className="pos-field-label">{t("cashGiven")}</span>
                  <input
                    ref={inputRef}
                    className="pos-input pos-input-lg"
                    inputMode="decimal"
                    autoComplete="off"
                    placeholder={money(total)}
                    value={given}
                    onChange={(e) => setGiven(e.target.value)}
                  />
                </label>
                <div className="pos-quick-row">
                  <button type="button" className="pos-quick" data-on={givenAmount === total} onClick={() => setGiven(total.toFixed(2))}>
                    {t("exactAmount")}
                  </button>
                  {quickCashAmounts(total).map((v) => (
                    <button key={v} type="button" className="pos-quick" data-on={givenAmount === v} onClick={() => setGiven(v.toFixed(2))}>
                      {money(v)}
                    </button>
                  ))}
                </div>
                <div className="pos-change" data-short={short} data-empty={change == null}>
                  <span>{short ? t("cashMissing") : t("change")}</span>
                  <strong>{money(change == null ? 0 : Math.abs(change))}</strong>
                </div>
              </div>
            ) : null}

            {method === "CARD" || method === "TWINT" ? (
              <div className="mt-5 space-y-3">
                <p className="text-[14px] leading-relaxed text-[var(--text-muted)]">
                  {t(method === "CARD" ? "cardHint" : "twintHint")}
                </p>
                <label className="block">
                  <span className="pos-field-label">{t("terminalReference")}</span>
                  <input className="pos-input" autoComplete="off" value={reference} onChange={(e) => setReference(e.target.value)} />
                </label>
              </div>
            ) : null}

            {method === "CARD_OFFLINE" ? (
              <div className="mt-5 space-y-3">
                <p className="text-[14px] leading-relaxed text-[var(--text-muted)]">{t("cardOfflineHint")}</p>
                <div>
                  <span className="pos-field-label">{t("cardBrand")}</span>
                  <div
                    ref={brandsRef}
                    tabIndex={-1}
                    role="radiogroup"
                    aria-label={t("cardBrand")}
                    className="pos-brand-grid grid grid-cols-3 gap-2 mobile:grid-cols-2"
                  >
                    {cardBrands.map((b, i) => (
                      <button
                        key={b}
                        type="button"
                        role="radio"
                        aria-checked={brand === b}
                        data-active={brand === b}
                        className="pos-brand"
                        onClick={() => pickBrand(b)}
                      >
                        {i < 9 ? <kbd className="pos-kbd mobile:hidden">{i + 1}</kbd> : null}
                        <span className="min-w-0 break-words">{b}</span>
                      </button>
                    ))}
                  </div>
                </div>
                <label className="block">
                  <span className="pos-field-label">{t("cardOfflineReference")}</span>
                  <input className="pos-input" autoComplete="off" value={reference} onChange={(e) => setReference(e.target.value)} />
                </label>
              </div>
            ) : null}

            {method === "OFFLINE" ? (
              <div className="mt-5 space-y-3">
                <p className="text-[14px] leading-relaxed text-[var(--text-muted)]">{t("offlineHint")}</p>
                <label className="block">
                  <span className="pos-field-label">{t("offlineNote")}</span>
                  <input ref={inputRef} className="pos-input" autoComplete="off" value={note} onChange={(e) => setNote(e.target.value)} />
                </label>
              </div>
            ) : null}

            {error ? <div className="pos-alert mt-4">{error}</div> : null}
          </div>

          {isCash ? (
            <div className="pos-pad" aria-label={t("keypad")} role="group">
              {["1", "2", "3", "4", "5", "6", "7", "8", "9", ".", "0", "del"].map((k) => (
                <button
                  key={k}
                  type="button"
                  className="pos-pad-key"
                  aria-label={k === "del" ? t("keypadDelete") : k === "." ? t("keypadDecimal") : k}
                  // Keep the focus in the amount field, so Enter still confirms.
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => press(k)}
                >
                  {k === "del" ? <Delete className="h-5 w-5" /> : k}
                </button>
              ))}
            </div>
          ) : null}
        </div>

        <div className="pos-pay-actions">
          <button type="button" className="pos-btn pos-btn-secondary h-[58px] px-6 text-[15.5px]" onClick={onCancel}>
            {t("cancelPick")}
          </button>
          <button ref={confirmRef} type="submit" className="pos-pay-confirm" disabled={busy || short || needsBrand}>
            <Check className="h-5 w-5 shrink-0" />
            <span className="whitespace-nowrap">{confirmLabel}</span>
            <span className="flex-1" />
            <span className="tabular-nums">{money(total)}</span>
            {!busy && !needsBrand ? <kbd className="pos-kbd pos-kbd-on-primary">↵</kbd> : null}
          </button>
        </div>
      </form>
    </Modal>
  );
}

export function PaidOverlay({
  paid,
  currency,
  locale,
  onReceipt,
  onClose,
}: {
  paid: PaidInfo;
  currency: string;
  locale: string;
  onReceipt: () => void;
  onClose: () => void;
}) {
  const t = useTranslations("pos");
  const nextRef = useRef<HTMLButtonElement>(null);
  const money = (n: number) => formatMoney(n, currency, locale);

  useEffect(() => {
    nextRef.current?.focus();
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") {
        e.preventDefault();
        onClose();
      }
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  return (
    <Modal onClose={onClose} label={t("paymentSuccess")}>
      <div className="px-6 pb-6 pt-7 text-center">
        <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-[var(--success-muted)] text-[var(--success)]">
          <Check className="h-6 w-6" strokeWidth={2.5} />
        </div>
        <h2 className="mt-3 text-[18px] font-semibold text-[var(--text)]">{t("paymentSuccess")}</h2>
        <p className="mt-1 text-[13px] text-[var(--text-muted)]">
          {money(paid.total)} · {methodLabel(t, paid.method, paid.cardBrand)} ·{" "}
          <span className="font-mono text-[12px]">{paid.transactionNo}</span>
        </p>
        {paid.change != null && paid.change > 0 ? (
          <div className="pos-change pos-change-big mt-5">
            <span>{t("change")}</span>
            <strong>{money(paid.change)}</strong>
          </div>
        ) : null}
        <div className="mt-6 grid grid-cols-2 gap-2.5">
          <button type="button" className="pos-btn pos-btn-secondary h-12" onClick={onReceipt}>
            <Receipt className="h-4 w-4 shrink-0" />
            {t("showReceipt")}
          </button>
          <button ref={nextRef} type="button" className="pos-btn pos-btn-primary h-12" onClick={onClose}>
            {t("nextSale")}
            <kbd className="pos-kbd pos-kbd-on-primary">↵</kbd>
          </button>
        </div>
      </div>
    </Modal>
  );
}
