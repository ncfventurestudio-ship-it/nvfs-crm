import { NextRequest } from "next/server";
import { db } from "@/lib/db";
import { getTallyErrorStatus, requireTallyAccess, TALLY_PERMISSIONS } from "@/lib/tally-auth";
import { TallyBackupService } from "@/services/tally/tally-backup.service";
import { errorResponse, successResponse } from "@/lib/api-response";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  try {
    const companyId = new URL(req.url).searchParams.get("companyId");
    const { orgId } = await requireTallyAccess(TALLY_PERMISSIONS.VIEW, companyId);
    const logs = await db.tallyBackupRestoreLog.findMany({
      where: { organizationId: orgId },
      include: { backup: { select: { id: true, versionNumber: true, fileName: true, sha256Hash: true } } },
      orderBy: { createdAt: "desc" },
      take: 30,
    });
    return successResponse(logs);
  } catch (err) {
    const e = getTallyErrorStatus(err);
    return errorResponse(e.message, e.code, e.status);
  }
}

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const { orgId, user } = await requireTallyAccess(TALLY_PERMISSIONS.BACKUP_RESTORE, body.companyId);
    if (!body.backupId) return errorResponse("backupId is required", "BAD_REQUEST", 400);
    const log = await TallyBackupService.requestRestore(orgId, body.backupId, user, {
      targetFolder: body.targetFolder,
      notes: body.notes,
    });
    return successResponse(log, 201);
  } catch (err) {
    const e = getTallyErrorStatus(err);
    return errorResponse(e.message, e.code, e.status);
  }
}

export async function PATCH(req: NextRequest) {
  try {
    const body = await req.json();
    const { orgId, user } = await requireTallyAccess(TALLY_PERMISSIONS.BACKUP_RESTORE, body.companyId);
    if (!body.restoreLogId || !body.decision) {
      return errorResponse("restoreLogId and decision (APPROVE|COMPLETE|REJECT) are required", "BAD_REQUEST", 400);
    }
    const updated = await TallyBackupService.updateRestoreStatus(orgId, body.restoreLogId, user, body.decision, body.notes);
    return successResponse(updated);
  } catch (err) {
    const e = getTallyErrorStatus(err);
    return errorResponse(e.message, e.code, e.status);
  }
}
