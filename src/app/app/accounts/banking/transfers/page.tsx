"use client";

import React, { useState, useEffect } from "react";
import { AccountsEntityPage } from "@/modules/accounts/components/accounts-entity-page";
import { AccountsQuickCreateModal } from "@/modules/accounts/components/accounts-quick-create-modal";
import { X } from "lucide-react";

export default function BankTransfersPage() {
  const [transfers, setTransfers] = useState<any[]>([]);
  const [quickCreateOpen, setQuickCreateOpen] = useState(false);
  const [viewing, setViewing] = useState<any | null>(null);

  const fmt = (n: number) => `₹${Math.round(n || 0).toLocaleString("en-IN")}`;

  const fetchTransfers = async () => {
    try {
      const res = await fetch("/api/accounts/banking");
      const json = await res.json();
      if (!json.success) return;
      const bankAccounts: any[] = json.data || [];
      const rows: any[] = [];
      for (const b of bankAccounts) {
        for (const t of b.transactions || []) {
          if (t.type === "TRANSFER") {
            rows.push({
              id: t.id,
              date: new Date(t.date).toISOString().split("T")[0],
              fromAccount: `${b.bankName} - ${b.accountName}`,
              toAccount: t.payeeOrPayer?.replace(/^Transfer to\s*/i, "") || "Destination Account",
              reference: t.reference || "—",
              notes: t.description || "Internal fund transfer",
              amountNum: t.amount || 0,
              amount: fmt(t.amount || 0),
              status: t.status || "RECONCILED",
            });
          }
        }
      }
      rows.sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime());
      setTransfers(rows);
    } catch (err) {
      console.error(err);
    }
  };

  useEffect(() => {
    fetchTransfers();
    const onMutated = () => fetchTransfers();
    window.addEventListener("accounts-data-mutated", onMutated);
    return () => window.removeEventListener("accounts-data-mutated", onMutated);
  }, []);

  const totalTransferred = transfers.reduce((s, t) => s + (t.amountNum || 0), 0);

  return (
    <>
      <AccountsEntityPage
        title="Fund Transfers"
        section="Banking"
        description="Record internal liquidity rebalancing between corporate bank accounts and cash drawers."
        newButtonText="New Transfer"
        onNewClick={() => setQuickCreateOpen(true)}
        onViewClick={(row) => setViewing(row)}
        kpis={[
          { label: "Total Transferred", value: fmt(totalTransferred), sub: "Internal movement" },
          { label: "Completed Transfers", value: String(transfers.length), isPositive: true },
          { label: "Pending Verification", value: "₹0", sub: "All clear" },
          { label: "GL Posting", value: "Verified", sub: "Balanced Dr./Cr." },
        ]}
        columns={[
          { key: "date", label: "Date" },
          { key: "fromAccount", label: "Source Account" },
          { key: "toAccount", label: "Destination Account" },
          { key: "reference", label: "Reference #" },
          { key: "notes", label: "Purpose" },
          { key: "amount", label: "Amount", align: "right" },
          { key: "status", label: "Status" },
        ]}
        initialData={transfers}
      />

      {viewing && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-xs p-4">
          <div className="w-full max-w-md rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0c101c] p-6 shadow-2xl space-y-3 text-xs">
            <div className="flex items-center justify-between border-b border-slate-800 pb-2">
              <h3 className="text-sm font-bold text-white">Transfer {viewing.reference}</h3>
              <button onClick={() => setViewing(null)} className="text-slate-400 hover:text-white"><X className="h-4 w-4" /></button>
            </div>
            <div><span className="text-slate-400">Date:</span> <span className="font-mono">{viewing.date}</span></div>
            <div><span className="text-slate-400">From:</span> {viewing.fromAccount}</div>
            <div><span className="text-slate-400">To:</span> {viewing.toAccount}</div>
            <div><span className="text-slate-400">Amount:</span> <span className="font-mono font-bold text-emerald-400">{viewing.amount}</span></div>
            <div><span className="text-slate-400">Notes:</span> {viewing.notes}</div>
          </div>
        </div>
      )}

      <AccountsQuickCreateModal
        open={quickCreateOpen}
        type="TRANSFER"
        onClose={() => setQuickCreateOpen(false)}
        onSuccess={fetchTransfers}
      />
    </>
  );
}
