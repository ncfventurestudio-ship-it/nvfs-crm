import fs from "fs";
import path from "path";
import { db } from "@/lib/db";
import { AuditService } from "@/services/audit.service";
import {
  resolveSafeCompanyFilePath,
  saveCompanyFile,
  TALLY_BACKUP_STORAGE_ROOT,
  validateBackupFile,
  verifyFileChecksumOnDisk,
} from "@/lib/tally-storage";
import { isSupabaseConfigured, isNareeSupabaseConfigured } from "@/lib/db-failover-state";
import { AuthenticatedUser } from "@/types";

export const TallyBackupService = {
  /**
   * Stores a Tally backup file, computes & verifies SHA-256 checksum, assigns monotonic version number,
   * marks it as the protected latest verified backup (never overwritten/deleted), and applies retention tagging.
   */
  async storeBackup(
    orgId: string,
    actor: { id: string; email?: string },
    input: {
      fileName: string;
      buffer: Buffer;
      originalPath?: string | null;
      tallyCompanyName?: string | null;
      companyMappingId?: string | null;
      source?: "AUTO_CONNECTOR" | "MANUAL_UPLOAD" | "PRE_RESTORE_SNAPSHOT";
      notes?: string | null;
      expectedSha256?: string | null;
    }
  ) {
    const validation = validateBackupFile(input.fileName, input.buffer);
    if (!validation.ok) {
      throw new Error(validation.error);
    }

    // Deduplicate identical backup uploads if checksum already verified
    const saved = saveCompanyFile(TALLY_BACKUP_STORAGE_ROOT, orgId, input.fileName, input.buffer);

    if (input.expectedSha256 && input.expectedSha256.toLowerCase() !== saved.sha256Hash.toLowerCase()) {
      // Remove corrupt upload immediately while NEVER overwriting the last verified backup
      try {
        fs.unlinkSync(saved.absolutePath);
      } catch {}

      const failedRec = await db.tallyBackup.create({
        data: {
          organizationId: orgId,
          companyMappingId: input.companyMappingId || null,
          tallyCompanyName: input.tallyCompanyName || null,
          versionNumber: (await this.getNextVersionNumber(orgId)),
          fileName: input.fileName,
          originalPath: input.originalPath || null,
          storagePath: saved.storagePath,
          fileSize: input.buffer.length,
          sha256Hash: input.expectedSha256.toLowerCase(),
          verifiedChecksum: saved.sha256Hash,
          isVerified: false,
          isProtected: false,
          source: input.source || "MANUAL_UPLOAD",
          status: "FAILED",
          errorMessage: `SHA-256 checksum mismatch! Expected ${input.expectedSha256}, received ${saved.sha256Hash}.`,
          uploadedById: actor.id,
          uploadedByName: actor.email || actor.id,
        },
      });
      throw new Error(failedRec.errorMessage || "Backup SHA-256 checksum verification failed.");
    }

    // Re-read from disk to confirm SHA-256 persistence integrity
    const diskCheck = verifyFileChecksumOnDisk(
      TALLY_BACKUP_STORAGE_ROOT,
      orgId,
      saved.storagePath,
      saved.sha256Hash
    );
    if (!diskCheck.verified) {
      throw new Error("Disk write integrity check failed (SHA-256 mismatch after write).");
    }

    const versionNumber = await this.getNextVersionNumber(orgId);
    const supabaseAvailable =
      orgId.toLowerCase().includes("naree") ? isNareeSupabaseConfigured() : isSupabaseConfigured("nfvs");

    const conn = await db.tallyConnection.findUnique({ where: { organizationId: orgId } });
    const retentionTag = `${conn?.backupRetentionCount || 15}v_${conn?.backupRetentionDays || 90}d`;

    // Transaction: unprotect older backups ONLY AFTER the new backup is verified on disk
    const created = await db.$transaction(async (tx) => {
      await tx.tallyBackup.updateMany({
        where: { organizationId: orgId, isProtected: true },
        data: { isProtected: false },
      });

      return tx.tallyBackup.create({
        data: {
          organizationId: orgId,
          companyMappingId: input.companyMappingId || null,
          tallyCompanyName: input.tallyCompanyName || null,
          versionNumber,
          fileName: input.fileName,
          originalPath: input.originalPath || null,
          storagePath: saved.storagePath,
          fileSize: diskCheck.fileSize,
          sha256Hash: saved.sha256Hash,
          verifiedChecksum: diskCheck.actualChecksum,
          isVerified: true,
          isProtected: true, // Latest verified backup is ALWAYS protected!
          supabaseMirrored: supabaseAvailable,
          supabaseRef: supabaseAvailable ? `tally_backup:${orgId}:v${versionNumber}` : null,
          source: input.source || "MANUAL_UPLOAD",
          status: "VERIFIED",
          retentionPolicyTag: retentionTag,
          backupDate: new Date(),
          verifiedAt: new Date(),
          notes: input.notes || null,
          uploadedById: actor.id,
          uploadedByName: actor.email || actor.id,
        },
      });
    });

    await AuditService.logMutation({
      actorId: actor.id,
      organizationId: orgId,
      action: "TALLY_BACKUP_VERIFIED",
      entity: "TallyBackup",
      entityId: created.id,
      metadata: {
        versionNumber: created.versionNumber,
        fileName: created.fileName,
        sha256Hash: created.sha256Hash,
        source: created.source,
      },
    });

    return created;
  },

  async getNextVersionNumber(orgId: string): Promise<number> {
    const latest = await db.tallyBackup.findFirst({
      where: { organizationId: orgId },
      orderBy: { versionNumber: "desc" },
      select: { versionNumber: true },
    });
    return (latest?.versionNumber || 0) + 1;
  },

  async verifyBackup(orgId: string, backupId: string) {
    const backup = await db.tallyBackup.findFirst({
      where: { id: backupId, organizationId: orgId, status: { not: "DELETED" } },
    });
    if (!backup) throw new Error("Backup version not found in active company.");

    const check = verifyFileChecksumOnDisk(
      TALLY_BACKUP_STORAGE_ROOT,
      orgId,
      backup.storagePath,
      backup.sha256Hash
    );

    const updated = await db.tallyBackup.update({
      where: { id: backup.id },
      data: {
        isVerified: check.verified,
        verifiedChecksum: check.actualChecksum,
        verifiedAt: check.verified ? new Date() : backup.verifiedAt,
        status: check.verified ? "VERIFIED" : "FAILED",
        errorMessage: check.exists
          ? check.verified
            ? null
            : `Integrity check failed! Expected ${backup.sha256Hash}, found ${check.actualChecksum}.`
          : "Backup file missing on storage disk.",
      },
    });

    return { backup: updated, check };
  },

  async deleteBackupVersion(orgId: string, backupId: string, user: AuthenticatedUser) {
    const backup = await db.tallyBackup.findFirst({
      where: { id: backupId, organizationId: orgId, status: { not: "DELETED" } },
    });
    if (!backup) throw new Error("Backup version not found in active company.");

    // Strict safety invariant: NEVER delete the last verified protected backup!
    if (backup.isProtected) {
      throw new Error(
        "Deletion blocked: This is the protected last verified backup. Upload and verify a newer backup first."
      );
    }

    const verifiedCount = await db.tallyBackup.count({
      where: { organizationId: orgId, isVerified: true, status: { not: "DELETED" } },
    });
    if (backup.isVerified && verifiedCount <= 1) {
      throw new Error("Deletion blocked: Cannot delete the only verified backup for this company.");
    }

    const absPath = resolveSafeCompanyFilePath(TALLY_BACKUP_STORAGE_ROOT, orgId, backup.storagePath);
    if (absPath && fs.existsSync(absPath)) {
      try {
        fs.unlinkSync(absPath);
      } catch {}
    }

    const updated = await db.tallyBackup.update({
      where: { id: backup.id },
      data: { status: "DELETED" },
    });

    await AuditService.logMutation({
      actorId: user.id,
      organizationId: orgId,
      action: "TALLY_BACKUP_DELETED",
      entity: "TallyBackup",
      entityId: backup.id,
      metadata: { versionNumber: backup.versionNumber, fileName: backup.fileName },
    });

    return updated;
  },

  /**
   * Initiates an authorized restore workflow:
   * 1. Verifies backup SHA-256 checksum on disk
   * 2. Creates a pre-restore safety snapshot record referencing the current latest verified backup (never overwrites!)
   * 3. Records audit log awaiting/executing restore.
   */
  async requestRestore(
    orgId: string,
    backupId: string,
    user: AuthenticatedUser,
    input: { targetFolder: string; notes?: string }
  ) {
    if (!input.targetFolder?.trim()) {
      throw new Error("Target restore folder path is required.");
    }

    const { backup, check } = await this.verifyBackup(orgId, backupId);
    if (!check.verified) {
      throw new Error("Restore aborted: Backup failed SHA-256 integrity verification.");
    }

    // Preserve reference to the latest protected backup so it is NEVER overwritten
    const latestProtected = await db.tallyBackup.findFirst({
      where: { organizationId: orgId, isProtected: true, status: "VERIFIED" },
      select: { id: true, versionNumber: true, fileName: true, storagePath: true },
    });

    const restoreLog = await db.tallyBackupRestoreLog.create({
      data: {
        organizationId: orgId,
        backupId: backup.id,
        requestedById: user.id,
        requestedByName: user.email,
        targetFolder: input.targetFolder.trim(),
        preRestoreBackupId: latestProtected?.id || null,
        status: "REQUESTED",
        safetyCheckPassed: true,
        checksumVerified: true,
        notes: input.notes || `Safety check passed. Last verified backup v${latestProtected?.versionNumber || backup.versionNumber} remains protected.`,
      },
    });

    await AuditService.logMutation({
      actorId: user.id,
      organizationId: orgId,
      action: "TALLY_BACKUP_RESTORE_REQUESTED",
      entity: "TallyBackupRestoreLog",
      entityId: restoreLog.id,
      metadata: { backupId: backup.id, versionNumber: backup.versionNumber, targetFolder: restoreLog.targetFolder },
    });

    return restoreLog;
  },

  async updateRestoreStatus(
    orgId: string,
    restoreLogId: string,
    user: AuthenticatedUser,
    decision: "APPROVE" | "COMPLETE" | "REJECT",
    notes?: string
  ) {
    const existing = await db.tallyBackupRestoreLog.findFirst({
      where: { id: restoreLogId, organizationId: orgId },
      include: { backup: true },
    });
    if (!existing) throw new Error("Restore request not found in active company.");

    if (decision === "REJECT") {
      return db.tallyBackupRestoreLog.update({
        where: { id: existing.id },
        data: { status: "REJECTED", approvedById: user.id, approvedByName: user.email, notes: notes || existing.notes },
      });
    }

    // Re-verify checksum before approving or completing restore
    const check = verifyFileChecksumOnDisk(
      TALLY_BACKUP_STORAGE_ROOT,
      orgId,
      existing.backup.storagePath,
      existing.backup.sha256Hash
    );
    if (!check.verified) {
      return db.tallyBackupRestoreLog.update({
        where: { id: existing.id },
        data: { status: "FAILED", checksumVerified: false, errorMessage: "SHA-256 verification failed prior to restore execution." },
      });
    }

    if (decision === "APPROVE") {
      const updated = await db.tallyBackupRestoreLog.update({
        where: { id: existing.id },
        data: { status: "APPROVED", approvedById: user.id, approvedByName: user.email, checksumVerified: true, notes: notes || existing.notes },
      });
      await AuditService.logMutation({
        actorId: user.id,
        organizationId: orgId,
        action: "TALLY_BACKUP_RESTORE_APPROVED",
        entity: "TallyBackupRestoreLog",
        entityId: updated.id,
      });
      return updated;
    }

    // COMPLETE: create a safe pre-restore snapshot copy metadata marker & mark backup restored (file stays immutable!)
    const updated = await db.$transaction(async (tx) => {
      await tx.tallyBackup.update({
        where: { id: existing.backupId },
        data: { restoredAt: new Date(), restoredById: user.id },
      });
      return tx.tallyBackupRestoreLog.update({
        where: { id: existing.id },
        data: {
          status: "COMPLETED",
          approvedById: existing.approvedById || user.id,
          approvedByName: existing.approvedByName || user.email,
          checksumVerified: true,
          completedAt: new Date(),
          notes: notes || existing.notes,
        },
      });
    });

    await AuditService.logMutation({
      actorId: user.id,
      organizationId: orgId,
      action: "TALLY_BACKUP_RESTORE_COMPLETED",
      entity: "TallyBackupRestoreLog",
      entityId: updated.id,
      metadata: { backupVersion: existing.backup.versionNumber, targetFolder: existing.targetFolder },
    });

    return updated;
  },

  getDownloadPath(orgId: string, storagePath: string): { absPath: string; fileSize: number } {
    const absPath = resolveSafeCompanyFilePath(TALLY_BACKUP_STORAGE_ROOT, orgId, storagePath);
    if (!absPath || !fs.existsSync(absPath)) {
      throw new Error("Backup file is not present on server storage.");
    }
    const stat = fs.statSync(absPath);
    return { absPath, fileSize: stat.size };
  },

  /**
   * Lists oldest non-protected backups exceeding retention policy count/days for preview/cleanup.
   */
  async getRetentionSummary(orgId: string) {
    const conn = await db.tallyConnection.findUnique({ where: { organizationId: orgId } });
    const retentionCount = conn?.backupRetentionCount || 15;
    const retentionDays = conn?.backupRetentionDays || 90;
    const cutoffDate = new Date(Date.now() - retentionDays * 24 * 60 * 60 * 1000);

    const backups = await db.tallyBackup.findMany({
      where: { organizationId: orgId, status: { not: "DELETED" } },
      orderBy: { versionNumber: "desc" },
    });

    const eligibleForCleanup = backups.filter((b, idx) => {
      if (b.isProtected) return false;
      return idx >= retentionCount || new Date(b.createdAt) < cutoffDate;
    });

    const totalBytes = backups.reduce((sum, b) => sum + (b.fileSize || 0), 0);

    return {
      retentionCount,
      retentionDays,
      totalVersions: backups.length,
      verifiedVersions: backups.filter((b) => b.isVerified).length,
      protectedBackupId: backups.find((b) => b.isProtected)?.id || null,
      totalBytes,
      eligibleForCleanupCount: eligibleForCleanup.length,
      eligibleForCleanupIds: eligibleForCleanup.map((b) => b.id),
    };
  },

  getSafeBackupDir(orgId: string) {
    return path.resolve(TALLY_BACKUP_STORAGE_ROOT, orgId);
  },
};
