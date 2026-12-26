import { NextRequest } from "next/server";
import { db } from "@/lib/db";
import { AuditService } from "@/services/audit.service";
import { getTallyErrorStatus, requireTallyAccess, TALLY_PERMISSIONS } from "@/lib/tally-auth";
import { TallyService } from "@/services/tally/tally.service";
import { errorResponse, successResponse } from "@/lib/api-response";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params;
    const companyId = new URL(req.url).searchParams.get("companyId");
    const { orgId } = await requireTallyAccess(TALLY_PERMISSIONS.VIEW, companyId);
    const voucher = await db.tallyVoucher.findFirst({ where: { id, organizationId: orgId } });
    if (!voucher) return errorResponse("Voucher not found in active company", "NOT_FOUND", 404);
    return successResponse(voucher);
  } catch (err) {
    const e = getTallyErrorStatus(err);
    return errorResponse(e.message, e.code, e.status);
  }
}

export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params;
    const body = await req.json();
    const action = (body.action || "").toUpperCase();

    if (action === "APPROVE") {
      const { orgId, user } = await requireTallyAccess(TALLY_PERMISSIONS.VOUCHER_APPROVE, body.companyId);
      const existing = await db.tallyVoucher.findFirst({ where: { id, organizationId: orgId } });
      if (!existing) return errorResponse("Voucher not found", "NOT_FOUND", 404);
      if (!["DRAFT", "PENDING_APPROVAL", "REJECTED"].includes(existing.status)) {
        return errorResponse(`Cannot approve voucher in '${existing.status}' status`, "BAD_REQUEST", 400);
      }
      const updated = await db.tallyVoucher.update({
        where: { id: existing.id },
        data: {
          status: "APPROVED",
          approvedById: user.id,
          approvedByName: user.email,
          approvedAt: new Date(),
          rejectionReason: null,
        },
      });
      await AuditService.logMutation({
        actorId: user.id,
        organizationId: orgId,
        action: "TALLY_VOUCHER_APPROVED",
        entity: "TallyVoucher",
        entityId: updated.id,
      });
      return successResponse(updated);
    }

    if (action === "REJECT") {
      const { orgId, user } = await requireTallyAccess(TALLY_PERMISSIONS.VOUCHER_APPROVE, body.companyId);
      const existing = await db.tallyVoucher.findFirst({ where: { id, organizationId: orgId } });
      if (!existing) return errorResponse("Voucher not found", "NOT_FOUND", 404);
      const updated = await db.tallyVoucher.update({
        where: { id: existing.id },
        data: {
          status: "REJECTED",
          rejectionReason: body.reason?.trim() || "Rejected during accounts review",
        },
      });
      await AuditService.logMutation({
        actorId: user.id,
        organizationId: orgId,
        action: "TALLY_VOUCHER_REJECTED",
        entity: "TallyVoucher",
        entityId: updated.id,
        metadata: { reason: updated.rejectionReason },
      });
      return successResponse(updated);
    }

    if (action === "POST_TO_TALLY") {
      const { orgId, user } = await requireTallyAccess(TALLY_PERMISSIONS.VOUCHER_POST, body.companyId);
      const result = await TallyService.queueVoucherForSync(orgId, id, user);
      return successResponse(result);
    }

    // Default: edit draft voucher fields
    const { orgId } = await requireTallyAccess(TALLY_PERMISSIONS.ENTRY_EDIT, body.companyId);
    const existing = await db.tallyVoucher.findFirst({ where: { id, organizationId: orgId } });
    if (!existing) return errorResponse("Voucher not found", "NOT_FOUND", 404);
    if (existing.status === "SYNCED") {
      return errorResponse("Cannot edit an already-synced voucher", "CONFLICT", 409);
    }
    const updated = await db.tallyVoucher.update({
      where: { id: existing.id },
      data: {
        narration: body.narration !== undefined ? body.narration : existing.narration,
        reference: body.reference !== undefined ? body.reference : existing.reference,
        partyName: body.partyName !== undefined ? body.partyName : existing.partyName,
        partyGstin: body.partyGstin !== undefined ? body.partyGstin : existing.partyGstin,
        status: body.status === "PENDING_APPROVAL" ? "PENDING_APPROVAL" : existing.status,
      },
    });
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
    const existing = await db.tallyVoucher.findFirst({ where: { id, organizationId: orgId } });
    if (!existing) return errorResponse("Voucher not found", "NOT_FOUND", 404);
    if (existing.status === "SYNCED") {
      return errorResponse("Cannot delete a voucher already synced to TallyPrime", "CONFLICT", 409);
    }
    await db.tallyVoucher.delete({ where: { id: existing.id } });
    return successResponse({ deleted: true, id: existing.id });
  } catch (err) {
    const e = getTallyErrorStatus(err);
    return errorResponse(e.message, e.code, e.status);
  }
}
