import { NextRequest } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import { resolveAuthorizedOrgId } from "@/lib/scope-guard";
import { AnnouncementService } from "@/services/announcement.service";
import { successResponse, errorResponse } from "@/lib/api-response";

export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const user = await getCurrentUser();
    if (!user || !user.employee) {
      return errorResponse("Unauthorized", "UNAUTHORIZED", 401);
    }
    const orgId = resolveAuthorizedOrgId(user);

    const { id } = await params;
    const read = await AnnouncementService.markAnnouncementRead(id, user.employee.id, orgId);

    return successResponse({ read }, 200);
  } catch (error: any) {
    console.error("POST /api/communications/announcements/[id]/read error:", error);
    const status = error.message?.includes("not found") ? 404 : 500;
    return errorResponse(error.message || "Failed to mark announcement as read", status === 404 ? "NOT_FOUND" : "INTERNAL_ERROR", status);
  }
}

export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const user = await getCurrentUser();
    if (!user || !user.employee) {
      return errorResponse("Unauthorized", "UNAUTHORIZED", 401);
    }

    const statsRoles = ["SUPER_ADMIN", "CEO", "CHAIRPERSON", "ADMIN", "HR", "HR_MANAGER", "COO", "CTO", "CFO", "CMO", "DEPARTMENT_HEAD"];
    if (!statsRoles.includes(user.roleCode)) {
      return errorResponse("Forbidden: Insufficient permissions to view announcement read statistics", "FORBIDDEN", 403);
    }
    const orgId = resolveAuthorizedOrgId(user);

    const { id } = await params;
    const stats = await AnnouncementService.getAnnouncementReadStats(id, orgId);

    return successResponse(stats, 200);
  } catch (error: any) {
    console.error("GET /api/communications/announcements/[id]/read error:", error);
    return errorResponse(error.message || "Failed to get read statistics", "INTERNAL_ERROR", 500);
  }
}
