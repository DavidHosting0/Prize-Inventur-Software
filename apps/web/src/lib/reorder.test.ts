import { describe, expect, it } from "vitest";
import { roundOrderQty, suggestQty } from "./reorder";

describe("reorder suggestion", () => {
  it("rounds order quantities to sensible units", () => {
    expect(roundOrderQty(3.2, "PIECE")).toBe(4);
    expect(roundOrderQty(3, "BOTTLE")).toBe(3);
    expect(roundOrderQty(2.31, "KG")).toBe(2.4);
    expect(roundOrderQty(0, "PIECE")).toBe(0);
  });

  it("orders nothing above the reorder point", () => {
    const s = suggestQty({ stock: 60, onOrder: 0, minStock: 24, optimalStock: 96, maxStock: 0, dailyUse: 2, leadTimeDays: 2, unit: "BOTTLE" });
    expect(s.reorderPoint).toBe(28);
    expect(s.qty).toBe(0);
  });

  it("fills up to the optimal stock or the use until the next order", () => {
    // Below the reorder point: up to optimal 96.
    expect(
      suggestQty({ stock: 10, onOrder: 0, minStock: 24, optimalStock: 96, maxStock: 0, dailyUse: 2, leadTimeDays: 2, unit: "BOTTLE" }).qty
    ).toBe(86);
    // High use: min + use over delivery + 7 days = 24 + 10 * 9 = 114 beats optimal.
    expect(
      suggestQty({ stock: 10, onOrder: 0, minStock: 24, optimalStock: 96, maxStock: 0, dailyUse: 10, leadTimeDays: 2, unit: "BOTTLE" }).qty
    ).toBe(104);
  });

  it("counts open orders and stops at the max stock", () => {
    expect(
      suggestQty({ stock: 10, onOrder: 80, minStock: 24, optimalStock: 96, maxStock: 0, dailyUse: 2, leadTimeDays: 2, unit: "BOTTLE" }).qty
    ).toBe(0);
    expect(
      suggestQty({ stock: 10, onOrder: 0, minStock: 24, optimalStock: 96, maxStock: 50, dailyUse: 2, leadTimeDays: 2, unit: "BOTTLE" }).qty
    ).toBe(40);
  });

  it("ignores articles without min, optimal or use", () => {
    expect(
      suggestQty({ stock: 0, onOrder: 0, minStock: 0, optimalStock: 0, maxStock: 0, dailyUse: 0, leadTimeDays: 2, unit: "PIECE" }).qty
    ).toBe(0);
  });
});
