import { NextRequest } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import { resolveAuthorizedOrgId, TenantIsolationError } from "@/lib/scope-guard";
import { successResponse, errorResponse } from "@/lib/api-response";
import { CrossCompanyResourceService } from "@/services/cross-company-resource.service";

export async function POST(req: NextRequest) {
  try {
    const user = await getCurrentUser();
    if (!user || !user.employee) {
      return errorResponse("Unauthenticated", "UNAUTHORIZED", 401);
    }

    if (
      !["SUPER_ADMIN", "ADMIN", "CEO", "CHAIRPERSON", "HR", "COO", "CTO", "CFO", "CMO", "DEPARTMENT_HEAD", "MANAGER"].includes(
        user.roleCode
      ) &&
      (user.roleLevel ?? 0) < 30
    ) {
      return errorResponse("Forbidden: Insufficient privileges to submit cross-company resource requests", "FORBIDDEN", 403);
    }

    const body = await req.json();
    const { targetEmployeeId, title, description, durationDays, startDate, endDate, priority } =
      body;

    if (!targetEmployeeId || !title || !description) {
      return errorResponse(
        "Target employee, title, and description are required",
        "VALIDATION_ERROR",
        400
      );
    }

    const requestedOrgId =
      req.nextUrl.searchParams.get("organizationId") ||
      req.headers.get("x-company-id") ||
      body.organizationId;
    const targetOrgId = resolveAuthorizedOrgId(user, requestedOrgId);

    const result = await CrossCompanyResourceService.createBorrowRequest(
      user,
      {
        targetEmployeeId,
        title,
        description,
        durationDays: durationDays ? Number(durationDays) : 3,
        startDate,
        endDate,
        priority,
      },
      targetOrgId
    );

    return successResponse(result, 201);
  } catch (error: any) {
    if (error instanceof TenantIsolationError) {
      return errorResponse(error.message, "FORBIDDEN", 403);
    }
    console.error("[POST Cross-Company Borrow Error]:", error);
    return errorResponse(
      error.message || "Failed to submit cross-company borrow request",
      "REQUEST_ERROR",
      400
    );
  }
}
