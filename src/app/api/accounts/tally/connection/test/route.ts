import { NextRequest } from "next/server";
import { getTallyErrorStatus, requireTallyAccess, TALLY_PERMISSIONS } from "@/lib/tally-auth";
import { TallyService } from "@/services/tally/tally.service";
import { errorResponse, successResponse } from "@/lib/api-response";

export const dynamic = "force-dynamic";

export async function POST(req: NextRequest) {
  try {
    let companyId: string | undefined;
    try {
      const body = await req.json();
      companyId = body?.companyId;
    } catch {
      companyId = new URL(req.url).searchParams.get("companyId") || undefined;
    }
    const { orgId, user } = await requireTallyAccess(TALLY_PERMISSIONS.CONFIGURE, companyId);
    const result = await TallyService.testConnection(orgId, user);
    return successResponse(result);
  } catch (err) {
    const e = getTallyErrorStatus(err);
    return errorResponse(e.message, e.code, e.status);
  }
}
