import bcrypt from "bcryptjs";
import crypto from "crypto";
import { cookies } from "next/headers";
import {
  db,
  DbTarget,
  isDbCircuitOpen,
  isNareeMysqlConfigured,
  recordDbFailure,
  resolveDbTargetForOrganization,
  runWithDbTarget,
} from "./db";
import {
  ACTIVE_DB_COOKIE_NAME,
  verifyDbTargetCookie,
} from "./edge-session";
import {
  AuthenticatedUser,
  SystemRoleCode,
  DataScopeCode,
  CompanySummary,
  UserCompanyMembershipSummary,
} from "@/types";
import { getOfflineUserByIdOrEmail } from "@/lib/offline-auth";


export const SESSION_COOKIE_NAME = "nfvs_session";
export const ACTIVE_COMPANY_COOKIE_NAME = "nfvs_active_company";
const SALT_ROUNDS = 10;

export async function hashPassword(password: string): Promise<string> {
  return bcrypt.hash(password, SALT_ROUNDS);
}

export async function verifyPassword(password: string, hash: string): Promise<boolean> {
  if (!hash || !isValidBcryptHash(hash)) {
    return false;
  }
  return bcrypt.compare(password, hash);
}

export function isValidBcryptHash(hash: unknown): boolean {
  if (typeof hash !== "string") return false;
  return /^\$2[aby]?\$\d{2}\$[./0-9A-Za-z]{53}$/.test(hash);
}

export function generateSecureTemporaryPassword(): string {
  const randomSuffix = crypto.randomBytes(8).toString("hex");
  return `Nfvs@${randomSuffix}!`;
}

import {
  SessionPayload,
  createSignedSessionToken,
  verifySessionToken,
} from "./session-token";
import { revokeSession, revokeUserSessions, isSessionRevoked, clearRevocationRegistry } from "./session-revocation";
import { SessionManager } from "./session-manager";

export type { SessionPayload };
export {
  createSignedSessionToken,
  verifySessionToken,
  revokeSession,
  revokeUserSessions,
  clearRevocationRegistry,
  SessionManager,
};

// Aliases for backward compatibility
export const createSessionToken = createSignedSessionToken;
export const parseSessionToken = verifySessionToken;

import { cache } from "react";

// In-memory session cache for rapid concurrent requests across API routes
interface CachedUserSession {
  user: AuthenticatedUser;
  cachedAt: number;
  companyKey: string;
}

const userSessionMemoryCache = new Map<string, CachedUserSession>();
const inFlightUserPromises = new Map<string, Promise<AuthenticatedUser | null>>();
const CACHE_TTL_MS = 15 * 1000; // 15 seconds (limits stale role/permission exposure)
const MAX_USER_CACHE_ENTRIES = 2000;

export function invalidateUserSessionCache(userId?: string) {
  inFlightUserPromises.clear();
  if (userId) {
    userSessionMemoryCache.delete(userId);
  } else {
    userSessionMemoryCache.clear();
  }
}

let mockCurrentUserForTesting: AuthenticatedUser | null = null;

export function setMockCurrentUser(user: AuthenticatedUser | null) {
  mockCurrentUserForTesting = user;
}

