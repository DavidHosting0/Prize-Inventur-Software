export const ACCOUNT_TYPES = ["GROUP", "HOTEL"] as const;
export type AccountType = (typeof ACCOUNT_TYPES)[number];

export const PERMISSIONS = [
  "dashboard.view",
  "products.view",
  "products.create",
  "products.edit",
  "products.delete",
  "inventory.view",
  "inventory.create",
  "inventory.edit",
  "inventory.close",
  /** Approve counts with a large total variance (management / group). */
  "inventory.approve_high",
  "stock.view",
  "stock.adjust",
  "pos.sell",
  "pos.refund",
  "pos.cancel",
  "pos.discount",
  "cash.close",
  "pos_config.view",
  "pos_config.create",
  "pos_config.edit",
  "pos_config.delete",
  "pos_config.manage_categories",
  "pos_config.manage_prices",
  "pos_config.manage_recipes",
  "pos_config.manage_layout",
  "orders.view",
  "orders.create",
  "orders.approve",
  "receiving.view",
  "receiving.create",
  "receiving.confirm",
  "suppliers.view",
  "suppliers.manage",
  "waste.view",
  "waste.create",
  "recipes.view",
  "recipes.manage",
  "reports.view",
  "users.manage",
  "users.view",
  "users.create",
  "users.edit",
  "users.disable",
  "settings.manage",
  "audit.view",
  "search.use",
  "hotels.view",
  "hotels.manage",
  "hotels.view_all",
  "analytics.view",
  "analytics.view_all_hotels",
  "analytics.export",
  "permissions.view",
  "permissions.manage",
  "ai_config.view",
  "ai_config.manage",
  "api_config.view",
  "api_config.manage",
] as const;

export type Permission = (typeof PERMISSIONS)[number];

export const ROLE_CODES = [
  "GROUP_ADMIN",
  "GROUP_MANAGER",
  "GROUP_ANALYST",
  "GROUP_VIEWER",
  "ADMIN",
  "GENERAL_MANAGER",
  "FB_MANAGER",
  "WAREHOUSE_MANAGER",
  "SUPERVISOR",
  "RECEPTION",
  "BAR",
  "RESTAURANT",
  "KITCHEN",
  "HOUSEKEEPING",
] as const;

export type RoleCode = (typeof ROLE_CODES)[number];

/** Roles that bypass individual permission checks within their account scope. */
export const ADMIN_ROLE_CODES = ["GROUP_ADMIN", "ADMIN"] as const;

export const SALE_STATUSES = [
  "PENDING",
  "PAID",
  "CANCELLED",
  "REFUNDED",
  "FAILED",
] as const;

export type SaleStatus = (typeof SALE_STATUSES)[number];

/** TRANSFER retained for historical movements only — new transfers are disabled. */
export const MOVEMENT_TYPES = [
  "SALE",
  "PURCHASE",
  "INVENTORY_ADJUSTMENT",
  "TRANSFER",
  "WASTE",
  "RETURN",
  "MANUAL_ADJUSTMENT",
] as const;

export type MovementType = (typeof MOVEMENT_TYPES)[number];

export const UNITS = [
  "PIECE",
  "KG",
  "G",
  "LITER",
  "ML",
  "BOTTLE",
  "CARTON",
  "PACK",
] as const;

export type Unit = (typeof UNITS)[number];

export const PAYMENT_METHODS = [
  "CASH",
  /** Card on the connected payment terminal (the till will start it itself). */
  "CARD",
  /** Card taken on a separate, unconnected device; the cashier picks the card brand. */
  "CARD_OFFLINE",
  "TWINT",
  "OFFLINE",
  "OTHER",
] as const;
export type PaymentMethod = (typeof PAYMENT_METHODS)[number];

export const SALE_DISCOUNT_TYPES = [
  "NONE",
  "MANUAL",
  "VOUCHER_CLUB",
  "VOUCHER_PREMIUM",
  "VOUCHER_VIP",
  "FREE_ITEM",
] as const;
export type SaleDiscountType = (typeof SALE_DISCOUNT_TYPES)[number];

export const VOUCHER_CODES = ["CLUB", "PREMIUM", "VIP"] as const;
export type VoucherCode = (typeof VOUCHER_CODES)[number];

/** Default bar voucher presets (percent off order). */
export const DEFAULT_VOUCHER_PRESETS = [
  { code: "CLUB" as const, name: "Club", discountPercent: 10 },
  { code: "PREMIUM" as const, name: "Premium", discountPercent: 15 },
  { code: "VIP" as const, name: "VIP", discountPercent: 20 },
];

export type VoucherPreset = {
  code: VoucherCode;
  name: string;
  discountPercent: number;
};

/** Default reasons when giving free / complimentary articles. */
export const DEFAULT_COMPLIMENTARY_REASONS = [
  "Mitarbeiter-Konsum",
  "Gäste-Kulanz",
  "Marketing / Probe",
  "Interne Veranstaltung",
  "Beschwerde / Kompensation",
  "Management",
] as const;

