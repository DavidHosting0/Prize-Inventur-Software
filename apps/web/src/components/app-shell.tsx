"use client";

import { useTranslations, useLocale } from "next-intl";
import { usePathname } from "@/i18n/navigation";
import { useRouter } from "next/navigation";
import { useSession } from "next-auth/react";
import {
  useCallback,
  useMemo,
  useState,
  type ReactNode,
  type MouseEvent,
} from "react";
import { HotelLink } from "./hotel-link";
import { PwaInstallBanner } from "./pwa-install-banner";
import { KeyboardProvider, useAppKeyboard } from "./keyboard-provider";
import { PageHeader } from "./page-header";
import { AppTopBar, ChromeFrame, SidebarNav } from "./app-chrome";
import type { Crumb } from "./breadcrumbs";
import { NAV_SECTIONS, flattenNavItems, findNavIndex } from "@/lib/nav";
import { hotelAppPath } from "@/lib/hotel-url";
import {
  isFullPageNavHref,
  navItemMatchesPath,
} from "@/lib/client-sections";
import {
  PageMetaProvider,
  usePageMetaState,
  useSetPageMeta,
} from "./page-meta";
import {
  HotelSectionProvider,
  useHotelSection,
} from "./hotel-section-provider";
import { HotelSectionOutlet } from "./hotel-section-outlet";
import dynamic from "next/dynamic";

const LazyGlobalSearch = dynamic(
  () => import("./global-search").then((m) => m.GlobalSearch),
  { ssr: false }
);
const LazyShortcutsHelp = dynamic(
  () => import("./shortcuts-help").then((m) => m.ShortcutsHelp),
  { ssr: false }
);

/**
 * The only part of the shell that follows the page meta. The page sets the
 * meta after every render; if the layout around the page followed it too, a
 * page opened from the sidebar would render again, set the meta again, and
 * loop until React gives up.
 */
function PageMetaHeader() {
  const th = useTranslations("header");
  const { data: session } = useSession();
  const { meta } = usePageMetaState();
  if (!meta.title) return null;
  return (
    <PageHeader
      title={meta.title}
      subtitle={meta.subtitle}
      breadcrumbs={meta.breadcrumbs}
      actions={meta.actions}
      titleAddon={meta.titleAddon}
      context={session?.user?.hotelName?.trim() || th("brandFallback")}
    />
  );
}

function AppShellLayout({
  children,
  searchOpen,
  setSearchOpen,
}: {
  children: React.ReactNode;
  searchOpen: boolean;
  setSearchOpen: (v: boolean) => void;
}) {
  const pathname = usePathname();
  const locale = useLocale();
  const router = useRouter();
  const { data: session } = useSession();
  const { sectionHref, navigateSection, warmSection, isClientSection } =
    useHotelSection();
  const flat = useMemo(() => flattenNavItems(), []);
  const activePath = sectionHref ?? pathname;
  const activeIndex = findNavIndex(activePath, flat);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const { registerNav, shortcutsHelpOpen, setShortcutsHelpOpen } =
    useAppKeyboard();

  function switchLocale() {
    const next = locale === "de" ? "en" : "de";
    const slug = session?.user?.hotelSlug;
    const path = sectionHref || pathname || "/dashboard";
    if (slug) {
      window.location.href = hotelAppPath(slug, next, path);
      return;
    }
    router.push(`/${next}${path.startsWith("/") ? path : `/${path}`}`);
  }

  function onNavClick(e: MouseEvent, href: string) {
    setDrawerOpen(false);
    if (isFullPageNavHref(href) || isClientSection(href)) {
      e.preventDefault();
      navigateSection(href);
    }
  }

  const sidebar = (
    <SidebarNav
      sections={NAV_SECTIONS}
      ariaLabel="Main"
      navRef={registerNav}
      isActive={(href) => navItemMatchesPath(activePath, href)}
      renderLink={(item, props) => (
        <HotelLink
          href={item.href}
          {...props}
          onClick={(e) => onNavClick(e, item.href)}
          onMouseEnter={() => warmSection(item.href)}
          onFocus={() => warmSection(item.href)}
          prefetch={item.href === "/pos"}
        />
      )}
    />
  );

  return (
    <>
      <ChromeFrame
        topBar={
          <AppTopBar
            drawerOpen={drawerOpen}
            onToggleMenu={() => setDrawerOpen((v) => !v)}
            onOpenSearch={() => setSearchOpen(true)}
            onSwitchLocale={switchLocale}
          />
        }
        sidebar={sidebar}
        drawerOpen={drawerOpen}
        onCloseDrawer={() => setDrawerOpen(false)}
        mainProps={{ "data-nav": activeIndex }}
        after={<PwaInstallBanner />}
      >
        <PageMetaHeader />
        <HotelSectionOutlet>{children}</HotelSectionOutlet>
      </ChromeFrame>

      {searchOpen ? (
        <LazyGlobalSearch onClose={() => setSearchOpen(false)} />
      ) : null}
      {shortcutsHelpOpen ? (
        <LazyShortcutsHelp
          open={shortcutsHelpOpen}
          onClose={() => setShortcutsHelpOpen(false)}
        />
      ) : null}
    </>
  );
}

function AppFrameInner({
  children,
  searchOpen,
  setSearchOpen,
}: {
  children: ReactNode;
  searchOpen: boolean;
  setSearchOpen: (v: boolean) => void;
}) {
  const { navigateSection } = useHotelSection();
  const onNavigate = useCallback(
    (href: string) => {
      navigateSection(href);
    },
    [navigateSection]
  );

  return (
    <KeyboardProvider
      onOpenSearch={() => setSearchOpen(true)}
      onNavigate={onNavigate}
    >
      <AppShellLayout searchOpen={searchOpen} setSearchOpen={setSearchOpen}>
        {children}
      </AppShellLayout>
    </KeyboardProvider>
  );
}

/** Persistent chrome for hotel app routes — mount once in the layout. */
export function AppFrame({ children }: { children: ReactNode }) {
  const [searchOpen, setSearchOpen] = useState(false);

  return (
    <PageMetaProvider>
      <HotelSectionProvider>
        <AppFrameInner searchOpen={searchOpen} setSearchOpen={setSearchOpen}>
          {children}
        </AppFrameInner>
      </HotelSectionProvider>
    </PageMetaProvider>
  );
}

/**
 * Page-level chrome registration. The sidebar/header stay mounted in AppFrame;
 * this only updates title / actions for the active route.
 */
export function AppShell({
  children,
  title,
  subtitle,
  breadcrumbs,
  actions,
  titleAddon,
}: {
  children: React.ReactNode;
  title: string;
  subtitle?: string;
  breadcrumbs?: Crumb[];
  actions?: ReactNode;
  titleAddon?: ReactNode;
}) {
  useSetPageMeta({ title, subtitle, breadcrumbs, actions, titleAddon });
  return <>{children}</>;
}