export const getCurrentUser = cache(async function getCurrentUser(): Promise<AuthenticatedUser | null> {
  try {
    if (process.env.NODE_ENV !== "production" && mockCurrentUserForTesting) {
      return mockCurrentUserForTesting;
    }

    let cookieStore: any = null;
    try {
      cookieStore = await cookies();
    } catch {
      return null;
    }
    const token = cookieStore?.get(SESSION_COOKIE_NAME)?.value;
    if (!token) return null;

    let userId: string;
    let activeCompanyId: string | null = null;

    if (!token.startsWith("sess_")) {
      return null;
    }

    const session = await SessionManager.validateSession(token);
    if (!session) return null;
    userId = session.userId;
    activeCompanyId = session.activeCompanyId || null;
    const homeDb: DbTarget = session.homeDb === "naree" ? "naree" : "nfvs";
    const signedActiveDb = isNareeMysqlConfigured()
      ? verifyDbTargetCookie(cookieStore.get(ACTIVE_DB_COOKIE_NAME)?.value, session.sessionId)
      : null;
    let activeDb: DbTarget = signedActiveDb || homeDb;

    const requestedCompanyId =
      cookieStore.get(ACTIVE_COMPANY_COOKIE_NAME)?.value || activeCompanyId || null;

    // Check in-memory cache first
    const cacheKey = `${userId}:${activeDb}:${requestedCompanyId || "default"}`;
    const cached = userSessionMemoryCache.get(userId);
    const now = Date.now();
    if (cached && cached.companyKey === cacheKey && now - cached.cachedAt < CACHE_TTL_MS) {
      return cached.user;
    }

    // Deduplicate concurrent requests for the same user session
    const existingPromise = inFlightUserPromises.get(cacheKey);
    if (existingPromise) {
      return existingPromise;
    }

    const isIsolatedDevAllowed =
      process.env.NODE_ENV === "development" &&
      process.env.ALLOW_OFFLINE_DEV_AUTH === "true";

    const loadPromise = (async () => {
      if (isDbCircuitOpen()) {
        if (isIsolatedDevAllowed) {
          const offlineUser = getOfflineUserByIdOrEmail(userId, requestedCompanyId);
          if (offlineUser && offlineUser.isActive) {
            userSessionMemoryCache.set(userId, {
              user: offlineUser,
              cachedAt: now,
              companyKey: cacheKey,
            });
            return offlineUser;
          }
        }
        return null;
      }

      try {
        // Load user with roles and memberships from the user's home database
        const dbLookup = runWithDbTarget(homeDb, () =>
          db.user.findUnique({
            where: { id: userId },
            include: {
              role: {
                include: {
                  rolePermissions: {
                    include: { permission: true },
                  },
                },
              },
              memberships: {
                include: {
                  organization: true,
                  role: {
                    include: {
                      rolePermissions: {
                        include: { permission: true },
                      },
                    },
                  },
                },
              },
              employee: {
                include: {
                  department: true,
                  team: true,
                  organization: true,
                },
              },
            },
          })
        );
        const dbTimeoutMs = process.env.NODE_ENV === "production" ? 15000 : 10000;
        const user = await Promise.race([
          dbLookup,
          new Promise<never>((_, reject) => setTimeout(() => reject(new Error("Database operation timed out")), dbTimeoutMs)),
        ]);

    if (!user || !user.isActive) {
      if (isIsolatedDevAllowed && !user) {
        const offlineUser = getOfflineUserByIdOrEmail(userId, requestedCompanyId);

        if (offlineUser && offlineUser.isActive) {
          userSessionMemoryCache.set(userId, {
            user: offlineUser,
            cachedAt: now,
            companyKey: cacheKey,
          });
          return offlineUser;
        }
      }

      userSessionMemoryCache.delete(userId);
      revokeUserSessions(userId);
      await SessionManager.revokeAllUserSessions(userId);
      return null;
    }

    const isSuperAdmin = user.role.code === "SUPER_ADMIN";

    // Determine memberships
    let membershipSummaries: UserCompanyMembershipSummary[] = [];

    let allOrgs: any[] | null = null;
    if (isSuperAdmin) {
      // Super Admin has access to companies across both isolated databases
      const nfvsOrgs = await runWithDbTarget("nfvs", () =>
        db.organization.findMany({
          where: { status: { not: "ARCHIVED" } },
          orderBy: { name: "asc" },
        })
      );
      if (isNareeMysqlConfigured()) {
        const nareeOrgs = await runWithDbTarget("naree", () =>
          db.organization.findMany({
            where: { status: { not: "ARCHIVED" } },
            orderBy: { name: "asc" },
          })
        ).catch(() => []);

        // Merge by code/id, preferring the dedicated Naree DB record for NAREE
        const byCode = new Map<string, any>();
        for (const org of nfvsOrgs) {
          if (resolveDbTargetForOrganization(org) === "nfvs") {
            byCode.set(org.code || org.id, org);
          }
        }
        for (const org of nareeOrgs) {
          byCode.set(org.code || org.id, org);
        }
        allOrgs = Array.from(byCode.values()).sort((a, b) => a.name.localeCompare(b.name));
      } else {
        allOrgs = nfvsOrgs;
      }

      membershipSummaries = allOrgs.map((org) => ({
        id: `sa_${org.id}`,
        companyId: org.id,
        companyName: org.name,
        companyCode: org.code,
        logo: org.logo,
        primaryColor: org.primaryColor || "#2563eb",
        roleCode: "SUPER_ADMIN" as SystemRoleCode,
        roleName: "Super Admin",
        isPrimary: org.code === "NFVS-CORP" || org.code === "NFVS" || org.code === "APEX-TECH",
        status: org.status,
      }));
    } else if (user.memberships && user.memberships.length > 0) {
      membershipSummaries = user.memberships
        .filter((m) => m.status === "ACTIVE" && m.organization.status !== "ARCHIVED")
        .map((m) => ({
          id: m.id,
          companyId: m.organization.id,
          companyName: m.organization.name,
          companyCode: m.organization.code,
          logo: m.organization.logo,
          primaryColor: m.organization.primaryColor || "#2563eb",
          roleCode: (m.role?.code as SystemRoleCode) || (user.role.code as SystemRoleCode),
          roleName: m.role?.name || user.role.name,
          isPrimary: m.isPrimary,
          status: m.status,
        }));
    } else if (user.employee?.organization) {
      membershipSummaries = [
        {
          id: `primary_${user.employee.organization.id}`,
          companyId: user.employee.organization.id,
          companyName: user.employee.organization.name,
          companyCode: user.employee.organization.code,
          logo: user.employee.organization.logo,
          primaryColor: user.employee.organization.primaryColor || "#2563eb",
          roleCode: user.role.code as SystemRoleCode,
          roleName: user.role.name,
          isPrimary: true,
          status: user.employee.organization.status,
        },
      ];
    }

    // Determine active company
    let activeCompanyId: string | null = null;

    if (requestedCompanyId) {
      const isAllowed =
        isSuperAdmin ||
        membershipSummaries.some((m) => m.companyId === requestedCompanyId) ||
        requestedCompanyId === user.employee?.organizationId;
      if (isAllowed) {
        activeCompanyId = requestedCompanyId;
      }
    }

    if (!activeCompanyId) {
      const primary = membershipSummaries.find((m) => m.isPrimary);
      activeCompanyId = primary?.companyId || membershipSummaries[0]?.companyId || user.employee?.organizationId || null;
    }

    // Ensure activeDb aligns with resolved activeCompanyId for security
    const resolvedActiveSummaryHint = membershipSummaries.find((m) => m.companyId === activeCompanyId);
    if (resolvedActiveSummaryHint) {
      activeDb = resolveDbTargetForOrganization({
        code: resolvedActiveSummaryHint.companyCode,
        name: resolvedActiveSummaryHint.companyName,
      });
    } else if (!isSuperAdmin) {
      activeDb = homeDb;
    }

    // Load active organization details (from the active company's database)
    let activeCompanySummary: CompanySummary | null = null;
    if (activeCompanyId) {
      let orgRecord: any =
        allOrgs?.find((o) => o.id === activeCompanyId) ||
        (activeDb === homeDb
          ? user.memberships.find((m) => m.organization?.id === activeCompanyId)?.organization ||
            (user.employee?.organization?.id === activeCompanyId ? user.employee.organization : null)
          : null);

      if (!orgRecord) {
        orgRecord = await runWithDbTarget(activeDb, () =>
          db.organization.findUnique({
            where: { id: activeCompanyId },
          })
        );
      }

      if (orgRecord) {
        activeCompanySummary = {
          id: orgRecord.id,
          companyId: orgRecord.id,
          name: orgRecord.name,
          companyName: orgRecord.name,
          code: orgRecord.code,
          companyCode: orgRecord.code,
          legalName: orgRecord.legalName,
          logo: orgRecord.logo,
          favicon: orgRecord.favicon,
          primaryColor: orgRecord.primaryColor || "#2563eb",
          secondaryColor: orgRecord.secondaryColor || "#1e40af",
          industry: orgRecord.industry,
          website: orgRecord.website,
          email: orgRecord.email,
          phone: orgRecord.phone,
          address: orgRecord.address,
          currency: orgRecord.currency,
          timezone: orgRecord.timezone,
          dateFormat: orgRecord.dateFormat,
          fiscalYear: orgRecord.fiscalYear,
          status: orgRecord.status,
        };
      }
    }

    // Determine active role & permissions (company specific if configured, otherwise platform/default role)
    const activeMembership = user.memberships.find(
      (m) => m.organizationId === activeCompanyId && m.role
    );
    const activeRole = activeMembership?.role || user.role;
    const activePermissions = activeRole.rolePermissions.map((rp) => rp.permission.code);

    // Determine employee profile for active company (from activeDb)
    let activeEmployee: any = null;
    if (activeCompanyId) {
      if (activeDb === homeDb && user.employee && user.employee.organizationId === activeCompanyId) {
        activeEmployee = user.employee;
      } else {
        activeEmployee = await runWithDbTarget(activeDb, () =>
          db.employee.findFirst({
            where: {
              organizationId: activeCompanyId,
              OR: [{ userId: user.id }, { email: user.email }],
            },
            include: { department: true, team: true, organization: true },
          })
        );
      }
    }

    // Build employee context strictly bound to the active company
    let finalEmployee: any = null;
    if (activeEmployee) {
      finalEmployee = {
        id: activeEmployee.id,
        employeeNumber: activeEmployee.employeeNumber,
        firstName: activeEmployee.firstName,
        lastName: activeEmployee.lastName,
        designation: activeEmployee.designation,
        departmentName: activeEmployee.department?.name || null,
        departmentCode: activeEmployee.department?.code || null,
        departmentId: activeEmployee.departmentId,
        teamName: activeEmployee.team?.name || null,
        teamId: activeEmployee.teamId || null,
        organizationName: activeEmployee.organization.name,
        organizationId: activeEmployee.organization.id,
        companyId: activeEmployee.organization.id,
        companyName: activeEmployee.organization.name,
        managerId: activeEmployee.managerId,
        workMode: activeEmployee.workMode,
        location: activeEmployee.location,
        employmentType: activeEmployee.employmentType,
        employmentStatus: activeEmployee.employmentStatus,
        onboardingStatus: activeEmployee.onboardingStatus,
        profileCompletion: activeEmployee.profileCompletion,
      };
    } else if (activeCompanySummary) {
      // Synthesize an active profile scoped to this active company
      // so all org-scoped queries (OverviewDashboard, tasks, finances) properly isolate to activeCompanyId
      const firstDept = await runWithDbTarget(activeDb, () =>
        db.department.findFirst({
          where: { organizationId: activeCompanySummary.id },
        })
      );
      finalEmployee = {
        id: `virtual_${user.id}_${activeCompanySummary.id}`,
        employeeNumber: `${activeCompanySummary.code}-EX-${user.id.slice(-4).toUpperCase()}`,
        firstName: user.email.split("@")[0].toUpperCase(),
        lastName: `(${activeCompanySummary.code})`,
        designation: activeRole.name,
        departmentName: firstDept?.name || "Executive Directorate",
        departmentCode: firstDept?.code || null,
        departmentId: firstDept?.id || "",
        teamName: null,
        teamId: null,
        organizationName: activeCompanySummary.name,
        organizationId: activeCompanySummary.id,
        companyId: activeCompanySummary.id,
        companyName: activeCompanySummary.name,
        managerId: null,
        workMode: "HYBRID",
        location: "Headquarters",
        employmentType: "FULL_TIME",
      };
    }

    const authenticatedUser: AuthenticatedUser = {
      id: user.id,
      email: user.email,
      roleCode: activeRole.code as SystemRoleCode,
      roleName: activeRole.name,
      roleLevel: activeRole.level,
      dataScope: (activeRole.dataScope as DataScopeCode) || (isSuperAdmin ? "GLOBAL" : "SELF"),
      isActive: user.isActive,
      activeCompany: activeCompanySummary,
      memberships: membershipSummaries,
      employee: finalEmployee,
      permissions: activePermissions,
    };

        if (userSessionMemoryCache.size >= MAX_USER_CACHE_ENTRIES) {
          const oldestKey = userSessionMemoryCache.keys().next().value;
          if (oldestKey) userSessionMemoryCache.delete(oldestKey);
        }
        userSessionMemoryCache.set(userId, {
          user: authenticatedUser,
          cachedAt: now,
          companyKey: cacheKey,
        });

        return authenticatedUser;
      } catch (err: any) {
        recordDbFailure(err);

        if (isIsolatedDevAllowed) {
          const offlineUser = getOfflineUserByIdOrEmail(userId, requestedCompanyId);

          if (offlineUser && offlineUser.isActive) {
            userSessionMemoryCache.set(userId, {
              user: offlineUser,
              cachedAt: now,
              companyKey: cacheKey,
            });
            return offlineUser;
          }
        }
        return null;
      } finally {
        inFlightUserPromises.delete(cacheKey);
      }
    })();

    inFlightUserPromises.set(cacheKey, loadPromise);
    return await loadPromise;
  } catch (error) {
    console.error("[Auth Error]: Failed in getCurrentUser wrapper", error);
    return null;
  }
});

