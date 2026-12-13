"use client";

import { useEffect, useRef } from "react";
import { useTranslations } from "next-intl";
import { X } from "lucide-react";

type Row = { label: string; keys: string[] };

function Keys({ keys }: { keys: string[] }) {
  return (
    <span className="flex shrink-0 gap-1">
      {keys.map((k, i) =>
        k === "…" ? (
          <span key={i} className="pos-keys-gap" aria-hidden>
            …
          </span>
        ) : (
          <kbd key={i} className="pos-key">
            {k}
          </kbd>
        )
      )}
    </span>
  );
}

function Group({ title, rows }: { title: string; rows: Row[] }) {
  return (
    <div>
      <h3 className="pos-keys-title">{title}</h3>
      <ul>
        {rows.map((r) => (
          <li key={r.label} className="pos-keys-row">
            <span>{r.label}</span>
            <Keys keys={r.keys} />
          </li>
        ))}
      </ul>
    </div>
  );
}

/** The till's keyboard shortcuts, opened with "?" or the keyboard button. */
export function PosShortcutsDialog({ onClose }: { onClose: () => void }) {
  const t = useTranslations("pos");
  const closeRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    closeRef.current?.focus();
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape" || e.key === "?") {
        e.preventDefault();
        onClose();
      }
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const till: Row[] = [
    { label: t("keyScan"), keys: ["F2"] },
    { label: t("cash"), keys: ["F4"] },
    { label: t("card"), keys: ["F5"] },
    { label: t("twint"), keys: ["F6"] },
    { label: t("cardOffline"), keys: ["F7"] },
    { label: t("offlineSettle"), keys: ["F8"] },
    { label: t("keyArrows"), keys: ["←", "↑", "→", "↓"] },
    { label: t("keyAdd"), keys: ["Enter"] },
    { label: t("keyClearSearch"), keys: ["Esc"] },
  ];
  const pay: Row[] = [
    { label: t("keyConfirm"), keys: ["Enter"] },
    { label: t("keySwitchMethod"), keys: ["F4", "…", "F8"] },
    { label: t("keyBrand"), keys: ["1", "…", "9"] },
    { label: t("keyCancel"), keys: ["Esc"] },
  ];
  const everywhere: Row[] = [
    { label: t("keyHelp"), keys: ["?"] },
    { label: t("keyCloseHelp"), keys: ["Esc"] },
  ];

  return (
    <div
      className="pos-modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-labelledby="pos-keys-title"
      onMouseDown={(e) => e.target === e.currentTarget && onClose()}
    >
      <div className="pos-modal pos-modal-wide">
        <div className="pos-modal-head">
          <div>
            <h2 id="pos-keys-title" className="text-[20px] font-bold text-[var(--text)]">
              {t("shortcuts")}
            </h2>
            <p className="mt-0.5 text-[13.5px] text-[var(--text-muted)]">{t("shortcutsHint")}</p>
          </div>
          <button ref={closeRef} type="button" className="pos-icon-btn" aria-label={t("close")} onClick={onClose}>
            <X className="h-4 w-4" />
          </button>
        </div>
        <div className="pos-keys">
          <Group title={t("shortcutsTill")} rows={till} />
          <div className="flex flex-col gap-6">
            <Group title={t("shortcutsPay")} rows={pay} />
            <Group title={t("shortcutsEverywhere")} rows={everywhere} />
          </div>
        </div>
      </div>
    </div>
  );
}
