import {
  DbCompanyTarget,
  getActiveDatabaseEngine,
  isMysqlConfigured,
  isSupabaseConfigured,
  readDbResilienceState,
  SYNC_INTERVAL_MS,
} from "@/lib/db-failover-state";
import { DbBackupSyncService } from "@/services/db-backup-sync.service";

const HEALTH_CHECK_INTERVAL_MS = 60 * 1000; // Check Hostinger health every 60 seconds

const globalForScheduler = globalThis as unknown as {
  __dbSchedulerStarted?: boolean;
  __dbSyncInterval?: ReturnType<typeof setInterval>;
  __dbHealthInterval?: ReturnType<typeof setInterval>;
};

export function startDbBackupAndFailoverScheduler(): void {
  if (globalForScheduler.__dbSchedulerStarted) return;
  if (process.env.NODE_ENV === "test") return;
  if (process.env.NEXT_PHASE === "phase-production-build") return;

  globalForScheduler.__dbSchedulerStarted = true;

  const state = readDbResilienceState();
  const lastSyncMs = state.lastSyncAt ? new Date(state.lastSyncAt).getTime() : 0;
  const elapsedMs = lastSyncMs ? Date.now() - lastSyncMs : Infinity;
  const initialDelayMs = elapsedMs >= SYNC_INTERVAL_MS ? 30 * 1000 : Math.max(30 * 1000, SYNC_INTERVAL_MS - elapsedMs);

  const targets: DbCompanyTarget[] = ["nfvs", "naree"];

  // Schedule catch-up or next 4-hour Hostinger MySQL -> Supabase sync for each isolated company DB
  const scheduleSyncTick = () => {
    for (const companyTarget of targets) {
      if (!isMysqlConfigured(companyTarget) || !isSupabaseConfigured(companyTarget)) continue;
      if (getActiveDatabaseEngine(companyTarget) !== "mysql") continue;
      void DbBackupSyncService.syncDatabases({
        direction: "mysql_to_supabase",
        triggeredBy: "4h-scheduler",
        companyTarget,
      }).catch((err) => {
        console.error(`[4H DB Sync Scheduler Error:${companyTarget}]:`, err);
      });
    }
  };

  setTimeout(() => {
    scheduleSyncTick();
    globalForScheduler.__dbSyncInterval = setInterval(scheduleSyncTick, SYNC_INTERVAL_MS);
    if (typeof globalForScheduler.__dbSyncInterval.unref === "function") {
      globalForScheduler.__dbSyncInterval.unref();
    }
  }, initialDelayMs);

  // Periodic health probe for automatic failover per company DB
  globalForScheduler.__dbHealthInterval = setInterval(() => {
    for (const companyTarget of targets) {
      if (!isMysqlConfigured(companyTarget) || !isSupabaseConfigured(companyTarget)) continue;
      if (getActiveDatabaseEngine(companyTarget) !== "mysql") continue;
      void DbBackupSyncService.checkAndFailoverIfNeeded(companyTarget).catch(() => {});
    }
  }, HEALTH_CHECK_INTERVAL_MS);

  if (typeof globalForScheduler.__dbHealthInterval.unref === "function") {
    globalForScheduler.__dbHealthInterval.unref();
  }
}
