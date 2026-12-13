import { cache } from "react";
import { Prisma, type Unit } from "@prisma/client";
import { prisma } from "@/lib/db";
import { findProductByBarcode } from "@/lib/barcode";
import {
  productSaleQtyToStockUnits,
  recipeQtyToStockUnits,
} from "@/lib/liquid-stock";
import { getCentralWarehouse } from "@/lib/warehouse";
import { startOfDayIn } from "@/lib/hotel-day";
import {
  DEFAULT_CARD_BRANDS,
  DEFAULT_COMPLIMENTARY_REASONS,
  DEFAULT_VOUCHER_PRESETS,
  type VoucherPreset,
  type VoucherCode,
} from "@prize/types";

export type PosProduct = {
  id: string;
  posArticleId: string;
  type: "PRODUCT" | "RECIPE";
  name: string;
  sku: string | null;
  barcode: string | null;
  salePrice: string;
  vatRate: string;
  categoryId: string;
  isFavorite: boolean;
  isActive: boolean;
  imageUrl: string | null;
  productId: string | null;
  recipeId: string | null;
  /** Preparation steps for RECIPE articles; null for products / empty recipes. */
  instructions: string | null;
  /**
   * How many can still be sold from the central warehouse: bottles or
   * pieces for products, portions for recipes (the scarcest ingredient).
   * Null when it cannot be worked out, e.g. a recipe without ingredients.
   */
  available: number | null;
  /** Pieces sold today (paid sales since midnight in the hotel's time zone). */
  soldToday: number;
};

export type PosCategory = {
  id: string;
  code: string;
  name: string;
  sortOrder: number;
};

export type PosWarehouse = {
  id: string;
  code: string;
  name: string;
};

export type PosBootstrap = {
  categories: PosCategory[];
  products: PosProduct[];
  warehouses: PosWarehouse[];
  vouchers: VoucherPreset[];
  complimentaryReasons: string[];
  /** Brands to pick from for an offline card payment. */
  cardBrands: string[];
  permissions: {
    canDiscount: boolean;
    canCreateProduct: boolean;
  };
};

function parseVouchers(posSettings: unknown): VoucherPreset[] {
  if (
    posSettings &&
    typeof posSettings === "object" &&
    "vouchers" in posSettings &&
    Array.isArray((posSettings as { vouchers: unknown }).vouchers)
  ) {
    const rows = (posSettings as { vouchers: unknown[] }).vouchers
      .map((v) => {
        if (!v || typeof v !== "object") return null;
        const row = v as Record<string, unknown>;
        const code = String(row.code ?? "").toUpperCase();
        if (code !== "CLUB" && code !== "PREMIUM" && code !== "VIP") return null;
        const discountPercent = Number(row.discountPercent);
        if (!Number.isFinite(discountPercent) || discountPercent < 0) return null;
        return {
          code: code as VoucherCode,
          name: String(row.name ?? code),
          discountPercent,
        };
      })
      .filter((v): v is VoucherPreset => v !== null);
    if (rows.length > 0) return rows;
  }
  return [...DEFAULT_VOUCHER_PRESETS];
}

export function parseComplimentaryReasons(posSettings: unknown): string[] {
  if (
    posSettings &&
    typeof posSettings === "object" &&
    "complimentaryReasons" in posSettings
  ) {
    const raw = (posSettings as { complimentaryReasons: unknown })
      .complimentaryReasons;
    if (Array.isArray(raw)) {
      return raw
        .map((r) => String(r ?? "").trim())
        .filter((r) => r.length > 0)
        .slice(0, 40);
    }
  }
  return [...DEFAULT_COMPLIMENTARY_REASONS];
}

/** The hotel's card brands for offline card payments; the default list when none is set. */
export function parseCardBrands(posSettings: unknown): string[] {
  if (posSettings && typeof posSettings === "object" && "cardBrands" in posSettings) {
    const raw = (posSettings as { cardBrands: unknown }).cardBrands;
    if (Array.isArray(raw)) {
      const seen = new Set<string>();
      const brands = raw
        .map((r) => String(r ?? "").trim().slice(0, 40))
        .filter((r) => r.length > 0 && !seen.has(r.toLowerCase()) && seen.add(r.toLowerCase()))
        .slice(0, 20);
      if (brands.length > 0) return brands;
    }
  }
  return [...DEFAULT_CARD_BRANDS];
}

type StockFields = {
  trackLiquid: boolean;
  bottleContentMl: Prisma.Decimal | null;
  unit: Unit;
  stockLevels: { quantity: Prisma.Decimal }[];
};

function stockOf(product: StockFields): Prisma.Decimal {
  return product.stockLevels.reduce(
    (sum, s) => sum.add(s.quantity),
    new Prisma.Decimal(0)
  );
}

/** Whole bottles / pieces of a product the till can still sell. */
function productAvailable(product: StockFields): number {
  const perSale = productSaleQtyToStockUnits(product, 1);
  if (perSale.lte(0)) return 0;
  return Math.max(0, Math.floor(Number(stockOf(product).div(perSale))));
}

/** Whole portions of a recipe: the scarcest ingredient decides. */
function recipeAvailable(
  items: { quantity: Prisma.Decimal; unit: Unit; product: StockFields }[]
): number | null {
  let portions: number | null = null;
  for (const item of items) {
    const perPortion = recipeQtyToStockUnits(item.product, item.quantity, item.unit);
    if (perPortion.lte(0)) continue;
    const n = Math.max(0, Math.floor(Number(stockOf(item.product).div(perPortion))));
    portions = portions == null ? n : Math.min(portions, n);
  }
  return portions;
}

