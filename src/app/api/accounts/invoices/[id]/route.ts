import { NextRequest } from "next/server";
import { getCurrentUser, isFinanceAuthorized } from "@/lib/auth";
import { db } from "@/lib/db";
import { AccountsService } from "@/services/accounts.service";
import { reverseJournalEntriesForSource } from "@/lib/accounts-gl";
import { successResponse, errorResponse } from "@/lib/api-response";

export async function GET(
  _req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const user = await getCurrentUser();
    if (!user) return errorResponse("Unauthorized", "UNAUTHORIZED", 401);
    if (!isFinanceAuthorized(user, false)) {
      return errorResponse("Forbidden: Finance access required", "FORBIDDEN", 403);
    }
    const orgId = AccountsService.getOrgId(user);
    const { id } = await params;

    const invoice = await db.invoice.findFirst({
      where: { id, organizationId: orgId, invoiceType: { not: "VENDOR_PURCHASE" } },
      include: { client: true, items: true, payments: true },
    });
    if (!invoice) return errorResponse("Invoice not found", "NOT_FOUND", 404);
    return successResponse(invoice);
  } catch (error: any) {
    return errorResponse(error.message || "Failed to fetch invoice", "INTERNAL_ERROR", 500);
  }
}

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

    const existing = await db.invoice.findFirst({
      where: { id, organizationId: orgId, invoiceType: { not: "VENDOR_PURCHASE" } },
    });
    if (!existing) return errorResponse("Invoice not found", "NOT_FOUND", 404);

    const updated = await db.invoice.update({
      where: { id },
      data: {
        ...(body.dueDate ? { dueDate: new Date(body.dueDate) } : {}),
        ...(body.notes !== undefined ? { notes: body.notes } : {}),
        ...(body.terms !== undefined ? { terms: body.terms } : {}),
        ...(body.status && ["DRAFT", "SENT", "APPROVED", "OVERDUE"].includes(body.status)
          ? { status: body.status }
          : {}),
      },
      include: { client: true, items: true, payments: true },
    });
    return successResponse(updated);
  } catch (error: any) {
    return errorResponse(error.message || "Failed to update invoice", "INTERNAL_ERROR", 500);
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

    const existing = await db.invoice.findFirst({
      where: { id, organizationId: orgId, invoiceType: { not: "VENDOR_PURCHASE" } },
      include: { payments: { select: { id: true } } },
    });
    if (!existing) return errorResponse("Invoice not found", "NOT_FOUND", 404);
    if (existing.paidAmount > 0 || existing.payments.length > 0) {
      return errorResponse(
        "Cannot delete an invoice with recorded payments. Reverse its payments first.",
        "BAD_REQUEST",
        400
      );
    }

    await db.$transaction(async (tx) => {
      await reverseJournalEntriesForSource(tx, orgId, "INVOICE", id);
      await tx.invoice.delete({ where: { id } });
    });

    return successResponse({ deleted: true, id });
  } catch (error: any) {
    return errorResponse(error.message || "Failed to delete invoice", "INTERNAL_ERROR", 500);
  }
}
