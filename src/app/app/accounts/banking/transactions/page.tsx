"use client";

import React, { useState, useEffect } from "react";
import { AccountsEntityPage } from "@/modules/accounts/components/accounts-entity-page";
import { AccountsQuickCreateModal } from "@/modules/accounts/components/accounts-quick-create-modal";
import { X } from "lucide-react";

export default function BankTransactionsPage() {
  const [txns, setTxns] = useState<any[]>([]);
  const [quickCreateOpen, setQuickCreateOpen] = useState(false);
  const [viewing, setViewing] = useState<any | null>(null);

  const fmt = (n: number) => `₹${Math.round(n || 0).toLocaleString("en-IN")}`;

  const fetchTxns = async () => {
    try {
      const res = await fetch("/api/accounts/banking");
      const json = await res.json();
      if (!json.success) return;
      const bankAccounts: any[] = json.data || [];
      const rows: any[] = [];
      for (const b of bankAccounts) {
        for (const t of b.transactions || []) {
          rows.push({
            id: t.id,
            date: new Date(t.date).toISOString().split("T")[0],
            account: `${b.bankName} - ${b.accountName}`,
            reference: t.reference || "—",
            description: `${t.payeeOrPayer ? `${t.payeeOrPayer} — ` : ""}${t.description || ""}`,
            type: t.type,
            amountNum: t.amount || 0,
            amount: fmt(t.amount || 0),
            status: t.status || "UNRECONCILED",
          });
        }
      }
      rows.sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime());
      setTxns(rows);
    } catch (err) {
      console.error(err);
    }
  };

  useEffect(() => {
    fetchTxns();
    const onMutated = () => fetchTxns();
    window.addEventListener("accounts-data-mutated", onMutated);
    return () => window.removeEventListener("accounts-data-mutated", onMutated);
  }, []);

  const deposits = txns.filter((t) => t.type === "DEPOSIT").reduce((s, t) => s + t.amountNum, 0);
  const withdrawals = txns.filter((t) => t.type !== "DEPOSIT").reduce((s, t) => s + t.amountNum, 0);
  const unmatched = txns.filter((t) => t.status === "UNRECONCILED").length;

  return (
    <>
      <AccountsEntityPage
        title="Bank Transactions Feed"
        section="Banking"
        description="Real-time statement transactions recorded across all linked corporate and operational accounts."
        newButtonText="New Bank Transfer"
        onNewClick={() => setQuickCreateOpen(true)}
        onViewClick={(row) => setViewing(row)}
        kpis={[
          { label: "Total Transactions", value: String(txns.length), sub: "Recorded feed" },
          { label: "Deposits (Inflow)", value: fmt(deposits), isPositive: true },
          { label: "Withdrawals & Transfers", value: fmt(withdrawals), isPositive: false },
          { label: "Unmatched Feeds", value: String(unmatched), sub: "Awaiting reconciliation" },
        ]}
        columns={[
          { key: "date", label: "Date" },
          { key: "account", label: "Bank Account" },
          { key: "reference", label: "Reference / Cheque #" },
          { key: "description", label: "Description / Party" },
          { key: "type", label: "Type" },
          { key: "amount", label: "Amount", align: "right" },
          { key: "status", label: "Reconciliation" },
        ]}
        initialData={txns}
      />

      {viewing && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-xs p-4">
          <div className="w-full max-w-md rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0c101c] p-6 shadow-2xl space-y-3 text-xs">
            <div className="flex items-center justify-between border-b border-slate-800 pb-2">
              <h3 className="text-sm font-bold text-white">Bank Transaction — {viewing.reference}</h3>
              <button onClick={() => setViewing(null)} className="text-slate-400 hover:text-white"><X className="h-4 w-4" /></button>
            </div>
            <div><span className="text-slate-400">Date:</span> <span className="font-mono">{viewing.date}</span></div>
            <div><span className="text-slate-400">Account:</span> {viewing.account}</div>
            <div><span className="text-slate-400">Type:</span> {viewing.type}</div>
            <div><span className="text-slate-400">Amount:</span> <span className="font-mono font-bold">{viewing.amount}</span></div>
            <div><span className="text-slate-400">Description:</span> {viewing.description}</div>
            <div><span className="text-slate-400">Status:</span> {viewing.status}</div>
          </div>
        </div>
      )}

      <AccountsQuickCreateModal
        open={quickCreateOpen}
        type="TRANSFER"
        onClose={() => setQuickCreateOpen(false)}
        onSuccess={fetchTxns}
      />
    </>
  );
}
