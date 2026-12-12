"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { useSession } from "next-auth/react";
import { useMemo, useState } from "react";
import { CalendarCheck, Pencil, Plus, Trash2 } from "lucide-react";
import { GroupShell } from "@/components/group-shell";
import { InlineAlert } from "@/components/inline-alert";
import { EnterHotelButton } from "@/components/enter-hotel-button";
import {
  Badge,
  Button,
  Card,
  CardBody,
  CardHeader,
  Input,
  Label,
  Select,
  cn,
} from "@prize/ui";
import {
  INVENTORY_COUNT_TYPES,
  INVENTORY_FREQUENCIES,
  type InventoryCountTypeCode,
  type InventoryFrequencyCode,
} from "@prize/types";

type Hotel = { id: string; name: string; slug: string; city: string | null };

type Schedule = {
  id: string;
  name: string;
  type: InventoryCountTypeCode;
  frequency: InventoryFrequencyCode;
  graceDays: number;
  categoryCodes: string[];
  hotelIds: string[];
  isActive: boolean;
};

type CellStatus = "CLOSED" | "REVIEW" | "IN_PROGRESS" | "DUE" | "OVERDUE" | "UPCOMING";

type Calendar = {
  id: string;
  name: string;
  type: InventoryCountTypeCode;
  frequency: InventoryFrequencyCode;
  graceDays: number;
  periods: { key: string; start: string; end: string; dueAt: string }[];
  cells: {
    hotelId: string;
    periodKey: string;
    status: CellStatus;
    dueAt: string;
    count: {
      id: string;
      name: string;
      status: string;
      countedCount: number;
      itemCount: number;
      closedAt: string | null;
    } | null;
  }[];
};

type CalendarResponse = {
  hotels: Hotel[];
  schedules: Schedule[];
  calendar: Calendar[];
  categories: { code: string; name: string }[];
  canManage: boolean;
};

type Draft = Omit<Schedule, "id"> & { id: string | null };

const EMPTY_DRAFT: Draft = {
  id: null,
  name: "",
  type: "FULL",
  frequency: "MONTHLY",
  graceDays: 5,
  categoryCodes: [],
  hotelIds: [],
  isActive: true,
};

const STATUS_TONE: Record<CellStatus, "success" | "warning" | "danger" | "primary" | "default"> = {
  CLOSED: "success",
  REVIEW: "primary",
  IN_PROGRESS: "warning",
  DUE: "warning",
  OVERDUE: "danger",
  UPCOMING: "default",
};

const ERRORS = new Set(["PARTIAL_SCOPE_REQUIRED", "HOTEL_NOT_FOUND", "SCHEDULE_NOT_FOUND"]);

