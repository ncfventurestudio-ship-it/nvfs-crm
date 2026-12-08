import fs from "fs";
import path from "path";
import { Prisma } from "@prisma/client";
import {
  db,
  getMysqlClient,
  isMysqlFatalOrCorruptedError,
} from "@/lib/db";
import {
  getActiveDatabaseEngine,
  setManualPrimaryDatabase,
} from "@/lib/db-failover-state";
import { getTopologicalModelOrder } from "@/services/db-backup-sync.service";

async function runTests() {
  console.log("================================================================================");
  console.log("   DUAL-DATABASE 4H BACKUP SYNC & AUTOMATIC SUPABASE FAILOVER VERIFICATION      ");
  console.log("================================================================================\n");

  let passed = 0;
  let failed = 0;

  function assert(condition: boolean, name: string, details = "") {
    if (condition) {
      console.log(` ✅ [PASS] ${name}`);
      passed++;
    } else {
      console.error(` ❌ [FAIL] ${name}${details ? `: ${details}` : ""}`);
      failed++;
    }
  }

  // 1. Topological model ordering across all 113 models
  const plan = getTopologicalModelOrder();
  const idx = (name: string) => plan.findIndex((p) => p.modelName === name);
  assert(
    plan.length === Prisma.dmmf.datamodel.models.length &&
      idx("Organization") < idx("Department") &&
      idx("Department") < idx("Employee") &&
      idx("Role") < idx("User") &&
      idx("IdCardFolder") < idx("IdCardFile"),
    `Test 1: Topological sort orders all ${plan.length} models parent-before-child`
  );

  // 2. Generated PostgreSQL Prisma client loads cleanly
  const pgSchemaExists = fs.existsSync(path.join(process.cwd(), "prisma", "schema.postgres.prisma"));
  const pgClientModule = await import("@prisma/postgres-client");
  assert(
    pgSchemaExists && typeof pgClientModule.PrismaClient === "function",
    "Test 2: prisma/schema.postgres.prisma & @prisma/postgres-client are generated"
  );

  // 3. Fatal/corruption vs application error classification
  assert(
    isMysqlFatalOrCorruptedError({ code: "P1003", message: "Unknown database" }, "user") &&
      isMysqlFatalOrCorruptedError({ message: "Table 'crm.User' is marked as crashed" }, "user") &&
      isMysqlFatalOrCorruptedError({ code: "P2021", message: "Table User does not exist" }, "user") &&
      !isMysqlFatalOrCorruptedError({ code: "P2002", message: "Unique constraint failed" }, "user") &&
      !isMysqlFatalOrCorruptedError({ code: "P2025", message: "Record not found" }, "user") &&
      !isMysqlFatalOrCorruptedError({ code: "P2021", message: "Table IdCardFile does not exist" }, "idCardFile"),
    "Test 3: Error classifier triggers failover on deleted/corrupt/unreachable MySQL and ignores normal app errors"
  );

  // 4. Live automatic failover on `db` proxy when MySQL is deleted/corrupted
  const prevNodeEnv = process.env.NODE_ENV;
  const prevSupaUrl = process.env.SUPABASE_DATABASE_URL;
  const statePath = path.resolve(process.cwd(), "storage", ".db-failover-state.json");
  const prevStateRaw = fs.existsSync(statePath) ? fs.readFileSync(statePath, "utf8") : null;

  (process.env as Record<string, string | undefined>).NODE_ENV = "production";
  process.env.SUPABASE_DATABASE_URL = "postgresql://postgres:pass@db.example.supabase.co:5432/postgres";
  setManualPrimaryDatabase("mysql");

  const mysql = getMysqlClient() as unknown as {
    organization: { findMany: (...args: unknown[]) => Promise<unknown> };
  };
  const origMysqlOrgFind = mysql.organization.findMany;

  const g = globalThis as unknown as { supabasePrisma?: unknown; __dbResilienceState?: unknown };
  const origSupaGlobal = g.supabasePrisma;

  const mockSupaOrgs = [{ id: "org_supa_1", name: "NFVS Studio (Supabase Backup)", code: "NFVS" }];
  const createdInSupa: unknown[] = [];
  g.supabasePrisma = {
    $queryRaw: async () => [{ "?column?": 1 }],
    organization: {
      findMany: async () => mockSupaOrgs,
      create: async (args: { data: unknown }) => {
        createdInSupa.push(args.data);
        return args.data;
      },
    },
  };

  mysql.organization.findMany = async () => {
    const err = new Error("Unknown database 'nfvs_crm'") as Error & { code?: string };
    err.code = "P1003";
    throw err;
  };

  try {
    const orgs = await db.organization.findMany();
    const activeAfterFailover = getActiveDatabaseEngine();
    await db.organization.create({ data: { id: "org_new", name: "Failover Write", code: "FW" } });

    assert(
      Array.isArray(orgs) &&
        orgs.length === 1 &&
        (orgs[0] as { id: string }).id === "org_supa_1" &&
        activeAfterFailover === "supabase" &&
        createdInSupa.length === 1,
      "Test 4: db proxy auto-fails over to Supabase on fatal MySQL error and routes subsequent reads/writes to Supabase"
    );
  } finally {
    mysql.organization.findMany = origMysqlOrgFind;
    g.supabasePrisma = origSupaGlobal;
    g.__dbResilienceState = undefined;
    (process.env as Record<string, string | undefined>).NODE_ENV = prevNodeEnv;
    if (prevSupaUrl === undefined) delete process.env.SUPABASE_DATABASE_URL;
    else process.env.SUPABASE_DATABASE_URL = prevSupaUrl;
    if (prevStateRaw !== null) fs.writeFileSync(statePath, prevStateRaw, "utf8");
    else if (fs.existsSync(statePath)) fs.unlinkSync(statePath);
  }

  console.log("\n================================================================================");
  console.log(`DB FAILOVER VERIFICATION SUMMARY: ${passed} PASSED / ${failed} FAILED (Total: ${passed + failed})`);
  console.log("================================================================================\n");
  if (failed > 0) process.exit(1);
}

export default runTests;

if (require.main === module) {
  runTests().catch((err) => {
    console.error("FATAL TEST ERROR:", err);
    process.exit(1);
  });
}
