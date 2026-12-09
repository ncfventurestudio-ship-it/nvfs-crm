import { NextRequest, NextResponse } from "next/server";
import bcrypt from "bcryptjs";
import {
  db,
  DbTarget,
  isNareeMysqlConfigured,
  resolveDbTargetForOrganization,
  runWithDbTarget,
} from "@/lib/db";
import {
  SessionManager,
  revokeUserSessions,
  invalidateUserSessionCache,
  isOfflineDevAuthEnabled,
} from "@/lib/auth";
import { AuditService } from "@/services/audit.service";
import { RateLimiter } from "@/lib/rate-limiter";
import { successResponse, errorResponse } from "@/lib/api-response";
import { validateHighSecurityPassword } from "@/lib/password-policy";
import {
  verifyPasswordResetToken,
  consumePasswordResetToken,
  maskEmailAddress,
} from "@/lib/password-reset-token";
import { EmployeeStore } from "@/lib/employee-store";
import { PasswordResetsStore } from "@/lib/password-resets-store";

export async function GET(req: NextRequest) {
  try {
    const token = req.nextUrl.searchParams.get("token") || "";
    const check = await verifyPasswordResetToken(token);

    if (!check.valid) {
      return errorResponse(check.reason, "INVALID_OR_EXPIRED_TOKEN", 400);
    }

    return successResponse({
      valid: true,
      maskedEmail: maskEmailAddress(check.record.email),
      employeeName: check.record.employeeName,
      companyName: check.record.companyName,
      expiresAt: check.record.expiresAt,
    });
  } catch (err: unknown) {
    console.error("[Reset Password GET Error]:", err);
    return errorResponse("Unable to verify reset link", "INTERNAL_ERROR", 500);
  }
}

export async function POST(req: NextRequest) {
  try {
    const body = await req.json().catch(() => ({}));
    const token = typeof body.token === "string" ? body.token.trim() : "";
    const newPassword = typeof body.newPassword === "string" ? body.newPassword : "";
    const confirmPassword = typeof body.confirmPassword === "string" ? body.confirmPassword : "";

    if (!token) {
      return errorResponse("Missing password reset token.", "VALIDATION_ERROR", 400);
    }

    const ip = RateLimiter.extractClientIp(req.headers);
    const rateCheck = await RateLimiter.checkPasswordResetLimitAsync(ip, token.slice(0, 16));
    if (rateCheck.limited) {
      return new NextResponse(
        JSON.stringify({
          error: {
            code: "RATE_LIMIT_EXCEEDED",
            message: `Too many password reset attempts. Please try again in ${rateCheck.retryAfterSeconds} seconds.`,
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

    if (!newPassword || !confirmPassword) {
      return errorResponse("Both New Password and Confirm New Password are required.", "VALIDATION_ERROR", 400);
    }

    if (newPassword !== confirmPassword) {
      return errorResponse("New Password and Confirm New Password do not match.", "PASSWORD_MISMATCH", 400);
    }

    const policyCheck = validateHighSecurityPassword(newPassword);
    if (!policyCheck.valid) {
      return errorResponse(
        policyCheck.firstError || "Password does not meet security requirements.",
        "WEAK_PASSWORD",
        400
      );
    }

    const tokenCheck = await verifyPasswordResetToken(token);
    if (!tokenCheck.valid) {
      return errorResponse(tokenCheck.reason, "INVALID_OR_EXPIRED_TOKEN", 400);
    }

    const { record } = tokenCheck;
    const passwordHash = await bcrypt.hash(newPassword, 12);

    let targetDb: DbTarget =
      isNareeMysqlConfigured() &&
      resolveDbTargetForOrganization({ name: record.companyName }) === "naree"
        ? "naree"
        : "nfvs";

    let dbUser: { id: string; email: string; passwordHash: string; isActive: boolean } | null = null;
    try {
      dbUser = await runWithDbTarget(targetDb, () =>
        db.user.findFirst({
          where: {
            OR: [{ id: record.userId }, { email: record.email.toLowerCase() }],
          },
          select: { id: true, email: true, passwordHash: true, isActive: true },
        })
      );
      if (!dbUser && targetDb === "nfvs" && isNareeMysqlConfigured()) {
        const nareeUser = await runWithDbTarget("naree", () =>
          db.user.findFirst({
            where: {
              OR: [{ id: record.userId }, { email: record.email.toLowerCase() }],
            },
            select: { id: true, email: true, passwordHash: true, isActive: true },
          })
        ).catch(() => null);
        if (nareeUser) {
          dbUser = nareeUser;
          targetDb = "naree";
        }
      }
    } catch {
      if (!isOfflineDevAuthEnabled()) {
        return errorResponse("Database unavailable while updating password.", "SERVICE_UNAVAILABLE", 503);
      }
    }

    if (dbUser) {
      if (!dbUser.isActive) {
        return errorResponse("This account is inactive. Please contact HR.", "FORBIDDEN", 403);
      }
      if (dbUser.passwordHash) {
        const sameAsOld = await bcrypt.compare(newPassword, dbUser.passwordHash).catch(() => false);
        if (sameAsOld) {
          return errorResponse(
            "New password cannot be the same as your current password.",
            "PASSWORD_REUSE",
            400
          );
        }
      }

      await runWithDbTarget(targetDb, () =>
        db.user.update({
          where: { id: dbUser.id },
          data: { passwordHash },
        })
      );

      await SessionManager.revokeAllUserSessions(dbUser.id).catch(() => {});
      revokeUserSessions(dbUser.id);
      invalidateUserSessionCache(dbUser.id);
    } else if (!isOfflineDevAuthEnabled()) {
      return errorResponse("User account not found.", "NOT_FOUND", 404);
    }

    if (isOfflineDevAuthEnabled()) {
      const empInStore =
        EmployeeStore.getById(record.employeeId) ||
        EmployeeStore.findByEmailOrNumber(record.email);
      if (empInStore) {
        EmployeeStore.update(empInStore.id, {
          passwordHash,
          user: empInStore.user
            ? { ...empInStore.user, passwordHash, isActive: true }
            : undefined,
        });
      }
      if (record.requestNumber) {
        PasswordResetsStore.markApproved(record.requestNumber, null);
      }
    }

    // Consume single-use token and close any matching HR password reset request
    await consumePasswordResetToken(token);
    await RateLimiter.recordSuccessfulLoginAsync(record.email).catch(() => {});

    if (record.requestNumber) {
      await runWithDbTarget(targetDb, () =>
        db.employeeRequest.updateMany({
          where: { requestNumber: record.requestNumber, category: "PASSWORD_RESET" },
          data: { status: "APPROVED", approvedAt: new Date() },
        })
      ).catch(() => {});
    }

    await runWithDbTarget(targetDb, () =>
      AuditService.logMutation({
        actorId: dbUser?.id || record.userId,
        action: "USER_PASSWORD_RESET_SELF_SERVICE",
        entity: "User",
        entityId: dbUser?.id || record.userId,
        newValue: { email: record.email, resetVia: "email_link" },
        ipAddress: ip,
        userAgent: req.headers.get("user-agent") || "Browser",
      })
    ).catch(() => {});

    return successResponse({
      reset: true,
      email: dbUser?.email || record.email,
      message: "Password updated successfully. You can now sign in with your new credentials.",
    });
  } catch (err: unknown) {
    console.error("[Reset Password POST Error]:", err);
    return errorResponse("Failed to reset password due to a server error.", "INTERNAL_ERROR", 500);
  }
}
