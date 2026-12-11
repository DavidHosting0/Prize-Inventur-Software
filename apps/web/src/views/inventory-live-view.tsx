"use client";

import { useMutation, useQuery } from "@tanstack/react-query";
import { useSession } from "next-auth/react";
import { useLocale, useTranslations } from "next-intl";
import { useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  Barcode,
  ClipboardList,
  Copy,
  MapPin,
  QrCode as QrCodeIcon,
  Trash2,
  Undo2,
  Users,
} from "lucide-react";
import { Badge, Button, Card, CardTitle, buttonClassName, cn } from "@prize/ui";
import { AppShell } from "@/components/app-shell";
import { QrCode } from "@/components/qr-code";
import { HotelLink } from "@/components/hotel-link";
import { hotelAppPath } from "@/lib/hotel-url";
import { formatMoney } from "@/lib/money";
import { personInitials } from "@/lib/hotel-badge";

type LiveTab = "zones" | "open" | "categories" | "learned";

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
    if (s < 86400) return rtf.format(-Math.floor(s / 3600), "hour");
    if (s < 14 * 86400) return rtf.format(-Math.floor(s / 86400), "day");
    return new Date(iso).toLocaleDateString(locale);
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
  const [tab, setTab] = useState<LiveTab>("zones");
  const [joinOpen, setJoinOpen] = useState(false);
  useEffect(() => {
    if (!joinOpen) return;
    const close = (e: MouseEvent | KeyboardEvent) => {
      if (e instanceof KeyboardEvent ? e.key === "Escape" : !(e.target as HTMLElement).closest(".popover, [aria-expanded]")) {
        setJoinOpen(false);
      }
    };
    document.addEventListener("mousedown", close);
    document.addEventListener("keydown", close);
    return () => {
      document.removeEventListener("mousedown", close);
      document.removeEventListener("keydown", close);
    };
  }, [joinOpen]);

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
  const zoneActive = (iso: string | null) => Boolean(iso) && serverNow - new Date(iso!).getTime() < 120_000;
  const statusTone =
    data.status === "IN_PROGRESS" ? "primary" : data.status === "REVIEW" ? "warning" : data.status === "CLOSED" ? "success" : "default";

  const cells: { label: string; value: string; tone?: "warning" | "danger" }[] = [
    { label: t("cell.items"), value: String(data.totals.items) },
    { label: t("cell.counted"), value: String(data.totals.counted) },
    { label: t("cell.open"), value: String(data.totals.open) },
    {
      label: t("cell.recount"),
      value: String(data.totals.recount),
      tone: data.totals.recount > 0 ? "warning" : undefined,
    },
    data.blind || data.totals.valueDiffAbs == null
      ? {
          label: t("cell.doubles"),
          value: String(data.doubles.length),
          tone: data.doubles.length > 0 ? "warning" : undefined,
        }
      : {
          label: t("cell.diff"),
          value: formatMoney(data.totals.valueDiffAbs, session?.user?.currency ?? "CHF"),
        },
  ];

  const tabs: { id: LiveTab; label: string; count: number }[] = [
    { id: "zones", label: t("tab.zones"), count: data.zones.length },
    { id: "open", label: t("tab.open"), count: data.openTotal },
    { id: "categories", label: t("tab.categories"), count: data.categories.length },
    { id: "learned", label: t("tab.learned"), count: data.learned.length },
  ];

  return (
    <AppShell
      title={data.name}
      titleAddon={<Badge tone={statusTone}>{tStatus(data.status)}</Badge>}
      subtitle={[
        t("startedAgo", { ago: ago(data.startedAt, serverNow) }),
        data.warehouseName,
        data.blind ? t("blind") : null,
        counting ? t("peopleNow", { n: data.totals.activeCounters }) : null,
      ]
        .filter(Boolean)
        .join(" · ")}
      breadcrumbs={crumbs}
      actions={
        <>
          {counting && joinUrl ? (
            <div className="relative">
              <Button variant="secondary" aria-expanded={joinOpen} onClick={() => setJoinOpen((v) => !v)}>
                <QrCodeIcon className="h-4 w-4 text-[var(--text-muted)]" />
                {t("connectPhone")}
              </Button>
              {joinOpen ? (
                <div className="popover absolute right-0 top-[calc(100%+6px)] z-40 w-[280px] p-4 text-center">
                  <div className="mb-1 text-[13px] font-semibold">{t("join")}</div>
                  <p className="mb-3 text-[12px] text-[var(--text-muted)]">{t("joinHint")}</p>
                  <div className="mx-auto mb-3 w-fit rounded-[var(--radius-sm)] border border-[var(--border)] bg-white p-2">
                    <QrCode value={joinUrl} size={184} title={t("join")} />
                  </div>
                  <button
                    type="button"
                    onClick={async () => {
                      await navigator.clipboard?.writeText(joinUrl).catch(() => undefined);
                      setCopied(true);
                      window.setTimeout(() => setCopied(false), 1500);
                    }}
                    className="inline-flex max-w-full items-center gap-1.5 rounded-full border border-[var(--border)] px-3 py-1 text-[12px] text-[var(--text-muted)] hover:text-[var(--text)]"
                  >
                    <Copy className="h-3.5 w-3.5 shrink-0" />
                    <span className="truncate">{copied ? t("copied") : joinUrl}</span>
                  </button>
                </div>
              ) : null}
            </div>
          ) : null}
          <HotelLink href={`/inventory/${countId}`} className={buttonClassName()}>
            <ClipboardList className="h-4 w-4" />
            {t("toCount")}
          </HotelLink>
        </>
      }
    >
      <div className="space-y-4">
        <Card className="grid grid-cols-2 overflow-hidden tablet:grid-cols-3 desktop:grid-cols-[1.7fr_repeat(5,1fr)]">
          <div className="col-span-2 border-b border-[var(--border)] px-5 py-4 tablet:col-span-3 desktop:col-span-1 desktop:border-b-0 desktop:border-r">
            <div className="mb-2.5 flex items-baseline justify-between">
              <span className="text-[13px] font-medium text-[var(--text-muted)]">{t("progressTotal")}</span>
              <span className="text-[15px] font-semibold tabular-nums">{pct} %</span>
            </div>
            <div className="progress" data-done={pct === 100 ? "true" : undefined}>
              <span style={{ width: `${pct}%` }} />
            </div>
            <div className="mt-2 flex justify-between text-[12px] text-[var(--text-dim)]">
              <span>{t("kpi.progressHint", { counted: data.totals.counted, total: data.totals.items })}</span>
              <span className="tabular-nums">
                {t("cell.codes")} {codePct} %
              </span>
            </div>
          </div>
          {cells.map((c, i) => (
            <div
              key={c.label}
              className={cn(
                "border-[var(--border)] px-5 py-4",
                i < cells.length - 1 && "desktop:border-r",
                "mobile:border-b mobile:odd:border-r tablet:border-b tablet:[&:not(:nth-child(3n+1))]:border-r desktop:border-b-0"
              )}
            >
              <div className="text-[12.5px] text-[var(--text-muted)]">{c.label}</div>
              <div
                className={cn(
                  "mt-1 text-[22px] font-semibold tabular-nums",
                  c.tone === "warning" && "text-[var(--warning)]",
                  c.tone === "danger" && "text-[var(--danger)]"
                )}
              >
                {c.value}
              </div>
            </div>
          ))}
        </Card>

        <nav className="tab-row">
          {tabs.map((item) => (
            <button
              key={item.id}
              type="button"
              data-active={tab === item.id ? "true" : undefined}
              onClick={() => setTab(item.id)}
            >
              {item.label}
              <span className="ml-1.5 tabular-nums text-[var(--text-dim)]">{item.count}</span>
            </button>
          ))}
        </nav>

        {tab === "zones" ? (
          data.zones.length === 0 ? (
            <Card>
              <Empty text={t("noEntries")} />
            </Card>
          ) : (
            <div className="grid grid-cols-1 gap-4 tablet:grid-cols-2 desktop:grid-cols-4 [&>*]:min-w-0">
              {data.zones.map((z) => {
                const active = counting && zoneActive(z.lastAt);
                return (
                  <Card key={z.id ?? "none"} className="flex flex-col px-[18px] py-4">
                    <div className="mb-3 flex items-center justify-between gap-2">
                      <span className="flex min-w-0 items-center gap-2 font-semibold">
                        <MapPin className="h-4 w-4 shrink-0 text-[var(--text-dim)]" />
                        <span className="truncate">{z.name ?? t("noZone")}</span>
                      </span>
                      {counting ? (
                        <Badge tone={active ? "primary" : "default"}>{active ? t("zoneActive") : t("zoneIdle")}</Badge>
                      ) : null}
                    </div>
                    <div className="text-[24px] font-semibold tabular-nums leading-tight">{z.articles}</div>
                    <div className="text-[12.5px] text-[var(--text-muted)]">{t("zoneArticles")}</div>
                    <div className="mt-4 flex items-center justify-between border-t border-[var(--border-subtle)] pt-3">
                      {z.people.length ? (
                        <div className="flex">
                          {z.people.slice(0, 5).map((p, i) => (
                            <span
                              key={p.id}
                              title={p.name}
                              className={cn(
                                "user-avatar !h-6 !w-6 border-2 border-[var(--card)] !text-[9.5px]",
                                i > 0 && "-ml-1.5"
                              )}
                            >
                              {personInitials(p.name)}
                            </span>
                          ))}
                        </div>
                      ) : (
                        <span className="text-[12.5px] text-[var(--text-dim)]">{t("nobodyInZone")}</span>
                      )}
                      <span className="text-[12px] text-[var(--text-dim)]">{ago(z.lastAt, serverNow)}</span>
                    </div>
                  </Card>
                );
              })}
            </div>
          )
        ) : null}

        {tab === "open" ? (
          <Card className="overflow-hidden">
            {data.open.length === 0 ? (
              <Empty text={t("allCounted")} />
            ) : (
              <table className="app-table">
                <thead>
                  <tr>
                    <th className="!pl-[18px]">{t("col.article")}</th>
                    <th>{t("colCategory")}</th>
                    <th className="!pr-[18px]">{t("colStatus")}</th>
                  </tr>
                </thead>
                <tbody>
                  {data.open.map((o) => (
                    <tr key={o.itemId}>
                      <td className="!pl-[18px]">
                        <div className="font-medium">{o.productName}</div>
                        <div className="font-mono text-[11.5px] text-[var(--text-dim)]">{o.sku}</div>
                      </td>
                      <td className="text-[var(--text-muted)]">{o.categoryName}</td>
                      <td className="!pr-[18px]">
                        <span className="flex flex-wrap gap-1.5">
                          {o.recount ? <Badge tone="warning">{t("recount")}</Badge> : <Badge>{t("statusOpen")}</Badge>}
                          {!o.hasCode ? <Badge dot={false}>{t("noBarcode")}</Badge> : null}
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
            {data.openTotal > data.open.length ? (
              <div className="border-t border-[var(--border)] px-[18px] py-2.5 text-[12.5px] text-[var(--text-dim)]">
                {t("open", { n: data.openTotal })}
              </div>
            ) : null}
          </Card>
        ) : null}

        {tab === "categories" ? (
          <Card className="grid gap-x-8 gap-y-4 px-[18px] py-4 tablet:grid-cols-2 desktop:grid-cols-3">
            {data.categories.map((c) => {
              const p = c.total ? Math.round((c.counted / c.total) * 100) : 0;
              return (
                <div key={c.id}>
                  <div className="mb-1.5 flex justify-between text-[13px]">
                    <span className="font-medium">{c.name}</span>
                    <span className="tabular-nums text-[var(--text-muted)]">
                      {c.counted} / {c.total}
                    </span>
                  </div>
                  <div className="progress" data-done={p === 100 ? "true" : undefined}>
                    <span style={{ width: `${p}%` }} />
                  </div>
                </div>
              );
            })}
          </Card>
        ) : null}

        {tab === "learned" ? (
          <Card className="overflow-hidden">
            {data.learned.length === 0 ? (
              <Empty text={t("noLearned")} />
            ) : (
              <ul className="divide-y divide-[var(--border-subtle)]">
                {data.learned.map((b) => (
                  <li key={b.id} className="flex items-center gap-3 px-[18px] py-3 text-[13px]">
                    <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-[8px] border border-[var(--primary-line)] bg-[var(--primary-muted)] text-[var(--primary)]">
                      <Barcode className="h-4 w-4" />
                    </span>
                    <div className="min-w-0 flex-1">
                      <div className="truncate font-medium">{b.productName}</div>
                      <div className="truncate text-[12px] text-[var(--text-dim)]">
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
                        className="inline-flex items-center gap-1 text-[12.5px] font-medium text-[var(--text-muted)] hover:text-[var(--danger)]"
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
        ) : null}

        <div className="grid grid-cols-1 gap-4 desktop:grid-cols-[1fr_380px] [&>*]:min-w-0">
          <Card className="overflow-hidden">
            <div className="flex items-start justify-between gap-3 px-[18px] pb-3 pt-4">
              <CardTitle title={t("feed")} subtitle={t("feedHint")} />
              <Badge tone={counting ? "success" : "default"}>
                {counting ? t("live", { ago: ago(new Date(dataUpdatedAt).toISOString(), now) }) : tStatus(data.status)}
              </Badge>
            </div>
            {data.feed.length === 0 ? (
              <Empty text={t("noEntries")} />
            ) : (
              <div className="overflow-x-auto">
                <table className="app-table whitespace-nowrap">
                  <thead>
                    <tr>
                      <th className="!pl-[18px]">{t("col.article")}</th>
                      <th>{t("col.zone")}</th>
                      <th className="text-right">{t("col.qty")}</th>
                      <th>{t("col.person")}</th>
                      <th className="!pr-[18px] text-right">{t("col.time")}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.feed.map((f) => (
                      <tr key={f.id} className={cn("transition-colors", fresh.has(f.id) && "bg-[var(--success-muted)]")}>
                        <td className="!pl-[18px] font-medium">{f.productName}</td>
                        <td className="text-[var(--text-muted)]">{f.zoneName ?? "–"}</td>
                        <td className="text-right tabular-nums">
                          {f.qty} {f.unit === "BOTTLE" ? t("bottlesShort") : ""}
                        </td>
                        <td>
                          <span className="inline-flex items-center gap-2">
                            <span className="user-avatar !h-6 !w-6 !text-[9.5px]">{personInitials(f.userName)}</span>
                            <span className="text-[var(--text-muted)]">{f.userName}</span>
                          </span>
                        </td>
                        <td className="!pr-[18px] text-right text-[var(--text-dim)]">{ago(f.countedAt, serverNow)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Card>

          <div className="space-y-4">
            <Card>
              <div className="flex items-start justify-between gap-3 px-[18px] pb-1 pt-4">
                <CardTitle
                  title={t("people")}
                  subtitle={t("kpi.countersHint", { total: data.counters.length, entries: data.totals.entries })}
                />
                <Users className="h-4 w-4 text-[var(--text-dim)]" />
              </div>
              {data.counters.length === 0 ? (
                <Empty text={t("nobodyYet")} />
              ) : (
                <ul className="px-[18px] pb-2">
                  {data.counters.map((c, i) => (
                    <li
                      key={c.id}
                      className={cn("flex items-center gap-3 py-2.5", i > 0 && "border-t border-[var(--border-subtle)]")}
                    >
                      <span className="relative">
                        <span className="user-avatar !h-8 !w-8">{personInitials(c.name)}</span>
                        <span
                          className={cn(
                            "absolute -bottom-0.5 -right-0.5 h-2.5 w-2.5 rounded-full border-2 border-[var(--card)]",
                            c.active ? "bg-[var(--success-dot)]" : "bg-[var(--border-strong)]"
                          )}
                          title={c.active ? t("active") : t("idle")}
                        />
                      </span>
                      <div className="min-w-0 flex-1">
                        <div className="truncate text-[13px] font-medium">{c.name}</div>
                        <div className="truncate text-[12px] text-[var(--text-dim)]">
                          {c.zones.map((z) => z || t("noZone")).join(", ")} · {ago(c.lastAt, serverNow)}
                        </div>
                      </div>
                      <div className="text-right">
                        <div className="text-[13px] font-semibold tabular-nums">{c.articles}</div>
                        <div className="text-[11px] text-[var(--text-dim)]">{t("articles")}</div>
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </Card>

            {data.doubles.length > 0 ? (
              <Card className="border-[#f3e2c6]">
                <div className="flex items-start gap-3 px-[18px] pb-2 pt-4">
                  <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-[8px] border border-[#f3e2c6] bg-[var(--warning-muted)] text-[var(--warning)]">
                    <AlertTriangle className="h-4 w-4" />
                  </span>
                  <CardTitle title={t("doubles")} subtitle={t("doublesHint")} />
                </div>
                <ul className="px-[18px] pb-3">
                  {data.doubles.map((d, i) => (
                    <li
                      key={`${d.itemId}-${d.zoneName}`}
                      className={cn("py-2.5", i > 0 && "border-t border-[var(--border-subtle)]")}
                    >
                      <div className="text-[13px] font-medium">
                        {d.productName}
                        <span className="ml-1.5 text-[12px] font-normal text-[var(--text-dim)]">
                          {d.zoneName ?? t("noZone")}
                        </span>
                      </div>
                      <ul className="mt-1 space-y-1">
                        {d.entries.map((e) => (
                          <li key={e.id} className="flex items-center justify-between gap-2 text-[12.5px]">
                            <span className="text-[var(--text-muted)]">
                              {e.userName}: <b className="tabular-nums text-[var(--text)]">{e.qty}</b>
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
                                className="inline-flex items-center gap-1 text-[12px] font-medium text-[var(--danger)]"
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
          </div>
        </div>
      </div>
    </AppShell>
  );
}

function Empty({ text }: { text: string }) {
  return <div className="px-4 py-8 text-center text-[13px] text-[var(--text-dim)]">{text}</div>;
}