/**
 * Centralized Server Authorization Helpers
 */

/**
 * Ensures request is authenticated and account is active.
 * Throws an UNAUTHORIZED error if no active session exists.
 */
export async function requireAuth(): Promise<AuthenticatedUser> {
  const user = await getCurrentUser();
  if (!user || !user.isActive) {
    throw new Error("UNAUTHORIZED: Active session required.");
  }
  return user;
}

/**
 * Ensures user possesses at least one of the specified roles.
 * Super Admin always evaluates to allowed.
 */
export async function requireRole(allowedRoles: SystemRoleCode[]): Promise<AuthenticatedUser> {
  const user = await requireAuth();
  if (user.roleCode === "SUPER_ADMIN") {
    return user;
  }
  if (!allowedRoles.includes(user.roleCode)) {
    throw new Error(`FORBIDDEN: Requires one of [${allowedRoles.join(", ")}] roles.`);
  }
  return user;
}

/**
 * Ensures user has access to the specified company.
 * Super Admin has global access.
 */
export async function requireCompanyAccess(companyId: string): Promise<AuthenticatedUser> {
  const user = await requireAuth();
  if (user.roleCode === "SUPER_ADMIN") {
    return user;
  }
  const hasMembership = user.memberships.some((m) => m.companyId === companyId);
  const isEmployeeOf = user.employee?.organizationId === companyId;
  const isActiveCompany = user.activeCompany?.id === companyId;

  if (!hasMembership && !isEmployeeOf && !isActiveCompany) {
    throw new Error(`FORBIDDEN: Access denied for organization [${companyId}].`);
  }
  return user;
}

