import fs from "fs";
import path from "path";
import { execSync } from "child_process";
import nextConfig from "../next.config";
import { db } from "../src/lib/db";
import { SettingsService } from "../src/services/settings.service";
import { AccountsSeedService } from "../src/services/accounts-seed.service";

async function runRegressionTests() {
  console.log("================================================================================");
  console.log("   AUTOMATED PERFORMANCE, CONFIG, SCRIPT SAFETY & DB HEALTH REGRESSION SUITE    ");
  console.log("================================================================================\n");

  let passed = 0;
  let failed = 0;

  function assert(condition: boolean, testName: string, details = "") {
    if (condition) {
      console.log(` ✅ [PASS] ${testName}`);
      passed++;
    } else {
      console.error(` ❌ [FAIL] ${testName}: ${details}`);
      failed++;
    }
  }

  // ── TEST 1: SettingsService.seedDefaults memoizes single-flight bulk insert ─
  let createManyCalls = 0;
  const origSysCreateMany = db.systemSetting.createMany;
  (db.systemSetting as any).createMany = async () => {
    createManyCalls++;
    return { count: 0 };
  };
  try {
    await SettingsService.seedDefaults();
    await SettingsService.seedDefaults();
    await SettingsService.seedDefaults();
  } finally {
    (db.systemSetting as any).createMany = origSysCreateMany;
  }
  assert(
    createManyCalls === 1,
    "Test 1: SettingsService.seedDefaults runs createMany once and memoizes subsequent calls",
    `createManyCalls=${createManyCalls}`
  );

  // ── TEST 2: AccountsSeedService.ensureDefaultAccounts memoizes per org ─────
  let acctSettingLookups = 0;
  const origAccSettingFind = db.accountingSetting.findUnique;
  const origAccCount = db.account.count;
  const origBankCount = db.bankAccount.count;
  const origTaxCount = db.taxRate.count;
  (db.accountingSetting as any).findUnique = async () => {
    acctSettingLookups++;
    return { id: "existing" };
  };
  (db.account as any).count = async () => 10;
  (db.bankAccount as any).count = async () => 2;
  (db.taxRate as any).count = async () => 5;
  try {
    await AccountsSeedService.ensureDefaultAccounts("org_regression_mock_1");
    await AccountsSeedService.ensureDefaultAccounts("org_regression_mock_1");
  } finally {
    (db.accountingSetting as any).findUnique = origAccSettingFind;
    (db.account as any).count = origAccCount;
    (db.bankAccount as any).count = origBankCount;
    (db.taxRate as any).count = origTaxCount;
  }
  assert(
    acctSettingLookups === 1,
    "Test 2: AccountsSeedService.ensureDefaultAccounts skips repeat DB roundtrips for seeded orgs",
    `acctSettingLookups=${acctSettingLookups}`
  );

  // ── TEST 3: next.config.ts includes hardened HTTP security headers ──────────
  const headerRules = typeof nextConfig.headers === "function" ? await nextConfig.headers() : [];
  const headersMap = new Map((headerRules[0]?.headers || []).map((h) => [h.key, h.value]));
  assert(
    headersMap.get("X-Frame-Options") === "DENY" &&
      headersMap.get("X-Content-Type-Options") === "nosniff" &&
      Boolean(headersMap.get("Strict-Transport-Security")) &&
      Boolean(headersMap.get("Content-Security-Policy")?.includes("frame-ancestors 'none'")),
    "Test 3: next.config.ts configures X-Frame-Options, nosniff, HSTS, and CSP"
  );

  // ── TEST 4: netlify.toml enables secrets scanning & .env.example has no literal secret ─
  const netlifyToml = fs.readFileSync(path.join(process.cwd(), "netlify.toml"), "utf8");
  const envExample = fs.readFileSync(path.join(process.cwd(), ".env.example"), "utf8");
  assert(
    netlifyToml.includes('SECRETS_SCAN_ENABLED = "true"') &&
      !envExample.includes("enterprise-crm-nfvs-super-secret-key"),
    "Test 4: netlify.toml enables secret scanning and .env.example uses non-secret placeholder"
  );

  // ── TEST 5: Destructive script delete-all-employees fails closed safely ────
  let blockedDestructive = false;
  try {
    execSync("node scripts/delete-all-employees.cjs", {
      stdio: "pipe",
      env: { ...process.env, ALLOW_DESTRUCTIVE_DB_SCRIPT: "" },
    });
  } catch (err: any) {
    const out = String(err.stderr || err.stdout || err.message || "");
    blockedDestructive = out.includes("ALLOW_DESTRUCTIVE_DB_SCRIPT");
  }
  assert(
    blockedDestructive,
    "Test 5: Destructive DB script fails closed without ALLOW_DESTRUCTIVE_DB_SCRIPT confirmation"
  );

  // ── TEST 6: Non-destructive Hostinger MySQL health & RateLimitBucket read ──
  let dbPingOk = false;
  let rateLimitTableOk = false;
  try {
    await db.$queryRaw`SELECT 1`;
    dbPingOk = true;
    await db.rateLimitBucket.count();
    rateLimitTableOk = true;
  } catch (e: any) {
    console.error("DB check failed:", e?.message || e);
  }
  assert(
    dbPingOk && rateLimitTableOk,
    "Test 6: Live Hostinger MySQL responds to SELECT 1 and has RateLimitBucket table synced",
    `ping=${dbPingOk}, table=${rateLimitTableOk}`
  );

  console.log("\n================================================================================");
  console.log(`REGRESSION & CONFIG SUMMARY: ${passed} PASSED / ${failed} FAILED (Total: ${passed + failed})`);
  console.log("================================================================================\n");

  await db.$disconnect();
  if (failed > 0) process.exit(1);
}

runRegressionTests().catch(async (err) => {
  console.error("FATAL TEST ERROR:", err);
  await db.$disconnect().catch(() => {});
  process.exit(1);
});
