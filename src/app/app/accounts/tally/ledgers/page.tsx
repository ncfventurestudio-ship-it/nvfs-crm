"use client";

import React, { useState, useEffect, useCallback } from "react";
import { BookOpenCheck, RefreshCw, Loader2, Database, Upload, Link2 } from "lucide-react";
import { cn } from "@/lib/utils";
import { PageHeader } from "@/components/layout/page-header";
import { TallySubnav } from "@/modules/accounts/components/tally/tally-subnav";
import { formatInr, useAccountsCompanyScope } from "@/modules/accounts/components/tally/use-accounts-company-scope";

export default function TallyLedgersMastersPage() {
  const { companyId, companyName, querySuffix } = useAccountsCompanyScope();
  const [tab, setTab] = useState<"LEDGERS" | "LEDGER_GROUP" | "STOCK_ITEM" | "VOUCHER_TYPE" | "HISTORY">("LEDGERS");
  const [ledgers, setLedgers] = useState<any[]>([]);
  const [crmAccounts, setCrmAccounts] = useState<any[]>([]);
  const [masters, setMasters] = useState<any[]>([]);
  const [jobs, setJobs] = useState<any[]>([]);
  const [permissions, setPermissions] = useState<Record<string, boolean>>({});
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [xmlText, setXmlText] = useState("");
  const [showXmlImport, setShowXmlImport] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const loadAll = useCallback(async () => {
    setLoading(true);
    try {
      const [lRes, mRes] = await Promise.all([
        fetch(`/api/accounts/tally/ledgers${querySuffix}`),
        fetch(`/api/accounts/tally/masters${querySuffix}`),
      ]);
      const lJson = await lRes.json();
      const mJson = await mRes.json();
      if (lJson.success) {
        setLedgers(lJson.data.ledgers || []);
        setCrmAccounts(lJson.data.crmAccounts || []);
        setJobs(lJson.data.recentJobs || []);
        setPermissions(lJson.data.permissions || {});
      }
      if (mJson.success) {
        setMasters(mJson.data || []);
      }
    } catch (err: any) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }, [querySuffix]);

  useEffect(() => {
    loadAll();
  }, [loadAll, companyId]);

  const handleSeedFromCrm = async () => {
    setBusy(true);
    setError(null);
    setMessage(null);
    try {
      const res = await fetch("/api/accounts/tally/ledgers", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "SEED_FROM_CRM", companyId }),
      });
      const json = await res.json();
      if (!res.ok || !json.success) throw new Error(json.error?.message || "Sync failed");
      setMessage(`Staged ${json.data.ledgersSynced} ledger(s) and ${json.data.mastersSynced} master item(s) from CRM Chart of Accounts & Inventory.`);
      loadAll();
    } catch (err: any) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  const handleSyncNow = async () => {
    setBusy(true);
    setError(null);
    setMessage(null);
    try {
      const res = await fetch("/api/accounts/tally/ledgers", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "SYNC_NOW", companyId, direction: "BIDIRECTIONAL" }),
      });
      const json = await res.json();
      if (!res.ok || !json.success) throw new Error(json.error?.message || "Sync failed");
      setMessage(`Master sync job ${json.data.status}: ${json.data.createdCount} created, ${json.data.updatedCount} updated.`);
      loadAll();
    } catch (err: any) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  const handleMapAccount = async (ledgerId: string, accountId: string) => {
    const res = await fetch(`/api/accounts/tally/ledgers/${ledgerId}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ accountId, companyId }),
    });
    if (res.ok) loadAll();
  };

  const handleImportXml = async () => {
    if (!xmlText.trim()) return;
    setBusy(true);
    setError(null);
    try {
      const endpoint = tab === "LEDGERS" ? "/api/accounts/tally/ledgers" : "/api/accounts/tally/masters";
      const res = await fetch(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "IMPORT_XML", xml: xmlText, masterType: tab, companyId }),
      });
      const json = await res.json();
      if (!res.ok || !json.success) throw new Error(json.error?.message || "XML import failed");
      setMessage(`Imported ${json.data.created} new and updated ${json.data.updated} existing record(s) from TallyPrime XML.`);
      setXmlText("");
      setShowXmlImport(false);
      loadAll();
    } catch (err: any) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  const filteredMasters = masters.filter((m) => m.masterType === tab);

  return (
    <div className="space-y-5">
      <PageHeader
        title="Ledger & Master Synchronization"
        description="Import TallyPrime ledgers, ledger groups, stock items, and voucher types, and map them to CRM accounting records."
        actions={
          permissions.entryEdit ? (
            <div className="flex flex-wrap items-center gap-2">
              <button
                onClick={handleSeedFromCrm}
                disabled={busy}
                className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-semibold"
              >
                <Database className="h-3.5 w-3.5 text-emerald-500" />
                <span>Map from CRM CoA</span>
              </button>
              <button
                onClick={() => setShowXmlImport((v) => !v)}
                className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-semibold"
              >
                <Upload className="h-3.5 w-3.5 text-amber-500" />
                <span>Import XML</span>
              </button>
              <button
                onClick={handleSyncNow}
                disabled={busy}
                className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-500 text-white text-xs font-semibold"
              >
                {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <RefreshCw className="h-3.5 w-3.5" />}
                <span>Sync Masters</span>
              </button>
            </div>
          ) : undefined
        }
      />

      <TallySubnav companyName={companyName} />

      {error && <div className="rounded-xl border border-red-500/30 bg-red-500/10 p-3 text-xs text-red-400">{error}</div>}
      {message && <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 p-3 text-xs text-emerald-400">{message}</div>}

      {showXmlImport && (
        <div className="rounded-xl border border-amber-500/30 bg-white dark:bg-[#0c1220] p-4 space-y-2 text-xs">
          <div className="font-bold text-slate-900 dark:text-white">Paste TallyPrime XML Export ({tab})</div>
          <textarea
            rows={6}
            value={xmlText}
            onChange={(e) => setXmlText(e.target.value)}
            placeholder="<ENVELOPE>...</ENVELOPE>"
            className="w-full rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 p-2.5 font-mono text-[11px]"
          />
          <button
            onClick={handleImportXml}
            disabled={busy}
            className="px-3.5 py-1.5 rounded-lg bg-amber-600 hover:bg-amber-500 text-white font-semibold"
          >
            Parse & Import XML
          </button>
        </div>
      )}

      <div className="flex flex-wrap gap-2">
        {[
          { key: "LEDGERS", label: `Ledgers (${ledgers.length})` },
          { key: "LEDGER_GROUP", label: `Ledger Groups (${masters.filter((m) => m.masterType === "LEDGER_GROUP").length})` },
          { key: "STOCK_ITEM", label: `Stock Items (${masters.filter((m) => m.masterType === "STOCK_ITEM").length})` },
          { key: "VOUCHER_TYPE", label: `Voucher Types (${masters.filter((m) => m.masterType === "VOUCHER_TYPE").length})` },
          { key: "HISTORY", label: `Sync History (${jobs.length})` },
        ].map((t) => (
          <button
            key={t.key}
            onClick={() => setTab(t.key as any)}
            className={cn(
              "px-3 py-1.5 rounded-lg text-xs font-semibold border transition-colors",
              tab === t.key
                ? "bg-blue-600 text-white border-blue-600"
                : "bg-white dark:bg-slate-900 text-slate-400 border-slate-200 dark:border-slate-800 hover:text-white"
            )}
          >
            {t.label}
          </button>
        ))}
      </div>

      <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0c1220] p-4">
        {loading ? (
          <div className="py-12 flex justify-center"><Loader2 className="h-6 w-6 animate-spin text-blue-500" /></div>
        ) : tab === "LEDGERS" ? (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 dark:bg-slate-900/60 text-slate-400 uppercase text-[10px] border-y border-slate-200 dark:border-slate-800">
                <tr>
                  <th className="py-2.5 px-3">Ledger Name</th>
                  <th className="py-2.5 px-2">Parent Group</th>
                  <th className="py-2.5 px-2">Category</th>
                  <th className="py-2.5 px-2 text-right">Closing Bal</th>
                  <th className="py-2.5 px-2">GSTIN</th>
                  <th className="py-2.5 px-3"><Link2 className="h-3 w-3 inline mr-1" />CRM Account Mapping</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800/60">
                {ledgers.length === 0 ? (
                  <tr><td colSpan={6} className="py-8 text-center text-slate-400">No ledgers imported yet. Click &quot;Map from CRM CoA&quot; or &quot;Sync Masters&quot;.</td></tr>
                ) : (
                  ledgers.map((l) => (
                    <tr key={l.id}>
                      <td className="py-2 px-3 font-semibold text-slate-900 dark:text-white">{l.name}</td>
                      <td className="py-2 px-2 text-slate-400">{l.parentGroup}</td>
                      <td className="py-2 px-2"><span className="text-[10px] px-1.5 py-0.5 rounded bg-slate-800 text-slate-300">{l.groupCategory}</span></td>
                      <td className="py-2 px-2 text-right font-mono">{formatInr(l.closingBalance)} <span className="text-[10px] text-slate-400">{l.balanceType}</span></td>
                      <td className="py-2 px-2 font-mono text-slate-400">{l.gstin || "—"}</td>
                      <td className="py-2 px-3">
                        <select
                          disabled={!permissions.entryEdit}
                          value={l.accountId || ""}
                          onChange={(e) => handleMapAccount(l.id, e.target.value)}
                          className="rounded border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 px-2 py-1 text-[11px] max-w-[220px]"
                        >
                          <option value="">Unmapped</option>
                          {crmAccounts.map((a) => (
                            <option key={a.id} value={a.id}>{a.code} — {a.name}</option>
                          ))}
                        </select>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        ) : tab === "HISTORY" ? (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 dark:bg-slate-900/60 text-slate-400 uppercase text-[10px] border-y border-slate-200 dark:border-slate-800">
                <tr>
                  <th className="py-2 px-3">Time</th>
                  <th className="py-2 px-2">Entity</th>
                  <th className="py-2 px-2">Direction</th>
                  <th className="py-2 px-2">Status</th>
                  <th className="py-2 px-2 text-right">Created / Updated</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800/60">
                {jobs.map((j) => (
                  <tr key={j.id}>
                    <td className="py-2 px-3 font-mono text-[11px] text-slate-400">{new Date(j.createdAt).toLocaleString("en-IN")}</td>
                    <td className="py-2 px-2 font-semibold">{j.entityType}</td>
                    <td className="py-2 px-2 text-slate-400">{j.direction}</td>
                    <td className="py-2 px-2">{j.status}</td>
                    <td className="py-2 px-2 text-right font-mono">{j.createdCount} / {j.updatedCount}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 dark:bg-slate-900/60 text-slate-400 uppercase text-[10px] border-y border-slate-200 dark:border-slate-800">
                <tr>
                  <th className="py-2 px-3">Name</th>
                  <th className="py-2 px-2">Parent / Group</th>
                  <th className="py-2 px-2">HSN / Code</th>
                  <th className="py-2 px-2">Unit / GST</th>
                  <th className="py-2 px-2">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800/60">
                {filteredMasters.length === 0 ? (
                  <tr><td colSpan={5} className="py-8 text-center text-slate-400">No {tab} items synced yet.</td></tr>
                ) : (
                  filteredMasters.map((m) => (
                    <tr key={m.id}>
                      <td className="py-2 px-3 font-semibold text-slate-900 dark:text-white flex items-center gap-1.5">
                        <BookOpenCheck className="h-3.5 w-3.5 text-blue-400" /> {m.name}
                      </td>
                      <td className="py-2 px-2 text-slate-400">{m.parentName || "Primary"}</td>
                      <td className="py-2 px-2 font-mono text-slate-400">{m.hsnSacCode || m.code || "—"}</td>
                      <td className="py-2 px-2 text-slate-400">{m.unit || "—"} {m.gstRate ? `• ${m.gstRate}%` : ""}</td>
                      <td className="py-2 px-2 text-[10px] font-semibold text-emerald-400">{m.syncStatus}</td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
