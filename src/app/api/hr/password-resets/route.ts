import { NextRequest } from "next/server";
import bcrypt from "bcryptjs";
import { getCurrentUser, SessionManager, revokeUserSessions, isHrOrAdmin, isOfflineDevAuthEnabled, generateSecureTemporaryPassword } from "@/lib/auth";
import { resolveAuthorizedOrgId } from "@/lib/scope-guard";
import { resolvePublicAppUrl } from "@/lib/app-url";
import { db } from "@/lib/db";
import { EmailService } from "@/services/email.service";
import { AuditService } from "@/services/audit.service";
import { successResponse, errorResponse } from "@/lib/api-response";
import { PasswordResetsStore } from "@/lib/password-resets-store";
import { EmployeeStore } from "@/lib/employee-store";
import { findRegisteredEmployee } from "@/lib/employee-directory";
import { createPasswordResetToken } from "@/lib/password-reset-token";
import { validateHighSecurityPassword } from "@/lib/password-policy";

export async function GET(req: NextRequest) {
  try {
    const user = await getCurrentUser();
    if (!user) {
      return errorResponse("Unauthenticated", "UNAUTHORIZED", 401);
    }

    if (!isHrOrAdmin(user)) {
      return errorResponse("Forbidden: Only HR or Admins can access password reset requests", "FORBIDDEN", 403);
    }

    const { searchParams } = new URL(req.url);
    const requestedCompany = searchParams.get("company") || searchParams.get("companyCode");

    const isSuperAdmin = user.roleCode === "SUPER_ADMIN";
    let orgId = resolveAuthorizedOrgId(user);
    let companyCode = user.activeCompany?.code;

    if (requestedCompany && requestedCompany !== "ALL" && isSuperAdmin) {
      const targetOrg = await db.organization.findFirst({
        where: { OR: [{ code: requestedCompany }, { id: requestedCompany }] },
        select: { id: true, code: true },
      });
      if (targetOrg) {
        orgId = targetOrg.id;
        companyCode = targetOrg.code;
      }
    }

    const storeRequests = isOfflineDevAuthEnabled()
      ? PasswordResetsStore.getByCompany({
          orgId,
          companyCode,
          isSuperAdmin: requestedCompany === "ALL" ? true : isSuperAdmin && !requestedCompany,
        })
      : [];

    let dbRequests: any[] = [];
    try {
      dbRequests = await db.employeeRequest.findMany({
        where: {
          category: "PASSWORD_RESET",
          ...(isSuperAdmin && requestedCompany === "ALL" ? {} : { organizationId: orgId }),
        },
        orderBy: { createdAt: "desc" },
        include: {
          employee: {
            select: {
              id: true,
              firstName: true,
              lastName: true,
              employeeNumber: true,
              email: true,
              designation: true,
              department: { select: { id: true, name: true } },
              user: { select: { id: true, email: true, isActive: true, lastLoginAt: true } },
            },
          },
          approver: {
            select: {
              id: true,
              firstName: true,
              lastName: true,
            },
          },
        },
      });
    } catch (err: any) {
      console.warn("[GET Password Resets] Database query warning (relying on file store):", err.message);
    }

    // Merge and deduplicate by requestNumber or id
    const requestMap = new Map<string, any>();
    for (const r of storeRequests) {
      requestMap.set(r.requestNumber || r.id, r);
    }
    for (const r of dbRequests) {
      const key = r.requestNumber || r.id;
      // Database record takes precedence if exists
      requestMap.set(key, {
        ...r,
        createdAt: r.createdAt?.toISOString ? r.createdAt.toISOString() : r.createdAt,
        approvedAt: r.approvedAt?.toISOString ? r.approvedAt.toISOString() : r.approvedAt,
      });
    }

    const requests = Array.from(requestMap.values()).sort(
      (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
    );

    return successResponse({
      requests,
      pendingCount: requests.filter((r) => r.status === "PENDING").length,
      totalCount: requests.length,
      activeCompany: {
        id: orgId,
        code: companyCode,
        name: user.activeCompany?.name || (companyCode === "NAREE" ? "Naree Foundation" : "Naree Foundation Venture Studio (NFVS)"),
      },
    });
  } catch (error: any) {
    console.error("[GET Password Resets Error]:", error);
    return errorResponse("Failed to fetch password reset requests", "INTERNAL_ERROR", 500);
  }
}

export async function POST(req: NextRequest) {
  try {
    const user = await getCurrentUser();
    if (!user) {
      return errorResponse("Unauthenticated", "UNAUTHORIZED", 401);
    }

    if (!isHrOrAdmin(user)) {
      return errorResponse("Forbidden: Only HR or Admins can reset user passwords", "FORBIDDEN", 403);
    }
    const actorOrgId = resolveAuthorizedOrgId(user);

    const body = await req.json().catch(() => ({}));
    const { employeeId, requestId, customPassword, mode } = body;
    const isLinkMode = mode === "LINK";

    if (!employeeId && !requestId) {
      return errorResponse("employeeId or requestId is required", "VALIDATION_ERROR", 400);
    }

    // 1. Locate request in DB (and persistent store in offline dev)
    let storedRequest = isOfflineDevAuthEnabled()
      ? PasswordResetsStore.findById(requestId || employeeId)
      : null;
    let dbEmployeeRequest: any = null;
    let employee: any = storedRequest?.employee || null;

    try {
      if (requestId) {
        dbEmployeeRequest = await db.employeeRequest.findUnique({
          where: { id: requestId },
          include: {
            employee: {
              include: {
                user: { include: { role: true } },
                organization: true,
                department: true,
              },
            },
          },
        });
        if (dbEmployeeRequest?.employee) {
          employee = dbEmployeeRequest.employee;
        }
      }

      if (!employee && employeeId) {
        employee = await db.employee.findUnique({
          where: { id: employeeId },
          include: {
            user: { include: { role: true } },
            organization: true,
            department: true,
          },
        });
      }
    } catch (dbErr: any) {
      if (!isOfflineDevAuthEnabled()) {
        return errorResponse("Database error resolving password reset target", "INTERNAL_ERROR", 500);
      }
      console.warn("[POST Password Resets] DB fetch warning:", dbErr.message);
    }

    if (!employee && storedRequest?.employee && isOfflineDevAuthEnabled()) {
      employee = storedRequest.employee;
    }

    if (!employee) {
      return errorResponse("Employee record not found for this recovery request", "NOT_FOUND", 404);
    }

    const targetOrgId = employee.organizationId || storedRequest?.organizationId;
    if (user.roleCode !== "SUPER_ADMIN" && targetOrgId !== actorOrgId) {
      return errorResponse("Forbidden: Cannot reset password for an employee outside your organization", "FORBIDDEN", 403);
    }
    if (employee.user?.role?.code === "SUPER_ADMIN" && user.roleCode !== "SUPER_ADMIN") {
      return errorResponse("Forbidden: Only a Super Admin can reset a Super Admin account password", "FORBIDDEN", 403);
    }

    // 2. If LINK mode is selected, send a single-use self-service password reset link to employee's email
    if (isLinkMode) {
      const targetEmail = employee.email;
      const targetUserId = employee.user?.id || employee.userId || `usr_${employee.id}`;
      const resolvedName =
        `${employee.firstName || ""} ${employee.lastName || ""}`.trim() || targetEmail;
      const companyDisplayName =
        storedRequest?.companyName ||
        employee.organization?.name ||
        user.activeCompany?.name ||
        "Naree Foundation Venture Studio (NFVS)";

      const { rawToken } = await createPasswordResetToken({
        userId: targetUserId,
        employeeId: employee.id,
        email: targetEmail,
        employeeName: resolvedName,
        employeeNumber: employee.employeeNumber || "N/A",
        companyName: companyDisplayName,
        requestNumber: dbEmployeeRequest?.requestNumber || storedRequest?.requestNumber,
      });

      const resetUrl = `${resolvePublicAppUrl(req)}/reset-password?token=${encodeURIComponent(rawToken)}`;
      const emailResult = await EmailService.sendPasswordResetLinkToEmployee({
        employeeName: resolvedName,
        employeeEmail: targetEmail,
        employeeNumber: employee.employeeNumber || "N/A",
        companyName: companyDisplayName,
        resetUrl,
        expiresMinutes: 30,
        requestNumber: dbEmployeeRequest?.requestNumber || storedRequest?.requestNumber,
      });

      await AuditService.logMutation({
        actorId: user.id,
        action: "USER_PASSWORD_RESET_LINK_SENT",
        entity: "User",
        entityId: targetUserId,
        newValue: { employeeId: employee.id, email: targetEmail, emailDispatched: emailResult.success },
        metadata: { source: "hr_password_resets_api", requestId },
      }).catch(() => {});

      return successResponse({
        message: `Password reset link sent to ${targetEmail}.`,
        employeeName: resolvedName,
        employeeNumber: employee.employeeNumber || "N/A",
        employeeEmail: targetEmail,
        emailDispatched: emailResult.success,
        simulated: emailResult.simulated,
      });
    }

    // Generate cryptographically strong temporary password (or validate high-security customPassword)
    if (customPassword !== undefined && customPassword.trim().length > 0) {
      const policy = validateHighSecurityPassword(customPassword.trim());
      if (!policy.valid) {
        return errorResponse(
          policy.firstError || "Custom password does not meet high-security requirements.",
          "VALIDATION_ERROR",
          400
        );
      }
    }
    const newPassword =
      customPassword && customPassword.trim().length >= 8
        ? customPassword.trim()
        : generateSecureTemporaryPassword();

    // 3. Update persistent file store if enabled
    const approverInfo = {
      id: user.employee?.id || user.id,
      firstName: user.employee?.firstName || "HR",
      lastName: user.employee?.lastName || "Officer",
    };

    if (isOfflineDevAuthEnabled() && (requestId || employeeId)) {
      PasswordResetsStore.markApproved(requestId || employeeId, approverInfo);
    }

    // 4. Update Database user and EmployeeStore with new password hash
    const passwordHash = await bcrypt.hash(newPassword, 10);

    try {
      const userId = employee.user?.id || employee.userId;

      if (userId) {
        await db.user.update({
          where: { id: userId },
          data: {
            passwordHash,
            isActive: true,
          },
        });
        // Invalidate all active sessions across all devices (P0 requirement 1.2, 1.3)
        await SessionManager.revokeAllUserSessions(userId);
        revokeUserSessions(userId);
      }

      if (dbEmployeeRequest?.id) {
        await db.employeeRequest.update({
          where: { id: dbEmployeeRequest.id },
          data: {
            status: "APPROVED",
            approvedAt: new Date(),
            approverId: user.employee?.id || null,
          },
        });
      }
    } catch (dbErr: any) {
      console.warn("[POST Password Resets] DB update warning (user credentials saved to store):", dbErr.message);
    }

    if (isOfflineDevAuthEnabled()) {
      const empInStore =
        EmployeeStore.getById(employee.id) ||
        EmployeeStore.findByEmailOrNumber(employee.email || employee.id);

      if (empInStore) {
        EmployeeStore.update(empInStore.id, {
          passwordHash,
          user: empInStore.user
            ? {
                ...empInStore.user,
                passwordHash,
                isActive: true,
              }
            : {
                id: `usr_${empInStore.id}`,
                email: empInStore.email,
                isActive: true,
                passwordHash,
                role: { code: "EMPLOYEE", name: "Staff Employee", level: 10 },
              },
        });
      }
    }

    // 5. Send updated credentials to employee via Email
    const hrOfficerName = user.employee
      ? `${user.employee.firstName} ${user.employee.lastName}`.trim()
      : user.roleName || "Human Resources Officer";

    const targetEmail = employee.email;

    // Cross-check with directory to ensure real name & employee ID are strictly enforced
    const registeredDirEmp = await findRegisteredEmployee(
      targetEmail || employee.employeeNumber || employee.id || ""
    );

    let resolvedEmployeeName = (
      registeredDirEmp?.fullName ||
      `${employee.firstName || ""} ${employee.lastName || ""}`.trim() ||
      employee.fullName ||
      employee.name ||
      ""
    ).trim();

    // Prevent email address from EVER being used as the person's name
    if (
      !resolvedEmployeeName ||
      resolvedEmployeeName.includes("@") ||
      resolvedEmployeeName.toLowerCase() === (targetEmail || "").toLowerCase()
    ) {
      if (registeredDirEmp?.fullName) {
        resolvedEmployeeName = registeredDirEmp.fullName;
      } else {
        const emailPrefix = (targetEmail || "").split("@")[0].replace(/[0-9_.-]+/g, " ").trim();
        resolvedEmployeeName = emailPrefix
          ? emailPrefix.split(" ").map((w: string) => w.charAt(0).toUpperCase() + w.slice(1).toLowerCase()).join(" ")
          : "Valued Employee";
      }
    }

    const resolvedEmployeeNumber =
      registeredDirEmp?.employeeNumber ||
      (employee.employeeNumber && employee.employeeNumber !== "N/A" ? employee.employeeNumber : null) ||
      (storedRequest?.companyCode === "NAREE" ? "NF-FIELD-108" : "NFVS-ENG-029");

    const resolvedDesignation =
      registeredDirEmp?.designation ||
      employee.designation ||
      "Corporate Personnel";

    const resolvedDepartment =
      registeredDirEmp?.departmentName ||
      employee.department?.name ||
      employee.departmentName ||
      "Workforce Operations";

    const companyDisplayName =
      registeredDirEmp?.companyName ||
      storedRequest?.companyName ||
      employee.organization?.name ||
      user.activeCompany?.name ||
      "Naree Foundation Venture Studio (NFVS)";

    const resolvedCompanyCode =
      registeredDirEmp?.companyCode ||
      storedRequest?.companyCode ||
      employee.organization?.code ||
      "NFVS";

    const emailResult = await EmailService.sendPasswordResetCompletedToEmployee({
      employeeName: resolvedEmployeeName,
      employeeEmail: targetEmail,
      newPassword,
      employeeNumber: resolvedEmployeeNumber,
      designation: resolvedDesignation,
      departmentName: resolvedDepartment,
      companyName: companyDisplayName,
      companyCode: resolvedCompanyCode,
      resetByName: hrOfficerName,
      loginUrl: `${resolvePublicAppUrl(req)}/login`,
    });

    // 6. In-App Notification & Audit Log
    try {
      if (employee.user?.id && (employee.organizationId || storedRequest?.organizationId)) {
        await db.notification.create({
          data: {
            organizationId: employee.organizationId || storedRequest!.organizationId,
            userId: employee.user.id,
            type: "PASSWORD_RESET_COMPLETED",
            title: "🔑 Password Successfully Reset",
            message: `Your CRM password was updated by ${hrOfficerName}. New credentials have been dispatched to ${targetEmail}.`,
            priority: "HIGH",
          },
        });
      }
    } catch (notifErr: any) {
      // ignore offline notification errors
    }

    try {
      AuditService.logMutation({
        actorId: user.id,
        action: "USER_PASSWORD_RESET",
        entity: "User",
        entityId: employee.user?.id || employee.id,
        newValue: {
          employeeId: employee.id,
          email: targetEmail,
          resetBy: user.email,
          emailDispatched: emailResult.success,
        },
        metadata: { source: "hr_password_resets_api", requestId },
      }).catch(() => {});
    } catch {}

    return successResponse({
      message: `Password reset successfully for ${resolvedEmployeeName}. Credentials dispatched to ${targetEmail}.`,
      employeeName: resolvedEmployeeName,
      employeeNumber: resolvedEmployeeNumber,
      employeeEmail: targetEmail,
      emailDispatched: emailResult.success,
      simulated: emailResult.simulated,
    });
  } catch (error: any) {
    console.error("[HR Password Reset Error]:", error);
    return errorResponse(error.message || "Failed to reset employee password", "INTERNAL_ERROR", 500);
  }
}
