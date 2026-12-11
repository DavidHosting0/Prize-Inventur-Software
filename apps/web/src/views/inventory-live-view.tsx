"use client";

import { useMutation, useQuery } from "@tanstack/react-query";
import { useSession } from "next-auth/react";
import { useLocale, useTranslations } from "next-intl";
import { useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  Barcode,
  Copy,
  MapPin,
  Radio,
  Smartphone,
  Trash2,
  Undo2,
  Users,
} from "lucide-react";
import { Badge, Button, Card, CardHeader, cn } from "@prize/ui";
import { AppShell } from "@/components/app-shell";
import { QrCode } from "@/components/qr-code";
import { HotelLink } from "@/components/hotel-link";
import { hotelAppPath } from "@/lib/hotel-url";
import { formatMoney } from "@/lib/money";

type Live = {
  id: string;
  name: string;
  status: string;
  type: string;
  warehouseName: string | null;
  startedAt: string;
  blind: boolean;
  totals: {
    items: number;
    counted: number;
    open: number;
    recount: number;
    entries: number;
    withCode: number;
    activeCounters: number;
    valueDiffAbs: number | null;
  };
  counters: {
    id: string;
    name: string;
    articles: number;
    entries: number;
    zones: string[];
    lastAt: string;
    active: boolean;
  }[];
  zones: {
    id: string | null;
    name: string | null;
    articles: number;
    people: { id: string; name: string }[];
    lastAt: string | null;
  }[];
  categories: { id: string; name: string; total: number; counted: number }[];
  feed: {
    id: string;
    itemId: string;
    productName: string;
    userName: string;
    zoneName: string | null;
    qty: number;
    unit: string;
    countedAt: string;
  }[];
  doubles: {
    itemId: string;
    productName: string;
    zoneName: string | null;
    unit: string;
    entries: { id: string; userName: string; qty: number; countedAt: string }[];
  }[];
  open: {
    itemId: string;
    productName: string;
    sku: string;
    categoryName: string;
    recount: boolean;
    hasCode: boolean;
  }[];
  openTotal: number;
  learned: {
    id: string;
    code: string;
    packQty: number;
    productName: string;
    sku: string;
    userId: string | null;
    userName: string | null;
    createdAt: string;
  }[];
  now: string;
};

const POLL_MS = 4000;

function useAgo() {
  const locale = useLocale();
  const t = useTranslations("inventoryLive");
  const rtf = useMemo(() => new Intl.RelativeTimeFormat(locale, { numeric: "auto" }), [locale]);
  return (iso: string | null, now: number) => {
    if (!iso) return "–";
    const s = Math.max(0, Math.round((now - new Date(iso).getTime()) / 1000));
    if (s < 10) return t("justNow");
    if (s < 60) return rtf.format(-s, "second");
    if (s < 3600) return rtf.format(-Math.floor(s / 60), "minute");
    return rtf.format(-Math.floor(s / 3600), "hour");
  };
}

