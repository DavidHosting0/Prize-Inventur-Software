import {
  addDays,
  endOfDay,
  endOfISOWeek,
  endOfMonth,
  endOfQuarter,
  endOfYear,
  getISOWeek,
  getISOWeekYear,
  getQuarter,
  startOfISOWeek,
  startOfMonth,
  startOfQuarter,
  startOfYear,
  subDays,
} from "date-fns";
import type { InventoryFrequencyCode } from "@prize/types";

export type InventoryPeriod = {
  /** "2026-W50", "2026-12", "2026-Q4" or "2026". */
  key: string;
  start: Date;
  end: Date;
  /** The count must be closed by then (period end + grace days). */
  dueAt: Date;
};

const pad = (n: number) => String(n).padStart(2, "0");

/** The schedule period that contains `date`. */
export function periodFor(
  frequency: InventoryFrequencyCode,
  date: Date,
  graceDays: number
): InventoryPeriod {
  let start: Date;
  let end: Date;
  let key: string;
  switch (frequency) {
    case "WEEKLY":
      start = startOfISOWeek(date);
      end = endOfISOWeek(date);
      key = `${getISOWeekYear(date)}-W${pad(getISOWeek(date))}`;
      break;
    case "MONTHLY":
      start = startOfMonth(date);
      end = endOfMonth(date);
      key = `${date.getFullYear()}-${pad(date.getMonth() + 1)}`;
      break;
    case "QUARTERLY":
      start = startOfQuarter(date);
      end = endOfQuarter(date);
      key = `${date.getFullYear()}-Q${getQuarter(date)}`;
      break;
    case "YEARLY":
      start = startOfYear(date);
      end = endOfYear(date);
      key = String(date.getFullYear());
      break;
  }
  return {
    key,
    start,
    end,
    dueAt: endOfDay(addDays(end, Math.max(0, graceDays))),
  };
}

/** The period before the one that contains `date`. */
export function previousPeriod(
  frequency: InventoryFrequencyCode,
  date: Date,
  graceDays: number
): InventoryPeriod {
  const current = periodFor(frequency, date, graceDays);
  return periodFor(frequency, subDays(current.start, 1), graceDays);
}

/** Current and previous period: the two a hotel can still count for. */
export function openPeriods(
  frequency: InventoryFrequencyCode,
  date: Date,
  graceDays: number
): { current: InventoryPeriod; previous: InventoryPeriod } {
  return {
    current: periodFor(frequency, date, graceDays),
    previous: previousPeriod(frequency, date, graceDays),
  };
}

export type PeriodStatus =
  | "CLOSED"
  | "REVIEW"
  | "IN_PROGRESS"
  | "DUE"
  | "OVERDUE"
  | "UPCOMING";

/**
 * Status of one hotel in one period. `countStatus` is the status of the
 * newest count for that period that was not cancelled (null if none).
 */
export function periodStatus(
  period: InventoryPeriod,
  countStatus: string | null,
  now: Date
): PeriodStatus {
  if (countStatus === "CLOSED") return "CLOSED";
  if (now > period.dueAt) return "OVERDUE";
  if (countStatus === "REVIEW") return "REVIEW";
  if (countStatus === "IN_PROGRESS" || countStatus === "DRAFT") {
    return "IN_PROGRESS";
  }
  // Counting for a period starts in its last days or in the grace days.
  return now >= subDays(period.end, 7) ? "DUE" : "UPCOMING";
}
