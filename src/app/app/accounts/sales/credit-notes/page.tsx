"use client";

import React, { useState, useEffect } from "react";
import { AccountsEntityPage } from "@/modules/accounts/components/accounts-entity-page";
import { X, Save, Loader2 } from "lucide-react";

export default function CreditNotesPage() {
  const [notes, setNotes] = useState<any[]>([]);
  const [customers, setCustomers] = useState<any[]>([]);
  const [modalOpen, setModalOpen] = useState(false);
  const [viewing, setViewing] = useState<any | null>(null);
  const [saving, setSaving] = useState(false);
  const [form, setForm] = useState({ clientId: "", invoiceId: "", date: new Date().toISOString().split("T")[0], amount: 1000, reason: "" });

  const fmt = (n: number) => `₹${Math.round(n || 0).toLocaleString("en-IN")}`;

  const fetchData = async () => {
    try {
      const [cnRes, cRes] = await Promise.all([fetch("/api/accounts/credit-notes"), fetch("/api/accounts/customers")]);
      const cnJson = await cnRes.json();
      const cJson = await cRes.json();
      if (cnJson.success) setNotes(cnJson.data || []);
      if (cJson.success) setCustomers(cJson.data || []);
    } catch (err) {
      console.error(err);
    }
  };

  useEffect(() => {
    fetchData();
  }, []);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      const res = await fetch("/api/accounts/credit-notes", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(form),
      });
      if (res.ok) {
        setModalOpen(false);
        fetchData();
      }
    } finally {
      setSaving(false);
    }
  };

  const rows = notes.map((n) => ({
    id: n.creditNoteNumber,
    customer: n.client?.name || "Customer",
    invoiceRef: n.invoiceId || "—",
    date: new Date(n.date).toISOString().split("T")[0],
    amountNum: n.amount || 0,
    balanceNum: n.balance || 0,
    amount: fmt(n.amount || 0),
    balance: fmt(n.balance || 0),
    reason: n.reason || "—",
    status: n.status,
  }));

  const totalIssued = rows.reduce((s, r) => s + r.amountNum, 0);
  const openBalance = rows.reduce((s, r) => s + r.balanceNum, 0);

  return (
    <>
      <AccountsEntityPage
        title="Credit Notes"
        section="Sales"
        description="Issue customer credits for returns, price adjustments, or billing revisions."
        newButtonText="New Credit Note"
        onNewClick={() => setModalOpen(true)}
        onViewClick={(row) => setViewing(row)}
        kpis={[
          { label: "Total Credit Issued", value: fmt(totalIssued), sub: "Recorded credit notes" },
          { label: "Available Credits", value: fmt(openBalance), sub: "Open for deduction" },
          { label: "Refunded / Settled", value: fmt(Math.max(0, totalIssued - openBalance)), sub: "Consumed" },
          { label: "Credit Count", value: String(rows.length), sub: "Active records" },
        ]}
        columns={[
          { key: "id", label: "Credit Note #" },
          { key: "customer", label: "Customer" },
          { key: "invoiceRef", label: "Invoice Ref" },
          { key: "date", label: "Date" },
          { key: "reason", label: "Reason / Note" },
          { key: "amount", label: "Credit Amount", align: "right" },
          { key: "balance", label: "Remaining Balance", align: "right" },
          { key: "status", label: "Status" },
        ]}
        initialData={rows}
      />

      {modalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-xs p-4">
          <div className="w-full max-w-md rounded-2xl border border-slate-800 bg-[#0c101c] p-6 shadow-2xl space-y-4 text-xs">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold text-white">Issue Customer Credit Note</h3>
              <button onClick={() => setModalOpen(false)} className="text-slate-400 hover:text-white"><X className="h-4 w-4" /></button>
            </div>
            <form onSubmit={handleCreate} className="space-y-3">
              <div>
                <label className="block font-semibold text-slate-400 mb-1">Customer *</label>
                <select required value={form.clientId} onChange={(e) => setForm({ ...form, clientId: e.target.value })} className="w-full rounded-lg border border-slate-700 bg-slate-900 px-3 py-2 text-white">
                  <option value="">Select Customer...</option>
                  {customers.map((c) => (<option key={c.id} value={c.id}>{c.name} ({c.code})</option>))}
                </select>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-semibold text-slate-400 mb-1">Amount (₹) *</label>
                  <input type="number" min={1} required value={form.amount} onChange={(e) => setForm({ ...form, amount: Math.max(1, Number(e.target.value)) })} className="w-full rounded-lg border border-slate-700 bg-slate-900 px-3 py-2 text-white font-mono" />
                </div>
                <div>
                  <label className="block font-semibold text-slate-400 mb-1">Date</label>
                  <input type="date" value={form.date} onChange={(e) => setForm({ ...form, date: e.target.value })} className="w-full rounded-lg border border-slate-700 bg-slate-900 px-3 py-2 text-white" />
                </div>
              </div>
              <div>
                <label className="block font-semibold text-slate-400 mb-1">Reason</label>
                <input type="text" value={form.reason} onChange={(e) => setForm({ ...form, reason: e.target.value })} placeholder="Discount / return adjustment" className="w-full rounded-lg border border-slate-700 bg-slate-900 px-3 py-2 text-white" />
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button type="button" onClick={() => setModalOpen(false)} className="px-3 py-1.5 text-slate-400">Cancel</button>
                <button type="submit" disabled={saving} className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-4 py-1.5 font-semibold text-white">
                  {saving ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Save className="h-3.5 w-3.5" />} Issue Credit Note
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
              <h3 className="text-sm font-bold text-white font-mono">{viewing.id}</h3>
              <button onClick={() => setViewing(null)} className="text-slate-400 hover:text-white"><X className="h-4 w-4" /></button>
            </div>
            <div><span className="text-slate-400">Customer:</span> {viewing.customer}</div>
            <div><span className="text-slate-400">Amount:</span> <span className="font-mono font-bold">{viewing.amount}</span></div>
            <div><span className="text-slate-400">Reason:</span> {viewing.reason}</div>
          </div>
        </div>
      )}
    </>
  );
}
