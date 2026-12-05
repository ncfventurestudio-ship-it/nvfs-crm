import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { EmailService } from "@/services/email.service";
import { AuditService } from "@/services/audit.service";
import { successResponse, errorResponse } from "@/lib/api-response";
import { PasswordResetsStore } from "@/lib/password-resets-store";
import { findRegisteredEmployee } from "@/lib/employee-directory";
import { RateLimiter } from "@/lib/rate-limiter";
import { resolvePublicAppUrl } from "@/lib/app-url";
import { createPasswordResetToken } from "@/lib/password-reset-token";

const GENERIC_SUCCESS_MESSAGE =
  "If an active employee account matching this identifier exists, a password reset link has been sent to the registered email address.";

export async function POST(req: NextRequest) {
  try {
    const body = await req.json().catch(() => ({}));
    const rawIdentifier = (body.identifier || body.email || body.employeeNumber || "").trim();
    const note = (body.note || body.reason || "").trim();

    if (!rawIdentifier) {
      return errorResponse("Please enter your Employee ID or corporate email address.", "VALIDATION_ERROR", 400);
    }

    const ip = RateLimiter.extractClientIp(req.headers);

    // Rate Limiting (P0 requirement 1.5 - DB-backed)
    const rateCheck = await RateLimiter.checkPasswordResetLimitAsync(ip, rawIdentifier);
    if (rateCheck.limited) {
      return new NextResponse(
        JSON.stringify({
          error: {
            code: "RATE_LIMIT_EXCEEDED",
            message: `Too many password reset requests. Please try again in ${rateCheck.retryAfterSeconds} seconds.`,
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

    // 1. Locate employee/user account (never leak existence in response)
    const employee = await findRegisteredEmployee(rawIdentifier);
    let dbUser: { id: string; email: string; isActive: boolean } | null = null;

    try {
      dbUser = await db.user.findFirst({
        where: employee
          ? {
              OR: [
                { email: employee.email.toLowerCase() },
                { employee: { id: employee.id } },
              ],
            }
          : { email: rawIdentifier.toLowerCase() },
        select: { id: true, email: true, isActive: true },
      });
    } catch {}

    if (!employee && !dbUser) {
      return successResponse({
        submitted: true,
        message: GENERIC_SUCCESS_MESSAGE,
      });
    }

    if (dbUser && !dbUser.isActive) {
      return successResponse({
        submitted: true,
        message: GENERIC_SUCCESS_MESSAGE,
      });
    }

    const companyName = employee?.companyName || "Naree Foundation & NFVS";
    const companyCode = employee?.companyCode || "NFVS-STUDIO";
    const orgId = employee?.organizationId || "org_nfvs_studio";
    const designatedHrEmail = employee?.designatedHrEmail || "hr@nfvs.in";
    const employeeName = employee?.fullName || dbUser?.email?.split("@")[0] || "Employee";
    const employeeNumber = employee?.employeeNumber || "N/A";
    const employeeEmail = (dbUser?.email || employee?.email || "").trim().toLowerCase();
    const designation = employee?.designation || "Staff Member";
    const departmentName = employee?.departmentName || "General";
    const targetUserId = dbUser?.id || `usr_${employee?.id || "user"}`;
    const targetEmployeeId = employee?.id || targetUserId;

    // 2. Record request in store / DB for audit & HR visibility
    const storedRequest = PasswordResetsStore.create({
      title: `Password Reset Request - ${employeeName} (${employeeNumber})`,
      description: note || `Self-service password reset link requested for ${companyName}.`,
      organizationId: orgId,
      companyCode,
      companyName,
      hrEmail: designatedHrEmail,
      employeeId: targetEmployeeId,
      employee: {
        id: targetEmployeeId,
        firstName: employee?.firstName || employeeName,
        lastName: employee?.lastName || "",
        employeeNumber,
        email: employeeEmail,
        designation,
        department: { id: `dept_${companyCode.toLowerCase()}`, name: departmentName },
        user: {
          id: targetUserId,
          email: employeeEmail,
          isActive: true,
          lastLoginAt: null,
        },
      },
      metadata: JSON.stringify({
        note,
        company: companyName,
        companyCode,
        mode: "SELF_SERVICE_LINK",
        requestedAt: new Date().toISOString(),
      }),
    });

    const requestNumber = storedRequest.requestNumber;

    if (employee?.id) {
      try {
        await db.employeeRequest.create({
          data: {
            organizationId: orgId,
            requestNumber,
            category: "PASSWORD_RESET",
            title: `Password Reset Link - ${employeeName} (${employeeNumber})`,
            description: `Self-service password reset link sent to ${employeeEmail}. Note: ${note || "Forgot password via login portal."}`,
            status: "PENDING",
            employeeId: employee.id,
            metadata: JSON.stringify({
              type: "PASSWORD_RESET",
              mode: "SELF_SERVICE_LINK",
              employeeId: employee.id,
              employeeEmail,
              employeeName,
              employeeNumber,
              companyName,
              companyCode,
              note,
              requestedAt: new Date().toISOString(),
            }),
          },
        });
      } catch (dbErr: any) {
        console.warn("[Forgot Password] Could not write to db.employeeRequest:", dbErr.message);
      }
    }

    // 3. Generate single-use, 30-minute cryptographic reset token & send link directly to user's email
    const appUrl = resolvePublicAppUrl(req);
    const { rawToken } = await createPasswordResetToken({
      userId: targetUserId,
      employeeId: targetEmployeeId,
      email: employeeEmail,
      employeeName,
      employeeNumber,
      companyName,
      requestNumber,
    });

    const resetUrl = `${appUrl}/reset-password?token=${encodeURIComponent(rawToken)}`;

    let emailDispatched = false;
    if (employeeEmail) {
      const emailResult = await EmailService.sendPasswordResetLinkToEmployee({
        employeeName,
        employeeEmail,
        employeeNumber,
        companyName,
        resetUrl,
        expiresMinutes: 30,
        requestNumber,
      }).catch(() => ({ success: false }));
      emailDispatched = Boolean(emailResult?.success);
    }

    // 4. Audit Logging
    try {
      AuditService.logMutation({
        actorId: targetUserId,
        organizationId: orgId,
        action: "PASSWORD_RESET_LINK_REQUESTED",
        entity: "User",
        entityId: targetUserId,
        newValue: {
          identifier: rawIdentifier,
          company: companyName,
          requestNumber,
          emailDispatched,
        },
      }).catch(() => {});
    } catch {}

    return successResponse({
      submitted: true,
      message: GENERIC_SUCCESS_MESSAGE,
    });
  } catch (error: any) {
    console.error("[Forgot Password API Error]:", error);
    return errorResponse(error.message || "Failed to process password recovery request", "INTERNAL_ERROR", 500);
  }
}
