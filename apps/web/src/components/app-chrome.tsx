"use client";

import { useTranslations } from "next-intl";
import { signOut, useSession } from "next-auth/react";
import { useLocale } from "next-intl";
import {
  CircleHelp,
  ExternalLink,
  Keyboard,
  Languages,
  LogOut,
  Menu,
  Search,
  X,
} from "lucide-react";
import {
  useEffect,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactNode,
  type Ref,
} from "react";
import { NotificationBell } from "./notification-bell";
import { HotelSwitcher } from "./hotel-switcher";
import { useAppKeyboard } from "./keyboard-provider";
import { flattenNavItems, type NavItemDef, type NavSectionDef } from "@/lib/nav";
import { personInitials } from "@/lib/hotel-badge";
import { LogoMark } from "./logo-mark";

/** Logo: a stock box on a navy tile with a blue accent line. */
export { LogoMark };

export function AppLogo() {
  return (
    <div className="flex shrink-0 items-center gap-2.5">
      <LogoMark />
      <span className="app-wordmark mobile:hidden">
        Prize <span>Inventur</span>
      </span>
    </div>
  );
}

function useIsMac() {
  const [mac, setMac] = useState(false);
  useEffect(() => {
    setMac(/Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent));
  }, []);
  return mac;
}

function UserMenu({ onSwitchLocale }: { onSwitchLocale: () => void }) {
  const { data: session } = useSession();
  const locale = useLocale();
  const ta = useTranslations("auth");
  const th = useTranslations("header");
  const ts = useTranslations("shortcuts");
  const { openShortcutsHelp } = useAppKeyboard();
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const user = session?.user;

  useEffect(() => {
    if (!open) return;
    function onDoc(e: MouseEvent) {
      if (!ref.current?.contains(e.target as Node)) setOpen(false);
    }
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") setOpen(false);
    }
    document.addEventListener("mousedown", onDoc);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDoc);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  return (
    <div className="relative" ref={ref}>
      <button
        type="button"
        className="icon-btn !px-1"
        aria-expanded={open}
        aria-haspopup="menu"
        aria-label={th("account")}
        onClick={() => setOpen((v) => !v)}
      >
        <span className="user-avatar">{personInitials(user?.name)}</span>
      </button>
      {open ? (
        <div className="popover absolute right-0 z-50 mt-2 w-64" role="menu">
          <div className="border-b border-[var(--border-subtle)] px-3.5 py-3">
            <div className="truncate text-[13px] font-semibold">{user?.name}</div>
            <div className="truncate text-[12px] text-[var(--text-dim)]">{user?.email}</div>
            <div className="mt-1.5 text-[11px] text-[var(--text-dim)]">
              {user?.roleCode && th.has(`roles.${user.roleCode}`) ? th(`roles.${user.roleCode}`) : user?.roleCode}
              {user?.accountType === "GROUP" ? ` · ${th("group")}` : ""}
            </div>
          </div>
          <div className="py-1.5">
            <button
              type="button"
              role="menuitem"
              className="popover-item w-[calc(100%-0.75rem)]"
              onClick={() => {
                setOpen(false);
                onSwitchLocale();
              }}
            >
              <Languages className="h-4 w-4 text-[var(--text-dim)]" />
              <span className="flex-1 text-left">{th("language")}</span>
              <span className="text-[12px] text-[var(--text-dim)]">
                {locale === "de" ? "Deutsch → English" : "English → Deutsch"}
              </span>
            </button>
            <button
              type="button"
              role="menuitem"
              className="popover-item w-[calc(100%-0.75rem)]"
              onClick={() => {
                setOpen(false);
                openShortcutsHelp();
              }}
            >
              <Keyboard className="h-4 w-4 text-[var(--text-dim)]" />
              <span className="flex-1 text-left">{ts("title")}</span>
              <span className="kbd">?</span>
            </button>
          </div>
          <div className="border-t border-[var(--border-subtle)] py-1.5">
            <button
              type="button"
              role="menuitem"
              className="popover-item w-[calc(100%-0.75rem)] text-[var(--danger)]"
              onClick={() => signOut({ callbackUrl: `/${locale}/login` })}
            >
              <LogOut className="h-4 w-4" />
              <span className="flex-1 text-left">{ta("signOut")}</span>
            </button>
          </div>
        </div>
      ) : null}
    </div>
  );
}

/** Top bar of every office page: logo, hotel, search, help, bell, account. */
export function AppTopBar({
  drawerOpen,
  onToggleMenu,
  onOpenSearch,
  onSwitchLocale,
}: {
  drawerOpen: boolean;
  onToggleMenu: () => void;
  onOpenSearch?: () => void;
  onSwitchLocale: () => void;
}) {
  const th = useTranslations("header");
  const { openShortcutsHelp } = useAppKeyboard();
  const mac = useIsMac();

  return (
    <header className="app-topbar">
      <button
        type="button"
        className="icon-btn desktop:hidden"
        onClick={onToggleMenu}
        aria-label="Menu"
      >
        {drawerOpen ? <X /> : <Menu />}
      </button>
      <AppLogo />
      <span className="topbar-slash mobile:hidden">/</span>
      <HotelSwitcher />
      <div className="ml-auto flex items-center gap-1">
        {onOpenSearch ? (
          <button
            type="button"
            onClick={onOpenSearch}
            className="topbar-search mr-2 mobile:hidden"
          >
            <Search className="h-4 w-4" />
            <span className="truncate">{th("searchHint")}</span>
            <kbd className="kbd ml-auto">{mac ? "⌘K" : "Ctrl K"}</kbd>
          </button>
        ) : null}
        {onOpenSearch ? (
          <button
            type="button"
            onClick={onOpenSearch}
            className="icon-btn tablet:hidden desktop:hidden"
            aria-label={th("searchPlaceholder")}
          >
            <Search />
          </button>
        ) : null}
        <button
          type="button"
          className="icon-btn mobile:hidden"
          onClick={openShortcutsHelp}
          title={th("help")}
          aria-label={th("help")}
        >
          <CircleHelp />
        </button>
        <NotificationBell />
        <UserMenu onSwitchLocale={onSwitchLocale} />
      </div>
    </header>
  );
}

