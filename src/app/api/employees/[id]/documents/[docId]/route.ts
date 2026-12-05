import { NextRequest } from "next/server";
import { getCurrentUser, isHrOrAdmin } from "@/lib/auth";
import { resolveAuthorizedOrgId } from "@/lib/scope-guard";
import { resolveSafeEmployeeDocPath } from "@/lib/file-security";
import { successResponse, errorResponse } from "@/lib/api-response";
import { EmployeeOnboardingService } from "@/services/employee-onboarding.service";
import { db } from "@/lib/db";
import { z } from "zod";
import fs from "fs/promises";

const verifySchema = z.object({
  status: z.enum(["VERIFIED", "REJECTED"]),
  notes: z.string().optional().default(""),
});

export async function PATCH(
  req: NextRequest,
  { params }: { params: Promise<{ id: string; docId: string }> }
) {
  try {
    const user = await getCurrentUser();
    if (!user) {
      return errorResponse("Unauthorized", "UNAUTHORIZED", 401);
    }

    if (!isHrOrAdmin(user)) {
      return errorResponse("Forbidden: Only HR or Admins can verify documents", "FORBIDDEN", 403);
    }

    const { id, docId } = await params;
    const targetEmp = await db.employee.findUnique({
      where: { id },
      select: { id: true, organizationId: true },
    });
    if (!targetEmp) {
      return errorResponse("Employee not found", "NOT_FOUND", 404);
    }
    if (user.roleCode !== "SUPER_ADMIN" && targetEmp.organizationId !== resolveAuthorizedOrgId(user)) {
      return errorResponse("Forbidden: Cross-company document verification denied", "FORBIDDEN", 403);
    }

    const existingDoc = await db.employeeDocument.findFirst({
      where: { id: docId, employeeId: id },
    });
    if (!existingDoc) {
      return errorResponse("Document not found for this employee", "NOT_FOUND", 404);
    }

    const body = await req.json();
    const parse = verifySchema.safeParse(body);

    if (!parse.success) {
      return errorResponse(parse.error.issues[0].message, "VALIDATION_ERROR", 400);
    }

    const verifierName = `${user.employee?.firstName || ""} ${user.employee?.lastName || ""}`.trim() || user.email;

    const doc = await EmployeeOnboardingService.verifyDocument(
      docId,
      parse.data.status,
      parse.data.notes,
      user.id,
      verifierName
    );

    return successResponse(doc);
  } catch (error: any) {
    console.error("[Employee Document Verify PATCH Error]:", error);
    return errorResponse(error.message || "Failed to verify document", "INTERNAL_ERROR", 500);
  }
}

export async function DELETE(
  req: NextRequest,
  { params }: { params: Promise<{ id: string; docId: string }> }
) {
  try {
    const user = await getCurrentUser();
    if (!user) {
      return errorResponse("Unauthorized", "UNAUTHORIZED", 401);
    }

    const { id, docId } = await params;
    const isSelf = user.employee?.id === id;
    if (!isSelf && !isHrOrAdmin(user)) {
      return errorResponse("Forbidden: You do not have permission to delete this document", "FORBIDDEN", 403);
    }

    const targetEmp = await db.employee.findUnique({
      where: { id },
      select: { id: true, organizationId: true },
    });
    if (!targetEmp) {
      return errorResponse("Employee not found", "NOT_FOUND", 404);
    }
    if (user.roleCode !== "SUPER_ADMIN" && targetEmp.organizationId !== resolveAuthorizedOrgId(user)) {
      return errorResponse("Forbidden: Cross-company document deletion denied", "FORBIDDEN", 403);
    }

    const existingDoc = await db.employeeDocument.findFirst({
      where: { id: docId, employeeId: id },
    });
    if (!existingDoc) {
      return errorResponse("Document not found", "NOT_FOUND", 404);
    }

    const safeFilePath = resolveSafeEmployeeDocPath(existingDoc.fileUrl, id);
    if (safeFilePath) {
      try {
        await fs.unlink(safeFilePath);
      } catch {
        // Continue even if file already removed
      }
    }

    await db.employeeDocument.delete({
      where: { id: docId, employeeId: id },
    });

    const dossier = await EmployeeOnboardingService.getEmployeeDossier(id);

    return successResponse({ deleted: true, dossier });
  } catch (error: any) {
    console.error("[Employee Document DELETE Error]:", error);
    return errorResponse(error.message || "Failed to delete document", "INTERNAL_ERROR", 500);
  }
}
