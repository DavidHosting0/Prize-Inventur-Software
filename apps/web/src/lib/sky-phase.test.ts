import { describe, expect, it } from "vitest";
import { dayOfYear, phaseFor, sunTimes } from "./sky-phase";

const hm = (m: number) => `${Math.floor(m / 60)}:${String(Math.round(m % 60)).padStart(2, "0")}`;

describe("sunTimes", () => {
  it("puts the December sun in Bern around 8:10 to 16:40", () => {
    const { sunrise, sunset } = sunTimes(dayOfYear(2026, 11, 13), 60);
    expect(Math.abs(sunrise - (8 * 60 + 10))).toBeLessThan(8);
    expect(Math.abs(sunset - (16 * 60 + 38))).toBeLessThan(8);
  });

  it("puts the June sun in Bern around 5:35 to 21:28 (summer time)", () => {
    const { sunrise, sunset } = sunTimes(dayOfYear(2026, 5, 21), 120);
    expect(Math.abs(sunrise - (5 * 60 + 35))).toBeLessThan(8);
    expect(Math.abs(sunset - (21 * 60 + 28))).toBeLessThan(8);
  });
});

describe("phaseFor", () => {
  const dec = sunTimes(dayOfYear(2026, 11, 13), 60);
  const at = (h: number, m: number) => phaseFor(h * 60 + m, dec.sunrise, dec.sunset);

  it("walks through a winter day in order", () => {
    expect(at(2, 10)).toBe("night");
    expect(at(8, 10)).toBe("dawn");
    expect(at(10, 20)).toBe("morning");
    expect(at(12, 30)).toBe("noon");
    expect(at(14, 45)).toBe("afternoon");
    expect(at(16, 40)).toBe("sunset");
    expect(at(19, 24)).toBe("evening");
    expect(at(23, 30)).toBe("night");
  });

  it("keeps the long summer afternoon and a late sunset", () => {
    const jun = sunTimes(dayOfYear(2026, 5, 21), 120);
    const p = (h: number, m: number) => phaseFor(h * 60 + m, jun.sunrise, jun.sunset);
    expect(p(5, 0)).toBe("dawn");
    expect(p(7, 0)).toBe("morning");
    expect(p(18, 0)).toBe("afternoon");
    expect(p(21, 15)).toBe("sunset");
    expect(p(22, 30)).toBe("evening");
    expect(hm(jun.sunset)).toMatch(/^21:/);
  });
});