export type NavLinkProps = {
  className: string;
  "data-nav-item": true;
  "data-active": "true" | "false";
  "data-kbd-index": number;
  tabIndex: number;
  title?: string;
  children: ReactNode;
};

/** Sidebar with section headings, a footer group and arrow-key navigation. */
export function SidebarNav({
  sections,
  isActive,
  renderLink,
  navRef,
  ariaLabel,
}: {
  sections: NavSectionDef[];
  isActive: (href: string) => boolean;
  renderLink: (item: NavItemDef, props: NavLinkProps) => ReactNode;
  navRef?: Ref<HTMLElement>;
  ariaLabel: string;
}) {
  const t = useTranslations("nav");
  const th = useTranslations("header");
  const flat = flattenNavItems(sections);
  const main = sections.filter((s) => !s.footer);
  const footer = sections.filter((s) => s.footer);

  function onKeyDown(e: ReactKeyboardEvent) {
    if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(e.key)) return;
    e.preventDefault();
    const root = e.currentTarget as HTMLElement;
    const nodes = Array.from(root.querySelectorAll<HTMLElement>("[data-nav-item]"));
    const current = nodes.indexOf(document.activeElement as HTMLElement);
    let next = current < 0 ? 0 : current;
    if (e.key === "ArrowDown") next = Math.min(nodes.length - 1, current + 1);
    if (e.key === "ArrowUp") next = Math.max(0, current - 1);
    if (e.key === "Home") next = 0;
    if (e.key === "End") next = nodes.length - 1;
    nodes[next]?.focus();
  }

  function item(it: NavItemDef) {
    const Icon = it.icon;
    return (
      <li key={it.href}>
        {renderLink(it, {
          className: "nav-item",
          "data-nav-item": true,
          "data-active": isActive(it.href) ? "true" : "false",
          "data-kbd-index": flat.indexOf(it),
          tabIndex: 0,
          title: it.external ? th("openTill") : it.demo ? t("demoHint") : undefined,
          children: (
            <>
              <Icon />
              <span className="min-w-0 flex-1 truncate">{t(`items.${it.labelKey}`)}</span>
              {it.demo ? (
                <span className="nav-tag nav-tag-demo">{t("demoBadge")}</span>
              ) : it.external ? (
                <ExternalLink className="!h-3.5 !w-3.5 opacity-70" />
              ) : null}
            </>
          ),
        })}
      </li>
    );
  }

  return (
    <aside className="app-sidebar" onKeyDown={onKeyDown}>
      <nav
        ref={navRef}
        className="flex-1 overflow-y-auto px-2.5 pb-3 pt-2.5 outline-none"
        aria-label={ariaLabel}
      >
        {main.map((section) => (
          <div key={section.id}>
            {section.titleKey ? (
              <div className="sidebar-section-label">{t(section.titleKey)}</div>
            ) : null}
            <ul>{section.items.map(item)}</ul>
          </div>
        ))}
      </nav>
      {footer.length ? (
        <div className="sidebar-footer">
          <ul>{footer.flatMap((s) => s.items).map(item)}</ul>
        </div>
      ) : null}
    </aside>
  );
}

/** Top bar over sidebar and content; the sidebar becomes a drawer below desktop width. */
export function ChromeFrame({
  topBar,
  sidebar,
  drawerOpen,
  onCloseDrawer,
  mainProps,
  children,
  after,
}: {
  topBar: ReactNode;
  sidebar: ReactNode;
  drawerOpen: boolean;
  onCloseDrawer: () => void;
  mainProps?: Record<string, string | number>;
  children: ReactNode;
  after?: ReactNode;
}) {
  return (
    <div className="app-canvas flex h-screen flex-col overflow-hidden">
      {topBar}
      <div className="flex min-h-0 flex-1">
        <div className="hidden desktop:flex">{sidebar}</div>
        {drawerOpen ? (
          <div className="fixed inset-x-0 bottom-0 top-14 z-40 desktop:hidden">
            <div className="absolute inset-0 bg-[rgba(16,24,40,0.32)]" onClick={onCloseDrawer} />
            <div className="absolute inset-y-0 left-0 z-50 shadow-[var(--shadow-md)]">{sidebar}</div>
          </div>
        ) : null}
        <div className="flex min-w-0 flex-1 flex-col">
          <main className="min-h-0 flex-1 overflow-auto" {...mainProps}>
            <div className="mx-auto w-full max-w-[1680px] px-4 py-4 tablet:px-6 tablet:py-5 desktop:px-7 desktop:py-[22px]">
              {children}
            </div>
          </main>
          {after}
        </div>
      </div>
    </div>
  );
}
