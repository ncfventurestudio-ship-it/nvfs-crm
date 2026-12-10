"use client";

import React, { useState, useMemo } from "react";
import { Dialog } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import {
  buildShortIdCardUrl,
  generateCode128Svg,
  generateQrSvg,
  type QrEccLevel,
} from "@/lib/barcode-generator";
import {
  QrCode,
  Barcode as BarcodeIcon,
  Copy,
  Check,
  Download,
  ExternalLink,
  RefreshCw,
  ShieldCheck,
  ShieldOff,
  Printer,
  ScanLine,
  Minimize2,
} from "lucide-react";

export interface IdCardFileRecord {
  id: string;
  organizationId: string;
  folderId: string | null;
  employeeId: string | null;
  shareToken: string;
  title: string;
  holderName: string | null;
  cardNumber: string | null;
  department: string | null;
  notes: string | null;
  fileName: string;
  mimeType: string;
  fileExtension: string;
  fileKind: "IMAGE" | "PDF" | string;
  fileSize: number;
  isPublicLinkEnabled: boolean;
  scanCount: number;
  lastScannedAt: string | null;
  isStarred: boolean;
  uploadedById: string | null;
  uploadedByName: string | null;
  createdAt: string;
  updatedAt: string;
  employee?: {
    id: string;
    employeeNumber: string;
    firstName: string;
    lastName: string;
    designation: string;
  } | null;
  folder?: {
    id: string;
    name: string;
    color: string | null;
  } | null;
}

interface BarcodeStudioModalProps {
  file: IdCardFileRecord | null;
  onClose: () => void;
  onTogglePublicLink: (file: IdCardFileRecord) => Promise<void>;
  onRegenerateToken: (file: IdCardFileRecord) => Promise<void>;
  canModify: boolean;
}

type QrPresetKey = "mini" | "card" | "badge" | "large";
type BarcodePresetKey = "compact" | "standard" | "wide";

const QR_PRESETS: Record<
  QrPresetKey,
  { label: string; sizeMm: number; margin: number; eccLevel: QrEccLevel; hint: string }
> = {
  mini: { label: "Mini ID (12 mm)", sizeMm: 12, margin: 2, eccLevel: "L", hint: "Tight card corner" },
  card: { label: "ID Card (15 mm)", sizeMm: 15, margin: 2, eccLevel: "M", hint: "Best for phone scan" },
  badge: { label: "Badge (20 mm)", sizeMm: 20, margin: 3, eccLevel: "M", hint: "Lanyard / large badge" },
  large: { label: "Sticker (30 mm)", sizeMm: 30, margin: 4, eccLevel: "M", hint: "Desk / wall sticker" },
};

const BARCODE_PRESETS: Record<
  BarcodePresetKey,
  { label: string; widthMm: number; heightPx: number; quietZone: number }
> = {
  compact: { label: "ID Strip (35 mm)", widthMm: 35, heightPx: 42, quietZone: 8 },
  standard: { label: "Card Width (50 mm)", widthMm: 50, heightPx: 54, quietZone: 10 },
  wide: { label: "Label (75 mm)", widthMm: 75, heightPx: 68, quietZone: 14 },
};

