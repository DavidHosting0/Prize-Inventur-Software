import AsyncStorage from "@react-native-async-storage/async-storage";
import { apiFetch, ApiRequestError } from "./api";

/**
 * Offline counting: counts are cached on the device, every entry goes into a
 * queue first and is sent when the server can be reached. Each entry has a
 * clientId, so sending a batch twice never books twice.
 */

const QUEUE_KEY = "prize.inventory.queue";
const COUNTS_KEY = "prize.inventory.counts";
const countKey = (id: string) => `prize.inventory.count.${id}`;
const zoneKey = (hotelId: string) => `prize.inventory.zone.${hotelId}`;

export type OpenCount = {
  id: string;
  name: string;
  status: string;
  type?: string;
  progress?: { itemCount: number; countedCount: number };
};

export type CountArticle = {
  productId: string;
  itemId: string;
  name: string;
  sku: string;
  ean: string | null;
  barcode: string | null;
  /** All scannable codes, including codes learned during counts. */
  codes: string[];
  unit: string;
  trackLiquid: boolean;
  bottleContentMl: number | null;
  round: number;
  recountRequired: boolean;
};

export type CountZone = { id: string; name: string };

export type ServerEntry = {
  itemId: string;
  /** Who counted: each person keeps their own entry per zone. */
  userId: string;
  zoneId: string | null;
  round: number;
  quantity: number;
};

export type CachedCount = {
  id: string;
  name: string;
  status: string;
  articles: CountArticle[];
  zones: CountZone[];
  entries: ServerEntry[];
  loadedAt: string;
};

export type QueuedEntry = {
  clientId: string;
  countId: string;
  productId: string;
  zoneId: string | null;
  /** Purchase units: bottles for liquids. */
  quantity: number;
  countedAt: string;
  /** Set when the server refused the entry (it will not be retried). */
  error?: string;
};

let counter = 0;
export function newClientId(): string {
  counter = (counter + 1) % 1_000_000;
  return `m-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}-${counter.toString(36)}`;
}

