import { prisma } from "./db";
import { mlToBottles } from "./liquid-stock";
import { isBlindCounter } from "./inventory";
import { getHotelInventorySettings } from "./inventory-settings";
import {
  countCodesByProduct,
  hasScanCode,
  listLearnedBarcodes,
} from "./inventory-barcodes";
import type { SessionUser } from "./rbac";

/** Someone who saved an entry in the last two minutes counts as active. */
export const ACTIVE_WINDOW_MS = 2 * 60 * 1000;
const FEED_SIZE = 30;
const OPEN_LIST_SIZE = 80;

type LiquidFields = {
  trackLiquid: boolean;
  bottleContentMl: unknown;
  unit: string;
};

/** A stock quantity as people count it: bottles for liquids. */
function displayQty(product: LiquidFields, qty: unknown): number {
  const n = Number(qty ?? 0);
  if (product.trackLiquid) {
    const bottles = mlToBottles(
      product as Parameters<typeof mlToBottles>[0],
      n
    );
    if (bottles != null) return bottles;
  }
  return Number(n.toFixed(3));
}

function displayUnit(product: LiquidFields) {
  return product.trackLiquid && Number(product.bottleContentMl ?? 0) > 0
    ? "BOTTLE"
    : product.unit;
}

/**
 * Everything the supervisor's screen shows while a count runs: progress per
 * zone, person and category, the newest entries, articles counted twice in
 * the same zone, what is still open and the codes learned so far.
 */
