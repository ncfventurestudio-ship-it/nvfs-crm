import { PrismaClient } from "@prisma/client";
import { PrismaClient as PgPrismaClient } from "@prisma/postgres-client";
import {
  activateSupabaseFailover,
  DatabaseEngine,
  getActiveDatabaseEngine,
  isSupabaseConfigured,
} from "@/lib/db-failover-state";

type SupabasePrismaClient = PrismaClient;

const globalForPrisma = globalThis as unknown as {
  mysqlPrisma: PrismaClient | undefined;
  supabasePrisma: SupabasePrismaClient | undefined;
  circuitOpenUntil?: number;
  __dbRootOverrides?: Record<string | symbol, unknown>;
  __dbDelegateOverrides?: Map<string | symbol, Record<string | symbol, unknown>>;
};

const isDebug = process.env.DEBUG_PRISMA === "true";

function createMysqlClient(): PrismaClient {
  if (globalForPrisma.mysqlPrisma) return globalForPrisma.mysqlPrisma;
  const client = new PrismaClient({
    log: isDebug
      ? ["query", "error", "warn"]
      : [
          { emit: "event", level: "error" },
          { emit: "event", level: "warn" },
        ],
  });
  if (!isDebug) {
    (client as unknown as { $on?: (ev: string, cb: () => void) => void }).$on?.("error", () => {});
    (client as unknown as { $on?: (ev: string, cb: () => void) => void }).$on?.("warn", () => {});
  }
  globalForPrisma.mysqlPrisma = client;
  return client;
}

export function getMysqlClient(): PrismaClient {
  return createMysqlClient();
}

export function getSupabaseClient(): SupabasePrismaClient | null {
  if (!isSupabaseConfigured()) return null;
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
    if (!isDebug) {
      (pgClient as unknown as { $on?: (ev: string, cb: () => void) => void }).$on?.("error", () => {});
      (pgClient as unknown as { $on?: (ev: string, cb: () => void) => void }).$on?.("warn", () => {});
    }
    globalForPrisma.supabasePrisma = pgClient;
    return pgClient;
  } catch (err) {
    console.error("[Supabase Client Init Error]:", err);
    return null;
  }
}

export function getActiveClient(): { engine: DatabaseEngine; client: PrismaClient } {
  const engine = getActiveDatabaseEngine();
  if (engine === "supabase") {
    const pg = getSupabaseClient();
    if (pg) return { engine: "supabase", client: pg };
  }
  return { engine: "mysql", client: getMysqlClient() };
}

/**
 * Determines whether a MySQL error indicates database corruption, deletion, or total unavailability
 * (as opposed to normal application-level errors like unique constraint P2002 or not-found P2025).
 */
export function isMysqlFatalOrCorruptedError(err: unknown, modelName?: string): boolean {
  const e = err as { code?: string; message?: string } | null;
  const code = String(e?.code || "");
  const msg = String(e?.message || err || "");

  // Prisma connectivity & missing-DB error codes
  if (["P1000", "P1001", "P1002", "P1003", "P1008", "P1011", "P1017"].includes(code)) {
    return true;
  }

  // Missing core tables (e.g. Hostinger MySQL DB wiped/deleted)
  // Note: optional IdCardFolder/IdCardFile auto-create themselves via ensureIdCardDriveTables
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

// Shared override maps on globalThis so test suites mocking `db.user.findUnique = ...` work across any import path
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

        const { engine, client } = getActiveClient();
        const activeDelegate = (client as unknown as Record<string | symbol, Record<string | symbol, unknown>>)[modelProp];
        if (!activeDelegate) return undefined;

        const member = activeDelegate[methodProp];
        if (typeof member !== "function") return member;

        if (!DELEGATE_METHODS.has(String(methodProp))) {
          return (member as (...args: unknown[]) => unknown).bind(activeDelegate);
        }

        return async (...args: unknown[]) => {
          try {
            return await (member as (...a: unknown[]) => Promise<unknown>).apply(activeDelegate, args);
          } catch (err) {
            // Automatic live failover from Hostinger MySQL to Supabase PostgreSQL on fatal/corrupt/deleted DB errors
            if (
              engine === "mysql" &&
              process.env.NODE_ENV !== "test" &&
              isSupabaseConfigured() &&
              isMysqlFatalOrCorruptedError(err, String(modelProp))
            ) {
              const pg = getSupabaseClient();
              if (pg && (await isSupabaseHealthyQuickCheck(pg))) {
                const msg = err instanceof Error ? err.message : String(err);
                activateSupabaseFailover(`MySQL error on ${String(modelProp)}.${String(methodProp)}: ${msg}`);
                const pgDelegate = (pg as unknown as Record<string | symbol, Record<string | symbol, unknown>>)[modelProp];
                const pgMethod = pgDelegate?.[methodProp] as ((...a: unknown[]) => Promise<unknown>) | undefined;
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

    const { engine, client } = getActiveClient();
    const rawVal = (client as unknown as Record<string | symbol, unknown>)[prop];

    // If it's a Prisma model delegate (object with findMany/findUnique/etc.), wrap it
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
          try {
            return await (rawVal as (...a: unknown[]) => Promise<unknown>).apply(client, args);
          } catch (err) {
            if (
              engine === "mysql" &&
              process.env.NODE_ENV !== "test" &&
              isSupabaseConfigured() &&
              isMysqlFatalOrCorruptedError(err)
            ) {
              const pg = getSupabaseClient();
              if (pg && (await isSupabaseHealthyQuickCheck(pg))) {
                const msg = err instanceof Error ? err.message : String(err);
                activateSupabaseFailover(`MySQL error on ${String(prop)}: ${msg}`);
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
      return (rawVal as (...a: unknown[]) => unknown).bind(client);
    }

    return rawVal;
  },
  set(_target, prop, value) {
    rootOverrides[prop] = value;
    return true;
  },
});

/**
 * Fast circuit-breaker for cloud database availability.
 * If Supabase failover is active and healthy, the circuit stays closed so traffic flows to Supabase.
 */
export function isDbCircuitOpen(): boolean {
  if (getActiveDatabaseEngine() === "supabase" && isSupabaseConfigured()) {
    return false;
  }
  if (globalForPrisma.circuitOpenUntil === 0) return false;
  return typeof globalForPrisma.circuitOpenUntil === "number" && Date.now() < globalForPrisma.circuitOpenUntil;
}

export function recordDbFailure(err?: unknown) {
  if (isSupabaseConfigured() && isMysqlFatalOrCorruptedError(err)) {
    const pg = getSupabaseClient();
    if (pg) {
      // Trigger async check & failover so subsequent requests immediately route to Supabase
      void isSupabaseHealthyQuickCheck(pg).then((ok) => {
        if (ok) {
          const msg = err instanceof Error ? err.message : String(err || "MySQL failure");
          activateSupabaseFailover(msg);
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
