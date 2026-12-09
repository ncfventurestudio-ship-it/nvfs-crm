import { NextRequest, NextResponse } from "next/server";
import { ACTIVE_COMPANY_COOKIE_NAME, SESSION_COOKIE_NAME } from "@/lib/auth";
import { ACTIVE_DB_COOKIE_NAME } from "@/lib/edge-session";
import { buildPublicRedirectUrl } from "@/lib/app-url";

export const dynamic = "force-dynamic";

/**
 * Clears stale/revoked/expired session cookies in a Route Handler (where Set-Cookie is permitted)
 * and redirects cleanly to /login without triggering a middleware redirect loop.
 */
export async function GET(req: NextRequest) {
  const from = req.nextUrl.searchParams.get("from");
  const targetPath =
    from && from.startsWith("/app/") && !from.startsWith("//")
      ? `/login?from=${encodeURIComponent(from)}`
      : "/login";

  const res = NextResponse.redirect(buildPublicRedirectUrl(req, targetPath), { status: 302 });
  res.headers.set("Cache-Control", "no-store, no-cache, must-revalidate");
  const expiredOpts = {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax" as const,
    path: "/",
    maxAge: 0,
    expires: new Date(0),
  };

  res.cookies.set(SESSION_COOKIE_NAME, "", expiredOpts);
  res.cookies.set(ACTIVE_COMPANY_COOKIE_NAME, "", expiredOpts);
  res.cookies.set(ACTIVE_DB_COOKIE_NAME, "", expiredOpts);
  res.headers.set("Cache-Control", "no-store, no-cache, must-revalidate");
  return res;
}
