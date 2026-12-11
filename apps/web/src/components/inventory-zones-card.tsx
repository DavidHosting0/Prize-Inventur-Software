"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { useState } from "react";
import { MapPin, Plus, Trash2 } from "lucide-react";
import { Badge, Button, Card, CardBody, CardHeader, Input } from "@prize/ui";
import { InlineAlert } from "@/components/inline-alert";

type Zone = { id: string; name: string; sortOrder: number; isActive: boolean };

async function send(url: string, method: string, body?: unknown) {
  const res = await fetch(url, {
    method,
    headers: { "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (!res.ok) throw new Error((await res.json()).error);
  return res.json();
}

/** Count zones of the hotel (cellar, cold room, bar …). */
export function InventoryZonesCard() {
  const t = useTranslations("settings.zones");
  const qc = useQueryClient();
  const [draft, setDraft] = useState("");
  const [error, setError] = useState<string | null>(null);

  const zones = useQuery({
    queryKey: ["inventory-zones", "all"],
    queryFn: async () => {
      const res = await fetch("/api/v1/inventory-zones?all=1");
      if (!res.ok) throw new Error("Failed");
      return (await res.json()).items as Zone[];
    },
  });
  const items = zones.data ?? [];

  const done = () => {
    setError(null);
    qc.invalidateQueries({ queryKey: ["inventory-zones"] });
    qc.invalidateQueries({ queryKey: ["inventory-count"] });
  };
  const onError = (e: Error) =>
    setError(e.message === "ZONE_EXISTS" ? t("exists") : e.message);

  const create = useMutation({
    mutationFn: (name: string) =>
      send("/api/v1/inventory-zones", "POST", { name, sortOrder: items.length }),
    onSuccess: () => {
      setDraft("");
      done();
    },
    onError,
  });
  const update = useMutation({
    mutationFn: (z: { id: string; name?: string; isActive?: boolean }) =>
      send(`/api/v1/inventory-zones/${z.id}`, "PATCH", {
        ...(z.name !== undefined ? { name: z.name } : {}),
        ...(z.isActive !== undefined ? { isActive: z.isActive } : {}),
      }),
    onSuccess: done,
    onError,
  });
  const remove = useMutation({
    mutationFn: (id: string) => send(`/api/v1/inventory-zones/${id}`, "DELETE"),
    onSuccess: done,
    onError,
  });

  return (
    <Card>
      <CardHeader>
        <div>
          <div>{t("title")}</div>
          <p className="mt-1 text-xs font-normal text-[var(--text-muted)]">{t("hint")}</p>
        </div>
      </CardHeader>
      <CardBody className="space-y-2">
        {items.length === 0 && !zones.isLoading ? (
          <p className="text-sm text-[var(--text-dim)]">{t("empty")}</p>
        ) : null}
        {items.map((z) => (
          <div key={z.id} className="flex items-center gap-2">
            <MapPin className="h-4 w-4 shrink-0 text-[var(--text-dim)]" />
            <Input
              className="flex-1"
              defaultValue={z.name}
              maxLength={60}
              onBlur={(e) => {
                const name = e.target.value.trim();
                if (name && name !== z.name) update.mutate({ id: z.id, name });
              }}
            />
            {z.isActive ? null : <Badge>{t("inactive")}</Badge>}
            <button
              type="button"
              className="shrink-0 text-xs text-[var(--text-muted)] hover:text-[var(--text)]"
              onClick={() => update.mutate({ id: z.id, isActive: !z.isActive })}
            >
              {z.isActive ? t("deactivate") : t("activate")}
            </button>
            <button
              type="button"
              onClick={() => {
                if (confirm(t("deleteConfirm", { name: z.name }))) remove.mutate(z.id);
              }}
              className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-md border border-[var(--border)] text-[var(--text-dim)] hover:bg-[var(--danger-muted)] hover:text-[var(--danger)]"
              title={t("delete")}
            >
              <Trash2 className="h-4 w-4" />
            </button>
          </div>
        ))}
        <div className="flex gap-2 pt-1">
          <Input
            className="flex-1"
            placeholder={t("newZone")}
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
        {error ? <InlineAlert>{error}</InlineAlert> : null}
      </CardBody>
    </Card>
  );
}
