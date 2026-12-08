import {
  getActiveDatabaseEngine,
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

  // Determine how soon the first 4-hour backup should run based on persisted lastSyncAt
  const state = readDbResilienceState();
  const lastSyncMs = state.lastSyncAt ? new Date(state.lastSyncAt).getTime() : 0;
  const elapsedMs = lastSyncMs ? Date.now() - lastSyncMs : Infinity;
  const initialDelayMs = elapsedMs >= SYNC_INTERVAL_MS ? 30 * 1000 : Math.max(30 * 1000, SYNC_INTERVAL_MS - elapsedMs);

  // Schedule catch-up or next 4-hour Hostinger MySQL -> Supabase sync
  const scheduleSyncTick = () => {
    if (!isSupabaseConfigured()) return;
    if (getActiveDatabaseEngine() !== "mysql") {
      // If currently failed over on Supabase, avoid overwriting Supabase from broken MySQL
      return;
    }
    void DbBackupSyncService.syncDatabases({
      direction: "mysql_to_supabase",
      triggeredBy: "4h-scheduler",
    }).catch((err) => {
      console.error("[4H DB Sync Scheduler Error]:", err);
    });
  };

  setTimeout(() => {
    scheduleSyncTick();
    globalForScheduler.__dbSyncInterval = setInterval(scheduleSyncTick, SYNC_INTERVAL_MS);
    if (typeof globalForScheduler.__dbSyncInterval.unref === "function") {
      globalForScheduler.__dbSyncInterval.unref();
    }
  }, initialDelayMs);

  // Periodic health probe for automatic failover if Hostinger MySQL becomes corrupted/deleted/unreachable
  globalForScheduler.__dbHealthInterval = setInterval(() => {
    if (!isSupabaseConfigured()) return;
    if (getActiveDatabaseEngine() !== "mysql") return;
    void DbBackupSyncService.checkAndFailoverIfNeeded().catch(() => {});
  }, HEALTH_CHECK_INTERVAL_MS);

  if (typeof globalForScheduler.__dbHealthInterval.unref === "function") {
    globalForScheduler.__dbHealthInterval.unref();
  }
}
