import { db, isDbCircuitOpen, recordDbFailure } from "@/lib/db";
import { AuthenticatedUser } from "@/types";
import { isFinanceAuthorized, isOfflineDevAuthEnabled } from "@/lib/auth";
import { resolveAuthorizedOrgId } from "@/lib/scope-guard";
import { AccountsStore } from "@/lib/accounts-store";
import { AuditService } from "./audit.service";

export interface CreateExpenseInput {
  category: "TRAVEL" | "SOFTWARE_SUBSCRIPTION" | "HARDWARE_EQUIPMENT" | "OFFICE_SUPPLIES" | "MARKETING" | "MEALS_ENTERTAINMENT" | "CONSULTING" | "UTILITIES" | "OTHER";
  amount: number;
  currency?: string;
  date: string | Date;
  description: string;
  receiptUrl?: string;
  departmentId?: string;
}

export interface ExpenseFilters {
  category?: string;
  status?: string;
  departmentId?: string;
  employeeId?: string;
  scope?: "my" | "all";
}

export class ExpenseService {
  static isExecutive(user: AuthenticatedUser): boolean {
    const execRoles = ["SUPER_ADMIN", "CHAIRPERSON", "CEO", "CFO", "ADMIN"];
    return execRoles.includes(user.roleCode);
  }

  /**
   * Scoped query of employee expenses
   */
  static async getExpenses(user: AuthenticatedUser, filters?: ExpenseFilters) {
    if (!user.employee) throw new Error("User has no employee profile");
    const orgId = resolveAuthorizedOrgId(user);

    if (isDbCircuitOpen()) {
      if (isOfflineDevAuthEnabled()) return AccountsStore.getExpenses(orgId, filters?.category, filters?.status);
      throw new Error("Database temporarily unavailable");
    }

    const where: any = { organizationId: orgId };
    const isFinOrExec = this.isExecutive(user) || isFinanceAuthorized(user, false);
    const isDeptMgr = user.roleCode === "DEPARTMENT_HEAD" || user.roleCode === "MANAGER";

    if (filters?.scope === "my" || (!isFinOrExec && !isDeptMgr)) {
      where.employeeId = user.employee.id;
    } else if (!isFinOrExec && isDeptMgr) {
      // Managers / department heads are strictly scoped to their own department or direct reports
      where.OR = [
        ...(user.employee.departmentId ? [{ departmentId: user.employee.departmentId }] : []),
        { employee: { managerId: user.employee.id } },
        { employeeId: user.employee.id },
      ];
      if (filters?.employeeId) {
        where.employeeId = filters.employeeId;
      }
    } else {
      if (filters?.departmentId) {
        where.departmentId = filters.departmentId;
      }
      if (filters?.employeeId) {
        where.employeeId = filters.employeeId;
      }
    }

    if (filters?.category && filters.category !== "ALL") {
      where.category = filters.category;
    }
    if (filters?.status && filters.status !== "ALL") {
      where.status = filters.status;
    }

    try {
      return await db.expense.findMany({
        where,
        orderBy: { date: "desc" },
        include: {
          employee: { select: { id: true, firstName: true, lastName: true, employeeNumber: true } },
          department: { select: { id: true, name: true, code: true } },
          approver: { select: { id: true, firstName: true, lastName: true } },
        },
      });
    } catch (err) {
      recordDbFailure(err);
      if (isOfflineDevAuthEnabled()) return AccountsStore.getExpenses(orgId, filters?.category, filters?.status);
      throw err;
    }
  }

