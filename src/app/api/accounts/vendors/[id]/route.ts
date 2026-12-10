import { NextRequest } from "next/server";
import { getCurrentUser, isFinanceAuthorized } from "@/lib/auth";
import { db } from "@/lib/db";
import { AccountsService } from "@/services/accounts.service";
import { successResponse, errorResponse } from "@/lib/api-response";

export async function PATCH(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const user = await getCurrentUser();
    if (!user) return errorResponse("Unauthorized", "UNAUTHORIZED", 401);
    if (!isFinanceAuthorized(user, true)) {
      return errorResponse("Forbidden: Finance write permission required", "FORBIDDEN", 403);
    }
    const orgId = AccountsService.getOrgId(user);
    const { id } = await params;
    const body = await req.json();

    const existing = await db.vendor.findFirst({ where: { id, organizationId: orgId } });
    if (!existing) return errorResponse("Vendor not found", "NOT_FOUND", 404);

    const updated = await db.vendor.update({
      where: { id },
      data: {
        ...(body.displayName !== undefined ? { displayName: body.displayName } : {}),
        ...(body.legalName !== undefined ? { legalName: body.legalName } : {}),
        ...(body.email !== undefined ? { email: body.email } : {}),
        ...(body.phone !== undefined ? { phone: body.phone } : {}),
        ...(body.address !== undefined ? { address: body.address } : {}),
        ...(body.taxId !== undefined ? { taxId: body.taxId } : {}),
        ...(body.paymentTerms !== undefined ? { paymentTerms: body.paymentTerms } : {}),
        ...(body.status !== undefined ? { status: body.status } : {}),
      },
    });
    return successResponse(updated);
  } catch (error: any) {
    return errorResponse(error.message || "Failed to update vendor", "INTERNAL_ERROR", 500);
  }
}

export async function DELETE(
  _req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const user = await getCurrentUser();
    if (!user) return errorResponse("Unauthorized", "UNAUTHORIZED", 401);
    if (!isFinanceAuthorized(user, true)) {
      return errorResponse("Forbidden: Finance write permission required", "FORBIDDEN", 403);
    }
    const orgId = AccountsService.getOrgId(user);
    const { id } = await params;

    const existing = await db.vendor.findFirst({
      where: { id, organizationId: orgId },
      include: { invoices: { select: { id: true }, take: 1 } },
    });
    if (!existing) return errorResponse("Vendor not found", "NOT_FOUND", 404);
    if (existing.invoices.length > 0) {
      return errorResponse(
        "Cannot delete vendor with existing bills. Delete bills first.",
        "CONFLICT",
        409
      );
    }

    await db.vendor.delete({ where: { id } });
    return successResponse({ deleted: true, id });
  } catch (error: any) {
    return errorResponse(error.message || "Failed to delete vendor", "INTERNAL_ERROR", 500);
  }
}
