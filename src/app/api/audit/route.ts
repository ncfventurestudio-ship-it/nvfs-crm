import { NextRequest } from "next/server";
import { getCurrentUser } from "@/lib/auth";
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
    const limit = Math.min(Number(searchParams.get("limit") || 50), 100);
    const entity = searchParams.get("entity") || undefined;

    const logs = await AuditService.getLogs({ limit, entity });
    return successResponse(logs);
  } catch (error) {
    console.error("[Audit Fetch Error]:", error);
    return errorResponse(
      "Failed to retrieve audit trail",
      "INTERNAL_ERROR",
      500,
      error instanceof Error ? error.message : "Unknown error"
    );
  }
}
