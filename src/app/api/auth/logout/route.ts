import { NextRequest } from "next/server";
import { cookies } from "next/headers";
import {
  getCurrentUser,
  SESSION_COOKIE_NAME,
  ACTIVE_COMPANY_COOKIE_NAME,
  invalidateUserSessionCache,
  verifySessionToken,
  revokeSession,
  SessionManager,
} from "@/lib/auth";
import { ACTIVE_DB_COOKIE_NAME } from "@/lib/edge-session";
import { AuditService } from "@/services/audit.service";
import { successResponse } from "@/lib/api-response";

export async function POST(req: NextRequest) {
  let cookieStore: any = null;
  try {
    cookieStore = await cookies();
  } catch {}

  const token = req.cookies.get(SESSION_COOKIE_NAME)?.value || cookieStore?.get(SESSION_COOKIE_NAME)?.value;

  let user: any = null;
  try {
    user = await getCurrentUser();
  } catch {}

  // Revoke session server-side
  if (token) {
    if (token.startsWith("sess_")) {
      await SessionManager.revokeSession(token);
    } else {
      const payload = verifySessionToken(token);
      if (payload?.sessionId) {
        revokeSession(payload.sessionId, payload.expiresAt);
      }
    }
  }

  if (user) {
    invalidateUserSessionCache(user.id);
    const ip = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "127.0.0.1";
    await AuditService.logMutation({
      actorId: user.id,
      organizationId: user.activeCompany?.id || user.employee?.organizationId,
      action: "AUTH_LOGOUT",
      entity: "User",
      entityId: user.id,
      metadata: { source: "logout_route" },
      ipAddress: ip,
      userAgent: req.headers.get("user-agent") || "Browser",
    }).catch(() => {});
  }

  const response = successResponse({ loggedOut: true });
  const expiredOpts = {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax" as const,
    path: "/",
    maxAge: 0,
    expires: new Date(0),
  };

  response.cookies.set(SESSION_COOKIE_NAME, "", expiredOpts);
  response.cookies.set(ACTIVE_COMPANY_COOKIE_NAME, "", expiredOpts);
  response.cookies.set(ACTIVE_DB_COOKIE_NAME, "", expiredOpts);

  if (cookieStore) {
    try {
      cookieStore.set(SESSION_COOKIE_NAME, "", expiredOpts);
      cookieStore.set(ACTIVE_COMPANY_COOKIE_NAME, "", expiredOpts);
      cookieStore.set(ACTIVE_DB_COOKIE_NAME, "", expiredOpts);
    } catch {}
  }

  return response;
}
