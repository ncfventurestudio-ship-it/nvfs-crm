import fs from "fs";
import path from "path";
import os from "os";
import {
  buildExportCompaniesXml,
  buildExportLedgersXml,
  buildImportVoucherXml,
  inferGroupCategory,
  parseCompaniesResponseXml,
  parseImportResultXml,
  parseLedgersResponseXml,
  parseMasterResponseXml,
  TALLY_VOUCHER_TYPES,
} from "../src/lib/tally-xml";
import {
  computeSha256Hex,
  resolveSafeCompanyFilePath,
  saveCompanyFile,
  validateBackupFile,
  validateInvoiceFile,
  verifyFileChecksumOnDisk,
} from "../src/lib/tally-storage";
import { extractInvoiceDocument } from "../src/lib/invoice-extractor";
import {
  generateConnectorToken,
  getTallyPermissionMap,
  hashConnectorToken,
  hasTallyPermission,
  TALLY_PERMISSIONS,
} from "../src/lib/tally-auth";
import { resolveAuthorizedOrgId } from "../src/lib/scope-guard";
import { computeVoucherIdempotencyKey } from "../src/services/tally/tally.service";
import { AuthenticatedUser } from "../src/types";

let passed = 0;
let failed = 0;

function assert(cond: boolean, name: string, detail = "") {
  if (cond) {
    console.log(` ✅ [PASS] ${name}`);
    passed++;
  } else {
    console.error(` ❌ [FAIL] ${name}${detail ? `: ${detail}` : ""}`);
    failed++;
  }
}

