/**
 * NFVS CRM — Standalone TallyPrime Windows Connector (Zero External Dependencies)
 * Connects local TallyPrime XML/HTTP server (default http://127.0.0.1:9000)
 * securely to a specific company's NFVS CRM Accounts panel.
 */
import fs from "fs";
import path from "path";
import crypto from "crypto";
import os from "os";

const CONFIG_PATH = process.env.TALLY_CONNECTOR_CONFIG || path.resolve(process.cwd(), "config.json");
const STATE_PATH = path.resolve(process.cwd(), ".connector-state.json");
const CONNECTOR_VERSION = "1.0.0";

function loadJson(filePath, fallback) {
  try {
    return JSON.parse(fs.readFileSync(filePath, "utf8"));
  } catch {
    return fallback;
  }
}

function saveJson(filePath, data) {
  fs.writeFileSync(filePath, JSON.stringify(data, null, 2), "utf8");
}

function escapeXml(v) {
  return String(v ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function extractTag(xml, tag) {
  const m = xml.match(new RegExp(`<${tag}(?:\\s[^>]*)?>([\\s\\S]*?)</${tag}>`, "i"));
  return m ? m[1].trim() : undefined;
}

function extractBlocks(xml, tag) {
  const re = new RegExp(`<${tag}(\\s[^>]*)?>([\\s\\S]*?)</${tag}>`, "gi");
  const out = [];
  let m;
  while ((m = re.exec(xml)) !== null) out.push({ attrs: m[1] || "", body: m[2] || "" });
  return out;
}

async function postTallyXml(tallyUrl, xmlPayload, timeoutMs = 8000) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), timeoutMs);
  const start = Date.now();
  try {
    const res = await fetch(tallyUrl, {
      method: "POST",
      headers: { "Content-Type": "text/xml; charset=utf-8" },
      body: xmlPayload,
      signal: ctrl.signal,
    });
    const text = await res.text();
    return { ok: res.ok, text, latencyMs: Date.now() - start };
  } finally {
    clearTimeout(t);
  }
}

async function fetchTallyCompanies(tallyUrl) {
  const xml = `<ENVELOPE><HEADER><VERSION>1</VERSION><TALLYREQUEST>Export</TALLYREQUEST><TYPE>Collection</TYPE><ID>List of Companies</ID></HEADER><BODY><DESC><STATICVARIABLES><SVEXPORTFORMAT>$$SysName:XML</SVEXPORTFORMAT></STATICVARIABLES><TDL><TDLMESSAGE><COLLECTION NAME="List of Companies"><TYPE>Company</TYPE><FETCH>NAME,GUID,COMPANYNUMBER,STARTINGFROM,BOOKSFROM,STATENAME</FETCH></COLLECTION></TDLMESSAGE></TDL></DESC></BODY></ENVELOPE>`;
  const r = await postTallyXml(tallyUrl, xml);
  const blocks = extractBlocks(r.text, "COMPANY");
  const companies = blocks
    .map((b) => {
      const attrName = b.attrs.match(/NAME="([^"]*)"/i)?.[1];
      const name = attrName || extractTag(b.body, "NAME");
      if (!name) return null;
      return {
        name,
        guid: extractTag(b.body, "GUID"),
        companyNumber: extractTag(b.body, "COMPANYNUMBER"),
        startingFrom: extractTag(b.body, "STARTINGFROM"),
        booksFrom: extractTag(b.body, "BOOKSFROM"),
        state: extractTag(b.body, "STATENAME"),
      };
    })
    .filter(Boolean);
  return { companies, latencyMs: r.latencyMs };
}