export function BarcodeStudioModal({
  file,
  onClose,
  onTogglePublicLink,
  onRegenerateToken,
  canModify,
}: BarcodeStudioModalProps) {
  const [mode, setMode] = useState<"qr" | "barcode">("qr");
  const [qrPreset, setQrPreset] = useState<QrPresetKey>("card");
  const [barcodePreset, setBarcodePreset] = useState<BarcodePresetKey>("compact");
  const [barcodePayload, setBarcodePayload] = useState<"url" | "token">("url");
  const [copied, setCopied] = useState(false);
  const [busyAction, setBusyAction] = useState<"toggle" | "regen" | null>(null);

  const shareUrl = useMemo(() => {
    if (!file) return "";
    const origin = typeof window !== "undefined" ? window.location.origin : "";
    return buildShortIdCardUrl(origin, file.shareToken);
  }, [file]);

  const activeQrPreset = QR_PRESETS[qrPreset];
  const activeBarcodePreset = BARCODE_PRESETS[barcodePreset];

  const qrResult = useMemo(() => {
    if (!shareUrl) return null;
    try {
      return generateQrSvg(shareUrl, {
        pixelSize: 6,
        margin: activeQrPreset.margin,
        eccLevel: activeQrPreset.eccLevel,
        physicalSizeMm: activeQrPreset.sizeMm,
      });
    } catch {
      return null;
    }
  }, [shareUrl, activeQrPreset]);

  const barcodeText = useMemo(() => {
    if (!file) return "";
    return barcodePayload === "token" ? file.shareToken : shareUrl;
  }, [file, barcodePayload, shareUrl]);

  const barcodeResult = useMemo(() => {
    if (!barcodeText) return null;
    try {
      return generateCode128Svg(barcodeText, {
        barWidth: 1,
        height: activeBarcodePreset.heightPx,
        quietZone: activeBarcodePreset.quietZone,
        showText: true,
        physicalWidthMm: activeBarcodePreset.widthMm,
      });
    } catch {
      return null;
    }
  }, [barcodeText, activeBarcodePreset]);

  if (!file) return null;

  const safeSlug = (file.cardNumber || file.title || "id-card").replace(/[^a-zA-Z0-9_-]/g, "_");
  const hasLegacyLongToken = file.shareToken.length > 6;

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(shareUrl);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // Fallback
    }
  };

  const downloadSvg = (svg: string, suffix: string) => {
    const blob = new Blob([svg], { type: "image/svg+xml;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${safeSlug}_${suffix}.svg`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const downloadCrispPng = (result: { svg: string; width: number; height: number }, physicalWidthMm: number, suffix: string) => {
    const img = new Image();
    const svgBlob = new Blob([result.svg], { type: "image/svg+xml;charset=utf-8" });
    const url = URL.createObjectURL(svgBlob);
    img.onload = () => {
      // Render at >= 600 DPI with integer scaling so edges stay razor-sharp for ID card printers
      const targetPx = Math.max(360, Math.round((physicalWidthMm / 25.4) * 600));
      const scale = Math.max(2, Math.ceil(targetPx / result.width));
      const canvas = document.createElement("canvas");
      canvas.width = result.width * scale;
      canvas.height = result.height * scale;
      const ctx = canvas.getContext("2d");
      if (ctx) {
        ctx.imageSmoothingEnabled = false;
        ctx.fillStyle = "#ffffff";
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
        const pngUrl = canvas.toDataURL("image/png");
        const a = document.createElement("a");
        a.href = pngUrl;
        a.download = `${safeSlug}_${suffix}.png`;
        a.click();
      }
      URL.revokeObjectURL(url);
    };
    img.src = url;
  };

  const handlePrintSticker = () => {
    const activeSvg = mode === "qr" ? qrResult?.svg || "" : barcodeResult?.svg || "";
    const w = window.open("", "_blank", "width=520,height=640");
    if (!w) return;
    const esc = (s: string) =>
      s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
    const physicalDimRule =
      mode === "qr"
        ? `width: ${activeQrPreset.sizeMm}mm; height: ${activeQrPreset.sizeMm}mm;`
        : `width: ${activeBarcodePreset.widthMm}mm; height: auto;`;

    w.document.write(`<!doctype html>
<html>
<head>
  <title>ID Card Barcode - ${esc(file.title)}</title>
  <style>
    @page { margin: 8mm; }
    body { font-family: system-ui, -apple-system, sans-serif; display: flex; justify-content: center; align-items: center; min-height: 100vh; margin: 0; background: #fff; color: #0f172a; }
    .card { border: 1px dashed #cbd5e1; border-radius: 8px; padding: 12px 16px; text-align: center; }
    h2 { font-size: 13px; margin: 0 0 2px; }
    .meta { font-size: 10px; color: #475569; margin: 0 0 8px; }
    .code { display: inline-flex; justify-content: center; align-items: center; background: #fff; }
    .code svg { ${physicalDimRule} display: block; }
    .url { font-family: monospace; font-size: 9px; color: #334155; margin-top: 6px; }
    @media print { .card { border-color: #e2e8f0; } }
  </style>
</head>
<body>
  <div class="card">
    <h2>${esc(file.title)}</h2>
    <p class="meta">${esc([file.holderName, file.cardNumber, file.department].filter(Boolean).join(" • ") || "Company ID Card")}</p>
    <div class="code">${activeSvg}</div>
    <div class="url">${esc(shareUrl)}</div>
  </div>
  <script>window.onload = function() { window.print(); };</script>
</body>
</html>`);
    w.document.close();
  };

  return (
    <Dialog
      open={Boolean(file)}
      onClose={onClose}
      title="Barcode & Short Redirect Link Studio"
      description="Compact short-URL QR codes & Code 128 barcodes sized directly in millimeters for physical employee ID cards."
      size="lg"
    >
      <div className="space-y-4">
        {/* Card Summary & Status */}
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/60 px-3.5 py-2.5">
          <div className="min-w-0">
            <p className="text-sm font-semibold text-slate-900 dark:text-white truncate">{file.title}</p>
            <p className="text-xs text-slate-500 dark:text-slate-400 truncate">
              {[file.holderName, file.cardNumber, file.fileExtension.toUpperCase().replace(".", "")]
                .filter(Boolean)
                .join(" • ")}
            </p>
          </div>
          <div className="flex items-center gap-2">
            <Badge variant={file.isPublicLinkEnabled ? "success" : "danger"} size="sm" className="gap-1">
              {file.isPublicLinkEnabled ? (
                <>
                  <ShieldCheck className="h-3 w-3" /> Active Redirect
                </>
              ) : (
                <>
                  <ShieldOff className="h-3 w-3" /> Paused
                </>
              )}
            </Badge>
            <Badge variant="info" size="sm" className="gap-1">
              <ScanLine className="h-3 w-3" /> {file.scanCount || 0} scans
            </Badge>
          </div>
        </div>

        {/* Short Scannable Redirect Link Box */}
        <div className="space-y-1.5">
          <div className="flex items-center justify-between gap-2">
            <label className="text-xs font-medium text-slate-600 dark:text-slate-300">
              Short ID Card Redirect Link ({shareUrl.length} chars — opens original {file.fileKind === "PDF" ? "PDF" : "image"})
            </label>
            {hasLegacyLongToken && canModify && (
              <button
                type="button"
                disabled={busyAction === "regen"}
                onClick={async () => {
                  setBusyAction("regen");
                  try {
                    await onRegenerateToken(file);
                  } finally {
                    setBusyAction(null);
                  }
                }}
                className="inline-flex items-center gap-1 rounded bg-amber-500/15 px-2 py-0.5 text-[11px] font-medium text-amber-600 dark:text-amber-400 hover:bg-amber-500/25 transition-colors cursor-pointer"
                title="Switch from legacy 12-char token to a 6-char short token for an even smaller QR code"
              >
                <Minimize2 className="h-3 w-3" /> Shorten to 6-char link
              </button>
            )}
          </div>
          <div className="flex items-center gap-2">
            <input
              type="text"
              readOnly
              value={shareUrl}
              onFocus={(e) => e.currentTarget.select()}
              className="flex-1 rounded-md border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 text-xs font-mono text-slate-800 dark:text-slate-200 focus:outline-none"
            />
            <Button variant="primary" size="sm" onClick={handleCopy} className="shrink-0">
              {copied ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
              <span>{copied ? "Copied!" : "Copy"}</span>
            </Button>
            <Button
              variant="outline"
              size="sm"
              onClick={() => window.open(shareUrl, "_blank", "noopener,noreferrer")}
              className="shrink-0"
              title="Test scanning this link in a new tab"
            >
              <ExternalLink className="h-3.5 w-3.5" />
              <span>Test</span>
            </Button>
          </div>
        </div>

        {/* Mode Switcher: QR vs Code-128 Barcode */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 dark:border-slate-800 pb-2">
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => setMode("qr")}
              className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition-colors cursor-pointer ${
                mode === "qr"
                  ? "bg-blue-600 text-white"
                  : "text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800"
              }`}
            >
              <QrCode className="h-3.5 w-3.5" /> QR Code (Phone Scan)
            </button>
            <button
              type="button"
              onClick={() => setMode("barcode")}
              className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition-colors cursor-pointer ${
                mode === "barcode"
                  ? "bg-blue-600 text-white"
                  : "text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800"
              }`}
            >
              <BarcodeIcon className="h-3.5 w-3.5" /> Code 128 (1D Strip)
            </button>
          </div>

          {mode === "qr" && qrResult?.version && (
            <span className="text-[11px] font-mono text-slate-500 dark:text-slate-400">
              QR v{qrResult.version} ({qrResult.matrixSize}×{qrResult.matrixSize}) • {activeQrPreset.sizeMm}×{activeQrPreset.sizeMm} mm • ECC {activeQrPreset.eccLevel}
            </span>
          )}
          {mode === "barcode" && barcodeResult?.modules && (
            <span className="text-[11px] font-mono text-slate-500 dark:text-slate-400">
              {barcodeResult.modules} modules • {activeBarcodePreset.widthMm} mm wide
            </span>
          )}
        </div>

        {/* Physical ID Card Size Presets */}
        {mode === "qr" ? (
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-[11px] font-medium text-slate-500 dark:text-slate-400 mr-1">
              Physical Card Size:
            </span>
            {(Object.keys(QR_PRESETS) as QrPresetKey[]).map((key) => {
              const p = QR_PRESETS[key];
              const active = qrPreset === key;
              return (
                <button
                  key={key}
                  type="button"
                  onClick={() => setQrPreset(key)}
                  title={p.hint}
                  className={`rounded-md border px-2.5 py-1 text-[11px] font-medium transition-colors cursor-pointer ${
                    active
                      ? "border-blue-600 bg-blue-50 dark:bg-blue-950/50 text-blue-700 dark:text-blue-300"
                      : "border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800"
                  }`}
                >
                  {p.label}
                </button>
              );
            })}
          </div>
        ) : (
          <div className="space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="text-[11px] font-medium text-slate-500 dark:text-slate-400 mr-1">
                  Width:
                </span>
                {(Object.keys(BARCODE_PRESETS) as BarcodePresetKey[]).map((key) => {
                  const p = BARCODE_PRESETS[key];
                  const active = barcodePreset === key;
                  return (
                    <button
                      key={key}
                      type="button"
                      onClick={() => setBarcodePreset(key)}
                      className={`rounded-md border px-2.5 py-1 text-[11px] font-medium transition-colors cursor-pointer ${
                        active
                          ? "border-blue-600 bg-blue-50 dark:bg-blue-950/50 text-blue-700 dark:text-blue-300"
                          : "border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800"
                      }`}
                    >
                      {p.label}
                    </button>
                  );
                })}
              </div>
              <div className="flex items-center gap-1 rounded-md border border-slate-200 dark:border-slate-700 p-0.5 text-[11px]">
                <button
                  type="button"
                  onClick={() => setBarcodePayload("url")}
                  className={`rounded px-2 py-0.5 cursor-pointer ${
                    barcodePayload === "url" ? "bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-900" : "text-slate-500"
                  }`}
                >
                  Short URL
                </button>
                <button
                  type="button"
                  onClick={() => setBarcodePayload("token")}
                  className={`rounded px-2 py-0.5 cursor-pointer ${
                    barcodePayload === "token" ? "bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-900" : "text-slate-500"
                  }`}
                >
                  Token Only (Ultra-Small)
                </button>
              </div>
            </div>
            <p className="text-[11px] text-amber-600 dark:text-amber-400">
              Tip: Standard iPhone/Android cameras only auto-open URLs from <strong>QR Codes</strong>. Use Code 128 only for 1D scanner apps or hardware scanners.
            </p>
          </div>
        )}

        {/* Barcode Visual Preview */}
        <div className="flex flex-col items-center justify-center rounded-xl border border-slate-200 dark:border-slate-800 bg-white p-5 shadow-inner overflow-x-auto gap-2">
          {mode === "qr" && qrResult ? (
            <>
              <div
                className="flex items-center justify-center [&>svg]:w-[136px] [&>svg]:h-[136px]"
                dangerouslySetInnerHTML={{ __html: qrResult.svg }}
              />
              <span className="text-[11px] text-slate-500">
                Exports at exact <strong>{activeQrPreset.sizeMm} × {activeQrPreset.sizeMm} mm</strong> (600 DPI PNG / vector SVG) — {activeQrPreset.hint}
              </span>
            </>
          ) : mode === "barcode" && barcodeResult ? (
            <>
              <div
                className="max-w-full overflow-x-auto [&>svg]:max-w-[320px] [&>svg]:h-auto"
                dangerouslySetInnerHTML={{ __html: barcodeResult.svg }}
              />
              <span className="text-[11px] text-slate-500">
                Exports at <strong>{activeBarcodePreset.widthMm} mm</strong> width ({barcodePayload === "token" ? "Token only" : "Short URL"})
              </span>
            </>
          ) : (
            <p className="text-xs text-rose-500">Unable to render barcode for this URL.</p>
          )}
        </div>

        {/* Download & Print Actions */}
        <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
          <div className="flex flex-wrap items-center gap-2">
            {mode === "qr" && qrResult ? (
              <>
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={() =>
                    downloadCrispPng(qrResult, activeQrPreset.sizeMm, `qr_${activeQrPreset.sizeMm}mm`)
                  }
                >
                  <Download className="h-3.5 w-3.5" /> PNG ({activeQrPreset.sizeMm}mm @ 600dpi)
                </Button>
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={() => downloadSvg(qrResult.svg, `qr_${activeQrPreset.sizeMm}mm`)}
                >
                  <Download className="h-3.5 w-3.5" /> SVG ({activeQrPreset.sizeMm}mm)
                </Button>
              </>
            ) : (
              barcodeResult && (
                <>
                  <Button
                    variant="secondary"
                    size="sm"
                    onClick={() =>
                      downloadCrispPng(
                        barcodeResult,
                        activeBarcodePreset.widthMm,
                        `c128_${activeBarcodePreset.widthMm}mm`
                      )
                    }
                  >
                    <Download className="h-3.5 w-3.5" /> PNG ({activeBarcodePreset.widthMm}mm)
                  </Button>
                  <Button
                    variant="secondary"
                    size="sm"
                    onClick={() =>
                      downloadSvg(barcodeResult.svg, `c128_${activeBarcodePreset.widthMm}mm`)
                    }
                  >
                    <Download className="h-3.5 w-3.5" /> SVG ({activeBarcodePreset.widthMm}mm)
                  </Button>
                </>
              )
            )}
            <Button variant="outline" size="sm" onClick={handlePrintSticker}>
              <Printer className="h-3.5 w-3.5" /> Print Actual Size
            </Button>
          </div>

          {canModify && (
            <div className="flex items-center gap-2">
              <Button
                variant={file.isPublicLinkEnabled ? "subtle" : "primary"}
                size="sm"
                isLoading={busyAction === "toggle"}
                onClick={async () => {
                  setBusyAction("toggle");
                  try {
                    await onTogglePublicLink(file);
                  } finally {
                    setBusyAction(null);
                  }
                }}
              >
                {file.isPublicLinkEnabled ? "Pause Link" : "Enable Link"}
              </Button>
              <Button
                variant="ghost"
                size="sm"
                isLoading={busyAction === "regen"}
                onClick={async () => {
                  setBusyAction("regen");
                  try {
                    await onRegenerateToken(file);
                  } finally {
                    setBusyAction(null);
                  }
                }}
                title="Generate a brand new 6-char barcode token (invalidates old printed barcodes)"
              >
                <RefreshCw className="h-3.5 w-3.5" /> Regenerate
              </Button>
            </div>
          )}
        </div>
      </div>
    </Dialog>
  );
}
