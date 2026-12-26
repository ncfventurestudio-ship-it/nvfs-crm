import { NextRequest } from "next/server";
import { getTallyErrorStatus, requireTallyAccess, TALLY_PERMISSIONS } from "@/lib/tally-auth";
import { TallyService } from "@/services/tally/tally.service";
import { errorResponse, successResponse } from "@/lib/api-response";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  try {
    const companyId = new URL(req.url).searchParams.get("companyId");
    const { orgId, permissions } = await requireTallyAccess(TALLY_PERMISSIONS.VIEW, companyId);
    const details = await TallyService.getConnectionDetails(orgId);
    return successResponse({ ...details, permissions });
  } catch (err) {
    const e = getTallyErrorStatus(err);
    return errorResponse(e.message, e.code, e.status);
  }
}

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const { orgId, user } = await requireTallyAccess(TALLY_PERMISSIONS.CONFIGURE, body.companyId);
    const result = await TallyService.upsertConnection(orgId, user, body);
    return successResponse(result, 200);
  } catch (err) {
    const e = getTallyErrorStatus(err);
    return errorResponse(e.message, e.code, e.status);
  }
}

export async function PUT(req: NextRequest) {
  return POST(req);
}

export async function DELETE(req: NextRequest) {
  try {
    const companyId = new URL(req.url).searchParams.get("companyId");
    const { orgId, user } = await requireTallyAccess(TALLY_PERMISSIONS.CONFIGURE, companyId);
    const connection = await TallyService.disconnect(orgId, user);
    return successResponse({ connection });
  } catch (err) {
    const e = getTallyErrorStatus(err);
    return errorResponse(e.message, e.code, e.status);
  }
}
