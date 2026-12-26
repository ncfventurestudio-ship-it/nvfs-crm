/**
 * TallyPrime XML/HTTP Protocol Builders & Safe Parsers
 * Supports TallyPrime ERP XML over HTTP (default port 9000).
 * Escapes all outgoing values and safely parses XML without external entity resolution (XXE-safe).
 */

export const TALLY_VOUCHER_TYPES = [
  "PURCHASE",
  "SALES",
  "PAYMENT",
  "RECEIPT",
  "CONTRA",
  "JOURNAL",
  "CREDIT_NOTE",
  "DEBIT_NOTE",
] as const;

export type TallyVoucherType = (typeof TALLY_VOUCHER_TYPES)[number];

export const TALLY_VOUCHER_TYPE_LABELS: Record<TallyVoucherType, string> = {
  PURCHASE: "Purchase",
  SALES: "Sales",
  PAYMENT: "Payment",
  RECEIPT: "Receipt",
  CONTRA: "Contra",
  JOURNAL: "Journal",
  CREDIT_NOTE: "Credit Note",
  DEBIT_NOTE: "Debit Note",
};

export interface TallyVoucherEntryLine {
  ledgerName: string;
  accountId?: string | null;
  side: "DEBIT" | "CREDIT";
  amount: number;
  hsnSacCode?: string | null;
  gstRate?: number | null;
  taxType?: "TAXABLE" | "CGST" | "SGST" | "IGST" | "CESS" | "PARTY" | "BANK" | "CASH" | "ROUND_OFF" | "GENERAL";
  description?: string | null;
}

export interface TallyCompanyInfo {
  name: string;
  guid?: string;
  companyNumber?: string;
  startingFrom?: string;
  booksFrom?: string;
  gstin?: string;
  state?: string;
}

export interface TallyLedgerXmlRecord {
  name: string;
  alias?: string;
  parentGroup: string;
  openingBalance: number;
  closingBalance: number;
  balanceType: "DR" | "CR";
  gstin?: string;
  gstRegistrationType?: string;
  state?: string;
  isBillWise: boolean;
  guid?: string;
  alterId?: string;
}

export interface TallyMasterXmlRecord {
  masterType: "LEDGER_GROUP" | "STOCK_ITEM" | "VOUCHER_TYPE";
  name: string;
  parentName?: string;
  hsnSacCode?: string;
  gstRate?: number;
  unit?: string;
  openingQty?: number;
  openingRate?: number;
  openingValue?: number;
  guid?: string;
  alterId?: string;
}

export function escapeXml(value: unknown): string {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

export function unescapeXml(value: string): string {
  return value
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, dec) => String.fromCharCode(Number(dec)))
    .replace(/&#x([0-9a-fA-F]+);/g, (_, hex) => String.fromCharCode(parseInt(hex, 16)))
    .replace(/&amp;/g, "&");
}

export function formatTallyDate(date: Date | string): string {
  const d = typeof date === "string" ? new Date(date) : date;
  if (Number.isNaN(d.getTime())) {
    const now = new Date();
    return `${now.getFullYear()}${String(now.getMonth() + 1).padStart(2, "0")}${String(now.getDate()).padStart(2, "0")}`;
  }
  return `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, "0")}${String(d.getDate()).padStart(2, "0")}`;
}

export function parseTallyDate(raw?: string | null): Date | null {
  if (!raw) return null;
  const cleaned = raw.trim();
  if (/^\d{8}$/.test(cleaned)) {
    const y = Number(cleaned.slice(0, 4));
    const m = Number(cleaned.slice(4, 6)) - 1;
    const d = Number(cleaned.slice(6, 8));
    const dt = new Date(Date.UTC(y, m, d));
    return Number.isNaN(dt.getTime()) ? null : dt;
  }
  const dt = new Date(cleaned);
  return Number.isNaN(dt.getTime()) ? null : dt;
}

/**
 * Maps a Tally parent group name to CRM Account category (ASSET, LIABILITY, EQUITY, INCOME, EXPENSE).
 */
