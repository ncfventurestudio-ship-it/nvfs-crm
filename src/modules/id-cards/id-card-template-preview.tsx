"use client";

import React, { useEffect, useMemo, useState } from "react";
import { Download, HardDrive, Sparkles } from "lucide-react";
import {
  buildEmployeeIdCardSvg,
  EmployeeIdCardTemplateData,
} from "@/lib/id-card-template";

const clientLogoCache = new Map<string, string>();

async function fetchLogoAsDataUrl(logoPath: string): Promise<string | undefined> {
  if (clientLogoCache.has(logoPath)) return clientLogoCache.get(logoPath);
  try {
    const res = await fetch(logoPath);
    if (!res.ok) return undefined;
    const blob = await res.blob();
    const dataUrl = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result || ""));
      reader.onerror = () => reject(new Error("Failed to read logo"));
      reader.readAsDataURL(blob);
    });
    if (dataUrl) clientLogoCache.set(logoPath, dataUrl);
    return dataUrl;
  } catch {
    return undefined;
  }
}

function isNareeCompany(companyCode?: string, companyName?: string): boolean {
  return (
    (companyCode || "").toUpperCase() === "NAREE" ||
    ((companyName || "").toLowerCase().includes("naree foundation") &&
      !(companyName || "").toLowerCase().includes("venture"))
  );
}

function getLogoPathForOrg(companyCode?: string, companyName?: string): string {
  return isNareeCompany(companyCode, companyName)
    ? "/logos/naree-logo.jpg"
    : "/logos/nfvs-logo.jpg";
}

/**
 * Renders the filled SVG ID Card template to a crisp 1191x1685 PNG base64 string
 * in the browser so it can be uploaded straight to the ID Card Drive.
 */
export async function renderEmployeeIdCardPngBase64(
  data: EmployeeIdCardTemplateData
): Promise<string | null> {
  if (typeof window === "undefined") return null;
  try {
    const logoPath = getLogoPathForOrg(data.companyCode, data.companyName);
    const useNfvsStamp = !isNareeCompany(data.companyCode, data.companyName);
    const [logoDataUrl, stampDataUrl, signatureDataUrl] = await Promise.all([
      fetchLogoAsDataUrl(logoPath),
      useNfvsStamp ? fetchLogoAsDataUrl("/logos/nfvs-stamp.png") : Promise.resolve(undefined),
      fetchLogoAsDataUrl("/logos/ceo-signature.png"),
    ]);
    const svgString = buildEmployeeIdCardSvg(data, {
      logoDataUrl,
      stampDataUrl,
      signatureDataUrl,
    });

    const svgBlob = new Blob([svgString], { type: "image/svg+xml;charset=utf-8" });
    const url = URL.createObjectURL(svgBlob);

    try {
      const img = await new Promise<HTMLImageElement>((resolve, reject) => {
        const image = new Image();
        image.onload = () => resolve(image);
        image.onerror = (err) => reject(err);
        image.src = url;
      });

      const canvas = document.createElement("canvas");
      canvas.width = 1191;
      canvas.height = 1685;
      const ctx = canvas.getContext("2d");
      if (!ctx) return null;

      ctx.fillStyle = "#ffffff";
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height);

      return canvas.toDataURL("image/png");
    } finally {
      URL.revokeObjectURL(url);
    }
  } catch (err) {
    console.warn("[ID Card PNG Render Warning]:", err);
    return null;
  }
}

interface EmployeeIdCardTemplatePreviewProps {
  data: EmployeeIdCardTemplateData;
  autoSaveEnabled: boolean;
}

export function EmployeeIdCardTemplatePreview({
  data,
  autoSaveEnabled,
}: EmployeeIdCardTemplatePreviewProps) {
  const [logoDataUrl, setLogoDataUrl] = useState<string | undefined>(undefined);
  const [stampDataUrl, setStampDataUrl] = useState<string | undefined>(undefined);
  const [signatureDataUrl, setSignatureDataUrl] = useState<string | undefined>(undefined);
  const [downloading, setDownloading] = useState(false);

  const logoPath = getLogoPathForOrg(data.companyCode, data.companyName);
  const useNfvsStamp = !isNareeCompany(data.companyCode, data.companyName);

  useEffect(() => {
    let active = true;
    Promise.all([
      fetchLogoAsDataUrl(logoPath),
      useNfvsStamp ? fetchLogoAsDataUrl("/logos/nfvs-stamp.png") : Promise.resolve(undefined),
      fetchLogoAsDataUrl("/logos/ceo-signature.png"),
    ]).then(([logo, stamp, signature]) => {
      if (!active) return;
      if (logo) setLogoDataUrl(logo);
      setStampDataUrl(stamp);
      if (signature) setSignatureDataUrl(signature);
    });
    return () => {
      active = false;
    };
  }, [logoPath, useNfvsStamp]);

  const svgMarkup = useMemo(
    () => buildEmployeeIdCardSvg(data, { logoDataUrl, stampDataUrl, signatureDataUrl }),
    [data, logoDataUrl, stampDataUrl, signatureDataUrl]
  );

  const svgDataUri = useMemo(
    () => `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svgMarkup)}`,
    [svgMarkup]
  );

  const handleDownloadPreview = async () => {
    setDownloading(true);
    try {
      const pngDataUrl = await renderEmployeeIdCardPngBase64(data);
      const link = document.createElement("a");
      link.href = pngDataUrl || svgDataUri;
      const safeId = (data.empId || "employee-id").replace(/[^a-zA-Z0-9_-]/g, "_");
      link.download = `${safeId}_id_card.${pngDataUrl ? "png" : "svg"}`;
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
    } finally {
      setDownloading(false);
    }
  };

  return (
    <div className="flex flex-col rounded-xl border border-slate-700/80 bg-slate-950/90 p-3.5 shadow-xl space-y-3">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <div className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md bg-blue-500/15 text-blue-400">
            <Sparkles className="h-3.5 w-3.5" />
          </div>
          <div className="min-w-0">
            <div className="text-xs font-bold text-white truncate">
              Live ID Card Template Preview
            </div>
            <div className="text-[10px] text-slate-400 flex items-center gap-1">
              <HardDrive className="h-2.5 w-2.5 text-emerald-400 shrink-0" />
              <span className="truncate">
                {autoSaveEnabled
                  ? "Auto-saves to ID Card Drive on creation"
                  : "Auto-save to ID Card Drive disabled"}
              </span>
            </div>
          </div>
        </div>

        <button
          type="button"
          onClick={handleDownloadPreview}
          disabled={downloading}
          className="inline-flex items-center gap-1 rounded-md border border-slate-700 bg-slate-800 hover:bg-slate-700 px-2.5 py-1 text-[11px] font-semibold text-slate-200 shrink-0 transition-colors"
          title="Download filled ID card preview as PNG"
        >
          <Download className="h-3 w-3" />
          <span>{downloading ? "Saving..." : "Download"}</span>
        </button>
      </div>

      {/* Live A4 Portrait Preview Canvas */}
      <div className="rounded-lg overflow-hidden border border-slate-700/70 bg-white shadow-inner aspect-[794/1123] w-full">
        <img
          src={svgDataUri}
          alt="Live Employee ID Card Template Preview"
          className="w-full h-full object-contain select-none"
        />
      </div>
    </div>
  );
}
