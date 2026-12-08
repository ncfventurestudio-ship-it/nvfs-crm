import fs from "fs";
import path from "path";

export type DatabaseEngine = "mysql" | "supabase";

export interface SyncRunSummary {
  id: string;
  direction: "mysql_to_supabase" | "supabase_to_mysql";
  triggeredBy: string;
  startedAt: string;
  completedAt: string;
  durationMs: number;
  status: "SUCCESS" | "PARTIAL" | "FAILED";
  tablesSynced: number;
  rowsSynced: number;
  errors: string[];
}

export interface DbResilienceState {
  activePrimary: DatabaseEngine;
  failoverTriggeredAt: string | null;
  failoverReason: string | null;
  lastSyncAt: string | null;
  lastSyncStatus: "SUCCESS" | "PARTIAL" | "FAILED" | null;
  lastSyncSummary: SyncRunSummary | null;
  syncHistory: SyncRunSummary[];
  syncIntervalHours: number;
}

export const SYNC_INTERVAL_HOURS = 4;
export const SYNC_INTERVAL_MS = SYNC_INTERVAL_HOURS * 60 * 60 * 1000;

const isNodeRuntime =
  typeof process !== "undefined" &&
  process.env.NEXT_RUNTIME !== "edge" &&
  typeof process.cwd === "function";

function getStateFilePath(): string | null {
  if (!isNodeRuntime) return null;
  return path.resolve(process.cwd(), "storage", ".db-failover-state.json");
}

const DEFAULT_STATE: DbResilienceState = {
  activePrimary: "mysql",
  failoverTriggeredAt: null,
  failoverReason: null,
  lastSyncAt: null,
  lastSyncStatus: null,
  lastSyncSummary: null,
  syncHistory: [],
  syncIntervalHours: SYNC_INTERVAL_HOURS,
};

const globalForState = globalThis as unknown as {
  __dbResilienceState?: DbResilienceState;
};

export function isSupabaseConfigured(): boolean {
  const url = (process.env.SUPABASE_DATABASE_URL || "").trim();
  if (!url || url.includes("[YOUR-PASSWORD]") || url.includes("[PROJECT-REF]")) {
    return false;
  }
  return url.startsWith("postgresql://") || url.startsWith("postgres://");
}

export function isMysqlConfigured(): boolean {
  const url = (process.env.DATABASE_URL || "").trim();
  return url.startsWith("mysql://");
}

export function readDbResilienceState(): DbResilienceState {
  if (globalForState.__dbResilienceState) {
    return globalForState.__dbResilienceState;
  }

  try {
    const statePath = getStateFilePath();
    if (statePath && fs.existsSync(statePath)) {
      const raw = fs.readFileSync(statePath, "utf8");
      const parsed = JSON.parse(raw) as Partial<DbResilienceState>;
      const merged: DbResilienceState = {
        ...DEFAULT_STATE,
        ...parsed,
        syncHistory: Array.isArray(parsed.syncHistory) ? parsed.syncHistory.slice(0, 15) : [],
        syncIntervalHours: SYNC_INTERVAL_HOURS,
      };
      // Never start in supabase mode if SUPABASE_DATABASE_URL is not configured
      if (merged.activePrimary === "supabase" && !isSupabaseConfigured()) {
        merged.activePrimary = "mysql";
      }
      globalForState.__dbResilienceState = merged;
      return merged;
    }
  } catch {
    // Fall back to default in-memory state
  }

  globalForState.__dbResilienceState = { ...DEFAULT_STATE };
  return globalForState.__dbResilienceState;
}

export function writeDbResilienceState(updater: (prev: DbResilienceState) => DbResilienceState): DbResilienceState {
  const current = readDbResilienceState();
  const next = updater({
    ...current,
    syncHistory: [...(current.syncHistory || [])],
  });
  globalForState.__dbResilienceState = next;

  try {
    const statePath = getStateFilePath();
    if (statePath) {
      fs.mkdirSync(path.dirname(statePath), { recursive: true });
      fs.writeFileSync(statePath, JSON.stringify(next, null, 2), "utf8");
    }
  } catch {
    // Non-fatal if filesystem is read-only (e.g. serverless build/edge)
  }

  return next;
}

export function getActiveDatabaseEngine(): DatabaseEngine {
  const state = readDbResilienceState();
  if (state.activePrimary === "supabase" && isSupabaseConfigured()) {
    return "supabase";
  }
  return "mysql";
}

export function activateSupabaseFailover(reason: string): DbResilienceState {
  if (!isSupabaseConfigured()) {
    return readDbResilienceState();
  }
  const state = readDbResilienceState();
  if (state.activePrimary === "supabase") {
    return state;
  }
  console.error(`[DB FAILOVER] Switching primary database from Hostinger MySQL to Supabase PostgreSQL. Reason: ${reason}`);
  return writeDbResilienceState((prev) => ({
    ...prev,
    activePrimary: "supabase",
    failoverTriggeredAt: new Date().toISOString(),
    failoverReason: reason.slice(0, 500),
  }));
}

export function setManualPrimaryDatabase(engine: DatabaseEngine, reason?: string): DbResilienceState {
  if (engine === "supabase" && !isSupabaseConfigured()) {
    throw new Error("SUPABASE_DATABASE_URL is not configured");
  }
  return writeDbResilienceState((prev) => ({
    ...prev,
    activePrimary: engine,
    failoverTriggeredAt: engine === "supabase" ? new Date().toISOString() : null,
    failoverReason: engine === "supabase" ? (reason || "Manual switch to Supabase") : null,
  }));
}

export function recordSyncRun(summary: SyncRunSummary): DbResilienceState {
  return writeDbResilienceState((prev) => ({
    ...prev,
    lastSyncAt: summary.completedAt,
    lastSyncStatus: summary.status,
    lastSyncSummary: summary,
    syncHistory: [summary, ...(prev.syncHistory || [])].slice(0, 15),
  }));
}
