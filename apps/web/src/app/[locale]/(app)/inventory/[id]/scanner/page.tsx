"use client";

import { useMutation, useQuery } from "@tanstack/react-query";
import { useSession } from "next-auth/react";
import { useTranslations } from "next-intl";
import { useParams, useSearchParams } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  CameraBarcodeScanner,
  BarcodeResolvePanel,
  UnknownBarcodeActions,
} from "@/components/barcode";
import { InventoryQtyControls } from "@/components/inventory-qty-controls";
import {
  InventoryZoneSelect,
  useInventoryZone,
  type InventoryZoneOption,
} from "@/components/inventory-zone-select";
import { resolveBarcode, type ResolvedBarcodeProduct } from "@/lib/barcode-client";
import { toNumber } from "@/lib/money";
import { mlToBottleInput } from "@/lib/liquid-stock-format";
import {
  DEFAULT_INVENTORY_SETTINGS,
  type InventorySettingsJson,
} from "@prize/types";

type ScanEntry = {
  itemId: string;
  userId: string;
  zoneId: string | null;
  round: number;
  quantity: string;
};

type CurrentProduct = {
  productId: string;
  itemId: string | null;
  name: string;
  barcode: string | null;
  /** Null in a blind count. */
  systemQty: number | null;
  trackLiquid: boolean;
  bottleContentMl: number | null;
};

