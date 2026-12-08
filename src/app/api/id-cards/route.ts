import { NextRequest } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import { resolveAuthorizedOrgId } from "@/lib/scope-guard";
import { successResponse, errorResponse } from "@/lib/api-response";
import { db } from "@/lib/db";
import { sanitizeSegment } from "@/lib/file-security";
import {
  ID_CARD_STORAGE_ROOT,
  MAX_ID_CARD_BYTES,
  validateIdCardUpload,
} from "@/lib/id-card-storage";
import { IdCardDriveService } from "@/services/id-card-drive.service";
import { AuditService } from "@/services/audit.service";
import fs from "fs/promises";
import path from "path";

export async function GET(req: NextRequest) {
  try {
    const user = await getCurrentUser();
    if (!user) {
      return errorResponse("Unauthorized", "UNAUTHORIZED", 401);
    }

    const searchParams = req.nextUrl.searchParams;
    const orgId = resolveAuthorizedOrgId(user, searchParams.get("organizationId"));

    const folderId = searchParams.get("folderId") || null;
    const search = searchParams.get("search") || "";
    const viewParam = searchParams.get("view") || "drive";
    const sortParam = searchParams.get("sort") || "newest";
    const includeEmployees = searchParams.get("includeEmployees") === "1";

    const view = ["drive", "all", "starred", "images", "pdfs"].includes(viewParam)
      ? (viewParam as "drive" | "all" | "starred" | "images" | "pdfs")
      : "drive";

    const sort = ["newest", "oldest", "name", "scans", "size"].includes(sortParam)
      ? (sortParam as "newest" | "oldest" | "name" | "scans" | "size")
      : "newest";

    const driveData = await IdCardDriveService.listDrive(orgId, {
      folderId,
      search,
      view,
      sort,
    });

    let employees: Array<{
      id: string;
      employeeNumber: string;
      firstName: string;
      lastName: string;
      designation: string;
      departmentName: string | null;
    }> = [];

    if (includeEmployees) {
      const empRows = await db.employee.findMany({
        where: { organizationId: orgId },
        select: {
          id: true,
          employeeNumber: true,
          firstName: true,
          lastName: true,
          designation: true,
          department: { select: { name: true } },
        },
        orderBy: [{ firstName: "asc" }, { lastName: "asc" }],
      });
      employees = empRows.map((e) => ({
        id: e.id,
        employeeNumber: e.employeeNumber,
        firstName: e.firstName,
        lastName: e.lastName,
        designation: e.designation,
        departmentName: e.department?.name || null,
      }));
    }

    return successResponse({
      ...driveData,
      ...(includeEmployees ? { employees } : {}),
    });
  } catch (error: unknown) {
    console.error("[ID Cards GET Error]:", error);
    const err = error as { statusCode?: number; message?: string };
    const status = err?.statusCode === 403 ? 403 : 500;
    return errorResponse(err?.message || "Failed to load ID Card Drive", status === 403 ? "FORBIDDEN" : "INTERNAL_ERROR", status);
  }
}