async function fetchTallyLedgers(tallyUrl, companyName) {
  const xml = `<ENVELOPE><HEADER><VERSION>1</VERSION><TALLYREQUEST>Export</TALLYREQUEST><TYPE>Collection</TYPE><ID>NFVS_Ledgers</ID></HEADER><BODY><DESC><STATICVARIABLES><SVCURRENTCOMPANY>${escapeXml(companyName)}</SVCURRENTCOMPANY><SVEXPORTFORMAT>$$SysName:XML</SVEXPORTFORMAT></STATICVARIABLES><TDL><TDLMESSAGE><COLLECTION NAME="NFVS_Ledgers"><TYPE>Ledger</TYPE><FETCH>NAME,PARENT,OPENINGBALANCE,CLOSINGBALANCE,PARTYGSTIN,GSTREGISTRATIONTYPE,LEDSTATENAME,ISBILLWISEON,GUID,ALTERID</FETCH></COLLECTION></TDLMESSAGE></TDL></DESC></BODY></ENVELOPE>`;
  const r = await postTallyXml(tallyUrl, xml, 15000);
  return extractBlocks(r.text, "LEDGER")
    .map((b) => {
      const name = b.attrs.match(/NAME="([^"]*)"/i)?.[1] || extractTag(b.body, "NAME");
      if (!name) return null;
      const ob = Number(extractTag(b.body, "OPENINGBALANCE") || "0") || 0;
      const cb = Number(extractTag(b.body, "CLOSINGBALANCE") || "0") || 0;
      return {
        name,
        parentGroup: extractTag(b.body, "PARENT") || "Primary",
        openingBalance: Math.abs(ob),
        closingBalance: Math.abs(cb),
        balanceType: cb < 0 || (cb === 0 && ob < 0) ? "DR" : "CR",
        gstin: extractTag(b.body, "PARTYGSTIN"),
        gstRegistrationType: extractTag(b.body, "GSTREGISTRATIONTYPE"),
        state: extractTag(b.body, "LEDSTATENAME"),
        isBillWise: (extractTag(b.body, "ISBILLWISEON") || "").toLowerCase() === "yes",
        guid: extractTag(b.body, "GUID"),
        alterId: extractTag(b.body, "ALTERID"),
      };
    })
    .filter(Boolean);
}

async function scanAndUploadBackups(config, state, companyName) {
  const backupDir = config.backupFolderPath;
  if (!backupDir) return;
  if (!fs.existsSync(backupDir)) {
    try {
      fs.mkdirSync(backupDir, { recursive: true });
      console.log(`[Backup] Created backup folder automatically: ${backupDir}`);
    } catch (err) {
      console.error(`[Backup] Could not create backup folder '${backupDir}': ${err.message}`);
      return;
    }
  }

  const allowedExt = new Set([".tbk", ".tsf", ".500", ".900", ".1800", ".zip", ".xml", ".bak", ".tar", ".gz", ".json", ".cfg", ".sav"]);
  const numericTallyExt = /^\.(?:00[1-9]|0[1-9]\d|[1-9]\d{2,3})$/;
  const uploadedHashes = new Set(state.uploadedBackups || []);
  const files = fs.readdirSync(backupDir);

  for (const fname of files) {
    const ext = path.extname(fname).toLowerCase();
    if (!allowedExt.has(ext) && !numericTallyExt.test(ext)) continue;
    const fullPath = path.join(backupDir, fname);
    const stat = fs.statSync(fullPath);
    if (!stat.isFile() || stat.size === 0) continue;

    const buf = fs.readFileSync(fullPath);
    const sha256 = crypto.createHash("sha256").update(buf).digest("hex");
    if (uploadedHashes.has(sha256)) continue;

    console.log(`[Backup] Uploading detected backup: ${fname} (sha256=${sha256.slice(0, 12)}...)`);
    const form = new FormData();
    form.append("file", new Blob([buf]), fname);
    form.append("originalPath", fullPath);
    form.append("sha256Hash", sha256);
    if (companyName) form.append("tallyCompanyName", companyName);

    const res = await fetch(`${config.crmBaseUrl.replace(/\/$/, "")}/api/accounts/tally/connector/backup`, {
      method: "POST",
      headers: { Authorization: `Bearer ${config.connectorToken}` },
      body: form,
    });
    if (res.ok) {
      uploadedHashes.add(sha256);
      state.uploadedBackups = Array.from(uploadedHashes).slice(-200);
      saveJson(STATE_PATH, state);
      console.log(`[Backup] Verified & uploaded: ${fname}`);
    } else {
      console.error(`[Backup] Upload failed (${res.status}): ${await res.text()}`);
    }
  }
}

