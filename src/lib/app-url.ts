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

/**
 * Builds an absolute redirect URL from a NextRequest using forwarded/host headers
 * so reverse proxies (such as Hostinger binding 0.0.0.0:3000) never leak 0.0.0.0
 * and Edge Runtime NextResponse.redirect() always receives a valid absolute URL.
 */
export function buildPublicRedirectUrl(req: NextRequest, targetPath: string): URL {
  const rawHost =
    req.headers.get("x-forwarded-host")?.split(",")[0]?.trim() ||
    req.headers.get("host")?.trim() ||
    "";
  const isBindAll = !rawHost || rawHost.startsWith("0.0.0.0");

  if (!isBindAll && /^[a-zA-Z0-9.-]+(:\d{1,5})?$/.test(rawHost)) {
    const protoHeader = req.headers.get("x-forwarded-proto")?.split(",")[0]?.trim();
    const proto =
      protoHeader === "http" || protoHeader === "https"
        ? protoHeader
        : rawHost.startsWith("localhost") || rawHost.startsWith("127.0.0.1")
          ? "http"
          : "https";
    return new URL(targetPath, `${proto}://${rawHost}`);
  }

  return new URL(targetPath, req.url);
}
