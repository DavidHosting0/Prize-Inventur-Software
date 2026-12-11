"use client";

import { useState } from "react";

export type WeekBar = {
  /** Label under the bar, e.g. "KW 50". */
  label: string;
  /** Stacked parts, bottom first. */
  parts: { key: string; value: number }[];
  /** The week is not over yet: drawn lighter. */
  running?: boolean;
};

const W = 560;
const H = 212;
const LEFT = 44;
const BOTTOM = 182;
const TOP = 14;

/** Axis top with four even, round steps (0, 10, 20, 30, 40 …). */
function niceMax(v: number) {
  if (v <= 0) return 4;
  const raw = v / 4;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 5, 10].find((s) => raw <= s * mag)! * mag;
  return step * 4;
}

/**
 * Weekly stacked bars with an average line. Pure SVG so it stays sharp,
 * themed through CSS variables, and needs no chart library.
 */
export function WeekBars({
  bars,
  colors,
  formatValue,
  formatAxis,
  averageLabel,
  seriesLabel,
}: {
  bars: WeekBar[];
  colors: Record<string, string>;
  formatValue: (n: number) => string;
  formatAxis: (n: number) => string;
  averageLabel: (value: string) => string;
  seriesLabel: (key: string) => string;
}) {
  const [hover, setHover] = useState<number | null>(null);
  const totals = bars.map((b) => b.parts.reduce((s, p) => s + p.value, 0));
  const max = niceMax(Math.max(...totals, 0) * 1.05);
  const scale = (BOTTOM - TOP) / max;
  const slot = (W - LEFT - 6) / Math.max(bars.length, 1);
  const barW = Math.min(26, slot * 0.58);
  const finished = totals.filter((_, i) => !bars[i]!.running);
  const avg = finished.length ? finished.reduce((s, v) => s + v, 0) / finished.length : 0;
  const ticks = [0, 0.25, 0.5, 0.75, 1].map((f) => f * max);

  return (
    <div className="relative">
      <svg viewBox={`0 0 ${W} ${H}`} width="100%" height={H} className="block" role="img">
        <g fontSize="11" fill="var(--text-dim)" style={{ fontVariantNumeric: "tabular-nums" }}>
          {ticks.map((v, i) => {
            const y = BOTTOM - v * scale;
            return (
              <g key={i}>
                <text x="0" y={y + 4}>
                  {formatAxis(v)}
                </text>
                <line
                  x1={LEFT - 4}
                  x2={W}
                  y1={y}
                  y2={y}
                  stroke={i ? "var(--border-subtle)" : "var(--border)"}
                />
              </g>
            );
          })}
          {bars.map((b, i) => {
            const x = LEFT + i * slot + (slot - barW) / 2;
            let y = BOTTOM;
            return (
              <g
                key={b.label + i}
                onMouseEnter={() => setHover(i)}
                onMouseLeave={() => setHover(null)}
              >
                <rect x={LEFT + i * slot} y={TOP} width={slot} height={BOTTOM - TOP} fill="transparent" />
                {b.parts.map((p) => {
                  const h = p.value * scale;
                  y -= h;
                  return h > 0 ? (
                    <rect
                      key={p.key}
                      x={x}
                      y={y}
                      width={barW}
                      height={h}
                      fill={colors[p.key] ?? "var(--border-strong)"}
                      opacity={b.running ? 0.55 : hover == null || hover === i ? 1 : 0.7}
                    />
                  ) : null;
                })}
                <text
                  x={x + barW / 2}
                  y={BOTTOM + 18}
                  textAnchor="middle"
                  fill={b.running || hover === i ? "var(--text)" : "var(--text-dim)"}
                  fontWeight={b.running || hover === i ? 500 : 400}
                >
                  {b.label}
                </text>
              </g>
            );
          })}
          {avg > 0 ? (
            <g>
              <line
                x1={LEFT - 4}
                x2={W}
                y1={BOTTOM - avg * scale}
                y2={BOTTOM - avg * scale}
                stroke="var(--text-dim)"
                strokeDasharray="3 4"
              />
              <text x={W - 2} y={BOTTOM - avg * scale - 6} textAnchor="end">
                {averageLabel(formatAxis(avg))}
              </text>
            </g>
          ) : null}
        </g>
      </svg>
      {hover != null && totals[hover]! > 0 ? (
        <div
          className="pointer-events-none absolute top-1 z-10 min-w-[150px] rounded-[8px] border border-[var(--border)] bg-[var(--card)] px-3 py-2 text-[12px] shadow-[var(--shadow-md)]"
          style={{
            left: `${Math.min(((LEFT + hover * slot + slot) / W) * 100, 70)}%`,
          }}
        >
          <div className="mb-1 font-semibold">{bars[hover]!.label}</div>
          {bars[hover]!.parts
            .filter((p) => p.value > 0)
            .slice()
            .reverse()
            .map((p) => (
              <div key={p.key} className="flex items-center gap-2 tabular-nums">
                <span
                  className="h-2 w-2 rounded-[2px]"
                  style={{ background: colors[p.key] ?? "var(--border-strong)" }}
                />
                <span className="flex-1 text-[var(--text-muted)]">{seriesLabel(p.key)}</span>
                <span>{formatValue(p.value)}</span>
              </div>
            ))}
        </div>
      ) : null}
    </div>
  );
}
