import { AsyncLocalStorage } from "async_hooks";
import { PrismaClient } from "@prisma/client";
import { PrismaClient as PgPrismaClient } from "@prisma/postgres-client";
import {
  activateSupabaseFailover,
  DatabaseEngine,
  getActiveDatabaseEngine,
  isNareeSupabaseConfigured,
  isSupabaseConfigured,
} from "@/lib/db-failover-state";
import {
  ACTIVE_DB_COOKIE_NAME,
  DbTarget,
  decodeOpaqueToken,
  verifyDbTargetCookie,
} from "@/lib/edge-session";

export type { DbTarget };

type SupabasePrismaClient = PrismaClient;

const globalForPrisma = globalThis as unknown as {
  mysqlPrisma: PrismaClient | undefined;
  nareeMysqlPrisma: PrismaClient | undefined;
  supabasePrisma: SupabasePrismaClient | undefined;
  nareeSupabasePrisma: SupabasePrismaClient | undefined;
  circuitOpenUntil?: number;
  __dbRootOverrides?: Record<string | symbol, unknown>;
  __dbDelegateOverrides?: Map<string | symbol, Record<string | symbol, unknown>>;
};

const dbTargetStorage = new AsyncLocalStorage<DbTarget>();
const isDebug = process.env.DEBUG_PRISMA === "true";

export function isNareeMysqlConfigured(): boolean {
  const url = (process.env.NAREE_DATABASE_URL || "").trim();
  return url.startsWith("mysql://");
}

export function resolveDbTargetForOrganization(org?: {
  code?: string | null;
  name?: string | null;
} | null): DbTarget {
  if (!org || !isNareeMysqlConfigured()) return "nfvs";
  const code = (org.code || "").trim().toUpperCase();
  const name = (org.name || "").trim().toLowerCase();
  if (
    code === "NAREE" ||
    code === "NF" ||
    (name.includes("naree foundation") && !name.includes("venture"))
  ) {
    return "naree";
  }
  return "nfvs";
}

export function runWithDbTarget<T>(target: DbTarget, fn: () => Promise<T>): Promise<T> {
  return dbTargetStorage.run(target, fn);
}

export function getExplicitDbTarget(): DbTarget | undefined {
  return dbTargetStorage.getStore();
}

function attachQuietLogs(client: PrismaClient) {
  if (!isDebug) {
    (client as unknown as { $on?: (ev: string, cb: () => void) => void }).$on?.("error", () => {});
    (client as unknown as { $on?: (ev: string, cb: () => void) => void }).$on?.("warn", () => {});
  }
}

function createMysqlClient(target: DbTarget = "nfvs"): PrismaClient {
  if (target === "naree" && isNareeMysqlConfigured()) {
    if (globalForPrisma.nareeMysqlPrisma) return globalForPrisma.nareeMysqlPrisma;
    const client = new PrismaClient({
      datasources: {
        db: { url: process.env.NAREE_DATABASE_URL },
      },
      log: isDebug
        ? ["query", "error", "warn"]
        : [
            { emit: "event", level: "error" },
            { emit: "event", level: "warn" },
          ],
    });
    attachQuietLogs(client);
    globalForPrisma.nareeMysqlPrisma = client;
    return client;
  }

  if (globalForPrisma.mysqlPrisma) return globalForPrisma.mysqlPrisma;
  const client = new PrismaClient({
    log: isDebug
      ? ["query", "error", "warn"]
      : [
          { emit: "event", level: "error" },
          { emit: "event", level: "warn" },
        ],
  });
  attachQuietLogs(client);
  globalForPrisma.mysqlPrisma = client;
  return client;
}

export function getMysqlClient(target: DbTarget = "nfvs"): PrismaClient {
  return createMysqlClient(target);
}

