import { db } from "@/lib/db";
import { AuthenticatedUser } from "@/types";
import { EventBusService } from "./event-bus.service";
import { AuditService } from "./audit.service";
import { parseCrmDateRange } from "@/lib/crm-query";
import { RbacService } from "./rbac.service";
import { CrossCompanyResourceService } from "./cross-company-resource.service";

export interface CreateTaskInput {
  title: string;
  description?: string;
  assigneeId?: string;
  departmentId?: string;
  priority?: "LOW" | "MEDIUM" | "HIGH" | "URGENT";
  dueDate?: string | Date;
  relatedEmployeeId?: string;
  relatedClientId?: string;
  relatedProjectId?: string;
  attachments?: string;
  operationId?: string;
  startDate?: string | Date;
  estimatedHours?: number;
  actualHours?: number;
  completionRate?: number;
  dependencyId?: string;
}

export interface UpdateTaskInput {
  title?: string;
  description?: string;
  assigneeId?: string;
  departmentId?: string;
  priority?: "LOW" | "MEDIUM" | "HIGH" | "URGENT";
  status?: "TODO" | "IN_PROGRESS" | "BLOCKED" | "COMPLETED" | "CANCELLED";
  dueDate?: string | Date | null;
  relatedEmployeeId?: string;
  relatedClientId?: string;
  relatedProjectId?: string;
  attachments?: string;
  operationId?: string;
  startDate?: string | Date | null;
  estimatedHours?: number;
  actualHours?: number;
  completionRate?: number;
  dependencyId?: string | null;
}

export interface TaskQueryFilters {
  status?: string;
  priority?: string;
  departmentId?: string;
  assigneeId?: string;
  creatorId?: string;
  relatedClientId?: string;
  scope?: "my" | "department" | "all";
  search?: string;
  operationId?: string;
  quickFilter?: "all" | "my" | "today" | "upcoming" | "overdue" | "completed";
  page?: number;
  limit?: number;
  sortBy?: string;
  sortOrder?: "asc" | "desc";
}

export class TaskService {
  static getOrgId(user: AuthenticatedUser): string {
    const id = user.activeCompany?.id || user.employee?.organizationId;
    if (!id && user.roleCode !== "SUPER_ADMIN") throw new Error("Authenticated user has no associated organization");
    return id || "";
  }

  /**
   * Helper: check if a user is an executive with global task visibility
   */
  static isExecutive(user: AuthenticatedUser): boolean {
    const execRoles = ["SUPER_ADMIN", "CHAIRPERSON", "CEO", "ADMIN", "COO", "CTO", "CIO", "CFO", "CMO", "HR"];
    return execRoles.includes(user.roleCode) || (user.roleLevel ?? 0) >= 70;
  }

  /**
   * Helper: check if user is a manager or department head
   */
  static isManager(user: AuthenticatedUser): boolean {
    return (
      user.roleCode === "DEPARTMENT_HEAD" ||
      user.roleCode === "MANAGER" ||
      user.roleCode === "HR" ||
      (user.roleLevel ?? 0) >= 30 ||
      this.isExecutive(user)
    );
  }

