import { NextRequest } from "next/server";
import { db } from "@/lib/db";
import { getTallyErrorStatus, requireTallyAccess, TALLY_PERMISSIONS } from "@/lib/tally-auth";
import { TallyBackupService } from "@/services/tally/tally-backup.service";
import { errorResponse, successResponse } from "@/lib/api-response";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  try {
    const companyId = new URL(req.url).searchParams.get("companyId");
    const { orgId, permissions } = await requireTallyAccess(TALLY_PERMISSIONS.VIEW, companyId);

    const [backups, retention, restoreLogs, connection, mappings] = await Promise.all([
      db.tallyBackup.findMany({
        where: { organizationId: orgId, status: { not: "DELETED" } },
        orderBy: { versionNumber: "desc" },
        take: 100,
      }),
      TallyBackupService.getRetentionSummary(orgId),
      db.tallyBackupRestoreLog.findMany({
        where: { organizationId: orgId },
        include: { backup: { select: { id: true, versionNumber: true, fileName: true, sha256Hash: true } } },
        orderBy: { createdAt: "desc" },
        take: 30,
      }),
      db.tallyConnection.findUnique({
        where: { organizationId: orgId },
        select: {
          backupFolderPath: true,
          backupAutoDetect: true,
          backupRetentionCount: true,
          backupRetentionDays: true,
          lastHeartbeatAt: true,
        },
      }),
      db.tallyCompanyMapping.findMany({
        where: { organizationId: orgId, isActive: true },
        select: { id: true, tallyCompanyName: true, isDefault: true },
        orderBy: [{ isDefault: "desc" }, { tallyCompanyName: "asc" }],
      }),
    ]);

    return successResponse({
      backups,
      retention,
      restoreLogs,
      config: connection,
      mappings,
      permissions,
    });
  } catch (err) {
    const e = getTallyErrorStatus(err);
    return errorResponse(e.message, e.code, e.status);
  }
}

export async function POST(req: NextRequest) {
  try {
    const contentType = req.headers.get("content-type") || "";
    if (contentType.includes("multipart/form-data")) {
      const formData = await req.formData();
      const companyId = formData.get("companyId")?.toString() || undefined;
      const { orgId, user } = await requireTallyAccess(TALLY_PERMISSIONS.BACKUP_MANAGE, companyId);

      const file = formData.get("file");
      if (!file || !(file instanceof File)) {
        return errorResponse("Backup file is required", "BAD_REQUEST", 400);
      }

      const buf = Buffer.from(await file.arrayBuffer());
      const created = await TallyBackupService.storeBackup(orgId, user, {
        fileName: file.name,
        buffer: buf,
        tallyCompanyName: formData.get("tallyCompanyName")?.toString() || null,
        companyMappingId: formData.get("companyMappingId")?.toString() || null,
        notes: formData.get("notes")?.toString() || null,
        originalPath: formData.get("originalPath")?.toString() || null,
        expectedSha256: formData.get("sha256Hash")?.toString() || null,
        source: "MANUAL_UPLOAD",
      });

      return successResponse(created, 201);
    }

    // JSON update for backup folder & retention policy
    const body = await req.json();
    const { orgId, user } = await requireTallyAccess(TALLY_PERMISSIONS.BACKUP_MANAGE, body.companyId);

    const updated = await db.tallyConnection.upsert({
      where: { organizationId: orgId },
      update: {
        backupFolderPath: body.backupFolderPath !== undefined ? String(body.backupFolderPath).trim() || null : undefined,
        backupAutoDetect: body.backupAutoDetect !== undefined ? Boolean(body.backupAutoDetect) : undefined,
        backupRetentionCount:
          body.backupRetentionCount !== undefined ? Math.max(3, Math.min(365, Number(body.backupRetentionCount))) : undefined,
        backupRetentionDays:
          body.backupRetentionDays !== undefined ? Math.max(7, Math.min(3650, Number(body.backupRetentionDays))) : undefined,
        updatedById: user.id,
      },
      create: {
        organizationId: orgId,
        backupFolderPath: body.backupFolderPath ? String(body.backupFolderPath).trim() : null,
        backupAutoDetect: body.backupAutoDetect ?? true,
        backupRetentionCount: Math.max(3, Math.min(365, Number(body.backupRetentionCount || 15))),
        backupRetentionDays: Math.max(7, Math.min(3650, Number(body.backupRetentionDays || 90))),
        createdById: user.id,
      },
    });

    return successResponse({
      backupFolderPath: updated.backupFolderPath,
      backupAutoDetect: updated.backupAutoDetect,
      backupRetentionCount: updated.backupRetentionCount,
      backupRetentionDays: updated.backupRetentionDays,
    });
  } catch (err) {
    const e = getTallyErrorStatus(err);
    return errorResponse(e.message, e.code, e.status);
  }
}
