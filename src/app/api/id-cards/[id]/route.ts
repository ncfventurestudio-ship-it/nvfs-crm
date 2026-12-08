import { NextRequest } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import { resolveAuthorizedOrgId } from "@/lib/scope-guard";
import { successResponse, errorResponse } from "@/lib/api-response";
import {
  ID_CARD_STORAGE_ROOT,
  MAX_ID_CARD_BYTES,
  resolveSafeIdCardPath,
  validateIdCardUpload,
} from "@/lib/id-card-storage";
import { sanitizeSegment } from "@/lib/file-security";
import { canModifyIdCardFile, IdCardDriveService } from "@/services/id-card-drive.service";
import { AuditService } from "@/services/audit.service";
import { z } from "zod";
import fs from "fs/promises";
import path from "path";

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

export async function PUT(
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
      return errorResponse("Forbidden: You do not have permission to modify this ID card", "FORBIDDEN", 403);
    }

    const contentType = req.headers.get("content-type") || "";
    if (!contentType.includes("multipart/form-data")) {
      return errorResponse("Expected multipart/form-data upload", "VALIDATION_ERROR", 400);
    }

    const formData = await req.formData();
    const file = formData.get("file");
    if (!(file instanceof File) || file.size === 0) {
      return errorResponse("Please select a replacement image or PDF file", "VALIDATION_ERROR", 400);
    }

    if (file.size > MAX_ID_CARD_BYTES) {
      const receivedMb = (file.size / (1024 * 1024)).toFixed(2);
      return errorResponse(`Size (${receivedMb} MB) exceeds 25 MB limit.`, "VALIDATION_ERROR", 400);
    }

    const originalName = path.basename(file.name || "id-card");
    const buffer = Buffer.from(await file.arrayBuffer());
    const validation = validateIdCardUpload(originalName, file.type || "", buffer);
    if (!validation.ok) {
      return errorResponse(validation.error, "VALIDATION_ERROR", 400);
    }

    const safeOrgDir = sanitizeSegment(orgId);
    const targetDir = path.resolve(ID_CARD_STORAGE_ROOT, safeOrgDir);
    if (!targetDir.startsWith(ID_CARD_STORAGE_ROOT + path.sep)) {
      return errorResponse("Invalid storage directory path", "BAD_REQUEST", 400);
    }
    await fs.mkdir(targetDir, { recursive: true });

    const baseSlug =
      sanitizeSegment(path.basename(originalName, path.extname(originalName))).slice(0, 50) || "id_card";
    const uniqueFileName = `${Date.now()}_${baseSlug}${validation.ext}`;
    const targetPath = path.resolve(targetDir, uniqueFileName);
    if (!targetPath.startsWith(targetDir + path.sep)) {
      return errorResponse("Invalid file target path", "BAD_REQUEST", 400);
    }

    try {
      await fs.writeFile(targetPath, validation.processedBuffer);
    } catch {
      // Best-effort disk cache; authoritative bytes stored permanently in DB
    }

    const storagePath = `storage/id-cards/${safeOrgDir}/${uniqueFileName}`;
    const { updated, previousStoragePath } = await IdCardDriveService.replaceFileContent(orgId, id, {
      fileName: originalName,
      storagePath,
      fileData: validation.processedBuffer.toString("base64"),
      mimeType: validation.safeMime,
      fileExtension: validation.ext,
      fileKind: validation.kind,
      fileSize: validation.processedBuffer.length,
    });

    const oldPath = resolveSafeIdCardPath(previousStoragePath, orgId);
    if (oldPath && oldPath !== targetPath) {
      await fs.unlink(oldPath).catch(() => {});
    }

    await AuditService.logMutation({
      actorId: user.id,
      organizationId: orgId,
      action: "ID_CARD_FILE_REPLACED",
      entity: "IdCardFile",
      entityId: id,
      newValue: { fileName: originalName, mimeType: validation.safeMime, fileSize: validation.processedBuffer.length },
    });

    return successResponse(updated);
  } catch (error: unknown) {
    console.error("[ID Card PUT Error]:", error);
    return errorResponse(error instanceof Error ? error.message : "Failed to replace ID card file", "BAD_REQUEST", 400);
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
