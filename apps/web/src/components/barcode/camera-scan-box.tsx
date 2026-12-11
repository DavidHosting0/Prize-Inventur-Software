"use client";

import { useEffect, useId, useRef, useState } from "react";
import { normalizeBarcode } from "@/lib/barcode-normalize";

/**
 * A camera preview that reports scanned codes. Unlike the full-page scanner
 * it can sit inside any page; the camera runs only while it is shown.
 */
export function CameraScanBox({
  onScan,
  paused = false,
  flash = false,
  unavailableLabel,
  className,
}: {
  onScan: (code: string) => void;
  paused?: boolean;
  flash?: boolean;
  unavailableLabel: string;
  className?: string;
}) {
  const elementId = `camera-${useId().replace(/[^a-zA-Z0-9]/g, "")}`;
  const onScanRef = useRef(onScan);
  const pausedRef = useRef(paused);
  const lastRef = useRef({ code: "", at: 0 });
  const [error, setError] = useState(false);
  onScanRef.current = onScan;
  pausedRef.current = paused;

  useEffect(() => {
    let active = true;
    let scanner: { stop: () => Promise<void>; clear?: () => void } | null = null;
    (async () => {
      try {
        const { Html5Qrcode } = await import("html5-qrcode");
        if (!active) return;
        const instance = new Html5Qrcode(elementId);
        scanner = instance;
        await instance.start(
          { facingMode: "environment" },
          { fps: 10, qrbox: { width: 240, height: 140 } },
          (decoded) => {
            if (!active || pausedRef.current) return;
            const code = normalizeBarcode(decoded);
            if (!code) return;
            const now = Date.now();
            // The camera sees the same code many times a second.
            if (code === lastRef.current.code && now - lastRef.current.at < 1500) return;
            lastRef.current = { code, at: now };
            try {
              navigator.vibrate?.(40);
            } catch {
              /* not supported */
            }
            onScanRef.current(code);
          },
          () => undefined
        );
      } catch {
        if (active) setError(true);
      }
    })();
    return () => {
      active = false;
      scanner?.stop().catch(() => undefined);
    };
  }, [elementId]);

  return (
    <div className={className}>
      <div className="relative aspect-[4/3] max-h-[38vh] w-full overflow-hidden rounded-[var(--radius)] border border-[var(--border)] bg-black">
        <div id={elementId} className="h-full w-full [&_video]:h-full [&_video]:w-full [&_video]:object-cover" />
        <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
          <div className="h-28 w-52 rounded-md border-2 border-[var(--primary)]/80 shadow-[0_0_0_9999px_rgba(0,0,0,0.3)]" />
        </div>
        {flash ? (
          <div className="pointer-events-none absolute inset-0 bg-[var(--success)]/25" />
        ) : null}
      </div>
      {error ? (
        <div className="mt-2 text-center text-xs text-[var(--text-muted)]">
          {unavailableLabel}
        </div>
      ) : null}
    </div>
  );
}
