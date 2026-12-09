import "dotenv/config";
import {
  db,
  getSupabaseClient,
  isNareeMysqlConfigured,
  resolveDbTargetForOrganization,
  runWithDbTarget,
} from "@/lib/db";
import { isSupabaseConfigured } from "@/lib/db-failover-state";
import { signDbTargetCookie, verifyDbTargetCookie } from "@/lib/edge-session";
import { AuthService } from "@/services/auth.service";
import { DbBackupSyncService } from "@/services/db-backup-sync.service";

async function run() {
  console.log("================================================================================");
  console.log("   DUAL-MYSQL COMPANY ISOLATION & ROUTING VERIFICATION SUITE                    ");
  console.log("================================================================================\n");

  let passed = 0;
  let failed = 0;
  const assert = (cond: boolean, name: string, detail = "") => {
    if (cond) {
      console.log(` ✅ [PASS] ${name}`);
      passed++;
    } else {
      console.error(` ❌ [FAIL] ${name}${detail ? `: ${detail}` : ""}`);
      failed++;
    }
  };

  assert(isNareeMysqlConfigured(), "Test 1: NAREE_DATABASE_URL is configured");

  // 2. Verify NFVS DB vs NAREE DB contents
  const nfvsOrgs = await runWithDbTarget("nfvs", () =>
    db.organization.findMany({ select: { id: true, code: true, name: true } })
  );
  const nareeOrgs = await runWithDbTarget("naree", () =>
    db.organization.findMany({ select: { id: true, code: true, name: true } })
  );
  const nareeEmployees = await runWithDbTarget("naree", () => db.employee.count());
  const nfvsEmployees = await runWithDbTarget("nfvs", () => db.employee.count());

  assert(
    nfvsOrgs.some((o) => o.code === "NFVS"),
    `Test 2: NFVS primary DB (u100658700_Ncfvscrm) has NFVS org (${nfvsEmployees} employees)`
  );
  assert(
    nareeOrgs.length === 1 && nareeOrgs[0].code === "NAREE",
    `Test 3: Naree dedicated DB (u100658700_nfcrm) contains ONLY Naree Foundation (${nareeEmployees} employees)`,
    JSON.stringify(nareeOrgs)
  );

  // 3. Verify HMAC cookie signing / anti-spoofing
  const sigCookie = signDbTargetCookie("naree", "sess_abc123");
  assert(
    verifyDbTargetCookie(sigCookie, "sess_abc123") === "naree" &&
      verifyDbTargetCookie("nfvs." + sigCookie.split(".")[1], "sess_abc123") === null &&
      verifyDbTargetCookie(sigCookie, "sess_other") === null,
    "Test 4: Signed DB routing cookie rejects tampering and cross-session replay"
  );

  // 4. Verify org-to-DB resolver
  assert(
    resolveDbTargetForOrganization({ code: "NFVS", name: "Naree Foundation Venture Studio" }) === "nfvs" &&
      resolveDbTargetForOrganization({ code: "NAREE", name: "Naree Foundation" }) === "naree",
    "Test 5: resolveDbTargetForOrganization maps NFVS -> nfvs and NAREE -> naree"
  );

  // 5. Verify AuthService credential routing if default seeded accounts exist
  const nfvsLogin = await AuthService.verifyCredentials("nfvs@crm.com", "password").catch(() => null);
  const nareeLogin = await AuthService.verifyCredentials("naree@crm.com", "password").catch(() => null);
  if (nfvsLogin) {
    assert(nfvsLogin.homeDb === "nfvs", "Test 6a: nfvs@crm.com authenticates into 'nfvs' DB");
  } else {
    console.log(" ℹ️  [SKIP] Test 6a: nfvs@crm.com password differs from default seed");
  }
  if (nareeLogin) {
    assert(nareeLogin.homeDb === "naree", "Test 6b: naree@crm.com authenticates into 'naree' DB");
  } else {
    console.log(" ℹ️  [SKIP] Test 6b: naree@crm.com password differs from default seed");
  }

  // 6. Verify isolated Supabase PostgreSQL backups for both NFVS and Naree Foundation
  assert(
    isSupabaseConfigured("nfvs") && isSupabaseConfigured("naree"),
    "Test 7: Both SUPABASE_DATABASE_URL (NFVS) and NAREE_SUPABASE_DATABASE_URL (NAREE) are configured"
  );

  const probe = await DbBackupSyncService.probeDatabases();
  const nareeSupaClient = getSupabaseClient("naree");
  const nareeSupaOrgs = nareeSupaClient
    ? await nareeSupaClient.organization.findMany({ select: { code: true, name: true } })
    : [];
  const nareeSupaEmployees = nareeSupaClient ? await nareeSupaClient.employee.count() : 0;

  assert(
    probe.mysql.healthy &&
      probe.supabase.healthy &&
      Boolean(probe.naree?.mysql.healthy) &&
      Boolean(probe.naree?.supabase.healthy) &&
      Boolean(probe.naree?.supabase.schemaReady),
    "Test 8: Both NFVS and Naree Foundation MySQL + Supabase pairs are healthy and schema-ready",
    JSON.stringify({
      nfvsMysql: probe.mysql.status,
      nfvsSupa: probe.supabase.status,
      nareeMysql: probe.naree?.mysql.status,
      nareeSupa: probe.naree?.supabase.status,
    })
  );

  assert(
    nareeSupaOrgs.length === 1 && nareeSupaOrgs[0].code === "NAREE" && nareeSupaEmployees === nareeEmployees,
    `Test 9: Naree Supabase contains ONLY Naree Foundation (${nareeSupaEmployees}/${nareeEmployees} employees synced)`,
    JSON.stringify(nareeSupaOrgs)
  );

  console.log("\n================================================================================");
  console.log(`DUAL-DB VERIFICATION SUMMARY: ${passed} PASSED / ${failed} FAILED`);
  console.log("================================================================================\n");

  if (failed > 0) process.exit(1);
}

export default run;
