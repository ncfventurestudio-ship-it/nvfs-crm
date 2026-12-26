import { NextRequest } from "next/server";
import { getTallyErrorStatus, requireTallyAccess, TALLY_PERMISSIONS } from "@/lib/tally-auth";
import { TallyReconciliationService } from "@/services/tally/tally-reconciliation.service";
import { errorResponse, successResponse } from "@/lib/api-response";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  try {
    const companyId = new URL(req.url).searchParams.get("companyId");
    const { orgId, permissions } = await requireTallyAccess(TALLY_PERMISSIONS.VIEW, companyId);
    const recon = await TallyReconciliationService.computeReconciliation(orgId);
    return successResponse({ ...recon, permissions });
  } catch (err) {
    const e = getTallyErrorStatus(err);
    return errorResponse(e.message, e.code, e.status);
  }
}
