import { NextRequest } from "next/server";
import { db } from "@/lib/db";
import { getTallyErrorStatus, requireTallyAccess, TALLY_PERMISSIONS } from "@/lib/tally-auth";
import { TallyService } from "@/services/tally/tally.service";
import { errorResponse, successResponse } from "@/lib/api-response";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  try {
    const sp = new URL(req.url).searchParams;
    const { orgId, permissions } = await requireTallyAccess(TALLY_PERMISSIONS.VIEW, sp.get("companyId"));
    const voucherType = sp.get("voucherType");
    const status = sp.get("status");
    const search = sp.get("q")?.trim();

    const where: any = { organizationId: orgId };
    if (voucherType && voucherType !== "ALL") where.voucherType = voucherType;
    if (status && status !== "ALL") where.status = status;
    if (search) {
      where.OR = [
        { voucherNumber: { contains: search } },
        { partyName: { contains: search } },
        { reference: { contains: search } },
      ];
    }

    const [vouchers, ledgers] = await Promise.all([
      db.tallyVoucher.findMany({
        where,
        orderBy: [{ voucherDate: "desc" }, { createdAt: "desc" }],
        take: 150,
      }),
      db.tallyLedger.findMany({
        where: { organizationId: orgId },
        select: { id: true, name: true, parentGroup: true, accountId: true },
        orderBy: { name: "asc" },
      }),
    ]);

    return successResponse({ vouchers, ledgers, permissions });
  } catch (err) {
    const e = getTallyErrorStatus(err);
    return errorResponse(e.message, e.code, e.status);
  }
}

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const { orgId, user } = await requireTallyAccess(TALLY_PERMISSIONS.ENTRY_EDIT, body.companyId);
    const voucher = await TallyService.createVoucher(orgId, user, {
      ...body,
      status: body.status === "PENDING_APPROVAL" ? "PENDING_APPROVAL" : "DRAFT",
    });
    return successResponse(voucher, 201);
  } catch (err) {
    const e = getTallyErrorStatus(err);
    return errorResponse(e.message, e.code, e.status);
  }
}
