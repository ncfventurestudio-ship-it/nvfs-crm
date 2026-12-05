import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { SessionManager } from "@/lib/session-manager";

function applySecurityHeaders(res: NextResponse): NextResponse {
  res.headers.set("X-Content-Type-Options", "nosniff");
  res.headers.set("X-Frame-Options", "DENY");
  res.headers.set("Referrer-Policy", "strict-origin-when-cross-origin");
  return res;
}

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

  // 2. Cryptographic Opaque Session Pre-Screen (Authoritative DB check runs in Node runtime)
  const sessionToken = request.cookies.get("nfvs_session")?.value;
  let isAuthenticated = false;

  if (sessionToken && sessionToken.startsWith("sess_")) {
    const session = SessionManager.verifyEdgeToken(sessionToken);
    if (session && session.userId && session.expiresAt > Date.now()) {
      isAuthenticated = true;
    }
  }

  // 3. Protected routes: /app and everything under /app/*
  if (pathname.startsWith("/app")) {
    if (!isAuthenticated) {
      const loginUrl = new URL("/login", request.url);
      loginUrl.searchParams.set("from", pathname);
      return applySecurityHeaders(NextResponse.redirect(loginUrl));
    }
  }

  // 4. Auth routes: redirect /login to /app/overview if already authenticated
  if (pathname === "/login") {
    if (isAuthenticated) {
      return applySecurityHeaders(NextResponse.redirect(new URL("/app/overview", request.url)));
    }
  }

  return applySecurityHeaders(NextResponse.next());
}

export const config = {
  matcher: ["/app/:path*", "/login", "/api/:path*"],
};
