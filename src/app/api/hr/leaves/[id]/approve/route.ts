import { NextRequest } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import { LeaveService } from "@/services/leave.service";
import { RbacService } from "@/services/rbac.service";
import { enforceCompanyIsolation, TenantIsolationError } from "@/lib/scope-guard";
import { db } from "@/lib/db";
import { successResponse, errorResponse } from "@/lib/api-response";

export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const user = await getCurrentUser();
    if (!user) {
      return errorResponse("Unauthorized", "UNAUTHORIZED", 401);
    }

    const { id } = await params;
    const leaveReq = await db.leaveRequest.findUnique({
      where: { id },
      include: { employee: { select: { id: true, organizationId: true, departmentId: true, managerId: true } } },
    });
    if (!leaveReq) {
      return errorResponse("Leave request not found", "NOT_FOUND", 404);
    }

    enforceCompanyIsolation(user, leaveReq.employee.organizationId);

    const approverEmployeeId = user.employee?.id || user.id;
    if (leaveReq.employeeId === approverEmployeeId && user.roleCode !== "SUPER_ADMIN") {
      return errorResponse("Forbidden: You cannot approve your own leave request", "FORBIDDEN", 403);
    }

    const isHrOrExec = ["SUPER_ADMIN", "ADMIN", "CEO", "CHAIRPERSON", "HR", "COO", "CFO"].includes(user.roleCode);
    const isDeptHead =
      user.roleCode === "DEPARTMENT_HEAD" &&
      Boolean(user.employee?.departmentId && user.employee.departmentId === leaveReq.employee.departmentId);
    const isManager =
      ["MANAGER", "TEAM_LEAD"].includes(user.roleCode) &&
      Boolean(user.employee?.id) &&
      (leaveReq.employee.managerId === user.employee!.id ||
        (await RbacService.getSubordinateIds(user.employee!.id)).includes(leaveReq.employeeId));

    if (!isHrOrExec && !isDeptHead && !isManager) {
      return errorResponse("Forbidden: Insufficient privileges to approve this leave request", "FORBIDDEN", 403);
    }

    const body = await req.json().catch(() => ({}));
    const notes = typeof body.notes === "string" ? body.notes : "Approved";

    const updated = await LeaveService.approveLeaveRequest(id, approverEmployeeId, notes);
    return successResponse(updated);
  } catch (error: any) {
    if (error instanceof TenantIsolationError) {
      return errorResponse(error.message, "FORBIDDEN", 403);
    }
    console.error("[Leave Approve Error]:", error);
    return errorResponse(error.message || "Failed to approve leave request", "BAD_REQUEST", 400);
  }
}
