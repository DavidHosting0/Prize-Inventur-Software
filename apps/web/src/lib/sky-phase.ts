/**
 * Time of day for the till's sky tile: night, sunrise, morning, noon,
 * afternoon, sunset and evening. Sunrise and sunset follow the season
 * (computed for Switzerland), so "sunrise" is at 8 in December and at 5:30 in June.
 */

export type SkyPhase = "night" | "dawn" | "morning" | "noon" | "afternoon" | "sunset" | "evening";

export const SKY_PHASES: SkyPhase[] = ["night", "dawn", "morning", "noon", "afternoon", "sunset", "evening"];

/** Bern; Zurich is close enough that the sky looks the same. */
const SWISS = { lat: 46.95, lon: 7.45 };

const rad = (deg: number) => (deg * Math.PI) / 180;

function dayOfYear(year: number, month: number, day: number): number {
  return Math.round((Date.UTC(year, month, day) - Date.UTC(year, 0, 0)) / 86_400_000);
}

/**
 * Sunrise and sunset in minutes after local midnight (NOAA approximation,
 * about a minute off). utcOffset is the local offset from UTC in minutes
 * (+60 for Swiss winter time, +120 in summer).
 */
export function sunTimes(day: number, utcOffset: number, place = SWISS): { sunrise: number; sunset: number } {
  const g = ((2 * Math.PI) / 365) * (day - 1);
  const eqTime =
    229.18 *
    (0.000075 + 0.001868 * Math.cos(g) - 0.032077 * Math.sin(g) - 0.014615 * Math.cos(2 * g) - 0.040849 * Math.sin(2 * g));
  const decl =
    0.006918 -
    0.399912 * Math.cos(g) +
    0.070257 * Math.sin(g) -
    0.006758 * Math.cos(2 * g) +
    0.000907 * Math.sin(2 * g) -
    0.002697 * Math.cos(3 * g) +
    0.00148 * Math.sin(3 * g);
  const lat = rad(place.lat);
  const cosHa = Math.cos(rad(90.833)) / (Math.cos(lat) * Math.cos(decl)) - Math.tan(lat) * Math.tan(decl);
  const ha = (Math.acos(Math.min(1, Math.max(-1, cosHa))) * 180) / Math.PI;
  return {
    sunrise: 720 - 4 * (place.lon + ha) - eqTime + utcOffset,
    sunset: 720 - 4 * (place.lon - ha) - eqTime + utcOffset,
  };
}

/** The phase for a minute of the day, given that day's sunrise and sunset. */
export function phaseFor(minute: number, sunrise: number, sunset: number): SkyPhase {
  if (minute < sunrise - 45) return "night";
  if (minute < sunrise + 60) return "dawn";
  if (minute < 11 * 60 + 30) return "morning";
  if (minute < 13 * 60 + 30) return "noon";
  if (minute < sunset - 60) return "afternoon";
  if (minute < sunset + 30) return "sunset";
  if (minute < 23 * 60) return "evening";
  return "night";
}

/** The phase for a moment on this device's clock. */
export function skyPhase(now: Date): SkyPhase {
  const { sunrise, sunset } = sunTimes(
    dayOfYear(now.getFullYear(), now.getMonth(), now.getDate()),
    -now.getTimezoneOffset()
  );
  return phaseFor(now.getHours() * 60 + now.getMinutes(), sunrise, sunset);
}

export { dayOfYear };