async function readJson<T>(key: string, fallback: T): Promise<T> {
  const raw = await AsyncStorage.getItem(key);
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

/** Network failures (no server) are retried; HTTP errors are not. */
function isOffline(e: unknown) {
  return !(e instanceof ApiRequestError);
}

// ---------------------------------------------------------------------------
// Counts
// ---------------------------------------------------------------------------

export async function loadOpenCounts(): Promise<{ counts: OpenCount[]; offline: boolean }> {
  try {
    const data = await apiFetch<{ items: OpenCount[] }>("/api/v1/inventory-counts");
    const counts = data.items.filter((c) => c.status === "IN_PROGRESS" || c.status === "DRAFT");
    await AsyncStorage.setItem(COUNTS_KEY, JSON.stringify(counts));
    return { counts, offline: false };
  } catch (e) {
    if (!isOffline(e)) throw e;
    return { counts: await readJson<OpenCount[]>(COUNTS_KEY, []), offline: true };
  }
}

type CountDetail = {
  id: string;
  name: string;
  status: string;
  zones: CountZone[];
  items: {
    id: string;
    productId: string;
    round: number;
    recountRequired: boolean;
    codes?: { code: string; packQty: number }[];
    product: {
      name: string;
      sku: string;
      ean: string | null;
      barcode: string | null;
      unit: string;
      trackLiquid: boolean;
      bottleContentMl: string | number | null;
    };
  }[];
  entries: {
    itemId: string;
    userId: string;
    zoneId: string | null;
    round: number;
    quantity: string | number;
  }[];
};

/** Load a count from the server and keep it on the device; offline use the copy. */
export async function loadCount(id: string): Promise<{ count: CachedCount | null; offline: boolean }> {
  try {
    const d = await apiFetch<CountDetail>(`/api/v1/inventory-counts/${id}`);
    const cached: CachedCount = {
      id: d.id,
      name: d.name,
      status: d.status,
      zones: d.zones ?? [],
      articles: d.items.map((i) => ({
        productId: i.productId,
        itemId: i.id,
        name: i.product.name,
        sku: i.product.sku,
        ean: i.product.ean,
        barcode: i.product.barcode,
        codes: (i.codes ?? []).filter((c) => c.packQty === 1).map((c) => c.code),
        unit: i.product.unit,
        trackLiquid: Boolean(i.product.trackLiquid),
        bottleContentMl:
          i.product.bottleContentMl == null ? null : Number(i.product.bottleContentMl),
        round: i.round ?? 1,
        recountRequired: Boolean(i.recountRequired),
      })),
      entries: (d.entries ?? []).map((e) => ({
        itemId: e.itemId,
        userId: e.userId,
        zoneId: e.zoneId,
        round: e.round,
        quantity: Number(e.quantity),
      })),
      loadedAt: new Date().toISOString(),
    };
    await AsyncStorage.setItem(countKey(id), JSON.stringify(cached));
    return { count: cached, offline: false };
  } catch (e) {
    if (!isOffline(e)) throw e;
    return { count: await readJson<CachedCount | null>(countKey(id), null), offline: true };
  }
}

/** Stock units (ml for liquids) → what is counted (bottles). */
export function toCountUnits(article: CountArticle, qty: number): number {
  if (article.trackLiquid && article.bottleContentMl && article.bottleContentMl > 0) {
    return Number((qty / article.bottleContentMl).toFixed(3));
  }
  return qty;
}

// ---------------------------------------------------------------------------
// Zone of this device
// ---------------------------------------------------------------------------

export async function getDeviceZone(hotelId: string): Promise<string | null> {
  return AsyncStorage.getItem(zoneKey(hotelId));
}

export async function setDeviceZone(hotelId: string, zoneId: string | null) {
  if (zoneId) await AsyncStorage.setItem(zoneKey(hotelId), zoneId);
  else await AsyncStorage.removeItem(zoneKey(hotelId));
}

// ---------------------------------------------------------------------------
// Queue
// ---------------------------------------------------------------------------

export async function readQueue(): Promise<QueuedEntry[]> {
  return readJson<QueuedEntry[]>(QUEUE_KEY, []);
}

async function writeQueue(queue: QueuedEntry[]) {
  await AsyncStorage.setItem(QUEUE_KEY, JSON.stringify(queue));
}

let writing: Promise<unknown> = Promise.resolve();
/** Serialize queue updates: a save and a sync can run at the same time. */
function withQueue<T>(fn: (queue: QueuedEntry[]) => Promise<{ queue: QueuedEntry[]; result: T }>): Promise<T> {
  const run = writing.then(async () => {
    const { queue, result } = await fn(await readQueue());
    await writeQueue(queue);
    return result;
  });
  writing = run.catch(() => undefined);
  return run;
}

export function enqueueEntry(entry: Omit<QueuedEntry, "clientId" | "countedAt">): Promise<QueuedEntry> {
  const full: QueuedEntry = {
    ...entry,
    clientId: newClientId(),
    countedAt: new Date().toISOString(),
  };
  return withQueue(async (queue) => ({ queue: [...queue, full], result: full }));
}

export function discardFailed(countId?: string): Promise<number> {
  return withQueue(async (queue) => {
    const keep = queue.filter((e) => !e.error || (countId && e.countId !== countId));
    return { queue: keep, result: queue.length - keep.length };
  });
}

export type SyncResult = { sent: number; failed: number; offline: boolean; pending: number };

/** Send everything that is waiting. Entries the server refused are marked, not retried. */
export async function syncQueue(): Promise<SyncResult> {
  const snapshot = (await readQueue()).filter((e) => !e.error);
  const byCount = new Map<string, QueuedEntry[]>();
  for (const e of snapshot) {
    const list = byCount.get(e.countId) ?? [];
    list.push(e);
    byCount.set(e.countId, list);
  }

  const done = new Set<string>();
  const refused = new Map<string, string>();
  let offline = false;

  for (const [countId, list] of byCount) {
    for (let i = 0; i < list.length; i += 200) {
      const batch = list.slice(i, i + 200);
      try {
        const res = await apiFetch<{
          results: { clientId: string; status: string; error?: string }[];
        }>(`/api/v1/inventory-counts/${countId}/entries`, {
          method: "POST",
          body: JSON.stringify({
            entries: batch.map((e) => ({
              clientId: e.clientId,
              productId: e.productId,
              zoneId: e.zoneId,
              quantity: e.quantity,
              countedAt: e.countedAt,
            })),
          }),
        });
        for (const r of res.results) {
          if (r.status === "error") refused.set(r.clientId, r.error ?? "ERROR");
          else done.add(r.clientId);
        }
      } catch (e) {
        if (isOffline(e)) {
          offline = true;
          break;
        }
        // The whole batch was refused (count closed, no permission …).
        const message = e instanceof Error ? e.message : "ERROR";
        for (const entry of batch) refused.set(entry.clientId, message);
      }
    }
    if (offline) break;
  }

  return withQueue(async (queue) => {
    const next = queue
      .filter((e) => !done.has(e.clientId))
      .map((e) => (refused.has(e.clientId) ? { ...e, error: refused.get(e.clientId) } : e));
    return {
      queue: next,
      result: {
        sent: done.size,
        failed: next.filter((e) => e.error).length,
        offline,
        pending: next.filter((e) => !e.error).length,
      },
    };
  });
}