/** Card brands offered for offline card payments (hotels can change the list). */
export const DEFAULT_CARD_BRANDS = [
  "Mastercard",
  "Visa",
  "American Express",
  "Maestro",
  "PostFinance Card",
  "Diners Club",
  "JCB",
  "UnionPay",
] as const;

export type PosSettingsJson = {
  vouchers?: VoucherPreset[];
  complimentaryReasons?: string[];
  cardBrands?: string[];
};

/** Hotel-level inventory count workflow preferences. */
export type InventorySettingsJson = {
  requireReviewBeforeClose: boolean;
  allowCloseWithUncounted: boolean;
  uncountedMeansZero: boolean;
  liquidPresets: number[];
  liquidStep: number;
  staleOpenDays: number;
  showMlAlongsideBottles: boolean;
  /**
   * Blind count: people who count (without inventory.close) never see the
   * book quantity or the variance while the count is open.
   */
  blindCount: boolean;
  /** Whoever counted a count may not approve it. */
  fourEyesApproval: boolean;
  /**
   * A line is recounted once when its value variance reaches this amount
   * (hotel currency) … 0 = off.
   */
  recountThresholdValue: number;
  /** … or when the variance reaches this share of the book quantity (%). 0 = off. */
  recountThresholdPercent: number;
  /** Lines with a value variance from this amount need a reason. 0 = every variance. */
  reasonThresholdValue: number;
  /**
   * Total |value variance| from which management or the group must approve
   * (permission inventory.approve_high). 0 = off.
   */
  highApprovalThreshold: number;
  /** Reasons offered for a variance. */
  varianceReasons: string[];
  /** Cycle count: days between counts of A, B and C articles. */
  cycleIntervalDays: { A: number; B: number; C: number };
  /** Cycle count: most articles on one sheet. */
  cycleMaxItems: number;
};

export const DEFAULT_VARIANCE_REASONS = [
  "Bruch / Verderb",
  "Ausschank / Verbrauch nicht gebucht",
  "Einladung / Kulanz nicht gebucht",
  "Fehlbuchung Wareneingang",
  "Zählfehler",
  "Diebstahl / Verlust",
  "Sonstiges",
] as const;

export const DEFAULT_INVENTORY_SETTINGS: InventorySettingsJson = {
  requireReviewBeforeClose: true,
  allowCloseWithUncounted: false,
  uncountedMeansZero: false,
  liquidPresets: [0, 0.25, 0.5, 0.75, 1],
  liquidStep: 0.05,
  staleOpenDays: 14,
  showMlAlongsideBottles: true,
  blindCount: true,
  fourEyesApproval: true,
  recountThresholdValue: 50,
  recountThresholdPercent: 0,
  reasonThresholdValue: 20,
  highApprovalThreshold: 1000,
  varianceReasons: [...DEFAULT_VARIANCE_REASONS],
  cycleIntervalDays: { A: 30, B: 90, C: 180 },
  cycleMaxItems: 30,
};

export const INVENTORY_COUNT_TYPES = ["FULL", "PARTIAL", "CYCLE"] as const;
export type InventoryCountTypeCode = (typeof INVENTORY_COUNT_TYPES)[number];

export const INVENTORY_FREQUENCIES = [
  "WEEKLY",
  "MONTHLY",
  "QUARTERLY",
  "YEARLY",
] as const;
export type InventoryFrequencyCode = (typeof INVENTORY_FREQUENCIES)[number];

export const POS_ARTICLE_TYPES = ["PRODUCT", "RECIPE"] as const;
export type PosArticleType = (typeof POS_ARTICLE_TYPES)[number];

export type MoneyFormatInput = {
  amount: number | string;
  currency: string;
  locale?: string;
};

export function formatMoney({
  amount,
  currency,
  locale = "de-CH",
}: MoneyFormatInput): string {
  const raw = typeof amount === "string" ? Number(amount) : amount;
  // An amount that rounds to 0.00 is shown without a minus sign.
  const value = Math.round(raw * 100) === 0 ? 0 : raw;
  const fmt = new Intl.NumberFormat(locale, {
    style: "currency",
    currency,
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
  if (!(value < 0)) return fmt.format(value);
  // de-CH puts the minus straight after the code ("CHF-0.90"); keep a (non-breaking) space: "CHF -0.90".
  return fmt
    .formatToParts(value)
    .map((part, i, parts) =>
      part.type === "minusSign" && parts[i - 1]?.type === "currency" ? `\u00a0${part.value}` : part.value
    )
    .join("");
}

export const INTEGRATION_PROVIDERS = [
  "OPENAI",
  "ANTHROPIC",
  "GOOGLE",
  "OTHER",
] as const;
export type IntegrationProvider = (typeof INTEGRATION_PROVIDERS)[number];

export const INTEGRATION_PURPOSES = [
  "OCR_DELIVERY_NOTE",
  "GENERAL_AI",
  "EXTERNAL_API",
] as const;
export type IntegrationPurpose = (typeof INTEGRATION_PURPOSES)[number];
