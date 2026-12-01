import bcrypt from "bcryptjs";
import { db, isDbCircuitOpen, recordDbFailure } from "@/lib/db";
import { AuthenticatedUser, SystemRoleCode } from "@/types";
import { isValidBcryptHash } from "@/lib/auth";
import { verifyOfflineCredentials } from "@/lib/offline-auth";
import { EmployeeStore } from "@/lib/employee-store";
import { SessionManager } from "@/lib/session-manager";

export class AuthService {
  /**
   * Verifies credentials against the authoritative database.
   * Every login MUST verify the submitted password against that specific user's stored bcrypt hash.
   * Universal passwords and master-password exceptions are strictly prohibited.
   * Fails closed with an error if the database is unavailable in production.
   */
  static async verifyCredentials(emailOrId: string, passwordPlain: string): Promise<AuthenticatedUser | null> {
    if (
      !emailOrId ||
      typeof emailOrId !== "string" ||
      !passwordPlain ||
      typeof passwordPlain !== "string"
    ) {
      return null;
    }

    const normalizedIdentifier = emailOrId.trim().toLowerCase();

    let user: any = null;
    let dbError: any = null;

    const isIsolatedDevAllowed =
      process.env.ALLOW_OFFLINE_DEV_AUTH === "true" ||
      (process.env.NODE_ENV !== "production" && process.env.NODE_ENV !== "test");

    if (isIsolatedDevAllowed && isDbCircuitOpen()) {
      dbError = new Error("Database offline (circuit open)");
    } else {
      try {
        const dbLookup = db.user.findFirst({
          where: {
            OR: [
              { email: normalizedIdentifier },
              { employee: { employeeNumber: normalizedIdentifier.toUpperCase() } },
            ],
          },
          include: {
            role: {
              include: {
                rolePermissions: {
                  include: { permission: true },
                },
              },
            },
            employee: {
              include: {
                department: true,
                organization: true,
              },
            },
          },
        });

        const dbTimeoutMs = isIsolatedDevAllowed ? 200 : 15000;
        user = await Promise.race([
          dbLookup,
          new Promise((_, reject) =>
            setTimeout(() => reject(new Error("Database operation timed out")), dbTimeoutMs)
          ),
        ]);
      } catch (err: any) {
        recordDbFailure(err);
        dbError = err;
      }
    }

    // 1. Fail closed when database is unavailable
    if (dbError) {
      if (!isIsolatedDevAllowed) {
        const error = new Error("Authentication database is unavailable");
        (error as any).code = "DATABASE_UNAVAILABLE";
        throw error;
      }

      // Explicitly isolated development-only fallback (never enabled in production without flag)
      const offlineUser = await verifyOfflineCredentials(normalizedIdentifier, passwordPlain);
      if (offlineUser) {
        return offlineUser;
      }
      // If account exists in isolated dev store, return null on wrong password
      if (EmployeeStore.findByEmailOrNumber(normalizedIdentifier)) {
        return null;
      }
      const error = new Error("Authentication database is unavailable");
      (error as any).code = "DATABASE_UNAVAILABLE";
      throw error;
    }

    // 2. Reject if account does not exist in authoritative database
    if (!user) {
      const isIsolatedDevAllowed =
        process.env.ALLOW_OFFLINE_DEV_AUTH === "true" ||
        (process.env.NODE_ENV !== "production" && process.env.NODE_ENV !== "test");

      if (isIsolatedDevAllowed) {
        const offlineUser = await verifyOfflineCredentials(normalizedIdentifier, passwordPlain);
        if (offlineUser) {
          return offlineUser;
        }
      }
      return null;
    }

    // 3. Reject inactive, suspended or deleted accounts
    if (!user.isActive) {
      return null;
    }

    // 4. Reject accounts with missing or malformed password hashes safely
    if (!user.passwordHash || !isValidBcryptHash(user.passwordHash)) {
      console.warn(`[Auth Security] Rejecting login for ${normalizedIdentifier}: password hash missing or malformed.`);
      return null;
    }

    // 5. Verify submitted password against exact stored bcrypt hash
    let isValid = false;
    try {
      isValid = await bcrypt.compare(passwordPlain, user.passwordHash);
    } catch {
      return null;
    }

    if (!isValid) {
      return null;
    }

    // Update lastLoginAt non-blocking in background
    db.user.update({
      where: { id: user.id },
      data: { lastLoginAt: new Date() },
    }).catch(() => {});

    // 6. Build authenticated user strictly from database records
    const authenticatedUser: AuthenticatedUser = {
      id: user.id,
      email: user.email,
      roleCode: user.role.code as SystemRoleCode,
      roleName: user.role.name,
      roleLevel: user.role.level,
      dataScope: ((user.role as any).dataScope || "COMPANY") as any,
      isActive: user.isActive,
      activeCompany: user.employee ? {
        id: user.employee.organization.id,
        name: user.employee.organization.name,
        code: user.employee.organization.code,
        primaryColor: (user.employee.organization as any).primaryColor || "#2563eb",
      } : null,
      memberships: [],
      employee: user.employee
        ? {
            id: user.employee.id,
            employeeNumber: user.employee.employeeNumber,
            firstName: user.employee.firstName,
            lastName: user.employee.lastName,
            designation: user.employee.designation,
            departmentName: user.employee.department?.name || null,
            organizationName: user.employee.organization.name,
            organizationId: user.employee.organization.id,
            companyId: user.employee.organization.id,
            companyName: user.employee.organization.name,
          }
        : null,
      permissions: user.role.rolePermissions ? user.role.rolePermissions.map((rp: any) => rp.permission.code) : [],
    };

    return authenticatedUser;
  }

