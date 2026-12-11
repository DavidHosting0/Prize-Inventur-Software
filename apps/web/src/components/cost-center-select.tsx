"use client";

import { useQuery } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { Select } from "@prize/ui";

export type CostCenterOption = { id: string; code: string; name: string };

/** Active cost centers of the hotel (bar, kitchen …). */
export function useCostCenters() {
  return useQuery({
    queryKey: ["cost-centers"],
    queryFn: async () => {
      const res = await fetch("/api/v1/cost-centers");
      if (!res.ok) throw new Error("Failed");
      return (await res.json()).items as CostCenterOption[];
    },
    staleTime: 60_000,
  });
}

/** Pick who consumed it; the empty choice is described by emptyLabel. */
export function CostCenterSelect({
  value,
  onChange,
  emptyLabel,
  className,
  id,
}: {
  value: string;
  onChange: (id: string) => void;
  emptyLabel: string;
  className?: string;
  id?: string;
}) {
  const t = useTranslations("costCenters");
  const centers = useCostCenters();
  return (
    <Select
      id={id}
      className={className}
      value={value}
      aria-label={t("label")}
      onChange={(e) => onChange(e.target.value)}
    >
      <option value="">{emptyLabel}</option>
      {(centers.data ?? []).map((c) => (
        <option key={c.id} value={c.id}>
          {c.name}
        </option>
      ))}
    </Select>
  );
}
