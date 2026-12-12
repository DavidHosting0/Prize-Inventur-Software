"use client";

import { useEffect, useState, type ReactNode } from "react";
import { useSession, signOut } from "next-auth/react";
import { useLocale, useTranslations } from "next-intl";
import { LayoutDashboard, LogOut, Wallet } from "lucide-react";
import { HotelLink } from "@/components/hotel-link";
import { LogoMark } from "@/components/logo-mark";
import { personInitials } from "@/lib/hotel-badge";

/** Clock that only renders on the client, so server and browser never disagree. */
function useClock(locale: string) {
  const [now, setNow] = useState<Date | null>(null);
  useEffect(() => {
    setNow(new Date());
    const id = window.setInterval(() => setNow(new Date()), 15_000);
    return () => window.clearInterval(id);
  }, []);
  if (!now) return { time: "", date: "" };
  const tag = locale === "de" ? "de-CH" : "en-GB";
  return {
    time: new Intl.DateTimeFormat(tag, { hour: "2-digit", minute: "2-digit" }).format(now),
    date: new Intl.DateTimeFormat(tag, {
      weekday: "short",
      day: "numeric",
      month: "short",
    }).format(now),
  };
}

/** Full-screen till chrome in the app's light design. */
export function PosTerminalShell({
  children,
  title,
  actions,
}: {
  children: ReactNode;
  title?: string;
  /** Extra header buttons of the page (e.g. sales, parked orders). */
  actions?: ReactNode;
}) {
  const { data: session } = useSession();
  const locale = useLocale();
  const t = useTranslations("pos");
  const ta = useTranslations("auth");
  const th = useTranslations("header");
  const { time, date } = useClock(locale);
  const user = session?.user;

  const hotelName =
    user?.hotelName?.trim() ||
    (user?.hotelSlug
      ? user.hotelSlug.charAt(0).toUpperCase() + user.hotelSlug.slice(1)
      : "");
  const roleKey = `roles.${user?.roleCode ?? ""}`;
  const role = user?.roleCode ? (th.has(roleKey) ? th(roleKey) : user.roleCode) : "";

  return (
    <div data-pos-terminal className="pos-terminal flex h-dvh flex-col overflow-hidden">
      <header className="pos-head">
        <div className="flex min-w-0 items-center gap-2.5">
          <HotelLink href="/pos" className="flex min-w-0 items-center gap-2.5" aria-label={t("title")}>
            <LogoMark size={30} />
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <span className="truncate text-[14px] font-semibold text-[var(--text)]">
                  {hotelName}
                </span>
                <span className="pos-head-chip mobile:hidden">{t("title")}</span>
              </div>
              {title ? (
                <div className="truncate text-[11.5px] text-[var(--text-dim)] mobile:hidden">
                  {title}
                </div>
              ) : null}
            </div>
          </HotelLink>
        </div>

        <div className="pos-head-clock mobile:hidden" suppressHydrationWarning>
          <span className="pos-head-time">{time}</span>
          <span className="pos-head-date">{date}</span>
        </div>

        <div className="ml-auto flex items-center gap-1.5">
          {actions}
          <HotelLink href="/pos/cash-close" className="pos-head-btn" title={t("cashClose")}>
            <Wallet className="h-4 w-4 shrink-0" />
            <span className="mobile:hidden tablet:hidden">{t("cashClose")}</span>
          </HotelLink>
          <HotelLink href="/dashboard" className="pos-head-btn" title={t("backToOffice")}>
            <LayoutDashboard className="h-4 w-4 shrink-0" />
            <span className="mobile:hidden tablet:hidden">{t("backToOffice")}</span>
          </HotelLink>
          <div className="pos-head-user mobile:hidden">
            <span className="pos-avatar" aria-hidden>
              {personInitials(user?.name)}
            </span>
            <div className="min-w-0 tablet:hidden">
              <div className="truncate text-[12.5px] font-semibold text-[var(--text)]">
                {user?.name}
              </div>
              <div className="truncate text-[11px] text-[var(--text-dim)]">{role}</div>
            </div>
          </div>
          <button
            type="button"
            onClick={() => signOut({ callbackUrl: `/${locale}/login` })}
            className="pos-head-btn pos-head-btn-icon"
            title={ta("signOut")}
            aria-label={ta("signOut")}
          >
            <LogOut className="h-4 w-4" />
          </button>
        </div>
      </header>
      <main className="min-h-0 flex-1 overflow-hidden">{children}</main>
    </div>
  );
}
