"use client";

import {
  forwardRef,
  useCallback,
  useEffect,
  useState,
  useSyncExternalStore,
  type ButtonHTMLAttributes,
  type ReactNode,
} from "react";
import { useQuery } from "@tanstack/react-query";
import { useSession, signOut } from "next-auth/react";
import { useLocale, useTranslations } from "next-intl";
import { ChevronRight, LayoutDashboard, LogOut, Moon, ShoppingBasket, Sun, Wallet } from "lucide-react";
import { HotelLink } from "@/components/hotel-link";
import { PosSky } from "@/components/pos-sky";
import { formatMoney } from "@/lib/money";
import { personInitials } from "@/lib/hotel-badge";
import { skyPhase, type SkyPhase } from "@/lib/sky-phase";

// ─── Light / dark ──────────────────────────────────────────────────────────
// Kept per device, like the parked orders: the bar till can stay dark.

const THEME_KEY = "prize-pos-theme";
const themeListeners = new Set<() => void>();

function readTheme(): "light" | "dark" {
  try {
    return window.localStorage.getItem(THEME_KEY) === "dark" ? "dark" : "light";
  } catch {
    return "light";
  }
}

function usePosTheme() {
  const theme = useSyncExternalStore(
    (cb) => {
      themeListeners.add(cb);
      return () => {
        themeListeners.delete(cb);
      };
    },
    readTheme,
    () => "light" as const
  );
  const toggle = useCallback(() => {
    try {
      window.localStorage.setItem(THEME_KEY, readTheme() === "dark" ? "light" : "dark");
    } catch {
      // Storage blocked: the switch just does nothing.
    }
    themeListeners.forEach((cb) => cb());
  }, []);
  return { theme, toggle };
}

// ─── Clock ─────────────────────────────────────────────────────────────────

/** Clock that only renders on the client, so server and browser never disagree. */
function useClock(locale: string) {
  const [now, setNow] = useState<Date | null>(null);
  useEffect(() => {
    setNow(new Date());
    const id = window.setInterval(() => setNow(new Date()), 15_000);
    return () => window.clearInterval(id);
  }, []);
  if (!now) return null;
  const tag = locale === "de" ? "de-CH" : "en-GB";
  return {
    phase: skyPhase(now) as SkyPhase,
    time: new Intl.DateTimeFormat(tag, { hour: "2-digit", minute: "2-digit" }).format(now),
    weekday: new Intl.DateTimeFormat(tag, { weekday: "long" }).format(now),
    date: new Intl.DateTimeFormat(tag, { day: "numeric", month: "long" }).format(now),
  };
}

// ─── Shift ─────────────────────────────────────────────────────────────────

type ShiftData = {
  session: null | { openedAt: string };
  totals: { TOTAL: number } | null;
  salesCount?: number;
};

/** The open cash session of this hotel: since when, how many sales, how much. */
function useShift(enabled: boolean) {
  return useQuery({
    queryKey: ["cash-session"],
    enabled,
    refetchInterval: 120_000,
    queryFn: async () => {
      const res = await fetch("/api/v1/cash-sessions");
      if (!res.ok) throw new Error("load failed");
      return (await res.json()) as ShiftData;
    },
  });
}

// ─── Rail ──────────────────────────────────────────────────────────────────

type RailItemProps = {
  icon: ReactNode;
  label: string;
  active?: boolean;
  badge?: number;
} & ButtonHTMLAttributes<HTMLButtonElement>;

/** A button in the till's left rail (icon above a short label). */
export const PosRailButton = forwardRef<HTMLButtonElement, RailItemProps>(function PosRailButton(
  { icon, label, active, badge, ...rest },
  ref
) {
  return (
    <button ref={ref} type="button" className="pos-rail-item" data-active={active} {...rest}>
      {icon}
      <span>{label}</span>
      {badge ? <span className="pos-rail-badge">{badge}</span> : null}
    </button>
  );
});

function RailLink({ href, icon, label, active }: { href: string; icon: ReactNode; label: string; active?: boolean }) {
  return (
    <HotelLink href={href} className="pos-rail-item" data-active={active} aria-current={active ? "page" : undefined}>
      {icon}
      <span>{label}</span>
    </HotelLink>
  );
}