export function getSupabaseClient(target: DbTarget = "nfvs"): SupabasePrismaClient | null {
  if (target === "naree") {
    if (!isNareeSupabaseConfigured()) return null;
    if (globalForPrisma.nareeSupabasePrisma) return globalForPrisma.nareeSupabasePrisma;

    try {
      const pgClient = new PgPrismaClient({
        datasources: {
          db: { url: process.env.NAREE_SUPABASE_DATABASE_URL },
        },
        log: isDebug
          ? ["query", "error", "warn"]
          : [
              { emit: "event", level: "error" },
              { emit: "event", level: "warn" },
            ],
      }) as unknown as SupabasePrismaClient;
      attachQuietLogs(pgClient);
      globalForPrisma.nareeSupabasePrisma = pgClient;
      return pgClient;
    } catch (err) {
      console.error("[Naree Supabase Client Init Error]:", err);
      return null;
    }
  }

  if (!isSupabaseConfigured("nfvs")) return null;
  if (globalForPrisma.supabasePrisma) return globalForPrisma.supabasePrisma;

  try {
    const pgClient = new PgPrismaClient({
      datasources: {
        db: { url: process.env.SUPABASE_DATABASE_URL },
      },
      log: isDebug
        ? ["query", "error", "warn"]
        : [
            { emit: "event", level: "error" },
            { emit: "event", level: "warn" },
          ],
    }) as unknown as SupabasePrismaClient;
    attachQuietLogs(pgClient);
    globalForPrisma.supabasePrisma = pgClient;
    return pgClient;
  } catch (err) {
    console.error("[Supabase Client Init Error]:", err);
    return null;
  }
}

export async function resolveActiveDbTarget(): Promise<DbTarget> {
  const explicit = dbTargetStorage.getStore();
  if (explicit) {
    return explicit === "naree" && isNareeMysqlConfigured() ? "naree" : "nfvs";
  }

  if (
    typeof process !== "undefined" &&
    process.env.NEXT_RUNTIME !== "edge" &&
    isNareeMysqlConfigured()
  ) {
    try {
      const { cookies } = await import("next/headers");
      const cookieStore = await cookies();
      const rawSession = cookieStore.get("nfvs_session")?.value;
      if (rawSession && rawSession.startsWith("sess_")) {
        const decoded = decodeOpaqueToken(rawSession);
        if (decoded) {
          const signedDb = verifyDbTargetCookie(
            cookieStore.get(ACTIVE_DB_COOKIE_NAME)?.value,
            decoded.sessionId
          );
          if (signedDb) return signedDb;
          if (decoded.homeDb === "naree") return "naree";
        }
      }
    } catch {
      // Outside a Next.js request context (scripts, background jobs, unit tests) -> default to nfvs
    }
  }

  return "nfvs";
}

export function getActiveClient(target: DbTarget = "nfvs"): {
  engine: DatabaseEngine;
  client: PrismaClient;
  target: DbTarget;
} {
  const effectiveTarget: DbTarget =
    target === "naree" && (isNareeMysqlConfigured() || isNareeSupabaseConfigured())
      ? "naree"
      : "nfvs";

  const engine = getActiveDatabaseEngine(effectiveTarget);
  if (engine === "supabase") {
    const pg = getSupabaseClient(effectiveTarget);
    if (pg) return { engine: "supabase", client: pg, target: effectiveTarget };
  }
  return { engine: "mysql", client: getMysqlClient(effectiveTarget), target: effectiveTarget };
}

/**
 * Determines whether a MySQL error indicates database corruption, deletion, or total unavailability
 * (as opposed to normal application-level errors like unique constraint P2002 or not-found P2025).
 */
export function isMysqlFatalOrCorruptedError(err: unknown, modelName?: string): boolean {
  const e = err as { code?: string; message?: string } | null;
  const code = String(e?.code || "");
  const msg = String(e?.message || err || "");

  if (["P1000", "P1001", "P1002", "P1003", "P1008", "P1011", "P1017"].includes(code)) {
    return true;
  }

  if (code === "P2021" && modelName !== "idCardFolder" && modelName !== "idCardFile") {
    return true;
  }

  const lower = msg.toLowerCase();
  const fatalSubstrings = [
    "can't reach database server",
    "unknown database",
    "er_bad_db_error",
    "econnrefused",
    "enotfound",
    "etimedout",
    "econnreset",
    "connection pool timeout",
    "database operation timed out",
    "database cluster offline",
    "server has closed the connection",
    "is marked as crashed",
    "corrupt",
    "got error",
    "storage engine",
    "er_crashed_on_usage",
  ];
  return fatalSubstrings.some((s) => lower.includes(s));
}