/** POS bootstrap from PosArticle / PosCategory configuration. */
export const loadPosBootstrap = cache(
  async (
    hotelId: string,
    opts?: { canDiscount?: boolean; canCreateProduct?: boolean }
  ): Promise<PosBootstrap> => {
    // Sales are booked out of the central warehouse, so that is the stock
    // the till can promise.
    const central = await getCentralWarehouse(hotelId).catch(() => null);
    const stockSelect = {
      trackLiquid: true,
      bottleContentMl: true,
      unit: true,
      stockLevels: {
        where: { warehouseId: central?.id ?? "-" },
        select: { quantity: true },
      },
    } as const;

    const [categories, articles, warehouses, hotel] = await Promise.all([
      prisma.posCategory.findMany({
        where: { hotelId, isActive: true },
        orderBy: { sortOrder: "asc" },
        select: { id: true, code: true, name: true, sortOrder: true },
      }),
      prisma.posArticle.findMany({
        where: { hotelId, isActive: true },
        orderBy: [{ isFavorite: "desc" }, { sortOrder: "asc" }, { name: "asc" }],
        include: {
          product: {
            select: { sku: true, barcode: true, isActive: true, ...stockSelect },
          },
          recipe: {
            select: {
              instructions: true,
              items: {
                select: {
                  quantity: true,
                  unit: true,
                  product: { select: stockSelect },
                },
              },
            },
          },
        },
      }),
      prisma.warehouse.findMany({
        where: { hotelId, isActive: true, code: "LAGER" },
        orderBy: { name: "asc" },
        select: { id: true, code: true, name: true },
      }),
      prisma.hotel.findFirst({
        where: { id: hotelId },
        select: { posSettings: true, timezone: true },
      }),
    ]);

    // "Popular today": pieces per article from today's paid sales.
    const sold = await prisma.saleItem.groupBy({
      by: ["posArticleId"],
      where: {
        posArticleId: { not: null },
        sale: {
          hotelId,
          status: "PAID",
          paidAt: { gte: startOfDayIn(hotel?.timezone ?? "Europe/Zurich") },
        },
      },
      _sum: { quantity: true },
    });
    const soldById = new Map(sold.map((r) => [r.posArticleId, Number(r._sum.quantity ?? 0)]));

    const resolvedWarehouses =
      warehouses.length > 0
        ? warehouses
        : await prisma.warehouse.findMany({
            where: { hotelId, isActive: true },
            orderBy: { createdAt: "asc" },
            take: 1,
            select: { id: true, code: true, name: true },
          });

    const products: PosProduct[] = articles
      .filter((a) => {
        if (a.type === "PRODUCT") {
          return Boolean(a.productId && a.product?.isActive !== false);
        }
        return Boolean(a.recipeId);
      })
      .map((a) => ({
        id: a.id,
        posArticleId: a.id,
        type: a.type,
        name: a.name,
        sku: a.product?.sku ?? null,
        barcode: a.product?.barcode ?? null,
        salePrice: a.salePrice.toString(),
        vatRate: a.vatRate.toString(),
        categoryId: a.posCategoryId ?? "",
        isFavorite: a.isFavorite,
        isActive: a.isActive,
        imageUrl: a.imageUrl,
        productId: a.productId,
        recipeId: a.recipeId,
        instructions:
          a.type === "RECIPE" && a.recipe?.instructions?.trim()
            ? a.recipe.instructions.trim()
            : null,
        available: !central
          ? null
          : a.type === "PRODUCT"
            ? a.product
              ? productAvailable(a.product)
              : null
            : recipeAvailable(a.recipe?.items ?? []),
        soldToday: soldById.get(a.id) ?? 0,
      }));

    return {
      categories: categories.map((c) => ({
        id: c.id,
        code: c.code ?? c.name,
        name: c.name,
        sortOrder: c.sortOrder,
      })),
      products,
      warehouses: resolvedWarehouses,
      vouchers: parseVouchers(hotel?.posSettings),
      complimentaryReasons: parseComplimentaryReasons(hotel?.posSettings),
      cardBrands: parseCardBrands(hotel?.posSettings),
      permissions: {
        canDiscount: opts?.canDiscount ?? false,
        canCreateProduct: opts?.canCreateProduct ?? false,
      },
    };
  }
);

/**
 * Resolve barcode → PRODUCT PosArticle for this hotel. Uses the same lookup
 * as receiving: EAN/UPC spellings and single-item codes learned while
 * counting work too; case codes do not (the till sells single units).
 * isActive is false when the article or its product is switched off.
 */
export async function resolvePosArticleByBarcode(
  hotelId: string,
  code: string
) {
  const product = await findProductByBarcode(hotelId, code);
  if (!product) return null;
  const article = await prisma.posArticle.findFirst({
    where: {
      hotelId,
      productId: product.id,
      type: "PRODUCT",
    },
    orderBy: { isActive: "desc" },
  });
  if (!article) return null;
  return {
    id: article.id,
    posArticleId: article.id,
    type: "PRODUCT" as const,
    name: article.name,
    sku: product.sku,
    barcode: product.barcode,
    salePrice: article.salePrice.toString(),
    vatRate: article.vatRate.toString(),
    categoryId: article.posCategoryId ?? "",
    isFavorite: article.isFavorite,
    isActive: article.isActive && product.isActive,
    imageUrl: article.imageUrl,
    productId: product.id,
    recipeId: null,
  };
}
