import { NextRequest } from "next/server";
import { cookies } from "next/headers";
import {
  getCurrentUser,
  SESSION_COOKIE_NAME,
  invalidateUserSessionCache,
  verifySessionToken,
  revokeSession,
  SessionManager,
} from "@/lib/auth";
import { AuditService } from "@/services/audit.service";
import { successResponse } from "@/lib/api-response";

export async function POST(req: NextRequest) {
  let cookieStore: any = null;
  try {
    cookieStore = await cookies();
  } catch {}

  const token = req.cookies.get(SESSION_COOKIE_NAME)?.value || cookieStore?.get(SESSION_COOKIE_NAME)?.value;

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

  let user: any = null;
  try {
    user = await getCurrentUser();
  } catch {}

  if (user) {
    invalidateUserSessionCache(user.id);
    await AuditService.logMutation({
      actorId: user.id,
      action: "AUTH_LOGOUT",
      entity: "User",
      entityId: user.id,
      metadata: { source: "logout_route" },
      ipAddress: req.headers.get("x-forwarded-for") || "127.0.0.1",
      userAgent: req.headers.get("user-agent") || "Browser",
    }).catch(() => {});
  }

  // Clear session cookies
  if (cookieStore) {
    cookieStore.set(SESSION_COOKIE_NAME, "", {
      httpOnly: true,
      secure: process.env.NODE_ENV === "production",
      sameSite: "lax",
      path: "/",
      maxAge: 0,
      expires: new Date(0),
    });
  }

  return successResponse({ loggedOut: true });
}