  /**
   * Submit or draft a new corporate expense
   */
  static async createExpense(user: AuthenticatedUser, data: CreateExpenseInput) {
    if (!user.employee) throw new Error("User has no employee profile");
    const orgId = resolveAuthorizedOrgId(user);

    if (data.amount <= 0) {
      throw new Error("Expense amount must be greater than zero");
    }

    const currentYear = new Date().getFullYear();

    if (isDbCircuitOpen()) {
      if (!isOfflineDevAuthEnabled()) throw new Error("Database temporarily unavailable");
      return AccountsStore.addExpense({
        id: `exp_${orgId}_${Date.now()}`,
        organizationId: orgId,
        expenseNumber: `EXP-${currentYear}-${Date.now().toString().slice(-4)}`,
        category: data.category,
        amount: data.amount,
        currency: data.currency || "INR",
        date: typeof data.date === "string" ? data.date : data.date.toISOString().split("T")[0],
        description: data.description.trim(),
        status: "PENDING_APPROVAL",
        paymentMethod: "CORPORATE_CARD",
        departmentName: "Operations",
        employee: { firstName: user.employee.firstName, lastName: user.employee.lastName },
        createdAt: new Date().toISOString(),
      });
    }

    try {
      const count = await db.expense.count({ where: { organizationId: orgId } });
      const expenseNumber = `EXP-${currentYear}-${(count + 1).toString().padStart(4, "0")}`;

      const departmentId = data.departmentId || user.employee.departmentId;
      if (!departmentId) throw new Error("Employee must be associated with a department");
      const dept = await db.department.findFirst({
        where: { id: departmentId, organizationId: orgId },
        select: { id: true },
      });
      if (!dept) throw new Error("Forbidden: Invalid department for organization");

      const expense = await db.expense.create({
        data: {
          organizationId: orgId,
          expenseNumber,
          employeeId: user.employee.id,
          departmentId,
          category: data.category,
          amount: data.amount,
          currency: data.currency || "INR",
          date: new Date(data.date),
          description: data.description.trim(),
          receiptUrl: data.receiptUrl || null,
          status: "SUBMITTED",
        },
        include: { employee: true, department: true },
      });

      return expense;
    } catch (err) {
      recordDbFailure(err);
      if (!isOfflineDevAuthEnabled()) throw err;
      return AccountsStore.addExpense({
        id: `exp_${orgId}_${Date.now()}`,
        organizationId: orgId,
        expenseNumber: `EXP-${currentYear}-${Date.now().toString().slice(-4)}`,
        category: data.category,
        amount: data.amount,
        currency: data.currency || "INR",
        date: typeof data.date === "string" ? data.date : data.date.toISOString().split("T")[0],
        description: data.description.trim(),
        status: "PENDING_APPROVAL",
        paymentMethod: "CORPORATE_CARD",
        departmentName: "Operations",
        employee: { firstName: user.employee.firstName, lastName: user.employee.lastName },
        createdAt: new Date().toISOString(),
      });
    }
  }

