import { NextRequest, NextResponse } from "next/server";
import { ACTIVE_COMPANY_COOKIE_NAME, SESSION_COOKIE_NAME } from "@/lib/auth";

export const dynamic = "force-dynamic";

/**
 * Clears stale/revoked/expired session cookies in a Route Handler (where Set-Cookie is permitted)
 * and redirects cleanly to /login without triggering a middleware redirect loop.
 */
export async function GET(req: NextRequest) {
  const from = req.nextUrl.searchParams.get("from");
  const loginUrl = new URL("/login", req.url);
  if (from && from.startsWith("/app/") && !from.startsWith("//")) {
    loginUrl.searchParams.set("from", from);
  }

  const res = NextResponse.redirect(loginUrl, { status: 302 });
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
  res.headers.set("Cache-Control", "no-store, no-cache, must-revalidate");
  return res;
}
