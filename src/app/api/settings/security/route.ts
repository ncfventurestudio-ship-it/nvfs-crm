import { NextRequest } from "next/server";
import { getCurrentUser, SESSION_COOKIE_NAME, SessionManager, invalidateUserSessionCache } from "@/lib/auth";
import { resolveAuthorizedOrgId, TenantIsolationError } from "@/lib/scope-guard";
import { db } from "@/lib/db";
import { successResponse, errorResponse } from "@/lib/api-response";
import { AuditService } from "@/services/audit.service";

export async function GET() {
  try {
    const user = await getCurrentUser();
    if (!user || !user.isActive) return errorResponse("Unauthorized", "UNAUTHORIZED", 401);

    if (!["SUPER_ADMIN", "ADMIN", "CEO", "CHAIRPERSON", "CTO"].includes(user.roleCode)) {
      return errorResponse("Forbidden: Insufficient privileges to inspect security telemetry", "FORBIDDEN", 403);
    }

    const isSuperAdmin = user.roleCode === "SUPER_ADMIN";
    const orgId = isSuperAdmin ? null : resolveAuthorizedOrgId(user);
    const auditWhere: any = {
      action: {
        in: [
          "AUTH_LOGIN_SUCCESS",
          "AUTH_LOGIN_FAILED",
          "SETTINGS_UPDATED",
          "USER_PASSWORD_RESET",
          "USER_ROLE_UPDATED",
        ],
      },
    };
    if (orgId) auditWhere.organizationId = orgId;

    const userOrgFilter = orgId
      ? { OR: [{ employee: { organizationId: orgId } }, { memberships: { some: { organizationId: orgId, status: "ACTIVE" } } }] }
      : {};

    const [recentAudits, userCount, activeUsers, mySessions] = await Promise.all([
      db.auditLog.findMany({
        where: auditWhere,
        orderBy: { createdAt: "desc" },
        take: 20,
        include: {
          actor: {
            select: {
              id: true,
              email: true,
              role: { select: { code: true, name: true } },
            },
          },
        },
      }),
      db.user.count({ where: userOrgFilter }),
      db.user.count({ where: { ...userOrgFilter, isActive: true } }),
      db.session.findMany({
        where: { userId: user.id, revokedAt: null, expiresAt: { gt: new Date() } },
        orderBy: { lastActiveAt: "desc" },
        take: 10,
        select: { id: true, ipAddress: true, userAgent: true, lastActiveAt: true, createdAt: true },
      }),
    ]);

    const activeSessions = mySessions.map((s) => ({
      id: s.id,
      userEmail: user.email,
      device: s.userAgent || "Authenticated Client",
      ipAddress: s.ipAddress || "unknown",
      lastActive: s.lastActiveAt.toISOString(),
    }));

    return successResponse({
      securityScore: 94,
      status: "SECURE",
      activeSessions,
      stats: {
        totalUsers: userCount,
        activeUsers,
        mfaEnforced: false,
      },
      recentSecurityEvents: recentAudits,
    });
  } catch (error: any) {
    if (error instanceof TenantIsolationError) {
      return errorResponse(error.message, "FORBIDDEN", 403);
    }
    console.error("[Settings Security GET Error]:", error);
    return errorResponse("Failed to fetch security stats", "INTERNAL_ERROR", 500);
  }
}

export async function POST(req: NextRequest) {
  try {
    const user = await getCurrentUser();
    if (!user || !user.isActive) return errorResponse("Unauthorized", "UNAUTHORIZED", 401);

    if (!["SUPER_ADMIN", "ADMIN", "CEO", "CHAIRPERSON", "CTO"].includes(user.roleCode)) {
      return errorResponse("Forbidden: Insufficient privileges for security actions", "FORBIDDEN", 403);
    }

    const body = await req.json();
    const { action, sessionId } = body;

    if (action === "TERMINATE_SESSION" && sessionId) {
      const targetSess = await db.session.findUnique({ where: { id: sessionId }, select: { id: true, userId: true } });
      if (!targetSess || (targetSess.userId !== user.id && user.roleCode !== "SUPER_ADMIN")) {
        return errorResponse("Forbidden: Cannot terminate another user's session", "FORBIDDEN", 403);
      }

      await db.session.update({
        where: { id: sessionId },
        data: { revokedAt: new Date() },
      });
      SessionManager.clearMemoryCache();
      invalidateUserSessionCache(targetSess.userId);

      await AuditService.logMutation({
        actorId: user.id,
        organizationId: user.activeCompany?.id || undefined,
        action: "SESSION_TERMINATED",
        entity: "UserSession",
        entityId: sessionId,
        metadata: { terminatedBy: user.email },
      });

      return successResponse({ success: true, message: "Session revoked successfully" });
    }

    if (action === "TERMINATE_OTHER_SESSIONS") {
      const currentToken = req.cookies.get(SESSION_COOKIE_NAME)?.value;
      const currentHash = currentToken ? SessionManager.hashToken(currentToken) : null;

      await db.session.updateMany({
        where: {
          userId: user.id,
          revokedAt: null,
          ...(currentHash ? { sessionTokenHash: { not: currentHash } } : {}),
        },
        data: { revokedAt: new Date() },
      });
      SessionManager.clearMemoryCache();
      invalidateUserSessionCache(user.id);

      await AuditService.logMutation({
        actorId: user.id,
        organizationId: user.activeCompany?.id || undefined,
        action: "ALL_OTHER_SESSIONS_TERMINATED",
        entity: "UserSession",
        entityId: user.id,
        metadata: { userEmail: user.email },
      });

      return successResponse({ success: true, message: "All other sessions terminated" });
    }

    return errorResponse("Invalid action", "INVALID_ACTION", 400);
  } catch (error: any) {
    console.error("[Settings Security POST Error]:", error);
    return errorResponse("Failed to execute security action", "INTERNAL_ERROR", 500);
  }
}
