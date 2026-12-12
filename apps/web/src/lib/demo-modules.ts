export type DemoModuleId =
  | "lots"
  | "outlets"
  | "banquet"
  | "haccp"
  | "group-revenue"
  | "group-top-products"
  | "group-savings"
  | "group-insights";

export type DemoBadgeTone = "default" | "success" | "warning" | "danger" | "primary";
export type DemoKpiTone = "default" | "success" | "warning" | "danger";

export type DemoCell =
  | { t: "text"; v: string }
  | { t: "num"; v: number }
  | { t: "money"; v: number }
  | { t: "pct"; v: number }
  | { t: "badge"; v: string; tone: DemoBadgeTone }
  | { t: "label"; v: string };

export type DemoKpiDef = {
  key: string;
  value: DemoCell;
  hintKey?: string;
  tone?: DemoKpiTone;
};

export type DemoTableDef = {
  titleKey: string;
  columns: string[];
  rows: DemoCell[][];
};

export type DemoModuleDef = {
  id: DemoModuleId;
  navItemKey: string;
  actionKey: string;
  shell?: "app" | "group";
  kpis: DemoKpiDef[];
  tables: DemoTableDef[];
};

const txt = (v: string): DemoCell => ({ t: "text", v });
const num = (v: number): DemoCell => ({ t: "num", v });
const chf = (v: number): DemoCell => ({ t: "money", v });
const pct = (v: number): DemoCell => ({ t: "pct", v });
const badge = (v: string, tone: DemoBadgeTone): DemoCell => ({
  t: "badge",
  v,
  tone,
});
const label = (v: string): DemoCell => ({ t: "label", v });

