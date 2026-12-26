import {
  buildExportCompaniesXml,
  buildExportLedgersXml,
  buildExportMasterCollectionXml,
  buildImportVoucherXml,
  parseCompaniesResponseXml,
  parseImportResultXml,
  parseLedgersResponseXml,
  parseMasterResponseXml,
  TallyCompanyInfo,
  TallyLedgerXmlRecord,
  TallyMasterXmlRecord,
  TallyVoucherEntryLine,
  TallyVoucherType,
} from "@/lib/tally-xml";

/**
 * Validates TallyPrime host URL to ensure only http/https endpoints with valid hostnames are permitted.
 */
export function buildTallyEndpointUrl(host: string, port: number): string {
  const cleanedHost = (host || "http://127.0.0.1").trim().replace(/\/+$/, "");
  const normalized = /^https?:\/\//i.test(cleanedHost) ? cleanedHost : `http://${cleanedHost}`;
  const parsed = new URL(normalized);
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new Error("Only HTTP/HTTPS TallyPrime endpoints are supported.");
  }
  const safePort = Number(port) || (parsed.port ? Number(parsed.port) : 9000);
  if (!Number.isInteger(safePort) || safePort < 1 || safePort > 65535) {
    throw new Error("TallyPrime port must be an integer between 1 and 65535.");
  }
  parsed.port = String(safePort);
  return parsed.toString().replace(/\/$/, "");
}

export async function sendTallyXmlRequest(
  host: string,
  port: number,
  xmlPayload: string,
  timeoutMs = 5000
): Promise<{ rawXml: string; latencyMs: number }> {
  const endpoint = buildTallyEndpointUrl(host, port);
  const start = Date.now();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const res = await fetch(endpoint, {
      method: "POST",
      headers: {
        "Content-Type": "text/xml; charset=utf-8",
        Accept: "text/xml, application/xml, text/plain",
      },
      body: xmlPayload,
      signal: controller.signal,
      cache: "no-store",
    });

    const rawXml = await res.text();
    const latencyMs = Date.now() - start;

    if (!res.ok) {
      throw new Error(`TallyPrime responded with HTTP ${res.status}: ${rawXml.slice(0, 200)}`);
    }

    return { rawXml, latencyMs };
  } catch (err: unknown) {
    if (err instanceof Error && err.name === "AbortError") {
      throw new Error(`Timed out connecting to TallyPrime at ${endpoint} (${timeoutMs}ms)`);
    }
    throw new Error(
      `Unable to reach TallyPrime at ${endpoint}: ${err instanceof Error ? err.message : String(err)}`
    );
  } finally {
    clearTimeout(timer);
  }
}

export const TallyConnectorClient = {
  async detectCompanies(host: string, port: number): Promise<{ companies: TallyCompanyInfo[]; latencyMs: number }> {
    const xml = buildExportCompaniesXml();
    const { rawXml, latencyMs } = await sendTallyXmlRequest(host, port, xml, 5000);
    return { companies: parseCompaniesResponseXml(rawXml), latencyMs };
  },

  async fetchLedgers(host: string, port: number, companyName: string): Promise<TallyLedgerXmlRecord[]> {
    const xml = buildExportLedgersXml(companyName);
    const { rawXml } = await sendTallyXmlRequest(host, port, xml, 10000);
    return parseLedgersResponseXml(rawXml);
  },

  async fetchMasters(
    host: string,
    port: number,
    companyName: string,
    masterType: "LEDGER_GROUP" | "STOCK_ITEM" | "VOUCHER_TYPE"
  ): Promise<TallyMasterXmlRecord[]> {
    const colType =
      masterType === "STOCK_ITEM" ? "StockItem" : masterType === "VOUCHER_TYPE" ? "VoucherType" : "Group";
    const xml = buildExportMasterCollectionXml(companyName, colType);
    const { rawXml } = await sendTallyXmlRequest(host, port, xml, 10000);
    return parseMasterResponseXml(rawXml, masterType);
  },

  async pushVoucher(
    host: string,
    port: number,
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
  ) {
    const xml = buildImportVoucherXml(companyName, voucher);
    const { rawXml, latencyMs } = await sendTallyXmlRequest(host, port, xml, 10000);
    const parsed = parseImportResultXml(rawXml);
    return { ...parsed, latencyMs, rawXml: rawXml.slice(0, 2000) };
  },
};
