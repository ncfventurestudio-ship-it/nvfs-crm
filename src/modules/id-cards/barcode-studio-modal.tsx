"use client";

import React, { useState, useMemo } from "react";
import { Dialog } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { generateCode128Svg, generateQrSvg } from "@/lib/barcode-generator";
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

export function BarcodeStudioModal({
  file,
  onClose,
  onTogglePublicLink,
  onRegenerateToken,
  canModify,
}: BarcodeStudioModalProps) {
  const [mode, setMode] = useState<"qr" | "barcode">("qr");
  const [copied, setCopied] = useState(false);
  const [busyAction, setBusyAction] = useState<"toggle" | "regen" | null>(null);

  const shareUrl = useMemo(() => {
    if (!file) return "";
    const origin = typeof window !== "undefined" ? window.location.origin : "";
    return `${origin}/id/${file.shareToken}`;
  }, [file]);

  const qrResult = useMemo(() => {
    if (!shareUrl) return null;
    try {
      return generateQrSvg(shareUrl, { pixelSize: 7, margin: 4 });
    } catch {
      return null;
    }
  }, [shareUrl]);

  const barcodeResult = useMemo(() => {
    if (!shareUrl) return null;
    try {
      return generateCode128Svg(shareUrl, { barWidth: 2, height: 74, showText: true });
    } catch {
      return null;
    }
  }, [shareUrl]);

  if (!file) return null;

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
    a.download = `${(file.cardNumber || file.title || "id-card").replace(/[^a-zA-Z0-9_-]/g, "_")}_${suffix}.svg`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const downloadQrPng = () => {
    if (!qrResult) return;
    const img = new Image();
    const svgBlob = new Blob([qrResult.svg], { type: "image/svg+xml;charset=utf-8" });
    const url = URL.createObjectURL(svgBlob);
    img.onload = () => {
      const scale = 2;
      const canvas = document.createElement("canvas");
      canvas.width = qrResult.width * scale;
      canvas.height = qrResult.height * scale;
      const ctx = canvas.getContext("2d");
      if (ctx) {
        ctx.fillStyle = "#ffffff";
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
        const pngUrl = canvas.toDataURL("image/png");
        const a = document.createElement("a");
        a.href = pngUrl;
        a.download = `${(file.cardNumber || file.title || "id-card").replace(/[^a-zA-Z0-9_-]/g, "_")}_qr.png`;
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
    w.document.write(`<!doctype html>
<html>
<head>
  <title>ID Card Barcode - ${esc(file.title)}</title>
  <style>
    body { font-family: system-ui, -apple-system, sans-serif; display: flex; justify-content: center; align-items: center; min-height: 100vh; margin: 0; background: #fff; color: #0f172a; }
    .card { border: 1.5px solid #cbd5e1; border-radius: 12px; padding: 20px 24px; text-align: center; max-width: 420px; }
    h2 { font-size: 16px; margin: 0 0 4px; }
    .meta { font-size: 12px; color: #475569; margin: 0 0 14px; }
    .code { display: flex; justify-content: center; margin: 10px 0; }
    .code svg { max-width: 100%; height: auto; }
    .url { font-family: monospace; font-size: 10px; color: #334155; word-break: break-all; margin-top: 8px; }
    @media print { .no-print { display: none; } }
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
      title="Barcode & Redirect Link Studio"
      description="Copy this permanent ID card link for any barcode generator, or download/print a scannable QR or Code-128 barcode."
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

        {/* Scannable Redirect Link Box */}
        <div className="space-y-1.5">
          <label className="text-xs font-medium text-slate-600 dark:text-slate-300">
            Permanent ID Card Barcode Link (redirects directly to original {file.fileKind === "PDF" ? "PDF" : "image"})
          </label>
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
              <span>{copied ? "Copied!" : "Copy Link"}</span>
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
        <div className="flex items-center justify-between border-b border-slate-200 dark:border-slate-800 pb-2">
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
              <QrCode className="h-3.5 w-3.5" /> QR Code (2D Barcode)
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
              <BarcodeIcon className="h-3.5 w-3.5" /> Code 128 Barcode
            </button>
          </div>
        </div>

        {/* Barcode Visual Preview */}
        <div className="flex flex-col items-center justify-center rounded-xl border border-slate-200 dark:border-slate-800 bg-white p-5 shadow-inner overflow-x-auto">
          {mode === "qr" && qrResult ? (
            <div
              className="max-w-[230px]"
              dangerouslySetInnerHTML={{ __html: qrResult.svg }}
            />
          ) : mode === "barcode" && barcodeResult ? (
            <div
              className="max-w-full overflow-x-auto"
              dangerouslySetInnerHTML={{ __html: barcodeResult.svg }}
            />
          ) : (
            <p className="text-xs text-rose-500">Unable to render barcode for this URL.</p>
          )}
        </div>

        {/* Download & Print Actions */}
        <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
          <div className="flex flex-wrap items-center gap-2">
            {mode === "qr" ? (
              <>
                <Button variant="secondary" size="sm" onClick={downloadQrPng}>
                  <Download className="h-3.5 w-3.5" /> Download QR (PNG)
                </Button>
                {qrResult && (
                  <Button variant="secondary" size="sm" onClick={() => downloadSvg(qrResult.svg, "qr")}>
                    <Download className="h-3.5 w-3.5" /> QR (SVG)
                  </Button>
                )}
              </>
            ) : (
              barcodeResult && (
                <Button variant="secondary" size="sm" onClick={() => downloadSvg(barcodeResult.svg, "barcode")}>
                  <Download className="h-3.5 w-3.5" /> Download Barcode (SVG)
                </Button>
              )
            )}
            <Button variant="outline" size="sm" onClick={handlePrintSticker}>
              <Printer className="h-3.5 w-3.5" /> Print Label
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
                title="Generate a brand new barcode token (invalidates old printed barcodes)"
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