export default function InventoryScannerPage() {
  const t = useTranslations("inventory");
  const tb = useTranslations("barcode");
  const params = useParams<{ id: string }>();
  const searchParams = useSearchParams();
  const { data: session } = useSession();
  const canCreate =
    session?.user?.roleCode === "ADMIN" ||
    (session?.user?.permissions ?? []).includes("products.create");

  const [qty, setQty] = useState(0);
  const [current, setCurrent] = useState<CurrentProduct | null>(null);
  const [unknownCode, setUnknownCode] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [flash, setFlash] = useState(false);
  const handledCreatedRef = useRef<string | null>(null);

  const { data: count, refetch } = useQuery({
    queryKey: ["inventory-count", params.id],
    queryFn: async () => {
      const res = await fetch(`/api/v1/inventory-counts/${params.id}`);
      return res.json();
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

  /** Entries of the line's current round, split into this zone and the others. */
  const zoneSplit = useCallback(
    (item: { id: string; round: number; countedQty: string | null } | undefined) => {
      if (!item) return { own: 0, others: 0 };
      const list = ((count?.entries ?? []) as ScanEntry[]).filter(
        (e) => e.itemId === item.id && e.round === item.round
      );
      const mine = (e: ScanEntry) =>
        (e.zoneId ?? null) === zoneId && e.userId === session?.user?.id;
      const own = list.find(mine);
      const others = list
        .filter((e) => !mine(e))
        .reduce((sum, e) => sum + toNumber(e.quantity), 0);
      if (own) return { own: toNumber(own.quantity), others };
      // Counted before zones were used: one total without zone.
      if (list.length === 0 && !zoneId && item.round === 1 && item.countedQty != null) {
        return { own: toNumber(item.countedQty), others };
      }
      return { own: 0, others };
    },
    [count, zoneId, session?.user?.id]
  );
  const [othersMl, setOthersMl] = useState(0);

  const saveMutation = useMutation({
    mutationFn: async () => {
      if (!current) return;
      const res = await fetch(`/api/v1/inventory-counts/${params.id}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "count",
          productId: current.productId,
          countedQty: qty,
          zoneId,
        }),
      });
      if (!res.ok) throw new Error((await res.json()).error);
      return res.json();
    },
    onSuccess: () => {
      setCurrent(null);
      setQty(0);
      setError(null);
      setUnknownCode(null);
      setFlash(true);
      setTimeout(() => setFlash(false), 200);
      refetch();
    },
    onError: (e: Error) => setError(e.message),
  });

  const applyProduct = useCallback(
    (product: ResolvedBarcodeProduct) => {
      const item = (count?.items ?? []).find(
        (i: { productId: string }) => i.productId === product.id
      );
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
      // Never start from the book quantity: an untouched "save" must not
      // confirm the book stock. Start from this zone's last count, else 0.
      const split = zoneSplit(item);
      const countedMl = split.own;
      setOthersMl(split.others);
      const systemQty =
        systemMl == null
          ? null
          : trackLiquid
            ? mlToBottleInput(systemMl, bottleContentMl)
            : systemMl;
      const counted = trackLiquid
        ? mlToBottleInput(countedMl, bottleContentMl)
        : countedMl;
      setCurrent({
        productId: product.id,
        itemId: item?.id ?? null,
        name: product.name,
        barcode: product.barcode ?? product.ean ?? null,
        systemQty,
        trackLiquid,
        bottleContentMl,
      });
      setQty(counted);
      setUnknownCode(null);
      setError(null);
      setFlash(true);
      setTimeout(() => setFlash(false), 200);
    },
    [count, blind, zoneSplit]
  );

  const resolveCode = useCallback(
    async (code: string) => {
      setError(null);
      setUnknownCode(null);
      // Case codes too: one scan of a case adds all its units.
      const result = await resolveBarcode(code, { packs: true });
      if (result.status === "found") {
        applyProduct(result.product);
        if (result.packQty > 1) {
          setQty((q) => Math.round((q + result.packQty) * 1000) / 1000);
        }
        return;
      }
      if (result.status === "inactive") {
        setError(tb("productInactive"));
        setCurrent(null);
        return;
      }
      if (result.status === "unknown") {
        setUnknownCode(result.code);
        setCurrent(null);
        return;
      }
      setError(result.message);
      setCurrent(null);
    },
    [applyProduct, tb]
  );

  useEffect(() => {
    const createdId = searchParams.get("createdProductId");
    if (!createdId || !count?.id) return;
    if (handledCreatedRef.current === createdId) return;
    handledCreatedRef.current = createdId;

    (async () => {
      const res = await fetch(`/api/v1/products/${createdId}`);
      if (!res.ok) return;
      const product = await res.json();
      applyProduct(product);
    })();
  }, [searchParams, count?.id, applyProduct]);

  const othersDisplay = current
    ? current.trackLiquid
      ? mlToBottleInput(othersMl, current.bottleContentMl)
      : othersMl
    : 0;
  const difference =
    current && current.systemQty != null
      ? othersDisplay + qty - current.systemQty
      : null;
  const returnTo = `/inventory/${params.id}/scanner`;

  return (
    <CameraBarcodeScanner
      title={t("scannerMode")}
      backHref={`/inventory/${params.id}`}
      onScan={resolveCode}
      pauseCapture={!!current}
      successFlash={flash}
      statusMessage={
        current || unknownCode || error ? null : tb("ready")
      }
    >
      {error ? (
        <div className="rounded-md bg-[var(--danger-muted)] px-3 py-3 text-center text-[var(--danger)]">
          {error}
        </div>
      ) : null}

      {!current && zones.length > 0 ? (
        <InventoryZoneSelect
          zones={zones}
          value={zoneId}
          onChange={setZoneId}
          label={t("zoneLabel")}
          noneLabel={t("zoneNone")}
        />
      ) : null}

      {unknownCode ? (
        <UnknownBarcodeActions
          code={unknownCode}
          canCreate={canCreate}
          returnTo={returnTo}
          onCancel={() => setUnknownCode(null)}
        />
      ) : null}

      {current ? (
        <BarcodeResolvePanel
          productName={current.name}
          barcode={current.barcode}
          locationLabel={zoneName ?? count?.warehouse?.name}
          systemQty={current.systemQty}
          countedQty={qty}
          difference={difference}
        >
          {othersDisplay > 0 ? (
            <div className="mb-2 text-xs text-[var(--text-muted)]">
              {t("otherZones", { qty: Number(othersDisplay.toFixed(3)) })}
            </div>
          ) : null}
          <InventoryQtyControls
            qty={qty}
            onChange={setQty}
            onConfirm={() => saveMutation.mutate()}
            confirmLabel={t("saveNext")}
            confirming={saveMutation.isPending}
            trackLiquid={current.trackLiquid}
            presets={settings.liquidPresets}
            step={settings.liquidStep}
            unitLabel={t("bottlesUnit")}
            bottleContentMl={current.bottleContentMl}
            showMl={settings.showMlAlongsideBottles}
            fullBottlesLabel={t("fullBottles")}
            openBottleLabel={t("openBottle")}
          />
        </BarcodeResolvePanel>
      ) : null}
    </CameraBarcodeScanner>
  );
}
