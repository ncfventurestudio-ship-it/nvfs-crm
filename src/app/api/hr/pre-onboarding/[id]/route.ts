import { NextRequest } from "next/server";
import { db } from "@/lib/db";
import { getCurrentUser } from "@/lib/auth";
import { enforceCompanyIsolation, TenantIsolationError } from "@/lib/scope-guard";
import { successResponse, errorResponse } from "@/lib/api-response";
import { z } from "zod";

const updateSchema = z.object({
  status: z.enum(["PENDING_REVIEW", "APPROVED", "REJECTED", "ONBOARDED"]).optional(),
  createdEmployeeId: z.string().nullable().optional(),
  notes: z.string().max(1000).nullable().optional(),
});

export async function PATCH(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const user = await getCurrentUser();
    if (!user) {
      return errorResponse("Unauthorized", "UNAUTHORIZED", 401);
    }

    if (!["SUPER_ADMIN", "ADMIN", "CEO", "CHAIRPERSON", "HR"].includes(user.roleCode)) {
      return errorResponse("Forbidden: HR or Administrative privileges required", "FORBIDDEN", 403);
    }

    const { id } = await params;
    const existing = await db.preOnboardingSubmission.findUnique({ where: { id }, select: { id: true, organizationId: true } });
    if (!existing) {
      return errorResponse("Submission not found", "NOT_FOUND", 404);
    }
    enforceCompanyIsolation(user, existing.organizationId);

    const body = await req.json();
    const parse = updateSchema.safeParse(body);
    if (!parse.success) {
      return errorResponse(parse.error.issues[0].message, "VALIDATION_ERROR", 400);
    }

    const updated = await db.preOnboardingSubmission.update({
      where: { id },
      data: {
        ...(parse.data.status ? { status: parse.data.status } : {}),
        ...(parse.data.createdEmployeeId !== undefined ? { createdEmployeeId: parse.data.createdEmployeeId } : {}),
        ...(parse.data.notes !== undefined ? { notes: parse.data.notes } : {}),
        updatedAt: new Date(),
      },
    });

    return successResponse(updated);
  } catch (err: any) {
    if (err instanceof TenantIsolationError) {
      return errorResponse(err.message, "FORBIDDEN", 403);
    }
    console.error("[Update Pre-Onboarding Submission Error]:", err);
    return errorResponse("Failed to update submission", "INTERNAL_ERROR", 500);
  }
}

export async function DELETE(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const user = await getCurrentUser();
    if (!user) {
      return errorResponse("Unauthorized", "UNAUTHORIZED", 401);
    }

    if (!["SUPER_ADMIN", "ADMIN", "CEO", "CHAIRPERSON", "HR"].includes(user.roleCode)) {
      return errorResponse("Forbidden: HR or Administrative privileges required", "FORBIDDEN", 403);
    }

    const { id } = await params;
    const existing = await db.preOnboardingSubmission.findUnique({ where: { id }, select: { id: true, organizationId: true } });
    if (!existing) {
      return errorResponse("Submission not found", "NOT_FOUND", 404);
    }
    enforceCompanyIsolation(user, existing.organizationId);

    await db.preOnboardingSubmission.delete({
      where: { id },
    });

    return successResponse({ success: true, message: "Submission removed" });
  } catch (err: any) {
    if (err instanceof TenantIsolationError) {
      return errorResponse(err.message, "FORBIDDEN", 403);
    }
    console.error("[Delete Pre-Onboarding Submission Error]:", err);
    return errorResponse("Failed to delete submission", "INTERNAL_ERROR", 500);
  }
}