export async function POST(req: NextRequest) {
  try {
    const user = await getCurrentUser();
    if (!user) {
      return errorResponse("Unauthorized", "UNAUTHORIZED", 401);
    }

    const contentType = req.headers.get("content-type") || "";
    if (!contentType.includes("multipart/form-data")) {
      return errorResponse("Expected multipart/form-data upload", "VALIDATION_ERROR", 400);
    }

    const formData = await req.formData();
    const orgId = resolveAuthorizedOrgId(user, (formData.get("organizationId") as string) || null);

    // Support both single "file" and multiple "files"
    const rawFiles: File[] = [];
    for (const entry of formData.getAll("files")) {
      if (entry instanceof File && entry.size > 0) rawFiles.push(entry);
    }
    const singleFile = formData.get("file");
    if (singleFile instanceof File && singleFile.size > 0 && rawFiles.length === 0) {
      rawFiles.push(singleFile);
    }

    if (rawFiles.length === 0) {
      return errorResponse("Please select at least one ID card image or PDF to upload", "VALIDATION_ERROR", 400);
    }

    const folderId = ((formData.get("folderId") as string) || "").trim() || null;
    const employeeId = ((formData.get("employeeId") as string) || "").trim() || null;
    const customTitle = ((formData.get("title") as string) || "").trim();
    const holderName = ((formData.get("holderName") as string) || "").trim() || null;
    const cardNumber = ((formData.get("cardNumber") as string) || "").trim() || null;
    const department = ((formData.get("department") as string) || "").trim() || null;
    const notes = ((formData.get("notes") as string) || "").trim() || null;

    const safeOrgDir = sanitizeSegment(orgId);
    const targetDir = path.resolve(ID_CARD_STORAGE_ROOT, safeOrgDir);
    if (!targetDir.startsWith(ID_CARD_STORAGE_ROOT + path.sep)) {
      return errorResponse("Invalid storage directory path", "BAD_REQUEST", 400);
    }
    await fs.mkdir(targetDir, { recursive: true });

    const actorName =
      `${user.employee?.firstName || ""} ${user.employee?.lastName || ""}`.trim() || user.email;

    const createdFiles = [];
    const errors: Array<{ fileName: string; error: string }> = [];

    for (let idx = 0; idx < rawFiles.length; idx++) {
      const file = rawFiles[idx];
      const originalName = path.basename(file.name || `id-card-${idx + 1}`);

      if (file.size > MAX_ID_CARD_BYTES) {
        const receivedMb = (file.size / (1024 * 1024)).toFixed(2);
        errors.push({
          fileName: originalName,
          error: `Size (${receivedMb} MB) exceeds 25 MB limit.`,
        });
        continue;
      }

      const arrayBuffer = await file.arrayBuffer();
      const buffer = Buffer.from(arrayBuffer);

      const validation = validateIdCardUpload(originalName, file.type || "", buffer);
      if (!validation.ok) {
        errors.push({ fileName: originalName, error: validation.error });
        continue;
      }

      const baseSlug =
        sanitizeSegment(path.basename(originalName, path.extname(originalName))).slice(0, 50) || "id_card";
      const uniqueFileName = `${Date.now()}_${idx}_${baseSlug}${validation.ext}`;
      const targetPath = path.resolve(targetDir, uniqueFileName);

      if (!targetPath.startsWith(targetDir + path.sep)) {
        errors.push({ fileName: originalName, error: "Invalid file target path" });
        continue;
      }

      try {
        await fs.writeFile(targetPath, validation.processedBuffer);
      } catch {
        // Best-effort disk cache; authoritative bytes are stored permanently in DB fileData
      }
      const storagePath = `storage/id-cards/${safeOrgDir}/${uniqueFileName}`;
      const fileData = validation.processedBuffer.toString("base64");

      const fallbackTitle = path.basename(originalName, path.extname(originalName)).replace(/[_-]+/g, " ").trim() || originalName;
      const title = rawFiles.length === 1 && customTitle ? customTitle : fallbackTitle;

      const created = await IdCardDriveService.createFile(
        orgId,
        { id: user.id, name: actorName },
        {
          folderId,
          employeeId: rawFiles.length === 1 ? employeeId : null,
          title,
          holderName: rawFiles.length === 1 ? holderName : null,
          cardNumber: rawFiles.length === 1 ? cardNumber : null,
          department: rawFiles.length === 1 ? department : null,
          notes: rawFiles.length === 1 ? notes : null,
          fileName: originalName,
          storagePath,
          fileData,
          mimeType: validation.safeMime,
          fileExtension: validation.ext,
          fileKind: validation.kind,
          fileSize: validation.processedBuffer.length,
        }
      );

      createdFiles.push(created);

      await AuditService.logMutation({
        actorId: user.id,
        organizationId: orgId,
        action: "ID_CARD_UPLOADED",
        entity: "IdCardFile",
        entityId: created.id,
        newValue: {
          title: created.title,
          fileName: originalName,
          mimeType: validation.safeMime,
          shareToken: created.shareToken,
        },
      });
    }

    if (createdFiles.length === 0) {
      return errorResponse(
        errors[0]?.error || "Failed to upload ID card file(s)",
        "VALIDATION_ERROR",
        400,
        errors
      );
    }

    return successResponse(
      {
        uploaded: createdFiles,
        errors,
      },
      201
    );
  } catch (error: unknown) {
    console.error("[ID Cards POST Error]:", error);
    const err = error as { statusCode?: number; message?: string };
    const status = err?.statusCode === 403 ? 403 : 500;
    return errorResponse(err?.message || "Failed to upload ID card", status === 403 ? "FORBIDDEN" : "INTERNAL_ERROR", status);
  }
}
