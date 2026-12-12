/** Build public hotel-scoped paths: /bern/de/dashboard */
export function hotelAppPath(
  hotelSlug: string,
  locale: string,
  path: string = "/dashboard"
): string {
  const clean = path.startsWith("/") ? path : `/${path}`;
  return `/${hotelSlug}/${locale}${clean}`;
}

/** Group / auth paths stay locale-first: /de/group/dashboard */
export function localeAppPath(locale: string, path: string): string {
  const clean = path.startsWith("/") ? path : `/${path}`;
  return `/${locale}${clean}`;
}

export function slugifyHotelName(input: string): string {
  return input
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48) || "hotel";
}

export const RESERVED_PATH_SEGMENTS = new Set([
  "api",
  "_next",
  "de",
  "en",
  "login",
  "group",
  "favicon.ico",
]);

/**
 * Request header with the hotel of the page a request comes from. The
 * middleware sets it for pages, the browser adds it to /api calls. For group
 * accounts it decides the hotel, so every tab can show a different hotel.
 */
export const HOTEL_SLUG_HEADER = "x-hotel-slug";

/** "bern" for /bern/de/warehouse; null for /de/group/dashboard or /login. */
export function hotelSlugFromBrowserPath(pathname: string): string | null {
  const parts = pathname.split("/").filter(Boolean);
  const first = parts[0]?.toLowerCase();
  const second = parts[1]?.toLowerCase();
  if (!first || !second || RESERVED_PATH_SEGMENTS.has(first)) return null;
  if (second !== "de" && second !== "en") return null;
  return first;
}

/**
 * The area of a page, to open the same area in another hotel:
 * /bern/de/inventory/abc → /inventory, /bern/de/count/abc → /inventory.
 * Details belong to their hotel, so the area's list is the target.
 */
export function areaFromBrowserPath(pathname: string): string {
  const parts = pathname.split("/").filter(Boolean);
  const rest = hotelSlugFromBrowserPath(pathname) ? parts.slice(2) : parts.slice(1);
  const first = rest[0]?.toLowerCase();
  if (!first || first === "group") return "/dashboard";
  if (first === "count") return "/inventory";
  return `/${first}`;
}