export default function GroupInventoryView() {
  const t = useTranslations("groupInventory");
  const ti = useTranslations("inventory");
  const tn = useTranslations("nav");
  const tc = useTranslations("common");
  const { data: session } = useSession();
  const locale = session?.user?.hotelLocale ?? "de-CH";
  const qc = useQueryClient();
  const [draft, setDraft] = useState<Draft | null>(null);
  const [error, setError] = useState<string | null>(null);

  const { data, isLoading } = useQuery({
    queryKey: ["group-inventory-calendar"],
    queryFn: async () => {
      const res = await fetch("/api/v1/group/inventory-schedules");
      if (!res.ok) throw new Error("Failed");
      return (await res.json()) as CalendarResponse;
    },
    refetchInterval: 60_000,
  });

  const hotels = data?.hotels ?? [];
  const hotelMap = useMemo(() => new Map(hotels.map((h) => [h.id, h])), [hotels]);

  const summary = useMemo(() => {
    const cells = (data?.calendar ?? []).flatMap((c) => c.cells);
    const count = (s: CellStatus) => cells.filter((c) => c.status === s).length;
    return {
      closed: count("CLOSED"),
      open: count("IN_PROGRESS") + count("REVIEW") + count("DUE"),
      overdue: count("OVERDUE"),
      total: cells.filter((c) => c.status !== "UPCOMING").length,
    };
  }, [data]);

  const fmtDate = (iso: string) =>
    new Date(iso).toLocaleDateString(locale, { day: "2-digit", month: "short", year: "numeric" });

  const onError = (e: Error) =>
    setError(ERRORS.has(e.message) ? t(`errors.${e.message}` as "errors.HOTEL_NOT_FOUND") : e.message);

  const saveMutation = useMutation({
    mutationFn: async (d: Draft) => {
      const { id, ...body } = d;
      const res = await fetch(
        id ? `/api/v1/group/inventory-schedules/${id}` : "/api/v1/group/inventory-schedules",
        {
          method: id ? "PATCH" : "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
        }
      );
      if (!res.ok) throw new Error((await res.json()).error);
      return res.json();
    },
    onSuccess: () => {
      setError(null);
      setDraft(null);
      qc.invalidateQueries({ queryKey: ["group-inventory-calendar"] });
    },
    onError,
  });

  const deleteMutation = useMutation({
    mutationFn: async (id: string) => {
      const res = await fetch(`/api/v1/group/inventory-schedules/${id}`, { method: "DELETE" });
      if (!res.ok) throw new Error((await res.json()).error);
      return res.json();
    },
    onSuccess: () => {
      setError(null);
      qc.invalidateQueries({ queryKey: ["group-inventory-calendar"] });
    },
    onError,
  });

  return (
    <GroupShell
      title={t("title")}
      subtitle={t("subtitle")}
      breadcrumbs={[{ label: tn("items.groupInventory") }]}
      actions={
        data?.canManage ? (
          <Button size="sm" onClick={() => setDraft({ ...EMPTY_DRAFT })}>
            <Plus className="h-4 w-4" />
            {t("newSchedule")}
          </Button>
        ) : null
      }
    >
      {error ? <InlineAlert className="mb-4">{error}</InlineAlert> : null}

      <div className="mb-5 grid gap-3 sm:grid-cols-3">
        <SummaryTile label={t("kpiClosed")} value={`${summary.closed} / ${summary.total}`} />
        <SummaryTile label={t("kpiOpen")} value={String(summary.open)} />
        <SummaryTile
          label={t("kpiOverdue")}
          value={String(summary.overdue)}
          danger={summary.overdue > 0}
        />
      </div>

      {draft ? (
        <ScheduleForm
          draft={draft}
          hotels={hotels}
          categories={data?.categories ?? []}
          saving={saveMutation.isPending}
          onChange={setDraft}
          onCancel={() => setDraft(null)}
          onSave={() => saveMutation.mutate(draft)}
        />
      ) : null}

      {isLoading ? (
        <div className="text-sm text-[var(--text-muted)]">{tc("loading")}</div>
      ) : (data?.calendar ?? []).length === 0 ? (
        <div className="rounded-[var(--radius)] border border-dashed border-[var(--border)] bg-[var(--card)] px-6 py-14 text-center">
          <CalendarCheck className="mx-auto h-8 w-8 text-[var(--text-dim)]" />
          <p className="mt-3 text-sm font-medium text-[var(--text)]">{t("emptyTitle")}</p>
          <p className="mx-auto mt-1 max-w-md text-xs text-[var(--text-muted)]">{t("emptyHint")}</p>
        </div>
      ) : (
        <div className="space-y-5">
          {(data?.calendar ?? []).map((cal) => {
            const rowHotels = [...new Set(cal.cells.map((c) => c.hotelId))];
            return (
              <Card key={cal.id}>
                <CardHeader>
                  <div>
                    <div>{cal.name}</div>
                    <p className="mt-1 text-xs font-normal text-[var(--text-muted)]">
                      {ti(`type.${cal.type}` as "type.FULL")} · {t(`frequency.${cal.frequency}` as "frequency.MONTHLY")} ·{" "}
                      {t("graceDays", { n: cal.graceDays })}
                    </p>
                  </div>
                </CardHeader>
                <CardBody className="overflow-x-auto p-0">
                  <table className="w-full text-left text-sm">
                    <thead className="border-b border-[var(--border)] text-xs text-[var(--text-dim)]">
                      <tr>
                        <th className="px-4 py-2 font-medium">{t("hotel")}</th>
                        {cal.periods.map((p) => (
                          <th key={p.key} className="px-4 py-2 font-medium">
                            {p.key}
                            <span className="ml-1 font-normal">
                              ({t("dueBy", { date: fmtDate(p.dueAt) })})
                            </span>
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {rowHotels.map((hotelId) => {
                        const hotel = hotelMap.get(hotelId);
                        return (
                          <tr key={hotelId} className="border-b border-[var(--border-subtle)] last:border-0">
                            <td className="px-4 py-2.5 font-medium">
                              {hotel?.name ?? hotelId}
                              {hotel?.city ? (
                                <span className="ml-1 text-xs font-normal text-[var(--text-dim)]">
                                  {hotel.city}
                                </span>
                              ) : null}
                            </td>
                            {cal.periods.map((p) => {
                              const cell = cal.cells.find(
                                (c) => c.hotelId === hotelId && c.periodKey === p.key
                              );
                              if (!cell) {
                                return (
                                  <td key={p.key} className="px-4 py-2.5 text-xs text-[var(--text-dim)]">
                                    —
                                  </td>
                                );
                              }
                              return (
                                <td key={p.key} className="px-4 py-2.5">
                                  <div className="flex flex-wrap items-center gap-2">
                                    <Badge tone={STATUS_TONE[cell.status]}>
                                      {ti(`calendarStatus.${cell.status}` as "calendarStatus.DUE")}
                                    </Badge>
                                    {cell.count && cell.count.status !== "CLOSED" ? (
                                      <span className="text-xs tabular-nums text-[var(--text-muted)]">
                                        {ti("progressLabel", {
                                          counted: cell.count.countedCount,
                                          total: cell.count.itemCount,
                                        })}
                                      </span>
                                    ) : null}
                                    {cell.count?.closedAt ? (
                                      <span className="text-xs text-[var(--text-muted)]">
                                        {fmtDate(cell.count.closedAt)}
                                      </span>
                                    ) : null}
                                    {cell.count && hotel ? (
                                      <EnterHotelButton
                                        hotelId={hotel.id}
                                        hotelSlug={hotel.slug}
                                        path={`/inventory/${cell.count.id}`}
                                        label={t("openCount")}
                                      />
                                    ) : null}
                                  </div>
                                </td>
                              );
                            })}
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </CardBody>
              </Card>
            );
          })}
        </div>
      )}

      {data?.canManage && (data?.schedules ?? []).length > 0 ? (
        <section className="mt-8">
          <h2 className="mb-2 text-sm font-semibold text-[var(--text)]">{t("schedulesTitle")}</h2>
          <ul className="overflow-hidden rounded-[var(--radius)] border border-[var(--border)] bg-[var(--card)] shadow-[var(--shadow-sm)]">
            {(data?.schedules ?? []).map((s, idx) => (
              <li
                key={s.id}
                className={cn(
                  "flex flex-wrap items-center gap-3 px-4 py-3",
                  idx > 0 ? "border-t border-[var(--border-subtle)]" : undefined
                )}
              >
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2 text-sm font-semibold text-[var(--text)]">
                    {s.name}
                    {s.isActive ? null : <Badge>{t("inactive")}</Badge>}
                  </div>
                  <div className="mt-0.5 text-xs text-[var(--text-muted)]">
                    {ti(`type.${s.type}` as "type.FULL")} · {t(`frequency.${s.frequency}` as "frequency.MONTHLY")} ·{" "}
                    {s.hotelIds.length === 0
                      ? t("allHotels")
                      : s.hotelIds.map((id) => hotelMap.get(id)?.name ?? id).join(", ")}
                  </div>
                </div>
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={() => setDraft({ ...s })}
                >
                  <Pencil className="h-3.5 w-3.5" />
                  {t("edit")}
                </Button>
                <Button
                  size="sm"
                  variant="secondary"
                  disabled={deleteMutation.isPending}
                  onClick={() => {
                    if (confirm(t("deleteConfirm", { name: s.name }))) deleteMutation.mutate(s.id);
                  }}
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  {t("delete")}
                </Button>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </GroupShell>
  );
}

function SummaryTile({ label, value, danger }: { label: string; value: string; danger?: boolean }) {
  return (
    <div className="rounded-[var(--radius)] border border-[var(--border)] bg-[var(--card)] px-4 py-3 shadow-[var(--shadow-sm)]">
      <div className="text-[10px] font-semibold uppercase tracking-wider text-[var(--text-dim)]">
        {label}
      </div>
      <div
        className={cn(
          "mt-1 text-2xl font-semibold tabular-nums",
          danger ? "text-[var(--danger)]" : "text-[var(--text)]"
        )}
      >
        {value}
      </div>
    </div>
  );
}

function ScheduleForm({
  draft,
  hotels,
  categories,
  saving,
  onChange,
  onCancel,
  onSave,
}: {
  draft: Draft;
  hotels: Hotel[];
  categories: { code: string; name: string }[];
  saving: boolean;
  onChange: (d: Draft) => void;
  onCancel: () => void;
  onSave: () => void;
}) {
  const t = useTranslations("groupInventory");
  const ti = useTranslations("inventory");
  const tc = useTranslations("common");
  const toggle = (list: string[], v: string) =>
    list.includes(v) ? list.filter((x) => x !== v) : [...list, v];

  return (
    <Card className="mb-6">
      <CardHeader>{draft.id ? t("editSchedule") : t("newSchedule")}</CardHeader>
      <CardBody className="space-y-4">
        <div className="grid gap-3 sm:grid-cols-4">
          <div className="sm:col-span-2">
            <Label>{t("name")}</Label>
            <Input
              value={draft.name}
              maxLength={120}
              placeholder={t("namePlaceholder")}
              onChange={(e) => onChange({ ...draft, name: e.target.value })}
            />
          </div>
          <div>
            <Label>{t("type")}</Label>
            <Select
              value={draft.type}
              onChange={(e) =>
                onChange({ ...draft, type: e.target.value as InventoryCountTypeCode })
              }
            >
              {INVENTORY_COUNT_TYPES.map((k) => (
                <option key={k} value={k}>
                  {ti(`type.${k}` as "type.FULL")}
                </option>
              ))}
            </Select>
          </div>
          <div>
            <Label>{t("frequencyLabel")}</Label>
            <Select
              value={draft.frequency}
              onChange={(e) =>
                onChange({ ...draft, frequency: e.target.value as InventoryFrequencyCode })
              }
            >
              {INVENTORY_FREQUENCIES.map((k) => (
                <option key={k} value={k}>
                  {t(`frequency.${k}` as "frequency.MONTHLY")}
                </option>
              ))}
            </Select>
          </div>
          <div>
            <Label>{t("graceDaysLabel")}</Label>
            <Input
              type="number"
              min="0"
              max="60"
              value={draft.graceDays}
              onChange={(e) =>
                onChange({
                  ...draft,
                  graceDays: Math.min(60, Math.max(0, Math.round(Number(e.target.value) || 0))),
                })
              }
            />
          </div>
          <label className="flex items-center gap-2 self-end pb-2 text-sm">
            <input
              type="checkbox"
              checked={draft.isActive}
              onChange={(e) => onChange({ ...draft, isActive: e.target.checked })}
            />
            {t("active")}
          </label>
        </div>

        {draft.type === "PARTIAL" ? (
          <div>
            <Label>{t("categories")}</Label>
            <div className="mt-1 flex flex-wrap gap-1.5">
              {categories.map((c) => (
                <Chip
                  key={c.code}
                  on={draft.categoryCodes.includes(c.code)}
                  onClick={() =>
                    onChange({ ...draft, categoryCodes: toggle(draft.categoryCodes, c.code) })
                  }
                >
                  {c.name}
                </Chip>
              ))}
            </div>
          </div>
        ) : null}

        <div>
          <Label>{t("hotels")}</Label>
          <p className="mb-1 text-xs text-[var(--text-muted)]">{t("hotelsHint")}</p>
          <div className="flex flex-wrap gap-1.5">
            {hotels.map((h) => (
              <Chip
                key={h.id}
                on={draft.hotelIds.includes(h.id)}
                onClick={() => onChange({ ...draft, hotelIds: toggle(draft.hotelIds, h.id) })}
              >
                {h.name}
              </Chip>
            ))}
          </div>
        </div>

        <div className="flex gap-2">
          <Button
            onClick={onSave}
            disabled={
              saving ||
              !draft.name.trim() ||
              (draft.type === "PARTIAL" && draft.categoryCodes.length === 0)
            }
          >
            {tc("save")}
          </Button>
          <Button variant="secondary" onClick={onCancel}>
            {tc("cancel")}
          </Button>
        </div>
      </CardBody>
    </Card>
  );
}

function Chip({
  on,
  onClick,
  children,
}: {
  on: boolean;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      aria-pressed={on}
      onClick={onClick}
      className={cn(
        "rounded-full border px-2.5 py-1 text-xs font-medium transition-colors",
        on
          ? "border-[var(--primary)] bg-[var(--primary-muted)] text-[var(--primary)]"
          : "border-[var(--border)] text-[var(--text-muted)] hover:text-[var(--text)]"
      )}
    >
      {children}
    </button>
  );
}
