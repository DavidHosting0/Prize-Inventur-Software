/** Calm, distinct colours for hotel badges; the same hotel always gets the same one. */
const HOTEL_COLORS = ["#3e63b5", "#2f7d6d", "#8a5a2b", "#6b4fa0", "#a2445e", "#3f7a99", "#6f6a2c", "#4b5b78"];

export function hotelColor(key: string): string {
  let h = 0;
  for (let i = 0; i < key.length; i++) h = (h * 31 + key.charCodeAt(i)) >>> 0;
  return HOTEL_COLORS[h % HOTEL_COLORS.length]!;
}

/** Two letters for a hotel: "Prize Bern" → "BE", "Hotel Zürich Nord" → "ZN". */
export function hotelInitials(name: string): string {
  const words = name
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .split(/\s+/)
    .filter(Boolean)
    .filter((w, i, all) => !(all.length > 1 && i === 0 && /^(prize|hotel)$/i.test(w)));
  if (words.length === 0) return "?";
  if (words.length === 1) return words[0]!.slice(0, 2).toUpperCase();
  return (words[0]![0]! + words[1]![0]!).toUpperCase();
}

/** Initials of a person: "Admin Bern" → "AB". */
export function personInitials(name: string | null | undefined): string {
  const words = (name ?? "").trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return "?";
  if (words.length === 1) return words[0]!.slice(0, 2).toUpperCase();
  return (words[0]![0]! + words[words.length - 1]![0]!).toUpperCase();
}
