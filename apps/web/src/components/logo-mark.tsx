/** The Prize Inventur mark: a box on a navy tile with a blue accent line. */
export function LogoMark({ size = 30 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 30 30" aria-hidden="true" className="shrink-0">
      <rect width="30" height="30" rx="8" fill="#1b2b4b" />
      <path
        d="M15 7.2 22.2 11v8L15 22.8 7.8 19v-8z"
        fill="none"
        stroke="#fff"
        strokeWidth="1.5"
        strokeLinejoin="round"
      />
      <path
        d="M7.8 11 15 14.8 22.2 11M15 14.8v8"
        fill="none"
        stroke="#fff"
        strokeWidth="1.5"
        strokeLinejoin="round"
      />
      <path d="M11.4 9.1 18.6 12.9" stroke="#7fa4ec" strokeWidth="1.5" strokeLinecap="round" />
    </svg>
  );
}
