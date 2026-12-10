"use client";

import React, { useState, useEffect } from "react";
import { AccountsEntityPage } from "@/modules/accounts/components/accounts-entity-page";
import { X, Save, Loader2 } from "lucide-react";

export default function CashAccountsPage() {
  const [rows, setRows] = useState<any[]>([]);
  const [modalOpen, setModalOpen] = useState(false);
  const [viewing, setViewing] = useState<any | null>(null);
  const [saving, setSaving] = useState(false);
  const [form, setForm] = useState({ accountName: "", accountNumber: "", openingBalance: 0 });

  const fmt = (n: number) => `₹${Math.round(n || 0).toLocaleString("en-IN")}`;

  const fetchCash = async () => {
    try {
      const [coaRes, bankRes] = await Promise.all([
        fetch("/api/accounts/chart-of-accounts"),
        fetch("/api/accounts/banking"),
      ]);
      const coaJson = await coaRes.json();
      const bankJson = await bankRes.json();
      const accounts: any[] = coaJson.success ? coaJson.data || [] : [];
      const banks: any[] = bankJson.success ? bankJson.data || [] : [];

      const cashRows: any[] = [];
      for (const a of accounts.filter((x) => x.code === "1010" || x.code === "1020" || x.name.toLowerCase().includes("cash"))) {
        cashRows.push({
          id: a.id,
          name: a.name,
          custodian: "Accounts Treasury",
          accountCode: a.code,
          balanceNum: a.balance || 0,
          balance: fmt(a.balance || 0),
          status: a.isActive ? "ACTIVE" : "INACTIVE",
        });
      }
      for (const b of banks.filter((x) => x.accountType === "CASH")) {
        cashRows.push({
          id: b.id,
          name: b.accountName,
          custodian: b.bankName,
          accountCode: b.accountNumber,
          balanceNum: b.currentBalance || 0,
          balance: fmt(b.currentBalance || 0),
          status: "ACTIVE",
        });
      }
      setRows(cashRows);
    } catch (err) {
      console.error(err);
    }
  };

  useEffect(() => {
    fetchCash();
  }, []);

  const handleCreateCash = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      const res = await fetch("/api/accounts/banking", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "CREATE_ACCOUNT",
          accountName: form.accountName,
          bankName: "Cash Register",
          accountNumber: form.accountNumber || `CASH-${Date.now().toString().slice(-4)}`,
          accountType: "CASH",
          openingBalance: Number(form.openingBalance) || 0,
        }),
      });
      if (res.ok) {
        setModalOpen(false);
        setForm({ accountName: "", accountNumber: "", openingBalance: 0 });
        fetchCash();
      }
    } finally {
      setSaving(false);
    }
  };

  const totalCash = rows.reduce((s, r) => s + (r.balanceNum || 0), 0);

  return (
    <>
      <AccountsEntityPage
        title="Cash Accounts & Petty Cash"
        section="Banking"
        description="Manage on-hand cash registers, petty cash accounts, and physical currency balances synced with GL."
        newButtonText="New Cash Register"
        onNewClick={() => setModalOpen(true)}
        onViewClick={(row) => setViewing(row)}
        kpis={[
          { label: "Total Physical Cash", value: fmt(totalCash), sub: `${rows.length} cash accounts` },
          { label: "Primary Cash GL", value: "1010 / 1020", sub: "Chart of Accounts synced" },
          { label: "Active Registers", value: String(rows.length), isPositive: true },
          { label: "Ledger Status", value: "Live Synced", isPositive: true },
        ]}
        columns={[
          { key: "accountCode", label: "GL / Register Code" },
          { key: "name", label: "Account Name" },
          { key: "custodian", label: "Custodian / Source" },
          { key: "balance", label: "Current Balance", align: "right" },
          { key: "status", label: "Status" },
        ]}
        initialData={rows}
      />

      {modalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-xs p-4">
          <div className="w-full max-w-md rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0c101c] p-6 shadow-2xl space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold text-white">New Cash Register</h3>
              <button onClick={() => setModalOpen(false)} className="text-slate-400 hover:text-white"><X className="h-4 w-4" /></button>
            </div>
            <form onSubmit={handleCreateCash} className="space-y-3 text-xs">
              <div>
                <label className="block font-semibold text-slate-400 mb-1">Register Name *</label>
                <input
                  type="text"
                  required
                  value={form.accountName}
                  onChange={(e) => setForm({ ...form, accountName: e.target.value })}
                  placeholder="Branch Petty Cash"
                  className="w-full rounded-lg border border-slate-700 bg-slate-900 px-3 py-2 text-white"
                />
              </div>
              <div>
                <label className="block font-semibold text-slate-400 mb-1">Register Code</label>
                <input
                  type="text"
                  value={form.accountNumber}
                  onChange={(e) => setForm({ ...form, accountNumber: e.target.value })}
                  placeholder="CASH-003"
                  className="w-full rounded-lg border border-slate-700 bg-slate-900 px-3 py-2 text-white"
                />
              </div>
              <div>
                <label className="block font-semibold text-slate-400 mb-1">Opening Balance (₹)</label>
                <input
                  type="number"
                  min={0}
                  value={form.openingBalance}
                  onChange={(e) => setForm({ ...form, openingBalance: Number(e.target.value) })}
                  className="w-full rounded-lg border border-slate-700 bg-slate-900 px-3 py-2 text-white font-mono"
                />
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button type="button" onClick={() => setModalOpen(false)} className="px-3 py-1.5 text-slate-400">Cancel</button>
                <button type="submit" disabled={saving} className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-4 py-1.5 font-semibold text-white">
                  {saving ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Save className="h-3.5 w-3.5" />}
                  Create Register
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {viewing && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-xs p-4">
          <div className="w-full max-w-sm rounded-2xl border border-slate-800 bg-[#0c101c] p-5 shadow-2xl space-y-2 text-xs">
            <div className="flex items-center justify-between border-b border-slate-800 pb-2">
              <h3 className="text-sm font-bold text-white">{viewing.name}</h3>
              <button onClick={() => setViewing(null)} className="text-slate-400 hover:text-white"><X className="h-4 w-4" /></button>
            </div>
            <div><span className="text-slate-400">Code:</span> <span className="font-mono">{viewing.accountCode}</span></div>
            <div><span className="text-slate-400">Balance:</span> <span className="font-mono font-bold text-emerald-400">{viewing.balance}</span></div>
          </div>
        </div>
      )}
    </>
  );
}