/**
 * Checks if user holds a given permission (from DB rolePermissions or role defaults).
 */
export function userHasPermission(user: AuthenticatedUser, perm: string): boolean {
  if (user.roleCode === "SUPER_ADMIN") return true;
  return Array.isArray(user.permissions) && (user.permissions.includes("*") || user.permissions.includes(perm));
}

function empContextStrings(user: AuthenticatedUser): string {
  return [
    user.employee?.departmentCode,
    user.employee?.departmentName,
    user.employee?.designation,
    user.email,
  ]
    .filter(Boolean)
    .join(" ")
    .toLowerCase();
}

export function isOfflineDevAuthEnabled(): boolean {
  return process.env.NODE_ENV === "development" && process.env.ALLOW_OFFLINE_DEV_AUTH === "true";
}

export function isFinanceAuthorized(user: AuthenticatedUser, write = false): boolean {
  const execRead = ["SUPER_ADMIN", "ADMIN", "CEO", "CHAIRPERSON", "CFO", "COO", "ACCOUNTANT"];
  const execWrite = ["SUPER_ADMIN", "ADMIN", "CEO", "CHAIRPERSON", "CFO", "ACCOUNTANT"];
  if (write ? execWrite.includes(user.roleCode) : execRead.includes(user.roleCode)) return true;
  if (userHasPermission(user, write ? "finance:write" : "finance:read")) return true;
  const ctx = empContextStrings(user);
  return ctx.includes("finance") || ctx.includes("account") || (user.employee?.departmentCode || "").toUpperCase() === "FIN";
}