export async function loadCountLive(user: SessionUser, countId: string) {
  const hotelId = user.hotelId;
  if (!hotelId) throw new Error("HOTEL_REQUIRED");

  const count = await prisma.inventoryCount.findFirst({
    where: { id: countId, hotelId },
    include: {
      items: {
        include: {
          product: {
            select: {
              id: true,
              name: true,
              sku: true,
              barcode: true,
              ean: true,
              unit: true,
              trackLiquid: true,
              bottleContentMl: true,
              category: { select: { id: true, name: true } },
            },
          },
        },
      },
      entries: {
        include: {
          zone: { select: { id: true, name: true } },
          user: { select: { id: true, name: true } },
        },
        orderBy: { countedAt: "desc" },
      },
      warehouse: { select: { name: true } },
    },
  });
  if (!count) return null;

  const settings = await getHotelInventorySettings(hotelId);
  const blind = isBlindCounter(user, settings, count.status);
  const [codes, learned] = await Promise.all([
    countCodesByProduct(
      hotelId,
      count.items.map((i) => i.product)
    ),
    listLearnedBarcodes(hotelId, count.id),
  ]);

  const itemById = new Map(count.items.map((i) => [i.id, i]));
  // Only entries of each line's current round count.
  const current = count.entries.filter(
    (e) => itemById.get(e.itemId)?.round === e.round
  );
  const now = Date.now();

  // People
  const people = new Map<
    string,
    {
      id: string;
      name: string;
      items: Set<string>;
      entries: number;
      zones: Set<string>;
      lastAt: Date;
    }
  >();
  for (const e of current) {
    const p =
      people.get(e.userId) ??
      {
        id: e.userId,
        name: e.user.name,
        items: new Set<string>(),
        entries: 0,
        zones: new Set<string>(),
        lastAt: e.countedAt,
      };
    p.items.add(e.itemId);
    p.entries += 1;
    p.zones.add(e.zone?.name ?? "");
    if (e.countedAt > p.lastAt) p.lastAt = e.countedAt;
    people.set(e.userId, p);
  }
  const counters = [...people.values()]
    .map((p) => ({
      id: p.id,
      name: p.name,
      articles: p.items.size,
      entries: p.entries,
      zones: [...p.zones].sort(),
      lastAt: p.lastAt,
      active: now - p.lastAt.getTime() < ACTIVE_WINDOW_MS,
    }))
    .sort((a, b) => b.lastAt.getTime() - a.lastAt.getTime());

  // Zones
  const zoneMap = new Map<
    string,
    { id: string | null; name: string | null; items: Set<string>; people: Map<string, string>; lastAt: Date | null }
  >();
  for (const e of current) {
    const key = e.zoneId ?? "";
    const z =
      zoneMap.get(key) ??
      {
        id: e.zoneId,
        name: e.zone?.name ?? null,
        items: new Set<string>(),
        people: new Map<string, string>(),
        lastAt: null as Date | null,
      };
    z.items.add(e.itemId);
    z.people.set(e.userId, e.user.name);
    if (!z.lastAt || e.countedAt > z.lastAt) z.lastAt = e.countedAt;
    zoneMap.set(key, z);
  }
  const zones = [...zoneMap.values()]
    .map((z) => ({
      id: z.id,
      name: z.name,
      articles: z.items.size,
      people: [...z.people].map(([id, name]) => ({ id, name })),
      lastAt: z.lastAt,
    }))
    .sort((a, b) => (a.name ?? "").localeCompare(b.name ?? ""));

  // Same article, same zone, more than one person: maybe counted twice.
  const groups = new Map<string, typeof current>();
  for (const e of current) {
    const key = `${e.itemId}|${e.zoneId ?? ""}`;
    groups.set(key, [...(groups.get(key) ?? []), e]);
  }
  const doubles = [...groups.values()]
    .filter((list) => new Set(list.map((e) => e.userId)).size > 1)
    .map((list) => {
      const first = list[0]!;
      const item = itemById.get(first.itemId)!;
      return {
        itemId: item.id,
        productName: item.product.name,
        zoneName: first.zone?.name ?? null,
        unit: displayUnit(item.product),
        entries: list.map((e) => ({
          id: e.id,
          userName: e.user.name,
          qty: displayQty(item.product, e.quantity),
          countedAt: e.countedAt,
        })),
      };
    });

  // Categories
  const categoryMap = new Map<
    string,
    { id: string; name: string; total: number; counted: number }
  >();
  for (const i of count.items) {
    const c =
      categoryMap.get(i.product.category.id) ??
      { id: i.product.category.id, name: i.product.category.name, total: 0, counted: 0 };
    c.total += 1;
    if (i.countedQty != null && !i.recountRequired) c.counted += 1;
    categoryMap.set(c.id, c);
  }
  const categories = [...categoryMap.values()].sort((a, b) =>
    a.name.localeCompare(b.name)
  );

  // Newest entries
  const feed = current.slice(0, FEED_SIZE).map((e) => {
    const item = itemById.get(e.itemId)!;
    return {
      id: e.id,
      itemId: e.itemId,
      productName: item.product.name,
      userName: e.user.name,
      zoneName: e.zone?.name ?? null,
      qty: displayQty(item.product, e.quantity),
      unit: displayUnit(item.product),
      countedAt: e.countedAt,
    };
  });

  const open = count.items
    .filter((i) => i.countedQty == null || i.recountRequired)
    .sort(
      (a, b) =>
        a.product.category.name.localeCompare(b.product.category.name) ||
        a.product.name.localeCompare(b.product.name)
    );

  const withCode = count.items.filter((i) =>
    hasScanCode(codes.get(i.productId), i.product.sku)
  ).length;
  const counted = count.items.filter(
    (i) => i.countedQty != null && !i.recountRequired
  ).length;
  const valueDiff = blind
    ? null
    : count.items.reduce((sum, i) => sum + Math.abs(Number(i.valueDiff ?? 0)), 0);

  return {
    id: count.id,
    name: count.name,
    status: count.status,
    type: count.type,
    warehouseName: count.warehouse?.name ?? null,
    startedAt: count.startedAt ?? count.createdAt,
    blind,
    totals: {
      items: count.items.length,
      counted,
      open: count.items.length - counted,
      recount: count.items.filter((i) => i.recountRequired).length,
      entries: current.length,
      withCode,
      activeCounters: counters.filter((c) => c.active).length,
      valueDiffAbs: valueDiff,
    },
    counters,
    zones,
    categories,
    feed,
    doubles,
    open: open.slice(0, OPEN_LIST_SIZE).map((i) => ({
      itemId: i.id,
      productName: i.product.name,
      sku: i.product.sku,
      categoryName: i.product.category.name,
      recount: i.recountRequired,
      hasCode: hasScanCode(codes.get(i.productId), i.product.sku),
    })),
    openTotal: open.length,
    learned,
    now: new Date(now),
  };
}
