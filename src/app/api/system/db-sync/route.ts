import { NextRequest } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import { successResponse, errorResponse } from "@/lib/api-response";
import { DbBackupSyncService } from "@/services/db-backup-sync.service";
import { isMysqlConfigured, isNareeSupabaseConfigured, readDbResilienceState } from "@/lib/db-failover-state";

export const dynamic = "force-dynamic";

function hasValidCronSecret(req: NextRequest): boolean {
  const configured = (process.env.DB_BACKUP_CRON_SECRET || "").trim();
  if (!configured || configured.length < 16) return false;
  const auth = req.headers.get("authorization") || "";
  const token = auth.startsWith("Bearer ") ? auth.slice(7).trim() : "";
  return Boolean(token && token === configured);
}

export async function GET(req: NextRequest) {
  try {
    const isCron = hasValidCronSecret(req);
    if (!isCron) {
      const user = await getCurrentUser();
      if (!user || user.roleCode !== "SUPER_ADMIN") {
        return errorResponse("Forbidden: Super Admin or valid cron secret required", "FORBIDDEN", 403);
      }
    }

    const probe = await DbBackupSyncService.probeDatabases();
    return successResponse(probe);
  } catch (err: unknown) {
    return errorResponse(err instanceof Error ? err.message : "Failed to inspect database status", "INTERNAL_ERROR", 500);
  }
}

export async function POST(req: NextRequest) {
  try {
    const isCron = hasValidCronSecret(req);
    let actor = "cron";
    if (!isCron) {
      const user = await getCurrentUser();
      if (!user || user.roleCode !== "SUPER_ADMIN") {
        return errorResponse("Forbidden: Super Admin or valid cron secret required", "FORBIDDEN", 403);
      }
      actor = user.email;
    }

    const failoverCheck = await DbBackupSyncService.checkAndFailoverIfNeeded("nfvs");
    const summary =
      failoverCheck.activePrimary === "mysql"
        ? await DbBackupSyncService.syncDatabases({
            direction: "mysql_to_supabase",
            triggeredBy: actor,
            companyTarget: "nfvs",
          })
        : null;

    let nareeSummary = null;
    if (isMysqlConfigured("naree") && isNareeSupabaseConfigured()) {
      const nareeFailover = await DbBackupSyncService.checkAndFailoverIfNeeded("naree");
      if (nareeFailover.activePrimary === "mysql") {
        nareeSummary = await DbBackupSyncService.syncDatabases({
          direction: "mysql_to_supabase",
          triggeredBy: actor,
          companyTarget: "naree",
        });
      }
    }

    return successResponse({
      summary,
      nareeSummary,
      failoverCheck,
      state: readDbResilienceState(),
    });
  } catch (err: unknown) {
    return errorResponse(err instanceof Error ? err.message : "Database backup sync failed", "INTERNAL_ERROR", 500);
  }
}
