import { PrismaClient } from "@prisma/client";

const globalForPrisma = globalThis as unknown as {
  prisma: PrismaClient | undefined;
  circuitOpenUntil?: number;
};

const isDebug = process.env.DEBUG_PRISMA === "true";

export const db =
  globalForPrisma.prisma ??
  new PrismaClient({
    log: isDebug
      ? ["query", "error", "warn"]
      : [
          { emit: "event", level: "error" },
          { emit: "event", level: "warn" },
        ],
  });

if (!isDebug) {
  (db as any).$on?.("error", () => {});
  (db as any).$on?.("warn", () => {});
}

if (process.env.NODE_ENV !== "production") globalForPrisma.prisma = db;

/**
 * Fast circuit-breaker for cloud database availability.
 * When the remote database tenant is unreachable or paused, avoids repeated connection
 * attempts that cause terminal error spam and thread blocking.
 */
export function isDbCircuitOpen(): boolean {
  if (globalForPrisma.circuitOpenUntil === 0) return false;
  return typeof globalForPrisma.circuitOpenUntil === "number" && Date.now() < globalForPrisma.circuitOpenUntil;
}

export function recordDbFailure(err?: any) {
  const errMsg = String(err?.message || err || "");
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

  // Keep circuit open for 24 hours if tenant not found, or 30 seconds for transient network errors
  globalForPrisma.circuitOpenUntil = Date.now() + (isFatalTenant ? 86_400_000 : 30_000);
}

export function resetDbCircuit() {
  globalForPrisma.circuitOpenUntil = 0;
}