export function InventoryLiveView({ countId }: { countId: string }) {
  const t = useTranslations("inventoryLive");
  const tn = useTranslations("nav");
  const tStatus = useTranslations("inventory.status");
  const locale = useLocale();
  const { data: session } = useSession();
  const ago = useAgo();
  const perms = session?.user?.permissions ?? [];
  const isAdmin = session?.user?.roleCode === "ADMIN" || session?.user?.roleCode === "GROUP_ADMIN";
  const canFix = isAdmin || perms.includes("inventory.close") || perms.includes("inventory.approve_high");
  const me = session?.user?.id ?? null;

  const { data, refetch, dataUpdatedAt, isError } = useQuery<Live>({
    queryKey: ["inventory-live", countId],
    queryFn: async () => {
      const res = await fetch(`/api/v1/inventory-counts/${countId}/live`);
      if (!res.ok) throw new Error(String(res.status));
      return res.json();
    },
    refetchInterval: (q) => {
      const status = (q.state.data as Live | undefined)?.status;
      return status === "IN_PROGRESS" || status === "DRAFT" || !status ? POLL_MS : false;
    },
    refetchIntervalInBackground: true,
  });

  // Tick, so "x seconds ago" moves between polls.
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, []);

  // Highlight entries that arrived since the last poll.
  const seen = useRef<Set<string> | null>(null);
  const [fresh, setFresh] = useState<Set<string>>(new Set());
  useEffect(() => {
    if (!data) return;
    const ids = data.feed.map((f) => f.id);
    if (seen.current) {
      const next = new Set(ids.filter((id) => !seen.current!.has(id)));
      setFresh(next);
    }
    seen.current = new Set(ids);
  }, [data]);

  const removeEntry = useMutation({
    mutationFn: async (entryId: string) => {
      const res = await fetch(`/api/v1/inventory-counts/${countId}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "deleteEntry", entryId }),
      });
      if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error ?? "ERROR");
    },
    onSuccess: () => void refetch(),
  });

  const removeBarcode = useMutation({
    mutationFn: async (barcodeId: string) => {
      const res = await fetch(`/api/v1/inventory-counts/${countId}/barcodes/${barcodeId}`, {
        method: "DELETE",
      });
      if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error ?? "ERROR");
    },
    onSuccess: () => void refetch(),
  });

  const joinUrl = useMemo(() => {
    const slug = session?.user?.hotelSlug;
    if (!slug || typeof window === "undefined") return null;
    return `${window.location.origin}${hotelAppPath(slug, locale, `/count/${countId}`)}`;
  }, [session?.user?.hotelSlug, locale, countId]);
  const [copied, setCopied] = useState(false);

  const crumbs = [
    { label: tn("items.inventory"), href: "/inventory" },
    { label: data?.name ?? "…", href: `/inventory/${countId}` },
    { label: t("title") },
  ];

  if (isError) {
    return (
      <AppShell title={t("title")} breadcrumbs={crumbs}>
        <div className="text-sm text-[var(--danger)]">{t("loadError")}</div>
      </AppShell>
    );
  }
  if (!data) {
    return (
      <AppShell title={t("title")} breadcrumbs={crumbs}>
        <div className="text-sm text-[var(--text-muted)]">{t("loading")}</div>
      </AppShell>
    );
  }

  const counting = data.status === "IN_PROGRESS" || data.status === "DRAFT";
  const pct = data.totals.items ? Math.round((data.totals.counted / data.totals.items) * 100) : 0;
  const codePct = data.totals.items ? Math.round((data.totals.withCode / data.totals.items) * 100) : 0;
  const serverNow = new Date(data.now).getTime() + (now - dataUpdatedAt);

  return (
    <AppShell
      title={t("titleWithName", { name: data.name })}
      subtitle={t("subtitle")}
      breadcrumbs={crumbs}
      actions={
        <div className="flex items-center gap-2">
          <span
            className={cn(
              "inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-semibold",
              counting ? "bg-[var(--success)]/15 text-[var(--success)]" : "bg-[var(--border)] text-[var(--text-muted)]"
            )}
          >
            <Radio className={cn("h-3.5 w-3.5", counting && "animate-pulse")} />
            {counting ? t("live", { ago: ago(new Date(dataUpdatedAt).toISOString(), now) }) : tStatus(data.status)}
          </span>
          <HotelLink href={`/inventory/${countId}`}>
            <Button size="sm" variant="secondary">
              {t("toCount")}
            </Button>
          </HotelLink>
        </div>
      }
    >
      {/* KPIs */}
      <div className="mb-4 grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <Kpi label={t("kpi.progress")} value={`${pct}%`} hint={t("kpi.progressHint", { counted: data.totals.counted, total: data.totals.items })}>
          <Bar pct={pct} />
        </Kpi>
        <Kpi
          label={t("kpi.counters")}
          value={String(data.totals.activeCounters)}
          hint={t("kpi.countersHint", { total: data.counters.length, entries: data.totals.entries })}
        />
        <Kpi label={t("kpi.barcodes")} value={`${codePct}%`} hint={t("kpi.barcodesHint", { with: data.totals.withCode, total: data.totals.items, learned: data.learned.length })}>
          <Bar pct={codePct} tone="primary" />
        </Kpi>
        <Kpi
          label={data.blind ? t("kpi.attention") : t("kpi.difference")}
          value={
            data.blind || data.totals.valueDiffAbs == null
              ? String(data.doubles.length + data.totals.recount)
              : formatMoney(data.totals.valueDiffAbs, session?.user?.currency ?? "CHF")
          }
          hint={t("kpi.attentionHint", { doubles: data.doubles.length, recount: data.totals.recount })}
          tone={data.doubles.length + data.totals.recount > 0 ? "warn" : undefined}
        />
      </div>

      <div className="grid gap-4 xl:grid-cols-3">
        <div className="space-y-4 xl:col-span-2">
          {/* Zones */}
          <Card>
            <CardHeader>
              <h2 className="flex items-center gap-2 text-sm font-semibold">
                <MapPin className="h-4 w-4 text-[var(--primary)]" />
                {t("zones")}
              </h2>
            </CardHeader>
            {data.zones.length === 0 ? (
              <Empty text={t("noEntries")} />
            ) : (
              <div className="grid gap-3 p-4 sm:grid-cols-2 lg:grid-cols-3">
                {data.zones.map((z) => (
                  <div key={z.id ?? "none"} className="rounded-[var(--radius)] border border-[var(--border)] p-3">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-semibold">{z.name ?? t("noZone")}</span>
                      <span className="text-xs text-[var(--text-muted)]">{ago(z.lastAt, serverNow)}</span>
                    </div>
                    <div className="mt-1 text-2xl font-semibold tabular-nums">{z.articles}</div>
                    <div className="text-xs text-[var(--text-muted)]">{t("articlesCounted")}</div>
                    <div className="mt-2 flex flex-wrap gap-1">
                      {z.people.map((p) => (
                        <span key={p.id} className="rounded-full bg-[var(--border)] px-2 py-0.5 text-xs">
                          {p.name}
                        </span>
                      ))}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </Card>

          {/* Feed */}
          <Card>
            <CardHeader>
              <h2 className="text-sm font-semibold">{t("feed")}</h2>
              <span className="text-xs text-[var(--text-muted)]">{t("feedHint")}</span>
            </CardHeader>
            {data.feed.length === 0 ? (
              <Empty text={t("noEntries")} />
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead className="text-left text-[11px] uppercase tracking-wider text-[var(--text-dim)]">
                    <tr>
                      <th className="px-4 py-2">{t("col.time")}</th>
                      <th className="px-4 py-2">{t("col.person")}</th>
                      <th className="px-4 py-2">{t("col.zone")}</th>
                      <th className="px-4 py-2">{t("col.article")}</th>
                      <th className="px-4 py-2 text-right">{t("col.qty")}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.feed.map((f) => (
                      <tr
                        key={f.id}
                        className={cn(
                          "border-t border-[var(--border)] transition-colors",
                          fresh.has(f.id) && "bg-[var(--success)]/10"
                        )}
                      >
                        <td className="whitespace-nowrap px-4 py-2 text-[var(--text-muted)]">{ago(f.countedAt, serverNow)}</td>
                        <td className="px-4 py-2">{f.userName}</td>
                        <td className="px-4 py-2 text-[var(--text-muted)]">{f.zoneName ?? "–"}</td>
                        <td className="px-4 py-2 font-medium">{f.productName}</td>
                        <td className="whitespace-nowrap px-4 py-2 text-right tabular-nums">
                          {f.qty} {f.unit === "BOTTLE" ? t("bottlesShort") : ""}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Card>

          {/* Categories */}
          <Card>
            <CardHeader>
              <h2 className="text-sm font-semibold">{t("categories")}</h2>
            </CardHeader>
            <div className="grid gap-x-6 gap-y-3 p-4 sm:grid-cols-2">
              {data.categories.map((c) => {
                const p = c.total ? Math.round((c.counted / c.total) * 100) : 0;
                return (
                  <div key={c.id}>
                    <div className="flex justify-between text-sm">
                      <span>{c.name}</span>
                      <span className="tabular-nums text-[var(--text-muted)]">
                        {c.counted}/{c.total}
                      </span>
                    </div>
                    <Bar pct={p} />
                  </div>
                );
              })}
            </div>
          </Card>

          {/* Open articles */}
          <Card>
            <CardHeader>
              <h2 className="text-sm font-semibold">{t("open", { n: data.openTotal })}</h2>
            </CardHeader>
            {data.open.length === 0 ? (
              <Empty text={t("allCounted")} />
            ) : (
              <ul className="grid gap-x-6 p-4 text-sm sm:grid-cols-2">
                {data.open.map((o) => (
                  <li key={o.itemId} className="flex items-center justify-between gap-2 border-b border-[var(--border)] py-1.5">
                    <span className="min-w-0 truncate">
                      {o.productName}
                      <span className="ml-1 text-xs text-[var(--text-dim)]">{o.categoryName}</span>
                    </span>
                    <span className="flex shrink-0 gap-1">
                      {o.recount ? <Badge tone="warning">{t("recount")}</Badge> : null}
                      {!o.hasCode ? <Badge tone="default">{t("noBarcode")}</Badge> : null}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </Card>
        </div>

        <div className="space-y-4">
          {/* Join with the phone */}
          {counting && joinUrl ? (
            <Card>
              <CardHeader>
                <h2 className="flex items-center gap-2 text-sm font-semibold">
                  <Smartphone className="h-4 w-4 text-[var(--primary)]" />
                  {t("join")}
                </h2>
              </CardHeader>
              <div className="flex flex-col items-center gap-3 p-4 text-center">
                <div className="rounded-lg bg-white p-2">
                  <QrCode value={joinUrl} size={176} title={t("join")} />
                </div>
                <p className="text-sm text-[var(--text-muted)]">{t("joinHint")}</p>
                <button
                  type="button"
                  onClick={async () => {
                    await navigator.clipboard?.writeText(joinUrl).catch(() => undefined);
                    setCopied(true);
                    window.setTimeout(() => setCopied(false), 1500);
                  }}
                  className="inline-flex max-w-full items-center gap-1.5 truncate rounded-full border border-[var(--border)] px-3 py-1 text-xs text-[var(--text-muted)]"
                >
                  <Copy className="h-3.5 w-3.5 shrink-0" />
                  <span className="truncate">{copied ? t("copied") : joinUrl}</span>
                </button>
              </div>
            </Card>
          ) : null}

          {/* People */}
          <Card>
            <CardHeader>
              <h2 className="flex items-center gap-2 text-sm font-semibold">
                <Users className="h-4 w-4 text-[var(--primary)]" />
                {t("people")}
              </h2>
            </CardHeader>
            {data.counters.length === 0 ? (
              <Empty text={t("nobodyYet")} />
            ) : (
              <ul className="divide-y divide-[var(--border)]">
                {data.counters.map((c) => (
                  <li key={c.id} className="flex items-center gap-3 px-4 py-2.5">
                    <span
                      className={cn(
                        "h-2.5 w-2.5 shrink-0 rounded-full",
                        c.active ? "bg-[var(--success)]" : "bg-[var(--border)]"
                      )}
                      title={c.active ? t("active") : t("idle")}
                    />
                    <div className="min-w-0 flex-1">
                      <div className="truncate font-medium">{c.name}</div>
                      <div className="truncate text-xs text-[var(--text-muted)]">
                        {c.zones.map((z) => z || t("noZone")).join(", ")} · {ago(c.lastAt, serverNow)}
                      </div>
                    </div>
                    <div className="text-right">
                      <div className="font-semibold tabular-nums">{c.articles}</div>
                      <div className="text-[10px] uppercase text-[var(--text-dim)]">{t("articles")}</div>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </Card>

          {/* Maybe counted twice */}
          {data.doubles.length > 0 ? (
            <Card className="border-[var(--warning,#f59e0b)]/60">
              <CardHeader>
                <h2 className="flex items-center gap-2 text-sm font-semibold">
                  <AlertTriangle className="h-4 w-4 text-[var(--warning,#f59e0b)]" />
                  {t("doubles")}
                </h2>
              </CardHeader>
              <p className="px-4 pt-3 text-xs text-[var(--text-muted)]">{t("doublesHint")}</p>
              <ul className="divide-y divide-[var(--border)]">
                {data.doubles.map((d) => (
                  <li key={`${d.itemId}-${d.zoneName}`} className="px-4 py-3">
                    <div className="font-medium">
                      {d.productName}
                      <span className="ml-1 text-xs text-[var(--text-muted)]">{d.zoneName ?? t("noZone")}</span>
                    </div>
                    <ul className="mt-1 space-y-1">
                      {d.entries.map((e) => (
                        <li key={e.id} className="flex items-center justify-between gap-2 text-sm">
                          <span>
                            {e.userName}: <b className="tabular-nums">{e.qty}</b>
                            {d.unit === "BOTTLE" ? ` ${t("bottlesShort")}` : ""}
                          </span>
                          {canFix && counting ? (
                            <button
                              type="button"
                              disabled={removeEntry.isPending}
                              onClick={() => {
                                if (window.confirm(t("removeEntryConfirm", { name: e.userName, qty: e.qty }))) {
                                  removeEntry.mutate(e.id);
                                }
                              }}
                              className="inline-flex items-center gap-1 text-xs font-semibold text-[var(--danger)]"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                              {t("removeEntry")}
                            </button>
                          ) : null}
                        </li>
                      ))}
                    </ul>
                  </li>
                ))}
              </ul>
            </Card>
          ) : null}

          {/* Learned barcodes */}
          <Card>
            <CardHeader>
              <h2 className="flex items-center gap-2 text-sm font-semibold">
                <Barcode className="h-4 w-4 text-[var(--primary)]" />
                {t("learned", { n: data.learned.length })}
              </h2>
            </CardHeader>
            {data.learned.length === 0 ? (
              <Empty text={t("noLearned")} />
            ) : (
              <ul className="divide-y divide-[var(--border)]">
                {data.learned.map((b) => (
                  <li key={b.id} className="flex items-center gap-3 px-4 py-2.5 text-sm">
                    <div className="min-w-0 flex-1">
                      <div className="truncate font-medium">{b.productName}</div>
                      <div className="truncate text-xs text-[var(--text-muted)]">
                        <span className="font-mono">{b.code}</span>
                        {b.packQty > 1 ? ` · ${t("pack", { n: b.packQty })}` : ""}
                        {b.userName ? ` · ${b.userName}` : ""}
                      </div>
                    </div>
                    {counting && (canFix || b.userId === me) ? (
                      <button
                        type="button"
                        disabled={removeBarcode.isPending}
                        onClick={() => {
                          if (window.confirm(t("undoLearnConfirm", { code: b.code, name: b.productName }))) {
                            removeBarcode.mutate(b.id);
                          }
                        }}
                        className="inline-flex items-center gap-1 text-xs font-semibold text-[var(--text-muted)] hover:text-[var(--danger)]"
                      >
                        <Undo2 className="h-3.5 w-3.5" />
                        {t("undo")}
                      </button>
                    ) : null}
                  </li>
                ))}
              </ul>
            )}
          </Card>
        </div>
      </div>
    </AppShell>
  );
}

function Kpi({
  label,
  value,
  hint,
  tone,
  children,
}: {
  label: string;
  value: string;
  hint?: string;
  tone?: "warn";
  children?: React.ReactNode;
}) {
  return (
    <div
      className={cn(
        "rounded-[var(--radius)] border bg-[var(--card)] px-4 py-3",
        tone === "warn" ? "border-[var(--warning,#f59e0b)]/60" : "border-[var(--border)]"
      )}
    >
      <div className="text-[11px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">{label}</div>
      <div className="mt-1 text-2xl font-semibold tabular-nums">{value}</div>
      {hint ? <div className="text-xs text-[var(--text-muted)]">{hint}</div> : null}
      {children}
    </div>
  );
}

function Bar({ pct, tone = "success" }: { pct: number; tone?: "success" | "primary" }) {
  return (
    <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-[var(--border)]">
      <div
        className={cn("h-full rounded-full transition-all", tone === "success" ? "bg-[var(--success)]" : "bg-[var(--primary)]")}
        style={{ width: `${pct}%` }}
      />
    </div>
  );
}

function Empty({ text }: { text: string }) {
  return <div className="px-4 py-6 text-center text-sm text-[var(--text-muted)]">{text}</div>;
}
