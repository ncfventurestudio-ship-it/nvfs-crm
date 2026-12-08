import { NextRequest } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import { resolveAuthorizedOrgId } from "@/lib/scope-guard";
import { successResponse, errorResponse } from "@/lib/api-response";
import { resolveSafeIdCardPath } from "@/lib/id-card-storage";
import { canModifyIdCardFile, IdCardDriveService } from "@/services/id-card-drive.service";
import { AuditService } from "@/services/audit.service";
import { z } from "zod";
import fs from "fs/promises";

const updateIdCardSchema = z.object({
  title: z.string().min(1).max(200).optional(),
  holderName: z.string().max(200).nullable().optional(),
  cardNumber: z.string().max(120).nullable().optional(),
  department: z.string().max(200).nullable().optional(),
  notes: z.string().max(2000).nullable().optional(),
  folderId: z.string().nullable().optional(),
  employeeId: z.string().nullable().optional(),
  isStarred: z.boolean().optional(),
  isPublicLinkEnabled: z.boolean().optional(),
  regenerateToken: z.boolean().optional(),
});

export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const user = await getCurrentUser();
    if (!user) return errorResponse("Unauthorized", "UNAUTHORIZED", 401);

    const orgId = resolveAuthorizedOrgId(user, req.nextUrl.searchParams.get("organizationId"));
    const { id } = await params;

    const item = await IdCardDriveService.getFileById(orgId, id);
    if (!item) return errorResponse("ID card not found", "NOT_FOUND", 404);

    return successResponse(item);
  } catch (error: unknown) {
    console.error("[ID Card GET Error]:", error);
    return errorResponse(error instanceof Error ? error.message : "Failed to load ID card", "INTERNAL_ERROR", 500);
  }
}

export async function PATCH(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const user = await getCurrentUser();
    if (!user) return errorResponse("Unauthorized", "UNAUTHORIZED", 401);

    const orgId = resolveAuthorizedOrgId(user, req.nextUrl.searchParams.get("organizationId"));
    const { id } = await params;

    const existing = await IdCardDriveService.getFileById(orgId, id);
    if (!existing) return errorResponse("ID card not found", "NOT_FOUND", 404);

    if (!canModifyIdCardFile(user, existing.uploadedById)) {
      return errorResponse("Forbidden: You do not have permission to edit this ID card", "FORBIDDEN", 403);
    }

    const body = await req.json();
    const parse = updateIdCardSchema.safeParse(body);
    if (!parse.success) {
      return errorResponse(parse.error.issues[0].message, "VALIDATION_ERROR", 400);
    }

    const updated = await IdCardDriveService.updateFile(orgId, id, parse.data);

    await AuditService.logMutation({
      actorId: user.id,
      organizationId: orgId,
      action: "ID_CARD_UPDATED",
      entity: "IdCardFile",
      entityId: id,
      previousValue: {
        title: existing.title,
        isPublicLinkEnabled: existing.isPublicLinkEnabled,
        folderId: existing.folderId,
      },
      newValue: {
        title: updated.title,
        isPublicLinkEnabled: updated.isPublicLinkEnabled,
        folderId: updated.folderId,
        shareToken: updated.shareToken,
      },
    });

    return successResponse(updated);
  } catch (error: unknown) {
    console.error("[ID Card PATCH Error]:", error);
    return errorResponse(error instanceof Error ? error.message : "Failed to update ID card", "BAD_REQUEST", 400);
  }
}

export async function DELETE(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const user = await getCurrentUser();
    if (!user) return errorResponse("Unauthorized", "UNAUTHORIZED", 401);

    const orgId = resolveAuthorizedOrgId(user, req.nextUrl.searchParams.get("organizationId"));
    const { id } = await params;

    const existing = await IdCardDriveService.getFileById(orgId, id);
    if (!existing) return errorResponse("ID card not found", "NOT_FOUND", 404);

    if (!canModifyIdCardFile(user, existing.uploadedById)) {
      return errorResponse("Forbidden: You do not have permission to delete this ID card", "FORBIDDEN", 403);
    }

    const deleted = await IdCardDriveService.deleteFile(orgId, id);
    const safePath = resolveSafeIdCardPath(deleted.storagePath, orgId);
    if (safePath) {
      try {
        await fs.unlink(safePath);
      } catch {
        // Ignore if file already missing on disk
      }
    }

    await AuditService.logMutation({
      actorId: user.id,
      organizationId: orgId,
      action: "ID_CARD_DELETED",
      entity: "IdCardFile",
      entityId: id,
      previousValue: { title: deleted.title, fileName: deleted.fileName },
    });

    return successResponse({ deleted: true, id });
  } catch (error: unknown) {
    console.error("[ID Card DELETE Error]:", error);
    return errorResponse(error instanceof Error ? error.message : "Failed to delete ID card", "BAD_REQUEST", 400);
  }
}
