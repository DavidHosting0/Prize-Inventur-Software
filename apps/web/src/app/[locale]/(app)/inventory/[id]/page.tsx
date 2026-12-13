"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { useSession } from "next-auth/react";
import { useParams } from "next/navigation";
import { useMemo, useState } from "react";
import {
  Radio,
  Smartphone,
  CheckCircle2,
  ClipboardCheck,
  RotateCcw,
  XCircle,
  FileDown,
  FileSpreadsheet,
  ShieldCheck,
  PieChart,
} from "lucide-react";
import { AppShell } from "@/components/app-shell";
import { Badge, Button, Input, Select, cn } from "@prize/ui";
import { formatMoney, toNumber } from "@/lib/money";
import { HotelLink } from "@/components/hotel-link";
import { DataTablePanel } from "@/components/data-table-panel";
import { InlineAlert } from "@/components/inline-alert";
import { InventoryQtyControls } from "@/components/inventory-qty-controls";
import {
  InventoryZoneSelect,
  useInventoryZone,
  type InventoryZoneOption,
} from "@/components/inventory-zone-select";
import {
  HardwareBarcodeInput,
  BarcodeResolvePanel,
  UnknownBarcodeActions,
} from "@/components/barcode";
import { resolveBarcode } from "@/lib/barcode-client";
import { mlToBottleInput } from "@/lib/liquid-stock-format";
import {
  ADMIN_ROLE_CODES,
  DEFAULT_INVENTORY_SETTINGS,
  type InventorySettingsJson,
} from "@prize/types";

type CountProduct = {
  name: string;
  trackLiquid?: boolean;
  bottleContentMl?: string | number | null;
};

type CountItem = {
  id: string;
  productId: string;
  /** Null for blind counters while the count is open. */
  systemQty: string | null;
  countedQty: string | null;
  difference: string | null;
  valueDiff: string | null;
  round: number;
  recountRequired: boolean;
  reasonCode: string | null;
  reasonNote: string | null;
  reasonRequired: boolean;
  product: CountProduct;
};

type CountEntry = {
  id: string;
  itemId: string;
  productId: string | null;
  zoneId: string | null;
  zoneName: string | null;
  userId: string;
  userName: string;
  round: number;
  quantity: string;
  countedAt: string;
};

type Approval = {
  id: string;
  level: number;
  userName: string;
  valueDiffAbs: string;
  createdAt: string;
};

type TabKey = "uncounted" | "all" | "diffs" | "recount";

const ERROR_CODES = [
  "INVALID_QUANTITY",
  "UNCOUNTED_ITEMS_REMAIN",
  "REVIEW_REQUIRED",
  "COUNT_NOT_IN_PROGRESS",
  "COUNT_NOT_IN_REVIEW",
  "COUNT_ALREADY_CLOSED",
  "COUNT_NOT_FOUND",
  "COUNT_NOT_EDITABLE",
  "RECOUNT_PENDING",
  "FOUR_EYES_REQUIRED",
  "REASONS_MISSING",
  "HIGH_APPROVAL_REQUIRED",
  "INVALID_REASON",
  "ZONE_NOT_FOUND",
  "PRODUCT_NOT_FOUND",
] as const;

function displayQty(ml: number, product: CountProduct): number {
  if (product.trackLiquid && product.bottleContentMl != null) {
    return mlToBottleInput(ml, product.bottleContentMl);
  }
  return ml;
}

function mapError(code: string, t: (key: "errors.INVALID_QUANTITY") => string): string {
  if ((ERROR_CODES as readonly string[]).includes(code)) {
    return t(`errors.${code}` as "errors.INVALID_QUANTITY");
  }
  return code;
}

