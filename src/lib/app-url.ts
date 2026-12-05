import type { NextRequest } from "next/server";

const DEFAULT_PRODUCTION_URL = "https://ncfvs.in";

/**
 * Resolves the canonical public application URL for outbound emails and invite links.
 * Prioritizes the active non-localhost request host header so Hostinger (ncfvs.in) or
 * custom domains always generate matching portal links, even if stale env vars exist.
 */
export function resolvePublicAppUrl(req?: NextRequest | null): string {
  if (req) {
    const rawHost =
      req.headers.get("x-forwarded-host")?.split(",")[0]?.trim() ||
      req.headers.get("host")?.trim() ||
      "";
    const isLocalHost =
      !rawHost ||
      rawHost.startsWith("localhost") ||
      rawHost.startsWith("127.0.0.1") ||
      rawHost.startsWith("0.0.0.0");

    if (!isLocalHost && /^[a-zA-Z0-9.-]+(:\d{1,5})?$/.test(rawHost)) {
      const proto = req.headers.get("x-forwarded-proto")?.split(",")[0]?.trim() === "http" ? "http" : "https";
      return `${proto}://${rawHost}`;
    }
  }

  const configured = (process.env.NEXT_PUBLIC_APP_URL || "").trim().replace(/\/+$/, "");
  if (configured && !configured.includes("nfventurestudio.netlify.app")) {
    return configured;
  }

  return DEFAULT_PRODUCTION_URL;
}