  /**
   * Review, Approve, Reject, or Disburse Payment for an Expense
   */
  static async transitionStatus(
    id: string,
    user: AuthenticatedUser,
    action: "REVIEW" | "APPROVE" | "REJECT" | "PAY",
    metadata?: { reason?: string; paymentMethod?: string; paymentReference?: string }
  ) {
    if (!user.employee) throw new Error("User has no employee profile");
    const orgId = resolveAuthorizedOrgId(user);

    const expense = await db.expense.findUnique({
      where: { id },
      include: { employee: true, department: true },
    });

    if (!expense || expense.organizationId !== orgId) {
      throw new Error("Expense not found or unauthorized");
    }

    const isFinOrExec = this.isExecutive(user) || isFinanceAuthorized(user, true);
    const isDeptOrMgr = user.roleCode === "DEPARTMENT_HEAD" || user.roleCode === "MANAGER";
    const isInDeptOrReport =
      expense.departmentId === user.employee.departmentId ||
      expense.employee?.managerId === user.employee.id;
    const isSelfExpense = expense.employeeId === user.employee.id;
    const isTopExec = ["SUPER_ADMIN", "CEO", "CHAIRPERSON"].includes(user.roleCode);

    const prevStatus = expense.status;
    let newStatus = prevStatus;
    let approverId = expense.approverId;
    let approvedAt = expense.approvedAt;
    let rejectionReason = expense.rejectionReason;
    let paidAt = expense.paidAt;
    let paymentMethod = expense.paymentMethod;
    let paymentReference = expense.paymentReference;

    switch (action) {
      case "REVIEW":
        if (expense.status !== "SUBMITTED") {
          throw new Error(`Cannot move expense with status ${expense.status} to under review`);
        }
        if (!isFinOrExec && !(isDeptOrMgr && isInDeptOrReport)) {
          throw new Error("Forbidden: You do not have permission to review this expense");
        }
        if (isSelfExpense && !isTopExec) {
          throw new Error("Forbidden: You cannot review your own expense claim");
        }
        newStatus = "UNDER_REVIEW";
        break;

      case "APPROVE":
        if (!["SUBMITTED", "UNDER_REVIEW"].includes(expense.status)) {
          throw new Error(`Cannot approve expense with status ${expense.status}`);
        }
        if (!isFinOrExec && !user.permissions.includes("expense.approve") && !(isDeptOrMgr && isInDeptOrReport)) {
          throw new Error("Forbidden: You do not have permission to approve corporate expenses");
        }
        if (isSelfExpense && !isTopExec) {
          throw new Error("Forbidden: You cannot self-approve your own expense claim");
        }
        newStatus = "APPROVED";
        approverId = user.employee.id;
        approvedAt = new Date();
        rejectionReason = null;
        break;

      case "REJECT":
        if (!["SUBMITTED", "UNDER_REVIEW"].includes(expense.status)) {
          throw new Error(`Cannot reject expense with status ${expense.status}`);
        }
        if (!isFinOrExec && !user.permissions.includes("expense.reject") && !(isDeptOrMgr && isInDeptOrReport)) {
          throw new Error("Forbidden: You do not have permission to reject expenses");
        }
        if (isSelfExpense && !isTopExec) {
          throw new Error("Forbidden: You cannot reject your own expense claim");
        }
        newStatus = "REJECTED";
        rejectionReason = metadata?.reason || "Rejected during expense review";
        break;

      case "PAY":
        if (expense.status !== "APPROVED") {
          throw new Error("Only approved expenses can be disbursed and marked as paid");
        }
        if (!isFinOrExec && !user.permissions.includes("finance.manage")) {
          throw new Error("Forbidden: Only finance officers can disburse expense payments");
        }
        newStatus = "PAID";
        paidAt = new Date();
        paymentMethod = metadata?.paymentMethod || "REIMBURSEMENT";
        paymentReference = metadata?.paymentReference || `REIMB-${Date.now().toString().slice(-6)}`;
        break;

      default:
        throw new Error(`Invalid action: ${action}`);
    }

    const updated = await db.$transaction(async (tx) => {
      const exp = await tx.expense.update({
        where: { id },
        data: {
          status: newStatus,
          approverId,
          approvedAt,
          rejectionReason,
          paidAt,
          paymentMethod,
          paymentReference,
        },
        include: { employee: true, department: true },
      });

      // If PAID, create Central Financial Transaction (OUTFLOW)
      if (action === "PAY") {
        const currentYear = new Date().getFullYear();
        const txCount = await tx.financialTransaction.count({ where: { organizationId: orgId } });
        const transactionNumber = `TXN-${currentYear}-${(txCount + 1).toString().padStart(4, "0")}`;

        await tx.financialTransaction.create({
          data: {
            organizationId: orgId,
            transactionNumber,
            type: "EXPENSE",
            direction: "OUTFLOW",
            sourceType: "EXPENSE",
            sourceId: expense.id,
            amount: expense.amount,
            currency: expense.currency,
            date: paidAt || new Date(),
            description: `Expense reimbursement for ${expense.employee.firstName} ${expense.employee.lastName} (${expense.description})`,
            reference: paymentReference,
            departmentId: expense.departmentId,
            createdById: user.employee!.id,
            expenseId: expense.id,
          },
        });
      }

      return exp;
    });

    await AuditService.log({
      actorId: user.id,
      action: `EXPENSE_${action}`,
      entity: "Expense",
      entityId: expense.id,
      previousValue: { status: prevStatus },
      newValue: { status: newStatus, reason: metadata?.reason },
    });

    return updated;
  }

  /**
   * Accounts Payable: Aggregates approved unpaid expenses & pending payroll obligations
   */
  static async getPayables(user: AuthenticatedUser) {
    if (!user.employee) throw new Error("User has no employee profile");
    const orgId = resolveAuthorizedOrgId(user);

    const approvedExpenses = await db.expense.findMany({
      where: { organizationId: orgId, status: "APPROVED" },
      orderBy: { date: "asc" },
      include: {
        employee: { select: { id: true, firstName: true, lastName: true } },
        department: { select: { id: true, name: true, code: true } },
      },
    });

    const pendingPayroll = await db.payrollPeriod.findMany({
      where: { organizationId: orgId, status: { in: ["APPROVED", "CALCULATED", "REVIEWED"] } },
      orderBy: { startDate: "asc" },
    });

    const totalExpensePayable = approvedExpenses.reduce((sum, e) => sum + e.amount, 0);
    const totalPayrollPayable = pendingPayroll.reduce((sum, p) => sum + p.totalNet, 0);
    const totalPayable = totalExpensePayable + totalPayrollPayable;

    return {
      totalPayable: Math.round(totalPayable),
      totalExpensePayable: Math.round(totalExpensePayable),
      totalPayrollPayable: Math.round(totalPayrollPayable),
      approvedExpenses,
      pendingPayroll,
    };
  }
}
