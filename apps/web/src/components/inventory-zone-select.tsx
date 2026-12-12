"use client";

import { useEffect, useState } from "react";
import { MapPin } from "lucide-react";
import { Select } from "@prize/ui";

export type InventoryZoneOption = { id: string; name: string };

const storageKey = (hotelKey: string) => `prize.inventory.zone.${hotelKey}`;

/**
 * The zone this device counts in. Kept per hotel in localStorage, so the
 * scanner mode and the count page use the same zone.
 */
export function useInventoryZone(
  hotelKey: string | null | undefined,
  zones: InventoryZoneOption[]
): [string | null, (id: string | null) => void] {
  const [zoneId, setZoneId] = useState<string | null>(null);

  useEffect(() => {
    if (!hotelKey) return;
    const saved = window.localStorage.getItem(storageKey(hotelKey));
    setZoneId(saved && zones.some((z) => z.id === saved) ? saved : null);
  }, [hotelKey, zones]);

  const update = (id: string | null) => {
    setZoneId(id);
    if (!hotelKey) return;
    if (id) window.localStorage.setItem(storageKey(hotelKey), id);
    else window.localStorage.removeItem(storageKey(hotelKey));
  };

  return [zoneId, update];
}

export function InventoryZoneSelect({
  zones,
  value,
  onChange,
  label,
  noneLabel,
  disabled,
}: {
  zones: InventoryZoneOption[];
  value: string | null;
  onChange: (id: string | null) => void;
  label: string;
  noneLabel: string;
  disabled?: boolean;
}) {
  if (zones.length === 0) return null;
  return (
    <label className="flex items-center gap-2 text-sm">
      <MapPin className="h-4 w-4 shrink-0 text-[var(--text-dim)]" />
      <span className="shrink-0 text-[var(--text-muted)]">{label}</span>
      <Select
        className="min-w-0"
        value={value ?? ""}
        disabled={disabled}
        onChange={(e) => onChange(e.target.value || null)}
      >
        <option value="">{noneLabel}</option>
        {zones.map((z) => (
          <option key={z.id} value={z.id}>
            {z.name}
          </option>
        ))}
      </Select>
    </label>
  );
}