  static async loginWithGoogle(email: string, name?: string, avatarUrl?: string) {
    const normalizedEmail = email.toLowerCase().trim();

    let user = await db.user.findUnique({
      where: { email: normalizedEmail },
      include: {
        role: {
          include: {
            rolePermissions: {
              include: { permission: true },
            },
          },
        },
        employee: {
          include: {
            department: true,
            organization: true,
          },
        },
      },
    });

    if (!user) {
      let role = await db.role.findFirst({
        where: { code: "EMPLOYEE" },
      });
      if (!role) {
        role = await db.role.findFirst({
          where: { level: { lte: 20 } },
        });
      }
      if (!role) {
        role = await db.role.findFirst();
      }
      if (!role) {
        throw new Error("No system roles configured");
      }

      // Find or create organization
      let org = await db.organization.findFirst();
      if (!org) {
        org = await db.organization.create({
          data: {
            name: "CRM + NFVS Enterprise Group",
            code: "NFVS-CORP",
          },
        });
      }

      // Find department
      let dept = await db.department.findFirst({
        where: { organizationId: org.id },
      });

      const randomPassword = await bcrypt.hash(Math.random().toString(36), 10);
      const nameParts = (name || "Google User").trim().split(" ");
      const firstName = nameParts[0] || "Google";
      const lastName = nameParts.slice(1).join(" ") || "User";

      const createdUser = await db.user.create({
        data: {
          email: normalizedEmail,
          passwordHash: randomPassword,
          roleId: role.id,
          isActive: true,
          lastLoginAt: new Date(),
        },
      });

      const empNumber = `NFVS-G${Math.floor(1000 + Math.random() * 9000)}`;
      await db.employee.create({
        data: {
          organizationId: org.id,
          departmentId: dept?.id,
          userId: createdUser.id,
          employeeNumber: empNumber,
          firstName,
          lastName,
          email: normalizedEmail,
          avatarUrl: avatarUrl || null,
          designation: "Enterprise Executive",
          employmentType: "FULL_TIME",
          employmentStatus: "ACTIVE",
          hireDate: new Date(),
        },
      });

      user = await db.user.findUnique({
        where: { id: createdUser.id },
        include: {
          role: {
            include: {
              rolePermissions: {
                include: { permission: true },
              },
            },
          },
          employee: {
            include: {
              department: true,
              organization: true,
            },
          },
        },
      });
    } else {
      if (!user.isActive) {
        return null;
      }
      await db.user.update({
        where: { id: user.id },
        data: { lastLoginAt: new Date() },
      });
    }

    if (!user) return null;

    const authenticatedUser: AuthenticatedUser = {
      id: user.id,
      email: user.email,
      roleCode: user.role.code as SystemRoleCode,
      roleName: user.role.name,
      roleLevel: user.role.level,
      dataScope: ((user.role as any).dataScope || "COMPANY") as any,
      isActive: user.isActive,
      activeCompany: user.employee ? {
        id: user.employee.organization.id,
        name: user.employee.organization.name,
        code: user.employee.organization.code,
        primaryColor: (user.employee.organization as any).primaryColor || "#2563eb",
      } : null,
      memberships: [],
      employee: user.employee
        ? {
            id: user.employee.id,
            employeeNumber: user.employee.employeeNumber,
            firstName: user.employee.firstName,
            lastName: user.employee.lastName,
            designation: user.employee.designation,
            departmentName: user.employee.department?.name || null,
            organizationName: user.employee.organization.name,
            organizationId: user.employee.organization.id,
            companyId: user.employee.organization.id,
            companyName: user.employee.organization.name,
          }
        : null,
      permissions: user.role.rolePermissions ? user.role.rolePermissions.map((rp: any) => rp.permission.code) : [],
    };

    return authenticatedUser;
  }

