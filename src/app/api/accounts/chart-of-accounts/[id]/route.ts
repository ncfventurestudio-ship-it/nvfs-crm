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

    const existing = await db.account.findFirst({ where: { id, organizationId: orgId } });
    if (!existing) return errorResponse("Account not found", "NOT_FOUND", 404);

    const updated = await db.account.update({
      where: { id },
      data: {
        ...(body.name !== undefined ? { name: body.name } : {}),
        ...(body.description !== undefined ? { description: body.description } : {}),
        ...(body.balance !== undefined && Number.isFinite(Number(body.balance))
          ? { balance: Number(body.balance) }
          : {}),
        ...(body.isActive !== undefined ? { isActive: Boolean(body.isActive) } : {}),
      },
    });
    return successResponse(updated);
  } catch (error: any) {
    return errorResponse(error.message || "Failed to update account", "INTERNAL_ERROR", 500);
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

    const existing = await db.account.findFirst({
      where: { id, organizationId: orgId },
      include: { journalLines: { select: { id: true }, take: 1 } },
    });
    if (!existing) return errorResponse("Account not found", "NOT_FOUND", 404);
    if (existing.isSystem) {
      return errorResponse("System Chart of Accounts entries cannot be deleted", "BAD_REQUEST", 400);
    }
    if (existing.journalLines.length > 0) {
      return errorResponse("Cannot delete an account with posted journal lines", "CONFLICT", 409);
    }

    await db.account.delete({ where: { id } });
    return successResponse({ deleted: true, id });
  } catch (error: any) {
    return errorResponse(error.message || "Failed to delete account", "INTERNAL_ERROR", 500);
  }
}
