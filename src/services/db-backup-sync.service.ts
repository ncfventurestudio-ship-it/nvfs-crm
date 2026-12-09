import crypto from "crypto";
import { Prisma, PrismaClient } from "@prisma/client";
import {
  DbTarget,
  getMysqlClient,
  getSupabaseClient,
  isMysqlFatalOrCorruptedError,
  resetDbCircuit,
} from "@/lib/db";
import {
  activateSupabaseFailover,
  getActiveDatabaseEngine,
  isMysqlConfigured,
  isNareeSupabaseConfigured,
  isSupabaseConfigured,
  readCompanyResilienceState,
  recordSyncRun,
  setManualPrimaryDatabase,
  SyncRunSummary,
} from "@/lib/db-failover-state";

export interface ModelSyncPlanItem {
  modelName: string;
  delegateKey: string;
  pkField: string;
  hasUpdatedAt: boolean;
  selfFkFields: string[];
}

export interface DatabaseProbeResult {
  engine: "mysql" | "supabase";
  configured: boolean;
  healthy: boolean;
  schemaReady: boolean;
  status: "HEALTHY" | "SCHEMA_MISSING" | "CORRUPTED" | "UNREACHABLE" | "UNCONFIGURED";
  latencyMs: number | null;
  organizationCount: number | null;
  userCount: number | null;
  error: string | null;
}

const globalForSync = globalThis as unknown as {
  __dbSyncInFlight?: Record<string, Promise<SyncRunSummary> | null>;
};

/**
 * Computes exact topological parent-before-child ordering across all Prisma models using DMMF.
 */
export function getTopologicalModelOrder(): ModelSyncPlanItem[] {
  const models = Prisma.dmmf.datamodel.models;
  const byName = new Map(models.map((m) => [m.name, m]));
  const deps = new Map<string, Set<string>>();
  const adj = new Map<string, string[]>();

  for (const m of models) {
    deps.set(m.name, new Set());
    adj.set(m.name, []);
  }

  for (const m of models) {
    for (const f of m.fields) {
      if (f.relationFromFields && f.relationFromFields.length > 0 && f.type !== m.name && byName.has(f.type)) {
        deps.get(m.name)!.add(f.type);
      }
    }
  }

  const inDegree = new Map<string, number>();
  for (const m of models) {
    const parentDeps = deps.get(m.name)!;
    inDegree.set(m.name, parentDeps.size);
    for (const parent of parentDeps) {
      adj.get(parent)!.push(m.name);
    }
  }

  const queue: string[] = [];
  for (const m of models) {
    if ((inDegree.get(m.name) || 0) === 0) queue.push(m.name);
  }

  const orderedNames: string[] = [];
  while (queue.length > 0) {
    const curr = queue.shift()!;
    orderedNames.push(curr);
    for (const child of adj.get(curr) || []) {
      const nextDeg = (inDegree.get(child) || 0) - 1;
      inDegree.set(child, nextDeg);
      if (nextDeg === 0) queue.push(child);
    }
  }

  // Fallback append any remaining models if a cycle were ever added
  for (const m of models) {
    if (!orderedNames.includes(m.name)) orderedNames.push(m.name);
  }

  return orderedNames.map((name) => {
    const m = byName.get(name)!;
    const pkField = m.fields.find((f) => f.isId)?.name || "id";
    const hasUpdatedAt = m.fields.some((f) => f.name === "updatedAt");
    const selfFkFields: string[] = [];
    for (const f of m.fields) {
      if (f.type === m.name && f.relationFromFields && f.relationFromFields.length > 0) {
        selfFkFields.push(...f.relationFromFields);
      }
    }
    return {
      modelName: m.name,
      delegateKey: m.name[0].toLowerCase() + m.name.slice(1),
      pkField,
      hasUpdatedAt,
      selfFkFields,
    };
  });
}

