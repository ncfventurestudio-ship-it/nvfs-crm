import { NextRequest } from "next/server";
import { getCurrentUser, generateSecureTemporaryPassword, invalidateUserSessionCache, revokeUserSessions, SessionManager } from "@/lib/auth";
import { resolveAuthorizedOrgId, TenantIsolationError } from "@/lib/scope-guard";
import { db } from "@/lib/db";
import { successResponse, errorResponse } from "@/lib/api-response";
import { AuditService } from "@/services/audit.service";
import bcrypt from "bcryptjs";

function sanitizeUser(userObj: any) {
  if (!userObj) return userObj;
  const { passwordHash, ...rest } = userObj;
  return rest;
}

function getTargetUserOrgIds(targetUser: any): string[] {
  const ids: string[] = [];
  if (targetUser?.employee?.organizationId) ids.push(targetUser.employee.organizationId);
  if (Array.isArray(targetUser?.memberships)) {
    for (const m of targetUser.memberships) {
      if (m?.organizationId && m.status === "ACTIVE") ids.push(m.organizationId);
    }
  }
  return ids;
}

export async function GET() {
  try {
    const user = await getCurrentUser();
    if (!user || !user.isActive) return errorResponse("Unauthorized", "UNAUTHORIZED", 401);

    const isAuthorized = ["SUPER_ADMIN", "ADMIN", "CEO", "CHAIRPERSON", "HR"].includes(user.roleCode);
    if (!isAuthorized) {
      return errorResponse("Forbidden: Insufficient privileges to view user directory", "FORBIDDEN", 403);
    }

    const isSuperAdmin = user.roleCode === "SUPER_ADMIN";
    const orgId = isSuperAdmin ? null : resolveAuthorizedOrgId(user);

    const userWhere = orgId
      ? {
          OR: [
            { employee: { organizationId: orgId } },
            { memberships: { some: { organizationId: orgId, status: "ACTIVE" } } },
          ],
        }
      : {};

    const [users, roles, departments] = await Promise.all([
      db.user.findMany({
        where: userWhere,
        include: {
          role: true,
          employee: {
            include: {
              department: true,
              manager: true,
            },
          },
        },
        orderBy: { createdAt: "desc" },
      }),
      db.role.findMany({ orderBy: { level: "desc" } }),
      db.department.findMany({
        where: orgId ? { organizationId: orgId } : {},
        orderBy: { name: "asc" },
      }),
    ]);

    return successResponse({ users: users.map(sanitizeUser), roles, departments });
  } catch (error: any) {
    if (error instanceof TenantIsolationError) {
      return errorResponse(error.message, "FORBIDDEN", 403);
    }
    console.error("[Settings Users GET Error]:", error);
    return errorResponse("Failed to fetch users", "INTERNAL_ERROR", 500);
  }
}

