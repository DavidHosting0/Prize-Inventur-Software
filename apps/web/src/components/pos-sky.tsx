import type { ReactNode } from "react";
import type { SkyPhase } from "@/lib/sky-phase";

/** Small animated sky next to the till clock: one scene per time of day. */

const HILL_BACK = "M0 33 C10 28 20 30 30 32 S50 28 60 31 V44 H0 Z";
const HILL_FRONT = "M0 38 C12 34 22 37 34 37 S52 35 60 37 V44 H0 Z";
const MOON = "M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z";

const BACKGROUND: Record<SkyPhase, string> = {
  night: "linear-gradient(180deg, #120E24 0%, #261D40 100%)",
  dawn: "linear-gradient(180deg, #3A2B62 0%, #B0508F 55%, #FFB48C 100%)",
  morning: "linear-gradient(180deg, #9FCBF2 0%, #E8F2FC 100%)",
  noon: "linear-gradient(180deg, #6CB0EE 0%, #CFE7FB 100%)",
  afternoon: "linear-gradient(180deg, #8EB8E4 0%, #F4E2C4 100%)",
  sunset: "linear-gradient(180deg, #45286A 0%, #D9378A 58%, #FF9F70 100%)",
  evening: "linear-gradient(180deg, #1C1634 0%, #3F2A57 60%, #7A3C6C 100%)",
};

function Hills({ back, front }: { back: string; front: string }) {
  return (
    <>
      <path d={HILL_BACK} fill={back} />
      <path d={HILL_FRONT} fill={front} />
    </>
  );
}

function Stars({ list }: { list: [number, number, number, number][] }) {
  return (
    <>
      {list.map(([x, y, r, d]) => (
        <circle key={`${x}-${y}`} className="sky-tw" style={{ animationDelay: `${d}s` }} cx={x} cy={y} r={r} fill="#FFFFFF" />
      ))}
    </>
  );
}

function Moon({ x, y, s, fill }: { x: number; y: number; s: number; fill: string }) {
  return (
    <g transform={`translate(${x} ${y}) scale(${s})`}>
      <path d={MOON} fill={fill} />
    </g>
  );
}

function Cloud({ delay, dur, y, op }: { delay: number; dur: number; y: number; op: number }) {
  return (
    <g className="sky-drift" style={{ animationDelay: `${delay}s`, animationDuration: `${dur}s` }}>
      <g transform={`translate(0 ${y})`} fill="#FFFFFF" opacity={op}>
        <circle cx="6" cy="22" r="3" />
        <circle cx="10" cy="20" r="4" />
        <circle cx="14.5" cy="22" r="3" />
        <rect x="6" y="22" width="8.5" height="3" />
      </g>
    </g>
  );
}

function Sun({ x, y, r, fill, glow, glowR, glowOp }: { x: number; y: number; r: number; fill: string; glow: string; glowR: number; glowOp: number }) {
  return (
    <>
      <circle className="sky-glow" cx={x} cy={y} r={glowR} fill={glow} opacity={glowOp} />
      <circle cx={x} cy={y} r={r} fill={fill} />
    </>
  );
}

function Rays({ cx, cy, r1, r2, color }: { cx: number; cy: number; r1: number; r2: number; color: string }) {
  const f = (n: number) => Math.round(n * 100) / 100;
  return (
    <g className="sky-spin" stroke={color} strokeWidth="1.4" strokeLinecap="round">
      {Array.from({ length: 8 }, (_, k) => {
        const a = (Math.PI / 4) * k;
        return (
          <line
            key={k}
            x1={f(cx + r1 * Math.cos(a))}
            y1={f(cy + r1 * Math.sin(a))}
            x2={f(cx + r2 * Math.cos(a))}
            y2={f(cy + r2 * Math.sin(a))}
          />
        );
      })}
    </g>
  );
}

const SCENES: Record<SkyPhase, ReactNode> = {
  night: (
    <>
      <Stars
        list={[
          [8, 8, 0.7, 0],
          [17, 14, 0.6, -1.1],
          [26, 6, 0.8, -2.2],
          [33, 17, 0.55, -0.6],
          [51, 21, 0.6, -1.7],
          [56, 9, 0.5, -2.6],
          [12, 23, 0.5, -0.3],
        ]}
      />
      <Moon x={37} y={3} s={0.62} fill="#F4EAD6" />
      <Hills back="#1A1430" front="#0E0A1C" />
    </>
  ),
  dawn: (
    <>
      <Stars list={[[10, 7, 0.6, -0.4]]} />
      <g className="sky-rise">
        <Sun x={30} y={36} r={7} fill="#FFD9A3" glow="#FFD7A8" glowR={12} glowOp={0.35} />
      </g>
      <Hills back="#3B2547" front="#24162F" />
    </>
  ),
  morning: (
    <>
      <Sun x={16} y={15} r={5.5} fill="#FFC845" glow="#FFE08A" glowR={9} glowOp={0.45} />
      <Cloud delay={-6} dur={24} y={0} op={0.95} />
      <Hills back="#9DBBA3" front="#7FA287" />
    </>
  ),
  noon: (
    <>
      <Rays cx={30} cy={12} r1={8.2} r2={10.6} color="#FFD15C" />
      <Sun x={30} y={12} r={5.8} fill="#FFC93F" glow="#FFE9A0" glowR={9} glowOp={0.5} />
      <Cloud delay={-14} dur={32} y={6} op={0.85} />
      <Hills back="#8FB596" front="#6E9A77" />
    </>
  ),
  afternoon: (
    <>
      <Sun x={44} y={19} r={5.5} fill="#FFB547" glow="#FFD58A" glowR={9} glowOp={0.45} />
      <Cloud delay={-9} dur={28} y={2} op={0.9} />
      <Hills back="#A3AE8C" front="#84936F" />
    </>
  ),
  sunset: (
    <>
      <g className="sky-sink">
        <Sun x={34} y={37} r={7.5} fill="#FFD08C" glow="#FFC48A" glowR={13} glowOp={0.4} />
      </g>
      <Hills back="#3A1D45" front="#22112B" />
    </>
  ),
  evening: (
    <>
      <Stars
        list={[
          [30, 7, 0.6, 0],
          [41, 12, 0.55, -1.4],
          [52, 6, 0.7, -2.1],
          [47, 19, 0.5, -0.8],
        ]}
      />
      <Moon x={6} y={3} s={0.55} fill="#F1E6D2" />
      <Hills back="#241A36" front="#140F22" />
    </>
  ),
};

export function PosSky({ phase, label }: { phase: SkyPhase; label: string }) {
  return (
    <span className="pos-sky" role="img" aria-label={label} title={label} style={{ background: BACKGROUND[phase] }}>
      <svg viewBox="0 0 60 44" width="100%" height="100%" preserveAspectRatio="xMidYMid slice" aria-hidden="true">
        {SCENES[phase]}
      </svg>
    </span>
  );
}
