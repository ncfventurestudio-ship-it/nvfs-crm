import { NextRequest } from "next/server";
import { db } from "@/lib/db";
import { getTallyErrorStatus, requireTallyAccess, TALLY_PERMISSIONS } from "@/lib/tally-auth";
import { TallyInvoiceService } from "@/services/tally/tally-invoice.service";
import { errorResponse, successResponse } from "@/lib/api-response";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params;
    const companyId = new URL(req.url).searchParams.get("companyId");
    const { orgId } = await requireTallyAccess(TALLY_PERMISSIONS.VIEW, companyId);
    const inv = await db.tallyInvoiceImport.findFirst({ where: { id, organizationId: orgId } });
    if (!inv) return errorResponse("Imported invoice not found", "NOT_FOUND", 404);
    return successResponse(inv);
  } catch (err) {
    const e = getTallyErrorStatus(err);
    return errorResponse(e.message, e.code, e.status);
  }
}

export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params;
    const body = await req.json();

    if (body.action === "APPROVE_AND_GENERATE_VOUCHER") {
      const { orgId, user } = await requireTallyAccess(TALLY_PERMISSIONS.VOUCHER_APPROVE, body.companyId);
      const result = await TallyInvoiceService.approveAndGenerateVoucher(orgId, id, user);
      return successResponse(result);
    }

    const { orgId, user } = await requireTallyAccess(TALLY_PERMISSIONS.ENTRY_EDIT, body.companyId);
    const updated = await TallyInvoiceService.updateInvoiceReview(orgId, id, user, body);
    return successResponse(updated);
  } catch (err) {
    const e = getTallyErrorStatus(err);
    return errorResponse(e.message, e.code, e.status);
  }
}

export async function DELETE(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params;
    const companyId = new URL(req.url).searchParams.get("companyId");
    const { orgId } = await requireTallyAccess(TALLY_PERMISSIONS.ENTRY_EDIT, companyId);
    const existing = await db.tallyInvoiceImport.findFirst({ where: { id, organizationId: orgId } });
    if (!existing) return errorResponse("Imported invoice not found in active company", "NOT_FOUND", 404);
    if (existing.generatedVoucherId) {
      return errorResponse("Cannot delete invoice after voucher generation.", "CONFLICT", 409);
    }
    await db.tallyInvoiceImport.delete({ where: { id: existing.id } });
    return successResponse({ deleted: true, id: existing.id });
  } catch (err) {
    const e = getTallyErrorStatus(err);
    return errorResponse(e.message, e.code, e.status);
  }
}
