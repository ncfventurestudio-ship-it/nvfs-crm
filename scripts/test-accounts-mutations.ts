import http from "http";

async function testMutations() {
  console.log("================================================================================");
  console.log("   TESTING ALL ACCOUNTS MUTATION ACTIONS & BUSINESS TRANSACTION CREATION");
  console.log("================================================================================");

  // Authenticate as Accountant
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

  function apiPost(path: string, payload: any): Promise<{ status: number; body: any }> {
    return new Promise((resolve, reject) => {
      const dataStr = JSON.stringify(payload);
      const req = http.request(
        `http://localhost:3000${path}`,
        {
          method: "POST",
          headers: {
            Cookie: cookie,
            "Content-Type": "application/json",
            "Content-Length": Buffer.byteLength(dataStr),
          },
        },
        (res) => {
          let body = "";
          res.on("data", (chunk) => (body += chunk));
          res.on("end", () => {
            try {
              resolve({ status: res.statusCode || 0, body: JSON.parse(body) });
            } catch {
              resolve({ status: res.statusCode || 0, body });
            }
          });
        }
      );
      req.on("error", reject);
      req.write(dataStr);
      req.end();
    });
  }

  let passed = 0;
  let failed = 0;

  // 1. Create Customer
  console.log("\n1. Testing Customer Creation...");
  const custRes = await apiPost("/api/accounts/customers", {
    name: "Tata Consultancy & Enterprise Services",
    email: "billing@tataenterprise.com",
    phone: "+91 22 6778 1234",
    address: "TCS House, Raveline Street, Fort",
    city: "Mumbai",
    state: "Maharashtra",
    taxId: "27AAACT2727Q1ZW",
  });
  if (custRes.status === 201 && custRes.body.success) {
    console.log(` ✅ [${custRes.status}] Customer created: ${custRes.body.data.name} (${custRes.body.data.id})`);
    passed++;
  } else {
    console.log(` ❌ [${custRes.status}] Customer creation failed:`, custRes.body);
    failed++;
  }
  const customerId = custRes.body.data?.id;

  // 2. Create Vendor
  console.log("\n2. Testing Vendor Creation...");
  const vendRes = await apiPost("/api/accounts/vendors", {
    displayName: "Microsoft Cloud India",
    legalName: "Microsoft Corporation (India) Pvt Ltd",
    email: "invoicing@microsoft.com",
    phone: "+91 80 4000 3000",
    taxId: "29AABCM8291K1Z2",
    paymentTerms: "NET_30",
  });
  if (vendRes.status === 201 && vendRes.body.success) {
    console.log(` ✅ [${vendRes.status}] Vendor created: ${vendRes.body.data.displayName} (${vendRes.body.data.id})`);
    passed++;
  } else {
    console.log(` ❌ [${vendRes.status}] Vendor creation failed:`, vendRes.body);
    failed++;
  }
  const vendorId = vendRes.body.data?.id;

  // 3. Create Sales Invoice
  console.log("\n3. Testing Sales Invoice Creation...");
  const invRes = await apiPost("/api/accounts/invoices", {
    clientId: customerId || "cust_org_nfvs_studio_1",
    invoiceDate: "2026-11-28",
    dueDate: "2026-12-28",
    items: [
      { description: "Enterprise Cloud Architecture Consulting", quantity: 2, unitPrice: 75000, taxRate: 18 },
    ],
    notes: "Q4 Enterprise Architecture Deliverables",
    terms: "Net 30 days.",
  });
  if (invRes.status === 201 && invRes.body.success) {
    console.log(` ✅ [${invRes.status}] Invoice created: ${invRes.body.data.invoiceNumber} | Total: ₹${invRes.body.data.total}`);
    passed++;
  } else {
    console.log(` ❌ [${invRes.status}] Invoice creation failed:`, invRes.body);
    failed++;
  }
  const invoiceId = invRes.body.data?.id;

  // 4. Create Vendor Bill
  console.log("\n4. Testing Vendor Bill Creation...");
  const billRes = await apiPost("/api/accounts/bills", {
    vendorId: vendorId || "vend_org_nfvs_studio_1",
    billDate: "2026-11-25",
    dueDate: "2026-12-25",
    items: [
      { description: "Azure Cognitive Cloud Subscriptions", quantity: 1, unitPrice: 35000, taxRate: 18 },
    ],
    notes: "Monthly Azure infrastructure deployment",
  });
  if (billRes.status === 201 && billRes.body.success) {
    console.log(` ✅ [${billRes.status}] Bill created: ${billRes.body.data.invoiceNumber} | Total: ₹${billRes.body.data.total}`);
    passed++;
  } else {
    console.log(` ❌ [${billRes.status}] Bill creation failed:`, billRes.body);
    failed++;
  }

  // 5. Record Customer Payment
  console.log("\n5. Testing Customer Payment Recording...");
  const payRes = await apiPost("/api/accounts/payments", {
    invoiceId: invoiceId || "inv_org_nfvs_studio_1",
    amount: 50000,
    paymentDate: "2026-11-29",
    paymentMethod: "BANK_TRANSFER",
    reference: `NEFT-TEST-${Date.now().toString().slice(-4)}`,
    notes: "Part payment received via HDFC",
  });
  if (payRes.status === 201 && payRes.body.success) {
    console.log(` ✅ [${payRes.status}] Payment recorded: Amount ₹${payRes.body.data.amount} for Invoice ${invoiceId}`);
    passed++;
  } else {
    console.log(` ❌ [${payRes.status}] Payment recording failed:`, payRes.body);
    failed++;
  }

  // 6. Balanced Double-Entry Journal Entry
  console.log("\n6. Testing Double-Entry Journal Entry (Dr. Expense / Cr. Bank)...");
  const jrnRes = await apiPost("/api/accounts/journals", {
    date: "2026-11-30",
    reference: "AUDIT-ADJ-2026",
    notes: "Year-end IT Infrastructure Depreciation & Allocation",
    lines: [
      { accountId: "acc_org_nfvs_studio_6030", type: "DEBIT", amount: 15000, description: "Software allocation" },
      { accountId: "acc_org_nfvs_studio_1030", type: "CREDIT", amount: 15000, description: "HDFC Operating disbursement" },
    ],
  });
  if (jrnRes.status === 201 && jrnRes.body.success) {
    console.log(` ✅ [${jrnRes.status}] Journal posted: ${jrnRes.body.data.entryNumber} | Balanced Amount: ₹${jrnRes.body.data.totalAmount}`);
    passed++;
  } else {
    console.log(` ❌ [${jrnRes.status}] Journal posting failed:`, jrnRes.body);
    failed++;
  }

  // 7. Unbalanced Journal Entry (Should correctly fail with 400 Bad Request)
  console.log("\n7. Testing Unbalanced Journal Entry Validation (Should be rejected with 400)...");
  const badJrnRes = await apiPost("/api/accounts/journals", {
    date: "2026-11-30",
    reference: "BAD-ENTRY",
    lines: [
      { accountId: "acc_org_nfvs_studio_6030", type: "DEBIT", amount: 15000 },
      { accountId: "acc_org_nfvs_studio_1030", type: "CREDIT", amount: 10000 }, // Mismatched!
    ],
  });
  if (badJrnRes.status === 400 && !badJrnRes.body.success) {
    console.log(` ✅ [${badJrnRes.status}] Correctly blocked unbalanced entry: ${badJrnRes.body.error?.message}`);
    passed++;
  } else {
    console.log(` ❌ [${badJrnRes.status}] Failed to block unbalanced entry!`, badJrnRes.body);
    failed++;
  }

  // 8. Submit Business Expense
  console.log("\n8. Testing Operating Expense Submission...");
  const expRes = await apiPost("/api/finance/expenses", {
    category: "OFFICE_SUPPLIES",
    amount: 4800,
    currency: "INR",
    date: "2026-11-29",
    description: "Office stationery, printer toner cartridges, and desk accessories",
  });
  if (expRes.status === 200 || expRes.status === 201) {
    console.log(` ✅ [${expRes.status}] Expense created successfully: ₹4,800 (Office Supplies)`);
    passed++;
  } else {
    console.log(` ❌ [${expRes.status}] Expense creation failed:`, expRes.body);
    failed++;
  }

  // 9. Create Bank Account
  console.log("\n9. Testing Bank Account Creation...");
  const bankRes = await apiPost("/api/accounts/banking", {
    action: "CREATE_ACCOUNT",
    accountName: "Axis Bank Payroll A/C",
    bankName: "Axis Bank",
    accountNumber: "921020084920192",
    accountType: "CURRENT",
    ifscOrSwift: "UTIB0000142",
    branchName: "Koregaon Park Branch",
    openingBalance: 350000,
  });
  if (bankRes.status === 201 && bankRes.body.success) {
    console.log(` ✅ [${bankRes.status}] Bank account created: ${bankRes.body.data.accountName}`);
    passed++;
  } else {
    console.log(` ❌ [${bankRes.status}] Bank account creation failed:`, bankRes.body);
    failed++;
  }

  // 10. Inter-Account Bank Transfer
  console.log("\n10. Testing Inter-Account Bank Transfer...");
  const trfRes = await apiPost("/api/accounts/banking", {
    action: "TRANSFER",
    fromAccountId: "bank_org_nfvs_studio_hdfc",
    toAccountId: "bank_org_nfvs_studio_icici",
    amount: 50000,
    date: "2026-11-30",
    reference: "TRF-MONTHLY-SWEEP",
    notes: "Treasury liquidity transfer from HDFC to ICICI Reserve",
  });
  if (trfRes.status === 200 && trfRes.body.success) {
    console.log(` ✅ [${trfRes.status}] Inter-account transfer completed: ₹50,000 transferred`);
    passed++;
  } else {
    console.log(` ❌ [${trfRes.status}] Inter-account transfer failed:`, trfRes.body);
    failed++;
  }

  console.log("\n================================================================================");
  console.log(`MUTATIONS TEST SUMMARY: ${passed} PASSED / ${failed} FAILED (Total: ${passed + failed})`);
  console.log("================================================================================");
}

testMutations().catch((err) => {
  console.error("Mutation test runner error:", err);
  process.exit(1);
});
