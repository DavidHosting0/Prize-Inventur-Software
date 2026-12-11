"use client";

import { useQuery } from "@tanstack/react-query";
import { useSession } from "next-auth/react";
import { useTranslations } from "next-intl";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  Barcode,
  Camera,
  CameraOff,
  Check,
  CloudOff,
  Loader2,
  MapPin,
  Search,
  Users,
  X,
  ScanLine,
} from "lucide-react";
import { cn } from "@prize/ui";
import { HotelLink } from "@/components/hotel-link";
import { CameraScanBox } from "@/components/barcode/camera-scan-box";
import { useHardwareScanner } from "@/components/barcode/use-hardware-scanner";
import { useInventoryZone } from "@/components/inventory-zone-select";
import {
  flushQueue,
  loadQueue,
  newClientId,
  saveQueue,
  type QueuedEntry,
} from "@/lib/count-queue";
import { mlToBottleInput } from "@/lib/liquid-stock-format";
import { normalizeBarcode } from "@/lib/barcode-normalize";
import {
  DEFAULT_INVENTORY_SETTINGS,
  type InventorySettingsJson,
} from "@prize/types";

type Code = { code: string; packQty: number; learned: boolean };

type Item = {
  id: string;
  productId: string;
  round: number;
  recountRequired: boolean;
  countedQty: string | number | null;
  systemQty: string | number | null;
  codes: Code[];
  hasCode: boolean;
  product: {
    id: string;
    name: string;
    sku: string;
    unit: string;
    trackLiquid: boolean;
    bottleContentMl: string | number | null;
  };
};

type Entry = {
  id: string;
  itemId: string;
  productId: string | null;
  zoneId: string | null;
  zoneName: string | null;
  userId: string;
  userName: string;
  round: number;
  quantity: string | number;
  countedAt: string;
};

type CountData = {
  id: string;
  name: string;
  status: string;
  items: Item[];
  entries: Entry[];
  zones: { id: string; name: string }[];
  blind: boolean;
  inventorySettings: InventorySettingsJson;
  warehouse?: { name: string } | null;
};

/** The article on the sheet; it may not be on the list yet (partial counts). */
type SheetArticle = {
  productId: string;
  itemId: string | null;
  name: string;
  sku: string;
  trackLiquid: boolean;
  bottleContentMl: number | null;
  hasCode: boolean;
  /** Book quantity as counted (bottles for liquids); null in a blind count. */
  systemQty: number | null;
  packs: number[];
};

type Sheet =
  | { kind: "article"; article: SheetArticle; qty: number; base: number }
  | { kind: "unknown"; code: string };

const COUNTING = ["IN_PROGRESS", "DRAFT"];
const RECENT_MS = 10 * 60 * 1000;

const round3 = (n: number) => Math.round(n * 1000) / 1000;

function codeVariants(code: string): string[] {
  const out = [code];
  if (/^\d{12}$/.test(code)) out.push(`0${code}`);
  if (/^\d{13}$/.test(code) && code.startsWith("0")) out.push(code.slice(1));
  return out;
}

function toDisplay(
  product: { trackLiquid: boolean; bottleContentMl: string | number | null },
  qty: string | number | null | undefined
): number {
  const n = Number(qty ?? 0);
  return product.trackLiquid ? mlToBottleInput(n, product.bottleContentMl) : n;
}

function fmt(n: number) {
  return Number(n.toFixed(3)).toString();
}

/** Digits only and long enough: a barcode typed or sent by a scanner. */
function looksLikeCode(text: string): boolean {
  return /^\d{6,14}$/.test(text);
}

