import { NextRequest } from "next/server";
import { getTallyErrorStatus, requireTallyAccess, TALLY_PERMISSIONS } from "@/lib/tally-auth";
import { TallyBackupService } from "@/services/tally/tally-backup.service";
import { errorResponse, successResponse } from "@/lib/api-response";

export const dynamic = "force-dynamic";

export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params;
    const body = await req.json().catch(() => ({}));
    const { orgId } = await requireTallyAccess(TALLY_PERMISSIONS.BACKUP_MANAGE, body.companyId);
    const result = await TallyBackupService.verifyBackup(orgId, id);
    return successResponse(result);
  } catch (err) {
    const e = getTallyErrorStatus(err);
    return errorResponse(e.message, e.code, e.status);
  }
}