  /**
   * Validate CRM hierarchy task assignment delegation rules:
   * - Super Admin: Read-only for operational tasks, cannot create or modify.
   * - Admin: Oversees CXOs (CEO, COO, CFO, CIO, CMO, HR).
   * - CEO: Gives orders / tasks to HR.
   * - HR: Gives orders / tasks to domain CXOs (COO, CFO, CIO, CMO).
   * - COO: Delegates to Operations Team.
   * - CFO: Delegates to Finance Team.
   * - CIO: Delegates to International Affairs & Tech Team.
   * - CMO: Delegates to Marketing Team.
   */
  static validateAssignmentHierarchy(
    creator: AuthenticatedUser,
    assigneeEmp: {
      id: string;
      firstName?: string;
      lastName?: string;
      department?: { code: string; name: string } | null;
      user?: { role?: { code: string; name: string } | null } | null;
      managerId?: string | null;
    },
    options?: { isCrossCompanyBorrowed?: boolean }
  ) {
    if (creator.roleCode === "SUPER_ADMIN") {
      throw new Error(
        "Forbidden: Super Admin operates with global read-only audit visibility and role assignment privileges. Direct task creation is not permitted for Super Admin."
      );
    }

    if (!creator.employee) return;
    const creatorId = creator.employee.id;

    // Assigning to self is always permitted
    if (assigneeEmp.id === creatorId) return;

    // Standard employees without manager/executive privileges cannot assign tasks to other staff
    if (!this.isManager(creator)) {
      throw new Error("Forbidden: Standard employees can only create and manage tasks assigned to themselves.");
    }

    // Borrowed cross-company secondment: any authorized manager/executive in the borrowing company may assign tasks
    if (options?.isCrossCompanyBorrowed) {
      return;
    }

    // Direct Line Manager check: Line managers can only assign tasks to their own direct line reports
    const isExecutiveLeader =
      ["SUPER_ADMIN", "ADMIN", "CHAIRPERSON", "CEO", "HR", "COO", "CFO", "CIO", "CTO", "CMO"].includes(creator.roleCode) ||
      (creator.roleLevel ?? 0) >= 70;

    if (!isExecutiveLeader) {
      if (assigneeEmp.managerId !== creatorId) {
        const empName = assigneeEmp.firstName ? ` (${assigneeEmp.firstName} ${assigneeEmp.lastName || ""})` : "";
        throw new Error(
          `Forbidden: As a Line Manager, you can only assign tasks to your assigned direct line reports${empName}.`
        );
      }
      return;
    }

    const assigneeRole = assigneeEmp.user?.role?.code || "";
    const assigneeDept = assigneeEmp.department?.code || "";

    // Assigning corporate tasks to staff employees is permitted for authorized executive creators
    if (assigneeRole === "EMPLOYEE" || !assigneeRole) return;

    // ADMIN: Oversees and directs executive CXOs and leadership
    if (creator.roleCode === "ADMIN") {
      const allowedRoles = ["CEO", "COO", "CFO", "CIO", "CTO", "CMO", "HR", "DEPARTMENT_HEAD", "MANAGER"];
      if (!allowedRoles.includes(assigneeRole) && assigneeEmp.managerId !== creatorId) {
        throw new Error(
          `Forbidden: Platform Admin manages executive leadership (CEO, COO, CFO, CIO, CMO, HR). Cannot directly task non-executive staff.`
        );
      }
      return;
    }

    // CEO: Gives order to HR (or direct executive leadership)
    if (creator.roleCode === "CEO") {
      if (assigneeRole !== "HR" && assigneeRole !== "ADMIN") {
        throw new Error(
          "Forbidden: Under the corporate CRM hierarchy, CEO gives direct orders/tasks to HR. HR will dispatch them to the respective CXOs."
        );
      }
      return;
    }

    // HR: Gives order or task to CXOs (COO, CFO, CIO, CMO) or HR department personnel
    if (creator.roleCode === "HR") {
      const allowedRoles = ["COO", "CFO", "CIO", "CTO", "CMO", "EMPLOYEE", "MANAGER", "TEAM_LEAD"];
      const isCXO = ["COO", "CFO", "CIO", "CTO", "CMO"].includes(assigneeRole);
      const isHRDept = assigneeDept === "HR";
      if (!isCXO && !isHRDept && assigneeEmp.managerId !== creatorId) {
        throw new Error(
          "Forbidden: Under the corporate CRM hierarchy, HR assigns orders/tasks to domain CXOs (COO, CFO, CIO, CMO) or HR personnel."
        );
      }
      return;
    }

    // COO: Directs Operations Team (OPS department)
    if (creator.roleCode === "COO") {
      const isOps = assigneeDept === "OPS" || assigneeEmp.managerId === creatorId;
      if (!isOps) {
        throw new Error("Forbidden: COO delegates tasks to the Operations Team.");
      }
      return;
    }

    // CFO: Directs Finance Team (FIN department)
    if (creator.roleCode === "CFO") {
      const isFin = assigneeDept === "FIN" || assigneeEmp.managerId === creatorId;
      if (!isFin) {
        throw new Error("Forbidden: CFO delegates tasks to the Finance Team.");
      }
      return;
    }

    // CIO / CTO: Directs International Affairs & Tech Team (INTL, ENG, SW departments)
    if (creator.roleCode === "CIO" || creator.roleCode === "CTO") {
      const isTechOrIntl = ["INTL", "ENG", "SW", "QA"].includes(assigneeDept) || assigneeEmp.managerId === creatorId;
      if (!isTechOrIntl) {
        throw new Error("Forbidden: CIO delegates tasks to the International Affairs and Technology Team.");
      }
      return;
    }

    // CMO: Directs Marketing Team (MKT, CRM departments)
    if (creator.roleCode === "CMO") {
      const isMkt = ["MKT", "CRM"].includes(assigneeDept) || assigneeEmp.managerId === creatorId;
      if (!isMkt) {
        throw new Error("Forbidden: CMO delegates tasks to the Marketing Team.");
      }
      return;
    }

    // Standard Manager / Department Head / Employee
    if (!this.isManager(creator)) {
      throw new Error("Forbidden: Standard employees cannot assign tasks to other staff without manager privileges.");
    }
  }

