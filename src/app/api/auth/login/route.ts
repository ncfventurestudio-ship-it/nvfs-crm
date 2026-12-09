import { NextRequest, NextResponse } from "next/server";
import { cookies } from "next/headers";
import { AuthService } from "@/services/auth.service";
import { AuditService } from "@/services/audit.service";
import { errorResponse, successResponse } from "@/lib/api-response";
import { loginSchema } from "@/validations/auth.schema";
import { SESSION_COOKIE_NAME, invalidateUserSessionCache, SessionManager } from "@/lib/auth";
import { ACTIVE_DB_COOKIE_NAME, decodeOpaqueToken, signDbTargetCookie } from "@/lib/edge-session";
import { DbTarget, runWithDbTarget } from "@/lib/db";
import { RateLimiter } from "@/lib/rate-limiter";

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();

    const parseResult = loginSchema.safeParse(body);
    if (!parseResult.success) {
      return errorResponse(
        parseResult.error.issues[0].message,
        "VALIDATION_ERROR",
        400
      );
    }

    const { email, password } = parseResult.data;
    const ip = RateLimiter.extractClientIp(req.headers);

    // Rate Limiting & Account Protection (P0 requirement 1.5 - DB-backed)
    const rateCheck = await RateLimiter.checkLoginRateLimitAsync(ip, email);
    if (rateCheck.limited) {
      await AuditService.logMutation({
        actorId: null,
        action: "AUTH_RATE_LIMIT_EXCEEDED",
        entity: "User",
        entityId: email,
        metadata: { actor: "system", ip, retryAfter: rateCheck.retryAfterSeconds },
        ipAddress: ip,
        userAgent: req.headers.get("user-agent") || "Browser",
      }).catch(() => {});

      return new NextResponse(
        JSON.stringify({
          error: {
            code: "RATE_LIMIT_EXCEEDED",
            message: `Too many failed login attempts. Please try again in ${rateCheck.retryAfterSeconds} seconds.`,
          },
        }),
        {
          status: 429,
          headers: {
            "Content-Type": "application/json",
            "Retry-After": String(rateCheck.retryAfterSeconds || 60),
          },
        }
      );
    }

    const user = await AuthService.verifyCredentials(email, password);
    if (!user) {
      await RateLimiter.recordFailedLoginAsync(ip, email);
      await AuditService.logMutation({
        actorId: null,
        action: "AUTH_LOGIN_FAILED",
        entity: "User",
        entityId: email,
        metadata: { actor: "system", ip, reason: "invalid_credentials" },
        ipAddress: ip,
        userAgent: req.headers.get("user-agent") || "Browser",
      }).catch(() => {});

      return errorResponse(
        "Invalid corporate email or password",
        "INVALID_CREDENTIALS",
        401
      );
    }

    await RateLimiter.recordSuccessfulLoginAsync(email);

    // Revoke any pre-existing session cookie to prevent session fixation
    const existingToken = req.cookies.get(SESSION_COOKIE_NAME)?.value;
    if (existingToken && existingToken.startsWith("sess_")) {
      await SessionManager.revokeSession(existingToken).catch(() => {});
    }

    // Explicitly set active company & database context cookies to guarantee immediate tenant isolation
    const companyId = user.activeCompany?.id || user.employee?.organizationId;
    const homeDb: DbTarget = user.homeDb === "naree" ? "naree" : "nfvs";

    // Generate server-managed opaque session token (persisted in user's home DB)
    const token = await SessionManager.createSession({
      userId: user.id,
      activeCompanyId: companyId,
      homeDb,
      ipAddress: ip,
      userAgent: req.headers.get("user-agent") || "Browser",
    });

    const decodedToken = decodeOpaqueToken(token);
    const signedDbCookie = decodedToken
      ? signDbTargetCookie(homeDb, decodedToken.sessionId)
      : null;

    invalidateUserSessionCache(user.id);

    // Audit log (non-blocking, stored in user's home DB)
    runWithDbTarget(homeDb, () =>
      AuditService.logMutation({
        actorId: user.id,
        organizationId: companyId || undefined,
        action: "AUTH_LOGIN_SUCCESS",
        entity: "User",
        entityId: user.id,
        newValue: { email: user.email, role: user.roleCode, companyId, db: homeDb },
        metadata: { source: "login_route" },
        ipAddress: ip,
        userAgent: req.headers.get("user-agent") || "Browser",
      })
    ).catch(() => {});

    const designation = (user.employee?.designation || "").trim().toLowerCase();
    const isAccountant =
      designation.includes("accountant") ||
      designation.includes("accounts") ||
      (user.roleCode as string) === "ACCOUNTANT";

    const requiresOnboarding =
      user.roleCode !== "SUPER_ADMIN" &&
      Boolean(user.employee?.onboardingStatus && user.employee.onboardingStatus !== "COMPLETED");

    const targetDashboard =
      requiresOnboarding
        ? "/app/profile"
        : isAccountant
        ? "/app/accounts"
        : user.roleCode === "SUPER_ADMIN"
          ? "/app/super-admin"
          : user.roleCode === "ADMIN"
            ? "/app/dashboard/admin"
            : user.roleCode === "CEO" || user.roleCode === "CHAIRPERSON"
              ? "/app/dashboard/ceo"
              : user.roleCode === "CFO"
                ? "/app/dashboard/cfo"
                : user.roleCode === "COO"
                  ? "/app/dashboard/coo"
                  : user.roleCode === "CTO" || user.roleCode === "CIO"
                    ? "/app/dashboard/cto"
                    : user.roleCode === "CMO"
                      ? "/app/dashboard/cmo"
                      : user.roleCode === "HR"
                        ? "/app/dashboard/hr"
                        : "/app/overview";
    const response = successResponse({ ...user, targetDashboard });

    // Set HTTP-only session cookie directly on response object
    response.cookies.set(SESSION_COOKIE_NAME, token, {
      httpOnly: true,
      secure: process.env.NODE_ENV === "production",
      sameSite: "lax",
      maxAge: 7 * 24 * 60 * 60, // 7 days
      path: "/",
    });

    if (companyId) {
      response.cookies.set("nfvs_active_company", companyId, {
        httpOnly: true,
        secure: process.env.NODE_ENV === "production",
        sameSite: "lax",
        maxAge: 7 * 24 * 60 * 60,
        path: "/",
      });
    }

    if (signedDbCookie) {
      response.cookies.set(ACTIVE_DB_COOKIE_NAME, signedDbCookie, {
        httpOnly: true,
        secure: process.env.NODE_ENV === "production",
        sameSite: "lax",
        maxAge: 7 * 24 * 60 * 60,
        path: "/",
      });
    }

    // Also sync to next/headers cookieStore if available
    try {
      const cookieStore = await cookies();
      cookieStore.set(SESSION_COOKIE_NAME, token, {
        httpOnly: true,
        secure: process.env.NODE_ENV === "production",
        sameSite: "lax",
        maxAge: 7 * 24 * 60 * 60,
        path: "/",
      });

      if (companyId) {
        cookieStore.set("nfvs_active_company", companyId, {
          httpOnly: true,
          secure: process.env.NODE_ENV === "production",
          sameSite: "lax",
          maxAge: 7 * 24 * 60 * 60,
          path: "/",
        });
      }

      if (signedDbCookie) {
        cookieStore.set(ACTIVE_DB_COOKIE_NAME, signedDbCookie, {
          httpOnly: true,
          secure: process.env.NODE_ENV === "production",
          sameSite: "lax",
          maxAge: 7 * 24 * 60 * 60,
          path: "/",
        });
      }
    } catch {}

    return response;
  } catch (error: any) {
    console.error("[Login API Error]:", error);

    // Fail closed with 503 Service Unavailable when the database is offline/unreachable
    if (error?.code === "DATABASE_UNAVAILABLE") {
      return errorResponse(
        "Authentication service temporarily unavailable",
        "SERVICE_UNAVAILABLE",
        503
      );
    }

    return errorResponse(
      "Authentication failed due to server error",
      "INTERNAL_ERROR",
      500
    );
  }
}