/** Full-screen till chrome: a rail on the left, a header with search, clock and shift. */
export function PosTerminalShell({
  children,
  title,
  toolbar,
  rail,
  current = "pos",
}: {
  children: ReactNode;
  /** Shown in the header when the page has no toolbar (receipt, cash close). */
  title?: string;
  /** Search, scanner and help of the till, next to the logo. */
  toolbar?: ReactNode;
  /** Extra rail buttons of the page (sales, parked orders), below "Till". */
  rail?: ReactNode;
  current?: "pos" | "close" | "other";
}) {
  const { data: session } = useSession();
  const locale = useLocale();
  const t = useTranslations("pos");
  const ta = useTranslations("auth");
  const th = useTranslations("header");
  const clock = useClock(locale);
  const { theme, toggle } = usePosTheme();
  const user = session?.user;
  const canClose =
    user?.roleCode === "ADMIN" ||
    user?.roleCode === "GROUP_ADMIN" ||
    (user?.permissions ?? []).includes("cash.close");
  const shift = useShift(Boolean(user) && canClose);

  const roleKey = `roles.${user?.roleCode ?? ""}`;
  const role = user?.roleCode ? (th.has(roleKey) ? th(roleKey) : user.roleCode) : "";
  const tag = locale === "de" ? "de-CH" : "en-GB";
  const open = shift.data?.session ?? null;
  // "16:44" for a shift opened today, "10.09., 16:44" for an older one.
  const openedAt = open ? new Date(open.openedAt) : null;
  const since = openedAt
    ? new Intl.DateTimeFormat(tag, {
        hour: "2-digit",
        minute: "2-digit",
        ...(openedAt.toDateString() === new Date().toDateString() ? {} : { day: "2-digit", month: "2-digit" }),
      }).format(openedAt)
    : null;
  const shiftTotal = shift.data?.totals?.TOTAL ?? 0;
  const shiftCount = shift.data?.salesCount ?? 0;
  const money = (n: number) => formatMoney(n, user?.currency ?? "CHF", user?.hotelLocale ?? "de-CH");

  const userBlock = (
    <>
      <span className="pos-avatar" aria-hidden>
        {personInitials(user?.name)}
      </span>
      <span className="pos-user-text">
        <span className="pos-user-name">{user?.name}</span>
        <span className="pos-user-sub">{since ? t("shiftLine", { time: since, amount: money(shiftTotal) }) : role}</span>
      </span>
    </>
  );

  return (
    <div data-pos-terminal data-pos-theme={theme} className="pos-terminal">
      <nav className="pos-rail" aria-label={t("title")}>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src="/brand/prize-mark.png" alt="Prize by Radisson" className="pos-logo-mark" />
        <RailLink
          href="/pos"
          icon={<ShoppingBasket className="h-5 w-5" />}
          label={t("railTill")}
          active={current === "pos"}
        />
        {rail}
        <RailLink
          href="/pos/cash-close"
          icon={<Wallet className="h-5 w-5" />}
          label={t("railClose")}
          active={current === "close"}
        />
        <span className="pos-rail-spacer" />
        <PosRailButton
          icon={theme === "dark" ? <Sun className="h-5 w-5" /> : <Moon className="h-5 w-5" />}
          label={theme === "dark" ? t("themeLight") : t("themeDark")}
          onClick={toggle}
        />
        <RailLink href="/dashboard" icon={<LayoutDashboard className="h-5 w-5" />} label={t("railOffice")} />
        <button
          type="button"
          className="pos-rail-item pos-rail-item-icon"
          onClick={() => signOut({ callbackUrl: `/${locale}/login` })}
          title={ta("signOut")}
          aria-label={ta("signOut")}
        >
          <LogOut className="h-5 w-5" />
        </button>
      </nav>

      <div className="pos-main">
        <header className="pos-head">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/brand/prize-wordmark.png" alt="Prize by Radisson" className="pos-logo-word" />
          <span className="pos-head-divider" aria-hidden />
          {toolbar ?? <div className="pos-head-title">{title}</div>}
          <span className="flex-1" />
          {clock ? (
            <div className="pos-clock">
              <PosSky phase={clock.phase} label={t(`sky.${clock.phase}`)} />
              <div className="pos-clock-text">
                <div className="pos-clock-time">{clock.time}</div>
                <div className="pos-clock-date">
                  <strong>{clock.weekday}</strong>, {clock.date}
                </div>
              </div>
            </div>
          ) : null}
          <span className="pos-head-divider pos-head-divider-user" aria-hidden />
          {since ? (
            <HotelLink href="/pos/cash-close" className="pos-user" title={t("shiftTitle", { count: shiftCount, time: since })}>
              {userBlock}
              <ChevronRight className="pos-user-chevron h-4 w-4" />
            </HotelLink>
          ) : (
            <div className="pos-user" data-static>
              {userBlock}
            </div>
          )}
        </header>
        <main className="pos-content">{children}</main>
      </div>
    </div>
  );
}
