import { describe, expect, it } from "vitest";
import {
  cartTotals,
  cashChange,
  parseAmount,
  quickCashAmounts,
  stockShortfalls,
  type CartLine,
} from "./pos-cart";

function line(over: Partial<CartLine>): CartLine {
  return {
    posArticleId: "a",
    name: "Bier",
    unitPrice: 6.5,
    vatRate: 8.1,
    quantity: 1,
    isComplimentary: false,
    available: null,
    ...over,
  };
}

describe("cartTotals", () => {
  it("adds paid lines and leaves free ones out", () => {
    const t = cartTotals(
      [line({ quantity: 2 }), line({ posArticleId: "b", unitPrice: 3.5, isComplimentary: true })],
      { kind: "none" }
    );
    expect(t.subtotal).toBe(13);
    expect(t.total).toBe(13);
    expect(t.count).toBe(3);
    expect(t.vat).toBeCloseTo(13 - 13 / 1.081, 2);
  });

  it("applies a voucher percent to the whole order and its VAT", () => {
    const t = cartTotals([line({ quantity: 2 }), line({ posArticleId: "b", unitPrice: 13.5 })], {
      kind: "voucher",
      code: "CLUB",
      percent: 10,
    });
    expect(t.subtotal).toBe(26.5);
    expect(t.discountAmount).toBe(2.65);
    expect(t.total).toBe(23.85);
    expect(t.vat).toBeCloseTo(23.85 - 23.85 / 1.081, 2);
  });

  it("never discounts more than the order is worth", () => {
    const t = cartTotals([line({})], { kind: "manual_amount", amount: 50 });
    expect(t.discountAmount).toBe(6.5);
    expect(t.total).toBe(0);
    expect(t.vat).toBe(0);
  });
});

describe("cash helpers", () => {
  it("suggests the next round notes above the total", () => {
    expect(quickCashAmounts(30)).toEqual([40, 50, 100]);
    expect(quickCashAmounts(11.48)).toEqual([15, 20, 50]);
    expect(quickCashAmounts(0)).toEqual([]);
  });

  it("reads amounts the way people type them", () => {
    expect(parseAmount("12,50")).toBe(12.5);
    expect(parseAmount("CHF 1'234.50")).toBe(1234.5);
    expect(parseAmount("")).toBeNull();
    expect(parseAmount("abc")).toBeNull();
  });

  it("works out the change", () => {
    expect(cashChange(23.85, 50)).toBe(26.15);
    expect(cashChange(30, 20)).toBe(-10);
  });
});

describe("stockShortfalls", () => {
  it("flags lines asking for more than is left", () => {
    const lines = [
      line({ quantity: 3, available: 2 }),
      line({ posArticleId: "b", quantity: 1, available: 1 }),
      line({ posArticleId: "c", quantity: 9, available: null }),
    ];
    expect(stockShortfalls(lines).map((l) => l.posArticleId)).toEqual(["a"]);
  });
});
