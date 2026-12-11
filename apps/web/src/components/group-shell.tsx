"use client";

import { useTranslations, useLocale } from "next-intl";
import { Link, usePathname, useRouter } from "@/i18n/navigation";
import { useCallback, useMemo, useState, type ReactNode } from "react";
import { KeyboardProvider, useAppKeyboard } from "./keyboard-provider";
import { PageHeader } from "./page-header";
import { AppTopBar, ChromeFrame, SidebarNav } from "./app-chrome";
import type { Crumb } from "./breadcrumbs";
import { flattenNavItems, findNavIndex } from "@/lib/nav";
import { GROUP_NAV_SECTIONS } from "@/lib/group-nav";
import dynamic from "next/dynamic";

const LazyShortcutsHelp = dynamic(
  () => import("./shortcuts-help").then((m) => m.ShortcutsHelp),
  { ssr: false }
);

function GroupShellChrome({
  children,
  title,
  subtitle,
  breadcrumbs,
  actions,
}: {
  children: React.ReactNode;
  title: string;
  subtitle?: string;
  breadcrumbs?: Crumb[];
  actions?: ReactNode;
}) {
  const th = useTranslations("header");
  const pathname = usePathname();
  const locale = useLocale();
  const router = useRouter();
  const { registerNav, shortcutsHelpOpen, setShortcutsHelpOpen } =
    useAppKeyboard();
  const [drawerOpen, setDrawerOpen] = useState(false);

  const flat = useMemo(() => flattenNavItems(GROUP_NAV_SECTIONS), []);
  const activeIndex = findNavIndex(pathname, flat);

  function switchLocale() {
    const next = locale === "de" ? "en" : "de";
    router.replace(pathname, { locale: next });
  }

  const sidebar = (
    <SidebarNav
      sections={GROUP_NAV_SECTIONS}
      ariaLabel="Group"
      navRef={registerNav}
      isActive={(href) => pathname === href || pathname.startsWith(`${href}/`)}
      renderLink={(item, props) => (
        <Link href={item.href} {...props} onClick={() => setDrawerOpen(false)} />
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
            onSwitchLocale={switchLocale}
          />
        }
        sidebar={sidebar}
        drawerOpen={drawerOpen}
        onCloseDrawer={() => setDrawerOpen(false)}
        mainProps={{ "data-nav": activeIndex }}
      >
        <PageHeader
          title={title}
          subtitle={subtitle}
          breadcrumbs={breadcrumbs}
          actions={actions}
          context={th("group")}
        />
        {children}
      </ChromeFrame>

      {shortcutsHelpOpen ? (
        <LazyShortcutsHelp
          open={shortcutsHelpOpen}
          onClose={() => setShortcutsHelpOpen(false)}
        />
      ) : null}
    </>
  );
}

export function GroupShell({
  children,
  title,
  subtitle,
  breadcrumbs,
  actions,
}: {
  children: React.ReactNode;
  title: string;
  subtitle?: string;
  breadcrumbs?: Crumb[];
  actions?: ReactNode;
}) {
  const router = useRouter();
  const onNavigate = useCallback(
    (href: string) => {
      router.push(href);
    },
    [router]
  );

  return (
    <KeyboardProvider onOpenSearch={() => {}} onNavigate={onNavigate}>
      <GroupShellChrome
        title={title}
        subtitle={subtitle}
        breadcrumbs={breadcrumbs}
        actions={actions}
      >
        {children}
      </GroupShellChrome>
    </KeyboardProvider>
  );
}