async function probeSingleClient(
  engine: "mysql" | "supabase",
  client: PrismaClient | null,
  configured: boolean
): Promise<DatabaseProbeResult> {
  if (!configured || !client) {
    return {
      engine,
      configured: false,
      healthy: false,
      schemaReady: false,
      status: "UNCONFIGURED",
      latencyMs: null,
      organizationCount: null,
      userCount: null,
      error:
        engine === "supabase"
          ? "Supabase database URL is not configured"
          : "MySQL database URL is not configured",
    };
  }

  const start = Date.now();
  try {
    await Promise.race([
      client.$queryRaw`SELECT 1`,
      new Promise<never>((_, reject) => setTimeout(() => reject(new Error("Probe timeout (5s)")), 5000)),
    ]);

    try {
      const [organizationCount, userCount] = await Promise.all([
        client.organization.count(),
        client.user.count(),
      ]);
      return {
        engine,
        configured: true,
        healthy: true,
        schemaReady: true,
        status: "HEALTHY",
        latencyMs: Date.now() - start,
        organizationCount,
        userCount,
        error: null,
      };
    } catch (schemaErr) {
      const msg = schemaErr instanceof Error ? schemaErr.message : String(schemaErr);
      const isMissing =
        (schemaErr as { code?: string })?.code === "P2021" ||
        msg.toLowerCase().includes("does not exist") ||
        msg.toLowerCase().includes("doesn't exist");
      return {
        engine,
        configured: true,
        healthy: false,
        schemaReady: false,
        status: isMissing ? (engine === "mysql" ? "CORRUPTED" : "SCHEMA_MISSING") : "CORRUPTED",
        latencyMs: Date.now() - start,
        organizationCount: null,
        userCount: null,
        error: msg,
      };
    }
  } catch (connErr) {
    const msg = connErr instanceof Error ? connErr.message : String(connErr);
    const corrupted = engine === "mysql" && isMysqlFatalOrCorruptedError(connErr) && msg.toLowerCase().includes("corrupt");
    return {
      engine,
      configured: true,
      healthy: false,
      schemaReady: false,
      status: corrupted ? "CORRUPTED" : "UNREACHABLE",
      latencyMs: Date.now() - start,
      organizationCount: null,
      userCount: null,
      error: msg,
    };
  }
}

type DynamicDelegate = {
  findMany: (args?: unknown) => Promise<Array<Record<string, unknown>>>;
  createMany: (args: { data: Array<Record<string, unknown>>; skipDuplicates?: boolean }) => Promise<{ count: number }>;
  upsert: (args: { where: Record<string, unknown>; create: Record<string, unknown>; update: Record<string, unknown> }) => Promise<unknown>;
  update: (args: { where: Record<string, unknown>; data: Record<string, unknown> }) => Promise<unknown>;
  deleteMany: (args: { where: Record<string, unknown> }) => Promise<{ count: number }>;
};

export class DbBackupSyncService {
  static async probeDatabases(companyTarget: DbTarget = "nfvs") {
    const mysqlClient = isMysqlConfigured(companyTarget) ? getMysqlClient(companyTarget) : null;
    const supabaseClient = isSupabaseConfigured(companyTarget) ? getSupabaseClient(companyTarget) : null;

    const [mysql, supabase] = await Promise.all([
      probeSingleClient("mysql", mysqlClient, isMysqlConfigured(companyTarget)),
      probeSingleClient("supabase", supabaseClient, isSupabaseConfigured(companyTarget)),
    ]);

    let naree: {
      mysql: DatabaseProbeResult;
      supabase: DatabaseProbeResult;
      activePrimary: "mysql" | "supabase";
      state: ReturnType<typeof readCompanyResilienceState>;
    } | null = null;

    if (companyTarget === "nfvs" && (isMysqlConfigured("naree") || isNareeSupabaseConfigured())) {
      const [nMysql, nSupa] = await Promise.all([
        probeSingleClient("mysql", isMysqlConfigured("naree") ? getMysqlClient("naree") : null, isMysqlConfigured("naree")),
        probeSingleClient("supabase", isSupabaseConfigured("naree") ? getSupabaseClient("naree") : null, isSupabaseConfigured("naree")),
      ]);
      naree = {
        mysql: nMysql,
        supabase: nSupa,
        activePrimary: getActiveDatabaseEngine("naree"),
        state: readCompanyResilienceState("naree"),
      };
    }

    return {
      mysql,
      supabase,
      activePrimary: getActiveDatabaseEngine(companyTarget),
      state: readCompanyResilienceState(companyTarget),
      ...(naree ? { naree } : {}),
    };
  }