export function inferGroupCategory(parentGroup: string): "ASSET" | "LIABILITY" | "EQUITY" | "INCOME" | "EXPENSE" {
  const g = (parentGroup || "").toLowerCase();
  if (
    g.includes("capital") ||
    g.includes("reserve") ||
    g.includes("surplus") ||
    g.includes("equity")
  ) {
    return "EQUITY";
  }
  if (
    g.includes("sales") ||
    g.includes("income") ||
    g.includes("revenue")
  ) {
    return "INCOME";
  }
  if (
    g.includes("purchase") ||
    g.includes("expense") ||
    g.includes("salary") ||
    g.includes("rent") ||
    g.includes("direct exp") ||
    g.includes("indirect exp") ||
    g.includes("depreciation")
  ) {
    return "EXPENSE";
  }
  if (
    g.includes("creditor") ||
    g.includes("liability") ||
    g.includes("duties") ||
    g.includes("tax") ||
    g.includes("loan") ||
    g.includes("payable") ||
    g.includes("provision") ||
    g.includes("secured") ||
    g.includes("unsecured")
  ) {
    return "LIABILITY";
  }
  return "ASSET";
}

/**
 * Rejects any DOCTYPE/ENTITY declarations to guard against XXE payloads before parsing XML.
 */
function sanitizeIncomingXml(xml: string): string {
  if (!xml) return "";
  if (/<!DOCTYPE|<!ENTITY/i.test(xml)) {
    throw new Error("Rejected unsafe XML payload containing DOCTYPE or ENTITY declaration");
  }
  return xml.replace(/^\uFEFF/, "");
}

export function extractTagValue(xml: string, tagName: string): string | undefined {
  const re = new RegExp(`<${tagName}(?:\\s[^>]*)?>([\\s\\S]*?)</${tagName}>`, "i");
  const match = xml.match(re);
  return match ? unescapeXml(match[1].trim()) : undefined;
}

export function extractAttributeValue(openTag: string, attrName: string): string | undefined {
  const re = new RegExp(`${attrName}\\s*=\\s*"([^"]*)"`, "i");
  const match = openTag.match(re);
  return match ? unescapeXml(match[1].trim()) : undefined;
}

export function extractTagBlocks(xml: string, tagName: string): Array<{ attrs: string; body: string }> {
  const blocks: Array<{ attrs: string; body: string }> = [];
  const re = new RegExp(`<${tagName}(\\s[^>]*)?>([\\s\\S]*?)</${tagName}>`, "gi");
  let match: RegExpExecArray | null;
  while ((match = re.exec(xml)) !== null) {
    blocks.push({ attrs: match[1] || "", body: match[2] || "" });
  }
  return blocks;
}

/**
 * XML Request Builders
 */
export function buildExportCompaniesXml(): string {
  return `<ENVELOPE>
  <HEADER>
    <VERSION>1</VERSION>
    <TALLYREQUEST>Export</TALLYREQUEST>
    <TYPE>Collection</TYPE>
    <ID>List of Companies</ID>
  </HEADER>
  <BODY>
    <DESC>
      <STATICVARIABLES>
        <SVEXPORTFORMAT>$$SysName:XML</SVEXPORTFORMAT>
      </STATICVARIABLES>
      <TDL>
        <TDLMESSAGE>
          <COLLECTION NAME="List of Companies">
            <TYPE>Company</TYPE>
            <FETCH>NAME,GUID,COMPANYNUMBER,STARTINGFROM,BOOKSFROM,STATENAME,GSTREGISTRATIONDETAILS</FETCH>
          </COLLECTION>
        </TDLMESSAGE>
      </TDL>
    </DESC>
  </BODY>
</ENVELOPE>`;
}

export function buildExportLedgersXml(companyName: string): string {
  return `<ENVELOPE>
  <HEADER>
    <VERSION>1</VERSION>
    <TALLYREQUEST>Export</TALLYREQUEST>
    <TYPE>Collection</TYPE>
    <ID>NFVS_Ledgers</ID>
  </HEADER>
  <BODY>
    <DESC>
      <STATICVARIABLES>
        <SVCURRENTCOMPANY>${escapeXml(companyName)}</SVCURRENTCOMPANY>
        <SVEXPORTFORMAT>$$SysName:XML</SVEXPORTFORMAT>
      </STATICVARIABLES>
      <TDL>
        <TDLMESSAGE>
          <COLLECTION NAME="NFVS_Ledgers">
            <TYPE>Ledger</TYPE>
            <FETCH>NAME,PARENT,OPENINGBALANCE,CLOSINGBALANCE,PARTYGSTIN,GSTREGISTRATIONTYPE,LEDSTATENAME,ISBILLWISEON,GUID,ALTERID</FETCH>
          </COLLECTION>
        </TDLMESSAGE>
      </TDL>
    </DESC>
  </BODY>
</ENVELOPE>`;
}

