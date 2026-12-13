"use client";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useLocale, useTranslations } from "next-intl";
import { useRouter } from "next/navigation";
import { useSession } from "next-auth/react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Check,
  ChevronDown,
  ClipboardList,
  Gift,
  History,
  Keyboard,
  Minus,
  Plus,
  ScanBarcode,
  Search,
  ShoppingBag,
  Star,
  Tag,
  Trash2,
  TrendingUp,
  X,
} from "lucide-react";
import type { VoucherCode } from "@prize/types";
import { PosRailButton, PosTerminalShell } from "@/components/pos-terminal-shell";
import { HardwareBarcodeInput } from "@/components/barcode";
import { HotelLink } from "@/components/hotel-link";
import { formatMoney, toNumber } from "@/lib/money";
import { hotelAppPath, localeAppPath } from "@/lib/hotel-url";
import { productCreateUrl } from "@/lib/barcode-client";
import { normalizeBarcode } from "@/lib/barcode-normalize";
import { hotelColor, personInitials } from "@/lib/hotel-badge";
import type { PosBootstrap, PosProduct } from "@/lib/pos-bootstrap";
import {
  cartTotals,
  roundMoney,
  stockShortfalls,
  type CartDiscount,
  type CartLine,
} from "@/lib/pos-cart";
import {
  PAY_METHODS,
  PaidOverlay,
  PayDialog,
  methodLabel,
  type PaidInfo,
  type PayMethod,
} from "./pos-pay-dialog";
import { ParkButton, ParkedMenu, SalesDrawer, useParkedOrders, type ParkedOrder } from "./pos-side-panels";
import { PosShortcutsDialog } from "./pos-shortcuts";

type PosTerminalClientProps = {
  bootstrap: PosBootstrap;
  currency: string;
  hotelLocale: string;
};

/** "fav", "top", "all" or a POS category id. */
type CatalogView = string;

/** The sale just booked without a dialog: shown as a toast that can be undone. */
type Booked = {
  saleId: string;
  transactionNo: string;
  total: number;
  method: PayMethod;
  cardBrand: string | null;
  count: number;
  lines: CartLine[];
  discount: CartDiscount;
  freeReason: string;
};

const LOW_STOCK = 5;
const TOP_LIMIT = 12;
/** How long "Undo" stays on screen after a sale. */
const UNDO_MS = 10_000;