export function CountMobileView({ countId }: { countId: string }) {
  const t = useTranslations("countMobile");
  const { data: session } = useSession();
  const me = session?.user?.id ?? null;
  const hotelKey = session?.user?.hotelId ?? null;
  const canCount =
    session?.user?.roleCode === "ADMIN" ||
    session?.user?.roleCode === "GROUP_ADMIN" ||
    (session?.user?.permissions ?? []).includes("inventory.edit");

  const { data: count, refetch, isError } = useQuery<CountData>({
    queryKey: ["count-mobile", countId],
    queryFn: async () => {
      const res = await fetch(`/api/v1/inventory-counts/${countId}`);
      if (!res.ok) throw new Error(String(res.status));
      return res.json();
    },
    // Others count at the same time: keep their progress visible.
    refetchInterval: 15000,
  });

  const settings = count?.inventorySettings ?? DEFAULT_INVENTORY_SETTINGS;
  const zones = useMemo(() => count?.zones ?? [], [count?.zones]);
  const [zoneId, setZoneId] = useInventoryZone(hotelKey, zones);
  const zoneName = zones.find((z) => z.id === zoneId)?.name ?? null;
  const [zonePicked, setZonePicked] = useState(false);
  const [pickingZone, setPickingZone] = useState(false);

  useEffect(() => {
    setZonePicked(
      window.sessionStorage.getItem(`prize.count.zonePicked.${countId}`) === "1"
    );
  }, [countId]);

  const pickZone = (id: string | null) => {
    setZoneId(id);
    setZonePicked(true);
    setPickingZone(false);
    window.sessionStorage.setItem(`prize.count.zonePicked.${countId}`, "1");
  };

  // ---------------------------------------------------------------- queue
  const [queue, setQueue] = useState<QueuedEntry[]>([]);
  const [offline, setOffline] = useState(false);
  const [loggedOut, setLoggedOut] = useState(false);
  const flushing = useRef(false);

  const flush = useCallback(async () => {
    if (flushing.current) return;
    flushing.current = true;
    try {
      const r = await flushQueue(countId);
      setOffline(r.offline);
      setLoggedOut(r.unauthorized);
      setQueue(loadQueue(countId));
      if (r.sent > 0) await refetch();
    } finally {
      flushing.current = false;
    }
  }, [countId, refetch]);

  useEffect(() => {
    setQueue(loadQueue(countId));
    void flush();
    const timer = window.setInterval(() => void flush(), 20000);
    const onOnline = () => void flush();
    window.addEventListener("online", onOnline);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener("online", onOnline);
    };
  }, [countId, flush]);

  const waiting = queue.filter((e) => !e.failed);
  const failed = queue.filter((e) => e.failed);

  const discardFailed = () => {
    const rest = loadQueue(countId).filter((e) => !e.failed);
    saveQueue(countId, rest);
    setQueue(rest);
  };

  // ---------------------------------------------------------------- data
  const items = useMemo(() => count?.items ?? [], [count?.items]);
  const itemById = useMemo(() => new Map(items.map((i) => [i.id, i])), [items]);
  const itemByProduct = useMemo(
    () => new Map(items.map((i) => [i.productId, i])),
    [items]
  );
  const roundEntries = useMemo(
    () =>
      (count?.entries ?? []).filter(
        (e) => itemById.get(e.itemId)?.round === e.round
      ),
    [count?.entries, itemById]
  );

  const codeIndex = useMemo(() => {
    const map = new Map<string, { item: Item; packQty: number }>();
    for (const item of items) {
      for (const c of item.codes ?? []) {
        for (const v of codeVariants(c.code)) {
          if (!map.has(v)) map.set(v, { item, packQty: c.packQty });
        }
      }
    }
    return map;
  }, [items]);

  /** What I counted of a product in my zone: my newest unsent entry, else the server's. */
  const ownQty = useCallback(
    (productId: string, item?: Item): number => {
      const local = [...queue]
        .reverse()
        .find(
          (e) =>
            !e.failed &&
            e.productId === productId &&
            (e.zoneId ?? null) === zoneId
        );
      if (local) return local.quantity;
      if (!item) return 0;
      const own = roundEntries.find(
        (e) =>
          e.itemId === item.id &&
          (e.zoneId ?? null) === zoneId &&
          e.userId === me
      );
      return own ? toDisplay(item.product, own.quantity) : 0;
    },
    [queue, zoneId, roundEntries, me]
  );

  const mineDone = useMemo(() => {
    const set = new Set<string>();
    for (const e of roundEntries) if (e.userId === me && e.productId) set.add(e.productId);
    for (const e of queue) if (!e.failed) set.add(e.productId);
    return set;
  }, [roundEntries, queue, me]);

  const isDone = useCallback(
    (item: Item) =>
      mineDone.has(item.productId) ||
      (item.countedQty != null && !item.recountRequired),
    [mineDone]
  );

  const doneCount = items.filter(isDone).length;
  const counting = count ? COUNTING.includes(count.status) : false;

  /** Who else is counting in each zone right now (entries of the last minutes). */
  const zonePeople = useMemo(() => {
    const now = Date.now();
    const map = new Map<string, Set<string>>();
    for (const e of count?.entries ?? []) {
      if (e.userId === me) continue;
      if (now - new Date(e.countedAt).getTime() > RECENT_MS) continue;
      const key = e.zoneId ?? "";
      const set = map.get(key) ?? new Set<string>();
      set.add(e.userName);
      map.set(key, set);
    }
    return map;
  }, [count?.entries, me]);

  // ---------------------------------------------------------------- feedback
  const [toast, setToast] = useState<{ text: string; tone: "ok" | "warn" } | null>(null);
  const [flash, setFlash] = useState(false);
  const toastTimer = useRef<number | null>(null);
  const say = useCallback((text: string, tone: "ok" | "warn" = "ok") => {
    setToast({ text, tone });
    if (toastTimer.current) window.clearTimeout(toastTimer.current);
    toastTimer.current = window.setTimeout(() => setToast(null), 2600);
    if (tone === "ok") {
      setFlash(true);
      window.setTimeout(() => setFlash(false), 220);
    }
  }, []);

  // ---------------------------------------------------------------- sheet
  const [sheet, setSheet] = useState<Sheet | null>(null);
  const [camera, setCamera] = useState(false);
  const [learning, setLearning] = useState<{ pack: boolean; packQty: number } | null>(null);
  const [query, setQuery] = useState("");
  const [tab, setTab] = useState<"open" | "mine" | "all">("open");

  const articleFromItem = useCallback(
    (item: Item): SheetArticle => ({
      productId: item.productId,
      itemId: item.id,
      name: item.product.name,
      sku: item.product.sku,
      trackLiquid: item.product.trackLiquid,
      bottleContentMl: Number(item.product.bottleContentMl ?? 0) || null,
      hasCode: item.hasCode,
      systemQty:
        count?.blind || item.systemQty == null
          ? null
          : toDisplay(item.product, item.systemQty),
      packs: [...new Set((item.codes ?? []).map((c) => c.packQty).filter((p) => p > 1))],
    }),
    [count?.blind]
  );

  const openArticle = useCallback(
    (article: SheetArticle, add = 0) => {
      const base = ownQty(article.productId, itemByProduct.get(article.productId));
      setLearning(null);
      setSheet({ kind: "article", article, base, qty: round3(base + add) });
    },
    [ownQty, itemByProduct]
  );

  const learn = useCallback(
    async (code: string, article: SheetArticle, packQty: number) => {
      try {
        const res = await fetch(`/api/v1/inventory-counts/${countId}/barcodes`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ code, productId: article.productId, packQty }),
        });
        const body = await res.json().catch(() => ({}));
        if (res.ok) {
          say(t("learned", { name: article.name }));
          void refetch();
          return true;
        }
        if (body.code === "BARCODE_TAKEN") {
          say(t("codeTaken", { name: body.productName ?? "?" }), "warn");
        } else if (body.code === "BARCODE_ALREADY_LINKED") {
          say(t("codeAlreadyLinked"), "warn");
        } else {
          say(t("learnFailed"), "warn");
        }
      } catch {
        say(t("learnOffline"), "warn");
      }
      return false;
    },
    [countId, refetch, say, t]
  );

  const onScan = useCallback(
    async (raw: string) => {
      const code = normalizeBarcode(raw);
      if (!code || !count) return;

      // Learning: the next scan is the code of the open article.
      if (learning && sheet?.kind === "article") {
        const hit = codeIndex.get(code);
        if (hit && hit.item.productId === sheet.article.productId) {
          say(t("codeAlreadyLinked"), "warn");
        } else if (hit) {
          say(t("codeTaken", { name: hit.item.product.name }), "warn");
        } else {
          const packQty = learning.pack ? learning.packQty : 1;
          const ok = await learn(code, sheet.article, packQty);
          if (ok) {
            setLearning(null);
            setSheet((s) =>
              s?.kind === "article"
                ? {
                    ...s,
                    article: {
                      ...s.article,
                      hasCode: true,
                      packs: packQty > 1 ? [...s.article.packs, packQty] : s.article.packs,
                    },
                  }
                : s
            );
          }
        }
        return;
      }

      const hit = codeIndex.get(code);
      if (sheet?.kind === "article") {
        if (hit && hit.item.productId === sheet.article.productId) {
          setSheet({ ...sheet, qty: round3(sheet.qty + hit.packQty) });
          say(`+${fmt(hit.packQty)}`);
        } else {
          say(t("saveFirst"), "warn");
        }
        return;
      }
      if (hit) {
        openArticle(articleFromItem(hit.item), hit.packQty);
        return;
      }
      // Not on this list (or a case code learned elsewhere): ask the server.
      try {
        const res = await fetch(
          `/api/v1/inventory-counts/${countId}/lookup?code=${encodeURIComponent(code)}`
        );
        if (res.ok) {
          const body = await res.json();
          const listed = itemByProduct.get(body.product.id);
          openArticle(
            listed
              ? articleFromItem(listed)
              : {
                  productId: body.product.id,
                  itemId: null,
                  name: body.product.name,
                  sku: body.product.sku,
                  trackLiquid: Boolean(body.product.trackLiquid),
                  bottleContentMl: Number(body.product.bottleContentMl ?? 0) || null,
                  hasCode: true,
                  systemQty: null,
                  packs: [],
                },
            Number(body.packQty ?? 1)
          );
          return;
        }
        if (res.status === 400) {
          say(t("productInactive"), "warn");
          return;
        }
      } catch {
        /* offline: treat as unknown, learning needs a connection */
      }
      setSheet({ kind: "unknown", code });
    },
    [count, learning, sheet, codeIndex, learn, say, t, openArticle, articleFromItem, countId, itemByProduct]
  );

  useHardwareScanner((c) => void onScan(c), { enabled: Boolean(count) });

  const save = () => {
    if (sheet?.kind !== "article" || !counting) return;
    const entry: QueuedEntry = {
      clientId: newClientId(),
      productId: sheet.article.productId,
      quantity: round3(Math.max(0, sheet.qty)),
      zoneId,
      countedAt: new Date().toISOString(),
    };
    const list = [...loadQueue(countId), entry];
    saveQueue(countId, list);
    setQueue(list);
    setSheet(null);
    setLearning(null);
    say(t("saved", { name: sheet.article.name, qty: fmt(entry.quantity) }));
    void flush();
  };

  // ---------------------------------------------------------------- list
  const visible = useMemo(() => {
    const q = query.trim().toLowerCase();
    return items
      .filter((i) => {
        if (tab === "open" && isDone(i)) return false;
        if (tab === "mine" && !mineDone.has(i.productId)) return false;
        if (!q) return true;
        return (
          i.product.name.toLowerCase().includes(q) ||
          i.product.sku.toLowerCase().includes(q) ||
          (i.codes ?? []).some((c) => c.code.includes(q))
        );
      })
      .sort(
        (a, b) =>
          Number(b.recountRequired) - Number(a.recountRequired) ||
          a.product.name.localeCompare(b.product.name)
      );
  }, [items, query, tab, isDone, mineDone]);

  // ---------------------------------------------------------------- render
  if (isError) {
    return (
      <Shell>
        <div className="p-6 text-center text-sm text-[var(--danger)]">{t("loadError")}</div>
      </Shell>
    );
  }
  if (!count) {
    return (
      <Shell>
        <div className="flex flex-1 items-center justify-center p-10 text-[var(--text-muted)]">
          <Loader2 className="h-6 w-6 animate-spin" />
        </div>
      </Shell>
    );
  }

  const needZone = zones.length > 0 && (!zonePicked || pickingZone);
  const progress = items.length ? Math.round((doneCount / items.length) * 100) : 0;

  return (
    <Shell>
      {/* Header */}
      <header className="sticky top-0 z-20 border-b border-[var(--border)] bg-[var(--bg)]/95 px-4 pb-3 pt-3 backdrop-blur">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <div className="text-[11px] font-semibold uppercase tracking-wider text-[var(--primary)]">
              {t("title")}
            </div>
            <h1 className="truncate text-lg font-semibold">{count.name}</h1>
          </div>
          <HotelLink
            href={`/inventory/${countId}`}
            aria-label={t("close")}
            className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full border border-[var(--border)] text-[var(--text-muted)]"
          >
            <X className="h-5 w-5" />
          </HotelLink>
        </div>
        <div className="mt-2 h-2 overflow-hidden rounded-full bg-[var(--border)]">
          <div className="h-full rounded-full bg-[var(--primary)] transition-all" style={{ width: `${progress}%` }} />
        </div>
        <div className="mt-2 flex flex-wrap items-center gap-2 text-xs">
          <span className="text-[var(--text-muted)]">
            {t("progress", { done: doneCount, total: items.length, mine: mineDone.size })}
          </span>
          {zones.length > 0 ? (
            <button
              type="button"
              onClick={() => setPickingZone(true)}
              className="ml-auto inline-flex items-center gap-1 rounded-full border border-[var(--border)] px-2.5 py-1 font-semibold"
            >
              <MapPin className="h-3.5 w-3.5 text-[var(--primary)]" />
              {zoneName ?? t("noZone")}
            </button>
          ) : null}
          <SyncChip waiting={waiting.length} failed={failed.length} offline={offline} t={t} />
        </div>
      </header>

      {!counting ? (
        <Banner tone="warn">{t("notCounting")}</Banner>
      ) : !canCount ? (
        <Banner tone="warn">{t("noPermission")}</Banner>
      ) : null}
      {loggedOut ? <Banner tone="warn">{t("loggedOut")}</Banner> : null}
      {failed.length > 0 ? (
        <Banner tone="warn">
          <div className="flex items-center justify-between gap-3">
            <span>{t("failedEntries", { n: failed.length })}</span>
            <button type="button" className="font-semibold underline" onClick={discardFailed}>
              {t("discard")}
            </button>
          </div>
        </Banner>
      ) : null}

      {needZone ? (
        <ZonePicker
          zones={zones}
          current={zoneId}
          people={zonePeople}
          onPick={pickZone}
          t={t}
        />
      ) : (
        <main className="flex flex-1 flex-col gap-3 px-4 pb-28 pt-3">
          {camera ? (
            <CameraScanBox
              onScan={(c) => void onScan(c)}
              paused={sheet?.kind === "unknown"}
              flash={flash}
              unavailableLabel={t("cameraUnavailable")}
            />
          ) : null}

          <div className="relative">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-5 w-5 -translate-y-1/2 text-[var(--text-dim)]" />
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && query.trim()) {
                  // A hand scanner types the code here and presses Enter.
                  const typed = query.trim();
                  if (codeIndex.has(normalizeBarcode(typed)) || looksLikeCode(typed)) {
                    void onScan(typed);
                    setQuery("");
                  } else if (visible.length === 1) {
                    openArticle(articleFromItem(visible[0]!));
                    setQuery("");
                  }
                }
              }}
              placeholder={t("searchPlaceholder")}
              inputMode="search"
              className="h-12 w-full rounded-[var(--radius)] border border-[var(--border)] bg-[var(--card)] pl-10 pr-3 text-base outline-none focus:border-[var(--primary)]"
            />
          </div>

          <div className="grid grid-cols-3 gap-1 rounded-[var(--radius)] border border-[var(--border)] bg-[var(--card)] p-1 text-sm">
            {(["open", "mine", "all"] as const).map((k) => (
              <button
                key={k}
                type="button"
                onClick={() => setTab(k)}
                className={cn(
                  "h-10 rounded-[var(--radius-sm)] font-semibold",
                  tab === k ? "bg-[var(--primary)] text-white" : "text-[var(--text-muted)]"
                )}
              >
                {t(`tab.${k}`)}
              </button>
            ))}
          </div>

          <ul className="divide-y divide-[var(--border)] overflow-hidden rounded-[var(--radius)] border border-[var(--border)] bg-[var(--card)]">
            {visible.length === 0 ? (
              <li className="p-6 text-center text-sm text-[var(--text-muted)]">
                {tab === "open" && !query ? t("allDone") : t("nothingFound")}
                {looksLikeCode(query.trim()) ? (
                  <button
                    type="button"
                    onClick={() => {
                      void onScan(query.trim());
                      setQuery("");
                    }}
                    className="mt-3 flex h-12 w-full items-center justify-center gap-2 rounded-[var(--radius)] border border-[var(--primary)] font-semibold text-[var(--primary)]"
                  >
                    <ScanLine className="h-5 w-5" />
                    {t("assignTyped", { code: query.trim() })}
                  </button>
                ) : null}
              </li>
            ) : (
              visible.slice(0, 250).map((item) => {
                const own = mineDone.has(item.productId) ? ownQty(item.productId, item) : null;
                const others = roundEntries.filter(
                  (e) => e.itemId === item.id && e.userId !== me
                );
                return (
                  <li key={item.id}>
                    <button
                      type="button"
                      onClick={() => openArticle(articleFromItem(item))}
                      className="flex w-full items-center gap-3 px-4 py-3 text-left active:bg-[var(--border)]/40"
                    >
                      <div className="min-w-0 flex-1">
                        <div className="truncate font-medium">{item.product.name}</div>
                        <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-xs text-[var(--text-muted)]">
                          <span>{item.product.sku}</span>
                          {item.recountRequired ? (
                            <Tag tone="warn">{t("recount")}</Tag>
                          ) : null}
                          {!item.hasCode ? <Tag tone="muted">{t("noBarcode")}</Tag> : null}
                          {others.length > 0 ? (
                            <span className="inline-flex items-center gap-1">
                              <Users className="h-3 w-3" />
                              {[...new Set(others.map((o) => o.userName))].join(", ")}
                            </span>
                          ) : null}
                        </div>
                      </div>
                      {own != null ? (
                        <span className="inline-flex items-center gap-1 rounded-full bg-[var(--success-muted,rgba(34,197,94,0.15))] px-2.5 py-1 text-sm font-semibold text-[var(--success)]">
                          <Check className="h-4 w-4" />
                          {fmt(own)}
                        </span>
                      ) : isDone(item) ? (
                        <Check className="h-5 w-5 text-[var(--text-dim)]" />
                      ) : null}
                    </button>
                  </li>
                );
              })
            )}
          </ul>
        </main>
      )}

      {/* Bottom bar */}
      {!needZone ? (
        <div className="fixed inset-x-0 bottom-0 z-20 border-t border-[var(--border)] bg-[var(--bg)]/95 px-4 pb-[max(0.75rem,env(safe-area-inset-bottom))] pt-3 backdrop-blur">
          <button
            type="button"
            onClick={() => setCamera((c) => !c)}
            className={cn(
              "flex h-14 w-full items-center justify-center gap-2 rounded-[var(--radius)] text-base font-semibold",
              camera
                ? "border border-[var(--border)] bg-[var(--card)] text-[var(--text)]"
                : "bg-[var(--primary)] text-white"
            )}
          >
            {camera ? <CameraOff className="h-5 w-5" /> : <Camera className="h-5 w-5" />}
            {camera ? t("cameraOff") : t("cameraOn")}
          </button>
        </div>
      ) : null}

      {toast ? (
        <div
          className={cn(
            "fixed inset-x-4 top-24 z-50 rounded-[var(--radius)] px-4 py-3 text-center text-sm font-semibold shadow-lg",
            toast.tone === "ok" ? "bg-[var(--success)] text-white" : "bg-[var(--warning,#f59e0b)] text-black"
          )}
        >
          {toast.text}
        </div>
      ) : null}

      {sheet?.kind === "article" ? (
        <ArticleSheet
          sheet={sheet}
          settings={settings}
          zoneName={zoneName}
          others={
            sheet.article.itemId
              ? roundEntries
                  .filter(
                    (e) =>
                      e.itemId === sheet.article.itemId &&
                      (e.zoneId ?? null) === zoneId &&
                      e.userId !== me
                  )
                  .map((e) => ({
                    name: e.userName,
                    qty: toDisplay(
                      { trackLiquid: sheet.article.trackLiquid, bottleContentMl: sheet.article.bottleContentMl },
                      e.quantity
                    ),
                  }))
              : []
          }
          otherZones={
            sheet.article.itemId
              ? roundEntries
                  .filter(
                    (e) =>
                      e.itemId === sheet.article.itemId &&
                      (e.zoneId ?? null) !== zoneId
                  )
                  .reduce(
                    (sum, e) =>
                      sum +
                      toDisplay(
                        { trackLiquid: sheet.article.trackLiquid, bottleContentMl: sheet.article.bottleContentMl },
                        e.quantity
                      ),
                    0
                  )
              : 0
          }
          learning={learning}
          canSave={counting && canCount}
          onQty={(qty) => setSheet({ ...sheet, qty: round3(Math.max(0, qty)) })}
          onLearn={(next) => {
            setLearning(next);
            if (next) setCamera(true);
          }}
          onSave={save}
          onClose={() => {
            setSheet(null);
            setLearning(null);
          }}
          t={t}
        />
      ) : null}

      {sheet?.kind === "unknown" ? (
        <UnknownSheet
          code={sheet.code}
          items={items}
          canLearn={counting && canCount}
          onCancel={() => setSheet(null)}
          onLink={async (item, packQty) => {
            const article = articleFromItem(item);
            const ok = await learn(sheet.code, article, packQty);
            if (ok) {
              openArticle(
                {
                  ...article,
                  hasCode: true,
                  packs: packQty > 1 ? [...article.packs, packQty] : article.packs,
                },
                packQty
              );
            }
          }}
          onCountWithout={(item) => openArticle(articleFromItem(item))}
          t={t}
        />
      ) : null}
    </Shell>
  );
}

