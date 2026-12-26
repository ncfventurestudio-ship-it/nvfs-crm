import { NextRequest } from "next/server";
import { getTallyErrorStatus, requireTallyAccess, TALLY_PERMISSIONS } from "@/lib/tally-auth";
import { TallyService } from "@/services/tally/tally.service";
import { errorResponse, successResponse } from "@/lib/api-response";

export const dynamic = "force-dynamic";

export async function POST(req: NextRequest) {
  try {
    const body = await req.json().catch(() => ({}));
    const { orgId } = await requireTallyAccess(TALLY_PERMISSIONS.VOUCHER_POST, body.companyId);
    const result = await TallyService.retryFailedQueueItems(orgId, Array.isArray(body.queueItemIds) ? body.queueItemIds : undefined);
    return successResponse(result);
  } catch (err) {
    const e = getTallyErrorStatus(err);
    return errorResponse(e.message, e.code, e.status);
  }
}
