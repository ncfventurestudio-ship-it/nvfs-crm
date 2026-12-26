import { NextRequest } from "next/server";
import { db } from "@/lib/db";
import { getTallyErrorStatus, requireTallyAccess, TALLY_PERMISSIONS } from "@/lib/tally-auth";
import { errorResponse, successResponse } from "@/lib/api-response";

export const dynamic = "force-dynamic";

export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params;
    const body = await req.json();
    const { orgId } = await requireTallyAccess(TALLY_PERMISSIONS.ENTRY_EDIT, body.companyId);

    const existing = await db.tallyLedger.findFirst({ where: { id, organizationId: orgId } });
    if (!existing) return errorResponse("Tally ledger not found in active company", "NOT_FOUND", 404);

    if (body.accountId) {
      const account = await db.account.findFirst({
        where: { id: body.accountId, organizationId: orgId },
        select: { id: true },
      });
      if (!account) return errorResponse("Referenced CRM account does not belong to active company", "FORBIDDEN", 403);
    }

    const updated = await db.tallyLedger.update({
      where: { id: existing.id },
      data: {
        accountId: body.accountId === "" ? null : body.accountId ?? existing.accountId,
        parentGroup: body.parentGroup ?? existing.parentGroup,
        gstin: body.gstin !== undefined ? body.gstin : existing.gstin,
        state: body.state !== undefined ? body.state : existing.state,
        syncStatus: "PENDING",
      },
      include: { account: { select: { id: true, code: true, name: true, type: true, balance: true } } },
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
    const { orgId } = await requireTallyAccess(TALLY_PERMISSIONS.CONFIGURE, companyId);
    const existing = await db.tallyLedger.findFirst({ where: { id, organizationId: orgId } });
    if (!existing) return errorResponse("Tally ledger not found in active company", "NOT_FOUND", 404);
    await db.tallyLedger.delete({ where: { id: existing.id } });
    return successResponse({ deleted: true, id: existing.id });
  } catch (err) {
    const e = getTallyErrorStatus(err);
    return errorResponse(e.message, e.code, e.status);
  }
}
