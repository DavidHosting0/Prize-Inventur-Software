import { describe, expect, it } from "vitest";
import { formatMoney } from "./money";

// Intl puts a non-breaking space after the currency code, and the thousands mark is ’ or '
// depending on the Node/ICU version; compare with plain characters.
const fmt = (...args: Parameters<typeof formatMoney>) =>
  formatMoney(...args).replace(/\u00a0/g, " ").replace(/\u2019/g, "'");

describe("formatMoney", () => {
  it("keeps a space between CHF and the minus sign", () => {
    expect(fmt(-0.9, "CHF")).toBe("CHF -0.90");
    expect(fmt("-14.45", "CHF")).toBe("CHF -14.45");
    expect(fmt(-1234.5, "CHF")).toBe("CHF -1'234.50");
  });

  it("formats positive amounts as before", () => {
    expect(fmt(0.9, "CHF")).toBe("CHF 0.90");
    expect(fmt(1139.15, "CHF")).toBe("CHF 1'139.15");
  });

  it("shows amounts that round to zero without a minus", () => {
    expect(fmt(-0.001, "CHF")).toBe("CHF 0.00");
    expect(fmt(0, "CHF")).toBe("CHF 0.00");
  });

  it("leaves other locales alone", () => {
    expect(fmt(-0.9, "CHF", "en-US")).toBe("-CHF 0.90");
  });
});
