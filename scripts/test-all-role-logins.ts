import { AuthService } from "../src/services/auth.service";
import { ROLE_CREDENTIALS, DEVELOPER_CREDENTIALS } from "./generate-all-role-credentials.mjs";

async function testAllRoleLogins() {
  console.log("================================================================================");
  console.log("   AUTOMATED VERIFICATION: ALL FRESH ROLE CREDENTIALS VERIFICATION");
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

  // 1. Test every role in NFVS and NAREE
  for (const [companyType, domain] of [
    ["NFVS", "nfvs.in"],
    ["NAREE", "nf.in"],
  ]) {
    console.log(`\n--- Testing ${companyType} Roles (@${domain}) ---`);
    for (const [roleKey, spec] of Object.entries(ROLE_CREDENTIALS)) {
      const email = `${spec.emailPrefix}@${domain}`;
      const password = spec.password;

      // Positive login with email
      const user = await AuthService.verifyCredentials(email, password);
      assert(
        Boolean(user && user.email === email),
        `${roleKey} login with email (${email})`,
        `Failed to authenticate ${email}`
      );

      // Verify role assigned
      const expectedRole = roleKey === "ACCOUNTANT" ? "EMPLOYEE" : roleKey;
      assert(
        user?.roleCode === expectedRole,
        `${roleKey} role code verified (${user?.roleCode})`,
        `Role mismatch: expected ${expectedRole}, got ${user?.roleCode}`
      );

      // Negative login with wrong password
      const badUser = await AuthService.verifyCredentials(email, "WrongPassword#2026!");
      assert(
        badUser === null,
        `${roleKey} rejected on incorrect password`,
        `Wrong password was erroneously accepted for ${email}`
      );
    }
  }

  // 2. Test Developer Accounts
  console.log("\n--- Testing Developer / Personal Accounts ---");
  for (const [devEmail, devSpec] of Object.entries(DEVELOPER_CREDENTIALS)) {
    const user = await AuthService.verifyCredentials(devEmail, devSpec.password);
    assert(
      Boolean(user && user.email === devEmail),
      `Dev account login (${devEmail})`,
      `Failed to authenticate ${devEmail}`
    );
  }

  // 3. Test Global Super Admin
  console.log("\n--- Testing Platform Super Admin ---");
  const saUser = await AuthService.verifyCredentials("superadmin@nfvs.internal", "SuperAdmin#2026!");
  assert(
    Boolean(saUser && saUser.roleCode === "SUPER_ADMIN"),
    `Global Superadmin (superadmin@nfvs.internal)`,
    `Failed to authenticate global superadmin`
  );

  console.log("\n================================================================================");
  console.log(`ALL ROLE CREDENTIALS TEST SUMMARY: ${passed} PASSED / ${failed} FAILED (Total: ${passed + failed})`);
  console.log("================================================================================\n");

  if (failed > 0) {
    process.exit(1);
  }
}

testAllRoleLogins().catch((err) => {
  console.error("FATAL ERROR IN TEST SUITE:", err);
  process.exit(1);
});