  /**
   * Retrieve tasks respecting organization boundary, hierarchy, and permissions
   */
  static async getTasks(user: AuthenticatedUser, filters: TaskQueryFilters = {}) {
    if (!user.employee && user.roleCode !== "SUPER_ADMIN") {
      throw new Error("Authenticated user has no employee profile");
    }

    const orgId = this.getOrgId(user);
    const empId = user.employee?.id;
    const isSuperAdmin = user.roleCode === "SUPER_ADMIN";
    const isExec = this.isExecutive(user);
    const isDeptHead = user.roleCode === "DEPARTMENT_HEAD";
    const isManagerRole =
      (user.roleCode === "MANAGER" || (user.roleLevel ?? 0) >= 30) &&
      user.roleCode !== "EMPLOYEE";

    const where: any = {};
    if (orgId && !isSuperAdmin) {
      if (empId) {
        where.AND = [
          ...(where.AND || []),
          { OR: [{ organizationId: orgId }, { assigneeId: empId }] },
        ];
      } else {
        where.organizationId = orgId;
      }
    }
    if (filters.departmentId && filters.departmentId !== "ALL") {
      where.departmentId = filters.departmentId;
    }

    // Scope-based filtering with strict data isolation:
    // Standard employees (roleCode EMPLOYEE or non-manager) MUST ONLY EVER see their own tasks
    const effectiveScope = filters.quickFilter === "my" ? "my" : filters.scope;

    if (!isSuperAdmin && !isExec && !isDeptHead && !isManagerRole) {
      // Standard employee: strict personal data isolation
      where.AND = [
        ...(where.AND || []),
        { OR: [{ assigneeId: empId }, { creatorId: empId }] },
      ];
    } else if (effectiveScope === "my") {
      where.AND = [
        ...(where.AND || []),
        { OR: [{ assigneeId: empId }, { creatorId: empId }] },
      ];
    } else if (empId && isDeptHead && effectiveScope === "department") {
      where.AND = [
        ...(where.AND || []),
        {
          OR: [
            { departmentId: user.employee?.departmentId || undefined },
            { assigneeId: empId },
            { creatorId: empId },
            { assignee: { managerId: empId } },
          ],
        },
      ];
    } else if (empId && isManagerRole && (effectiveScope === "department" || effectiveScope === "all")) {
      where.AND = [
        ...(where.AND || []),
        {
          OR: [
            { assigneeId: empId },
            { creatorId: empId },
            { assignee: { managerId: empId } },
          ],
        },
      ];
    } else if (isExec || isSuperAdmin) {
      // Global read for executives
    } else {
      where.AND = [
        ...(where.AND || []),
        { OR: [{ assigneeId: empId }, { creatorId: empId }] },
      ];
    }

    if (filters.status && filters.status !== "ALL") where.status = filters.status;
    if (filters.priority && filters.priority !== "ALL") where.priority = filters.priority;
    if (filters.departmentId && filters.departmentId !== "ALL") where.departmentId = filters.departmentId;

    if (filters.assigneeId && filters.assigneeId !== "ALL") {
      if (!isSuperAdmin && !isExec && !isDeptHead && !isManagerRole) {
        where.assigneeId = empId;
      } else if (isManagerRole && !isExec && !isSuperAdmin && filters.assigneeId !== empId) {
        const isDirectReport = await db.employee.findFirst({
          where: { id: filters.assigneeId, managerId: empId },
          select: { id: true },
        });
        if (isDirectReport) {
          where.assigneeId = filters.assigneeId;
        } else {
          where.assigneeId = empId;
        }
      } else {
        where.assigneeId = filters.assigneeId;
      }
    }
    if (filters.creatorId && filters.creatorId !== "ALL") where.creatorId = filters.creatorId;
    if (filters.operationId) where.operationId = filters.operationId;
    if (filters.relatedClientId && filters.relatedClientId !== "ALL") where.relatedClientId = filters.relatedClientId;

    // Quick Date/Status filters
    const now = new Date();
    const startOfToday = new Date(now);
    startOfToday.setHours(0, 0, 0, 0);
    const endOfToday = new Date(now);
    endOfToday.setHours(23, 59, 59, 999);

    if (filters.quickFilter === "overdue") {
      where.dueDate = { lt: now };
      where.status = { notIn: ["COMPLETED", "CANCELLED"] };
    } else if (filters.quickFilter === "today") {
      where.dueDate = { gte: startOfToday, lte: endOfToday };
    } else if (filters.quickFilter === "upcoming") {
      where.dueDate = { gt: endOfToday };
      where.status = { notIn: ["COMPLETED", "CANCELLED"] };
    } else if (filters.quickFilter === "completed") {
      where.status = "COMPLETED";
    }

    // Search query
    if (filters.search && filters.search.trim()) {
      const clean = filters.search.trim();
      where.AND = [
        ...(where.AND || []),
        {
          OR: [
            { title: { contains: clean } },
            { description: { contains: clean } },
            { client: { name: { contains: clean } } },
          ],
        },
      ];
    }

    // Pagination & Sorting
    const page = Math.max(1, filters.page || 1);
    const limit = Math.max(1, Math.min(filters.limit || 50, 100));
    const skip = (page - 1) * limit;

    const allowedSortFields = ["dueDate", "priority", "status", "title", "createdAt", "updatedAt"];
    const sortBy = filters.sortBy && allowedSortFields.includes(filters.sortBy) ? filters.sortBy : "dueDate";
    const sortOrder = filters.sortOrder === "desc" ? "desc" : "asc";
    const orderBy: any = [{ [sortBy]: sortOrder }];
    if (sortBy !== "createdAt") {
      orderBy.push({ createdAt: "desc" });
    }

    const [total, tasks] = await Promise.all([
      db.task.count({ where }),
      db.task.findMany({
        where,
        skip,
        take: limit,
        orderBy,
        include: {
          organization: {
            select: {
              id: true,
              name: true,
              code: true,
              primaryColor: true,
            },
          },
          creator: {
            select: {
              id: true,
              firstName: true,
              lastName: true,
              designation: true,
              email: true,
              avatarUrl: true,
            },
          },
          assignee: {
            select: {
              id: true,
              firstName: true,
              lastName: true,
              designation: true,
              email: true,
              avatarUrl: true,
              userId: true,
            },
          },
          client: {
            select: {
              id: true,
              name: true,
              code: true,
            },
          },
          department: {
            select: {
              id: true,
              name: true,
              code: true,
            },
          },
          dependsOn: {
            select: {
              id: true,
              title: true,
              status: true,
            },
          },
          dependentTasks: {
            select: {
              id: true,
              title: true,
              status: true,
            },
          },
          _count: {
            select: { comments: true },
          },
        },
      }),
    ]);

    const totalPages = Math.max(1, Math.ceil(total / limit));

    // Support both direct array usage and paginated object extraction
    const result: any = tasks;
    result.tasks = tasks;
    result.total = total;
    result.page = page;
    result.limit = limit;
    result.totalPages = totalPages;

    return result;
  }

