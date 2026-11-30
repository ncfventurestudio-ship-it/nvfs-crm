import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { verifySessionToken } from "@/lib/session-token";
import { SessionManager } from "@/lib/session-manager";

export async function middleware(request: NextRequest) {
  const { pathname } = request.nextUrl;
  const method = request.method.toUpperCase();

  // 1. CSRF Protection for state-changing API endpoints
  if (pathname.startsWith("/api/") && ["POST", "PUT", "PATCH", "DELETE"].includes(method)) {
    const origin = request.headers.get("origin");
    const host = request.headers.get("host") || request.nextUrl.host;

    if (origin) {
      try {
        const originUrl = new URL(origin);
        if (originUrl.host !== host) {
          return new NextResponse(
            JSON.stringify({
              error: {
                code: "CSRF_FORBIDDEN",
                message: "Cross-site request forgery protection triggered: origin mismatch",
              },
            }),
            {
              status: 403,
              headers: { "Content-Type": "application/json" },
            }
          );
        }
      } catch {
        return new NextResponse(
          JSON.stringify({
            error: {
              code: "CSRF_FORBIDDEN",
              message: "Cross-site request forgery protection triggered: malformed origin",
            },
          }),
          {
            status: 403,
            headers: { "Content-Type": "application/json" },
          }
        );
      }
    }
  }

  // 2. Cryptographic / Opaque Session Verification
  const sessionToken = request.cookies.get("nfvs_session")?.value;
  let isAuthenticated = false;

  if (sessionToken) {
    if (sessionToken.startsWith("sess_")) {
      const session = await SessionManager.validateSession(sessionToken);
      if (session && session.userId && session.expiresAt > Date.now()) {
        isAuthenticated = true;
      }
    } else {
      const payload = verifySessionToken(sessionToken);
      if (payload && payload.userId && payload.expiresAt > Date.now()) {
        isAuthenticated = true;
      }
    }
  }

  // 3. Protected routes: /app and everything under /app/*
  if (pathname.startsWith("/app")) {
    if (!isAuthenticated) {
      const loginUrl = new URL("/login", request.url);
      loginUrl.searchParams.set("from", pathname);
      return NextResponse.redirect(loginUrl);
    }
  }

  // 4. Auth routes: redirect /login to /app/overview if already authenticated
  if (pathname === "/login") {
    if (isAuthenticated) {
      return NextResponse.redirect(new URL("/app/overview", request.url));
    }
  }

  return NextResponse.next();
}

export const config = {
  matcher: ["/app/:path*", "/login", "/api/:path*"],
};