export default function InventoryDetailPage() {
  const t = useTranslations("inventory");
  const tb = useTranslations("barcode");
  const tc = useTranslations("common");
  const tn = useTranslations("nav");
  const params = useParams<{ id: string }>();
  const { data: session } = useSession();
  const qc = useQueryClient();
  const currency = session?.user?.currency ?? "CHF";
  const locale = session?.user?.hotelLocale ?? "de-CH";
  const permissions = session?.user?.permissions ?? [];
  const isAdmin = (ADMIN_ROLE_CODES as readonly string[]).includes(
    session?.user?.roleCode ?? ""
  );
  const canCreate =
    session?.user?.roleCode === "ADMIN" || permissions.includes("products.create");
  // Reviewers in the hotel, or management / group for large variances.
  const canManage =
    isAdmin ||
    permissions.includes("inventory.close") ||
    permissions.includes("inventory.approve_high");
  const canReports = isAdmin || permissions.includes("reports.view");

  const [message, setMessage] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [q, setQ] = useState("");
  const [tab, setTab] = useState<TabKey | null>(null);
  const [unknownCode, setUnknownCode] = useState<string | null>(null);
  const [current, setCurrent] = useState<{
    productId: string;
    itemId: string | null;
    name: string;
    barcode: string | null;
    /** Null in a blind count. */
    systemQty: number | null;
    trackLiquid: boolean;
    bottleContentMl: number | null;
  } | null>(null);
  const [qty, setQty] = useState(0);

  const { data: count, refetch } = useQuery({
    queryKey: ["inventory-count", params.id],
    queryFn: async () => {
      const res = await fetch(`/api/v1/inventory-counts/${params.id}`);
      if (!res.ok) throw new Error("Failed");
      return res.json();
    },
    // Several people count at once: keep their entries coming in.
    refetchInterval: (q) => {
      const status = (q.state.data as { status?: string } | undefined)?.status;
      return status === "IN_PROGRESS" || status === "DRAFT" ? 10000 : false;
    },
  });

  const settings: InventorySettingsJson =
    count?.inventorySettings ?? DEFAULT_INVENTORY_SETTINGS;
  const blind = Boolean(count?.blind);
  const zones: InventoryZoneOption[] = useMemo(
    () => count?.zones ?? [],
    [count?.zones]
  );
  const [zoneId, setZoneId] = useInventoryZone(session?.user?.hotelId, zones);
  const zoneName = zones.find((z) => z.id === zoneId)?.name ?? null;

  const countMutation = useMutation({
    mutationFn: async (input: {
      productId: string;
      countedQty: number;
      zoneId: string | null;
    }) => {
      const res = await fetch(`/api/v1/inventory-counts/${params.id}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "count", ...input }),
      });
      if (!res.ok) throw new Error((await res.json()).error);
      return res.json();
    },
    onSuccess: () => {
      setError(null);
      refetch();
    },
    onError: (e: Error) => setError(mapError(e.message, t)),
  });

  const actionMutation = useMutation({
    mutationFn: async (action: "review" | "reopen" | "close" | "cancel") => {
      const res = await fetch(`/api/v1/inventory-counts/${params.id}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action }),
      });
      if (!res.ok) throw new Error((await res.json()).error);
      return (await res.json()) as {
        status: string;
        recount?: number;
        awaitingHighApproval?: boolean;
      };
    },
    onSuccess: (result, action) => {
      setError(null);
      setNotice(null);
      if (action === "review" && result.recount && result.recount > 0) {
        setNotice(t("recountStarted", { n: result.recount }));
        setTab("recount");
      } else if (action === "close" && result.awaitingHighApproval) {
        setNotice(t("approvalRecorded"));
      } else {
        setTab(null);
      }
      qc.invalidateQueries({ queryKey: ["stock"] });
      qc.invalidateQueries({ queryKey: ["dashboard-summary"] });
      qc.invalidateQueries({ queryKey: ["inventory-counts"] });
      refetch();
    },
    onError: (e: Error) => setError(mapError(e.message, t)),
  });

  const reasonMutation = useMutation({
    mutationFn: async (input: {
      productId: string;
      reasonCode: string | null;
      reasonNote: string | null;
    }) => {
      const res = await fetch(`/api/v1/inventory-counts/${params.id}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "reason", ...input }),
      });
      if (!res.ok) throw new Error((await res.json()).error);
      return res.json();
    },
    onSuccess: () => {
      setError(null);
      refetch();
    },
    onError: (e: Error) => setError(mapError(e.message, t)),
  });

  const allItems: CountItem[] = count?.items ?? [];
  const entries: CountEntry[] = count?.entries ?? [];
  const approvals: Approval[] = count?.approvals ?? [];
  const counters: { id: string; name: string }[] = count?.counters ?? [];

  /** Entries of each line's current round. */
  const entriesByItem = useMemo(() => {
    const round = new Map(allItems.map((i) => [i.id, i.round]));
    const map = new Map<string, CountEntry[]>();
    for (const e of entries) {
      if (round.get(e.itemId) !== e.round) continue;
      const list = map.get(e.itemId) ?? [];
      list.push(e);
      map.set(e.itemId, list);
    }
    return map;
  }, [allItems, entries]);

  /** Zones each person counted in, for the people panel. */
  const counterZones = useMemo(() => {
    const map = new Map<string, Set<string>>();
    for (const e of entries) {
      const set = map.get(e.userId) ?? new Set<string>();
      set.add(e.zoneName ?? t("zoneNone"));
      map.set(e.userId, set);
    }
    return map;
  }, [entries, t]);

  const stats = useMemo(() => {
    const total = allItems.length;
    const counted = allItems.filter((i) => i.countedQty != null).length;
    // Lines waiting for a recount: their first count no longer applies.
    const diffs = allItems.filter(
      (i) =>
        !i.recountRequired &&
        i.difference != null &&
        Number(i.difference) !== 0
    );
    const valueDiffSum = diffs.reduce(
      (s, i) => s + Math.abs(toNumber(i.valueDiff ?? 0)),
      0
    );
    return {
      total,
      counted,
      uncounted: total - counted,
      diffs: diffs.length,
      recount: allItems.filter((i) => i.recountRequired).length,
      reasonsMissing: allItems.filter((i) => i.reasonRequired).length,
      valueDiffSum,
      pct: total > 0 ? Math.round((counted / total) * 100) : 0,
    };
  }, [allItems]);

  const status: string = count?.status ?? "";
  const inReview = status === "REVIEW";
  const activeTab: TabKey =
    tab ??
    (stats.recount > 0
      ? "recount"
      : inReview || status === "CLOSED"
        ? blind
          ? "all"
          : "diffs"
        : "uncounted");

  const items = useMemo(() => {
    let rows = allItems;
    if (activeTab === "uncounted") {
      rows = rows.filter((i) => i.countedQty == null);
    } else if (activeTab === "diffs") {
      rows = rows.filter(
        (i) => i.difference != null && Number(i.difference) !== 0
      );
    } else if (activeTab === "recount") {
      rows = rows.filter((i) => i.recountRequired);
    }
    if (!q.trim()) return rows;
    const needle = q.toLowerCase();
    return rows.filter((i) => i.product.name.toLowerCase().includes(needle));
  }, [allItems, activeTab, q]);

  /** What I already counted of an item in this zone in the current round. */
  function zoneQtyMl(item: CountItem | undefined): number {
    if (!item) return 0;
    const list = entriesByItem.get(item.id) ?? [];
    const own = list.find(
      (e) => (e.zoneId ?? null) === zoneId && e.userId === session?.user?.id
    );
    if (own) return toNumber(own.quantity);
    // Counted before zones were used: one total without zone.
    if (list.length === 0 && !zoneId && item.round === 1 && item.countedQty != null) {
      return toNumber(item.countedQty);
    }
    return 0;
  }

  /** What everybody else counted of an item (other zones and other people). */
  function otherZonesMl(itemId: string | null): number {
    if (!itemId) return 0;
    return (entriesByItem.get(itemId) ?? [])
      .filter(
        (e) =>
          (e.zoneId ?? null) !== zoneId || e.userId !== session?.user?.id
      )
      .reduce((s, e) => s + toNumber(e.quantity), 0);
  }

  function selectItem(item: CountItem) {
    const trackLiquid = Boolean(item.product.trackLiquid);
    const bottleContentMl =
      toNumber(item.product.bottleContentMl ?? 0) || null;
    // Never start from the book quantity: an untouched "save" must not
    // confirm the book stock. Start from this zone's last count, else 0.
    const countedMl = zoneQtyMl(item);
    const systemMl = item.systemQty != null ? toNumber(item.systemQty) : null;
    setCurrent({
      productId: item.productId,
      itemId: item.id,
      name: item.product.name,
      barcode: null,
      systemQty:
        systemMl == null
          ? null
          : trackLiquid
            ? mlToBottleInput(systemMl, bottleContentMl)
            : systemMl,
      trackLiquid,
      bottleContentMl,
    });
    setQty(
      trackLiquid ? mlToBottleInput(countedMl, bottleContentMl) : countedMl
    );
    setUnknownCode(null);
    setMessage(null);
    setError(null);
  }

  async function onScan(code: string) {
    setMessage(null);
    setUnknownCode(null);
    setError(null);
    // Case codes too: one scan of a case adds all its units.
    const result = await resolveBarcode(code, { packs: true });
    if (result.status === "unknown") {
      setUnknownCode(result.code);
      setCurrent(null);
      return;
    }
    if (result.status === "inactive") {
      setMessage(tb("productInactive"));
      setCurrent(null);
      return;
    }
    if (result.status !== "found") {
      setMessage(result.message);
      return;
    }
    const product = result.product;
    const item = allItems.find((i) => i.productId === product.id);
    const trackLiquid = Boolean(
      product.trackLiquid ?? item?.product?.trackLiquid
    );
    const bottleContentMl =
      toNumber(
        product.bottleContentMl ?? item?.product?.bottleContentMl ?? 0
      ) || null;
    const systemMl = blind
      ? null
      : item
        ? item.systemQty != null
          ? toNumber(item.systemQty)
          : null
        : toNumber(product.stockLevels?.[0]?.quantity ?? 0);
    const countedMl = zoneQtyMl(item);
    setCurrent({
      productId: product.id,
      itemId: item?.id ?? null,
      name: product.name,
      barcode: product.barcode ?? product.ean ?? null,
      systemQty:
        systemMl == null
          ? null
          : trackLiquid
            ? mlToBottleInput(systemMl, bottleContentMl)
            : systemMl,
      trackLiquid,
      bottleContentMl,
    });
    setQty(
      trackLiquid ? mlToBottleInput(countedMl, bottleContentMl) : countedMl
    );
    if (result.packQty > 1) {
      setQty((q) => Math.round((q + result.packQty) * 1000) / 1000);
    }
  }

  if (!count) {
    return (
      <AppShell
        title={t("title")}
        breadcrumbs={[{ label: tn("items.inventory"), href: "/inventory" }]}
      >
        <div className="text-sm text-[var(--text-muted)]">{tc("loading")}</div>
      </AppShell>
    );
  }

  const closed = status === "CLOSED";
  const cancelled = status === "CANCELLED";
  const counting = status === "IN_PROGRESS" || status === "DRAFT";
  const canEdit = counting;
  const awaitingHigh = Boolean(count.awaitingHighApproval);
  const canApproveHigh = Boolean(count.canApproveHigh);
  const fourEyesBlocked = settings.fourEyesApproval && Boolean(count.youCounted);
  const showCloseButton =
    canManage &&
    (inReview || (!settings.requireReviewBeforeClose && counting)) &&
    (!awaitingHigh || canApproveHigh);
  const reasonEditable = !blind && canManage && (inReview || counting);
  const showReasons = !blind && (inReview || closed || allItems.some((i) => i.reasonCode));
  const valueDiffAbs = approvals.find((a) => a.level === 1)?.valueDiffAbs;

  const closeButton = showCloseButton ? (
    <Button
      size="sm"
      variant="success"
      disabled={actionMutation.isPending || fourEyesBlocked || stats.recount > 0}
      title={fourEyesBlocked ? t("fourEyesHint") : undefined}
      onClick={() => {
        const label = awaitingHigh ? t("approveHigh") : t("closeCount");
        if (confirm(label + "?")) actionMutation.mutate("close");
      }}
    >
      {awaitingHigh ? (
        <ShieldCheck className="h-4 w-4" />
      ) : (
        <CheckCircle2 className="h-4 w-4" />
      )}
      {awaitingHigh ? t("approveHigh") : t("closeCount")}
    </Button>
  ) : null;

  const exportHref = (format: "pdf" | "xlsx") =>
    `/api/v1/inventory-counts/${params.id}/export?format=${format}`;

  const headerActions = (
    <>
      {canEdit ? (
        <HotelLink href={`/count/${params.id}`}>
          <Button size="sm" variant="secondary">
            <Smartphone className="h-4 w-4" />
            {t("countOnPhone")}
          </Button>
        </HotelLink>
      ) : null}
      {counting && !blind ? (
        <HotelLink href={`/inventory/${params.id}/live`}>
          <Button size="sm" variant="secondary">
            <Radio className="h-4 w-4" />
            {t("liveView")}
          </Button>
        </HotelLink>
      ) : null}
      {(counting || inReview) && canManage ? (
        <Button
          size="sm"
          variant="secondary"
          disabled={actionMutation.isPending}
          onClick={() => {
            if (confirm(t("cancelCountConfirm"))) {
              actionMutation.mutate("cancel");
            }
          }}
        >
          <XCircle className="h-4 w-4" />
          {t("cancelCount")}
        </Button>
      ) : null}
      {counting ? (
        <Button
          size="sm"
          variant="primary"
          disabled={actionMutation.isPending || stats.recount > 0}
          onClick={() => actionMutation.mutate("review")}
        >
          <ClipboardCheck className="h-4 w-4" />
          {t("submitReview")}
        </Button>
      ) : null}
      {inReview ? (
        <Button
          size="sm"
          variant="secondary"
          disabled={actionMutation.isPending}
          onClick={() => actionMutation.mutate("reopen")}
        >
          <RotateCcw className="h-4 w-4" />
          {t("reopenCount")}
        </Button>
      ) : null}
      {closeButton}
      <Badge tone={statusTone(status)}>
        {t(`status.${status}` as "status.IN_PROGRESS")}
      </Badge>
    </>
  );

  // With zones the line total is what the other zones counted plus this one.
  const otherMl = current ? otherZonesMl(current.itemId) : 0;
  const otherDisplay = current
    ? current.trackLiquid
      ? mlToBottleInput(otherMl, current.bottleContentMl)
      : otherMl
    : 0;
  const difference =
    current && current.systemQty != null
      ? otherDisplay + qty - current.systemQty
      : null;

  const subtitle = [
    t(`type.${count.type ?? "FULL"}` as "type.FULL"),
    count.periodKey ? t("period", { key: count.periodKey }) : null,
    `${t("centralWarehouse")}: ${count.warehouse?.name ?? "—"}`,
  ]
    .filter(Boolean)
    .join(" · ");

  const tabs = (
    [
      ["recount", t("tabRecount"), stats.recount],
      ["uncounted", t("tabUncounted"), stats.uncounted],
      ["all", t("tabAll"), stats.total],
      ["diffs", t("tabDiffs"), stats.diffs],
    ] as const
  ).filter(
    ([key, , n]) => !(blind && key === "diffs") && !(key === "recount" && n === 0)
  );

  return (
    <AppShell
      title={count.name}
      subtitle={subtitle}
      breadcrumbs={[
        { label: tn("items.inventory"), href: "/inventory" },
        { label: count.name },
      ]}
      actions={headerActions}
    >
      <div
        className={cn(
          "mb-4 grid gap-3",
          blind ? "sm:grid-cols-2" : "sm:grid-cols-4"
        )}
      >
        <Kpi
          label={t("kpiProgress")}
          value={`${stats.pct}%`}
          hint={t("progressLabel", {
            counted: stats.counted,
            total: stats.total,
          })}
        />
        <Kpi
          label={stats.recount > 0 ? t("tabRecount") : t("kpiUncounted")}
          value={String(stats.recount > 0 ? stats.recount : stats.uncounted)}
        />
        {blind ? null : (
          <>
            <Kpi label={t("kpiDiffs")} value={String(stats.diffs)} />
            <Kpi
              label={t("kpiValueDiff")}
              value={formatMoney(stats.valueDiffSum, currency, locale)}
            />
          </>
        )}
      </div>

      <div className="mb-4 flex flex-wrap items-center gap-x-6 gap-y-1 rounded-[var(--radius)] border border-[var(--border)] bg-[var(--card)] px-3 py-2 text-xs text-[var(--text-muted)]">
        <span>
          <span className="font-semibold text-[var(--text)]">{t("countedBy")}:</span>{" "}
          {counters.length === 0
            ? t("noCountersYet")
            : counters
                .map((c) => {
                  const z = [...(counterZones.get(c.id) ?? [])];
                  return zones.length > 0 && z.length > 0
                    ? `${c.name} (${z.join(", ")})`
                    : c.name;
                })
                .join(", ")}
        </span>
        {count.submittedBy ? (
          <span>
            <span className="font-semibold text-[var(--text)]">{t("submittedBy")}:</span>{" "}
            {count.submittedBy.name}
          </span>
        ) : null}
        {approvals.length > 0 ? (
          <span>
            <span className="font-semibold text-[var(--text)]">{t("approvals")}:</span>{" "}
            {approvals
              .map(
                (a) =>
                  `${a.userName} (${a.level === 2 ? t("approvalLevel2") : t("approvalLevel1")}, ${new Date(a.createdAt).toLocaleString(locale, { dateStyle: "short", timeStyle: "short" })})`
              )
              .join(", ")}
          </span>
        ) : null}
        {blind ? null : (
          <span className="ml-auto flex items-center gap-3">
            <a
              href={exportHref("pdf")}
              download
              className="inline-flex items-center gap-1 font-semibold text-[var(--primary)] hover:underline"
            >
              <FileDown className="h-3.5 w-3.5" />
              {t("exportPdf")}
            </a>
            <a
              href={exportHref("xlsx")}
              download
              className="inline-flex items-center gap-1 font-semibold text-[var(--primary)] hover:underline"
            >
              <FileSpreadsheet className="h-3.5 w-3.5" />
              {t("exportExcel")}
            </a>
          </span>
        )}
      </div>

      {blind ? <InlineAlert tone="info">{t("blindHint")}</InlineAlert> : null}
      {cancelled ? (
        <InlineAlert tone="warning">{t("cancelledHint")}</InlineAlert>
      ) : null}
      {closed && count.snapshot && !blind ? (
        <InlineAlert tone="info">
          <span>
            {t("snapshotHint", {
              value: formatMoney(toNumber(count.snapshot.totalValue), currency, locale),
              n: count.snapshot._count.lines,
            })}
          </span>
          {canReports ? (
            <HotelLink
              href={`/inventory/${count.id}/consumption`}
              className="ml-2 inline-flex items-center gap-1 font-semibold text-[var(--primary)] hover:underline"
            >
              <PieChart className="h-3.5 w-3.5" />
              {t("openConsumption")}
            </HotelLink>
          ) : null}
        </InlineAlert>
      ) : null}
      {notice ? <InlineAlert tone="info">{notice}</InlineAlert> : null}
      {stats.recount > 0 && canEdit && !notice ? (
        <InlineAlert tone="warning">{t("recountHint", { n: stats.recount })}</InlineAlert>
      ) : null}
      {awaitingHigh ? (
        <InlineAlert tone="info">
          {t("awaitingHighApproval", {
            amount: formatMoney(toNumber(valueDiffAbs ?? 0), currency, locale),
          })}
        </InlineAlert>
      ) : null}
      {inReview && canManage && fourEyesBlocked ? (
        <InlineAlert tone="info">{t("fourEyesHint")}</InlineAlert>
      ) : null}
      {inReview && canManage && stats.reasonsMissing > 0 ? (
        <InlineAlert tone="warning">
          {t("reasonsMissingHint", { n: stats.reasonsMissing })}
        </InlineAlert>
      ) : null}
      {error ? <InlineAlert>{error}</InlineAlert> : null}

      {canEdit ? (
        <div className="mb-3 flex max-w-xl flex-wrap items-center gap-3">
          <div className="w-full max-w-sm">
            <HardwareBarcodeInput onScan={onScan} placeholder={tb("scanOrType")} />
          </div>
          <InventoryZoneSelect
            zones={zones}
            value={zoneId}
            onChange={(id) => {
              setZoneId(id);
              setCurrent(null);
            }}
            label={t("zoneLabel")}
            noneLabel={t("zoneNone")}
          />
        </div>
      ) : null}
      {message ? <InlineAlert>{message}</InlineAlert> : null}
      {unknownCode ? (
        <div className="mb-3 max-w-md">
          <UnknownBarcodeActions
            code={unknownCode}
            canCreate={canCreate}
            returnTo={`/inventory/${params.id}`}
            onCancel={() => setUnknownCode(null)}
          />
        </div>
      ) : null}
      {current && canEdit ? (
        <div className="mb-4 max-w-md">
          <BarcodeResolvePanel
            productName={current.name}
            barcode={current.barcode}
            locationLabel={zoneName ?? count.warehouse?.name}
            systemQty={current.systemQty}
            countedQty={qty}
            difference={difference}
          >
            {otherDisplay > 0 ? (
              <div className="mb-2 text-xs text-[var(--text-muted)]">
                {t("otherZones", { qty: Number(otherDisplay.toFixed(3)) })}
              </div>
            ) : null}
            <InventoryQtyControls
              qty={qty}
              onChange={setQty}
              confirming={countMutation.isPending}
              confirmLabel={t("saveNext")}
              trackLiquid={current.trackLiquid}
              presets={settings.liquidPresets}
              step={settings.liquidStep}
              unitLabel={t("bottlesUnit")}
              bottleContentMl={current.bottleContentMl}
              showMl={settings.showMlAlongsideBottles}
              fullBottlesLabel={t("fullBottles")}
              openBottleLabel={t("openBottle")}
              onConfirm={async () => {
                await countMutation.mutateAsync({
                  productId: current.productId,
                  countedQty: qty,
                  zoneId,
                });
                setCurrent(null);
                setQty(0);
                setMessage(null);
              }}
            />
          </BarcodeResolvePanel>
        </div>
      ) : null}

      <DataTablePanel
        title={t("title")}
        toolbar={
          <div className="flex flex-wrap items-center gap-2">
            {tabs.map(([key, label, n]) => (
              <button
                key={key}
                type="button"
                onClick={() => setTab(key)}
                className={cn(
                  "rounded-[var(--radius-sm)] border px-2.5 py-1 text-xs font-semibold transition-colors",
                  activeTab === key
                    ? "border-[var(--primary)] bg-[var(--primary-muted)] text-[var(--primary)]"
                    : "border-[var(--border)] text-[var(--text-muted)] hover:text-[var(--text)]"
                )}
              >
                {label} ({n})
              </button>
            ))}
          </div>
        }
        toolbarRight={
          <Input
            className="w-48"
            placeholder={tc("search")}
            value={q}
            onChange={(e) => setQ(e.target.value)}
          />
        }
        empty={items.length === 0 ? tc("noRows") : undefined}
      >
        {items.length > 0 ? (
          <table className="app-table">
            <thead>
              <tr>
                <th>{tc("product")}</th>
                {blind ? null : <th>{t("systemQty")}</th>}
                <th>{t("counted")}</th>
                {blind ? null : <th>{t("difference")}</th>}
                {blind ? null : <th>{t("valueDiff")}</th>}
                {showReasons ? <th>{t("reason")}</th> : null}
              </tr>
            </thead>
            <tbody>
              {items.map((item) => {
                const systemDisplay =
                  item.systemQty != null
                    ? displayQty(toNumber(item.systemQty), item.product)
                    : null;
                const countedDisplay =
                  item.countedQty != null
                    ? displayQty(toNumber(item.countedQty), item.product)
                    : null;
                const itemEntries = entriesByItem.get(item.id) ?? [];
                const showBreakdown =
                  itemEntries.length > 1 ||
                  (itemEntries.length === 1 && itemEntries[0]!.zoneId != null);
                const hasDiff =
                  item.difference != null && Number(item.difference) !== 0;
                const active = current?.productId === item.productId;
                return (
                  <tr
                    key={item.id}
                    data-kbd-active={active ? "true" : undefined}
                    className={canEdit ? "cursor-pointer" : undefined}
                    onClick={() => {
                      if (canEdit) selectItem(item);
                    }}
                  >
                    <td className="font-medium">
                      {item.product.name}
                      {item.product.trackLiquid ? (
                        <span className="ml-1 text-xs text-[var(--text-dim)]">
                          ({t("countInBottles")})
                        </span>
                      ) : null}
                      {item.recountRequired ? (
                        <Badge tone="warning" className="ml-2">
                          {t("recountBadge")}
                        </Badge>
                      ) : item.round > 1 ? (
                        <Badge className="ml-2">{t("recountedBadge")}</Badge>
                      ) : null}
                    </td>
                    {blind ? null : (
                      <td className="tabular-nums">{systemDisplay ?? "—"}</td>
                    )}
                    <td className="tabular-nums">
                      {item.recountRequired
                        ? "—"
                        : countedDisplay != null
                          ? countedDisplay
                          : "—"}
                      {showBreakdown && !item.recountRequired ? (
                        <div className="text-[11px] text-[var(--text-dim)]">
                          {itemEntries
                            .map(
                              (e) =>
                                `${e.zoneName ?? t("zoneNone")} ${displayQty(toNumber(e.quantity), item.product)}`
                            )
                            .join(" · ")}
                        </div>
                      ) : null}
                    </td>
                    {blind ? null : (
                      <td
                        className={cn(
                          "tabular-nums",
                          hasDiff ? "text-[var(--warning)]" : undefined
                        )}
                      >
                        {item.difference != null && !item.recountRequired
                          ? displayQty(toNumber(item.difference), item.product)
                          : "—"}
                      </td>
                    )}
                    {blind ? null : (
                      <td className="tabular-nums">
                        {item.valueDiff != null && !item.recountRequired
                          ? formatMoney(toNumber(item.valueDiff), currency, locale)
                          : "—"}
                      </td>
                    )}
                    {showReasons ? (
                      <td
                        className="min-w-[14rem]"
                        onClick={(e) => e.stopPropagation()}
                      >
                        {hasDiff && reasonEditable && !item.recountRequired ? (
                          <ReasonEditor
                            item={item}
                            reasons={settings.varianceReasons}
                            placeholder={t("reasonNone")}
                            notePlaceholder={t("reasonNote")}
                            required={item.reasonRequired}
                            disabled={reasonMutation.isPending}
                            onSave={(reasonCode, reasonNote) =>
                              reasonMutation.mutate({
                                productId: item.productId,
                                reasonCode,
                                reasonNote,
                              })
                            }
                          />
                        ) : (
                          <span className="text-xs text-[var(--text-muted)]">
                            {[item.reasonCode, item.reasonNote]
                              .filter(Boolean)
                              .join(": ") || (hasDiff ? "—" : "")}
                          </span>
                        )}
                      </td>
                    ) : null}
                  </tr>
                );
              })}
            </tbody>
          </table>
        ) : null}
      </DataTablePanel>
    </AppShell>
  );
}

function ReasonEditor({
  item,
  reasons,
  placeholder,
  notePlaceholder,
  required,
  disabled,
  onSave,
}: {
  item: CountItem;
  reasons: string[];
  placeholder: string;
  notePlaceholder: string;
  required: boolean;
  disabled: boolean;
  onSave: (reasonCode: string | null, reasonNote: string | null) => void;
}) {
  const [note, setNote] = useState(item.reasonNote ?? "");
  const options =
    item.reasonCode && !reasons.includes(item.reasonCode)
      ? [item.reasonCode, ...reasons]
      : reasons;
  return (
    <div className="flex flex-col gap-1">
      <Select
        className={cn(
          "h-8 text-xs",
          required ? "border-[var(--warning)]" : undefined
        )}
        value={item.reasonCode ?? ""}
        disabled={disabled}
        onChange={(e) => onSave(e.target.value || null, note.trim() || null)}
      >
        <option value="">{placeholder}</option>
        {options.map((r) => (
          <option key={r} value={r}>
            {r}
          </option>
        ))}
      </Select>
      {item.reasonCode ? (
        <Input
          className="h-8 text-xs"
          placeholder={notePlaceholder}
          value={note}
          maxLength={500}
          disabled={disabled}
          onChange={(e) => setNote(e.target.value)}
          onBlur={() => {
            if ((item.reasonNote ?? "") !== note.trim()) {
              onSave(item.reasonCode, note.trim() || null);
            }
          }}
        />
      ) : null}
    </div>
  );
}

function statusTone(status: string): "success" | "warning" | "danger" | "default" {
  if (status === "CLOSED") return "success";
  if (status === "REVIEW") return "warning";
  if (status === "IN_PROGRESS" || status === "DRAFT") return "warning";
  if (status === "CANCELLED") return "danger";
  return "default";
}

function Kpi({
  label,
  value,
  hint,
}: {
  label: string;
  value: string;
  hint?: string;
}) {
  return (
    <div className="rounded-[var(--radius)] border border-[var(--border)] bg-[var(--card)] px-3 py-2.5 shadow-[var(--shadow-sm)]">
      <div className="text-[10px] font-semibold uppercase tracking-wider text-[var(--text-dim)]">
        {label}
      </div>
      <div className="mt-0.5 text-lg font-semibold tabular-nums text-[var(--text)]">
        {value}
      </div>
      {hint ? (
        <div className="mt-0.5 text-[11px] text-[var(--text-muted)]">{hint}</div>
      ) : null}
    </div>
  );
}
