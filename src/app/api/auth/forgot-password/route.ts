import { NextRequest, NextResponse } from "next/server";
import {
  db,
  DbTarget,
  isNareeMysqlConfigured,
  resolveDbTargetForOrganization,
  runWithDbTarget,
} from "@/lib/db";
import { isOfflineDevAuthEnabled } from "@/lib/auth";
import { EmailService } from "@/services/email.service";
import { AuditService } from "@/services/audit.service";
import { successResponse, errorResponse } from "@/lib/api-response";
import { EmployeeStore } from "@/lib/employee-store";
import { RateLimiter } from "@/lib/rate-limiter";
import { resolvePublicAppUrl } from "@/lib/app-url";
import { createPasswordResetToken } from "@/lib/password-reset-token";

const GENERIC_SUCCESS_MESSAGE =
  "If an active employee account matching this identifier exists, a password reset link has been sent to the registered email address.";

export async function POST(req: NextRequest) {
  try {
    const body = await req.json().catch(() => ({}));
    const rawEmail = String(body.email || body.identifier || "").trim().toLowerCase();

    if (!rawEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(rawEmail)) {
      return errorResponse(
        "Please enter a valid registered employee email address.",
        "VALIDATION_ERROR",
        400
      );
    }

    const ip = RateLimiter.extractClientIp(req.headers);

    // Rate Limiting (P0 requirement 1.5 - DB-backed)
    const rateCheck = await RateLimiter.checkPasswordResetLimitAsync(ip, rawEmail);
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

    // 1. Verify the entered email is present in the CRM on a valid, non-terminated employee record
    let matchedEmployee: {
      id: string;
      firstName: string;
      lastName: string;
      email: string;
      employeeNumber: string;
      employmentStatus: string;
      organizationId: string;
      companyName: string;
      userId: string;
      userIsActive: boolean;
    } | null = null;

    try {
      const findEmployeeInDb = async (target: DbTarget) =>
        runWithDbTarget(target, async () => {
          const emp = await db.employee.findFirst({
            where: { email: rawEmail },
            include: {
              organization: { select: { id: true, name: true, code: true } },
              user: { select: { id: true, email: true, isActive: true } },
            },
          });
          if (!emp || !emp.firstName?.trim() || !emp.lastName?.trim()) return null;
          const linkedUser =
            emp.user ||
            (await db.user.findUnique({
              where: { email: rawEmail },
              select: { id: true, email: true, isActive: true },
            }));
          return linkedUser ? { emp, linkedUser } : null;
        });

      let found = await findEmployeeInDb("nfvs");
      if (isNareeMysqlConfigured()) {
        const belongsToNaree =
          found && resolveDbTargetForOrganization(found.emp.organization) === "naree";
        if (!found || belongsToNaree) {
          const nareeFound = await findEmployeeInDb("naree").catch(() => null);
          if (nareeFound) found = nareeFound;
        }
      }

      if (found) {
        const { emp: dbEmp, linkedUser } = found;
        matchedEmployee = {
          id: dbEmp.id,
          firstName: dbEmp.firstName.trim(),
          lastName: dbEmp.lastName.trim(),
          email: dbEmp.email.trim().toLowerCase(),
          employeeNumber: dbEmp.employeeNumber,
          employmentStatus: dbEmp.employmentStatus,
          organizationId: dbEmp.organizationId,
          companyName: dbEmp.organization?.name || "Naree Foundation & NFVS",
          userId: linkedUser.id,
          userIsActive: linkedUser.isActive,
        };
      }
    } catch (dbErr: unknown) {
      console.warn(
        "[Forgot Password] DB employee verification error:",
        dbErr instanceof Error ? dbErr.message : dbErr
      );
    }

    if (!matchedEmployee && isOfflineDevAuthEnabled()) {
      const stored = EmployeeStore.findByEmailOrNumber(rawEmail);
      if (stored && stored.firstName?.trim() && stored.lastName?.trim()) {
        matchedEmployee = {
          id: stored.id,
          firstName: stored.firstName.trim(),
          lastName: stored.lastName.trim(),
          email: stored.email.trim().toLowerCase(),
          employeeNumber: stored.employeeNumber,
          employmentStatus: stored.employmentStatus || "ACTIVE",
          organizationId: stored.organizationId,
          companyName: stored.organization?.name || "Naree Foundation & NFVS",
          userId: stored.user?.id || `usr_${stored.id}`,
          userIsActive: stored.user?.isActive ?? true,
        };
      }
    }

    // Do not send any email if email is not on a valid, active CRM employee record (and avoid enumeration)
    if (
      !matchedEmployee ||
      !matchedEmployee.userIsActive ||
      matchedEmployee.employmentStatus === "TERMINATED"
    ) {
      return successResponse({
        submitted: true,
        message: GENERIC_SUCCESS_MESSAGE,
      });
    }

    const employeeName = `${matchedEmployee.firstName} ${matchedEmployee.lastName}`.trim();

    // 2. Generate single-use, 30-minute cryptographic reset token & send link directly to the employee's email
    const appUrl = resolvePublicAppUrl(req);
    const { rawToken } = await createPasswordResetToken({
      userId: matchedEmployee.userId,
      employeeId: matchedEmployee.id,
      email: matchedEmployee.email,
      employeeName,
      employeeNumber: matchedEmployee.employeeNumber,
      companyName: matchedEmployee.companyName,
    });

    const resetUrl = `${appUrl}/reset-password?token=${encodeURIComponent(rawToken)}`;

    const emailResult = await EmailService.sendPasswordResetLinkToEmployee({
      employeeName,
      employeeEmail: matchedEmployee.email,
      employeeNumber: matchedEmployee.employeeNumber,
      companyName: matchedEmployee.companyName,
      resetUrl,
      expiresMinutes: 30,
    }).catch(() => ({ success: false }));

    // 3. Audit Logging
    await AuditService.logMutation({
      actorId: matchedEmployee.userId,
      organizationId: matchedEmployee.organizationId,
      action: "PASSWORD_RESET_LINK_SENT",
      entity: "User",
      entityId: matchedEmployee.userId,
      newValue: {
        email: matchedEmployee.email,
        employeeId: matchedEmployee.id,
        emailDispatched: Boolean(emailResult?.success),
      },
      ipAddress: ip,
      userAgent: req.headers.get("user-agent") || "Browser",
    }).catch(() => {});

    return successResponse({
      submitted: true,
      message: GENERIC_SUCCESS_MESSAGE,
    });
  } catch (error: unknown) {
    console.error("[Forgot Password API Error]:", error);
    return errorResponse(
      error instanceof Error ? error.message : "Failed to process password recovery request",
      "INTERNAL_ERROR",
      500
    );
  }
}