  /**
   * Get single task with comments and history
   */
  static async getTaskById(taskId: string, user: AuthenticatedUser) {
    if (!user.employee) throw new Error("Authenticated user has no employee profile");

    const task = await db.task.findUnique({
      where: { id: taskId },
      include: {
        organization: {
          select: {
            id: true,
            name: true,
            code: true,
            primaryColor: true,
          },
        },
        creator: {
          select: {
            id: true,
            firstName: true,
            lastName: true,
            designation: true,
            email: true,
            avatarUrl: true,
          },
        },
        assignee: {
          select: {
            id: true,
            firstName: true,
            lastName: true,
            designation: true,
            email: true,
            avatarUrl: true,
            userId: true,
            managerId: true,
          },
        },
        department: {
          select: {
            id: true,
            name: true,
            code: true,
          },
        },
        comments: {
          orderBy: { createdAt: "asc" },
          include: {
            author: {
              select: {
                id: true,
                firstName: true,
                lastName: true,
                designation: true,
                avatarUrl: true,
              },
            },
          },
        },
      },
    });

    if (!task) throw new Error("Task not found");
    const userOrgId = this.getOrgId(user);
    const isTaskAssignee = task.assigneeId === user.employee.id;
    if (user.roleCode !== "SUPER_ADMIN" && task.organizationId !== userOrgId && !isTaskAssignee) {
      throw new Error("Unauthorized: Task belongs to another organization");
    }

    // Authorization check for standard employees
    if (!this.isExecutive(user)) {
      const isAssignee = task.assigneeId === user.employee.id;
      const isCreator = task.creatorId === user.employee.id;
      const isManager =
        (user.roleCode === "MANAGER" || (user.roleLevel ?? 0) >= 30) &&
        user.roleCode !== "EMPLOYEE" &&
        task.assignee?.managerId === user.employee.id;
      const isDeptHead =
        user.roleCode === "DEPARTMENT_HEAD" &&
        task.departmentId === user.employee.departmentId;

      if (!isAssignee && !isCreator && !isManager && !isDeptHead) {
        throw new Error("Access Denied: You do not have permission to view this task");
      }
    }

    return task;
  }

