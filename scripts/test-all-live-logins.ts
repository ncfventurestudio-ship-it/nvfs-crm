import "dotenv/config";
import http from "http";
import { ROLE_CREDENTIALS, DEVELOPER_CREDENTIALS } from "./generate-all-role-credentials.mjs";

interface TestAccount {
  name: string;
  roleKey: string;
  email: string;
  password: string;
  expectedDashboard?: string;
}

interface TestResult {
  account: TestAccount;
  loginStatus: number;
  loginTimeMs: number;
  cookies: string[];
  targetDashboard: string;
  dashboardStatus: number;
  dashboardLocation?: string;
  error?: string;
  success: boolean;
}

function httpRequest(
  urlStr: string,
  options: {
    method?: string;
    headers?: Record<string, string>;
    body?: string;
  } = {}
): Promise<{
  statusCode: number;
  headers: http.IncomingHttpHeaders;
  body: string;
  timeMs: number;
}> {
  return new Promise((resolve, reject) => {
    const url = new URL(urlStr);
    const start = Date.now();

    const req = http.request(
      {
        hostname: url.hostname,
        port: url.port || 3000,
        path: url.pathname + url.search,
        method: options.method || "GET",
        headers: options.headers || {},
      },
      (res) => {
        let body = "";
        res.on("data", (chunk) => (body += chunk));
        res.on("end", () => {
          resolve({
            statusCode: res.statusCode || 0,
            headers: res.headers,
            body,
            timeMs: Date.now() - start,
          });
        });
      }
    );

    req.on("error", (err) => reject(err));
    if (options.body) {
      req.write(options.body);
    }
    req.end();
  });
}

async function runLiveAccountTest(account: TestAccount): Promise<TestResult> {
  const result: TestResult = {
    account,
    loginStatus: 0,
    loginTimeMs: 0,
    cookies: [],
    targetDashboard: "",
    dashboardStatus: 0,
    success: false,
  };

  try {
    // 1. Post to login
    const loginRes = await httpRequest("http://localhost:3000/api/auth/login", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: account.email, password: account.password }),
    });

    result.loginStatus = loginRes.statusCode;
    result.loginTimeMs = loginRes.timeMs;

    if (loginRes.statusCode !== 200) {
      result.error = `Login failed with HTTP ${loginRes.statusCode}: ${loginRes.body.slice(0, 200)}`;
      return result;
    }

    const rawCookies = loginRes.headers["set-cookie"] || [];
    result.cookies = rawCookies;

    let loginData: any = {};
    try {
      loginData = JSON.parse(loginRes.body);
    } catch {
      result.error = `Failed to parse login JSON response: ${loginRes.body.slice(0, 100)}`;
      return result;
    }

    result.targetDashboard = loginData.data?.targetDashboard || "/app/overview";

    // 2. Fetch the target dashboard with session cookie
    const cookieHeader = rawCookies.map((c) => c.split(";")[0]).join("; ");
    const dashRes = await httpRequest(`http://localhost:3000${result.targetDashboard}`, {
      method: "GET",
      headers: { Cookie: cookieHeader },
    });

    result.dashboardStatus = dashRes.statusCode;
    result.dashboardLocation = dashRes.headers["location"] as string | undefined;

    if (dashRes.statusCode === 307 || dashRes.statusCode === 302) {
      result.error = `Redirected to ${result.dashboardLocation} (Authentication not recognized by middleware)`;
      return result;
    }

    if (dashRes.statusCode !== 200) {
      // Check if error template is present in HTML
      let errorDetail = "";
      const match = dashRes.body.match(/data-next-error-message="([^"]+)"/);
      if (match) {
        errorDetail = ` - Error: ${match[1]}`;
      }
      result.error = `Dashboard returned HTTP ${dashRes.statusCode}${errorDetail}`;
      return result;
    }

    // Inspect body for hidden Next.js crash templates
    if (dashRes.body.includes("__next_error__") || dashRes.body.includes("Unhandled Runtime Error")) {
      const match = dashRes.body.match(/data-next-error-message="([^"]+)"/);
      result.error = `React rendering crashed: ${match ? match[1] : "Runtime error in page"}`;
      return result;
    }

    result.success = true;
    return result;
  } catch (err: any) {
    result.error = `Network or execution error: ${err.message}`;
    return result;
  }
}

async function testAllCredentials() {
  console.log("================================================================================");
  console.log("   LIVE END-TO-END HTTP TESTING: ALL ROLES, CREDENTIALS & TARGET DASHBOARDS");
  console.log("================================================================================\n");

  const accounts: TestAccount[] = [];

  // Build NFVS and NAREE accounts
  for (const [companyType, domain] of [
    ["NFVS", "nfvs.in"],
    ["NAREE", "nf.in"],
  ]) {
    for (const [roleKey, spec] of Object.entries(ROLE_CREDENTIALS)) {
      accounts.push({
        name: `${companyType} ${roleKey}`,
        roleKey,
        email: `${spec.emailPrefix}@${domain}`,
        password: spec.password,
      });
    }
  }

  // Developer accounts
  for (const [devEmail, devSpec] of Object.entries(DEVELOPER_CREDENTIALS)) {
    accounts.push({
      name: `Developer (${devEmail.split("@")[0]})`,
      roleKey: "DEV",
      email: devEmail,
      password: devSpec.password,
    });
  }

  // Global Super Admin
  accounts.push({
    name: "Global Platform Super Admin",
    roleKey: "SUPER_ADMIN",
    email: "superadmin@nfvs.internal",
    password: "SuperAdmin#2026!",
  });

  console.log(`Starting live HTTP tests for ${accounts.length} enterprise accounts against http://localhost:3000...\n`);

  let passed = 0;
  let failed = 0;
  const failures: TestResult[] = [];

  for (const account of accounts) {
    process.stdout.write(`Testing ${account.name.padEnd(35)} [${account.email}] ... `);
    const result = await runLiveAccountTest(account);

    if (result.success) {
      console.log(`✅ OK (${result.loginTimeMs}ms) -> ${result.targetDashboard} [200 OK]`);
      passed++;
    } else {
      console.log(`❌ FAILED!`);
      console.log(`   -> Target: ${result.targetDashboard || "N/A"}`);
      console.log(`   -> Details: ${result.error}`);
      failed++;
      failures.push(result);
    }
  }

  console.log("\n================================================================================");
  console.log(`LIVE HTTP TEST SUMMARY: ${passed} PASSED / ${failed} FAILED (Total: ${accounts.length})`);
  console.log("================================================================================\n");

  if (failures.length > 0) {
    console.error("FAILED ACCOUNTS DETAILS:");
    for (const f of failures) {
      console.error(` - [${f.account.email}] (${f.account.name}): ${f.error}`);
    }
    process.exit(1);
  }
}

testAllCredentials().catch((err) => {
  console.error("FATAL SUITE ERROR:", err);
  process.exit(1);
});
