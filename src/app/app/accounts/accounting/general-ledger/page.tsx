"use client";

import React, { useState, useEffect, useMemo, Suspense } from "react";
import { useSearchParams } from "next/navigation";
import { AccountsEntityPage } from "@/modules/accounts/components/accounts-entity-page";
import { AccountsQuickCreateModal } from "@/modules/accounts/components/accounts-quick-create-modal";
import { X, Save, Loader2 } from "lucide-react";

function GeneralLedgerInner() {
  const searchParams = useSearchParams();
  const filterParam = searchParams.get("filter");
  const modeParam = searchParams.get("mode");
  const isFixedAssets = filterParam === "fixed-assets";
  const isBulkMode = modeParam === "bulk-update";

  const [rows, setRows] = useState<any[]>([]);
  const [accountsCount, setAccountsCount] = useState(0);
  const [totalDebits, setTotalDebits] = useState(0);
  const [totalCredits, setTotalCredits] = useState(0);
  const [quickCreateOpen, setQuickCreateOpen] = useState(false);
  const [viewingRow, setViewingRow] = useState<any | null>(null);
  const [bulkEditRow, setBulkEditRow] = useState<any | null>(null);
  const [bulkRef, setBulkRef] = useState("");
  const [bulkNotes, setBulkNotes] = useState("");
  const [savingBulk, setSavingBulk] = useState(false);

  const fmt = (n: number) => `₹${Math.round(n || 0).toLocaleString("en-IN")}`;

  const fetchLedger = async () => {
    try {
      const [jRes, coaRes] = await Promise.all([
        fetch("/api/accounts/journals"),
        fetch("/api/accounts/chart-of-accounts"),
      ]);
      const jJson = await jRes.json();
      const coaJson = await coaRes.json();
      const accounts: any[] = coaJson.success ? coaJson.data || [] : [];
      const accMap = new Map(accounts.map((a) => [a.id, a]));

      const journals: any[] = jJson.success ? jJson.data || [] : [];
      let drSum = 0;
      let crSum = 0;
      const flatRows: any[] = [];

      for (const j of journals) {
        const dateStr = new Date(j.date).toISOString().split("T")[0];
        for (const line of j.lines || []) {
          const acc = accMap.get(line.accountId) || line.account;
          if (isFixedAssets && acc?.subcategory !== "FIXED_ASSET") continue;
          const isDr = line.type === "DEBIT";
          if (isDr) drSum += line.amount || 0;
          else crSum += line.amount || 0;

          flatRows.push({
            id: line.id,
            journalId: j.id,
            date: dateStr,
            account: acc ? `${acc.code} - ${acc.name}` : "GL Account",
            reference: j.reference || j.entryNumber,
            entryNumber: j.entryNumber,
            party: line.description || j.sourceType || "—",
            debit: isDr ? fmt(line.amount) : "—",
            credit: !isDr ? fmt(line.amount) : "—",
            balance: acc ? `${fmt(Math.abs(acc.balance || 0))} ${(acc.balance || 0) >= 0 ? "Dr" : "Cr"}` : "—",
            status: j.status || "POSTED",
            notes: j.notes || "",
            rawJournal: j,
          });
        }
      }

      // If fixed-assets view has no journal lines yet, list the Fixed Asset accounts themselves
      if (isFixedAssets && flatRows.length === 0) {
        for (const acc of accounts.filter((a) => a.subcategory === "FIXED_ASSET")) {
          flatRows.push({
            id: acc.id,
            journalId: "",
            date: new Date().toISOString().split("T")[0],
            account: `${acc.code} - ${acc.name}`,
            reference: "ASSET-REG",
            entryNumber: acc.code,
            party: acc.description || "Fixed Asset Register",
            debit: fmt(acc.balance || 0),
            credit: "—",
            balance: `${fmt(acc.balance || 0)} Dr`,
            status: acc.isActive ? "ACTIVE" : "INACTIVE",
            notes: "",
          });
          drSum += acc.balance || 0;
        }
      }

      setRows(flatRows);
      setAccountsCount(isFixedAssets ? accounts.filter((a) => a.subcategory === "FIXED_ASSET").length : accounts.length);
      setTotalDebits(drSum);
      setTotalCredits(crSum);
    } catch (err) {
      console.error("Failed to load general ledger:", err);
    }
  };

  useEffect(() => {
    fetchLedger();
    const onMutated = () => fetchLedger();
    window.addEventListener("accounts-data-mutated", onMutated);
    return () => window.removeEventListener("accounts-data-mutated", onMutated);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isFixedAssets]);

  const handleRowAction = (row: any) => {
    if (isBulkMode && row.journalId) {
      setBulkEditRow(row);
      setBulkRef(row.rawJournal?.reference || "");
      setBulkNotes(row.rawJournal?.notes || "");
    } else {
      setViewingRow(row);
    }
  };

  const handleSaveBulkUpdate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!bulkEditRow?.journalId) return;
    setSavingBulk(true);
    try {
      const res = await fetch(`/api/accounts/journals/${bulkEditRow.journalId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ reference: bulkRef, notes: bulkNotes }),
      });
      if (res.ok) {
        setBulkEditRow(null);
        fetchLedger();
      }
    } finally {
      setSavingBulk(false);
    }
  };

  const variance = useMemo(() => Math.abs(totalDebits - totalCredits), [totalDebits, totalCredits]);

  return (
    <>
      <AccountsEntityPage
        title={isFixedAssets ? "Fixed Assets Register" : isBulkMode ? "General Ledger — Bulk Update" : "General Ledger"}
        section="Accounting"
        description={
          isFixedAssets
            ? "Capitalized fixed assets, office equipment, and asset register entries."
            : isBulkMode
            ? "Click View on any posted voucher line to bulk-update references and audit memos."
            : "Complete chronological record of all posted financial debits, credits, and running account balances."
        }
        newButtonText="New Manual Journal"
        onNewClick={() => setQuickCreateOpen(true)}
        onViewClick={handleRowAction}
        kpis={[
          { label: "Total Ledger Debits", value: fmt(totalDebits), sub: "Posted double entry" },
          { label: "Total Ledger Credits", value: fmt(totalCredits), sub: `Variance: ${fmt(variance)}` },
          { label: isFixedAssets ? "Fixed Asset Accounts" : "Active GL Accounts", value: `${accountsCount} Accounts`, isPositive: true },
          {
            label: "Audit Status",
            value: variance < 1 ? "Balanced & Verified" : `Diff: ${fmt(variance)}`,
            isPositive: variance < 1,
          },
        ]}
        columns={[
          { key: "date", label: "Date" },
          { key: "account", label: "Account" },
          { key: "reference", label: "Reference" },
          { key: "party", label: "Description / Party" },
          { key: "debit", label: "Debit (Dr)", align: "right" },
          { key: "credit", label: "Credit (Cr)", align: "right" },
          { key: "balance", label: "Running Balance", align: "right" },
          { key: "status", label: "Status" },
        ]}
        initialData={rows}
      />

      {viewingRow && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-xs p-4">
          <div className="w-full max-w-lg rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0c101c] p-6 shadow-2xl space-y-4">
            <div className="flex items-center justify-between border-b border-slate-200 dark:border-slate-800 pb-3">
              <h3 className="text-base font-bold text-slate-900 dark:text-white">
                Ledger Voucher — {viewingRow.entryNumber || viewingRow.reference}
              </h3>
              <button onClick={() => setViewingRow(null)} className="text-slate-400 hover:text-white">
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="grid grid-cols-2 gap-3 text-xs">
              <div><span className="text-slate-400">Date:</span> <span className="font-mono">{viewingRow.date}</span></div>
              <div><span className="text-slate-400">Status:</span> <span className="font-semibold">{viewingRow.status}</span></div>
              <div className="col-span-2"><span className="text-slate-400">Account:</span> <span className="font-semibold">{viewingRow.account}</span></div>
              <div><span className="text-slate-400">Debit:</span> <span className="font-mono font-bold">{viewingRow.debit}</span></div>
              <div><span className="text-slate-400">Credit:</span> <span className="font-mono font-bold">{viewingRow.credit}</span></div>
              <div className="col-span-2"><span className="text-slate-400">Description:</span> {viewingRow.party}</div>
              {viewingRow.notes && (
                <div className="col-span-2"><span className="text-slate-400">Notes:</span> {viewingRow.notes}</div>
              )}
            </div>
          </div>
        </div>
      )}

      {bulkEditRow && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-xs p-4">
          <div className="w-full max-w-md rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0c101c] p-6 shadow-2xl space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold text-slate-900 dark:text-white">
                Update Voucher {bulkEditRow.entryNumber}
              </h3>
              <button onClick={() => setBulkEditRow(null)} className="text-slate-400 hover:text-white">
                <X className="h-4 w-4" />
              </button>
            </div>
            <form onSubmit={handleSaveBulkUpdate} className="space-y-3 text-xs">
              <div>
                <label className="block font-semibold text-slate-400 mb-1">Reference</label>
                <input
                  type="text"
                  value={bulkRef}
                  onChange={(e) => setBulkRef(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-slate-900 dark:text-white"
                />
              </div>
              <div>
                <label className="block font-semibold text-slate-400 mb-1">Audit Notes</label>
                <textarea
                  rows={2}
                  value={bulkNotes}
                  onChange={(e) => setBulkNotes(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-slate-900 dark:text-white"
                />
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button type="button" onClick={() => setBulkEditRow(null)} className="px-3 py-1.5 text-slate-400">
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={savingBulk}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 px-4 py-1.5 font-semibold text-white"
                >
                  {savingBulk ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Save className="h-3.5 w-3.5" />}
                  Save Changes
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      <AccountsQuickCreateModal
        open={quickCreateOpen}
        type="JOURNAL"
        onClose={() => setQuickCreateOpen(false)}
        onSuccess={fetchLedger}
      />
    </>
  );
}

export default function GeneralLedgerPage() {
  return (
    <Suspense fallback={<div className="p-8 text-xs text-slate-400">Loading General Ledger...</div>}>
      <GeneralLedgerInner />
    </Suspense>
  );
}