export function buildExportMasterCollectionXml(
  companyName: string,
  tallyCollectionType: "Group" | "StockItem" | "VoucherType"
): string {
  const fetchFields =
    tallyCollectionType === "StockItem"
      ? "NAME,PARENT,BASEUNITS,OPENINGBALANCE,OPENINGRATE,OPENINGVALUE,HSNCODE,GUID,ALTERID"
      : tallyCollectionType === "VoucherType"
      ? "NAME,PARENT,NUMBERINGMETHOD,GUID,ALTERID"
      : "NAME,PARENT,ISSUBLEDGER,GUID,ALTERID";

  return `<ENVELOPE>
  <HEADER>
    <VERSION>1</VERSION>
    <TALLYREQUEST>Export</TALLYREQUEST>
    <TYPE>Collection</TYPE>
    <ID>NFVS_${tallyCollectionType}</ID>
  </HEADER>
  <BODY>
    <DESC>
      <STATICVARIABLES>
        <SVCURRENTCOMPANY>${escapeXml(companyName)}</SVCURRENTCOMPANY>
        <SVEXPORTFORMAT>$$SysName:XML</SVEXPORTFORMAT>
      </STATICVARIABLES>
      <TDL>
        <TDLMESSAGE>
          <COLLECTION NAME="NFVS_${tallyCollectionType}">
            <TYPE>${tallyCollectionType}</TYPE>
            <FETCH>${fetchFields}</FETCH>
          </COLLECTION>
        </TDLMESSAGE>
      </TDL>
    </DESC>
  </BODY>
</ENVELOPE>`;
}

export function buildExportVouchersXml(companyName: string, fromDate?: Date, toDate?: Date): string {
  const from = formatTallyDate(fromDate || new Date(new Date().getFullYear(), 3, 1));
  const to = formatTallyDate(toDate || new Date());
  return `<ENVELOPE>
  <HEADER>
    <VERSION>1</VERSION>
    <TALLYREQUEST>Export</TALLYREQUEST>
    <TYPE>Data</TYPE>
    <ID>Voucher Register</ID>
  </HEADER>
  <BODY>
    <DESC>
      <STATICVARIABLES>
        <SVCURRENTCOMPANY>${escapeXml(companyName)}</SVCURRENTCOMPANY>
        <SVFROMDATE>${from}</SVFROMDATE>
        <SVTODATE>${to}</SVTODATE>
        <SVEXPORTFORMAT>$$SysName:XML</SVEXPORTFORMAT>
      </STATICVARIABLES>
    </DESC>
  </BODY>
</ENVELOPE>`;
}

export function buildImportLedgerXml(
  companyName: string,
  ledger: {
    name: string;
    parentGroup: string;
    openingBalance?: number;
    gstin?: string | null;
    state?: string | null;
    isBillWise?: boolean;
  }
): string {
  const ob = Number(ledger.openingBalance || 0);
  return `<ENVELOPE>
  <HEADER>
    <TALLYREQUEST>Import Data</TALLYREQUEST>
  </HEADER>
  <BODY>
    <IMPORTDATA>
      <REQUESTDESC>
        <REPORTNAME>All Masters</REPORTNAME>
        <STATICVARIABLES>
          <SVCURRENTCOMPANY>${escapeXml(companyName)}</SVCURRENTCOMPANY>
        </STATICVARIABLES>
      </REQUESTDESC>
      <REQUESTDATA>
        <TALLYMESSAGE xmlns:UDF="TallyUDF">
          <LEDGER NAME="${escapeXml(ledger.name)}" ACTION="Create">
            <NAME>${escapeXml(ledger.name)}</NAME>
            <PARENT>${escapeXml(ledger.parentGroup)}</PARENT>
            <OPENINGBALANCE>${ob.toFixed(2)}</OPENINGBALANCE>
            <ISBILLWISEON>${ledger.isBillWise ? "Yes" : "No"}</ISBILLWISEON>
            ${ledger.gstin ? `<PARTYGSTIN>${escapeXml(ledger.gstin)}</PARTYGSTIN>` : ""}
            ${ledger.state ? `<LEDSTATENAME>${escapeXml(ledger.state)}</LEDSTATENAME>` : ""}
          </LEDGER>
        </TALLYMESSAGE>
      </REQUESTDATA>
    </IMPORTDATA>
  </BODY>
</ENVELOPE>`;
}

