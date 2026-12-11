"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import { Plus, Trash2 } from "lucide-react";
import { Button, Input, Label } from "@prize/ui";
import type { InventorySettingsJson } from "@prize/types";

function nonNegative(value: string, fallback = 0): number {
  const n = Number(value.replace(",", "."));
  return Number.isFinite(n) && n >= 0 ? n : fallback;
}

/** Recount, reasons, four-eyes approval and cycle count settings. */
export function InventoryControlSettings({
  inv,
  onChange,
}: {
  inv: InventorySettingsJson;
  onChange: (update: (prev: InventorySettingsJson) => InventorySettingsJson) => void;
}) {
  const t = useTranslations("settings.inventory");
  const [reasonDraft, setReasonDraft] = useState("");

  function addReason() {
    const label = reasonDraft.trim();
    if (!label) return;
    onChange((p) =>
      p.varianceReasons.some((r) => r.toLowerCase() === label.toLowerCase())
        ? p
        : { ...p, varianceReasons: [...p.varianceReasons, label] }
    );
    setReasonDraft("");
  }

  const money = (
    key:
      | "recountThresholdValue"
      | "reasonThresholdValue"
      | "highApprovalThreshold"
  ) => (
    <Input
      type="number"
      min="0"
      step="1"
      value={inv[key]}
      onChange={(e) => onChange((p) => ({ ...p, [key]: nonNegative(e.target.value) }))}
    />
  );

  return (
    <div className="space-y-4 border-t border-[var(--border)] pt-4">
      <div>
        <div className="text-sm font-semibold text-[var(--text)]">{t("controlTitle")}</div>
        <p className="mt-0.5 text-xs text-[var(--text-muted)]">{t("controlHint")}</p>
      </div>

      <label className="flex cursor-pointer items-start gap-3">
        <input
          type="checkbox"
          className="mt-1"
          checked={inv.fourEyesApproval}
          onChange={(e) => onChange((p) => ({ ...p, fourEyesApproval: e.target.checked }))}
        />
        <span>
          <span className="block text-sm font-medium">{t("fourEyes")}</span>
          <span className="block text-xs text-[var(--text-muted)]">{t("fourEyesHint")}</span>
        </span>
      </label>

      <div className="grid gap-3 sm:grid-cols-2">
        <div>
          <Label>{t("recountValue")}</Label>
          {money("recountThresholdValue")}
          <p className="mt-1 text-xs text-[var(--text-muted)]">{t("recountValueHint")}</p>
        </div>
        <div>
          <Label>{t("recountPercent")}</Label>
          <Input
            type="number"
            min="0"
            max="1000"
            step="1"
            value={inv.recountThresholdPercent}
            onChange={(e) =>
              onChange((p) => ({
                ...p,
                recountThresholdPercent: Math.min(1000, nonNegative(e.target.value)),
              }))
            }
          />
          <p className="mt-1 text-xs text-[var(--text-muted)]">{t("recountPercentHint")}</p>
        </div>
        <div>
          <Label>{t("reasonValue")}</Label>
          {money("reasonThresholdValue")}
          <p className="mt-1 text-xs text-[var(--text-muted)]">{t("reasonValueHint")}</p>
        </div>
        <div>
          <Label>{t("highApproval")}</Label>
          {money("highApprovalThreshold")}
          <p className="mt-1 text-xs text-[var(--text-muted)]">{t("highApprovalHint")}</p>
        </div>
      </div>

      <div>
        <Label>{t("varianceReasons")}</Label>
        <p className="mb-2 text-xs text-[var(--text-muted)]">{t("varianceReasonsHint")}</p>
        <div className="mb-2 flex flex-wrap gap-1.5">
          {inv.varianceReasons.map((r) => (
            <button
              key={r}
              type="button"
              onClick={() =>
                onChange((p) => ({
                  ...p,
                  varianceReasons: p.varianceReasons.filter((x) => x !== r),
                }))
              }
              className="inline-flex items-center gap-1 rounded-[var(--radius-sm)] border border-[var(--border)] bg-[var(--card-hover)] px-2 py-1 text-xs font-medium text-[var(--text)] hover:border-[var(--danger)] hover:text-[var(--danger)]"
              title={t("removeReason")}
            >
              {r}
              <Trash2 className="h-3 w-3" />
            </button>
          ))}
        </div>
        <div className="flex gap-2">
          <Input
            className="flex-1"
            placeholder={t("newVarianceReason")}
            value={reasonDraft}
            maxLength={120}
            onChange={(e) => setReasonDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                addReason();
              }
            }}
          />
          <Button
            type="button"
            variant="secondary"
            onClick={addReason}
            disabled={!reasonDraft.trim()}
          >
            <Plus className="h-4 w-4" />
            {t("addVarianceReason")}
          </Button>
        </div>
      </div>

      <div>
        <Label>{t("cycleTitle")}</Label>
        <p className="mb-2 text-xs text-[var(--text-muted)]">{t("cycleHint")}</p>
        <div className="grid gap-3 sm:grid-cols-4">
          {(["A", "B", "C"] as const).map((cls) => (
            <div key={cls}>
              <Label>{t("cycleClass", { cls })}</Label>
              <Input
                type="number"
                min="1"
                max="730"
                value={inv.cycleIntervalDays[cls]}
                onChange={(e) =>
                  onChange((p) => ({
                    ...p,
                    cycleIntervalDays: {
                      ...p.cycleIntervalDays,
                      [cls]: Math.min(730, Math.max(1, Math.round(nonNegative(e.target.value, 1)))),
                    },
                  }))
                }
              />
            </div>
          ))}
          <div>
            <Label>{t("cycleMaxItems")}</Label>
            <Input
              type="number"
              min="1"
              max="500"
              value={inv.cycleMaxItems}
              onChange={(e) =>
                onChange((p) => ({
                  ...p,
                  cycleMaxItems: Math.min(500, Math.max(1, Math.round(nonNegative(e.target.value, 1)))),
                }))
              }
            />
          </div>
        </div>
      </div>
    </div>
  );
}
