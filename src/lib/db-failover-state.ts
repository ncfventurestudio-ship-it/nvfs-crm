import fs from "fs";
import path from "path";

export type DatabaseEngine = "mysql" | "supabase";
export type DbCompanyTarget = "nfvs" | "naree";

export interface SyncRunSummary {
  id: string;
  companyTarget?: DbCompanyTarget;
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

export interface CompanyResilienceState {
  activePrimary: DatabaseEngine;
  failoverTriggeredAt: string | null;
  failoverReason: string | null;
  lastSyncAt: string | null;
  lastSyncStatus: "SUCCESS" | "PARTIAL" | "FAILED" | null;
  lastSyncSummary: SyncRunSummary | null;
  syncHistory: SyncRunSummary[];
  syncIntervalHours: number;
}

export interface DbResilienceState extends CompanyResilienceState {
  naree?: CompanyResilienceState;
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

const DEFAULT_COMPANY_STATE: CompanyResilienceState = {
  activePrimary: "mysql",
  failoverTriggeredAt: null,
  failoverReason: null,
  lastSyncAt: null,
  lastSyncStatus: null,
  lastSyncSummary: null,
  syncHistory: [],
  syncIntervalHours: SYNC_INTERVAL_HOURS,
};

const DEFAULT_STATE: DbResilienceState = {
  ...DEFAULT_COMPANY_STATE,
  naree: { ...DEFAULT_COMPANY_STATE },
};

const globalForState = globalThis as unknown as {
  __dbResilienceState?: DbResilienceState;
};

function isValidPostgresUrl(rawUrl: string | undefined): boolean {
  const url = (rawUrl || "").trim();
  if (
    !url ||
    url.includes("[YOUR-PASSWORD]") ||
    url.includes("[PROJECT-REF]") ||
    url.includes("[NAREE-PROJECT-REF]")
  ) {
    return false;
  }
  return url.startsWith("postgresql://") || url.startsWith("postgres://");
}

export function isSupabaseConfigured(target: DbCompanyTarget = "nfvs"): boolean {
  if (target === "naree") {
    return isValidPostgresUrl(process.env.NAREE_SUPABASE_DATABASE_URL);
  }
  return isValidPostgresUrl(process.env.SUPABASE_DATABASE_URL);
}

export function isNareeSupabaseConfigured(): boolean {
  return isSupabaseConfigured("naree");
}

export function isMysqlConfigured(target: DbCompanyTarget = "nfvs"): boolean {
  const raw = target === "naree" ? process.env.NAREE_DATABASE_URL : process.env.DATABASE_URL;
  return (raw || "").trim().startsWith("mysql://");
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
      const nareeParsed = (parsed.naree || {}) as Partial<CompanyResilienceState>;
      const mergedNaree: CompanyResilienceState = {
        ...DEFAULT_COMPANY_STATE,
        ...nareeParsed,
        syncHistory: Array.isArray(nareeParsed.syncHistory) ? nareeParsed.syncHistory.slice(0, 15) : [],
        syncIntervalHours: SYNC_INTERVAL_HOURS,
      };
      if (mergedNaree.activePrimary === "supabase" && !isSupabaseConfigured("naree")) {
        mergedNaree.activePrimary = "mysql";
      }

      const merged: DbResilienceState = {
        ...DEFAULT_COMPANY_STATE,
        ...parsed,
        syncHistory: Array.isArray(parsed.syncHistory) ? parsed.syncHistory.slice(0, 15) : [],
        syncIntervalHours: SYNC_INTERVAL_HOURS,
        naree: mergedNaree,
      };
      if (merged.activePrimary === "supabase" && !isSupabaseConfigured("nfvs")) {
        merged.activePrimary = "mysql";
      }
      globalForState.__dbResilienceState = merged;
      return merged;
    }
  } catch {
    // Fall back to default in-memory state
  }

  globalForState.__dbResilienceState = {
    ...DEFAULT_STATE,
    naree: { ...DEFAULT_COMPANY_STATE },
  };
  return globalForState.__dbResilienceState;
}

export function readCompanyResilienceState(target: DbCompanyTarget = "nfvs"): CompanyResilienceState {
  const full = readDbResilienceState();
  if (target === "naree") {
    return full.naree || { ...DEFAULT_COMPANY_STATE };
  }
  return full;
}

export function writeDbResilienceState(
  updater: (prev: DbResilienceState) => DbResilienceState
): DbResilienceState {
  const current = readDbResilienceState();
  const next = updater({
    ...current,
    syncHistory: [...(current.syncHistory || [])],
    naree: {
      ...(current.naree || DEFAULT_COMPANY_STATE),
      syncHistory: [...(current.naree?.syncHistory || [])],
    },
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

function updateTargetState(
  target: DbCompanyTarget,
  updater: (prev: CompanyResilienceState) => CompanyResilienceState
): DbResilienceState {
  return writeDbResilienceState((prev) => {
    if (target === "naree") {
      return {
        ...prev,
        naree: updater(prev.naree || { ...DEFAULT_COMPANY_STATE }),
      };
    }
    const updatedTop = updater(prev);
    return {
      ...updatedTop,
      naree: prev.naree,
    };
  });
}

export function getActiveDatabaseEngine(target: DbCompanyTarget = "nfvs"): DatabaseEngine {
  const state = readCompanyResilienceState(target);
  if (state.activePrimary === "supabase" && isSupabaseConfigured(target)) {
    return "supabase";
  }
  return "mysql";
}

export function activateSupabaseFailover(
  reason: string,
  target: DbCompanyTarget = "nfvs"
): DbResilienceState {
  if (!isSupabaseConfigured(target)) {
    return readDbResilienceState();
  }
  const state = readCompanyResilienceState(target);
  if (state.activePrimary === "supabase") {
    return readDbResilienceState();
  }
  console.error(
    `[DB FAILOVER:${target.toUpperCase()}] Switching primary database from Hostinger MySQL to Supabase PostgreSQL. Reason: ${reason}`
  );
  return updateTargetState(target, (prev) => ({
    ...prev,
    activePrimary: "supabase",
    failoverTriggeredAt: new Date().toISOString(),
    failoverReason: reason.slice(0, 500),
  }));
}

export function setManualPrimaryDatabase(
  engine: DatabaseEngine,
  reason?: string,
  target: DbCompanyTarget = "nfvs"
): DbResilienceState {
  if (engine === "supabase" && !isSupabaseConfigured(target)) {
    throw new Error(
      target === "naree"
        ? "NAREE_SUPABASE_DATABASE_URL is not configured"
        : "SUPABASE_DATABASE_URL is not configured"
    );
  }
  return updateTargetState(target, (prev) => ({
    ...prev,
    activePrimary: engine,
    failoverTriggeredAt: engine === "supabase" ? new Date().toISOString() : null,
    failoverReason: engine === "supabase" ? reason || "Manual switch to Supabase" : null,
  }));
}

export function recordSyncRun(
  summary: SyncRunSummary,
  target: DbCompanyTarget = "nfvs"
): DbResilienceState {
  return updateTargetState(target, (prev) => ({
    ...prev,
    lastSyncAt: summary.completedAt,
    lastSyncStatus: summary.status,
    lastSyncSummary: summary,
    syncHistory: [summary, ...(prev.syncHistory || [])].slice(0, 15),
  }));
}
