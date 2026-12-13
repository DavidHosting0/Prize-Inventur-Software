/**
 * Cart arithmetic for the till. Pure functions, so the screen and the tests
 * agree; the server recalculates every sale anyway (lib/sales.ts) and these
 * follow the same rules.
 */
import type { VoucherCode } from "@prize/types";

export type CartLine = {
  posArticleId: string;
  name: string;
  unitPrice: number;
  /** VAT rate in percent, prices include it. */
  vatRate: number;
  quantity: number;
  isComplimentary: boolean;
  /** What the till may still sell (see PosProduct.available); null = unknown. */
  available: number | null;
};

export type CartDiscount =
  | { kind: "none" }
  | { kind: "voucher"; code: VoucherCode; percent: number }
  | { kind: "manual_percent"; percent: number }
  | { kind: "manual_amount"; amount: number };

export type CartTotals = {
  /** Sum of the paid lines before the order discount. */
  subtotal: number;
  discountAmount: number;
  total: number;
  /** VAT included in the total. */
  vat: number;
  /** Multiplier the order discount applies to every paid line. */
  factor: number;
  /** Number of articles (sum of quantities). */
  count: number;
};

export function roundMoney(n: number): number {
  return Math.round((n + Number.EPSILON) * 100) / 100;
}

export function cartTotals(lines: CartLine[], discount: CartDiscount): CartTotals {
  let subtotal = 0;
  let vatBefore = 0;
  let count = 0;
  for (const line of lines) {
    count += line.quantity;
    if (line.isComplimentary) continue;
    const net = line.unitPrice * line.quantity;
    subtotal += net;
    vatBefore += net - net / (1 + line.vatRate / 100);
  }

  let discountAmount = 0;
  if (discount.kind === "voucher" || discount.kind === "manual_percent") {
    discountAmount = subtotal * (Math.min(100, Math.max(0, discount.percent)) / 100);
  } else if (discount.kind === "manual_amount") {
    discountAmount = Math.min(Math.max(0, discount.amount), subtotal);
  }
  const factor = subtotal > 0 ? 1 - discountAmount / subtotal : 1;

  return {
    subtotal: roundMoney(subtotal),
    discountAmount: roundMoney(discountAmount),
    total: roundMoney(Math.max(0, subtotal - discountAmount)),
    vat: roundMoney(vatBefore * factor),
    factor,
    count,
  };
}

/** Lines that ask for more than the warehouse still has. */
export function stockShortfalls(lines: CartLine[]): CartLine[] {
  return lines.filter((l) => l.available != null && l.quantity > l.available);
}

/** "12,50", "12.5", "CHF 12.50" → 12.5; empty or nonsense → null. */
export function parseAmount(input: string): number | null {
  const cleaned = input.replace(/[^\d.,-]/g, "").replace(",", ".");
  if (!cleaned) return null;
  const n = Number(cleaned);
  return Number.isFinite(n) && n >= 0 ? roundMoney(n) : null;
}

/**
 * Notes a guest is likely to hand over for this total, smallest first:
 * the next multiples of 5, 10, 20, 50, 100 and 200 above it, at most three.
 */
export function quickCashAmounts(total: number): number[] {
  const out: number[] = [];
  for (const step of [5, 10, 20, 50, 100, 200]) {
    const value = Math.ceil((total - 1e-9) / step) * step;
    if (value > total + 1e-9 && !out.includes(value)) out.push(value);
    if (out.length === 3) break;
  }
  return out;
}

/** Change to hand back; negative while the guest has not given enough. */
export function cashChange(total: number, given: number): number {
  return roundMoney(given - total);
}
