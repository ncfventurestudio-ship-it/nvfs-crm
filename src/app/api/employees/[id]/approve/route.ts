import { NextRequest } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import { enforceCompanyIsolation, TenantIsolationError } from "@/lib/scope-guard";
import { db } from "@/lib/db";
import { successResponse, errorResponse } from "@/lib/api-response";
import { EmployeeOnboardingService } from "@/services/employee-onboarding.service";
import { z } from "zod";

const approveSchema = z.object({
  action: z.enum(["APPROVE", "REJECT"]).optional().default("APPROVE"),
  approvalNotes: z.string().optional().default("Employee profile and credentials approved by HR"),
});

export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const user = await getCurrentUser();
    if (!user) {
      return errorResponse("Unauthorized", "UNAUTHORIZED", 401);
    }

    // Role check: Only HR, Super Admin, Admin, or CEO can approve onboarding
    const isHrOrAdmin = ["SUPER_ADMIN", "ADMIN", "CEO", "CHAIRPERSON", "HR"].includes(user.roleCode);
    if (!isHrOrAdmin) {
      return errorResponse("Forbidden: Only HR or Admins can approve and activate employee profiles", "FORBIDDEN", 403);
    }

    const { id } = await params;
    const target = await db.employee.findUnique({ where: { id }, select: { organizationId: true } });
    if (!target) {
      return errorResponse("Employee not found", "NOT_FOUND", 404);
    }
    enforceCompanyIsolation(user, target.organizationId);

    const body = await req.json().catch(() => ({}));
    const parse = approveSchema.safeParse(body);

    const approverName = `${user.employee?.firstName || ""} ${user.employee?.lastName || ""}`.trim() || user.email;
    const action = parse.success ? parse.data.action : "APPROVE";
    const notes = parse.success ? parse.data.approvalNotes : "Approved by HR";

    if (action === "REJECT") {
      const updatedEmployee = await EmployeeOnboardingService.rejectEmployeeOnboarding(
        id,
        user.id,
        approverName,
        notes || "Please update your profile details and resubmit."
      );
      return successResponse({
        message: "Profile returned to employee for updates",
        employee: updatedEmployee,
      });
    }

    const activatedEmployee = await EmployeeOnboardingService.approveAndActivateEmployee(
      id,
      user.id,
      approverName,
      notes
    );

    return successResponse({
      message: "Employee successfully approved and activated into active roster",
      employee: activatedEmployee,
    });
  } catch (error: any) {
    if (error instanceof TenantIsolationError) {
      return errorResponse(error.message, "FORBIDDEN", 403);
    }
    console.error("[Employee Approval Error]:", error);
    return errorResponse("Failed to approve employee", "INTERNAL_ERROR", 500);
  }
}