  /**
   * Securely changes an account password with current-password verification,
   * password complexity policy enforcement, bcrypt hashing, and immediate
   * session invalidation across all devices.
   */
  static async changePassword(params: {
    userId: string;
    currentPasswordPlain: string;
    newPasswordPlain: string;
  }): Promise<{ success: boolean; error?: string }> {
    const { userId, currentPasswordPlain, newPasswordPlain } = params;

    if (!userId || !currentPasswordPlain || !newPasswordPlain) {
      return { success: false, error: "All password fields are required." };
    }

    // 1. Password policy enforcement
    if (newPasswordPlain.length < 8) {
      return { success: false, error: "New password must be at least 8 characters long." };
    }
    const hasUpper = /[A-Z]/.test(newPasswordPlain);
    const hasLower = /[a-z]/.test(newPasswordPlain);
    const hasNumberOrSpecial = /[\d\W]/.test(newPasswordPlain);
    if (!hasUpper || !hasLower || !hasNumberOrSpecial) {
      return {
        success: false,
        error: "New password must contain uppercase, lowercase, and at least one number or special character.",
      };
    }

    if (currentPasswordPlain === newPasswordPlain) {
      return { success: false, error: "New password cannot be identical to your current password." };
    }

    // 2. Fetch authoritative user from DB
    const user = await db.user.findUnique({
      where: { id: userId },
      select: { id: true, email: true, passwordHash: true, isActive: true },
    });

    if (!user || !user.isActive) {
      return { success: false, error: "Account not found or inactive." };
    }

    if (!user.passwordHash || !isValidBcryptHash(user.passwordHash)) {
      return { success: false, error: "Current credentials cannot be verified. Please contact HR." };
    }

    // 3. Verify current password
    const matchesCurrent = await bcrypt.compare(currentPasswordPlain, user.passwordHash);
    if (!matchesCurrent) {
      return { success: false, error: "Incorrect current password." };
    }

    // 4. Hash new password with bcrypt
    const newPasswordHash = await bcrypt.hash(newPasswordPlain, 12);

    // 5. Update password in database
    await db.user.update({
      where: { id: user.id },
      data: { passwordHash: newPasswordHash },
    });

    // 6. Invalidate all active sessions for this user across all devices
    await SessionManager.revokeAllUserSessions(user.id);

    return { success: true };
  }
}