/**
 * Generates a TallyPrime-compatible Import Data XML envelope for any of the 8 supported voucher types.
 * TallyPrime convention: Debit entries use `ISDEEMEDPOSITIVE=Yes` and negative AMOUNT;
 * Credit entries use `ISDEEMEDPOSITIVE=No` and positive AMOUNT.
 */
export function buildImportVoucherXml(
  companyName: string,
  voucher: {
    voucherType: TallyVoucherType;
    voucherNumber: string;
    voucherDate: Date | string;
    reference?: string | null;
    partyName?: string | null;
    narration?: string | null;
    idempotencyKey?: string | null;
    entries: TallyVoucherEntryLine[];
  }
): string {
  const tallyType = TALLY_VOUCHER_TYPE_LABELS[voucher.voucherType] || "Journal";
  const dateStr = formatTallyDate(voucher.voucherDate);

  const ledgerEntriesXml = voucher.entries
    .map((line) => {
      const amt = Math.abs(Number(line.amount || 0));
      const isDebit = line.side === "DEBIT";
      const signedAmount = isDebit ? -amt : amt;
      return `            <ALLLEDGERENTRIES.LIST>
              <LEDGERNAME>${escapeXml(line.ledgerName)}</LEDGERNAME>
              <ISDEEMEDPOSITIVE>${isDebit ? "Yes" : "No"}</ISDEEMEDPOSITIVE>
              <AMOUNT>${signedAmount.toFixed(2)}</AMOUNT>
            </ALLLEDGERENTRIES.LIST>`;
    })
    .join("\n");

  return `<ENVELOPE>
  <HEADER>
    <TALLYREQUEST>Import Data</TALLYREQUEST>
  </HEADER>
  <BODY>
    <IMPORTDATA>
      <REQUESTDESC>
        <REPORTNAME>Vouchers</REPORTNAME>
        <STATICVARIABLES>
          <SVCURRENTCOMPANY>${escapeXml(companyName)}</SVCURRENTCOMPANY>
        </STATICVARIABLES>
      </REQUESTDESC>
      <REQUESTDATA>
        <TALLYMESSAGE xmlns:UDF="TallyUDF">
          <VOUCHER VCHTYPE="${escapeXml(tallyType)}" ACTION="Create" OBJVIEW="Accounting Voucher View"${
            voucher.idempotencyKey ? ` REMOTEID="${escapeXml(voucher.idempotencyKey)}"` : ""
          }>
            <DATE>${dateStr}</DATE>
            <VOUCHERTYPENAME>${escapeXml(tallyType)}</VOUCHERTYPENAME>
            <VOUCHERNUMBER>${escapeXml(voucher.voucherNumber)}</VOUCHERNUMBER>
            ${voucher.reference ? `<REFERENCE>${escapeXml(voucher.reference)}</REFERENCE>` : ""}
            ${voucher.partyName ? `<PARTYLEDGERNAME>${escapeXml(voucher.partyName)}</PARTYLEDGERNAME>` : ""}
            ${voucher.narration ? `<NARRATION>${escapeXml(voucher.narration)}</NARRATION>` : ""}
${ledgerEntriesXml}
          </VOUCHER>
        </TALLYMESSAGE>
      </REQUESTDATA>
    </IMPORTDATA>
  </BODY>
</ENVELOPE>`;
}

/**
 * XML Response Parsers
 */
export function parseCompaniesResponseXml(rawXml: string): TallyCompanyInfo[] {
  const xml = sanitizeIncomingXml(rawXml);
  const blocks = extractTagBlocks(xml, "COMPANY");
  const companies: TallyCompanyInfo[] = [];

  for (const b of blocks) {
    const name = extractAttributeValue(b.attrs, "NAME") || extractTagValue(b.body, "NAME");
    if (!name) continue;
    companies.push({
      name,
      guid: extractTagValue(b.body, "GUID"),
      companyNumber: extractTagValue(b.body, "COMPANYNUMBER"),
      startingFrom: extractTagValue(b.body, "STARTINGFROM"),
      booksFrom: extractTagValue(b.body, "BOOKSFROM"),
      gstin: extractTagValue(b.body, "GSTIN") || extractTagValue(b.body, "PARTYGSTIN"),
      state: extractTagValue(b.body, "STATENAME"),
    });
  }

  return companies;
}