async function run() {
  console.log("====================================================================");
  console.log("  TALLYPRIME INTEGRATION & ACCOUNTS AUTOMATION VERIFICATION SUITE");
  console.log("====================================================================\n");

  // 1. XML Protocol Builders & Parsers
  const compReq = buildExportCompaniesXml();
  assert(compReq.includes("List of Companies"), "Company export XML envelope built");
  const companies = parseCompaniesResponseXml(
    `<ENVELOPE><COMPANY NAME="NFVS Studio &amp; Co"><GUID>g-123</GUID><COMPANYNUMBER>10001</COMPANYNUMBER><STATENAME>Maharashtra</STATENAME></COMPANY></ENVELOPE>`
  );
  assert(companies.length === 1 && companies[0].name === "NFVS Studio & Co" && companies[0].companyNumber === "10001", "Company XML parsed with entity unescaping");

  const ledgerReq = buildExportLedgersXml("NFVS Studio & Co");
  assert(ledgerReq.includes("NFVS Studio &amp; Co"), "Ledger export XML escapes special characters");
  const ledgers = parseLedgersResponseXml(
    `<ENVELOPE><LEDGER NAME="HDFC Current"><PARENT>Bank Accounts</PARENT><OPENINGBALANCE>-50000</OPENINGBALANCE><CLOSINGBALANCE>-125000.50</CLOSINGBALANCE><PARTYGSTIN>27AABCN1234F1Z5</PARTYGSTIN><ISBILLWISEON>Yes</ISBILLWISEON></LEDGER></ENVELOPE>`
  );
  assert(
    ledgers.length === 1 && ledgers[0].closingBalance === 125000.5 && ledgers[0].balanceType === "DR" && ledgers[0].gstin === "27AABCN1234F1Z5",
    "Ledger XML parsed accurately with DR/CR and GSTIN"
  );
  assert(inferGroupCategory("Sundry Creditors") === "LIABILITY", "Group category inference maps Sundry Creditors -> LIABILITY");
  assert(inferGroupCategory("Sales Accounts") === "INCOME", "Group category inference maps Sales Accounts -> INCOME");

  const stockMasters = parseMasterResponseXml(
    `<ENVELOPE><STOCKITEM NAME="Laptop Dell"><PARENT>IT Assets</PARENT><BASEUNITS>Nos</BASEUNITS><HSNCODE>8471</HSNCODE><OPENINGBALANCE>5</OPENINGBALANCE><OPENINGVALUE>-250000</OPENINGVALUE></STOCKITEM></ENVELOPE>`,
    "STOCK_ITEM"
  );
  assert(stockMasters.length === 1 && stockMasters[0].hsnSacCode === "8471" && stockMasters[0].openingValue === 250000, "Stock Item master XML parsed");

  // XXE Defense
  let xxeBlocked = false;
  try {
    parseCompaniesResponseXml(`<!DOCTYPE foo [<!ENTITY xxe SYSTEM "file:///etc/passwd">]><COMPANY>&xxe;</COMPANY>`);
  } catch {
    xxeBlocked = true;
  }
  assert(xxeBlocked, "XXE DOCTYPE/ENTITY XML payload strictly rejected");

  // All 8 voucher types XML generation
  for (const vt of TALLY_VOUCHER_TYPES) {
    const vXml = buildImportVoucherXml("NFVS Studio", {
      voucherType: vt,
      voucherNumber: `${vt}-001`,
      voucherDate: new Date("2026-12-01"),
      partyName: "Acme Vendor",
      narration: "Test voucher",
      idempotencyKey: `idem_${vt}`,
      entries: [
        { ledgerName: "Debit Ledger", side: "DEBIT", amount: 1180 },
        { ledgerName: "Credit Ledger", side: "CREDIT", amount: 1180 },
      ],
    });
    assert(vXml.includes("<ISDEEMEDPOSITIVE>Yes</ISDEEMEDPOSITIVE>") && vXml.includes("-1180.00") && vXml.includes("1180.00"), `Voucher XML built for ${vt}`);
  }

  const impOk = parseImportResultXml(`<RESPONSE><CREATED>1</CREATED><ALTERED>0</ALTERED><ERRORS>0</ERRORS></RESPONSE>`);
  assert(impOk.ok && impOk.created === 1, "Tally import success response parsed");
  const impErr = parseImportResultXml(`<RESPONSE><CREATED>0</CREATED><ERRORS>1</ERRORS><LINEERROR>Ledger does not exist</LINEERROR></RESPONSE>`);
  assert(!impErr.ok && impErr.lineError === "Ledger does not exist", "Tally import error response parsed");

  // 2. Invoice Extraction (CSV + validation)
  const csvSample = Buffer.from(
    `Invoice No,Date,Supplier Name,GSTIN,Description,HSN,Taxable Value,CGST,SGST,Total\n` +
      `INV-2026-991,15/12/2026,Cloud Infra Pvt Ltd,27AABCC1234D1Z5,Server Hosting,998315,10000,900,900,11800\n`
  );
  const csvVal = validateInvoiceFile("vendor-bill.csv", "text/csv", csvSample);
  assert(csvVal.ok, "CSV invoice passes magic-byte & extension validation");
  const csvExt = await extractInvoiceDocument(csvSample, ".csv", "text/csv", "vendor-bill.csv");
  assert(
    csvExt.invoiceNumber === "INV-2026-991" &&
      csvExt.partyGstin === "27AABCC1234D1Z5" &&
      csvExt.subtotal === 10000 &&
      csvExt.cgstAmount === 900 &&
      csvExt.sgstAmount === 900 &&
      csvExt.totalAmount === 11800 &&
      csvExt.extractionStatus === "EXTRACTED",
    "CSV invoice extraction accurately parses GSTIN, taxable, CGST, SGST & total",
    JSON.stringify(csvExt)
  );

  // Reject unsafe executable upload
  const exeVal = validateInvoiceFile("malware.exe", "application/octet-stream", Buffer.from("MZtest"));
  assert(!exeVal.ok, "Executable file rejected by invoice uploader");
  const fakePdfVal = validateInvoiceFile("fake.pdf", "application/pdf", Buffer.from("not a pdf"));
  assert(!fakePdfVal.ok, "Spoofed PDF rejected by magic-byte signature verification");

  // Backup extension validation
  assert(validateBackupFile("company_backup.tbk", Buffer.from("tally-data")).ok, "Tally .tbk backup allowed");
  assert(!validateBackupFile("script.ps1", Buffer.from("echo hi")).ok, "PowerShell .ps1 backup upload blocked");

  // 3. Per-company Secure File Storage & SHA-256 Tamper Detection
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "nfvs-tally-test-"));
  const backupBuf = Buffer.from("REAL_TALLY_BACKUP_DATA_V1_2026");
  const savedA = saveCompanyFile(tmpRoot, "org_nfvs_studio", "nfvs_2026.tbk", backupBuf);
  const checkOk = verifyFileChecksumOnDisk(tmpRoot, "org_nfvs_studio", savedA.storagePath, savedA.sha256Hash);
  assert(checkOk.exists && checkOk.verified && checkOk.actualChecksum === computeSha256Hex(backupBuf), "Backup saved & SHA-256 verified on disk");

  // Cross-company path resolution must be blocked
  const crossPath = resolveSafeCompanyFilePath(tmpRoot, "org_naree_foundation", savedA.storagePath);
  assert(crossPath === null, "Cross-company backup storage path strictly blocked");

  // Traversal must be blocked
  const travPath = resolveSafeCompanyFilePath(tmpRoot, "org_nfvs_studio", "storage/x/../../etc/passwd");
  assert(travPath === null, "Directory traversal path strictly blocked");

  // Tamper detection
  fs.writeFileSync(savedA.absolutePath, Buffer.from("TAMPERED_DATA"));
  const checkTampered = verifyFileChecksumOnDisk(tmpRoot, "org_nfvs_studio", savedA.storagePath, savedA.sha256Hash);
  assert(checkTampered.exists && !checkTampered.verified, "SHA-256 tamper detection flags modified backup file");
  fs.rmSync(tmpRoot, { recursive: true, force: true });

  // 4. Duplicate Detection Idempotency Key
  const k1 = computeVoucherIdempotencyKey("SALES", "INV-001", new Date("2026-12-01"), 1180);
  const k2 = computeVoucherIdempotencyKey("SALES", "inv-001", new Date("2026-12-01"), 1180);
  const k3 = computeVoucherIdempotencyKey("PURCHASE", "INV-001", new Date("2026-12-01"), 1180);
  assert(k1 === k2 && k1 !== k3, "Idempotency key catches case-insensitive duplicates and distinguishes voucher types");

  // 5. Connector Token Generation & Hashing
  const tok = generateConnectorToken();
  assert(tok.plainToken.startsWith("tly_") && tok.tokenHash === hashConnectorToken(tok.plainToken), "Connector token hashed with SHA-256");

  // 6. Granular RBAC Permissions Matrix (Do NOT auto-grant all permissions to every Accounts employee)
  const accountant: AuthenticatedUser = {
    id: "u_acc",
    email: "accountant@nfvs.in",
    roleCode: "EMPLOYEE",
    roleName: "Accountant",
    roleLevel: 30,
    dataScope: "COMPANY",
    isActive: true,
    activeCompany: { id: "org_nfvs_studio", name: "NFVS", code: "NFVS", primaryColor: "#2563eb" },
    memberships: [{ id: "m1", companyId: "org_nfvs_studio", companyName: "NFVS", companyCode: "NFVS", primaryColor: "#2563eb", isPrimary: true, status: "ACTIVE", roleCode: "EMPLOYEE", roleName: "Accountant" }],
    permissions: [TALLY_PERMISSIONS.VIEW, TALLY_PERMISSIONS.INVOICE_UPLOAD, TALLY_PERMISSIONS.ENTRY_EDIT],
  };
  const accMap = getTallyPermissionMap(accountant);
  assert(accMap.view && accMap.invoiceUpload && accMap.entryEdit, "Scoped accountant retains assigned upload/edit permissions");
  assert(
    !accMap.configure && !accMap.voucherApprove && !accMap.voucherPost && !accMap.backupManage && !accMap.backupDownload && !accMap.backupRestore && !accMap.backupDelete,
    "Scoped accountant denied configure, approve, post, backup manage/download/restore/delete"
  );

  const cfo: AuthenticatedUser = {
    id: "u_cfo",
    email: "cfo@nfvs.in",
    roleCode: "CFO",
    roleName: "CFO",
    roleLevel: 90,
    dataScope: "COMPANY",
    isActive: true,
    activeCompany: { id: "org_nfvs_studio", name: "NFVS", code: "NFVS", primaryColor: "#2563eb" },
    memberships: [{ id: "m2", companyId: "org_nfvs_studio", companyName: "NFVS", companyCode: "NFVS", primaryColor: "#2563eb", isPrimary: true, status: "ACTIVE", roleCode: "CFO", roleName: "CFO" }],
    permissions: [],
  };
  assert(hasTallyPermission(cfo, TALLY_PERMISSIONS.BACKUP_RESTORE) && hasTallyPermission(cfo, TALLY_PERMISSIONS.VOUCHER_POST), "CFO granted post & restore permissions");
  assert(!hasTallyPermission(cfo, TALLY_PERMISSIONS.BACKUP_DELETE), "CFO NOT auto-granted backup delete permission");

  // 7. Strict Two-Company Isolation
  let crossCompanyBlocked = false;
  try {
    resolveAuthorizedOrgId(accountant, "org_naree_foundation");
  } catch {
    crossCompanyBlocked = true;
  }
  assert(crossCompanyBlocked, "NFVS Accounts user strictly blocked from Naree Foundation records/backups");

  const superAdmin: AuthenticatedUser = {
    ...cfo,
    id: "u_sa",
    roleCode: "SUPER_ADMIN",
    roleLevel: 100,
    permissions: ["*"],
  };
  assert(resolveAuthorizedOrgId(superAdmin, "org_naree_foundation") === "org_naree_foundation", "SUPER_ADMIN allowed to inspect authorized target company");

  console.log(`\nSUMMARY: ${passed} passed, ${failed} failed`);
  if (failed > 0) process.exit(1);
}

run().catch((e) => {
  console.error(e);
  process.exit(1);
});
