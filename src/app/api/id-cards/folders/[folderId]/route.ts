import { NextRequest } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import { resolveAuthorizedOrgId } from "@/lib/scope-guard";
import { successResponse, errorResponse } from "@/lib/api-response";
import { canManageIdCardDrive, IdCardDriveService } from "@/services/id-card-drive.service";
import { z } from "zod";

const updateFolderSchema = z.object({
  name: z.string().trim().min(1).max(120).optional(),
  color: z.string().max(32).optional(),
  parentId: z.string().nullable().optional(),
});

export async function PATCH(
  req: NextRequest,
  { params }: { params: Promise<{ folderId: string }> }
) {
  try {
    const user = await getCurrentUser();
    if (!user) return errorResponse("Unauthorized", "UNAUTHORIZED", 401);

    const orgId = resolveAuthorizedOrgId(user, req.nextUrl.searchParams.get("organizationId"));
    const { folderId } = await params;

    const body = await req.json();
    const parse = updateFolderSchema.safeParse(body);
    if (!parse.success) {
      return errorResponse(parse.error.issues[0].message, "VALIDATION_ERROR", 400);
    }

    const updated = await IdCardDriveService.updateFolder(orgId, folderId, parse.data);
    return successResponse(updated);
  } catch (error: unknown) {
    console.error("[ID Card Folder PATCH Error]:", error);
    return errorResponse(error instanceof Error ? error.message : "Failed to update folder", "BAD_REQUEST", 400);
  }
}

export async function DELETE(
  req: NextRequest,
  { params }: { params: Promise<{ folderId: string }> }
) {
  try {
    const user = await getCurrentUser();
    if (!user) return errorResponse("Unauthorized", "UNAUTHORIZED", 401);

    if (!canManageIdCardDrive(user)) {
      return errorResponse("Forbidden: Only HR, Managers, or Admins can delete folders", "FORBIDDEN", 403);
    }

    const orgId = resolveAuthorizedOrgId(user, req.nextUrl.searchParams.get("organizationId"));
    const { folderId } = await params;

    const result = await IdCardDriveService.deleteFolder(orgId, folderId);
    return successResponse(result);
  } catch (error: unknown) {
    console.error("[ID Card Folder DELETE Error]:", error);
    return errorResponse(error instanceof Error ? error.message : "Failed to delete folder", "BAD_REQUEST", 400);
  }
}