export async function POST(req: NextRequest) {
  try {
    const actor = await getCurrentUser();
    if (!actor || !actor.isActive) return errorResponse("Unauthorized", "UNAUTHORIZED", 401);

    const isAuthorized = ["SUPER_ADMIN", "ADMIN", "CEO", "CHAIRPERSON"].includes(actor.roleCode);
    if (!isAuthorized) {
      return errorResponse("Forbidden: Insufficient privileges for user administration", "FORBIDDEN", 403);
    }

    const isSuperAdmin = actor.roleCode === "SUPER_ADMIN";
    const actorOrgId = isSuperAdmin ? (actor.activeCompany?.id || null) : resolveAuthorizedOrgId(actor);

    const body = await req.json();
    const { action, userId, roleId, departmentId, isActive, newPassword, email, firstName, lastName } = body;

    if (action === "TOGGLE_STATUS" && userId) {
      const targetUser = await db.user.findUnique({
        where: { id: userId },
        include: { role: true, employee: { select: { organizationId: true } }, memberships: true },
      });
      if (!targetUser) return errorResponse("User not found", "NOT_FOUND", 404);

      if (!isSuperAdmin) {
        if (targetUser.role?.code === "SUPER_ADMIN") {
          return errorResponse("Forbidden: Only Super Administrators can modify Super Administrator accounts", "FORBIDDEN", 403);
        }
        const targetOrgs = getTargetUserOrgIds(targetUser);
        if (!actorOrgId || !targetOrgs.includes(actorOrgId)) {
          return errorResponse("Forbidden: Target user belongs to another organization", "FORBIDDEN", 403);
        }
      }

      const updated = await db.user.update({
        where: { id: userId },
        data: { isActive: typeof isActive === "boolean" ? isActive : !targetUser.isActive },
      });

      if (!updated.isActive) {
        revokeUserSessions(userId);
        invalidateUserSessionCache(userId);
        await SessionManager.revokeAllUserSessions(userId).catch(() => {});
      }

      await AuditService.logMutation({
        actorId: actor.id,
        organizationId: actorOrgId || targetUser.employee?.organizationId || undefined,
        action: "USER_STATUS_UPDATED",
        entity: "User",
        entityId: userId,
        previousValue: { isActive: targetUser.isActive },
        newValue: { isActive: updated.isActive },
      });

      return successResponse(sanitizeUser(updated));
    }

    if (action === "UPDATE_ROLE" && userId && roleId) {
      const targetUser = await db.user.findUnique({
        where: { id: userId },
        include: { role: true, employee: { select: { organizationId: true } }, memberships: true },
      });
      if (!targetUser) return errorResponse("User not found", "NOT_FOUND", 404);

      if (!isSuperAdmin) {
        const targetOrgs = getTargetUserOrgIds(targetUser);
        if (targetOrgs.length > 0 && (!actorOrgId || !targetOrgs.includes(actorOrgId))) {
          return errorResponse("Forbidden: Target user belongs to another organization", "FORBIDDEN", 403);
        }
      }

      const targetRole = await db.role.findUnique({ where: { id: roleId } });
      if (!targetRole) return errorResponse("Role not found", "NOT_FOUND", 404);

      // Prevent privilege escalation: Only Super Admin can assign Super Admin role
      if (targetRole.code === "SUPER_ADMIN" && !isSuperAdmin) {
        return errorResponse("Forbidden: Only Super Administrators can assign the Super Administrator role", "FORBIDDEN", 403);
      }

      // Non-Super Admin cannot modify Super Admin accounts
      if (targetUser.role?.code === "SUPER_ADMIN" && !isSuperAdmin) {
        return errorResponse("Forbidden: Only Super Administrators can modify Super Administrator accounts", "FORBIDDEN", 403);
      }

      const updated = await db.user.update({
        where: { id: userId },
        data: { roleId },
        include: { role: true },
      });

      // Invalidate active sessions immediately upon role change
      revokeUserSessions(userId);
      invalidateUserSessionCache(userId);
      await SessionManager.revokeAllUserSessions(userId).catch(() => {});

      await AuditService.logMutation({
        actorId: actor.id,
        organizationId: actorOrgId || targetUser.employee?.organizationId || undefined,
        action: "USER_ROLE_UPDATED",
        entity: "User",
        entityId: userId,
        previousValue: { role: targetUser.role.code },
        newValue: { role: updated.role.code },
      });

      return successResponse(sanitizeUser(updated));
    }

    if (action === "RESET_PASSWORD" && userId && typeof newPassword === "string") {
      if (newPassword.length < 8) {
        return errorResponse("New password must be at least 8 characters long", "VALIDATION_ERROR", 400);
      }
      const targetUser = await db.user.findUnique({
        where: { id: userId },
        include: { role: true, employee: { select: { organizationId: true } }, memberships: true },
      });
      if (!targetUser) return errorResponse("User not found", "NOT_FOUND", 404);

      if (!isSuperAdmin) {
        if (targetUser.role?.code === "SUPER_ADMIN") {
          return errorResponse("Forbidden: Only Super Administrators can reset Super Administrator passwords", "FORBIDDEN", 403);
        }
        const targetOrgs = getTargetUserOrgIds(targetUser);
        if (!actorOrgId || !targetOrgs.includes(actorOrgId)) {
          return errorResponse("Forbidden: Target user belongs to another organization", "FORBIDDEN", 403);
        }
      }

      const hashedPassword = await bcrypt.hash(newPassword, 12);
      await db.user.update({
        where: { id: userId },
        data: { passwordHash: hashedPassword },
      });

      // Immediately revoke active sessions after password reset
      revokeUserSessions(userId);
      invalidateUserSessionCache(userId);
      await SessionManager.revokeAllUserSessions(userId).catch(() => {});

      await AuditService.logMutation({
        actorId: actor.id,
        organizationId: actorOrgId || targetUser.employee?.organizationId || undefined,
        action: "USER_PASSWORD_RESET",
        entity: "User",
        entityId: userId,
      });

      return successResponse({ success: true, message: "Password reset successfully" });
    }

    if (action === "CREATE_USER" && email && firstName && lastName && roleId) {
      const targetOrgId = actorOrgId || (await db.organization.findFirst({ where: { status: { not: "ARCHIVED" } } }))?.id;
      const org = targetOrgId ? await db.organization.findUnique({ where: { id: targetOrgId } }) : null;
      if (!org) return errorResponse("No organization configured", "INTERNAL_ERROR", 500);

      const targetRole = await db.role.findUnique({ where: { id: roleId } });
      if (!targetRole) return errorResponse("Role not found", "NOT_FOUND", 404);
      if (targetRole.code === "SUPER_ADMIN" && !isSuperAdmin) {
        return errorResponse("Forbidden: Only Super Administrators can create Super Administrator accounts", "FORBIDDEN", 403);
      }

      if (departmentId) {
        const dept = await db.department.findFirst({ where: { id: departmentId, organizationId: org.id }, select: { id: true } });
        if (!dept) return errorResponse("Invalid department for organization", "FORBIDDEN", 403);
      }

      const cleanEmail = String(email).trim().toLowerCase();
      const existing = await db.user.findUnique({ where: { email: cleanEmail } });
      if (existing) return errorResponse("User with this email already exists", "DUPLICATE", 400);

      const defaultPassword = newPassword || generateSecureTemporaryPassword();
      const hashedPassword = await bcrypt.hash(defaultPassword, 12);

      const count = await db.employee.count({ where: { organizationId: org.id } });
      const isVS = (org.code || "").toUpperCase() === "NFVS" || (org.name || "").toLowerCase().includes("venture studio");
      const orgPrefix = isVS ? "NFVS" : "NF";
      const year = new Date().getFullYear();
      const employeeNumber = `${orgPrefix}-${year}-01-${String(count + 1).padStart(4, "0")}`;

      const newUser = await db.user.create({
        data: {
          email: cleanEmail,
          passwordHash: hashedPassword,
          roleId,
          isActive: true,
          memberships: {
            create: {
              organizationId: org.id,
              roleId,
              status: "ACTIVE",
              isPrimary: true,
            },
          },
          employee: {
            create: {
              organizationId: org.id,
              employeeNumber,
              firstName: String(firstName).trim(),
              lastName: String(lastName).trim(),
              email: cleanEmail,
              designation: "Enterprise Specialist",
              departmentId: departmentId || null,
              hireDate: new Date(),
            },
          },
        },
        include: { employee: true, role: true },
      });

      await AuditService.logMutation({
        actorId: actor.id,
        organizationId: org.id,
        action: "USER_CREATED",
        entity: "User",
        entityId: newUser.id,
        newValue: { email: cleanEmail, role: newUser.role.code, employeeNumber },
      });

      return successResponse(sanitizeUser(newUser), 201);
    }

    return errorResponse("Invalid action parameter", "INVALID_ACTION", 400);
  } catch (error: any) {
    if (error instanceof TenantIsolationError) {
      return errorResponse(error.message, "FORBIDDEN", 403);
    }
    console.error("[Settings Users POST Error]:", error);
    return errorResponse("Failed to process user action", "INTERNAL_ERROR", 500);
  }
}
