import { NextRequest } from "next/server";
import { getCurrentUser, isHrOrAdmin, isOfflineDevAuthEnabled } from "@/lib/auth";
import { RbacService } from "@/services/rbac.service";
import { resolveAuthorizedOrgId } from "@/lib/scope-guard";
import {
  MAX_DOCUMENT_BYTES,
  EMPLOYEE_DOC_STORAGE_ROOT,
  sanitizeSegment,
  validateUploadFile,
  isSafeHttpUrl,
} from "@/lib/file-security";
import { successResponse, errorResponse } from "@/lib/api-response";
import { EmployeeOnboardingService } from "@/services/employee-onboarding.service";
import { db } from "@/lib/db";
import { EmployeeStore } from "@/lib/employee-store";
import { getOfflinePersonaEmployee } from "@/lib/offline-auth";
import { z } from "zod";
import fs from "fs/promises";
import path from "path";

const addDocJsonSchema = z.object({
  type: z.string().min(1, "Document type is required"),
  title: z.string().min(1, "Document title is required"),
  fileName: z.string().min(1, "File name is required"),
  fileUrl: z.string().min(1, "File content/URL is required"),
  fileSize: z.number().optional().default(1024),
  mimeType: z.string().optional().default("application/pdf"),
});

async function assertEmployeeDocAccess(user: NonNullable<Awaited<ReturnType<typeof getCurrentUser>>>, id: string, write = false) {
  let employee: any = null;
  try {
    employee = await db.employee.findUnique({
      where: { id },
      select: { id: true, organizationId: true },
    });
  } catch {
    if (isOfflineDevAuthEnabled()) {
      employee = EmployeeStore.getById(id) || EmployeeStore.findByEmailOrNumber(id) || getOfflinePersonaEmployee(id);
    }
  }
  if (!employee) return { ok: false as const, status: 404, error: "Employee not found" };

  if (user.roleCode !== "SUPER_ADMIN") {
    const orgId = resolveAuthorizedOrgId(user);
    if (employee.organizationId !== orgId) {
      return { ok: false as const, status: 403, error: "Forbidden: Cross-company document access denied" };
    }
  }

  if (write) {
    const isSelf = user.employee?.id === id;
    if (!isSelf && !isHrOrAdmin(user)) {
      return { ok: false as const, status: 403, error: "Forbidden: Only the employee or HR/Admin can upload documents" };
    }
  } else {
    const allowed = await RbacService.canAccessEmployee(user, id);
    if (!allowed) {
      return { ok: false as const, status: 403, error: "Forbidden: You do not have permission to view this employee's documents" };
    }
  }
  return { ok: true as const, employee };
}

export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const user = await getCurrentUser();
    if (!user) {
      return errorResponse("Unauthorized", "UNAUTHORIZED", 401);
    }

    const { id } = await params;
    const access = await assertEmployeeDocAccess(user, id, false);
    if (!access.ok) {
      return errorResponse(access.error, access.status === 404 ? "NOT_FOUND" : "FORBIDDEN", access.status);
    }

    let documents: any[] = [];
    try {
      documents = await db.employeeDocument.findMany({
        where: { employeeId: id },
        orderBy: { uploadedAt: "desc" },
      });
    } catch {
      if (!isOfflineDevAuthEnabled()) {
        return errorResponse("Failed to fetch documents", "INTERNAL_ERROR", 500);
      }
      const stored =
        EmployeeStore.getById(id) ||
        EmployeeStore.findByEmailOrNumber(id) ||
        getOfflinePersonaEmployee(id);
      documents = stored?.documents || [];
    }

    return successResponse(documents);
  } catch (error: any) {
    console.error("[Employee Documents GET Error]:", error);
    return errorResponse(error.message || "Failed to fetch documents", "INTERNAL_ERROR", 500);
  }
}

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
    const access = await assertEmployeeDocAccess(user, id, true);
    if (!access.ok) {
      return errorResponse(access.error, access.status === 404 ? "NOT_FOUND" : "FORBIDDEN", access.status);
    }

    const contentType = req.headers.get("content-type") || "";

    // 1. Handle Multipart Form-Data (Actual File Soft Copy Upload -> Private Storage outside public/)
    if (contentType.includes("multipart/form-data")) {
      const formData = await req.formData();
      const file = formData.get("file") as File | null;
      const type = (formData.get("type") as string) || "OTHER";
      const title = (formData.get("title") as string)?.trim() || (file ? file.name : "Document");

      if (!file) {
        return errorResponse("Please select a document file to upload", "VALIDATION_ERROR", 400);
      }

      if (file.size > MAX_DOCUMENT_BYTES) {
        const receivedMb = (file.size / (1024 * 1024)).toFixed(2);
        return errorResponse(
          `Document file size (${receivedMb} MB) exceeds maximum allowed limit of 10 MB.`,
          "FILE_TOO_LARGE",
          400
        );
      }

      const originalName = path.basename(file.name || "document.pdf");
      const arrayBuffer = await file.arrayBuffer();
      const buffer = Buffer.from(arrayBuffer);

      const validation = validateUploadFile(originalName, file.type || "", buffer);
      if (!validation.ok) {
        return errorResponse(validation.error, "INVALID_FILE_TYPE", 400);
      }

      const safeEmpId = sanitizeSegment(id);
      const baseName = sanitizeSegment(path.basename(originalName, validation.ext)).slice(0, 50) || "document";
      const uniqueFileName = `${Date.now()}_${baseName}${validation.ext}`;

      const targetDir = path.resolve(EMPLOYEE_DOC_STORAGE_ROOT, safeEmpId);
      if (!targetDir.startsWith(EMPLOYEE_DOC_STORAGE_ROOT + path.sep)) {
        return errorResponse("Invalid storage directory path", "BAD_REQUEST", 400);
      }
      await fs.mkdir(targetDir, { recursive: true });

      const targetFilePath = path.resolve(targetDir, uniqueFileName);
      if (!targetFilePath.startsWith(targetDir + path.sep)) {
        return errorResponse("Invalid file target path", "BAD_REQUEST", 400);
      }
      await fs.writeFile(targetFilePath, buffer);

      const fileUrl = `storage/employee-documents/${safeEmpId}/${uniqueFileName}`;

      const doc = await EmployeeOnboardingService.addDocument(id, {
        type,
        title,
        fileName: originalName,
        fileUrl,
        fileSize: file.size,
        mimeType: validation.safeMime,
      });

      return successResponse(doc, 201);
    }

    // 2. Handle JSON payload
    const body = await req.json();
    const parse = addDocJsonSchema.safeParse(body);

    if (!parse.success) {
      return errorResponse(parse.error.issues[0].message, "VALIDATION_ERROR", 400);
    }

    if (parse.data.fileSize && parse.data.fileSize > MAX_DOCUMENT_BYTES) {
      return errorResponse("Document file size exceeds maximum allowed limit of 10 MB.", "FILE_TOO_LARGE", 400);
    }

    if (!isSafeHttpUrl(parse.data.fileUrl)) {
      return errorResponse("Document URL must use http:// or https://", "VALIDATION_ERROR", 400);
    }

    const doc = await EmployeeOnboardingService.addDocument(id, parse.data);

    return successResponse(doc, 201);
  } catch (error: any) {
    console.error("[Employee Documents POST Error]:", error);
    return errorResponse(error.message || "Failed to upload document", "INTERNAL_ERROR", 500);
  }
}
