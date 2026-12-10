"use client";

import React, { useEffect, useRef, useState, useCallback, useSyncExternalStore } from "react";
import { ShieldAlert, ShieldCheck, Clock, Lock, EyeOff, ScanLine, X, Fingerprint } from "lucide-react";

interface ProtectedIdCardViewerProps {
  token: string;
  grant: string;
  initialRemainingSeconds: number;
  title: string;
  fileKind: string;
  mimeType: string;
}

export function ProtectedIdCardViewer({
  token,
  grant,
  initialRemainingSeconds,
  title,
  fileKind,
  mimeType,
}: ProtectedIdCardViewerProps) {
  const isPdf = fileKind === "PDF" || mimeType === "application/pdf";

  const [remainingSeconds, setRemainingSeconds] = useState<number>(initialRemainingSeconds);
  const [sessionClosed, setSessionClosed] = useState<boolean>(false);
  const [loading, setLoading] = useState<boolean>(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [isPrivacyShielded, setIsPrivacyShielded] = useState<boolean>(false);
  const [captureAlert, setCaptureAlert] = useState<boolean>(false);
  const [pdfBlobUrl, setPdfBlobUrl] = useState<string | null>(null);
  const [isHoldingToView, setIsHoldingToView] = useState<boolean>(false);
  const [liveTimeLabel, setLiveTimeLabel] = useState<string>("");

  const isTouchDevice = useSyncExternalStore(
    () => () => {},
    () =>
      Boolean(
        window.matchMedia?.("(pointer: coarse)").matches ||
          (navigator.maxTouchPoints || 0) > 0
      ),
    () => false
  );

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const blobUrlRef = useRef<string | null>(null);
  const closedRef = useRef<boolean>(false);

  const wipeRenderedContent = useCallback(() => {
    if (blobUrlRef.current) {
      URL.revokeObjectURL(blobUrlRef.current);
      blobUrlRef.current = null;
    }
    setPdfBlobUrl(null);
    const canvas = canvasRef.current;
    if (canvas) {
      const ctx = canvas.getContext("2d");
      if (ctx) {
        ctx.clearRect(0, 0, canvas.width, canvas.height);
      }
      canvas.width = 0;
      canvas.height = 0;
    }
  }, []);

  const closeSession = useCallback(() => {
    if (closedRef.current) return;
    closedRef.current = true;
    setSessionClosed(true);
    setRemainingSeconds(0);
    wipeRenderedContent();
    try {
      window.close();
    } catch {
      // Browser-blocked script close falls back cleanly to the closed session view
    }
  }, [wipeRenderedContent]);

  // 1. Strip the ephemeral ?grant=... query from the address bar immediately
  useEffect(() => {
    try {
      window.history.replaceState(null, "", `/view-id/${encodeURIComponent(token)}`);
    } catch {
      // Ignore history restrictions
    }
  }, [token]);

  // 2. Strict 30-second countdown & live watermark clock
  useEffect(() => {
    const updateClock = () => {
      setLiveTimeLabel(
        new Date().toLocaleTimeString("en-IN", {
          hour12: false,
          hour: "2-digit",
          minute: "2-digit",
          second: "2-digit",
        })
      );
    };

    const expiresAt = Date.now() + initialRemainingSeconds * 1000;
    const initTimer = window.setTimeout(updateClock, 0);
    const interval = window.setInterval(() => {
      updateClock();
      const msLeft = expiresAt - Date.now();
      if (msLeft <= 0) {
        window.clearInterval(interval);
        closeSession();
      } else {
        setRemainingSeconds(Math.ceil(msLeft / 1000));
      }
    }, 250);
    return () => {
      window.clearTimeout(initTimer);
      window.clearInterval(interval);
    };
  }, [initialRemainingSeconds, closeSession]);

  // 3. Anti-screenshot, anti-save, anti-print, and focus-loss blackout listeners
  useEffect(() => {
    const triggerCaptureShield = () => {
      setCaptureAlert(true);
      try {
        navigator.clipboard?.writeText("").catch(() => {});
      } catch {
        // Clipboard permission optional
      }
      window.setTimeout(() => {
        setCaptureAlert(false);
      }, 3500);
    };

    const handleVisibility = () => {
      if (document.hidden) {
        setIsPrivacyShielded(true);
        setIsHoldingToView(false);
      } else if (!closedRef.current) {
        setIsPrivacyShielded(false);
      }
    };

    const handleBlur = () => {
      setIsPrivacyShielded(true);
      setIsHoldingToView(false);
    };

    const handlePageHide = () => {
      setIsPrivacyShielded(true);
      setIsHoldingToView(false);
    };

    const handleTouchGuard = (e: TouchEvent) => {
      // Detect 2+ or 3-finger Android screenshot/pinch gestures and black out immediately
      if (e.touches && e.touches.length >= 2) {
        e.preventDefault?.();
        setIsHoldingToView(false);
        triggerCaptureShield();
      }
    };

    const handleFocus = () => {
      if (!closedRef.current && !document.hidden) {
        setIsPrivacyShielded(false);
      }
    };

    const handleKeyDown = (e: KeyboardEvent) => {
      const key = (e.key || "").toLowerCase();
      const ctrlOrMeta = e.ctrlKey || e.metaKey;

      const isPrintScreen = key === "printscreen" || e.keyCode === 44;
      const isSaveOrPrintOrSource =
        ctrlOrMeta && (key === "p" || key === "s" || key === "u" || key === "c");
      const isDevToolsOrSnip =
        key === "f12" ||
        (ctrlOrMeta && e.shiftKey && (key === "i" || key === "j" || key === "c" || key === "s")) ||
        (e.metaKey && e.shiftKey && (key === "3" || key === "4" || key === "5"));

      if (isPrintScreen || isSaveOrPrintOrSource || isDevToolsOrSnip) {
        e.preventDefault();
        e.stopPropagation();
        triggerCaptureShield();
      }
    };

    const handleKeyUp = (e: KeyboardEvent) => {
      if ((e.key || "").toLowerCase() === "printscreen" || e.keyCode === 44) {
        e.preventDefault();
        triggerCaptureShield();
      }
    };

    const handleBeforePrint = (e: Event) => {
      e.preventDefault?.();
      triggerCaptureShield();
    };

    document.addEventListener("visibilitychange", handleVisibility);
    window.addEventListener("blur", handleBlur);
    window.addEventListener("pagehide", handlePageHide);
    window.addEventListener("focus", handleFocus);
    window.addEventListener("keydown", handleKeyDown, { capture: true });
    window.addEventListener("keyup", handleKeyUp, { capture: true });
    window.addEventListener("beforeprint", handleBeforePrint);
    document.addEventListener("touchstart", handleTouchGuard, { passive: false, capture: true });
    document.addEventListener("touchmove", handleTouchGuard, { passive: false, capture: true });

    return () => {
      document.removeEventListener("visibilitychange", handleVisibility);
      window.removeEventListener("blur", handleBlur);
      window.removeEventListener("pagehide", handlePageHide);
      window.removeEventListener("focus", handleFocus);
      window.removeEventListener("keydown", handleKeyDown, { capture: true });
      window.removeEventListener("keyup", handleKeyUp, { capture: true });
      window.removeEventListener("beforeprint", handleBeforePrint);
      document.removeEventListener("touchstart", handleTouchGuard, { capture: true });
      document.removeEventListener("touchmove", handleTouchGuard, { capture: true });
    };
  }, []);

  // 4. Fetch ID card bytes with valid 30s grant and paint onto protected canvas (or iframe for PDF)
  useEffect(() => {
    let cancelled = false;

    async function loadCard() {
      try {
        setLoading(true);
        setLoadError(null);
        const url = `/api/id-cards/public/${encodeURIComponent(token)}?grant=${encodeURIComponent(grant)}`;
        const res = await fetch(url, { cache: "no-store", credentials: "omit" });

        if (!res.ok) {
          if (res.status === 410 || res.status === 403) {
            closeSession();
            return;
          }
          throw new Error(await res.text());
        }

        const blob = await res.blob();
        if (cancelled || closedRef.current) return;

        const objectUrl = URL.createObjectURL(blob);

        if (isPdf) {
          blobUrlRef.current = objectUrl;
          setPdfBlobUrl(`${objectUrl}#toolbar=0&navpanes=0&scrollbar=0`);
          setLoading(false);
          return;
        }

        const img = new Image();
        img.onload = () => {
          try {
            if (cancelled || closedRef.current) {
              URL.revokeObjectURL(objectUrl);
              return;
            }
            const canvas = canvasRef.current;
            if (!canvas) {
              URL.revokeObjectURL(objectUrl);
              return;
            }
            const dpr = Math.min(window.devicePixelRatio || 1, 2);
            const naturalW = img.naturalWidth || 900;
            const naturalH = img.naturalHeight || 600;
            canvas.width = naturalW * dpr;
            canvas.height = naturalH * dpr;

            const ctx = canvas.getContext("2d");
            if (ctx) {
              ctx.scale(dpr, dpr);
              ctx.drawImage(img, 0, 0, naturalW, naturalH);

              // Bake semi-transparent diagonal privacy watermark directly onto the canvas
              ctx.save();
              ctx.globalAlpha = 0.14;
              ctx.fillStyle = "#0f172a";
              ctx.font = `bold ${Math.max(14, Math.round(naturalW / 28))}px system-ui, sans-serif`;
              ctx.translate(naturalW / 2, naturalH / 2);
              ctx.rotate(-Math.PI / 6);
              const watermark = "CONFIDENTIAL • VIEW ONLY • 30s SESSION";
              for (let y = -naturalH; y <= naturalH; y += Math.max(90, Math.round(naturalH / 4))) {
                for (let x = -naturalW; x <= naturalW; x += Math.max(360, Math.round(naturalW * 0.75))) {
                  ctx.fillText(watermark, x, y);
                }
              }
              ctx.restore();
            }
          } finally {
            // Immediately revoke temporary blob URL so image URL cannot be extracted
            URL.revokeObjectURL(objectUrl);
          }
          setLoading(false);
        };
        img.onerror = () => {
          URL.revokeObjectURL(objectUrl);
          if (!cancelled) {
            setLoadError("Unable to render ID card image.");
            setLoading(false);
          }
        };
        img.src = objectUrl;
      } catch (err: unknown) {
        if (!cancelled) {
          setLoadError(err instanceof Error ? err.message : "Failed to load ID card.");
          setLoading(false);
        }
      }
    }

    void loadCard();
    return () => {
      cancelled = true;
      wipeRenderedContent();
    };
  }, [token, grant, isPdf, closeSession, wipeRenderedContent]);

  if (sessionClosed) {
    return (
      <div className="min-h-screen bg-[#070b16] text-slate-100 flex items-center justify-center p-4 select-none">
        <div className="w-full max-w-md rounded-2xl border border-slate-800 bg-[#0c1322] p-7 text-center shadow-2xl space-y-4">
          <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-full bg-rose-500/15 border border-rose-500/30 text-rose-400">
            <Lock className="h-7 w-7" />
          </div>
          <div className="space-y-1.5">
            <h1 className="text-lg font-bold text-white">ID Card Session Closed</h1>
            <p className="text-xs text-slate-400 leading-relaxed">
              For employee privacy and security, this viewing session automatically closed after 30 seconds.
            </p>
          </div>
          <div className="rounded-xl border border-slate-800 bg-slate-900/60 p-3.5 text-left text-xs text-slate-300 flex items-start gap-2.5">
            <ScanLine className="h-4 w-4 text-blue-400 shrink-0 mt-0.5" />
            <span>
              To view this employee ID card again, simply <strong>scan the barcode on the ID card again</strong>. The printed barcode remains active.
            </span>
          </div>
        </div>
      </div>
    );
  }

  return (
    <>
      <style>{`
        @media print {
          html, body {
            display: none !important;
            visibility: hidden !important;
          }
        }
      `}</style>

      <div
        className="min-h-screen bg-[#070b16] text-slate-100 flex flex-col select-none"
        style={{
          WebkitUserSelect: "none",
          userSelect: "none",
          WebkitTouchCallout: "none",
        }}
        onContextMenu={(e) => e.preventDefault()}
        onDragStart={(e) => e.preventDefault()}
        onCopy={(e) => e.preventDefault()}
        onCut={(e) => e.preventDefault()}
      >
        {/* Top Security & Countdown Header */}
        <header className="border-b border-slate-800/90 bg-[#0b1120]/95 backdrop-blur px-4 py-3">
          <div className="mx-auto max-w-3xl flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2.5">
              <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-emerald-500/15 border border-emerald-500/30 text-emerald-400">
                <ShieldCheck className="h-4 w-4" />
              </div>
              <div>
                <div className="text-xs font-bold text-white truncate max-w-[220px] sm:max-w-xs">
                  {title || "Verified Employee ID Card"}
                </div>
                <div className="text-[11px] text-slate-400">
                  Protected View • Screenshots &amp; Downloads Blocked
                </div>
              </div>
            </div>

            <div className="flex items-center gap-2">
              <div
                className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-mono font-bold border ${
                  remainingSeconds <= 10
                    ? "bg-rose-500/15 text-rose-300 border-rose-500/40 animate-pulse"
                    : "bg-blue-500/15 text-blue-300 border-blue-500/40"
                }`}
              >
                <Clock className="h-3.5 w-3.5" />
                <span>Closes in {remainingSeconds}s</span>
              </div>

              <button
                type="button"
                onClick={closeSession}
                className="inline-flex items-center gap-1 rounded-lg border border-slate-700 bg-slate-800/80 hover:bg-slate-700 px-2.5 py-1 text-xs font-medium text-slate-200 transition-colors"
                title="Close Session Now"
              >
                <X className="h-3.5 w-3.5" /> Close
              </button>
            </div>
          </div>
        </header>

        {/* Protected Card Stage */}
        <main className="flex-1 flex flex-col items-center justify-center p-4 sm:p-6">
          <div className="relative w-full max-w-2xl rounded-2xl border border-slate-800 bg-[#0c1322] p-3 sm:p-5 shadow-2xl overflow-hidden">
            {loading && (
              <div className="py-20 text-center text-xs text-slate-400">
                Loading protected ID card session...
              </div>
            )}

            {loadError && !loading && (
              <div className="py-16 text-center space-y-2">
                <ShieldAlert className="h-8 w-8 text-rose-400 mx-auto" />
                <p className="text-sm font-semibold text-rose-300">{loadError}</p>
              </div>
            )}

            {!isPdf && (
              <div className={`relative w-full flex justify-center ${loading || loadError ? "hidden" : ""}`}>
                <canvas
                  ref={canvasRef}
                  className={`max-w-full h-auto max-h-[75vh] rounded-xl pointer-events-none select-none transition-all duration-150 ${
                    isTouchDevice && !isHoldingToView ? "blur-xl opacity-15 scale-[0.98]" : ""
                  }`}
                  style={{ WebkitTouchCallout: "none" }}
                />
                {/* Dynamic live timestamp watermark overlay */}
                {(!isTouchDevice || isHoldingToView) && liveTimeLabel && (
                  <div className="pointer-events-none absolute inset-0 z-10 flex items-end justify-between p-3">
                    <span className="rounded bg-slate-950/70 px-2 py-0.5 text-[10px] font-mono text-slate-200 border border-slate-700/60">
                      LIVE SCAN • {liveTimeLabel} • {remainingSeconds}s
                    </span>
                  </div>
                )}
                {/* Transparent shield layer prevents direct canvas interaction/long-press */}
                <div
                  className="absolute inset-0 z-10"
                  style={{ touchAction: "none", WebkitTouchCallout: "none" }}
                  onContextMenu={(e) => e.preventDefault()}
                  onDragStart={(e) => e.preventDefault()}
                />
                {/* Smartphone Hold-to-Reveal Privacy Guard */}
                {isTouchDevice && !isHoldingToView && (
                  <div className="absolute inset-0 z-20 flex flex-col items-center justify-center p-4 text-center">
                    <button
                      type="button"
                      className="select-none rounded-2xl border border-blue-400/50 bg-[#0b1326]/95 px-5 py-4 shadow-2xl active:scale-95 transition-transform flex flex-col items-center gap-2 max-w-xs"
                      style={{ WebkitTouchCallout: "none", touchAction: "none" }}
                      onTouchStart={(e) => {
                        if (e.touches.length === 1) {
                          setIsHoldingToView(true);
                        } else {
                          setIsHoldingToView(false);
                          setCaptureAlert(true);
                        }
                      }}
                      onTouchEnd={() => setIsHoldingToView(false)}
                      onTouchCancel={() => setIsHoldingToView(false)}
                      onMouseDown={() => setIsHoldingToView(true)}
                      onMouseUp={() => setIsHoldingToView(false)}
                      onMouseLeave={() => setIsHoldingToView(false)}
                      onContextMenu={(e) => e.preventDefault()}
                    >
                      <Fingerprint className="h-8 w-8 text-blue-400" />
                      <span className="text-sm font-bold text-white">
                        Press &amp; Hold to View ID Card
                      </span>
                      <span className="text-[11px] text-slate-400 leading-snug">
                        Release anytime to hide. Multi-finger capture gestures immediately black out the screen.
                      </span>
                    </button>
                  </div>
                )}
                {isTouchDevice && isHoldingToView && (
                  <div
                    className="absolute inset-0 z-20"
                    style={{ WebkitTouchCallout: "none", touchAction: "none" }}
                    onTouchEnd={() => setIsHoldingToView(false)}
                    onTouchCancel={() => setIsHoldingToView(false)}
                    onMouseUp={() => setIsHoldingToView(false)}
                    onContextMenu={(e) => e.preventDefault()}
                  />
                )}
              </div>
            )}

            {isPdf && pdfBlobUrl && !loading && !loadError && (
              <div className="relative w-full h-[75vh] rounded-xl overflow-hidden bg-slate-950">
                <iframe
                  src={pdfBlobUrl}
                  title={title}
                  className="w-full h-full border-0"
                />
              </div>
            )}

            {/* Instant Blackout Privacy Curtain on Focus Loss / Capture Shortcut */}
            {(isPrivacyShielded || captureAlert) && !sessionClosed && (
              <div className="absolute inset-0 z-30 bg-[#050811] flex flex-col items-center justify-center p-6 text-center space-y-3">
                <div className="flex h-14 w-14 items-center justify-center rounded-full bg-amber-500/15 border border-amber-500/40 text-amber-400">
                  <EyeOff className="h-7 w-7" />
                </div>
                <h2 className="text-base font-bold text-white">
                  {captureAlert ? "Screenshot / Capture Blocked" : "Privacy Shield Active"}
                </h2>
                <p className="text-xs text-slate-400 max-w-sm">
                  {captureAlert
                    ? "Screen capture, printing, saving, and developer inspection are disabled for employee ID card privacy."
                    : "The ID card is automatically hidden when the window loses focus or switches apps. Return to this screen to resume viewing."}
                </p>
              </div>
            )}
          </div>

          <p className="mt-4 text-[11px] text-slate-500 text-center max-w-md">
            This session automatically closes in {remainingSeconds}s. Scan the employee&apos;s barcode again anytime to re-open a 30-second verification session.
          </p>
        </main>
      </div>
    </>
  );
}