  /**
   * Create a task respecting assignment permissions
   */
  static async createTask(user: AuthenticatedUser, data: CreateTaskInput) {
    if (user.roleCode === "SUPER_ADMIN") {
      throw new Error(
        "Forbidden: Super Admin operates with global read-only audit visibility and role assignment privileges. Direct task creation is not permitted for Super Admin."
      );
    }

    if (!user.employee) throw new Error("Authenticated user has no employee profile");

    const orgId = this.getOrgId(user);
    const creatorId = user.employee.id;

    // Validate assignee if provided
    let assigneeUser: { id: string; userId: string | null } | null = null;
    if (data.assigneeId) {
      const assigneeEmp = await db.employee.findUnique({
        where: { id: data.assigneeId },
        select: {
          id: true,
          userId: true,
          organizationId: true,
          managerId: true,
          department: { select: { code: true, name: true } },
          user: { select: { role: { select: { code: true, name: true } } } },
        },
      });

      if (!assigneeEmp) {
        throw new Error("Assignee employee not found");
      }

      let isCrossCompanyBorrowed = false;
      if (assigneeEmp.organizationId !== orgId) {
        const sec = await CrossCompanyResourceService.isEmployeeBorrowedIntoOrg(assigneeEmp.id, orgId);
        if (!sec.borrowed) {
          throw new Error("Assignee employee not found in organization");
        }
        isCrossCompanyBorrowed = true;
      }

      // CRM Hierarchy delegation validation
      this.validateAssignmentHierarchy(user, assigneeEmp, { isCrossCompanyBorrowed });

      assigneeUser = assigneeEmp;
    }

    const task = await db.task.create({
      data: {
        organizationId: orgId,
        departmentId: data.departmentId || null,
        title: data.title,
        description: data.description || null,
        priority: data.priority || "MEDIUM",
        status: "TODO",
        creatorId,
        assigneeId: data.assigneeId || null,
        dueDate: data.dueDate ? new Date(data.dueDate) : null,
        startDate: data.startDate ? new Date(data.startDate) : null,
        estimatedHours: data.estimatedHours ?? null,
        actualHours: data.actualHours ?? null,
        completionRate: data.completionRate ?? 0,
        dependencyId: data.dependencyId || null,
        operationId: data.operationId || null,
        relatedEmployeeId: data.relatedEmployeeId || null,
        relatedClientId: data.relatedClientId || null,
        relatedProjectId: data.relatedProjectId || null,
        attachments: data.attachments || null,
      },
      include: {
        organization: { select: { id: true, name: true, code: true, primaryColor: true } },
        creator: true,
        assignee: true,
        dependsOn: true,
      },
    });

    // Dispatch event & notification if assigned to another user
    if (assigneeUser && assigneeUser.userId && assigneeUser.userId !== user.id) {
      await EventBusService.publish({
        type: "TASK_ASSIGNED",
        organizationId: orgId,
        actorId: user.id,
        targetUserIds: [assigneeUser.userId],
        title: `Task Assigned: ${task.title}`,
        message: `${user.employee.firstName} ${user.employee.lastName} assigned you a new ${task.priority.toLowerCase()} priority task.`,
        priority: task.priority === "URGENT" ? "URGENT" : "NORMAL",
        actionUrl: "/app/tasks",
        metadata: { taskId: task.id, assignedBy: `${user.employee.firstName} ${user.employee.lastName}` },
        auditAction: "TASK_ASSIGNED",
      });
    }

    await AuditService.logMutation({
      actorId: user.id,
      action: "TASK_CREATED",
      entity: "Task",
      entityId: task.id,
      newValue: { title: task.title, priority: task.priority, assigneeId: task.assigneeId },
      metadata: { source: "task_service" },
    });

    return task;
  }

