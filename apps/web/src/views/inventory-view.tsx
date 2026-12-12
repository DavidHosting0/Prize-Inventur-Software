"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { useSession } from "next-auth/react";
import { useMemo, useState, type MouseEvent } from "react";
import {
  ArrowRight,
  CalendarCheck,
  CalendarClock,
  ClipboardList,
  Plus,
  User,
  Warehouse,
} from "lucide-react";
import { AppShell } from "@/components/app-shell";
import { InlineAlert } from "@/components/inline-alert";
import { useHotelSection } from "@/components/hotel-section-provider";
import { Badge, Button, Card, CardBody, CardHeader, Input, Label, cn } from "@prize/ui";
import { INVENTORY_COUNT_TYPES, type InventoryCountTypeCode } from "@prize/types";

type InventoryCountRow = {
  id: string;
  name: string;
  status: string;
  type?: InventoryCountTypeCode;
  periodKey?: string | null;
  schedule?: { id: string; name: string } | null;
  awaitingHighApproval?: boolean;
  createdAt: string;
  startedAt: string | null;
  closedAt: string | null;
  warehouse: { id: string; name: string; code: string } | null;
  createdBy: { id: string; name: string | null; email: string } | null;
  _count: { items: number };
  progress?: {
    recountCount?: number;
    itemCount: number;
    countedCount: number;
    /** Null while the count is open for blind counters. */
    diffCount: number | null;
    valueDiffSum: number | null;
  };
};

const ACTIVE_STATUSES = new Set(["DRAFT", "IN_PROGRESS", "REVIEW"]);

type DueInventory = {
  scheduleId: string;
  scheduleName: string;
  type: InventoryCountTypeCode;
  frequency: string;
  periodKey: string;
  dueAt: string;
  status: "DUE" | "OVERDUE" | "IN_PROGRESS" | "REVIEW";
  countId: string | null;
};

type Planning = {
  due: DueInventory[];
  cycle: {
    totalDue: number;
    maxItems: number;
    items: { productId: string; name: string; abc: "A" | "B" | "C" }[];
  };
  categories: { id: string; name: string; productCount: number }[];
};

const CREATE_ERRORS = new Set([
  "PARTIAL_SCOPE_REQUIRED",
  "NOTHING_DUE",
  "NO_PRODUCTS",
  "COUNT_EXISTS_FOR_PERIOD",
  "PERIOD_NOT_OPEN",
  "SCHEDULE_NOT_FOUND",
]);

function statusTone(status: string): "success" | "warning" | "danger" | "default" {
  if (status === "CLOSED") return "success";
  if (status === "IN_PROGRESS" || status === "REVIEW") return "warning";
  if (status === "CANCELLED") return "danger";
  return "default";
}

function formatDate(
  value: string | null | undefined,
  locale: string,
  withTime = false
) {
  if (!value) return "—";
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return "—";
  return d.toLocaleString(locale, {
    day: "2-digit",
    month: "short",
    year: "numeric",
    ...(withTime
      ? { hour: "2-digit", minute: "2-digit" }
      : {}),
  });
}

function periodLabel(c: InventoryCountRow, locale: string) {
  const anchor = c.closedAt ?? c.startedAt ?? c.createdAt;
  const d = new Date(anchor);
  if (Number.isNaN(d.getTime())) return c.name;
  const quarter = Math.floor(d.getMonth() / 3) + 1;
  return `Q${quarter} ${d.getFullYear()} · ${d.toLocaleDateString(locale, {
    day: "2-digit",
    month: "long",
    year: "numeric",
  })}`;
}

function groupByYear(items: InventoryCountRow[]) {
  const map = new Map<string, InventoryCountRow[]>();
  for (const c of items) {
    const year = new Date(c.closedAt ?? c.startedAt ?? c.createdAt)
      .getFullYear()
      .toString();
    const list = map.get(year) ?? [];
    list.push(c);
    map.set(year, list);
  }
  return [...map.entries()].sort((a, b) => Number(b[0]) - Number(a[0]));
}