export function isCrmAuthorized(user: AuthenticatedUser, write = false): boolean {
  const execRead = ["SUPER_ADMIN", "ADMIN", "CEO", "CHAIRPERSON", "CMO", "COO"];
  const execWrite = ["SUPER_ADMIN", "ADMIN", "CMO", "CEO", "CHAIRPERSON", "COO"];
  if (write ? execWrite.includes(user.roleCode) : execRead.includes(user.roleCode)) return true;
  if (userHasPermission(user, write ? "crm:write" : "crm:read")) return true;
  const ctx = empContextStrings(user);
  const dept = (user.employee?.departmentCode || "").toUpperCase();
  return (
    ctx.includes("market") ||
    ctx.includes("crm") ||
    ctx.includes("sales") ||
    ctx.includes("growth") ||
    ctx.includes("business") ||
    dept === "MKT" ||
    dept === "SAL" ||
    dept === "BD" ||
    dept === "CRM"
  );
}

export function isOperationsAuthorized(user: AuthenticatedUser, write = false): boolean {
  const execRead = ["SUPER_ADMIN", "ADMIN", "CEO", "CHAIRPERSON", "COO", "CTO", "CIO"];
  const execWrite = ["ADMIN", "COO", "CTO", "CIO", "DEPARTMENT_HEAD", "MANAGER"];
  if (write ? execWrite.includes(user.roleCode) : execRead.includes(user.roleCode)) return true;
  if (userHasPermission(user, write ? "operations:write" : "operations:read")) return true;
  const ctx = empContextStrings(user);
  const dept = (user.employee?.departmentCode || "").toUpperCase();
  return ctx.includes("operation") || ctx.includes("international") || dept === "OPS" || dept === "INTL";
}

export function isInventoryAuthorized(user: AuthenticatedUser, write = false): boolean {
  const execRead = ["SUPER_ADMIN", "ADMIN", "CEO", "CHAIRPERSON", "COO", "CFO", "CTO", "CIO", "ACCOUNTANT"];
  const execWrite = ["ADMIN", "COO", "CFO", "CTO", "ACCOUNTANT"];
  if (write ? execWrite.includes(user.roleCode) : execRead.includes(user.roleCode)) return true;
  if (userHasPermission(user, write ? "inventory:write" : "inventory:read")) return true;
  const ctx = empContextStrings(user);
  const dept = (user.employee?.departmentCode || "").toUpperCase();
  return (
    ctx.includes("operation") ||
    ctx.includes("procurement") ||
    ctx.includes("inventory") ||
    ctx.includes("account") ||
    dept === "OPS" ||
    dept === "FIN"
  );
}

export function isHrOrAdmin(user: AuthenticatedUser): boolean {
  return ["SUPER_ADMIN", "ADMIN", "CEO", "CHAIRPERSON", "HR"].includes(user.roleCode);
}