  /**
   * Update task status, fields, or completion state
   */
  static async updateTask(taskId: string, user: AuthenticatedUser, data: UpdateTaskInput) {
    if (user.roleCode === "SUPER_ADMIN") {
      throw new Error(
        "Forbidden: Super Admin operates with global read-only audit visibility and role assignment privileges. Operational business records cannot be modified by Super Admin."
      );
    }

    if (!user.employee) throw new Error("Authenticated user has no employee profile");

    const existing = await db.task.findUnique({
      where: { id: taskId },
      include: { creator: true, assignee: true },
    });

    if (!existing) throw new Error("Task not found");
    const userOrgId = this.getOrgId(user);
    const isAssignee = existing.assigneeId === user.employee.id;
    const isCreator = existing.creatorId === user.employee.id;
    if (existing.organizationId !== userOrgId && !isAssignee) {
      throw new Error("Unauthorized");
    }

    // Permission check
    if (!this.isManager(user) && !isAssignee && !isCreator) {
      throw new Error("Access Denied: You cannot modify this task");
    }

    const updatePayload: any = {};
    if (data.title !== undefined) updatePayload.title = data.title;
    if (data.description !== undefined) updatePayload.description = data.description;
    if (data.priority !== undefined) updatePayload.priority = data.priority;
    if (data.dueDate !== undefined) {
      updatePayload.dueDate = data.dueDate ? new Date(data.dueDate) : null;
    }
    if (data.startDate !== undefined) {
      updatePayload.startDate = data.startDate ? new Date(data.startDate) : null;
    }
    if (data.estimatedHours !== undefined) updatePayload.estimatedHours = data.estimatedHours;
    if (data.actualHours !== undefined) updatePayload.actualHours = data.actualHours;
    if (data.completionRate !== undefined) updatePayload.completionRate = data.completionRate;
    if (data.dependencyId !== undefined) updatePayload.dependencyId = data.dependencyId;
    if (data.operationId !== undefined) updatePayload.operationId = data.operationId;
    if (data.relatedEmployeeId !== undefined) updatePayload.relatedEmployeeId = data.relatedEmployeeId;
    if (data.relatedClientId !== undefined) updatePayload.relatedClientId = data.relatedClientId;
    if (data.relatedProjectId !== undefined) updatePayload.relatedProjectId = data.relatedProjectId;
    if (data.attachments !== undefined) updatePayload.attachments = data.attachments;

    // Handle status change
    if (data.status !== undefined) {
      updatePayload.status = data.status;
      if (data.status === "COMPLETED" && existing.status !== "COMPLETED") {
        updatePayload.completedAt = new Date();
      } else if (data.status !== "COMPLETED") {
        updatePayload.completedAt = null;
      }
    }

    // Handle re-assignment
    let newAssigneeNotified = false;
    if (data.assigneeId !== undefined && data.assigneeId !== existing.assigneeId) {
      if (existing.organizationId !== userOrgId) {
        throw new Error("Forbidden: Cross-company assignee cannot reassign a borrowed task");
      }
      if (data.assigneeId) {
        const newAssigneeEmp = await db.employee.findUnique({
          where: { id: data.assigneeId },
          select: {
            id: true,
            userId: true,
            organizationId: true,
            managerId: true,
            department: { select: { code: true, name: true } },
            user: { select: { role: { select: { code: true, name: true } } } },
          },
        });
        if (!newAssigneeEmp) {
          throw new Error("Assignee employee not found");
        }
        let isCrossCompanyBorrowed = false;
        if (newAssigneeEmp.organizationId !== existing.organizationId) {
          const sec = await CrossCompanyResourceService.isEmployeeBorrowedIntoOrg(
            newAssigneeEmp.id,
            existing.organizationId
          );
          if (!sec.borrowed) {
            throw new Error("Assignee employee not found in organization");
          }
          isCrossCompanyBorrowed = true;
        }
        this.validateAssignmentHierarchy(user, newAssigneeEmp, { isCrossCompanyBorrowed });
      }
      updatePayload.assigneeId = data.assigneeId || null;
      newAssigneeNotified = true;
    }

    const updated = await db.task.update({
      where: { id: taskId },
      data: updatePayload,
      include: {
        organization: { select: { id: true, name: true, code: true, primaryColor: true } },
        creator: true,
        assignee: true,
      },
    });

    // Notify on completion
    if (data.status === "COMPLETED" && existing.status !== "COMPLETED") {
      if (existing.creator.userId && existing.creator.userId !== user.id) {
        await EventBusService.publish({
          type: "TASK_COMPLETED",
          organizationId: existing.organizationId,
          actorId: user.id,
          targetUserIds: [existing.creator.userId],
          title: `Task Completed: ${updated.title}`,
          message: `${user.employee.firstName} ${user.employee.lastName} marked task as Completed.`,
          priority: "NORMAL",
          actionUrl: "/app/tasks",
          metadata: { taskId: updated.id },
        });
      }

      if (updated.operationId) {
        try {
          await db.operationActivity.create({
            data: {
              operationId: updated.operationId,
              type: "TASK_COMPLETED",
              description: `Task "${updated.title}" completed by ${user.employee.firstName} ${user.employee.lastName}`,
              performedById: user.employee.id,
            },
          });
        } catch {}
      }
    }

    // Notify if reassigned
    if (newAssigneeNotified && updated.assignee?.userId && updated.assignee.userId !== user.id) {
      await EventBusService.publish({
        type: "TASK_ASSIGNED",
        organizationId: existing.organizationId,
        actorId: user.id,
        targetUserIds: [updated.assignee.userId],
        title: `Task Re-Assigned: ${updated.title}`,
        message: `${user.employee.firstName} ${user.employee.lastName} assigned you this task.`,
        priority: updated.priority === "URGENT" ? "URGENT" : "NORMAL",
        actionUrl: "/app/tasks",
        metadata: { taskId: updated.id },
      });
    }

    return updated;
  }