  /**
   * Checks Hostinger MySQL health; if Hostinger is corrupted, wiped, or unreachable while
   * Supabase is healthy and has schema ready, automatically promotes Supabase as primary.
   */
  static async checkAndFailoverIfNeeded(companyTarget: DbTarget = "nfvs"): Promise<{
    failedOver: boolean;
    activePrimary: "mysql" | "supabase";
    companyTarget: DbTarget;
    reason?: string;
  }> {
    const current = getActiveDatabaseEngine(companyTarget);
    if (current === "supabase") {
      return { failedOver: false, activePrimary: "supabase", companyTarget };
    }
    if (!isSupabaseConfigured(companyTarget)) {
      return { failedOver: false, activePrimary: "mysql", companyTarget };
    }

    const { mysql, supabase } = await this.probeDatabases(companyTarget);
    if (!mysql.healthy && supabase.healthy && supabase.schemaReady) {
      const reason = `Auto-failover (${companyTarget.toUpperCase()}): Hostinger MySQL status=${mysql.status} (${mysql.error || "unavailable"})`;
      activateSupabaseFailover(reason, companyTarget);
      return { failedOver: true, activePrimary: "supabase", companyTarget, reason };
    }

    return { failedOver: false, activePrimary: "mysql", companyTarget };
  }

  /**
   * Performs a full, foreign-key-safe synchronization across all CRM models for a company database.
   * - Default direction: Hostinger MySQL -> Supabase PostgreSQL (scheduled every 4 hours).
   * - Recovery direction: Supabase PostgreSQL -> Hostinger MySQL (after repairing a corrupted MySQL DB).
   */
  static async syncDatabases(options: {
    direction?: "mysql_to_supabase" | "supabase_to_mysql";
    triggeredBy?: string;
    pruneDeleted?: boolean;
    companyTarget?: DbTarget;
  } = {}): Promise<SyncRunSummary> {
    const companyTarget: DbTarget = options.companyTarget || "nfvs";
    if (!globalForSync.__dbSyncInFlight) {
      globalForSync.__dbSyncInFlight = {};
    }
    if (globalForSync.__dbSyncInFlight[companyTarget]) {
      return globalForSync.__dbSyncInFlight[companyTarget]!;
    }

    const runPromise = this._executeSync({ ...options, companyTarget }).finally(() => {
      if (globalForSync.__dbSyncInFlight) {
        globalForSync.__dbSyncInFlight[companyTarget] = null;
      }
    });
    globalForSync.__dbSyncInFlight[companyTarget] = runPromise;
    return runPromise;
  }

