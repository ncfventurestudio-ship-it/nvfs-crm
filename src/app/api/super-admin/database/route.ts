import { NextRequest } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import { successResponse, errorResponse } from "@/lib/api-response";
import { DbBackupSyncService } from "@/services/db-backup-sync.service";
import { AuditService } from "@/services/audit.service";
import { isMysqlConfigured, isNareeSupabaseConfigured } from "@/lib/db-failover-state";
import { z } from "zod";

export const dynamic = "force-dynamic";

const actionSchema = z.object({
  action: z.enum(["backup_now", "restore_to_mysql", "switch_primary", "check_failover"]),
  target: z.enum(["mysql", "supabase"]).optional(),
  companyTarget: z.enum(["nfvs", "naree"]).optional(),
  syncFirst: z.boolean().optional(),
});

export async function GET() {
  try {
    const user = await getCurrentUser();
    if (!user || user.roleCode !== "SUPER_ADMIN") {
      return errorResponse("Forbidden: Super Admin access required", "FORBIDDEN", 403);
    }

    const status = await DbBackupSyncService.probeDatabases();
    return successResponse(status);
  } catch (err: unknown) {
    return errorResponse(err instanceof Error ? err.message : "Failed to load database status", "INTERNAL_ERROR", 500);
  }
}

export async function POST(req: NextRequest) {
  try {
    const user = await getCurrentUser();
    if (!user || user.roleCode !== "SUPER_ADMIN") {
      return errorResponse("Forbidden: Super Admin access required", "FORBIDDEN", 403);
    }

    const body = await req.json();
    const parse = actionSchema.safeParse(body);
    if (!parse.success) {
      return errorResponse(parse.error.issues[0].message, "VALIDATION_ERROR", 400);
    }

    const { action, target, companyTarget = "nfvs", syncFirst } = parse.data;

    if (action === "backup_now") {
      const summary = await DbBackupSyncService.syncDatabases({
        direction: "mysql_to_supabase",
        triggeredBy: `manual:${user.email}`,
        companyTarget,
      });
      let nareeSummary = null;
      if (!parse.data.companyTarget && isMysqlConfigured("naree") && isNareeSupabaseConfigured()) {
        nareeSummary = await DbBackupSyncService.syncDatabases({
          direction: "mysql_to_supabase",
          triggeredBy: `manual:${user.email}`,
          companyTarget: "naree",
        });
      }
      await AuditService.logMutation({
        actorId: user.id,
        action: "DB_BACKUP_SYNC",
        entity: "SystemDatabase",
        newValue: { status: summary.status, rowsSynced: summary.rowsSynced, tablesSynced: summary.tablesSynced, companyTarget },
      });
      const probe = await DbBackupSyncService.probeDatabases();
      return successResponse({ summary, ...(nareeSummary ? { nareeSummary } : {}), ...probe });
    }

    if (action === "restore_to_mysql") {
      const state = await DbBackupSyncService.switchPrimary("mysql", true, user.email, companyTarget);
      await AuditService.logMutation({
        actorId: user.id,
        action: "DB_RESTORE_FAILBACK",
        entity: "SystemDatabase",
        newValue: { activePrimary: state.activePrimary, companyTarget },
      });
      const probe = await DbBackupSyncService.probeDatabases();
      return successResponse({ ...probe });
    }

    if (action === "switch_primary") {
      if (!target) {
        return errorResponse("Target database ('mysql' or 'supabase') is required", "VALIDATION_ERROR", 400);
      }
      const state = await DbBackupSyncService.switchPrimary(target, Boolean(syncFirst), user.email, companyTarget);
      await AuditService.logMutation({
        actorId: user.id,
        action: "DB_PRIMARY_SWITCHED",
        entity: "SystemDatabase",
        newValue: { activePrimary: state.activePrimary, syncFirst: Boolean(syncFirst), companyTarget },
      });
      const probe = await DbBackupSyncService.probeDatabases();
      return successResponse({ ...probe });
    }

    const failover = await DbBackupSyncService.checkAndFailoverIfNeeded(companyTarget);
    if (!parse.data.companyTarget && isMysqlConfigured("naree") && isNareeSupabaseConfigured()) {
      await DbBackupSyncService.checkAndFailoverIfNeeded("naree");
    }
    const probe = await DbBackupSyncService.probeDatabases();
    return successResponse({ failover, ...probe });
  } catch (err: unknown) {
    return errorResponse(err instanceof Error ? err.message : "Database operation failed", "BAD_REQUEST", 400);
  }
}