export function PosTerminalClient({ bootstrap, currency, hotelLocale }: PosTerminalClientProps) {
  const t = useTranslations("pos");
  const tb = useTranslations("barcode");
  const appLocale = useLocale();
  const router = useRouter();
  const qc = useQueryClient();
  const { data: session } = useSession();
  const slug = session?.user?.hotelSlug ?? undefined;
  const canRefund =
    session?.user?.roleCode === "ADMIN" ||
    session?.user?.roleCode === "GROUP_ADMIN" ||
    (session?.user?.permissions ?? []).includes("pos.refund");
  const locale = hotelLocale;
  const { canDiscount, canCreateProduct } = bootstrap.permissions;
  const money = useCallback((n: number | string) => formatMoney(n, currency, locale), [currency, locale]);

  const [products, setProducts] = useState<PosProduct[]>(bootstrap.products);
  const [view, setView] = useState<CatalogView>(() =>
    bootstrap.products.some((p) => p.isFavorite) ? "fav" : "all"
  );
  const [q, setQ] = useState("");
  const [focusIdx, setFocusIdx] = useState(0);
  const [cart, setCart] = useState<CartLine[]>([]);
  const [discount, setDiscount] = useState<CartDiscount>({ kind: "none" });
  const [discountOpen, setDiscountOpen] = useState(false);
  const [manualPercent, setManualPercent] = useState("");
  const [manualAmount, setManualAmount] = useState("");
  const [freeReason, setFreeReason] = useState("");
  const [reasonOpen, setReasonOpen] = useState(false);
  const [customReason, setCustomReason] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [unknownBarcode, setUnknownBarcode] = useState<string | null>(null);
  const [payMethod, setPayMethod] = useState<PayMethod | null>(null);
  const [payError, setPayError] = useState<string | null>(null);
  const [paid, setPaid] = useState<PaidInfo | null>(null);
  const [booked, setBooked] = useState<Booked | null>(null);
  const [salesOpen, setSalesOpen] = useState(false);
  const [helpOpen, setHelpOpen] = useState(false);
  const [cartOpen, setCartOpen] = useState(false);
  const [openLine, setOpenLine] = useState<string | null>(null);
  /** The cart line that just changed: it lights up briefly, the totals bump. */
  const [flash, setFlash] = useState<{ id: string; n: number } | null>(null);
  const [recipeGuide, setRecipeGuide] = useState<{ name: string; instructions: string } | null>(null);
  const [tileMenu, setTileMenu] = useState<{
    productId: string;
    isFavorite: boolean;
    x: number;
    y: number;
  } | null>(null);
  const gridRef = useRef<HTMLDivElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const longPress = useRef<{ timer: ReturnType<typeof setTimeout> | null; fired: boolean; x: number; y: number }>({
    timer: null,
    fired: false,
    x: 0,
    y: 0,
  });
  const parked = useParkedOrders(slug);

  const go = useCallback(
    (path: string) => router.push(slug ? hotelAppPath(slug, appLocale, path) : localeAppPath(appLocale, path)),
    [router, slug, appLocale]
  );
  const focusBarcode = useCallback(() => {
    document.querySelector<HTMLInputElement>("[data-pos-barcode]")?.focus();
  }, []);

  // Fresh stock from the server (after a sale, every two minutes, on focus):
  // keep the catalog and the open cart in step with it.
  useEffect(() => {
    setProducts(bootstrap.products);
    const byId = new Map(bootstrap.products.map((p) => [p.posArticleId, p.available]));
    setCart((prev) =>
      prev.map((l) => (byId.has(l.posArticleId) ? { ...l, available: byId.get(l.posArticleId) ?? null } : l))
    );
  }, [bootstrap.products]);

  const busyOverlay = payMethod !== null || paid !== null;
  useEffect(() => {
    if (busyOverlay) return;
    const id = window.setInterval(() => router.refresh(), 120_000);
    const onFocus = () => router.refresh();
    window.addEventListener("focus", onFocus);
    return () => {
      window.clearInterval(id);
      window.removeEventListener("focus", onFocus);
    };
  }, [busyOverlay, router]);

  useEffect(() => {
    if (!tileMenu) return;
    const close = () => setTileMenu(null);
    window.addEventListener("pointerdown", close);
    return () => window.removeEventListener("pointerdown", close);
  }, [tileMenu]);

  // ── Catalog ──────────────────────────────────────────────────────────────
  const categories = useMemo(
    () => [...bootstrap.categories].sort((a, b) => a.sortOrder - b.sortOrder),
    [bootstrap.categories]
  );
  const countByCategory = useMemo(() => {
    const m = new Map<string, number>();
    for (const p of products) m.set(p.categoryId, (m.get(p.categoryId) ?? 0) + 1);
    return m;
  }, [products]);
  const favoriteCount = products.filter((p) => p.isFavorite).length;
  const popular = useMemo(
    () =>
      products
        .filter((p) => p.soldToday > 0)
        .sort((a, b) => b.soldToday - a.soldToday || a.name.localeCompare(b.name))
        .slice(0, TOP_LIMIT),
    [products]
  );

  const shown = useMemo(() => {
    const needle = q.trim().toLowerCase();
    if (needle) {
      // Searching looks through every article, whatever tab is open.
      return products.filter(
        (p) =>
          p.name.toLowerCase().includes(needle) ||
          (p.sku?.toLowerCase().includes(needle) ?? false) ||
          (p.barcode?.toLowerCase().includes(needle) ?? false)
      );
    }
    if (view === "fav") return products.filter((p) => p.isFavorite);
    if (view === "top") return popular;
    if (view === "all") return products;
    return products.filter((p) => p.categoryId === view);
  }, [products, popular, q, view]);
  const ranked = view === "top" && !q.trim();

  // A tab that empties (last favorite removed, nothing sold yet) falls back to "all".
  useEffect(() => {
    if ((view === "fav" && favoriteCount === 0) || (view === "top" && popular.length === 0)) setView("all");
  }, [view, favoriteCount, popular.length]);

  useEffect(() => setFocusIdx(0), [view, q]);

  const qtyInCart = useMemo(() => new Map(cart.map((l) => [l.posArticleId, l.quantity])), [cart]);
  const productById = useMemo(() => new Map(products.map((p) => [p.posArticleId, p])), [products]);

  // ── Cart ─────────────────────────────────────────────────────────────────
  const totals = useMemo(() => cartTotals(cart, discount), [cart, discount]);
  const shortfalls = useMemo(() => stockShortfalls(cart), [cart]);
  const hasFree = cart.some((l) => l.isComplimentary);
  const lineDiscounted = totals.factor < 1 - 1e-9;
  const bump = flash ? (flash.n % 2 ? "pos-bump-a" : "pos-bump-b") : "";

  function lightUp(id: string) {
    setFlash((prev) => ({ id, n: (prev?.n ?? 0) + 1 }));
  }

  function resetSale() {
    setCart([]);
    setDiscount({ kind: "none" });
    setDiscountOpen(false);
    setManualPercent("");
    setManualAmount("");
    setFreeReason("");
    setReasonOpen(false);
    setCustomReason(false);
    setOpenLine(null);
    setError(null);
  }

  function stockMessage(name: string, available: number) {
    return available <= 0 ? t("errors.outOfStock", { name }) : t("errors.onlyLeft", { name, count: available });
  }

  function addProduct(p: { id: string; posArticleId?: string; name: string; salePrice: string; vatRate?: string; isActive: boolean }) {
    setPaid(null);
    // A new article starts the next sale: the last one can no longer be undone here.
    setBooked(null);
    setNotice(null);
    const id = p.posArticleId ?? p.id;
    const known = products.find((x) => x.posArticleId === id);
    if (!p.isActive) {
      setError(tb("productInactive"));
      return;
    }
    if (toNumber(p.salePrice) <= 0) {
      setError(t("errors.noPrice", { name: p.name }));
      return;
    }
    const available = known?.available ?? null;
    const current = qtyInCart.get(id) ?? 0;
    if (available != null && current + 1 > available) {
      setError(stockMessage(p.name, available));
      return;
    }
    setCart((prev) => {
      if (prev.some((l) => l.posArticleId === id)) {
        return prev.map((l) => (l.posArticleId === id ? { ...l, quantity: l.quantity + 1 } : l));
      }
      return [
        ...prev,
        {
          posArticleId: id,
          name: p.name,
          unitPrice: toNumber(p.salePrice),
          vatRate: toNumber(known?.vatRate ?? p.vatRate ?? 0),
          quantity: 1,
          isComplimentary: false,
          available,
        },
      ];
    });
    lightUp(id);
    setError(null);
  }

  function setQty(id: string, qty: number) {
    const line = cart.find((l) => l.posArticleId === id);
    if (!line) return;
    let next = Math.max(0, Math.floor(qty));
    if (line.available != null && next > line.available) {
      setError(stockMessage(line.name, line.available));
      next = line.available;
    } else {
      setError(null);
    }
    if (next <= 0) {
      removeLine(id);
      return;
    }
    if (next > line.quantity) lightUp(id);
    setCart((prev) => prev.map((l) => (l.posArticleId === id ? { ...l, quantity: next } : l)));
  }

  function removeLine(id: string) {
    if (openLine === id) setOpenLine(null);
    setCart((prev) => {
      const next = prev.filter((l) => l.posArticleId !== id);
      if (!next.some((l) => l.isComplimentary)) {
        setFreeReason("");
        setReasonOpen(false);
        setCustomReason(false);
      }
      return next;
    });
  }

  function toggleFree(id: string) {
    if (!canDiscount) {
      setError(t("discountForbidden"));
      return;
    }
    const next = cart.map((l) => (l.posArticleId === id ? { ...l, isComplimentary: !l.isComplimentary } : l));
    setCart(next);
    if (next.some((l) => l.isComplimentary)) {
      // Free articles and an order discount do not mix (same rule as before).
      setDiscount({ kind: "none" });
      setDiscountOpen(false);
      setManualPercent("");
      setManualAmount("");
      if (!freeReason.trim()) setReasonOpen(true);
    } else {
      setFreeReason("");
      setReasonOpen(false);
      setCustomReason(false);
    }
    setError(null);
  }

  function chooseReason(reason: string) {
    const r = reason.trim();
    if (!r) return;
    setFreeReason(r);
    setCustomReason(false);
    setReasonOpen(false);
    setError(null);
  }

  function applyVoucher(code: VoucherCode, percent: number) {
    if (!canDiscount) return setError(t("discountForbidden"));
    setDiscount({ kind: "voucher", code, percent });
    setManualPercent("");
    setManualAmount("");
    setError(null);
    // The chosen voucher shows as a chip; the picker closes again.
    setDiscountOpen(false);
  }

  function applyManualPercent() {
    if (!canDiscount) return setError(t("discountForbidden"));
    const pct = Math.min(100, Math.max(0, Number(manualPercent.replace(",", ".")) || 0));
    setDiscount(pct > 0 ? { kind: "manual_percent", percent: pct } : { kind: "none" });
    setManualAmount("");
    if (pct > 0) setDiscountOpen(false);
  }

  function applyManualAmount() {
    if (!canDiscount) return setError(t("discountForbidden"));
    const amount = Math.max(0, Number(manualAmount.replace(",", ".")) || 0);
    setDiscount(amount > 0 ? { kind: "manual_amount", amount } : { kind: "none" });
    setManualPercent("");
    if (amount > 0) setDiscountOpen(false);
  }

  function clearDiscount() {
    setDiscount({ kind: "none" });
    setManualPercent("");
    setManualAmount("");
    setDiscountOpen(false);
  }

  const discountLabel =
    discount.kind === "voucher"
      ? `${bootstrap.vouchers.find((v) => v.code === discount.code)?.name ?? discount.code} −${discount.percent} %`
      : discount.kind === "manual_percent"
        ? `−${discount.percent} %`
        : discount.kind === "manual_amount"
          ? `−${money(discount.amount)}`
          : null;

  // ── Barcode ──────────────────────────────────────────────────────────────
  async function lookupBarcode(raw: string) {
    const code = normalizeBarcode(raw);
    if (!code) return;
    setUnknownBarcode(null);
    const lower = code.toLowerCase();
    const local = products.find(
      (p) => p.isActive && (p.barcode?.toLowerCase() === lower || p.sku?.toLowerCase() === lower)
    );
    if (local) {
      addProduct(local);
      focusBarcode();
      return;
    }
    try {
      const res = await fetch(`/api/v1/pos/barcode/${encodeURIComponent(code)}`);
      const body = await res.json().catch(() => ({}));
      if (res.ok) {
        const known = products.find((p) => p.posArticleId === body.posArticleId);
        addProduct(known ?? body);
        focusBarcode();
        return;
      }
      if (body?.code === "PRODUCT_INACTIVE") {
        setError(tb("productInactive"));
        focusBarcode();
        return;
      }
      setUnknownBarcode(code);
      setError(null);
    } catch {
      setError(t("errors.lookupFailed"));
      focusBarcode();
    }
  }

  // ── Favorites ────────────────────────────────────────────────────────────
  function clearLongPress() {
    if (longPress.current.timer != null) {
      clearTimeout(longPress.current.timer);
      longPress.current.timer = null;
    }
  }

  function openTileMenu(p: PosProduct, x: number, y: number) {
    const pad = 8;
    setTileMenu({
      productId: p.id,
      isFavorite: p.isFavorite,
      x: Math.min(Math.max(pad, x), window.innerWidth - 228),
      y: Math.min(Math.max(pad, y), window.innerHeight - 64),
    });
  }

  async function toggleFavorite(productId: string, isFavorite: boolean) {
    setTileMenu(null);
    setProducts((prev) => prev.map((p) => (p.id === productId ? { ...p, isFavorite } : p)));
    try {
      const res = await fetch(`/api/v1/pos/articles/${productId}/favorite`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ isFavorite }),
      });
      if (!res.ok) throw new Error();
      setError(null);
    } catch {
      setProducts((prev) => prev.map((p) => (p.id === productId ? { ...p, isFavorite: !isFavorite } : p)));
      setError(t("errors.favoriteFailed"));
    }
  }

  // ── Parking ──────────────────────────────────────────────────────────────
  function parkCurrent(label: string) {
    if (cart.length === 0) return;
    const now = new Date();
    parked.park({
      id: `${now.getTime()}-${Math.random().toString(36).slice(2, 7)}`,
      label:
        label ||
        t("parkDefaultLabel", {
          time: now.toLocaleTimeString(locale, { hour: "2-digit", minute: "2-digit" }),
        }),
      createdAt: now.toISOString(),
      lines: cart,
      discount,
      freeReason,
    });
    resetSale();
    setCartOpen(false);
    focusBarcode();
  }

  function resumeParked(order: ParkedOrder) {
    // An open order is parked first, so nothing gets lost.
    if (cart.length > 0) parkCurrent("");
    parked.remove(order.id);
    const byId = new Map(products.map((p) => [p.posArticleId, p]));
    setCart(
      order.lines
        .filter((l) => byId.has(l.posArticleId))
        .map((l) => ({ ...l, available: byId.get(l.posArticleId)?.available ?? null }))
    );
    setDiscount(order.discount ?? { kind: "none" });
    setFreeReason(order.freeReason ?? "");
    setPaid(null);
    setBooked(null);
    setError(
      order.lines.some((l) => !byId.has(l.posArticleId)) ? t("errors.parkedArticleGone") : null
    );
  }

  // ── Paying ───────────────────────────────────────────────────────────────
  function saleError(body: { error?: string; code?: string } | null): string {
    const code = body?.code ?? body?.error;
    switch (code) {
      case "INSUFFICIENT_STOCK":
        return t("errors.stock");
      case "DISCOUNT_FORBIDDEN":
        return t("discountForbidden");
      case "POS_ARTICLE_NOT_FOUND_OR_INACTIVE":
      case "PRODUCT_NOT_FOUND_OR_INACTIVE":
      case "RECIPE_NOT_FOUND_OR_INACTIVE":
        return t("errors.articleInactive");
      case "FORBIDDEN":
        return t("errors.forbidden");
      default:
        return body?.error || t("errors.generic");
    }
  }

  function openPay(method: PayMethod) {
    if (cart.length === 0 || payMutation.isPending) return;
    if (hasFree && !freeReason.trim()) {
      setReasonOpen(true);
      setCartOpen(true);
      setError(t("freeReasonRequired"));
      return;
    }
    if (shortfalls.length > 0) {
      const l = shortfalls[0]!;
      setError(stockMessage(l.name, l.available ?? 0));
      return;
    }
    setError(null);
    setPayError(null);
    setPayMethod(method);
  }

  const payMutation = useMutation({
    mutationFn: async (v: {
      method: PayMethod;
      given: number | null;
      reference: string | null;
      note: string | null;
      cardBrand: string | null;
      snapshot: { lines: CartLine[]; discount: CartDiscount; freeReason: string };
    }) => {
      const { lines, discount: d, freeReason: reason } = v.snapshot;
      const free = lines.some((l) => l.isComplimentary);
      const body: Record<string, unknown> = {
        items: lines.map((l) => ({
          posArticleId: l.posArticleId,
          quantity: l.quantity,
          unitPrice: l.unitPrice,
          isComplimentary: l.isComplimentary || undefined,
          discountPercent: l.isComplimentary ? 100 : undefined,
        })),
      };
      if (d.kind === "voucher") {
        body.voucherCode = d.code;
        body.discountPercent = d.percent;
        body.discountType = `VOUCHER_${d.code}`;
      } else if (d.kind === "manual_percent") {
        body.discountPercent = d.percent;
        body.discountType = "MANUAL";
      } else if (d.kind === "manual_amount") {
        body.discountAmount = d.amount;
        body.discountType = "MANUAL";
      }
      if (free) {
        body.discountType = d.kind === "none" ? "FREE_ITEM" : (body.discountType ?? "FREE_ITEM");
        body.discountReason = reason.trim();
      }

      const createRes = await fetch("/api/v1/sales", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      if (!createRes.ok) throw new Error(saleError(await createRes.json().catch(() => null)));
      const sale = await createRes.json();

      const offlineNote = v.note || t("offlineDefaultNote");
      const payRes = await fetch(`/api/v1/sales/${sale.id}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "pay",
          method: v.method,
          reference: v.method === "OFFLINE" ? offlineNote : v.reference,
          notes: v.method === "OFFLINE" ? offlineNote : null,
          cardBrand: v.method === "CARD_OFFLINE" ? v.cardBrand : undefined,
          amount: Number(sale.total) === 0 ? 0 : undefined,
        }),
      });
      if (!payRes.ok) {
        const failure = await payRes.json().catch(() => null);
        // Do not leave a half-made sale behind: the next try starts clean.
        if (failure?.code !== "INSUFFICIENT_STOCK") {
          await fetch(`/api/v1/sales/${sale.id}`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ action: "cancel" }),
          }).catch(() => undefined);
        }
        throw new Error(saleError(failure));
      }
      return { sale: await payRes.json(), given: v.given, method: v.method, cardBrand: v.cardBrand, snapshot: v.snapshot };
    },
    onSuccess: ({ sale, given, method, cardBrand, snapshot }) => {
      const total = Number(sale.total);
      const change = method === "CASH" && given != null ? roundMoney(given - total) : null;
      const brand = method === "CARD_OFFLINE" ? cardBrand : null;
      if (change != null && change > 0) {
        // Change to hand back: the big dialog stays, so nobody misses the amount.
        setPaid({ saleId: sale.id, transactionNo: sale.transactionNo, total, method, cardBrand: brand, change });
      } else {
        setBooked({
          saleId: sale.id,
          transactionNo: sale.transactionNo,
          total,
          method,
          cardBrand: brand,
          count: snapshot.lines.reduce((n, l) => n + l.quantity, 0),
          ...snapshot,
        });
      }
      setPayMethod(null);
      resetSale();
      setCartOpen(false);
      setNotice(null);
      focusBarcode();
      qc.invalidateQueries({ queryKey: ["pos-sales"] });
      qc.invalidateQueries({ queryKey: ["cash-session"] });
      qc.invalidateQueries({ queryKey: ["dashboard-summary"] });
      qc.invalidateQueries({ queryKey: ["stock"] });
      router.refresh();
    },
    onError: (e: Error) => {
      setPayError(e.message);
      router.refresh();
    },
  });

  // The undo toast leaves on its own after a few seconds.
  useEffect(() => {
    if (!booked) return;
    const id = window.setTimeout(() => setBooked(null), UNDO_MS);
    return () => window.clearTimeout(id);
  }, [booked]);

  /** Undo = refund the sale just booked (stock comes back) and reopen its order. */
  const undoMutation = useMutation({
    mutationFn: async (b: Booked) => {
      const res = await fetch(`/api/v1/sales/${b.saleId}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "refund", reason: t("undoReason") }),
      });
      if (!res.ok) throw new Error(saleError(await res.json().catch(() => null)));
      return b;
    },
    onSuccess: (b) => {
      setBooked(null);
      setPaid(null);
      const byId = new Map(products.map((p) => [p.posArticleId, p]));
      setCart(b.lines.map((l) => ({ ...l, available: byId.get(l.posArticleId)?.available ?? l.available })));
      setDiscount(b.discount);
      setFreeReason(b.freeReason);
      setError(null);
      setNotice(b.method === "CASH" ? t("undoDone") : t("undoTerminalHint"));
      focusBarcode();
      qc.invalidateQueries({ queryKey: ["pos-sales"] });
      qc.invalidateQueries({ queryKey: ["cash-session"] });
      qc.invalidateQueries({ queryKey: ["stock"] });
      router.refresh();
    },
    onError: (e: Error) => {
      setBooked(null);
      setError(t("undoFailed", { error: e.message }));
    },
  });

  // ── Keyboard ─────────────────────────────────────────────────────────────
  const openPayRef = useRef(openPay);
  openPayRef.current = openPay;
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (payMethod || paid || recipeGuide || salesOpen || helpOpen) return;
      // F keys type nothing, so they work even while the scanner field has focus.
      const fkeys: Record<string, PayMethod> = {
        F4: "CASH",
        F5: "CARD",
        F6: "TWINT",
        F7: "CARD_OFFLINE",
        F8: "OFFLINE",
      };
      if (e.key === "?") {
        // Barcodes never contain "?", so it opens the help from the scanner field, too;
        // only the search field and other text fields keep it.
        const el = e.target as HTMLElement | null;
        const typing =
          el instanceof HTMLTextAreaElement ||
          (el instanceof HTMLInputElement && !el.hasAttribute("data-pos-barcode"));
        if (!typing) {
          e.preventDefault();
          setHelpOpen(true);
        }
        return;
      }
      if (e.key === "F2") {
        e.preventDefault();
        focusBarcode();
        document.querySelector<HTMLInputElement>("[data-pos-barcode]")?.select();
        return;
      }
      if (fkeys[e.key]) {
        e.preventDefault();
        openPayRef.current(fkeys[e.key]!);
        return;
      }
      if (e.key === "Escape") {
        if (tileMenu) setTileMenu(null);
        else if (q) {
          setQ("");
          focusBarcode();
        }
      }
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [payMethod, paid, recipeGuide, salesOpen, helpOpen, tileMenu, q, focusBarcode]);

  function onGridKey(e: React.KeyboardEvent) {
    const max = shown.length - 1;
    if (max < 0) return;
    const template = gridRef.current?.querySelector<HTMLElement>(".pos-tiles");
    const cols = template ? getComputedStyle(template).gridTemplateColumns.split(" ").length : 4;
    const moves: Record<string, number> = { ArrowRight: 1, ArrowLeft: -1, ArrowDown: cols, ArrowUp: -cols };
    if (moves[e.key] !== undefined) {
      e.preventDefault();
      const next = Math.min(max, Math.max(0, focusIdx + moves[e.key]!));
      setFocusIdx(next);
      gridRef.current?.querySelector<HTMLElement>(`[data-kbd-index="${next}"]`)?.focus();
    } else if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      const p = shown[focusIdx];
      if (p) addProduct(p);
    }
  }

  // ── Render ───────────────────────────────────────────────────────────────
  const [cashMethod, ...otherMethods] = PAY_METHODS;
  const CashIcon = cashMethod!.icon;
  const payDisabled = cart.length === 0 || payMutation.isPending;
  const payButtons = (
    <div className="pos-pay-buttons">
      <button type="button" className="pos-pay pos-pay-main" disabled={payDisabled} onClick={() => openPay("CASH")}>
        <CashIcon className="h-5 w-5 shrink-0" />
        <span>{t(cashMethod!.key)}</span>
        <span className="flex-1" />
        <span className="tabular-nums">{money(totals.total)}</span>
        <kbd className="pos-kbd pos-kbd-on-primary">{cashMethod!.hotkey}</kbd>
      </button>
      <div className="pos-pay-grid">
        {otherMethods.map(({ method, icon: Icon, key, hotkey }) => (
          <button key={method} type="button" className="pos-pay" disabled={payDisabled} onClick={() => openPay(method)}>
            <Icon className="h-[18px] w-[18px] shrink-0" />
            <span className="min-w-0 flex-1 truncate text-left">{t(key)}</span>
            {hotkey ? <kbd className="pos-kbd">{hotkey}</kbd> : null}
          </button>
        ))}
      </div>
    </div>
  );

  const toolbar = (
    <div className="pos-toolbar">
      <label className="pos-field pos-field-search">
        <Search className="h-[18px] w-[18px] shrink-0" />
        <input
          ref={searchRef}
          aria-label={t("searchProducts")}
          placeholder={t("searchProducts")}
          value={q}
          onChange={(e) => setQ(e.target.value)}
        />
        {q ? (
          <button
            type="button"
            className="pos-field-clear"
            onClick={() => {
              setQ("");
              searchRef.current?.focus();
            }}
            aria-label={t("clearSearch")}
          >
            <X className="h-4 w-4" />
          </button>
        ) : null}
      </label>
      <label className="pos-field pos-field-scan">
        <ScanBarcode className="h-[18px] w-[18px] shrink-0" />
        <HardwareBarcodeInput
          className="h-full rounded-none border-0 bg-transparent px-0 font-mono text-[14px] focus:border-0 focus:ring-0"
          placeholder={t("scanBarcode")}
          dataName="pos-barcode"
          autoFocus
          onScan={lookupBarcode}
        />
        <kbd className="pos-kbd">F2</kbd>
      </label>
      <button
        type="button"
        className="pos-field pos-field-icon"
        onClick={() => setHelpOpen(true)}
        aria-label={t("shortcuts")}
        title={`${t("shortcuts")} · ?`}
      >
        <Keyboard className="h-[18px] w-[18px]" />
      </button>
    </div>
  );

  return (
    <PosTerminalShell
      toolbar={toolbar}
      rail={
        <>
          <PosRailButton
            icon={<History className="h-5 w-5" />}
            label={t("railSales")}
            onClick={() => setSalesOpen(true)}
          />
          <ParkedMenu
            orders={parked.orders}
            currency={currency}
            locale={locale}
            onResume={resumeParked}
            onRemove={parked.remove}
          />
        </>
      }
    >
      <div className="pos-layout">
        {/* ── Catalog ── */}
        <section className="pos-catalog" aria-label={t("articles")}>
          <div className="pos-orders" role="tablist" aria-label={t("order")}>
            <button type="button" role="tab" aria-selected="true" className="pos-order-tab" data-active>
              <span className="pos-order-dot" aria-hidden />
              {t("order")}
              <span className="pos-order-count">{t("articleCount", { count: totals.count })}</span>
            </button>
            {parked.orders.map((o) => {
              const count = o.lines.reduce((n, l) => n + l.quantity, 0);
              return (
                <button key={o.id} type="button" role="tab" aria-selected="false" className="pos-order-tab" onClick={() => resumeParked(o)}>
                  <span className="max-w-[160px] truncate">{o.label}</span>
                  <span className="pos-order-count">{t("articleCount", { count })}</span>
                </button>
              );
            })}
            <button type="button" className="pos-order-new" disabled={cart.length === 0} onClick={() => parkCurrent("")}>
              <Plus className="h-4 w-4" />
              {t("newOrder")}
            </button>
          </div>

          <div className="pos-cats" role="tablist" aria-label={t("categoryTabs")}>
            {favoriteCount > 0 ? (
              <button type="button" role="tab" aria-selected={!q && view === "fav"} className="pos-cat" data-active={!q && view === "fav"} onClick={() => setView("fav")}>
                <Star className="h-3.5 w-3.5 shrink-0" />
                {t("favorites")}
                <span className="pos-cat-count">{favoriteCount}</span>
              </button>
            ) : null}
            {popular.length > 0 ? (
              <button type="button" role="tab" aria-selected={!q && view === "top"} className="pos-cat" data-active={!q && view === "top"} onClick={() => setView("top")}>
                <TrendingUp className="h-3.5 w-3.5 shrink-0" />
                {t("popularToday")}
                <span className="pos-cat-count">{popular.length}</span>
              </button>
            ) : null}
            <button type="button" role="tab" aria-selected={!q && view === "all"} className="pos-cat" data-active={!q && view === "all"} onClick={() => setView("all")}>
              {t("all")}
              <span className="pos-cat-count">{products.length}</span>
            </button>
            {categories.filter((c) => (countByCategory.get(c.id) ?? 0) > 0).map((c) => (
              <button
                key={c.id}
                type="button"
                role="tab"
                aria-selected={!q && view === c.id}
                className="pos-cat"
                data-active={!q && view === c.id}
                onClick={() => setView(c.id)}
              >
                {c.name}
                <span className="pos-cat-count">{countByCategory.get(c.id) ?? 0}</span>
              </button>
            ))}
          </div>

          {unknownBarcode ? (
            <div className="pos-banner">
              <ScanBarcode className="h-4 w-4 shrink-0" />
              <span className="min-w-0 flex-1">
                {tb("productNotFound")}: <span className="font-mono font-semibold">{unknownBarcode}</span>
              </span>
              <button
                type="button"
                className="pos-btn pos-btn-secondary h-9 px-3 text-[13px]"
                onClick={() => {
                  setQ(unknownBarcode);
                  setUnknownBarcode(null);
                  searchRef.current?.focus();
                }}
              >
                {tb("searchManually")}
              </button>
              {canCreateProduct ? (
                <HotelLink
                  href={productCreateUrl({ barcode: unknownBarcode, returnTo: "/pos" })}
                  className="pos-btn pos-btn-secondary h-9 px-3 text-[13px]"
                >
                  {tb("createProduct")}
                </HotelLink>
              ) : null}
              <button
                type="button"
                className="pos-icon-btn"
                aria-label={tb("cancel")}
                onClick={() => {
                  setUnknownBarcode(null);
                  focusBarcode();
                }}
              >
                <X className="h-4 w-4" />
              </button>
            </div>
          ) : null}

          <div ref={gridRef} className="pos-grid" role="listbox" aria-label={t("articles")} onKeyDown={onGridKey}>
            {shown.length === 0 ? (
              <div className="pos-empty">{q ? t("noResults", { q }) : t("noArticles")}</div>
            ) : (
              <div className="pos-tiles">
                {shown.map((p, idx) => {
                  const inCart = qtyInCart.get(p.posArticleId) ?? 0;
                  const out = p.available != null && p.available <= 0;
                  return (
                    <div key={p.id} className="pos-tile" data-active={idx === focusIdx} data-out={out} data-in-cart={inCart > 0}>
                      <button
                        type="button"
                        role="option"
                        className="pos-tile-main"
                        aria-label={p.name}
                        data-kbd-index={idx}
                        aria-selected={idx === focusIdx}
                        tabIndex={idx === focusIdx ? 0 : -1}
                        onFocus={() => setFocusIdx(idx)}
                        onContextMenu={(e) => {
                          e.preventDefault();
                          openTileMenu(p, e.clientX, e.clientY);
                        }}
                        onPointerDown={(e) => {
                          if (e.button !== 0) return;
                          longPress.current.fired = false;
                          longPress.current.x = e.clientX;
                          longPress.current.y = e.clientY;
                          clearLongPress();
                          longPress.current.timer = setTimeout(() => {
                            longPress.current.fired = true;
                            openTileMenu(p, e.clientX, e.clientY);
                          }, 480);
                        }}
                        onPointerMove={(e) => {
                          if (longPress.current.timer == null) return;
                          const dx = e.clientX - longPress.current.x;
                          const dy = e.clientY - longPress.current.y;
                          if (dx * dx + dy * dy > 100) clearLongPress();
                        }}
                        onPointerUp={clearLongPress}
                        onPointerCancel={clearLongPress}
                        onClick={() => {
                          if (longPress.current.fired) {
                            longPress.current.fired = false;
                            return;
                          }
                          addProduct(p);
                        }}
                      >
                        <span className="pos-tile-media">
                          <span className="pos-tile-photo">
                            {p.imageUrl ? (
                              // eslint-disable-next-line @next/next/no-img-element
                              <img src={p.imageUrl} alt="" loading="lazy" />
                            ) : (
                              <span className="pos-tile-initials" style={{ color: hotelColor(p.categoryId || p.name) }}>
                                {personInitials(p.name)}
                              </span>
                            )}
                            {ranked ? (
                              <span className="pos-tile-badge pos-tile-rank" aria-hidden>
                                {idx + 1}
                              </span>
                            ) : p.isFavorite ? (
                              <span className="pos-tile-badge pos-tile-star" aria-hidden>
                                <Star className="h-3.5 w-3.5" fill="currentColor" />
                              </span>
                            ) : null}
                          </span>
                        </span>
                        <span className="pos-tile-body">
                          <span className="pos-tile-name">{p.name}</span>
                          {ranked ? (
                            <span className="pos-stock">{t("soldToday", { count: p.soldToday })}</span>
                          ) : (
                            <StockHint available={p.available} />
                          )}
                        </span>
                      </button>
                      <div className="pos-tile-foot">
                        <span className="pos-tile-price">{money(p.salePrice)}</span>
                        {inCart > 0 ? (
                          <span className="pos-tile-stepper">
                            <button
                              type="button"
                              tabIndex={-1}
                              aria-label={`${t("less")}: ${p.name}`}
                              onClick={() => setQty(p.posArticleId, inCart - 1)}
                            >
                              <Minus className="h-3.5 w-3.5" />
                            </button>
                            <span className="pos-tile-qty">{inCart}</span>
                            <button
                              type="button"
                              tabIndex={-1}
                              className="pos-tile-plus-on"
                              aria-label={`${t("more")}: ${p.name}`}
                              disabled={out || (p.available != null && inCart >= p.available)}
                              onClick={() => addProduct(p)}
                            >
                              <Plus className="h-3.5 w-3.5" />
                            </button>
                          </span>
                        ) : (
                          <button
                            type="button"
                            tabIndex={-1}
                            className="pos-tile-add"
                            aria-label={t("addArticle", { name: p.name })}
                            disabled={out}
                            onClick={() => addProduct(p)}
                          >
                            <Plus className="h-4 w-4" />
                          </button>
                        )}
                      </div>
                      {p.type === "RECIPE" && p.instructions ? (
                        <button
                          type="button"
                          className="pos-tile-guide"
                          aria-label={t("viewRecipeGuide")}
                          title={t("viewRecipeGuide")}
                          onClick={(e) => {
                            e.stopPropagation();
                            setRecipeGuide({ name: p.name, instructions: p.instructions! });
                          }}
                        >
                          <ClipboardList className="h-3.5 w-3.5" />
                        </button>
                      ) : null}
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {booked ? (
            <div className="pos-toast" role="status" key={booked.saleId}>
              <div className="pos-toast-row">
                <span className="pos-toast-check" aria-hidden>
                  <Check className="h-4 w-4" strokeWidth={3} />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="pos-toast-title">
                    {t("booked", { method: methodLabel(t, booked.method, booked.cardBrand), amount: money(booked.total) })}
                  </span>
                  <span className="pos-toast-sub">
                    {t("bookedSub", { no: booked.transactionNo, count: booked.count })}
                  </span>
                </span>
                <button type="button" className="pos-toast-btn" onClick={() => go(`/pos/receipt/${booked.saleId}`)}>
                  {t("receipt")}
                </button>
                {canRefund ? (
                  <button
                    type="button"
                    className="pos-toast-btn pos-toast-btn-strong"
                    disabled={undoMutation.isPending}
                    onClick={() => undoMutation.mutate(booked)}
                  >
                    {undoMutation.isPending ? t("undoing") : t("undo")}
                  </button>
                ) : null}
              </div>
              <span className="pos-toast-bar" aria-hidden style={{ animationDuration: `${UNDO_MS}ms` }} />
            </div>
          ) : null}
        </section>

        {/* ── Cart ── */}
        <aside className="pos-cart" data-open={cartOpen} aria-label={t("order")}>
          <div className="pos-cart-head">
            <div className="min-w-0 flex-1">
              <div className="pos-cart-title">{t("order")}</div>
              <div className="pos-cart-sub">
                <span className={bump} key={`c${flash?.n ?? 0}`}>
                  {t("articleCount", { count: totals.count })}
                </span>
              </div>
            </div>
            <ParkButton disabled={cart.length === 0} onPark={parkCurrent} />
            <button
              type="button"
              className="pos-soft-btn pos-soft-btn-icon"
              disabled={cart.length === 0}
              aria-label={t("clearCart")}
              title={t("clearCart")}
              onClick={() => {
                resetSale();
                focusBarcode();
              }}
            >
              <Trash2 className="h-4 w-4" />
            </button>
            <button
              type="button"
              className="pos-soft-btn pos-soft-btn-icon tablet:hidden desktop:hidden"
              onClick={() => setCartOpen(false)}
              aria-label={t("close")}
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          <div className="pos-lines">
            {cart.length === 0 ? (
              <div className="pos-cart-empty">
                <span className="pos-cart-empty-icon">
                  <ShoppingBag className="h-6 w-6" />
                </span>
                <div className="mt-3 text-[15px] font-semibold text-[var(--text)]">{t("cartEmpty")}</div>
                <div className="mt-1 text-[13.5px]">{t("cartEmptyHint")}</div>
              </div>
            ) : (
              cart.map((l) => {
                const gross = l.unitPrice * l.quantity;
                const net = l.isComplimentary ? 0 : gross * totals.factor;
                const showGross = l.isComplimentary || lineDiscounted;
                const short = l.available != null && l.quantity > l.available;
                const atMax = l.available != null && l.quantity >= l.available;
                const img = productById.get(l.posArticleId)?.imageUrl ?? null;
                const isOpen = openLine === l.posArticleId;
                const lit = flash?.id === l.posArticleId ? (flash.n % 2 ? "pos-flash-a" : "pos-flash-b") : "";
                return (
                  <div key={l.posArticleId} className="pos-line" data-free={l.isComplimentary} data-short={short}>
                    <div className={`pos-line-row ${lit}`}>
                      <button
                        type="button"
                        className="pos-line-main"
                        aria-expanded={isOpen}
                        aria-label={t("lineActions", { name: l.name })}
                        onClick={() => setOpenLine(isOpen ? null : l.posArticleId)}
                      >
                        <span className="pos-line-thumb">
                          {img ? (
                            // eslint-disable-next-line @next/next/no-img-element
                            <img src={img} alt="" />
                          ) : (
                            <span style={{ color: hotelColor(l.name) }}>{personInitials(l.name)}</span>
                          )}
                        </span>
                        <span className="min-w-0 flex-1">
                          <span className="pos-line-name">{l.name}</span>
                          <span className="pos-line-sub">
                            <span className="tabular-nums">{money(l.unitPrice)}</span>
                            {l.isComplimentary ? <span className="pos-mini-badge pos-mini-badge-ok">{t("free")}</span> : null}
                            {l.available != null && (short || l.available <= LOW_STOCK) ? (
                              <span className={short ? "text-[var(--danger)]" : undefined}>
                                · {t("stockLeft", { count: l.available })}
                              </span>
                            ) : null}
                          </span>
                        </span>
                      </button>
                      <div className="pos-stepper">
                        <button type="button" onClick={() => setQty(l.posArticleId, l.quantity - 1)} aria-label={`${t("less")}: ${l.name}`}>
                          <Minus className="h-3.5 w-3.5" />
                        </button>
                        <QtyField value={l.quantity} onCommit={(n) => setQty(l.posArticleId, n)} label={t("changeQty")} />
                        <button
                          type="button"
                          onClick={() => setQty(l.posArticleId, l.quantity + 1)}
                          disabled={atMax}
                          aria-label={`${t("more")}: ${l.name}`}
                        >
                          <Plus className="h-3.5 w-3.5" />
                        </button>
                      </div>
                      <span className="pos-line-total">
                        {showGross ? <span className="pos-line-gross">{money(gross)}</span> : null}
                        {money(net)}
                      </span>
                    </div>
                    {isOpen ? (
                      <div className="pos-line-actions">
                        {canDiscount ? (
                          <button type="button" className="pos-chip-btn" data-on={l.isComplimentary} onClick={() => toggleFree(l.posArticleId)}>
                            <Gift className="h-3.5 w-3.5" />
                            {t("free")}
                          </button>
                        ) : null}
                        <button type="button" className="pos-chip-btn pos-chip-danger" onClick={() => removeLine(l.posArticleId)}>
                          <Trash2 className="h-3.5 w-3.5" />
                          {t("remove")}
                        </button>
                      </div>
                    ) : null}
                  </div>
                );
              })
            )}
          </div>

          <div className="pos-cart-foot">
            {hasFree ? (
              reasonOpen || !freeReason.trim() ? (
                <div className="pos-box">
                  <div className="pos-field-label">{t("freeReason")}</div>
                  <div className="flex flex-wrap gap-1.5">
                    {(bootstrap.complimentaryReasons ?? []).map((r) => (
                      <button
                        key={r}
                        type="button"
                        className="pos-chip-btn"
                        data-on={!customReason && freeReason === r}
                        onClick={() => chooseReason(r)}
                      >
                        {r}
                      </button>
                    ))}
                    <button
                      type="button"
                      className="pos-chip-btn"
                      data-on={customReason}
                      onClick={() => {
                        setCustomReason(true);
                        setFreeReason("");
                      }}
                    >
                      {t("freeReasonOther")}
                    </button>
                  </div>
                  {customReason ? (
                    <input
                      autoFocus
                      className="pos-input mt-2"
                      placeholder={t("freeReasonCustom")}
                      value={freeReason}
                      onChange={(e) => setFreeReason(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter") {
                          e.preventDefault();
                          chooseReason(freeReason);
                        }
                      }}
                    />
                  ) : null}
                </div>
              ) : (
                <div className="flex items-center gap-2 text-[13px] text-[var(--text-muted)]">
                  <Gift className="h-4 w-4 shrink-0 text-[var(--success)]" />
                  <span className="min-w-0 flex-1 truncate">
                    {t("freeReason")}: <strong className="font-semibold text-[var(--text)]">{freeReason}</strong>
                  </span>
                  <button type="button" className="pos-link-btn" onClick={() => setReasonOpen(true)}>
                    {t("changeReason")}
                  </button>
                </div>
              )
            ) : canDiscount ? (
              discountOpen && cart.length > 0 ? (
                <div className="pos-discount-pick" role="group" aria-label={t("discountOrVoucher")}>
                  <div className="flex flex-wrap items-center gap-2">
                    {bootstrap.vouchers.map((v) => (
                      <button
                        key={v.code}
                        type="button"
                        className="pos-voucher"
                        data-on={discount.kind === "voucher" && discount.code === v.code}
                        onClick={() => applyVoucher(v.code, v.discountPercent)}
                      >
                        {v.name}
                        <span>−{v.discountPercent} %</span>
                      </button>
                    ))}
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    <div className="pos-addon-input">
                      <input
                        inputMode="decimal"
                        aria-label={t("manualPercent")}
                        placeholder={t("manualPercent")}
                        value={manualPercent}
                        onChange={(e) => setManualPercent(e.target.value)}
                        onBlur={() => manualPercent && applyManualPercent()}
                        onKeyDown={(e) => e.key === "Enter" && applyManualPercent()}
                      />
                      <span>%</span>
                    </div>
                    <div className="pos-addon-input">
                      <input
                        inputMode="decimal"
                        aria-label={t("manualAmount")}
                        placeholder={t("manualAmount")}
                        value={manualAmount}
                        onChange={(e) => setManualAmount(e.target.value)}
                        onBlur={() => manualAmount && applyManualAmount()}
                        onKeyDown={(e) => e.key === "Enter" && applyManualAmount()}
                      />
                      <span>{currency}</span>
                    </div>
                  </div>
                  <div className="flex items-center gap-3">
                    <button type="button" className="pos-link-btn" onClick={() => setDiscountOpen(false)}>
                      {t("cancelPick")}
                    </button>
                    {discount.kind !== "none" ? (
                      <button type="button" className="pos-link-btn pos-link-danger" onClick={clearDiscount}>
                        {t("clearDiscount")}
                      </button>
                    ) : null}
                  </div>
                </div>
              ) : discountLabel ? (
                <div className="flex items-center gap-2">
                  <span className="pos-discount-chip">
                    <Tag className="h-3.5 w-3.5 shrink-0" />
                    {discountLabel}
                    <button type="button" onClick={clearDiscount} aria-label={t("clearDiscount")} title={t("clearDiscount")}>
                      <X className="h-3.5 w-3.5" />
                    </button>
                  </span>
                  <button type="button" className="pos-link-btn" disabled={cart.length === 0} onClick={() => setDiscountOpen(true)}>
                    {t("changeDiscount")}
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  className="pos-discount-open"
                  onClick={() => setDiscountOpen(true)}
                  aria-expanded={false}
                  disabled={cart.length === 0}
                >
                  <Tag className="h-4 w-4 shrink-0" />
                  <span className="flex-1 text-left">{t("discountOrVoucher")}</span>
                  <ChevronDown className="h-4 w-4 shrink-0" />
                </button>
              )
            ) : null}

            <div className="pos-sum">
              <div className="pos-sum-row">
                <span>{t("subtotal")}</span>
                <span>{money(totals.subtotal)}</span>
              </div>
              {totals.discountAmount > 0 ? (
                <div className="pos-sum-row">
                  <span>
                    {t("discount")}
                    {discountLabel ? ` ${discountLabel}` : ""}
                  </span>
                  <span>−{money(totals.discountAmount)}</span>
                </div>
              ) : null}
              <div className="pos-sum-row">
                <span>{t("vatIncluded")}</span>
                <span>{money(totals.vat)}</span>
              </div>
            </div>
            <div className="pos-sum-total">
              <span>{t("totalDue")}</span>
              <strong className={bump} key={`t${flash?.n ?? 0}`}>
                {money(totals.total)}
              </strong>
            </div>

            {error ? (
              <div className="pos-alert" role="alert">
                {error}
              </div>
            ) : null}
            {notice && !error ? (
              <div className="pos-note" role="status">
                <span className="min-w-0 flex-1">{notice}</span>
                <button type="button" className="pos-icon-btn" aria-label={t("close")} onClick={() => setNotice(null)}>
                  <X className="h-4 w-4" />
                </button>
              </div>
            ) : null}

            {payButtons}
          </div>
        </aside>
      </div>

      {/* Phone: the cart sits behind a bar at the bottom. */}
      <button type="button" className="pos-mobile-bar" onClick={() => setCartOpen(true)} disabled={cartOpen}>
        <ShoppingBag className="h-4 w-4 shrink-0" />
        <span className="flex-1 text-left">{t("articleCount", { count: totals.count })}</span>
        <strong className="tabular-nums">{money(totals.total)}</strong>
      </button>

      {payMethod ? (
        <PayDialog
          method={payMethod}
          total={totals.total}
          discountNote={
            totals.discountAmount > 0 && discountLabel
              ? t("inclDiscount", { label: discountLabel, amount: money(totals.discountAmount) })
              : null
          }
          currency={currency}
          locale={locale}
          cardBrands={bootstrap.cardBrands}
          busy={payMutation.isPending}
          error={payError}
          onMethod={(m) => {
            setPayError(null);
            setPayMethod(m);
          }}
          onCancel={() => {
            if (payMutation.isPending) return;
            setPayMethod(null);
            focusBarcode();
          }}
          onConfirm={(v) =>
            payMutation.mutate({ method: payMethod, ...v, snapshot: { lines: cart, discount, freeReason } })
          }
        />
      ) : null}

      {paid ? (
        <PaidOverlay
          paid={paid}
          currency={currency}
          locale={locale}
          onReceipt={() => go(`/pos/receipt/${paid.saleId}`)}
          onClose={() => {
            setPaid(null);
            focusBarcode();
          }}
        />
      ) : null}

      {helpOpen ? (
        <PosShortcutsDialog
          onClose={() => {
            setHelpOpen(false);
            focusBarcode();
          }}
        />
      ) : null}

      <SalesDrawer
        open={salesOpen}
        currency={currency}
        locale={locale}
        onClose={() => setSalesOpen(false)}
        onOpenSale={(id) => go(`/pos/receipt/${id}`)}
      />

      {recipeGuide ? (
        <div
          className="pos-modal-backdrop"
          role="dialog"
          aria-modal="true"
          aria-labelledby="pos-recipe-title"
          onMouseDown={(e) => e.target === e.currentTarget && setRecipeGuide(null)}
          onKeyDown={(e) => e.key === "Escape" && setRecipeGuide(null)}
        >
          <div className="pos-modal max-w-lg">
            <div className="pos-modal-head">
              <div>
                <div className="text-[12px] font-medium text-[var(--text-dim)]">{t("recipeGuide")}</div>
                <h2 id="pos-recipe-title" className="text-[18px] font-semibold text-[var(--text)]">
                  {recipeGuide.name}
                </h2>
              </div>
              <button type="button" autoFocus className="pos-icon-btn" aria-label={t("close")} onClick={() => setRecipeGuide(null)}>
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="max-h-[60vh] overflow-y-auto px-6 pb-6 pt-2">
              <pre className="whitespace-pre-wrap font-sans text-[14.5px] leading-relaxed text-[var(--text)]">
                {recipeGuide.instructions}
              </pre>
            </div>
          </div>
        </div>
      ) : null}

      {tileMenu ? (
        <div
          className="pos-popover fixed w-[220px] p-1"
          style={{ left: tileMenu.x, top: tileMenu.y }}
          role="menu"
          onPointerDown={(e) => e.stopPropagation()}
        >
          <button
            type="button"
            role="menuitem"
            className="pos-menu-row"
            onClick={() => toggleFavorite(tileMenu.productId, !tileMenu.isFavorite)}
          >
            <Star className="h-4 w-4" fill={tileMenu.isFavorite ? "currentColor" : "none"} />
            {tileMenu.isFavorite ? t("removeFavorite") : t("addFavorite")}
          </button>
        </div>
      ) : null}
    </PosTerminalShell>
  );
}

function StockHint({ available }: { available: number | null }) {
  const t = useTranslations("pos");
  if (available == null) return <span className="pos-stock">&nbsp;</span>;
  if (available <= 0) return <span className="pos-stock pos-stock-out">{t("outOfStock")}</span>;
  if (available <= LOW_STOCK) return <span className="pos-stock pos-stock-low">{t("stockLeft", { count: available })}</span>;
  return <span className="pos-stock">{t("inStock", { count: available })}</span>;
}

/** Quantity that can be typed; it is applied on Enter or when leaving the field. */
function QtyField({ value, onCommit, label }: { value: number; onCommit: (n: number) => void; label: string }) {
  const [draft, setDraft] = useState(String(value));
  useEffect(() => setDraft(String(value)), [value]);
  function commit() {
    const n = Number.parseInt(draft, 10);
    if (Number.isFinite(n) && n !== value) onCommit(n);
    else setDraft(String(value));
  }
  return (
    <input
      className="pos-stepper-value"
      inputMode="numeric"
      aria-label={label}
      value={draft}
      onChange={(e) => setDraft(e.target.value.replace(/\D/g, "").slice(0, 3))}
      onFocus={(e) => e.target.select()}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === "Enter") {
          e.preventDefault();
          commit();
          (e.target as HTMLInputElement).blur();
        }
      }}
    />
  );
}