  private static async _executeSync(options: {
    direction?: "mysql_to_supabase" | "supabase_to_mysql";
    triggeredBy?: string;
    pruneDeleted?: boolean;
    companyTarget: DbTarget;
  }): Promise<SyncRunSummary> {
    const companyTarget = options.companyTarget;
    const direction = options.direction || "mysql_to_supabase";
    const triggeredBy = options.triggeredBy || "scheduler";
    const pruneDeleted = options.pruneDeleted ?? true;
    const startedAt = new Date();
    const runId = `sync_${companyTarget}_${Date.now()}_${crypto.randomBytes(3).toString("hex")}`;
    const errors: string[] = [];
    let tablesSynced = 0;
    let rowsSynced = 0;

    const mysqlClient = getMysqlClient(companyTarget);
    const supabaseClient = getSupabaseClient(companyTarget);

    if (!isMysqlConfigured(companyTarget)) {
      const summary: SyncRunSummary = {
        id: runId,
        companyTarget,
        direction,
        triggeredBy,
        startedAt: startedAt.toISOString(),
        completedAt: new Date().toISOString(),
        durationMs: Date.now() - startedAt.getTime(),
        status: "FAILED",
        tablesSynced: 0,
        rowsSynced: 0,
        errors: [
          companyTarget === "naree"
            ? "Hostinger MySQL NAREE_DATABASE_URL is not configured."
            : "Hostinger MySQL DATABASE_URL is not configured.",
        ],
      };
      recordSyncRun(summary, companyTarget);
      return summary;
    }

    if (!supabaseClient || !isSupabaseConfigured(companyTarget)) {
      const summary: SyncRunSummary = {
        id: runId,
        companyTarget,
        direction,
        triggeredBy,
        startedAt: startedAt.toISOString(),
        completedAt: new Date().toISOString(),
        durationMs: Date.now() - startedAt.getTime(),
        status: "FAILED",
        tablesSynced: 0,
        rowsSynced: 0,
        errors: [
          companyTarget === "naree"
            ? "NAREE_SUPABASE_DATABASE_URL is not configured or Naree Supabase client is unavailable."
            : "SUPABASE_DATABASE_URL is not configured or Supabase client is unavailable.",
        ],
      };
      recordSyncRun(summary, companyTarget);
      return summary;
    }

    const sourceClient = direction === "mysql_to_supabase" ? mysqlClient : supabaseClient;
    const targetClient = direction === "mysql_to_supabase" ? supabaseClient : mysqlClient;

    // Verify source & target before copying
    const [srcProbe, dstProbe] = await Promise.all([
      probeSingleClient(direction === "mysql_to_supabase" ? "mysql" : "supabase", sourceClient, true),
      probeSingleClient(direction === "mysql_to_supabase" ? "supabase" : "mysql", targetClient, true),
    ]);

    if (!srcProbe.healthy) {
      // If Hostinger MySQL is down/corrupt during scheduled mysql_to_supabase backup, auto-failover if Supabase is healthy!
      if (direction === "mysql_to_supabase" && dstProbe.healthy && dstProbe.schemaReady) {
        activateSupabaseFailover(
          `Scheduled backup (${companyTarget.toUpperCase()}) detected Hostinger MySQL ${srcProbe.status}: ${srcProbe.error || "unreachable"}`,
          companyTarget
        );
      }
      const summary: SyncRunSummary = {
        id: runId,
        companyTarget,
        direction,
        triggeredBy,
        startedAt: startedAt.toISOString(),
        completedAt: new Date().toISOString(),
        durationMs: Date.now() - startedAt.getTime(),
        status: "FAILED",
        tablesSynced: 0,
        rowsSynced: 0,
        errors: [`Source database (${direction === "mysql_to_supabase" ? "Hostinger MySQL" : "Supabase"}) is ${srcProbe.status}: ${srcProbe.error}`],
      };
      recordSyncRun(summary, companyTarget);
      return summary;
    }

    if (!dstProbe.healthy) {
      const summary: SyncRunSummary = {
        id: runId,
        companyTarget,
        direction,
        triggeredBy,
        startedAt: startedAt.toISOString(),
        completedAt: new Date().toISOString(),
        durationMs: Date.now() - startedAt.getTime(),
        status: "FAILED",
        tablesSynced: 0,
        rowsSynced: 0,
        errors: [
          dstProbe.status === "SCHEMA_MISSING"
            ? "Target Supabase schema is missing. Run `npm run db:push-supabase` once to create tables in Supabase."
            : `Target database is ${dstProbe.status}: ${dstProbe.error}`,
        ],
      };
      recordSyncRun(summary, companyTarget);
      return summary;
    }

    const plan = getTopologicalModelOrder();
    const sourceIdsByModel = new Map<string, Set<string>>();

    // 1. Forward pass: parent tables -> child tables
    for (const item of plan) {
      const srcDel = (sourceClient as unknown as Record<string, DynamicDelegate>)[item.delegateKey];
      const dstDel = (targetClient as unknown as Record<string, DynamicDelegate>)[item.delegateKey];
      if (!srcDel || !dstDel) continue;

      try {
        const sourceRows = await srcDel.findMany({
          orderBy: { [item.pkField]: "asc" },
        });
        const sourceIdSet = new Set<string>();
        for (const r of sourceRows) {
          const pkVal = r[item.pkField];
          if (pkVal !== undefined && pkVal !== null) sourceIdSet.add(String(pkVal));
        }
        sourceIdsByModel.set(item.modelName, sourceIdSet);

        if (sourceRows.length === 0) {
          tablesSynced++;
          continue;
        }

        // Load existing target PKs + updatedAt to minimize writes
        const existingTargetRows = await dstDel.findMany({
          select: item.hasUpdatedAt
            ? { [item.pkField]: true, updatedAt: true }
            : { [item.pkField]: true },
        });
        const targetMap = new Map<string, number | null>();
        for (const tr of existingTargetRows) {
          const pk = String(tr[item.pkField]);
          const upd = tr.updatedAt ? new Date(tr.updatedAt as string | Date).getTime() : null;
          targetMap.set(pk, upd);
        }

        const toInsert: Array<Record<string, unknown>> = [];
        const toUpdate: Array<Record<string, unknown>> = [];
        const selfFkFollowups: Array<{ pk: unknown; patch: Record<string, unknown> }> = [];

        for (const row of sourceRows) {
          const pk = String(row[item.pkField]);
          const targetUpd = targetMap.get(pk);
          const cleanRow: Record<string, unknown> = { ...row };

          if (item.selfFkFields.length > 0) {
            const patch: Record<string, unknown> = {};
            let hasSelfFk = false;
            for (const fk of item.selfFkFields) {
              if (cleanRow[fk] !== null && cleanRow[fk] !== undefined) {
                patch[fk] = cleanRow[fk];
                hasSelfFk = true;
              }
            }
            if (hasSelfFk) {
              selfFkFollowups.push({ pk: row[item.pkField], patch });
            }
          }

          if (targetUpd === undefined) {
            // Strip self-FKs on initial insert so parent ordering within same table never fails
            if (item.selfFkFields.length > 0) {
              for (const fk of item.selfFkFields) cleanRow[fk] = null;
            }
            toInsert.push(cleanRow);
          } else if (
            !item.hasUpdatedAt ||
            !row.updatedAt ||
            targetUpd === null ||
            new Date(row.updatedAt as string | Date).getTime() > targetUpd
          ) {
            toUpdate.push(cleanRow);
          }
        }

        // Batch insert new rows
        const BATCH = 250;
        for (let i = 0; i < toInsert.length; i += BATCH) {
          const chunk = toInsert.slice(i, i + BATCH);
          try {
            const res = await dstDel.createMany({ data: chunk, skipDuplicates: true });
            rowsSynced += res.count || chunk.length;
          } catch {
            // Fallback row-by-row upsert if a secondary unique key conflicted
            for (const row of chunk) {
              try {
                await dstDel.upsert({
                  where: { [item.pkField]: row[item.pkField] },
                  create: row,
                  update: row,
                });
                rowsSynced++;
              } catch (rowErr) {
                errors.push(`${item.modelName} insert: ${rowErr instanceof Error ? rowErr.message : String(rowErr)}`);
              }
            }
          }
        }

        // Apply self-FK links after all rows in table exist
        for (const fix of selfFkFollowups) {
          try {
            await dstDel.update({
              where: { [item.pkField]: fix.pk },
              data: fix.patch,
            });
          } catch (fkErr) {
            errors.push(`${item.modelName} self-FK: ${fkErr instanceof Error ? fkErr.message : String(fkErr)}`);
          }
        }

        // Update modified rows
        for (const row of toUpdate) {
          const updateData = { ...row };
          delete updateData[item.pkField];
          try {
            await dstDel.update({
              where: { [item.pkField]: row[item.pkField] },
              data: updateData,
            });
            rowsSynced++;
          } catch (updErr) {
            errors.push(`${item.modelName} update: ${updErr instanceof Error ? updErr.message : String(updErr)}`);
          }
        }

        tablesSynced++;
      } catch (tableErr) {
        errors.push(`${item.modelName}: ${tableErr instanceof Error ? tableErr.message : String(tableErr)}`);
      }
    }

    // 2. Reverse pass: prune rows deleted on source only if forward pass had zero errors
    if (pruneDeleted && errors.length === 0) {
      for (let i = plan.length - 1; i >= 0; i--) {
        const item = plan[i];
        const sourceIdSet = sourceIdsByModel.get(item.modelName);
        if (!sourceIdSet) continue;
        const dstDel = (targetClient as unknown as Record<string, DynamicDelegate>)[item.delegateKey];
        if (!dstDel) continue;
        try {
          const dstRows = await dstDel.findMany({ select: { [item.pkField]: true } });
          const staleIds = dstRows
            .map((r) => r[item.pkField])
            .filter((id) => id !== undefined && id !== null && !sourceIdSet.has(String(id)));
          if (staleIds.length > 0) {
            for (let j = 0; j < staleIds.length; j += 250) {
              await dstDel.deleteMany({
                where: { [item.pkField]: { in: staleIds.slice(j, j + 250) } },
              });
            }
          }
        } catch (pruneErr) {
          errors.push(`${item.modelName} prune: ${pruneErr instanceof Error ? pruneErr.message : String(pruneErr)}`);
        }
      }
    }

    const completedAt = new Date();
    const summary: SyncRunSummary = {
      id: runId,
      companyTarget,
      direction,
      triggeredBy,
      startedAt: startedAt.toISOString(),
      completedAt: completedAt.toISOString(),
      durationMs: completedAt.getTime() - startedAt.getTime(),
      status: errors.length === 0 ? "SUCCESS" : tablesSynced > 0 ? "PARTIAL" : "FAILED",
      tablesSynced,
      rowsSynced,
      errors: errors.slice(0, 20),
    };

    recordSyncRun(summary, companyTarget);
    return summary;
  }

