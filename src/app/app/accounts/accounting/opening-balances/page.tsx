"use client";

import React, { useState, useEffect, useMemo } from "react";
import { AccountsEntityPage } from "@/modules/accounts/components/accounts-entity-page";
import { X, Save, Loader2 } from "lucide-react";

export default function OpeningBalancesPage() {
  const [accounts, setAccounts] = useState<any[]>([]);
  const [editingAccount, setEditingAccount] = useState<any | null>(null);
  const [editModalOpen, setEditModalOpen] = useState(false);
  const [selectedId, setSelectedId] = useState("");
  const [newBalance, setNewBalance] = useState<number>(0);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const fmt = (n: number) => `₹${Math.round(n || 0).toLocaleString("en-IN")}`;

  const fetchAccounts = async () => {
    try {
      const res = await fetch("/api/accounts/chart-of-accounts");
      const json = await res.json();
      if (json.success) setAccounts(json.data || []);
    } catch (err) {
      console.error(err);
    }
  };

  useEffect(() => {
    fetchAccounts();
    const onMutated = () => fetchAccounts();
    window.addEventListener("accounts-data-mutated", onMutated);
    return () => window.removeEventListener("accounts-data-mutated", onMutated);
  }, []);

  const { rows, totalDr, totalCr } = useMemo(() => {
    let dr = 0;
    let cr = 0;
    const mapped = accounts.map((acc) => {
      const isDrNormal = acc.type === "ASSET" || acc.type === "EXPENSE";
      const bal = Number(acc.balance) || 0;
      const showDr = isDrNormal ? bal >= 0 : bal < 0;
      const absVal = Math.abs(bal);
      if (showDr) dr += absVal;
      else cr += absVal;

      return {
        id: acc.id,
        code: acc.code,
        account: acc.name,
        type: acc.type,
        debit: showDr && absVal > 0 ? fmt(absVal) : "—",
        credit: !showDr && absVal > 0 ? fmt(absVal) : "—",
        status: acc.isSystem ? "ACTIVE" : "ACTIVE",
        raw: acc,
      };
    });
    return { rows: mapped, totalDr: dr, totalCr: cr };
  }, [accounts]);

  const openEditor = (row?: any) => {
    setError(null);
    const target = row?.raw || accounts[0];
    if (target) {
      setSelectedId(target.id);
      setNewBalance(Number(target.balance) || 0);
    }
    setEditingAccount(target || null);
    setEditModalOpen(true);
  };

  const handleSaveBalance = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedId) return;
    setSaving(true);
    setError(null);
    try {
      const res = await fetch(`/api/accounts/chart-of-accounts/${selectedId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ balance: Number(newBalance) }),
      });
      const json = await res.json();
      if (!res.ok || !json.success) throw new Error(json.error?.message || "Failed to update balance");
      setEditModalOpen(false);
      fetchAccounts();
    } catch (err: any) {
      setError(err.message);
    } finally {
      setSaving(false);
    }
  };

  const diff = Math.abs(totalDr - totalCr);

  return (
    <>
      <AccountsEntityPage
        title="Opening Balances"
        section="Accounting"
        description="Financial baseline figures across Chart of Accounts verified in the double-entry ledger."
        newButtonText="Edit Opening Balances"
        onNewClick={() => openEditor()}
        onViewClick={(row) => openEditor(row)}
        kpis={[
          { label: "Total Opening Debits", value: fmt(totalDr), sub: "Assets & Expenses base" },
          { label: "Total Opening Credits", value: fmt(totalCr), sub: "Liabilities, Equity & Income" },
          {
            label: "Migration Status",
            value: diff < 1 ? "Balanced (₹0 Net Diff)" : `Unbalanced (${fmt(diff)})`,
            isPositive: diff < 1,
          },
          { label: "Fiscal Baseline", value: "01 Apr 2026", sub: "FY 2026-27 Kickoff" },
        ]}
        columns={[
          { key: "code", label: "Account Code" },
          { key: "account", label: "Account Name" },
          { key: "type", label: "Classification" },
          { key: "debit", label: "Debit (Dr)", align: "right" },
          { key: "credit", label: "Credit (Cr)", align: "right" },
          { key: "status", label: "Status" },
        ]}
        initialData={rows}
      />

      {editModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-xs p-4">
          <div className="w-full max-w-md rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0c101c] p-6 shadow-2xl space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold text-slate-900 dark:text-white">
                Adjust Account Balance
              </h3>
              <button onClick={() => setEditModalOpen(false)} className="text-slate-400 hover:text-white">
                <X className="h-4 w-4" />
              </button>
            </div>
            {error && (
              <div className="p-2.5 rounded-lg bg-rose-500/10 border border-rose-500/30 text-xs text-rose-400">
                {error}
              </div>
            )}
            <form onSubmit={handleSaveBalance} className="space-y-3 text-xs">
              <div>
                <label className="block font-semibold text-slate-400 mb-1">Ledger Account</label>
                <select
                  value={selectedId}
                  onChange={(e) => {
                    const acc = accounts.find((a) => a.id === e.target.value);
                    setSelectedId(e.target.value);
                    setEditingAccount(acc || null);
                    setNewBalance(Number(acc?.balance) || 0);
                  }}
                  className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-slate-900 dark:text-white"
                >
                  {accounts.map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.code} - {a.name} ({a.type})
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block font-semibold text-slate-400 mb-1">
                  Balance (₹) {editingAccount ? `[${editingAccount.type}]` : ""}
                </label>
                <input
                  type="number"
                  step="any"
                  value={newBalance}
                  onChange={(e) => setNewBalance(Number(e.target.value))}
                  className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-slate-900 dark:text-white font-mono"
                />
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button type="button" onClick={() => setEditModalOpen(false)} className="px-3 py-1.5 text-slate-400">
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 px-4 py-1.5 font-semibold text-white"
                >
                  {saving ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Save className="h-3.5 w-3.5" />}
                  Save Balance
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </>
  );
}