function isSupabaseHealthyQuickCheck(pg: SupabasePrismaClient): Promise<boolean> {
  return pg.$queryRaw`SELECT 1`
    .then(() => true)
    .catch(() => false);
}

const rootOverrides: Record<string | symbol, unknown> =
  globalForPrisma.__dbRootOverrides ?? (globalForPrisma.__dbRootOverrides = {});
const delegateOverrides: Map<string | symbol, Record<string | symbol, unknown>> =
  globalForPrisma.__dbDelegateOverrides ?? (globalForPrisma.__dbDelegateOverrides = new Map());
const delegateProxies = new Map<string | symbol, unknown>();

const DELEGATE_METHODS = new Set([
  "findUnique",
  "findUniqueOrThrow",
  "findFirst",
  "findFirstOrThrow",
  "findMany",
  "create",
  "createMany",
  "createManyAndReturn",
  "update",
  "updateMany",
  "upsert",
  "delete",
  "deleteMany",
  "count",
  "aggregate",
  "groupBy",
]);

function getModelDelegateProxy(modelProp: string | symbol): unknown {
  if (delegateProxies.has(modelProp)) {
    return delegateProxies.get(modelProp);
  }

  const proxy = new Proxy(
    {},
    {
      get(_target, methodProp) {
        const overrides = delegateOverrides.get(modelProp);
        if (overrides && methodProp in overrides) {
          return overrides[methodProp];
        }

        const explicitTarget = dbTargetStorage.getStore() || "nfvs";
        const { client: syncClient } = getActiveClient(explicitTarget);
        const syncDelegate = (
          syncClient as unknown as Record<string | symbol, Record<string | symbol, unknown>>
        )[modelProp];
        if (!syncDelegate) return undefined;

        const syncMember = syncDelegate[methodProp];
        if (typeof syncMember !== "function") return syncMember;

        if (!DELEGATE_METHODS.has(String(methodProp))) {
          return (syncMember as (...args: unknown[]) => unknown).bind(syncDelegate);
        }

        return async (...args: unknown[]) => {
          const target = await resolveActiveDbTarget();
          const { engine, client } = getActiveClient(target);
          const activeDelegate = (
            client as unknown as Record<string | symbol, Record<string | symbol, unknown>>
          )[modelProp];
          const member = activeDelegate?.[methodProp] as
            | ((...a: unknown[]) => Promise<unknown>)
            | undefined;

          if (typeof member !== "function") {
            throw new Error(`Invalid Prisma delegate method ${String(modelProp)}.${String(methodProp)}`);
          }

          try {
            return await member.apply(activeDelegate, args);
          } catch (err) {
            // Automatic live failover to each company's own isolated Supabase PostgreSQL project
            if (
              engine === "mysql" &&
              process.env.NODE_ENV !== "test" &&
              isSupabaseConfigured(target) &&
              isMysqlFatalOrCorruptedError(err, String(modelProp))
            ) {
              const pg = getSupabaseClient(target);
              if (pg && (await isSupabaseHealthyQuickCheck(pg))) {
                const msg = err instanceof Error ? err.message : String(err);
                activateSupabaseFailover(
                  `MySQL error on ${String(modelProp)}.${String(methodProp)}: ${msg}`,
                  target
                );
                const pgDelegate = (
                  pg as unknown as Record<string | symbol, Record<string | symbol, unknown>>
                )[modelProp];
                const pgMethod = pgDelegate?.[methodProp] as
                  | ((...a: unknown[]) => Promise<unknown>)
                  | undefined;
                if (typeof pgMethod === "function") {
                  return await pgMethod.apply(pgDelegate, args);
                }
              }
            }
            throw err;
          }
        };
      },
      set(_target, methodProp, value) {
        let overrides = delegateOverrides.get(modelProp);
        if (!overrides) {
          overrides = {};
          delegateOverrides.set(modelProp, overrides);
        }
        overrides[methodProp] = value;
        return true;
      },
    }
  );

  delegateProxies.set(modelProp, proxy);
  return proxy;
}

const TOP_LEVEL_QUERY_METHODS = new Set([
  "$queryRaw",
  "$queryRawUnsafe",
  "$executeRaw",
  "$executeRawUnsafe",
  "$transaction",
]);