  static async switchPrimary(
    target: "mysql" | "supabase",
    syncFirst = false,
    actor = "super-admin",
    companyTarget: DbTarget = "nfvs"
  ) {
    if (target === "mysql") {
      const mysqlProbe = await probeSingleClient(
        "mysql",
        getMysqlClient(companyTarget),
        isMysqlConfigured(companyTarget)
      );
      if (!mysqlProbe.healthy) {
        throw new Error(`Cannot restore Hostinger MySQL (${companyTarget}) as primary: database is ${mysqlProbe.status} (${mysqlProbe.error || "unavailable"})`);
      }
      if (syncFirst) {
        const syncRes = await this.syncDatabases({
          direction: "supabase_to_mysql",
          triggeredBy: `${actor}:restore_before_failback`,
          companyTarget,
        });
        if (syncRes.status === "FAILED") {
          throw new Error(`Restore sync Supabase -> Hostinger (${companyTarget}) failed: ${syncRes.errors[0] || "unknown error"}`);
        }
      }
      resetDbCircuit();
      return setManualPrimaryDatabase("mysql", `Restored to Hostinger MySQL by ${actor}`, companyTarget);
    }

    const supaProbe = await probeSingleClient(
      "supabase",
      getSupabaseClient(companyTarget),
      isSupabaseConfigured(companyTarget)
    );
    if (!supaProbe.healthy || !supaProbe.schemaReady) {
      throw new Error(`Cannot switch primary (${companyTarget}) to Supabase: status=${supaProbe.status} (${supaProbe.error || "not ready"})`);
    }
    if (syncFirst) {
      await this.syncDatabases({
        direction: "mysql_to_supabase",
        triggeredBy: `${actor}:sync_before_switch`,
        companyTarget,
      });
    }
    return setManualPrimaryDatabase("supabase", `Switched primary to Supabase by ${actor}`, companyTarget);
  }
}
