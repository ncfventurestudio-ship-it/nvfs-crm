import { db } from "@/lib/db";
import { AuthenticatedUser, SystemRoleCode } from "@/types";
import { EmployeeStore } from "@/lib/employee-store";
import { getOfflinePersonaEmployee } from "@/lib/offline-auth";

export class RbacService {
  /**
   * Verifies if a user has the specified permission.
   * Super Admin always evaluates to true.
   */
  static async hasPermission(userId: string, permissionCode: string): Promise<boolean> {
    try {
      const user = await db.user.findUnique({
        where: { id: userId },
        include: {
          role: {
            include: {
              rolePermissions: {
                include: {
                  permission: true,
                },
              },
            },
          },
        },
      });

      if (!user || !user.isActive) return false;
      if (user.role?.code === "SUPER_ADMIN") return true;

      return (
        user.role?.rolePermissions?.some(
          (rp) => rp.permission?.code === permissionCode
        ) ?? false
      );
    } catch {
      return false;
    }
  }

  /**
   * Enforces permission check on backend API / Server Actions.
   * Throws an error if authorization fails.
   */
  static async enforce(userId: string, permissionCode: string): Promise<void> {
    const allowed = await this.hasPermission(userId, permissionCode);
    if (!allowed) {
      throw new Error(`UNAUTHORIZED: Missing required permission [${permissionCode}]`);
    }
  }

  /**
   * Hierarchical data access scoping for Employee records.
   * - Super Admin, Chairperson, CEO: All enterprise employees.
   * - Department Head: Employees in their department.
   * - Manager: Subordinates reporting directly or indirectly to them.
   * - Employee: Self + colleagues.
   */
  static async getSubordinateIds(
    managerEmployeeId: string,
    visited: Set<string> = new Set()
  ): Promise<string[]> {
    if (visited.has(managerEmployeeId)) return [];
    visited.add(managerEmployeeId);
    try {
      const directReports = await db.employee.findMany({
        where: { managerId: managerEmployeeId },
        select: { id: true },
      });

      let ids = directReports.map((r) => r.id);
      for (const report of directReports) {
        const nested = await this.getSubordinateIds(report.id, visited);
        ids = ids.concat(nested);
      }
      return ids;
    } catch {
      return [];
    }
  }

  /**
   * Evaluates if a user can view or manage a target employee.
   * Strictly enforces same-organization isolation (except SUPER_ADMIN) and fails closed.
   */
  static async canAccessEmployee(
    actor: AuthenticatedUser,
    targetEmployeeId: string
  ): Promise<boolean> {
    if (!actor || !actor.isActive || !targetEmployeeId) {
      return false;
    }

    // Access to own profile is always allowed
    if (actor.employee && actor.employee.id === targetEmployeeId) {
      return true;
    }

    const isSuperAdmin = actor.roleCode === "SUPER_ADMIN";
    const actorOrgId = actor.activeCompany?.id || actor.employee?.organizationId;

    if (!isSuperAdmin && !actorOrgId) {
      return false;
    }

    let target: { id: string; organizationId?: string; departmentId?: string | null; managerId?: string | null } | null = null;
    try {
      target = await db.employee.findUnique({
        where: { id: targetEmployeeId },
        select: { id: true, organizationId: true, departmentId: true, managerId: true },
      });
    } catch {
      const isIsolatedDevAllowed =
        process.env.NODE_ENV === "development" &&
        process.env.ALLOW_OFFLINE_DEV_AUTH === "true";
      if (isIsolatedDevAllowed) {
        target =
          EmployeeStore.getById(targetEmployeeId) ||
          EmployeeStore.findByEmailOrNumber(targetEmployeeId) ||
          getOfflinePersonaEmployee(targetEmployeeId);
      }
    }

    if (!target) {
      return false;
    }

    // Strict multi-company boundary: non-SUPER_ADMIN cannot cross organizationId
    if (!isSuperAdmin && target.organizationId && target.organizationId !== actorOrgId) {
      return false;
    }

    // Super Admin or active-company HR / Admin / Executive leadership
    if (
      isSuperAdmin ||
      ["CHAIRPERSON", "CEO", "ADMIN", "HR", "COO", "CFO"].includes(actor.roleCode) ||
      (actor.roleLevel ?? 0) >= 75
    ) {
      return true;
    }

    // Department Head access within their own department & organization
    if (actor.roleCode === "DEPARTMENT_HEAD") {
      return Boolean(actor.employee?.departmentId && actor.employee.departmentId === target.departmentId);
    }

    // Manager / Team Lead access (must be in reporting tree)
    if ((actor.roleCode === "MANAGER" || actor.roleCode === "TEAM_LEAD") && actor.employee) {
      const subordinateIds = await this.getSubordinateIds(actor.employee.id);
      return subordinateIds.includes(targetEmployeeId);
    }

    return false;
  }

  /**
   * Enforces business data modification rule:
   * Super Admin can view all data, but cannot modify operational records.
   */
  static assertCanModifyBusinessData(actor: AuthenticatedUser): void {
    if (actor.roleCode === "SUPER_ADMIN") {
      throw new Error(
        "Super Admin operates with global read-only audit visibility and role assignment privileges. Operational business records cannot be modified by Super Admin."
      );
    }
  }
}
