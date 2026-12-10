import { NextRequest } from "next/server";
import { getCurrentUser, isFinanceAuthorized } from "@/lib/auth";
import { db } from "@/lib/db";
import { AccountsService } from "@/services/accounts.service";
import { reverseAndDeleteJournalEntry } from "@/lib/accounts-gl";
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

    const existing = await db.journalEntry.findFirst({
      where: { id, organizationId: orgId },
    });
    if (!existing) return errorResponse("Journal entry not found", "NOT_FOUND", 404);

    const updated = await db.journalEntry.update({
      where: { id },
      data: {
        ...(body.reference !== undefined ? { reference: body.reference } : {}),
        ...(body.notes !== undefined ? { notes: body.notes } : {}),
      },
      include: { lines: { include: { account: true } } },
    });
    return successResponse(updated);
  } catch (error: any) {
    return errorResponse(error.message || "Failed to update journal entry", "INTERNAL_ERROR", 500);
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

    const existing = await db.journalEntry.findFirst({
      where: { id, organizationId: orgId },
    });
    if (!existing) return errorResponse("Journal entry not found", "NOT_FOUND", 404);
    if (existing.sourceType !== "MANUAL") {
      return errorResponse(
        `System-generated journal (${existing.sourceType}) must be reversed via its source document`,
        "BAD_REQUEST",
        400
      );
    }

    await db.$transaction(async (tx) => {
      await reverseAndDeleteJournalEntry(tx, orgId, id);
    });

    return successResponse({ deleted: true, id });
  } catch (error: any) {
    return errorResponse(error.message || "Failed to delete journal entry", "INTERNAL_ERROR", 500);
  }
}