export const DEMO_MODULES: Record<DemoModuleId, DemoModuleDef> = {
  lots: {
    id: "lots",
    navItemKey: "lots",
    actionKey: "export",
    kpis: [
      { key: "openLots", value: num(24) },
      {
        key: "expiringSoon",
        value: num(5),
        hintKey: "lots.hintExpiring",
        tone: "warning",
      },
      {
        key: "expired",
        value: num(1),
        hintKey: "lots.hintExpired",
        tone: "danger",
      },
      { key: "valueAtRisk", value: chf(1240), tone: "warning" },
    ],
    tables: [
      {
        titleKey: "openLots",
        columns: ["product", "lot", "expiry", "qty", "status"],
        rows: [
          [
            txt("Lachsfilet"),
            txt("CH-24091"),
            txt("23.09.2026"),
            txt("8 kg"),
            badge("critical", "danger"),
          ],
          [
            txt("Milch"),
            txt("CH-24088"),
            txt("25.09.2026"),
            txt("36 l"),
            badge("soon", "warning"),
          ],
          [
            txt("Joghurt Nature"),
            txt("CH-24086"),
            txt("26.09.2026"),
            txt("48 Becher"),
            badge("soon", "warning"),
          ],
          [
            txt("Butter"),
            txt("CH-24072"),
            txt("28.09.2026"),
            txt("12 kg"),
            badge("soon", "warning"),
          ],
          [
            txt("Eier"),
            txt("CH-24070"),
            txt("30.09.2026"),
            txt("180 Stk"),
            badge("soon", "warning"),
          ],
          [
            txt("Limette"),
            txt("CH-24064"),
            txt("04.10.2026"),
            txt("6 kg"),
            badge("ok", "success"),
          ],
          [
            txt("Croissant"),
            txt("CH-24102"),
            txt("22.09.2026"),
            txt("24 Stk"),
            badge("expired", "danger"),
          ],
          [
            txt("Orangensaft"),
            txt("CH-24055"),
            txt("12.10.2026"),
            txt("18 l"),
            badge("ok", "success"),
          ],
        ],
      },
    ],
  },

  outlets: {
    id: "outlets",
    navItemKey: "outlets",
    actionKey: "newOutlet",
    kpis: [
      { key: "count", value: num(5) },
      { key: "stockValue", value: chf(18420) },
      { key: "belowPar", value: num(2), tone: "warning" },
      { key: "openRequisitions", value: num(4) },
    ],
    tables: [
      {
        titleKey: "overview",
        columns: [
          "outlet",
          "manager",
          "stockValue",
          "parFill",
          "status",
        ],
        rows: [
          [
            label("bar"),
            txt("Bar Staff"),
            chf(6240),
            pct(94),
            badge("okStock", "success"),
          ],
          [
            label("kitchen"),
            txt("F&B Manager"),
            chf(5180),
            pct(71),
            badge("belowPar", "warning"),
          ],
          [
            label("restaurant"),
            txt("F&B Manager"),
            chf(3920),
            pct(88),
            badge("okStock", "success"),
          ],
          [
            label("banquet"),
            txt("F&B Manager"),
            chf(2140),
            pct(62),
            badge("belowPar", "warning"),
          ],
          [
            label("housekeeping"),
            txt("Demo Admin"),
            chf(940),
            pct(96),
            badge("okStock", "success"),
          ],
        ],
      },
    ],
  },

  banquet: {
    id: "banquet",
    navItemKey: "banquet",
    actionKey: "newEvent",
    kpis: [
      { key: "eventsWeek", value: num(3) },
      { key: "covers", value: num(186) },
      { key: "reservedValue", value: chf(4820) },
      { key: "nextEvent", value: txt("22.09") },
    ],
    tables: [
      {
        titleKey: "events",
        columns: ["event", "date", "covers", "foodValue", "status"],
        rows: [
          [
            label("eventBoard"),
            txt("22.09.2026"),
            num(28),
            chf(840),
            badge("confirmed", "primary"),
          ],
          [
            label("eventWedding"),
            txt("26.09.2026"),
            num(110),
            chf(5280),
            badge("confirmed", "primary"),
          ],
          [
            label("eventApéro"),
            txt("24.09.2026"),
            num(48),
            chf(960),
            badge("inProgress", "warning"),
          ],
          [
            label("eventSeminar"),
            txt("29.09.2026"),
            num(35),
            chf(700),
            badge("planned", "default"),
          ],
          [
            label("eventWine"),
            txt("03.10.2026"),
            num(22),
            chf(1320),
            badge("planned", "default"),
          ],
          [
            label("eventStaff"),
            txt("18.09.2026"),
            num(16),
            chf(240),
            badge("done", "success"),
          ],
        ],
      },
    ],
  },

  haccp: {
    id: "haccp",
    navItemKey: "haccp",
    actionKey: "recordCheck",
    kpis: [
      { key: "fridges", value: num(6) },
      { key: "lastCheck", value: txt("06:15") },
      { key: "deviations", value: num(1), tone: "danger" },
      { key: "allergenItems", value: num(42) },
    ],
    tables: [
      {
        titleKey: "temps",
        columns: ["location", "target", "actual", "checkedAt", "status"],
        rows: [
          [
            label("coldRoom1"),
            txt("2–4 °C"),
            txt("3.1 °C"),
            txt("06:12"),
            badge("pass", "success"),
          ],
          [
            label("coldRoom2"),
            txt("2–4 °C"),
            txt("6.8 °C"),
            txt("06:14"),
            badge("fail", "danger"),
          ],
          [
            label("freezer"),
            txt("−18 °C"),
            txt("−19.2 °C"),
            txt("06:15"),
            badge("pass", "success"),
          ],
          [
            label("barFridge"),
            txt("4–8 °C"),
            txt("5.4 °C"),
            txt("07:02"),
            badge("pass", "success"),
          ],
          [
            label("minibarStore"),
            txt("8–12 °C"),
            txt("9.0 °C"),
            txt("07:40"),
            badge("pass", "success"),
          ],
          [
            label("breakfastFridge"),
            txt("2–5 °C"),
            txt("3.6 °C"),
            txt("05:50"),
            badge("pass", "success"),
          ],
        ],
      },
      {
        titleKey: "allergens",
        columns: [
          "product",
          "gluten",
          "lactose",
          "eggs",
          "nuts",
        ],
        rows: [
          [
            txt("Croissant"),
            badge("contains", "warning"),
            badge("contains", "warning"),
            badge("contains", "warning"),
            badge("free", "success"),
          ],
          [
            txt("Brötchen"),
            badge("contains", "warning"),
            badge("free", "success"),
            badge("free", "success"),
            badge("free", "success"),
          ],
          [
            txt("Lachsfilet"),
            badge("free", "success"),
            badge("free", "success"),
            badge("free", "success"),
            badge("free", "success"),
          ],
          [
            txt("Milch"),
            badge("free", "success"),
            badge("contains", "warning"),
            badge("free", "success"),
            badge("free", "success"),
          ],
          [
            txt("Minibar Schokolade"),
            badge("traces", "default"),
            badge("contains", "warning"),
            badge("traces", "default"),
            badge("contains", "warning"),
          ],
          [
            txt("Eier"),
            badge("free", "success"),
            badge("free", "success"),
            badge("contains", "warning"),
            badge("free", "success"),
          ],
        ],
      },
    ],
  },

  "group-revenue": {
    id: "group-revenue",
    navItemKey: "groupRevenue",
    actionKey: "export",
    shell: "group",
    kpis: [
      { key: "group30d", value: chf(142800) },
      { key: "bernShare", value: pct(61.9), hintKey: "group-revenue.hintBern" },
      {
        key: "bestDelta",
        value: txt("+8.4 %"),
        hintKey: "group-revenue.hintZurich",
        tone: "success",
      },
      { key: "vsLastMonth", value: txt("+6.2 %"), tone: "success" },
    ],
    tables: [
      {
        titleKey: "byHotel",
        columns: ["hotel", "thisMonth", "delta", "status"],
        rows: [
          [
            txt("Prize Bern"),
            chf(88420),
            txt("+5.1 %"),
            badge("lead", "primary"),
          ],
          [
            txt("Prize Zurich"),
            chf(54380),
            txt("+8.4 %"),
            badge("rising", "success"),
          ],
        ],
      },
    ],
  },

  "group-top-products": {
    id: "group-top-products",
    navItemKey: "groupTopProducts",
    actionKey: "export",
    shell: "group",
    kpis: [
      { key: "topSku", value: txt("Gin Tonic") },
      { key: "topRevenue", value: chf(18420) },
      { key: "share", value: pct(12.9) },
      { key: "classA", value: num(8) },
    ],
    tables: [
      {
        titleKey: "ranking",
        columns: ["product", "hotel", "revenue", "margin", "rank"],
        rows: [
          [
            txt("Gin Tonic"),
            txt("Prize Bern"),
            chf(12480),
            pct(71.2),
            badge("classA", "primary"),
          ],
          [
            txt("Coca-Cola 0.33"),
            txt("Gruppe"),
            chf(9620),
            pct(78.4),
            badge("classA", "primary"),
          ],
          [
            txt("Gin Tonic"),
            txt("Prize Zurich"),
            chf(5940),
            pct(69.8),
            badge("classA", "primary"),
          ],
          [
            txt("Croissant"),
            txt("Prize Bern"),
            chf(4280),
            pct(54.1),
            badge("classB", "warning"),
          ],
          [
            txt("Minibar Wasser 0.5"),
            txt("Gruppe"),
            chf(3120),
            pct(82.0),
            badge("classA", "primary"),
          ],
          [
            txt("Whisky Cola"),
            txt("Prize Zurich"),
            chf(2860),
            pct(64.5),
            badge("classB", "warning"),
          ],
        ],
      },
    ],
  },

  "group-savings": {
    id: "group-savings",
    navItemKey: "groupSavings",
    actionKey: "export",
    shell: "group",
    kpis: [
      { key: "identified", value: chf(4180), tone: "success" },
      { key: "waste", value: chf(860), tone: "warning" },
      { key: "overstock", value: chf(2140) },
      { key: "priceGap", value: chf(1180) },
    ],
    tables: [
      {
        titleKey: "opportunities",
        columns: ["topic", "hotel", "amount", "action", "status"],
        rows: [
          [
            label("saveContract"),
            txt("Gruppe"),
            chf(1180),
            label("actAlign"),
            badge("highImpact", "danger"),
          ],
          [
            label("saveOverstock"),
            txt("Prize Zurich"),
            chf(1240),
            label("actPar"),
            badge("highImpact", "danger"),
          ],
          [
            label("saveWaste"),
            txt("Prize Bern"),
            chf(420),
            label("actPar"),
            badge("watch", "warning"),
          ],
          [
            label("saveSlow"),
            txt("Prize Zurich"),
            chf(740),
            label("actPromo"),
            badge("watch", "warning"),
          ],
          [
            label("savePour"),
            txt("Prize Bern"),
            chf(600),
            label("actTrain"),
            badge("mediumImpact", "default"),
          ],
        ],
      },
    ],
  },

  "group-insights": {
    id: "group-insights",
    navItemKey: "groupInsights",
    actionKey: "export",
    shell: "group",
    kpis: [
      { key: "open", value: num(6) },
      { key: "priority", value: num(2), tone: "danger" },
      { key: "impact", value: chf(3920), tone: "success" },
      { key: "accepted", value: pct(64) },
    ],
    tables: [
      {
        titleKey: "recs",
        columns: ["insight", "hotel", "impact", "priority", "status"],
        rows: [
          [
            label("insContract"),
            txt("Gruppe"),
            chf(1180),
            badge("highImpact", "danger"),
            badge("newRec", "primary"),
          ],
          [
            label("insPar"),
            txt("Prize Zurich"),
            chf(1240),
            badge("highImpact", "danger"),
            badge("inReview", "warning"),
          ],
          [
            label("insCroissant"),
            txt("Prize Bern"),
            chf(420),
            badge("mediumImpact", "default"),
            badge("newRec", "primary"),
          ],
          [
            label("insGin"),
            txt("Gruppe"),
            chf(680),
            badge("mediumImpact", "default"),
            badge("planned", "default"),
          ],
          [
            label("insFoodCost"),
            txt("Prize Bern"),
            chf(400),
            badge("watch", "warning"),
            badge("inReview", "warning"),
          ],
        ],
      },
    ],
  },
};
