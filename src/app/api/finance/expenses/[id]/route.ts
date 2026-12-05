import { NextRequest } from "next/server";
import { getCurrentUser, isFinanceAuthorized } from "@/lib/auth";
import { resolveAuthorizedOrgId } from "@/lib/scope-guard";
import { db } from "@/lib/db";
import { successResponse, errorResponse } from "@/lib/api-response";

export async function GET(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await context.params;
    const user = await getCurrentUser();
    if (!user || !user.employee) return errorResponse("Unauthorized", "UNAUTHORIZED", 401);
    const orgId = resolveAuthorizedOrgId(user);

    const expense = await db.expense.findUnique({
      where: { id },
      include: {
        employee: true,
        department: true,
        approver: true,
        transactions: true,
      },
    });

    if (!expense || expense.organizationId !== orgId) {
      return errorResponse("Expense not found", "NOT_FOUND", 404);
    }

    const isSelf = expense.employeeId === user.employee.id;
    const isFinOrExec =
      isFinanceAuthorized(user, false) ||
      ["SUPER_ADMIN", "ADMIN", "CEO", "CHAIRPERSON", "CFO"].includes(user.roleCode);
    const isDeptOrMgr =
      (user.roleCode === "DEPARTMENT_HEAD" || user.roleCode === "MANAGER") &&
      (expense.departmentId === user.employee.departmentId ||
        expense.employee?.managerId === user.employee.id);

    if (!isSelf && !isFinOrExec && !isDeptOrMgr) {
      return errorResponse("Forbidden: You do not have permission to view this expense", "FORBIDDEN", 403);
    }

    return successResponse(expense);
  } catch (error: any) {
    console.error("[Expense Detail GET Error]:", error);
    return errorResponse(error.message || "Failed to retrieve expense", "INTERNAL_ERROR", 500);
  }
}