  /**
   * Post a discussion comment on a task
   */
  static async addComment(taskId: string, user: AuthenticatedUser, content: string) {
    if (!user.employee) throw new Error("Authenticated user has no employee profile");

    const task = await db.task.findUnique({
      where: { id: taskId },
      include: { creator: true, assignee: true },
    });

    if (!task) throw new Error("Task not found");
    const userOrgId = this.getOrgId(user);
    const empId = user.employee.id;
    const isInvolved = task.creatorId === empId || task.assigneeId === empId;
    if (task.organizationId !== userOrgId && task.assigneeId !== empId) {
      throw new Error("Unauthorized");
    }

    const isLeadership = user.roleLevel >= 75 || ["SUPER_ADMIN", "ADMIN", "CEO", "CHAIRPERSON", "COO", "CTO", "CFO", "CMO"].includes(user.roleCode);
    const isSameDeptHead = user.roleCode === "DEPARTMENT_HEAD" && task.departmentId && task.departmentId === user.employee.departmentId;
    let isManagerOfAssignee = false;
    if (!isLeadership && !isSameDeptHead && !isInvolved && user.roleCode === "MANAGER" && task.assigneeId) {
      const subs = await RbacService.getSubordinateIds(empId);
      isManagerOfAssignee = subs.includes(task.assigneeId);
    }
    if (!isLeadership && !isSameDeptHead && !isInvolved && !isManagerOfAssignee) {
      throw new Error("Forbidden: You do not have permission to comment on this task");
    }

    const comment = await db.taskComment.create({
      data: {
        taskId,
        authorId: user.employee.id,
        content,
      },
      include: {
        author: {
          select: {
            id: true,
            firstName: true,
            lastName: true,
            designation: true,
            avatarUrl: true,
          },
        },
      },
    });

    // Notify counterpart (if author is assignee, notify creator; if author is creator, notify assignee)
    const targetUserIds: string[] = [];
    if (task.assignee?.userId && task.assignee.userId !== user.id) {
      targetUserIds.push(task.assignee.userId);
    }
    if (task.creator.userId && task.creator.userId !== user.id && !targetUserIds.includes(task.creator.userId)) {
      targetUserIds.push(task.creator.userId);
    }

    if (targetUserIds.length > 0) {
      await EventBusService.publish({
        type: "SYSTEM",
        organizationId: task.organizationId,
        actorId: user.id,
        targetUserIds,
        title: `New Comment on: ${task.title}`,
        message: `${user.employee.firstName} ${user.employee.lastName}: "${content.slice(0, 80)}${content.length > 80 ? "..." : ""}"`,
        actionUrl: "/app/tasks",
        metadata: { taskId: task.id, commentId: comment.id },
      });
    }

    return comment;
  }
}