export const db: PrismaClient = new Proxy({} as PrismaClient, {
  get(_target, prop) {
    if (prop in rootOverrides) {
      return rootOverrides[prop];
    }

    const explicitTarget = dbTargetStorage.getStore() || "nfvs";
    const { client: syncClient } = getActiveClient(explicitTarget);
    const rawVal = (syncClient as unknown as Record<string | symbol, unknown>)[prop];

    if (
      typeof prop === "string" &&
      !prop.startsWith("$") &&
      !prop.startsWith("_") &&
      rawVal &&
      typeof rawVal === "object"
    ) {
      return getModelDelegateProxy(prop);
    }

    if (typeof rawVal === "function") {
      if (TOP_LEVEL_QUERY_METHODS.has(String(prop))) {
        return async (...args: unknown[]) => {
          const target = await resolveActiveDbTarget();
          const { engine, client } = getActiveClient(target);
          const method = (client as unknown as Record<string | symbol, unknown>)[prop];
          if (typeof method !== "function") {
            throw new Error(`Invalid Prisma top-level method ${String(prop)}`);
          }

          try {
            return await (method as (...a: unknown[]) => Promise<unknown>).apply(client, args);
          } catch (err) {
            if (
              engine === "mysql" &&
              process.env.NODE_ENV !== "test" &&
              isSupabaseConfigured(target) &&
              isMysqlFatalOrCorruptedError(err)
            ) {
              const pg = getSupabaseClient(target);
              if (pg && (await isSupabaseHealthyQuickCheck(pg))) {
                const msg = err instanceof Error ? err.message : String(err);
                activateSupabaseFailover(`MySQL error on ${String(prop)}: ${msg}`, target);
                const pgMethod = (pg as unknown as Record<string | symbol, unknown>)[prop];
                if (typeof pgMethod === "function") {
                  return await (pgMethod as (...a: unknown[]) => Promise<unknown>).apply(pg, args);
                }
              }
            }
            throw err;
          }
        };
      }
      return (rawVal as (...a: unknown[]) => unknown).bind(syncClient);
    }

    return rawVal;
  },
  set(_target, prop, value) {
    rootOverrides[prop] = value;
    return true;
  },
});

export function isDbCircuitOpen(target?: DbTarget): boolean {
  const effective = target || getExplicitDbTarget() || "nfvs";
  if (getActiveDatabaseEngine(effective) === "supabase" && isSupabaseConfigured(effective)) {
    return false;
  }
  if (globalForPrisma.circuitOpenUntil === 0) return false;
  return (
    typeof globalForPrisma.circuitOpenUntil === "number" &&
    Date.now() < globalForPrisma.circuitOpenUntil
  );
}

export function recordDbFailure(err?: unknown) {
  const target = getExplicitDbTarget() || "nfvs";
  if (
    isSupabaseConfigured(target) &&
    isMysqlFatalOrCorruptedError(err)
  ) {
    const pg = getSupabaseClient(target);
    if (pg) {
      void isSupabaseHealthyQuickCheck(pg).then((ok) => {
        if (ok) {
          const msg = err instanceof Error ? err.message : String(err || "MySQL failure");
          activateSupabaseFailover(msg, target);
        }
      });
      return;
    }
  }

  const errMsg = String((err as { message?: string })?.message || err || "");
  const isFatalTenant =
    errMsg.includes("ENOTFOUND") ||
    errMsg.includes("not found") ||
    errMsg.includes("Can't reach database server");
  const isNetworkOrConnError =
    isFatalTenant ||
    errMsg.includes("ECONNREFUSED") ||
    errMsg.includes("ETIMEDOUT") ||
    errMsg.includes("ECONNRESET") ||
    errMsg.includes("Connection pool timeout") ||
    errMsg.includes("Database cluster offline") ||
    errMsg.includes("Database operation timed out");

  if (!isNetworkOrConnError) {
    return;
  }

  globalForPrisma.circuitOpenUntil = Date.now() + (isFatalTenant ? 86_400_000 : 30_000);
}

export function resetDbCircuit() {
  globalForPrisma.circuitOpenUntil = 0;
}
