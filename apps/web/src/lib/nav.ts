import {
  LayoutDashboard,
  ShoppingCart,
  ClipboardList,
  Warehouse,
  Package,
  Truck,
  ShoppingBag,
  BookOpen,
  Trash2,
  Coffee,
  BedDouble,
  Users,
  Settings,
  BarChart3,
  Handshake,
  MonitorCog,
  CalendarClock,
  PackagePlus,
  Building2,
  UtensilsCrossed,
  ShieldCheck,
  Percent,
  GitCompare,
  Scale,
  type LucideIcon,
} from "lucide-react";

export type NavItemDef = {
  href: string;
  labelKey: string;
  icon: LucideIcon;
  /** Shown in simplified primary list */
  primary?: boolean;
  /** Chord after `g` (go), e.g. "p" → g then p */
  go?: string;
  /** Alt+digit when focused in app */
  alt?: string;
  /** Page shows fixed sample data, not the hotel's own data */
  demo?: boolean;
  /** Opens a full-screen page of its own (the till). */
  external?: boolean;
};

export type NavSectionDef = {
  id: string;
  /** Section heading; the first section of the sidebar has none. */
  titleKey?: string;
  items: NavItemDef[];
  /** Shown at the bottom of the sidebar instead of in the list. */
  footer?: boolean;
};

export const NAV_SECTIONS: NavSectionDef[] = [
  {
    id: "main",
    items: [
      {
        href: "/dashboard",
        labelKey: "dashboard",
        icon: LayoutDashboard,
        primary: true,
        go: "d",
        alt: "1",
      },
    ],
  },
  {
    id: "stock",
    titleKey: "sections.stock",
    items: [
      {
        href: "/warehouse",
        labelKey: "warehouse",
        icon: Warehouse,
        primary: true,
        go: "w",
        alt: "3",
      },
      {
        href: "/inventory",
        labelKey: "inventory",
        icon: ClipboardList,
        primary: true,
        go: "i",
        alt: "4",
      },
      {
        href: "/goods-receipt",
        labelKey: "goodsReceipt",
        icon: Truck,
        primary: true,
        go: "r",
        alt: "5",
      },
      { href: "/lots", labelKey: "lots", icon: CalendarClock, go: "l", demo: true },
      { href: "/reorder", labelKey: "reorder", icon: PackagePlus, go: "q", demo: true },
    ],
  },
  {
    id: "consumption",
    titleKey: "sections.consumption",
    items: [
      {
        href: "/pos",
        labelKey: "pos",
        icon: ShoppingCart,
        primary: true,
        go: "p",
        alt: "2",
        external: true,
      },
      { href: "/breakfast", labelKey: "breakfast", icon: Coffee, go: "b" },
      { href: "/minibar", labelKey: "minibar", icon: BedDouble, go: "m" },
      { href: "/food-waste", labelKey: "foodWaste", icon: Trash2, go: "f" },
      { href: "/banquet", labelKey: "banquet", icon: UtensilsCrossed, go: "j", demo: true },
      { href: "/haccp", labelKey: "haccp", icon: ShieldCheck, go: "h", demo: true },
    ],
  },
  {
    id: "purchase",
    titleKey: "sections.purchase",
    items: [
      {
        href: "/orders",
        labelKey: "orders",
        icon: ShoppingBag,
        primary: true,
        go: "o",
        alt: "6",
      },
      {
        href: "/suppliers",
        labelKey: "suppliers",
        icon: Handshake,
        go: "u",
      },
    ],
  },
  {
    id: "catalog",
    titleKey: "sections.catalog",
    items: [
      {
        href: "/products",
        labelKey: "products",
        icon: Package,
        primary: true,
        go: "a",
        alt: "7",
      },
      {
        href: "/recipes",
        labelKey: "recipes",
        icon: BookOpen,
        go: "c",
      },
      { href: "/outlets", labelKey: "outlets", icon: Building2, go: "t", demo: true },
      {
        href: "/pos-config",
        labelKey: "posConfig",
        icon: MonitorCog,
        go: "k",
      },
    ],
  },
  {
    id: "analysis",
    titleKey: "sections.analysis",
    items: [
      {
        href: "/reports",
        labelKey: "reports",
        icon: BarChart3,
        primary: true,
        go: "e",
        alt: "8",
      },
      { href: "/food-cost", labelKey: "foodCost", icon: Percent, go: "y", demo: true },
      { href: "/variances", labelKey: "variances", icon: GitCompare, go: "v", demo: true },
      { href: "/valuation", labelKey: "valuation", icon: Scale, go: "x", demo: true },
    ],
  },
  {
    id: "admin",
    footer: true,
    items: [
      { href: "/users", labelKey: "users", icon: Users, go: "n" },
      { href: "/settings", labelKey: "settings", icon: Settings, go: "," },
    ],
  },
];

export function flattenNavItems(sections: NavSectionDef[] = NAV_SECTIONS) {
  return sections.flatMap((s) => s.items);
}

export function findNavIndex(pathname: string, items = flattenNavItems()) {
  let best = -1;
  let bestLen = -1;
  items.forEach((item, idx) => {
    if (pathname === item.href || pathname.startsWith(`${item.href}/`)) {
      if (item.href.length > bestLen) {
        best = idx;
        bestLen = item.href.length;
      }
    }
  });
  return best >= 0 ? best : 0;
}