async function runCycle(config, state) {
  const baseUrl = config.crmBaseUrl.replace(/\/$/, "");
  const headers = {
    Authorization: `Bearer ${config.connectorToken}`,
    "Content-Type": "application/json",
  };

  // 1. Pull pending queue & config from CRM
  const pullRes = await fetch(`${baseUrl}/api/accounts/tally/connector`, { headers });
  if (!pullRes.ok) {
    const errText = (await pullRes.text()).replace(/\s+/g, " ").slice(0, 220);
    console.error(`[Connector] Pull failed (HTTP ${pullRes.status}) from ${baseUrl}: ${errText}`);
    return false;
  }
  const pullJson = await pullRes.json();
  const queueItems = pullJson?.data?.queueItems || [];
  const defaultMapping = (pullJson?.data?.mappings || []).find((m) => m.isDefault) || pullJson?.data?.mappings?.[0];
  const tallyUrl = config.tallyUrl || `${pullJson?.data?.config?.host || "http://127.0.0.1"}:${pullJson?.data?.config?.port || 9000}`;

  // 2. Query TallyPrime for open companies + ledgers
  let companies = [];
  let latencyMs = 0;
  let ledgers = [];
  let status = "CONNECTED";
  let error = null;

  try {
    const det = await fetchTallyCompanies(tallyUrl);
    companies = det.companies;
    latencyMs = det.latencyMs;
    const activeCompanyName = config.tallyCompanyName || defaultMapping?.tallyCompanyName || companies[0]?.name;
    if (activeCompanyName) {
      ledgers = await fetchTallyLedgers(tallyUrl, activeCompanyName);
    }
  } catch (err) {
    status = "ERROR";
    error = err instanceof Error ? err.message : String(err);
  }

  // 3. Push queued CRM→Tally XML payloads
  const acks = [];
  if (status === "CONNECTED") {
    for (const q of queueItems) {
      if (!q.payload || q.direction !== "CRM_TO_TALLY") continue;
      try {
        const res = await postTallyXml(tallyUrl, q.payload, 12000);
        const created = Number(extractTag(res.text, "CREATED") || "0") || 0;
        const altered = Number(extractTag(res.text, "ALTERED") || "0") || 0;
        const errors = Number(extractTag(res.text, "ERRORS") || "0") || 0;
        const lineError = extractTag(res.text, "LINEERROR");
        const ok = errors === 0 && !lineError && (created > 0 || altered > 0);
        acks.push({
          queueItemId: q.id,
          success: ok,
          error: lineError || (ok ? null : "TallyPrime did not confirm voucher creation"),
        });
      } catch (err) {
        acks.push({
          queueItemId: q.id,
          success: false,
          error: err instanceof Error ? err.message : String(err),
        });
      }
    }
  }

  // 4. Send heartbeat, companies, ledgers & ACKs to CRM
  const pushRes = await fetch(`${baseUrl}/api/accounts/tally/connector`, {
    method: "POST",
    headers,
    body: JSON.stringify({
      connectorId: `${os.hostname()}-${process.pid}`,
      connectorVersion: CONNECTOR_VERSION,
      latencyMs,
      status,
      error,
      companies,
      ledgers,
      acks,
    }),
  });
  console.log(`[Connector] Heartbeat status=${status}, companies=${companies.length}, ledgers=${ledgers.length}, acks=${acks.length}, http=${pushRes.status}`);
  if (status === "ERROR") {
    console.log(`[Tip] TallyPrime is not responding at ${tallyUrl}. Open TallyPrime -> F1 -> Settings -> Connectivity -> Client/Server Configuration -> Both / Port 9000.`);
  } else if (companies.length === 0) {
    console.log("[Tip] TallyPrime responded, but no company is open yet. Open or create a company inside TallyPrime (Alt + K).");
  }

  // 5. Auto-detect & upload Tally backup files
  if (config.backupAutoDetect !== false) {
    await scanAndUploadBackups(config, state, config.tallyCompanyName || defaultMapping?.tallyCompanyName);
  }
  return status === "CONNECTED" && pushRes.ok;
}

async function main() {
  const config = loadJson(CONFIG_PATH, null);
  if (!config || !config.crmBaseUrl || !config.connectorToken) {
    console.error(`Missing config.json at ${CONFIG_PATH}. Copy config.example.json to config.json and set crmBaseUrl + connectorToken.`);
    process.exit(1);
  }
  const state = loadJson(STATE_PATH, { uploadedBackups: [] });
  const intervalMs = Math.max(15000, Number(config.pollIntervalSeconds || 60) * 1000);
  console.log(`NFVS CRM TallyPrime Windows Connector v${CONNECTOR_VERSION} starting (CRM: ${config.crmBaseUrl}, poll every ${intervalMs / 1000}s)...`);

  const ok = await runCycle(config, state);
  if (process.argv.includes("--once")) {
    process.exit(ok ? 0 : 1);
  }
  setInterval(() => {
    runCycle(config, state).catch((e) => console.error("[Connector Cycle Error]:", e));
  }, intervalMs);
}

main().catch((err) => {
  console.error("[Connector Fatal]:", err);
  process.exit(1);
});
