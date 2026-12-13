import { describe, expect, it } from "vitest";
import { startOfDayIn } from "./hotel-day";

describe("startOfDayIn", () => {
  it("finds Swiss midnight in winter (UTC+1)", () => {
    const now = new Date("2026-12-13T19:24:00Z");
    expect(startOfDayIn("Europe/Zurich", now).toISOString()).toBe("2026-12-12T23:00:00.000Z");
  });

  it("finds Swiss midnight in summer (UTC+2)", () => {
    const now = new Date("2026-06-21T08:00:00Z");
    expect(startOfDayIn("Europe/Zurich", now).toISOString()).toBe("2026-06-20T22:00:00.000Z");
  });

  it("counts a sale just after local midnight as today", () => {
    const now = new Date("2026-12-12T23:30:00Z"); // 00:30 in Bern
    expect(startOfDayIn("Europe/Zurich", now).toISOString()).toBe("2026-12-12T23:00:00.000Z");
  });

  it("falls back to Swiss time for an unknown zone", () => {
    const now = new Date("2026-12-13T19:24:00Z");
    expect(startOfDayIn("Not/AZone", now).toISOString()).toBe("2026-12-12T23:00:00.000Z");
  });
});