// ---------------------------------------------------------------------------

type T = ReturnType<typeof useTranslations>;

function Shell({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex min-h-[100dvh] flex-col bg-[var(--bg)] text-[var(--text)]">
      {children}
    </div>
  );
}

function Banner({ tone, children }: { tone: "warn" | "info"; children: React.ReactNode }) {
  return (
    <div
      className={cn(
        "mx-4 mt-3 rounded-[var(--radius)] border px-3 py-2 text-sm",
        tone === "warn"
          ? "border-[var(--warning,#f59e0b)]/50 bg-[var(--warning,#f59e0b)]/10 text-[var(--text)]"
          : "border-[var(--border)] bg-[var(--card)]"
      )}
    >
      {children}
    </div>
  );
}

function Tag({ tone, children }: { tone: "warn" | "muted"; children: React.ReactNode }) {
  return (
    <span
      className={cn(
        "rounded px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide",
        tone === "warn"
          ? "bg-[var(--warning,#f59e0b)]/15 text-[var(--warning,#f59e0b)]"
          : "bg-[var(--border)] text-[var(--text-muted)]"
      )}
    >
      {children}
    </span>
  );
}

function SyncChip({
  waiting,
  failed,
  offline,
  t,
}: {
  waiting: number;
  failed: number;
  offline: boolean;
  t: T;
}) {
  if (failed > 0) {
    return (
      <span className="inline-flex items-center gap-1 rounded-full bg-[var(--danger-muted)] px-2.5 py-1 font-semibold text-[var(--danger)]">
        <AlertTriangle className="h-3.5 w-3.5" />
        {t("syncFailed", { n: failed })}
      </span>
    );
  }
  if (waiting > 0) {
    return (
      <span className="inline-flex items-center gap-1 rounded-full bg-[var(--warning,#f59e0b)]/15 px-2.5 py-1 font-semibold text-[var(--warning,#f59e0b)]">
        {offline ? <CloudOff className="h-3.5 w-3.5" /> : <Loader2 className="h-3.5 w-3.5 animate-spin" />}
        {t("syncWaiting", { n: waiting })}
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1 rounded-full bg-[var(--card)] px-2.5 py-1 text-[var(--text-muted)]">
      <Check className="h-3.5 w-3.5 text-[var(--success)]" />
      {t("syncDone")}
    </span>
  );
}

function ZonePicker({
  zones,
  current,
  people,
  onPick,
  t,
}: {
  zones: { id: string; name: string }[];
  current: string | null;
  people: Map<string, Set<string>>;
  onPick: (id: string | null) => void;
  t: T;
}) {
  const options = [...zones.map((z) => ({ id: z.id as string | null, name: z.name })), { id: null, name: t("noZone") }];
  return (
    <main className="flex flex-1 flex-col gap-3 px-4 py-4">
      <div>
        <h2 className="text-base font-semibold">{t("pickZone")}</h2>
        <p className="mt-1 text-sm text-[var(--text-muted)]">{t("pickZoneHint")}</p>
      </div>
      {options.map((z) => {
        const who = [...(people.get(z.id ?? "") ?? [])];
        return (
          <button
            key={z.id ?? "none"}
            type="button"
            onClick={() => onPick(z.id)}
            className={cn(
              "flex min-h-16 items-center justify-between gap-3 rounded-[var(--radius)] border px-4 py-3 text-left",
              (z.id ?? null) === current
                ? "border-[var(--primary)] bg-[var(--primary)]/10"
                : "border-[var(--border)] bg-[var(--card)]"
            )}
          >
            <span className="flex items-center gap-2 text-base font-semibold">
              <MapPin className="h-5 w-5 text-[var(--primary)]" />
              {z.name}
            </span>
            {who.length > 0 ? (
              <span className="inline-flex items-center gap-1 text-xs text-[var(--text-muted)]">
                <Users className="h-3.5 w-3.5" />
                {who.join(", ")}
              </span>
            ) : (
              <span className="text-xs text-[var(--text-dim)]">{t("zoneFree")}</span>
            )}
          </button>
        );
      })}
    </main>
  );
}

function SheetFrame({ onClose, children }: { onClose: () => void; children: React.ReactNode }) {
  return (
    <div className="fixed inset-0 z-40 flex flex-col justify-end">
      <button type="button" aria-label="close" className="absolute inset-0 bg-black/50" onClick={onClose} />
      <div className="relative max-h-[88dvh] overflow-y-auto rounded-t-2xl border-t border-[var(--border)] bg-[var(--card)] px-4 pb-[max(1rem,env(safe-area-inset-bottom))] pt-3 shadow-2xl">
        <div className="mx-auto mb-3 h-1.5 w-10 rounded-full bg-[var(--border)]" />
        {children}
      </div>
    </div>
  );
}

function ArticleSheet({
  sheet,
  settings,
  zoneName,
  others,
  otherZones,
  learning,
  canSave,
  onQty,
  onLearn,
  onSave,
  onClose,
  t,
}: {
  sheet: Extract<Sheet, { kind: "article" }>;
  settings: InventorySettingsJson;
  zoneName: string | null;
  others: { name: string; qty: number }[];
  otherZones: number;
  learning: { pack: boolean; packQty: number } | null;
  canSave: boolean;
  onQty: (qty: number) => void;
  onLearn: (next: { pack: boolean; packQty: number } | null) => void;
  onSave: () => void;
  onClose: () => void;
  t: T;
}) {
  const { article, qty, base } = sheet;
  const unit = article.trackLiquid ? t("bottles") : t("pieces");
  const full = Math.floor(qty);
  const frac = round3(qty - full);
  const presets = settings.liquidPresets.filter((p) => p > 0 && p < 1);

  return (
    <SheetFrame onClose={onClose}>
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 className="text-lg font-semibold leading-tight">{article.name}</h2>
          <div className="mt-1 text-xs text-[var(--text-muted)]">
            {article.sku}
            {zoneName ? ` · ${zoneName}` : ""}
          </div>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label={t("close")}
          className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full border border-[var(--border)]"
        >
          <X className="h-5 w-5" />
        </button>
      </div>

      {others.length > 0 ? (
        <div className="mt-3 rounded-[var(--radius)] border border-[var(--warning,#f59e0b)]/50 bg-[var(--warning,#f59e0b)]/10 px-3 py-2 text-sm">
          {t("othersHere", {
            who: others.map((o) => `${o.name} ${fmt(o.qty)}`).join(", "),
          })}
        </div>
      ) : null}
      <div className="mt-3 flex flex-wrap gap-x-4 gap-y-1 text-xs text-[var(--text-muted)]">
        {base > 0 ? <span>{t("yourEarlier", { qty: fmt(base) })}</span> : null}
        {otherZones > 0 ? <span>{t("otherZones", { qty: fmt(otherZones) })}</span> : null}
        {article.systemQty != null ? <span>{t("book", { qty: fmt(article.systemQty) })}</span> : null}
      </div>

      {/* Quantity */}
      <div className="mt-4 flex items-center justify-center gap-3">
        <button
          type="button"
          className="h-16 w-16 rounded-2xl border border-[var(--border)] bg-[var(--bg)] text-3xl font-semibold active:scale-95"
          onClick={() => onQty(qty - 1)}
        >
          −
        </button>
        <div className="text-center">
          <input
            value={Number.isFinite(qty) ? String(qty) : ""}
            onChange={(e) => {
              const n = Number(e.target.value.replace(",", "."));
              onQty(Number.isFinite(n) ? n : 0);
            }}
            onFocus={(e) => e.target.select()}
            inputMode="decimal"
            aria-label={t("quantity")}
            className="h-16 w-28 rounded-2xl border border-[var(--primary)] bg-[var(--bg)] text-center text-3xl font-semibold tabular-nums outline-none"
          />
          <div className="mt-1 text-xs text-[var(--text-muted)]">{unit}</div>
        </div>
        <button
          type="button"
          className="h-16 w-16 rounded-2xl border border-[var(--border)] bg-[var(--bg)] text-3xl font-semibold active:scale-95"
          onClick={() => onQty(qty + 1)}
        >
          +
        </button>
      </div>

      <div className="mt-3 flex flex-wrap justify-center gap-2">
        {article.trackLiquid
          ? [0, ...presets].map((p) => (
              <button
                key={p}
                type="button"
                onClick={() => onQty(full + p)}
                className={cn(
                  "h-11 min-w-14 rounded-full border px-3 text-sm font-semibold",
                  Math.abs(frac - p) < 0.001
                    ? "border-[var(--primary)] bg-[var(--primary)]/15 text-[var(--primary)]"
                    : "border-[var(--border)]"
                )}
              >
                {p === 0 ? t("fullOnly") : `+${p === 0.25 ? "¼" : p === 0.5 ? "½" : p === 0.75 ? "¾" : p}`}
              </button>
            ))
          : [5, 10].map((n) => (
              <button
                key={n}
                type="button"
                onClick={() => onQty(qty + n)}
                className="h-11 min-w-14 rounded-full border border-[var(--border)] px-3 text-sm font-semibold"
              >
                +{n}
              </button>
            ))}
        {article.packs.map((p) => (
          <button
            key={`pack-${p}`}
            type="button"
            onClick={() => onQty(qty + p)}
            className="h-11 rounded-full border border-[var(--primary)]/60 px-3 text-sm font-semibold text-[var(--primary)]"
          >
            {t("addPack", { n: fmt(p) })}
          </button>
        ))}
        {base > 0 ? (
          <button
            type="button"
            onClick={() => onQty(0)}
            className="h-11 rounded-full border border-[var(--border)] px-3 text-sm text-[var(--text-muted)]"
          >
            {t("startOver")}
          </button>
        ) : null}
      </div>

      {/* Barcode learning */}
      {learning ? (
        <div className="mt-4 rounded-[var(--radius)] border border-[var(--primary)]/60 bg-[var(--primary)]/10 p-3 text-sm">
          <div className="flex items-center gap-2 font-semibold">
            <Barcode className="h-4 w-4" />
            {t("learnNow", { name: article.name })}
          </div>
          <div className="mt-2 grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={() => onLearn({ ...learning, pack: false })}
              className={cn(
                "h-11 rounded-[var(--radius-sm)] border font-semibold",
                !learning.pack ? "border-[var(--primary)] bg-[var(--primary)] text-white" : "border-[var(--border)]"
              )}
            >
              {t("singleCode")}
            </button>
            <button
              type="button"
              onClick={() => onLearn({ ...learning, pack: true })}
              className={cn(
                "h-11 rounded-[var(--radius-sm)] border font-semibold",
                learning.pack ? "border-[var(--primary)] bg-[var(--primary)] text-white" : "border-[var(--border)]"
              )}
            >
              {t("packCode")}
            </button>
          </div>
          {learning.pack ? (
            <label className="mt-2 flex items-center justify-between gap-3">
              <span>{t("packQty")}</span>
              <input
                inputMode="numeric"
                value={String(learning.packQty)}
                onChange={(e) =>
                  onLearn({ ...learning, packQty: Math.max(1, Number(e.target.value) || 1) })
                }
                className="h-11 w-24 rounded-[var(--radius-sm)] border border-[var(--border)] bg-[var(--bg)] text-center text-base"
              />
            </label>
          ) : null}
          <div className="mt-2 flex items-center justify-between text-xs text-[var(--text-muted)]">
            <span>{t("learnHint")}</span>
            <button type="button" className="font-semibold underline" onClick={() => onLearn(null)}>
              {t("cancel")}
            </button>
          </div>
        </div>
      ) : (
        <button
          type="button"
          onClick={() => onLearn({ pack: false, packQty: 6 })}
          className={cn(
            "mt-4 flex h-11 w-full items-center justify-center gap-2 rounded-[var(--radius)] border text-sm font-semibold",
            article.hasCode
              ? "border-[var(--border)] text-[var(--text-muted)]"
              : "border-[var(--primary)]/60 text-[var(--primary)]"
          )}
        >
          <Barcode className="h-4 w-4" />
          {article.hasCode ? t("learnAnother") : t("learnFirst")}
        </button>
      )}

      <button
        type="button"
        disabled={!canSave}
        onClick={onSave}
        className="mt-4 h-14 w-full rounded-[var(--radius)] bg-[var(--success)] text-base font-semibold text-white disabled:opacity-50"
      >
        {t("save", { qty: fmt(qty), unit })}
      </button>
    </SheetFrame>
  );
}

function UnknownSheet({
  code,
  items,
  canLearn,
  onCancel,
  onLink,
  onCountWithout,
  t,
}: {
  code: string;
  items: Item[];
  canLearn: boolean;
  onCancel: () => void;
  onLink: (item: Item, packQty: number) => Promise<void>;
  onCountWithout: (item: Item) => void;
  t: T;
}) {
  const [q, setQ] = useState("");
  const [chosen, setChosen] = useState<Item | null>(null);
  const [pack, setPack] = useState(false);
  const [packQty, setPackQty] = useState(6);
  const [busy, setBusy] = useState(false);

  const list = useMemo(() => {
    const s = q.trim().toLowerCase();
    return items
      .filter(
        (i) =>
          !s ||
          i.product.name.toLowerCase().includes(s) ||
          i.product.sku.toLowerCase().includes(s)
      )
      // Articles that cannot be scanned yet are the likely match.
      .sort(
        (a, b) =>
          Number(a.hasCode) - Number(b.hasCode) ||
          a.product.name.localeCompare(b.product.name)
      )
      .slice(0, 60);
  }, [items, q]);

  return (
    <SheetFrame onClose={onCancel}>
      <div className="flex items-start justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold">{t("unknownTitle")}</h2>
          <div className="mt-1 font-mono text-sm text-[var(--text-muted)]">{code}</div>
        </div>
        <button
          type="button"
          onClick={onCancel}
          aria-label={t("close")}
          className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full border border-[var(--border)]"
        >
          <X className="h-5 w-5" />
        </button>
      </div>
      <p className="mt-2 text-sm text-[var(--text-muted)]">{t("unknownHint")}</p>

      {chosen ? (
        <div className="mt-3 rounded-[var(--radius)] border border-[var(--primary)]/60 p-3">
          <div className="font-semibold">{chosen.product.name}</div>
          <div className="text-xs text-[var(--text-muted)]">{chosen.product.sku}</div>
          <div className="mt-3 grid grid-cols-2 gap-2 text-sm">
            <button
              type="button"
              onClick={() => setPack(false)}
              className={cn(
                "h-11 rounded-[var(--radius-sm)] border font-semibold",
                !pack ? "border-[var(--primary)] bg-[var(--primary)] text-white" : "border-[var(--border)]"
              )}
            >
              {t("singleCode")}
            </button>
            <button
              type="button"
              onClick={() => setPack(true)}
              className={cn(
                "h-11 rounded-[var(--radius-sm)] border font-semibold",
                pack ? "border-[var(--primary)] bg-[var(--primary)] text-white" : "border-[var(--border)]"
              )}
            >
              {t("packCode")}
            </button>
          </div>
          {pack ? (
            <label className="mt-2 flex items-center justify-between gap-3 text-sm">
              <span>{t("packQty")}</span>
              <input
                inputMode="numeric"
                value={String(packQty)}
                onChange={(e) => setPackQty(Math.max(1, Number(e.target.value) || 1))}
                className="h-11 w-24 rounded-[var(--radius-sm)] border border-[var(--border)] bg-[var(--bg)] text-center text-base"
              />
            </label>
          ) : null}
          <button
            type="button"
            disabled={!canLearn || busy}
            onClick={async () => {
              setBusy(true);
              await onLink(chosen, pack ? packQty : 1);
              setBusy(false);
            }}
            className="mt-3 flex h-14 w-full items-center justify-center gap-2 rounded-[var(--radius)] bg-[var(--primary)] text-base font-semibold text-white disabled:opacity-50"
          >
            {busy ? <Loader2 className="h-5 w-5 animate-spin" /> : <Barcode className="h-5 w-5" />}
            {t("linkAndCount")}
          </button>
          <div className="mt-2 flex justify-between text-sm">
            <button type="button" className="text-[var(--text-muted)] underline" onClick={() => setChosen(null)}>
              {t("otherArticle")}
            </button>
            <button type="button" className="text-[var(--text-muted)] underline" onClick={() => onCountWithout(chosen)}>
              {t("countWithoutCode")}
            </button>
          </div>
        </div>
      ) : (
        <>
          <input
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder={t("searchArticle")}
            className="mt-3 h-12 w-full rounded-[var(--radius)] border border-[var(--border)] bg-[var(--bg)] px-3 text-base outline-none focus:border-[var(--primary)]"
          />
          <ul className="mt-2 max-h-[45dvh] divide-y divide-[var(--border)] overflow-y-auto rounded-[var(--radius)] border border-[var(--border)]">
            {list.map((i) => (
              <li key={i.id}>
                <button
                  type="button"
                  onClick={() => setChosen(i)}
                  className="flex w-full items-center justify-between gap-3 px-3 py-3 text-left"
                >
                  <span className="min-w-0">
                    <span className="block truncate font-medium">{i.product.name}</span>
                    <span className="text-xs text-[var(--text-muted)]">{i.product.sku}</span>
                  </span>
                  {!i.hasCode ? <Tag tone="muted">{t("noBarcode")}</Tag> : null}
                </button>
              </li>
            ))}
          </ul>
        </>
      )}
    </SheetFrame>
  );
}
