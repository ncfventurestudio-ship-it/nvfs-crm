import { NextRequest } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import { resolveAuthorizedOrgId, TenantIsolationError } from "@/lib/scope-guard";
import { AuditService } from "@/services/audit.service";
import { successResponse, errorResponse } from "@/lib/api-response";

export async function GET(req: NextRequest) {
  try {
    const user = await getCurrentUser();
    if (!user || !user.isActive) {
      return errorResponse("Unauthorized", "UNAUTHORIZED", 401);
    }

    // Restrict audit trail strictly to privileged leadership
    if (!["SUPER_ADMIN", "ADMIN", "CHAIRPERSON", "CEO"].includes(user.roleCode)) {
      return errorResponse("Forbidden: Insufficient privileges to inspect audit trail", "FORBIDDEN", 403);
    }

    const { searchParams } = new URL(req.url);
    const limit = Math.min(Math.max(Number(searchParams.get("limit") || 50) || 50, 1), 100);
    const entity = searchParams.get("entity") || undefined;

    const organizationId =
      user.roleCode === "SUPER_ADMIN"
        ? searchParams.get("organizationId") || undefined
        : resolveAuthorizedOrgId(user);

    const logs = await AuditService.getLogs({ limit, entity, organizationId });
    return successResponse(logs);
  } catch (error) {
    if (error instanceof TenantIsolationError) {
      return errorResponse(error.message, "FORBIDDEN", 403);
    }
    console.error("[Audit Fetch Error]:", error);
    return errorResponse("Failed to retrieve audit trail", "INTERNAL_ERROR", 500);
  }
}
