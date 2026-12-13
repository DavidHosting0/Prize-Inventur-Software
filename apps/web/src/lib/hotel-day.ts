/** Midnight of today in a time zone, as an instant (an hour off on the night the clocks change). */
export function startOfDayIn(timeZone: string, now = new Date()): Date {
  let parts: Intl.DateTimeFormatPart[];
  try {
    parts = new Intl.DateTimeFormat("en-CA", {
      timeZone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      hourCycle: "h23",
    }).formatToParts(now);
  } catch {
    return timeZone === "Europe/Zurich" ? new Date(now.getFullYear(), now.getMonth(), now.getDate()) : startOfDayIn("Europe/Zurich", now);
  }
  const n = (type: string) => Number(parts.find((p) => p.type === type)?.value ?? 0);
  const wall = Date.UTC(n("year"), n("month") - 1, n("day"), n("hour"), n("minute"), n("second"));
  const offset = Math.round((wall - now.getTime()) / 60_000) * 60_000;
  return new Date(Date.UTC(n("year"), n("month") - 1, n("day")) - offset);
}
