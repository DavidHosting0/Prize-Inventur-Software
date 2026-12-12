import { describe, expect, it } from "vitest";
import { Prisma } from "@prisma/client";
import { movingAveragePrice } from "./costing";
import {
  convertUnit,
  isRecipeUnitCompatible,
  recipeLineCost,
  recipeQtyToStockUnits,
  stockUnitsValue,
  stockValueSql,
} from "./liquid-stock";
import { stockValue } from "./liquid-stock-format";
import { isBlindCounter, maskCountItem } from "./inventory";
import { DEFAULT_INVENTORY_SETTINGS } from "@prize/types";

const cola = {
  trackLiquid: true,
  bottleContentMl: new Prisma.Decimal(330),
  purchasePrice: new Prisma.Decimal(0.85),
  unit: "ML" as const,
};

const flour = {
  trackLiquid: false,
  bottleContentMl: null,
  purchasePrice: new Prisma.Decimal(2),
  unit: "KG" as const,
};

const lime = {
  trackLiquid: false,
  bottleContentMl: null,
  purchasePrice: new Prisma.Decimal(0.4),
  unit: "PIECE" as const,
};

describe("stock value", () => {
  it("values liquid stock per bottle, not per ml", () => {
    // 3300 ml = 10 bottles at 0.85
    expect(Number(stockUnitsValue(cola, 3300))).toBeCloseTo(8.5, 6);
    expect(stockValue(3300, { ...cola, purchasePrice: "0.85", bottleContentMl: "330" })).toBeCloseTo(8.5, 6);
  });

  it("values other products as quantity × price", () => {
    expect(Number(stockUnitsValue(flour, 12.5))).toBe(25);
    expect(stockValue(12.5, { trackLiquid: false, purchasePrice: "2" })).toBe(25);
  });

  it("builds the same rule for SQL", () => {
    const sql = stockValueSql("sl.quantity", "p");
    expect(sql).toContain(`p."trackLiquid"`);
    expect(sql).toContain(`sl.quantity / p."bottleContentMl"`);
    expect(sql).toContain(`* p."purchasePrice"`);
  });
});

describe("recipe units", () => {
  it("converts grams on a kg product", () => {
    // 200 g on a KG product is 0.2 kg, not 200 kg
    expect(Number(recipeQtyToStockUnits(flour, 200, "G"))).toBe(0.2);
    expect(recipeLineCost(flour, 200, "G")).toBeCloseTo(0.4, 6);
  });

  it("converts litres and millilitres", () => {
    expect(Number(convertUnit(0.5, "LITER", "ML"))).toBe(500);
    expect(Number(convertUnit(250, "ML", "LITER"))).toBe(0.25);
    expect(Number(convertUnit(2, "PIECE", "BOTTLE"))).toBe(2);
  });

  it("refuses units of another family", () => {
    expect(convertUnit(1, "G", "PIECE")).toBeNull();
    expect(convertUnit(1, "CARTON", "PIECE")).toBeNull();
    expect(isRecipeUnitCompatible(flour, "PIECE")).toBe(false);
    expect(isRecipeUnitCompatible(flour, "G")).toBe(true);
    expect(isRecipeUnitCompatible(cola, "G")).toBe(false);
    expect(isRecipeUnitCompatible(lime, "BOTTLE")).toBe(true);
  });

  it("books one piece of a liquid as one bottle", () => {
    expect(Number(recipeQtyToStockUnits(cola, 1, "PIECE"))).toBe(330);
    expect(Number(recipeQtyToStockUnits(cola, 1, "BOTTLE"))).toBe(330);
    expect(Number(recipeQtyToStockUnits(cola, 40, "ML"))).toBe(40);
    expect(recipeLineCost(cola, 1, "PIECE")).toBeCloseTo(0.85, 6);
  });

  it("keeps old incompatible lines bookable as entered", () => {
    expect(Number(recipeQtyToStockUnits(flour, 3, "PIECE"))).toBe(3);
  });
});

describe("moving average purchase price", () => {
  it("averages old stock and the receipt", () => {
    // 10 kg at 2.00 + 10 kg at 3.00 → 2.50
    const price = movingAveragePrice({
      product: flour,
      stockBefore: 10,
      receivedQty: 10,
      oldPrice: 2,
      receiptPrice: 3,
    });
    expect(Number(price)).toBe(2.5);
  });

  it("converts liquid stock from ml to bottles", () => {
    // 3300 ml = 10 bottles at 0.80 + 10 bottles at 1.00 → 0.90
    const price = movingAveragePrice({
      product: cola,
      stockBefore: 3300,
      receivedQty: 10,
      oldPrice: 0.8,
      receiptPrice: 1,
    });
    expect(Number(price)).toBe(0.9);
  });

  it("keeps the price when a receipt has no price", () => {
    const price = movingAveragePrice({
      product: flour,
      stockBefore: 10,
      receivedQty: 5,
      oldPrice: 2,
      receiptPrice: 0,
    });
    expect(Number(price)).toBe(2);
  });

  it("takes the receipt price when there is no stock or no price", () => {
    expect(
      Number(
        movingAveragePrice({
          product: flour,
          stockBefore: 0,
          receivedQty: 5,
          oldPrice: 2,
          receiptPrice: 3,
        })
      )
    ).toBe(3);
    expect(
      Number(
        movingAveragePrice({
          product: flour,
          stockBefore: 10,
          receivedQty: 5,
          oldPrice: 0,
          receiptPrice: 3,
        })
      )
    ).toBe(3);
  });
});

describe("blind count", () => {
  const counter = { roleCode: "STAFF", permissions: ["inventory.edit"] };
  const manager = {
    roleCode: "STAFF",
    permissions: ["inventory.edit", "inventory.close"],
  };
  const admin = { roleCode: "ADMIN", permissions: [] };
  const on = { ...DEFAULT_INVENTORY_SETTINGS, blindCount: true };
  const off = { ...DEFAULT_INVENTORY_SETTINGS, blindCount: false };

  it("hides book quantities from counters while the count is open", () => {
    expect(isBlindCounter(counter as never, on, "IN_PROGRESS")).toBe(true);
    expect(isBlindCounter(counter as never, on, "REVIEW")).toBe(true);
  });

  it("shows them to people who may close, to admins and after closing", () => {
    expect(isBlindCounter(manager as never, on, "IN_PROGRESS")).toBe(false);
    expect(isBlindCounter(admin as never, on, "IN_PROGRESS")).toBe(false);
    expect(isBlindCounter(counter as never, on, "CLOSED")).toBe(false);
    expect(isBlindCounter(counter as never, off, "IN_PROGRESS")).toBe(false);
  });

  it("masks book quantity and variance of a line", () => {
    const masked = maskCountItem({
      id: "x",
      countedQty: 5,
      systemQty: 7,
      difference: -2,
      valueDiff: -0.8,
    });
    expect(masked).toEqual({
      id: "x",
      countedQty: 5,
      systemQty: null,
      difference: null,
      valueDiff: null,
    });
  });
});
