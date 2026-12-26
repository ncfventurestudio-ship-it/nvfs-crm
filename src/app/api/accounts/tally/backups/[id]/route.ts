import fs from "fs";
import path from "path";
import { NextRequest, NextResponse } from "next/server";
import { db } from "@/lib/db";
import { AuditService } from "@/services/audit.service";
import { getTallyErrorStatus, requireTallyAccess, TALLY_PERMISSIONS } from "@/lib/tally-auth";
import { TallyBackupService } from "@/services/tally/tally-backup.service";
import { errorResponse, successResponse } from "@/lib/api-response";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params;
    const companyId = new URL(req.url).searchParams.get("companyId");
    const { orgId, user } = await requireTallyAccess(TALLY_PERMISSIONS.BACKUP_DOWNLOAD, companyId);

    const backup = await db.tallyBackup.findFirst({
      where: { id, organizationId: orgId, status: { not: "DELETED" } },
    });
    if (!backup) return errorResponse("Backup version not found in active company", "NOT_FOUND", 404);

    const { absPath, fileSize } = TallyBackupService.getDownloadPath(orgId, backup.storagePath);
    const buffer = fs.readFileSync(absPath);

    await AuditService.logMutation({
      actorId: user.id,
      organizationId: orgId,
      action: "TALLY_BACKUP_DOWNLOADED",
      entity: "TallyBackup",
      entityId: backup.id,
      metadata: { versionNumber: backup.versionNumber, fileName: backup.fileName },
    });

    const safeFileName = path.basename(backup.fileName).replace(/[^a-zA-Z0-9._-]/g, "_");
    return new NextResponse(buffer, {
      status: 200,
      headers: {
        "Content-Type": "application/octet-stream",
        "Content-Disposition": `attachment; filename="${safeFileName}"`,
        "Content-Length": String(fileSize),
        "X-Backup-SHA256": backup.sha256Hash,
        "X-Backup-Version": String(backup.versionNumber),
        "X-Content-Type-Options": "nosniff",
        "Cache-Control": "no-store",
      },
    });
  } catch (err) {
    const e = getTallyErrorStatus(err);
    return errorResponse(e.message, e.code, e.status);
  }
}

export async function DELETE(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params;
    const companyId = new URL(req.url).searchParams.get("companyId");
    const { orgId, user } = await requireTallyAccess(TALLY_PERMISSIONS.BACKUP_DELETE, companyId);
    const deleted = await TallyBackupService.deleteBackupVersion(orgId, id, user);
    return successResponse(deleted);
  } catch (err) {
    const e = getTallyErrorStatus(err);
    return errorResponse(e.message, e.code, e.status);
  }
}
