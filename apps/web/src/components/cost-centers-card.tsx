"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { useState } from "react";
import { Plus, Wallet } from "lucide-react";
import { Badge, Button, Card, CardBody, CardHeader, Input, Select } from "@prize/ui";
import { InlineAlert } from "@/components/inline-alert";

type Center = {
  id: string;
  code: string;
  name: string;
  sortOrder: number;
  isActive: boolean;
  /** Decimal from the API (string) or null. */
  targetCostPercent: string | number | null;
};
type Assignable = { id: string; name: string; costCenterId: string | null };
type Settings = { items: Center[]; registers: Assignable[]; categories: Assignable[] };

async function send(url: string, method: string, body?: unknown) {
  const res = await fetch(url, {
    method,
    headers: { "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(json.code ?? json.error ?? "ERROR");
  return json;
}

/**
 * Cost centers (bar, kitchen, breakfast, minibar …) and which till and which
 * article group books its consumption to which one.
 */
export function CostCentersCard() {
  const t = useTranslations("settings.costCenters");
  const qc = useQueryClient();
  const [draft, setDraft] = useState("");
  const [error, setError] = useState<string | null>(null);

  const data = useQuery({
    queryKey: ["cost-centers", "settings"],
    queryFn: async () => {
      const res = await fetch("/api/v1/cost-centers?settings=1");
      if (!res.ok) throw new Error("Failed");
      return (await res.json()) as Settings;
    },
  });
  const items = data.data?.items ?? [];
  const active = items.filter((c) => c.isActive);

  const done = () => {
    setError(null);
    qc.invalidateQueries({ queryKey: ["cost-centers"] });
  };
  const onError = (e: Error) =>
    setError(e.message === "COST_CENTER_EXISTS" ? t("exists") : e.message);

  const create = useMutation({
    mutationFn: (name: string) =>
      send("/api/v1/cost-centers", "POST", { name, sortOrder: items.length }),
    onSuccess: () => {
      setDraft("");
      done();
    },
    onError,
  });
  const update = useMutation({
    mutationFn: (c: { id: string; name?: string; isActive?: boolean; targetCostPercent?: number | null }) =>
      send(`/api/v1/cost-centers/${c.id}`, "PATCH", {
        ...(c.name !== undefined ? { name: c.name } : {}),
        ...(c.isActive !== undefined ? { isActive: c.isActive } : {}),
        ...(c.targetCostPercent !== undefined ? { targetCostPercent: c.targetCostPercent } : {}),
      }),
    onSuccess: done,
    onError,
  });
  const assign = useMutation({
    mutationFn: (a: { kind: "register" | "category"; id: string; costCenterId: string | null }) =>
      send("/api/v1/cost-centers/assign", "POST", a),
    onSuccess: done,
    onError,
  });

  const assignRows = (kind: "register" | "category", rows: Assignable[], emptyLabel: string) =>
    rows.map((r) => (
      <div key={r.id} className="flex items-center gap-2 text-sm">
        <span className="min-w-0 flex-1 truncate">{r.name}</span>
        <div className="w-44 shrink-0">
          <Select
            aria-label={r.name}
            value={r.costCenterId ?? ""}
            onChange={(e) =>
              assign.mutate({ kind, id: r.id, costCenterId: e.target.value || null })
            }
          >
            <option value="">{emptyLabel}</option>
            {active.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
            {/* Keep a switched-off assignment visible. */}
            {r.costCenterId && !active.some((c) => c.id === r.costCenterId) ? (
              <option value={r.costCenterId}>
                {items.find((c) => c.id === r.costCenterId)?.name ?? "?"} ({t("inactive")})
              </option>
            ) : null}
          </Select>
        </div>
      </div>
    ));

  return (
    <Card>
      <CardHeader>
        <div>
          <div>{t("title")}</div>
          <p className="mt-1 text-xs font-normal text-[var(--text-muted)]">{t("hint")}</p>
          <p className="mt-1 text-xs font-normal text-[var(--text-muted)]">{t("targetHint")}</p>
        </div>
      </CardHeader>
      <CardBody className="space-y-4">
        <div className="space-y-2">
          {items.map((c) => (
            <div key={c.id} className="flex items-center gap-2">
              <Wallet className="h-4 w-4 shrink-0 text-[var(--text-dim)]" />
              <Input
                className="flex-1"
                defaultValue={c.name}
                maxLength={60}
                aria-label={t("name")}
                onBlur={(e) => {
                  const name = e.target.value.trim();
                  if (name && name !== c.name) update.mutate({ id: c.id, name });
                }}
              />
              <div className="relative w-24 shrink-0">
                <Input
                  key={`${c.id}-${c.targetCostPercent ?? ""}`}
                  className="pr-7 text-right tabular-nums"
                  inputMode="decimal"
                  placeholder={t("target")}
                  title={t("targetHint")}
                  aria-label={t("targetAria", { name: c.name })}
                  defaultValue={c.targetCostPercent == null ? "" : String(Number(c.targetCostPercent))}
                  onBlur={(e) => {
                    const raw = e.target.value.trim().replace(",", ".");
                    const next = raw === "" ? null : Number(raw);
                    if (next !== null && (!Number.isFinite(next) || next < 0 || next > 100)) {
                      setError(t("targetInvalid"));
                      return;
                    }
                    const prev = c.targetCostPercent == null ? null : Number(c.targetCostPercent);
                    if (next !== prev) update.mutate({ id: c.id, targetCostPercent: next });
                  }}
                />
                <span className="pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 text-xs text-[var(--text-dim)]">
                  %
                </span>
              </div>
              {c.isActive ? null : <Badge>{t("inactive")}</Badge>}
              <button
                type="button"
                className="shrink-0 text-xs text-[var(--text-muted)] hover:text-[var(--text)]"
                onClick={() => update.mutate({ id: c.id, isActive: !c.isActive })}
              >
                {c.isActive ? t("deactivate") : t("activate")}
              </button>
            </div>
          ))}
          <div className="flex gap-2 pt-1">
            <Input
              className="flex-1"
              placeholder={t("newName")}
              value={draft}
              maxLength={60}
              onChange={(e) => setDraft(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && draft.trim()) {
                  e.preventDefault();
                  create.mutate(draft.trim());
                }
              }}
            />
            <Button
              type="button"
              variant="secondary"
              disabled={!draft.trim() || create.isPending}
              onClick={() => create.mutate(draft.trim())}
            >
              <Plus className="h-4 w-4" />
              {t("add")}
            </Button>
          </div>
        </div>

        {data.data?.registers.length ? (
          <div className="space-y-2 border-t border-[var(--border)] pt-3">
            <div className="text-xs font-semibold uppercase tracking-wide text-[var(--text-muted)]">
              {t("registers")}
            </div>
            <p className="text-xs text-[var(--text-muted)]">{t("registersHint")}</p>
            {assignRows("register", data.data.registers, t("byCategory"))}
          </div>
        ) : null}

        {data.data?.categories.length ? (
          <div className="space-y-2 border-t border-[var(--border)] pt-3">
            <div className="text-xs font-semibold uppercase tracking-wide text-[var(--text-muted)]">
              {t("categories")}
            </div>
            <p className="text-xs text-[var(--text-muted)]">{t("categoriesHint")}</p>
            {assignRows("category", data.data.categories, t("unassigned"))}
          </div>
        ) : null}

        {error ? <InlineAlert>{error}</InlineAlert> : null}
      </CardBody>
    </Card>
  );
}
