/**
 * Counting phone: entries are kept on the device first and sent from there,
 * so a count in a cellar without reception is not lost. Each entry has its
 * own id; sending it twice never books twice.
 */
export type QueuedEntry = {
  clientId: string;
  productId: string;
  /** As counted: bottles for liquids, otherwise pieces. */
  quantity: number;
  zoneId: string | null;
  countedAt: string;
  failed?: string | null;
};

export type FlushResult = {
  sent: number;
  failed: number;
  offline: boolean;
  unauthorized: boolean;
};

const key = (countId: string) => `prize.count.queue.${countId}`;

export function loadQueue(countId: string): QueuedEntry[] {
  try {
    const raw = window.localStorage.getItem(key(countId));
    return raw ? (JSON.parse(raw) as QueuedEntry[]) : [];
  } catch {
    return [];
  }
}

export function saveQueue(countId: string, list: QueuedEntry[]) {
  try {
    if (list.length === 0) window.localStorage.removeItem(key(countId));
    else window.localStorage.setItem(key(countId), JSON.stringify(list));
  } catch {
    /* storage full or blocked: the entry is still sent right away */
  }
}

export function newClientId() {
  try {
    return crypto.randomUUID();
  } catch {
    return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;
  }
}

/** Send what is waiting. Failed entries stay visible until they are discarded. */
export async function flushQueue(countId: string): Promise<FlushResult> {
  const all = loadQueue(countId);
  const pending = all.filter((e) => !e.failed).slice(0, 200);
  if (pending.length === 0) {
    return { sent: 0, failed: all.length, offline: false, unauthorized: false };
  }
  let res: Response;
  try {
    res = await fetch(`/api/v1/inventory-counts/${countId}/entries`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        entries: pending.map((e) => ({
          clientId: e.clientId,
          productId: e.productId,
          quantity: e.quantity,
          zoneId: e.zoneId,
          countedAt: e.countedAt,
        })),
      }),
    });
  } catch {
    return { sent: 0, failed: 0, offline: true, unauthorized: false };
  }
  if (res.status === 401) {
    return { sent: 0, failed: 0, offline: false, unauthorized: true };
  }
  if (res.status >= 500) {
    return { sent: 0, failed: 0, offline: true, unauthorized: false };
  }
  const body = (await res.json().catch(() => ({}))) as {
    results?: { clientId: string; status: string; error?: string }[];
    error?: string;
  };
  const byId = new Map((body.results ?? []).map((r) => [r.clientId, r]));
  // Read again: entries may have been added while the request ran.
  const latest = loadQueue(countId);
  let sent = 0;
  let failed = 0;
  const rest: QueuedEntry[] = [];
  for (const e of latest) {
    const r = byId.get(e.clientId);
    const inBatch = pending.some((p) => p.clientId === e.clientId);
    if (!inBatch) {
      rest.push(e);
      if (e.failed) failed += 1;
      continue;
    }
    if (!res.ok) {
      rest.push({ ...e, failed: body.error ?? "ERROR" });
      failed += 1;
    } else if (r && r.status !== "error") {
      sent += 1;
    } else {
      rest.push({ ...e, failed: r?.error ?? "ERROR" });
      failed += 1;
    }
  }
  saveQueue(countId, rest);
  return { sent, failed, offline: false, unauthorized: false };
}