export default function InventoryPage() {
  const t = useTranslations("inventory");
  const tc = useTranslations("common");
  const tn = useTranslations("nav");
  const { data: session } = useSession();
  const { navigateAppPath } = useHotelSection();
  const qc = useQueryClient();
  const dateLocale = session?.user?.hotelLocale ?? "de-CH";

  const [name, setName] = useState(() => {
    const today = new Date().toLocaleDateString(dateLocale, {
      day: "2-digit",
      month: "long",
      year: "numeric",
    });
    return `${t("defaultNamePrefix")} ${today}`;
  });
  const [error, setError] = useState<string | null>(null);
  const [type, setType] = useState<InventoryCountTypeCode>("FULL");
  const [categoryIds, setCategoryIds] = useState<string[]>([]);

  const lists = useQuery({
    queryKey: ["inventory-counts"],
    queryFn: async () => (await fetch("/api/v1/inventory-counts")).json(),
  });

  const planningQuery = useQuery({
    queryKey: ["inventory-planning"],
    queryFn: async () => {
      const res = await fetch("/api/v1/inventory-counts/planning");
      if (!res.ok) throw new Error("Failed");
      return (await res.json()) as Planning;
    },
  });
  const planning = planningQuery.data;

  const createMutation = useMutation({
    mutationFn: async (body: Record<string, unknown>) => {
      const res = await fetch("/api/v1/inventory-counts", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      if (!res.ok) throw new Error((await res.json()).error ?? t("createFailed"));
      return res.json();
    },
    onSuccess: (count: { id: string }) => {
      qc.invalidateQueries({ queryKey: ["inventory-counts"] });
      qc.invalidateQueries({ queryKey: ["inventory-planning"] });
      navigateAppPath(`/inventory/${count.id}`);
    },
    onError: (e: Error) =>
      setError(
        CREATE_ERRORS.has(e.message)
          ? t(`errors.${e.message}` as "errors.NOTHING_DUE")
          : e.message
      ),
  });

  const cycleByClass = useMemo(() => {
    const counts = { A: 0, B: 0, C: 0 };
    for (const i of planning?.cycle.items ?? []) counts[i.abc] += 1;
    return counts;
  }, [planning]);
  const canStart =
    !createMutation.isPending &&
    Boolean(name.trim()) &&
    (type !== "PARTIAL" || categoryIds.length > 0) &&
    (type !== "CYCLE" || (planning?.cycle.items.length ?? 0) > 0);

  const items: InventoryCountRow[] = lists.data?.items ?? [];
  const staleOpenDays =
    lists.data?.inventorySettings?.staleOpenDays ?? 14;
  const active = useMemo(
    () => items.filter((c) => ACTIVE_STATUSES.has(c.status)),
    [items]
  );
  const history = useMemo(
    () => items.filter((c) => !ACTIVE_STATUSES.has(c.status)),
    [items]
  );
  const historyByYear = useMemo(() => groupByYear(history), [history]);

  return (
    <AppShell
      title={t("title")}
      subtitle={t("subtitle")}
      breadcrumbs={[{ label: tn("items.inventory") }]}
    >
      {error ? <InlineAlert className="mb-4">{error}</InlineAlert> : null}

      <div className="mb-5 grid gap-3 sm:grid-cols-3">
        <div className="rounded-[var(--radius)] border border-[var(--border)] bg-[var(--card)] px-4 py-3 shadow-[var(--shadow-sm)]">
          <div className="text-[10px] font-semibold uppercase tracking-wider text-[var(--text-dim)]">
            {t("stats.active")}
          </div>
          <div className="mt-1 text-2xl font-semibold tabular-nums text-[var(--text)]">
            {active.length}
          </div>
        </div>
        <div className="rounded-[var(--radius)] border border-[var(--border)] bg-[var(--card)] px-4 py-3 shadow-[var(--shadow-sm)]">
          <div className="text-[10px] font-semibold uppercase tracking-wider text-[var(--text-dim)]">
            {t("stats.closed")}
          </div>
          <div className="mt-1 text-2xl font-semibold tabular-nums text-[var(--text)]">
            {history.filter((c) => c.status === "CLOSED").length}
          </div>
        </div>
        <div className="rounded-[var(--radius)] border border-[var(--border)] bg-[var(--card)] px-4 py-3 shadow-[var(--shadow-sm)]">
          <div className="text-[10px] font-semibold uppercase tracking-wider text-[var(--text-dim)]">
            {t("stats.cadence")}
          </div>
          <div className="mt-1 text-sm font-medium leading-snug text-[var(--text)]">
            {t("stats.cadenceHint")}
          </div>
        </div>
      </div>

      {planning && planning.due.length > 0 ? (
        <section className="mb-6">
          <div className="mb-2 flex items-baseline justify-between gap-3">
            <h2 className="text-sm font-semibold text-[var(--text)]">
              {t("dueTitle")}
            </h2>
            <p className="text-xs text-[var(--text-muted)]">{t("dueHint")}</p>
          </div>
          <ul className="overflow-hidden rounded-[var(--radius)] border border-[var(--border)] bg-[var(--card)] shadow-[var(--shadow-sm)]">
            {planning.due.map((d, idx) => (
              <li
                key={`${d.scheduleId}-${d.periodKey}`}
                className={cn(
                  "flex flex-wrap items-center gap-3 px-4 py-3",
                  idx > 0 ? "border-t border-[var(--border-subtle)]" : undefined
                )}
              >
                <CalendarCheck className="h-5 w-5 shrink-0 text-[var(--text-dim)]" />
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-sm font-semibold text-[var(--text)]">
                      {d.scheduleName} · {d.periodKey}
                    </span>
                    <Badge tone={d.status === "OVERDUE" ? "danger" : "warning"}>
                      {t(`calendarStatus.${d.status}` as "calendarStatus.DUE")}
                    </Badge>
                  </div>
                  <div className="mt-0.5 text-xs text-[var(--text-muted)]">
                    {t(`type.${d.type}` as "type.FULL")} ·{" "}
                    {t("dueBy", { date: formatDate(d.dueAt, dateLocale) })}
                  </div>
                </div>
                {d.countId ? (
                  <Button
                    size="sm"
                    variant="secondary"
                    onClick={() => navigateAppPath(`/inventory/${d.countId}`)}
                  >
                    {t("open")}
                    <ArrowRight className="h-3.5 w-3.5" />
                  </Button>
                ) : (
                  <Button
                    size="sm"
                    variant="success"
                    disabled={createMutation.isPending}
                    onClick={() => {
                      setError(null);
                      createMutation.mutate({
                        name: `${d.scheduleName} ${d.periodKey}`,
                        scheduleId: d.scheduleId,
                        periodKey: d.periodKey,
                      });
                    }}
                  >
                    <Plus className="h-4 w-4" />
                    {t("start")}
                  </Button>
                )}
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      {active.length > 0 ? (
        <section className="mb-6">
          <div className="mb-2 flex items-baseline justify-between gap-3">
            <h2 className="text-sm font-semibold text-[var(--text)]">
              {t("activeTitle")}
            </h2>
            <p className="text-xs text-[var(--text-muted)]">{t("activeHint")}</p>
          </div>
          <div className="space-y-3">
            {active.map((c) => (
              <ActiveCountCard
                key={c.id}
                count={c}
                dateLocale={dateLocale}
                openLabel={t("open")}
                statusLabel={t(`status.${c.status}` as "status.IN_PROGRESS")}
                typeLabel={t(`type.${c.type ?? "FULL"}` as "type.FULL")}
                extraBadges={[
                  ...(c.progress?.recountCount
                    ? [{ tone: "warning" as const, label: t("recountBadgeCount", { n: c.progress.recountCount }) }]
                    : []),
                  ...(c.awaitingHighApproval
                    ? [{ tone: "primary" as const, label: t("awaitingHighBadge") }]
                    : []),
                ]}
                startedLabel={t("startedAt")}
                staleOpenDays={staleOpenDays}
                progressLabel={t("progressLabel", {
                  counted: c.progress?.countedCount ?? 0,
                  total: c.progress?.itemCount ?? c._count?.items ?? 0,
                })}
                diffLabel={
                  c.progress?.diffCount == null
                    ? null
                    : t("diffLabel", { count: c.progress.diffCount })
                }
                staleLabel={t("staleWarning", { days: staleOpenDays })}
                onOpen={() => navigateAppPath(`/inventory/${c.id}`)}
              />
            ))}
          </div>
        </section>
      ) : null}

      <Card className="mb-6">
        <CardHeader>
          <div>
            <div className="text-sm font-semibold text-[var(--text)]">
              {t("startPanelTitle")}
            </div>
            <p className="mt-0.5 text-xs text-[var(--text-muted)]">
              {t("startPanelHint")}
            </p>
          </div>
        </CardHeader>
        <CardBody className="space-y-4">
          <div className="flex flex-wrap gap-2" role="radiogroup" aria-label={t("typeLabel")}>
            {INVENTORY_COUNT_TYPES.map((key) => (
              <button
                key={key}
                type="button"
                role="radio"
                aria-checked={type === key}
                onClick={() => setType(key)}
                className={cn(
                  "rounded-[var(--radius-sm)] border px-3 py-2 text-left transition-colors",
                  type === key
                    ? "border-[var(--primary)] bg-[var(--primary-muted)]"
                    : "border-[var(--border)] hover:border-[var(--primary)]"
                )}
              >
                <div
                  className={cn(
                    "text-sm font-semibold",
                    type === key ? "text-[var(--primary)]" : "text-[var(--text)]"
                  )}
                >
                  {t(`type.${key}` as "type.FULL")}
                </div>
                <div className="mt-0.5 max-w-[16rem] text-[11px] text-[var(--text-muted)]">
                  {t(`typeHint.${key}` as "typeHint.FULL")}
                </div>
              </button>
            ))}
          </div>

          {type === "PARTIAL" ? (
            <div className="space-y-1.5">
              <Label>{t("categoriesLabel")}</Label>
              <div className="flex flex-wrap gap-1.5">
                {(planning?.categories ?? []).map((c) => {
                  const on = categoryIds.includes(c.id);
                  return (
                    <button
                      key={c.id}
                      type="button"
                      aria-pressed={on}
                      onClick={() =>
                        setCategoryIds((ids) =>
                          on ? ids.filter((x) => x !== c.id) : [...ids, c.id]
                        )
                      }
                      className={cn(
                        "rounded-full border px-2.5 py-1 text-xs font-medium transition-colors",
                        on
                          ? "border-[var(--primary)] bg-[var(--primary-muted)] text-[var(--primary)]"
                          : "border-[var(--border)] text-[var(--text-muted)] hover:text-[var(--text)]"
                      )}
                    >
                      {c.name} ({c.productCount})
                    </button>
                  );
                })}
              </div>
            </div>
          ) : null}

          {type === "CYCLE" ? (
            <div className="rounded-[var(--radius-sm)] border border-[var(--border)] bg-[var(--bg-elevated)] px-3 py-2 text-xs text-[var(--text-muted)]">
              {planning ? (
                planning.cycle.items.length === 0 ? (
                  t("cycleNothingDue")
                ) : (
                  <>
                    <div className="font-medium text-[var(--text)]">
                      {t("cyclePreview", {
                        n: planning.cycle.items.length,
                        total: planning.cycle.totalDue,
                        a: cycleByClass.A,
                        b: cycleByClass.B,
                        c: cycleByClass.C,
                      })}
                    </div>
                    <div className="mt-1 line-clamp-2">
                      {planning.cycle.items
                        .slice(0, 12)
                        .map((i) => `${i.name} (${i.abc})`)
                        .join(", ")}
                      {planning.cycle.items.length > 12 ? " …" : ""}
                    </div>
                  </>
                )
              ) : (
                tc("loading")
              )}
            </div>
          ) : null}

          <div className="flex flex-wrap items-end gap-3">
          <div className="min-w-[240px] flex-1 space-y-1.5">
            <Label htmlFor="inventory-name">{t("nameLabel")}</Label>
            <Input
              id="inventory-name"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder={t("namePlaceholder")}
            />
          </div>
          <Button
            variant="success"
            size="lg"
            onClick={() => {
              setError(null);
              createMutation.mutate({
                name,
                type,
                ...(type === "PARTIAL" ? { categoryIds } : {}),
              });
            }}
            disabled={!canStart}
          >
            <Plus className="h-4 w-4" />
            {createMutation.isPending ? tc("loading") : t("start")}
          </Button>
          </div>
        </CardBody>
      </Card>

      <section>
        <div className="mb-3 flex items-end justify-between gap-3 border-b border-[var(--border)] pb-2">
          <div>
            <h2 className="text-sm font-semibold text-[var(--text)]">
              {t("historyTitle")}
            </h2>
            <p className="mt-0.5 text-xs text-[var(--text-muted)]">
              {t("historyHint")}
            </p>
          </div>
          <span className="text-xs tabular-nums text-[var(--text-dim)]">
            {t("historyCount", { count: history.length })}
          </span>
        </div>

        {lists.isLoading ? (
          <div className="rounded-[var(--radius)] border border-[var(--border)] bg-[var(--card)] px-4 py-12 text-center text-sm text-[var(--text-muted)]">
            {tc("loading")}
          </div>
        ) : history.length === 0 && active.length === 0 ? (
          <div className="rounded-[var(--radius)] border border-dashed border-[var(--border)] bg-[var(--card)] px-6 py-14 text-center">
            <ClipboardList className="mx-auto h-8 w-8 text-[var(--text-dim)]" />
            <p className="mt-3 text-sm font-medium text-[var(--text)]">
              {t("emptyTitle")}
            </p>
            <p className="mx-auto mt-1 max-w-md text-xs text-[var(--text-muted)]">
              {t("emptyHint")}
            </p>
          </div>
        ) : history.length === 0 ? (
          <div className="rounded-[var(--radius)] border border-[var(--border)] bg-[var(--card)] px-4 py-8 text-center text-sm text-[var(--text-muted)]">
            {t("noHistory")}
          </div>
        ) : (
          <div className="space-y-6">
            {historyByYear.map(([year, rows]) => (
              <div key={year}>
                <div className="mb-2 flex items-center gap-2">
                  <span className="text-xs font-semibold uppercase tracking-wider text-[var(--text-dim)]">
                    {year}
                  </span>
                  <span className="h-px flex-1 bg-[var(--border)]" />
                  <span className="text-[10px] tabular-nums text-[var(--text-dim)]">
                    {rows.length}
                  </span>
                </div>
                <ul className="overflow-hidden rounded-[var(--radius)] border border-[var(--border)] bg-[var(--card)] shadow-[var(--shadow-sm)]">
                  {rows.map((c, idx) => (
                    <li
                      key={c.id}
                      className={
                        idx > 0
                          ? "border-t border-[var(--border-subtle)]"
                          : undefined
                      }
                    >
                      <HistoryCountRow
                        count={c}
                        dateLocale={dateLocale}
                        openLabel={t("open")}
                        statusLabel={t(`status.${c.status}` as "status.CLOSED")}
                        period={`${t(`type.${c.type ?? "FULL"}` as "type.FULL")} · ${c.periodKey ?? periodLabel(c, dateLocale)}`}
                        labels={{
                          warehouse: t("centralWarehouse"),
                          createdBy: t("createdBy"),
                          started: t("startedAt"),
                          closed: t("closedAt"),
                          items: t("progressLabel", {
                            counted: c.progress?.countedCount ?? 0,
                            total:
                              c.progress?.itemCount ?? c._count?.items ?? 0,
                          }),
                        }}
                        onOpen={() => navigateAppPath(`/inventory/${c.id}`)}
                      />
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
        )}
      </section>
    </AppShell>
  );
}

function OpenInventoryButton({
  label,
  className,
  onOpen,
}: {
  label: string;
  className: string;
  onOpen: () => void;
}) {
  return (
    <button
      type="button"
      className={className}
      onClick={(e: MouseEvent) => {
        e.preventDefault();
        e.stopPropagation();
        onOpen();
      }}
    >
      {label}
      <ArrowRight className="h-3.5 w-3.5" />
    </button>
  );
}

function ProgressBar({ counted, total }: { counted: number; total: number }) {
  const pct = total > 0 ? Math.min(100, Math.round((counted / total) * 100)) : 0;
  return (
    <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-[var(--border-subtle)]">
      <div
        className="h-full rounded-full bg-[var(--primary)] transition-[width]"
        style={{ width: `${pct}%` }}
      />
    </div>
  );
}

function isStale(count: InventoryCountRow, staleOpenDays: number) {
  if (!ACTIVE_STATUSES.has(count.status)) return false;
  const start = new Date(count.startedAt ?? count.createdAt);
  if (Number.isNaN(start.getTime())) return false;
  const days =
    (Date.now() - start.getTime()) / (1000 * 60 * 60 * 24);
  return days > staleOpenDays;
}

function ActiveCountCard({
  count,
  dateLocale,
  openLabel,
  statusLabel,
  typeLabel,
  extraBadges,
  startedLabel,
  staleOpenDays,
  progressLabel,
  diffLabel,
  staleLabel,
  onOpen,
}: {
  count: InventoryCountRow;
  dateLocale: string;
  openLabel: string;
  statusLabel: string;
  typeLabel: string;
  extraBadges: { tone: "warning" | "primary"; label: string }[];
  startedLabel: string;
  staleOpenDays: number;
  progressLabel: string;
  /** Null for blind counters: variances stay hidden while counting. */
  diffLabel: string | null;
  staleLabel: string;
  onOpen: () => void;
}) {
  const total = count.progress?.itemCount ?? count._count?.items ?? 0;
  const counted = count.progress?.countedCount ?? 0;
  const stale = isStale(count, staleOpenDays);

  return (
    <div className="overflow-hidden rounded-[var(--radius)] border border-[var(--warning)]/35 bg-[var(--card)] shadow-[var(--shadow-sm)]">
      <div className="flex flex-wrap items-stretch gap-0">
        <div className="w-1.5 shrink-0 bg-[var(--warning)]" aria-hidden />
        <div className="flex min-w-0 flex-1 flex-wrap items-center gap-4 px-4 py-4">
          <div className="min-w-0 flex-1 space-y-2">
            <div className="flex flex-wrap items-center gap-2">
              <Badge tone={statusTone(count.status)}>{statusLabel}</Badge>
              <Badge>{typeLabel}</Badge>
              {extraBadges.map((b) => (
                <Badge key={b.label} tone={b.tone}>
                  {b.label}
                </Badge>
              ))}
              <span className="text-[10px] font-semibold uppercase tracking-wider text-[var(--text-dim)]">
                {count.periodKey ?? periodLabel(count, dateLocale)}
              </span>
              {stale ? (
                <Badge tone="danger">{staleLabel}</Badge>
              ) : null}
            </div>
            <h3 className="truncate text-base font-semibold text-[var(--text)]">
              {count.name}
            </h3>
            <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-[var(--text-muted)]">
              <span className="inline-flex items-center gap-1.5">
                <Warehouse className="h-3.5 w-3.5 text-[var(--text-dim)]" />
                {count.warehouse?.name ?? "—"}
              </span>
              <span className="inline-flex items-center gap-1.5">
                <ClipboardList className="h-3.5 w-3.5 text-[var(--text-dim)]" />
                {progressLabel}
                {diffLabel != null ? (
                  <>
                    <span className="text-[var(--border)]">·</span>
                    {diffLabel}
                  </>
                ) : null}
              </span>
              <span className="inline-flex items-center gap-1.5">
                <CalendarClock className="h-3.5 w-3.5 text-[var(--text-dim)]" />
                {startedLabel}:{" "}
                {formatDate(count.startedAt ?? count.createdAt, dateLocale, true)}
              </span>
              <span className="inline-flex items-center gap-1.5">
                <User className="h-3.5 w-3.5 text-[var(--text-dim)]" />
                {count.createdBy?.name || count.createdBy?.email || "—"}
              </span>
            </div>
            <ProgressBar counted={counted} total={total} />
          </div>
          <OpenInventoryButton
            label={openLabel}
            onOpen={onOpen}
            className="inline-flex h-11 items-center justify-center gap-2 rounded-[var(--radius-sm)] border border-transparent bg-[var(--primary)] px-4 text-sm font-medium text-white transition-colors hover:bg-[var(--primary-hover)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]"
          />
        </div>
      </div>
    </div>
  );
}

function HistoryCountRow({
  count,
  dateLocale,
  openLabel,
  statusLabel,
  period,
  labels,
  onOpen,
}: {
  count: InventoryCountRow;
  dateLocale: string;
  openLabel: string;
  statusLabel: string;
  period: string;
  labels: {
    warehouse: string;
    createdBy: string;
    started: string;
    closed: string;
    items: string;
  };
  onOpen: () => void;
}) {
  return (
    <div className="grid gap-3 px-4 py-3.5 transition-colors hover:bg-[var(--card-hover)] sm:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)_auto] sm:items-center">
      <div className="min-w-0">
        <div className="flex flex-wrap items-center gap-2">
          <Badge tone={statusTone(count.status)}>{statusLabel}</Badge>
          <span className="text-[11px] font-medium text-[var(--text-dim)]">
            {period}
          </span>
        </div>
        <div className="mt-1 truncate text-sm font-semibold text-[var(--text)]">
          {count.name}
        </div>
        <div className="mt-1 text-xs text-[var(--text-muted)]">
          {labels.warehouse}: {count.warehouse?.name ?? "—"}
          <span className="mx-1.5 text-[var(--border)]">·</span>
          {labels.items}
        </div>
      </div>

      <dl className="grid grid-cols-2 gap-x-4 gap-y-1 text-xs sm:grid-cols-2">
        <div>
          <dt className="text-[10px] font-semibold uppercase tracking-wider text-[var(--text-dim)]">
            {labels.started}
          </dt>
          <dd className="mt-0.5 text-[var(--text-muted)]">
            {formatDate(count.startedAt ?? count.createdAt, dateLocale)}
          </dd>
        </div>
        <div>
          <dt className="text-[10px] font-semibold uppercase tracking-wider text-[var(--text-dim)]">
            {labels.closed}
          </dt>
          <dd className="mt-0.5 text-[var(--text-muted)]">
            {formatDate(count.closedAt, dateLocale)}
          </dd>
        </div>
        <div className="col-span-2">
          <dt className="text-[10px] font-semibold uppercase tracking-wider text-[var(--text-dim)]">
            {labels.createdBy}
          </dt>
          <dd className="mt-0.5 truncate text-[var(--text-muted)]">
            {count.createdBy?.name || count.createdBy?.email || "—"}
          </dd>
        </div>
      </dl>

      <div className="sm:justify-self-end">
        <OpenInventoryButton
          label={openLabel}
          onOpen={onOpen}
          className="inline-flex h-9 items-center justify-center gap-1.5 rounded-[var(--radius-sm)] border border-[var(--border)] bg-[var(--card)] px-3 text-sm font-medium text-[var(--text)] transition-colors hover:bg-[var(--bg-elevated)] hover:border-[var(--primary)] hover:text-[var(--primary)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]"
        />
      </div>
    </div>
  );
}