export function parseLedgersResponseXml(rawXml: string): TallyLedgerXmlRecord[] {
  const xml = sanitizeIncomingXml(rawXml);
  const blocks = extractTagBlocks(xml, "LEDGER");
  const ledgers: TallyLedgerXmlRecord[] = [];

  for (const b of blocks) {
    const name = extractAttributeValue(b.attrs, "NAME") || extractTagValue(b.body, "NAME");
    if (!name) continue;
    const parentGroup = extractTagValue(b.body, "PARENT") || "Primary";
    const obRaw = Number(extractTagValue(b.body, "OPENINGBALANCE") || "0");
    const cbRaw = Number(extractTagValue(b.body, "CLOSINGBALANCE") || "0");
    const balanceType: "DR" | "CR" = cbRaw < 0 || (cbRaw === 0 && obRaw < 0) ? "DR" : "CR";

    ledgers.push({
      name,
      parentGroup,
      openingBalance: Number.isFinite(obRaw) ? Math.abs(obRaw) : 0,
      closingBalance: Number.isFinite(cbRaw) ? Math.abs(cbRaw) : 0,
      balanceType,
      gstin: extractTagValue(b.body, "PARTYGSTIN"),
      gstRegistrationType: extractTagValue(b.body, "GSTREGISTRATIONTYPE"),
      state: extractTagValue(b.body, "LEDSTATENAME"),
      isBillWise: (extractTagValue(b.body, "ISBILLWISEON") || "").toLowerCase() === "yes",
      guid: extractTagValue(b.body, "GUID"),
      alterId: extractTagValue(b.body, "ALTERID"),
    });
  }

  return ledgers;
}

export function parseMasterResponseXml(
  rawXml: string,
  masterType: "LEDGER_GROUP" | "STOCK_ITEM" | "VOUCHER_TYPE"
): TallyMasterXmlRecord[] {
  const xml = sanitizeIncomingXml(rawXml);
  const tag =
    masterType === "STOCK_ITEM" ? "STOCKITEM" : masterType === "VOUCHER_TYPE" ? "VOUCHERTYPE" : "GROUP";
  const blocks = extractTagBlocks(xml, tag);
  const items: TallyMasterXmlRecord[] = [];

  for (const b of blocks) {
    const name = extractAttributeValue(b.attrs, "NAME") || extractTagValue(b.body, "NAME");
    if (!name) continue;
    items.push({
      masterType,
      name,
      parentName: extractTagValue(b.body, "PARENT"),
      hsnSacCode: extractTagValue(b.body, "HSNCODE"),
      unit: extractTagValue(b.body, "BASEUNITS"),
      openingQty: Number(extractTagValue(b.body, "OPENINGBALANCE") || "0") || 0,
      openingRate: Number(extractTagValue(b.body, "OPENINGRATE") || "0") || 0,
      openingValue: Math.abs(Number(extractTagValue(b.body, "OPENINGVALUE") || "0") || 0),
      guid: extractTagValue(b.body, "GUID"),
      alterId: extractTagValue(b.body, "ALTERID"),
    });
  }

  return items;
}

export function parseImportResultXml(rawXml: string): {
  ok: boolean;
  created: number;
  altered: number;
  errors: number;
  lineError?: string;
} {
  const xml = sanitizeIncomingXml(rawXml);
  const created = Number(extractTagValue(xml, "CREATED") || "0") || 0;
  const altered = Number(extractTagValue(xml, "ALTERED") || "0") || 0;
  const errors = Number(extractTagValue(xml, "ERRORS") || "0") || 0;
  const lineError = extractTagValue(xml, "LINEERROR");
  return {
    ok: errors === 0 && !lineError && (created > 0 || altered > 0 || /<STATUS>1<\/STATUS>/i.test(xml)),
    created,
    altered,
    errors,
    lineError,
  };
}
