import { NextRequest } from "next/server";
import { cookies } from "next/headers";
import { getCurrentUser, invalidateUserSessionCache, ACTIVE_COMPANY_COOKIE_NAME, SESSION_COOKIE_NAME, SessionManager } from "@/lib/auth";
import { invalidateOverviewDashboardCache } from "@/services/overview-dashboard.service";
import { invalidateCeoDashboardCache } from "@/services/ceo-dashboard.service";
import { AuditService } from "@/services/audit.service";
import { errorResponse, successResponse } from "@/lib/api-response";
import { db, DbTarget, isDbCircuitOpen, isNareeMysqlConfigured, recordDbFailure, resolveDbTargetForOrganization, runWithDbTarget } from "@/lib/db";
import { ACTIVE_DB_COOKIE_NAME, decodeOpaqueToken, signDbTargetCookie } from "@/lib/edge-session";

export async function POST(req: NextRequest) {
  try {
    const user = await getCurrentUser();
    if (!user) {
      return errorResponse("Unauthenticated session", "UNAUTHORIZED", 401);
    }

    const body = await req.json();
    const { companyId } = body;

    if (!companyId || typeof companyId !== "string") {
      return errorResponse("Missing or invalid companyId", "INVALID_INPUT", 400);
    }

    const isSuperAdmin = user.roleCode === "SUPER_ADMIN" || user.roleLevel >= 100;

    // Verify company exists across configured databases (preferring dedicated NAREE DB for Naree Foundation)
    let targetCompany: any = null;
    let targetDb: DbTarget = "nfvs";
    if (!isDbCircuitOpen()) {
      try {
        if (isNareeMysqlConfigured()) {
          const nareeMatch = await runWithDbTarget("naree", () =>
            db.organization.findUnique({ where: { id: companyId } })
          ).catch(() => null);
          if (nareeMatch) {
            targetCompany = nareeMatch;
            targetDb = "naree";
          }
        }
        if (!targetCompany) {
          targetCompany = await runWithDbTarget("nfvs", () =>
            db.organization.findUnique({ where: { id: companyId } })
          );
          if (targetCompany) {
            targetDb = resolveDbTargetForOrganization(targetCompany);
          }
        }
      } catch (dbErr: any) {
        recordDbFailure(dbErr);
      }
    }

    if (!targetCompany || targetCompany.status === "ARCHIVED") {
      return errorResponse("Target company not found or inactive", "NOT_FOUND", 404);
    }

    // Check membership authorization
    if (!isSuperAdmin) {
      const isMember = user.memberships.some((m) => m.companyId === targetCompany.id);
      if (!isMember) {
        return errorResponse(
          "Unauthorized: You are not an assigned member of this company",
          "FORBIDDEN",
          403
        );
      }
    }

    // Invalidate session cache and telemetry caches
    invalidateUserSessionCache(user.id);
    invalidateOverviewDashboardCache();
    invalidateCeoDashboardCache();

    // Sync active company onto persisted server session
    const sessionToken = req.cookies.get(SESSION_COOKIE_NAME)?.value;
    if (sessionToken) {
      await SessionManager.updateActiveCompany(sessionToken, targetCompany.id).catch(() => {});
    }

    // Audit log company switch event in the target company's database
    const ip = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "127.0.0.1";
    await runWithDbTarget(targetDb, () =>
      AuditService.logMutation({
        actorId: user.id,
        action: "COMPANY_SWITCH",
        entity: "Organization",
        entityId: targetCompany.id,
        organizationId: targetCompany.id,
        newValue: {
          companyId: targetCompany.id,
          companyName: targetCompany.name,
          companyCode: targetCompany.code,
          targetDb,
        },
        metadata: {
          previousCompanyId: user.activeCompany?.id,
          userRole: user.roleCode,
        },
        ipAddress: ip,
        userAgent: req.headers.get("user-agent") || "Browser",
      })
    ).catch(() => {});

    const decodedSession = sessionToken ? decodeOpaqueToken(sessionToken) : null;
    const signedDbCookie = decodedSession
      ? signDbTargetCookie(targetDb, decodedSession.sessionId)
      : null;

    const response = successResponse({
      activeCompanyId: targetCompany.id,
      companyName: targetCompany.name,
      companyCode: targetCompany.code,
      primaryColor: targetCompany.primaryColor,
      secondaryColor: targetCompany.secondaryColor,
      targetDb,
      message: `Switched context to ${targetCompany.name}`,
    });

    const cookieOpts = {
      httpOnly: true,
      secure: process.env.NODE_ENV === "production",
      sameSite: "lax" as const,
      maxAge: 7 * 24 * 60 * 60,
      path: "/",
    };
    response.cookies.set(ACTIVE_COMPANY_COOKIE_NAME, targetCompany.id, cookieOpts);
    if (signedDbCookie) {
      response.cookies.set(ACTIVE_DB_COOKIE_NAME, signedDbCookie, cookieOpts);
    }

    try {
      const cookieStore = await cookies();
      cookieStore.set(ACTIVE_COMPANY_COOKIE_NAME, targetCompany.id, cookieOpts);
      if (signedDbCookie) {
        cookieStore.set(ACTIVE_DB_COOKIE_NAME, signedDbCookie, cookieOpts);
      }
    } catch {}

    return response;
  } catch (error) {
    console.error("[Switch Company API Error]:", error);
    return errorResponse("Failed to switch company context", "INTERNAL_ERROR", 500);
  }
}
