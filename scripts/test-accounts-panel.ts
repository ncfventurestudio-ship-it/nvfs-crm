import http from "http";

async function run() {
  console.log("================================================================================");
  console.log("   AUTOMATED ACCOUNTS PANEL VERIFICATION & PRODUCTION READINESS TEST SUITE");
  console.log("================================================================================");

  // 1. Authenticate as Accountant
  const loginData = JSON.stringify({
    email: "accountant@nfvs.in",
    password: "Accountant#2026!",
  });

  const cookie = await new Promise<string>((resolve, reject) => {
    const req = http.request(
      "http://localhost:3000/api/auth/login",
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Content-Length": Buffer.byteLength(loginData),
        },
      },
      (res) => {
        let body = "";
        res.on("data", (c) => (body += c));
        res.on("end", () => {
          if (res.statusCode !== 200) {
            console.error(`Login failed with status ${res.statusCode}: ${body}`);
          }
          const rawCookies = res.headers["set-cookie"] || [];
          const sessionCookie = rawCookies.map((c) => c.split(";")[0]).join("; ");
          resolve(sessionCookie);
        });
      }
    );
    req.on("error", reject);
    req.write(loginData);
    req.end();
  });

  console.log("✅ Authenticated as accountant@nfvs.in");

  function request(urlPath: string, options: http.RequestOptions = {}, postBody?: string): Promise<{ status: number; body: string }> {
    return new Promise((resolve, reject) => {
      const opts: http.RequestOptions = {
        hostname: "localhost",
        port: 3000,
        path: urlPath,
        method: options.method || "GET",
        headers: {
          Cookie: cookie,
          ...(postBody ? { "Content-Type": "application/json", "Content-Length": Buffer.byteLength(postBody) } : {}),
          ...options.headers,
        },
      };

      const req = http.request(opts, (res) => {
        let data = "";
        res.on("data", (chunk) => (data += chunk));
        res.on("end", () => resolve({ status: res.statusCode || 0, body: data }));
      });
      req.on("error", reject);
      if (postBody) req.write(postBody);
      req.end();
    });
  }

  // List of critical Accounts API routes
  const apiRoutes = [
    "/api/accounts/dashboard",
    "/api/accounts/banking",
    "/api/accounts/bills",
    "/api/accounts/chart-of-accounts",
    "/api/accounts/companies",
    "/api/accounts/customers",
    "/api/accounts/invoices",
    "/api/accounts/journals",
    "/api/accounts/payments",
    "/api/accounts/reports",
    "/api/accounts/search?q=test",
    "/api/accounts/tax",
    "/api/accounts/transactions",
    "/api/accounts/vendors",
    "/api/finance/expenses",
  ];

  console.log("\n--- Testing Accounts API Endpoints ---");
  let apiPassed = 0;
  let apiFailed = 0;

  for (const route of apiRoutes) {
    try {
      const res = await request(route);
      const isJson = res.body.trim().startsWith("{") || res.body.trim().startsWith("[");
      if (res.status === 200) {
        console.log(` ✅ [${res.status}] ${route}`);
        apiPassed++;
      } else {
        console.log(` ❌ [${res.status}] ${route}`);
        apiFailed++;
      }
    } catch (err: any) {
      console.log(` ❌ [ERR] ${route}: ${err.message}`);
      apiFailed++;
    }
  }

  // List of critical sub-pages
  const pageRoutes = [
    "/app/accounts",
    "/app/accounts/banking/accounts",
    "/app/accounts/banking/cash",
    "/app/accounts/banking/transactions",
    "/app/accounts/banking/reconciliation",
    "/app/accounts/banking/transfers",
    "/app/accounts/tax/gst-reports",
    "/app/accounts/tax/gst-transactions",
    "/app/accounts/tax/summary",
    "/app/accounts/tax/rates",
    "/app/accounts/tax/gst-config",
    "/app/accounts/accounting/chart-of-accounts",
    "/app/accounts/accounting/ledger-summary",
    "/app/accounts/accounting/opening-balances",
    "/app/accounts/accounting/general-ledger",
    "/app/accounts/accounting/trial-balance",
    "/app/accounts/sales/customers",
    "/app/accounts/sales/estimates",
    "/app/accounts/sales/sales-orders",
    "/app/accounts/sales/invoices",
    "/app/accounts/sales/recurring-invoices",
    "/app/accounts/sales/payments-received",
    "/app/accounts/sales/credit-notes",
    "/app/accounts/expenses",
    "/app/accounts/expenses/categories",
    "/app/accounts/expenses/employee-expenses",
    "/app/accounts/expenses/reimbursements",
    "/app/accounts/purchases/vendors",
    "/app/accounts/purchases/purchase-orders",
    "/app/accounts/purchases/bills",
    "/app/accounts/purchases/recurring-bills",
    "/app/accounts/purchases/payments-made",
    "/app/accounts/purchases/vendor-credits",
    "/app/accounts/inventory/items",
    "/app/accounts/inventory/item-groups",
    "/app/accounts/inventory/stock",
    "/app/accounts/inventory/warehouses",
    "/app/accounts/inventory/adjustments",
    "/app/accounts/inventory/valuation",
    "/app/accounts/reports/profit-loss",
    "/app/accounts/reports/balance-sheet",
    "/app/accounts/reports/cash-flow",
    "/app/accounts/reports/receivables",
    "/app/accounts/reports/payables",
    "/app/accounts/reports/tax",
    "/app/accounts/reports/inventory",
    "/app/accounts/settings/organization",
    "/app/accounts/settings/financial-year",
    "/app/accounts/settings/currency",
    "/app/accounts/settings/taxes",
    "/app/accounts/settings/invoices",
    "/app/accounts/settings/bank-accounts",
    "/app/accounts/settings/audit-logs",
  ];

  console.log("\n--- Testing Accounts Page UI Routes ---");
  let pagesPassed = 0;
  let pagesFailed = 0;

  for (const page of pageRoutes) {
    try {
      const res = await request(page);
      const hasError = res.body.includes("data-next-error-message") || res.status >= 400;
      if (!hasError && res.status === 200) {
        console.log(` ✅ [${res.status}] ${page}`);
        pagesPassed++;
      } else {
        console.log(` ❌ [${res.status}] ${page} ${hasError ? '(SSR Error detected)' : ''}`);
        pagesFailed++;
      }
    } catch (err: any) {
      console.log(` ❌ [ERR] ${page}: ${err.message}`);
      pagesFailed++;
    }
  }

  console.log("\n================================================================================");
  console.log(`TEST SUMMARY:`);
  console.log(` APIs:  ${apiPassed} passed / ${apiFailed} failed`);
  console.log(` Pages: ${pagesPassed} passed / ${pagesFailed} failed`);
  console.log("================================================================================");
}

run().catch((err) => {
  console.error("Test runner crashed:", err);
  process.exit(1);
});
