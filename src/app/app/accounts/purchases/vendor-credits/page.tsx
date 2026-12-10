"use client";

import React, { useState, useEffect } from "react";
import { AccountsEntityPage } from "@/modules/accounts/components/accounts-entity-page";
import { X, Save, Loader2 } from "lucide-react";

export default function VendorCreditsPage() {
  const [credits, setCredits] = useState<any[]>([]);
  const [vendors, setVendors] = useState<any[]>([]);
  const [modalOpen, setModalOpen] = useState(false);
  const [viewing, setViewing] = useState<any | null>(null);
  const [saving, setSaving] = useState(false);
  const [form, setForm] = useState({ vendorId: "", date: new Date().toISOString().split("T")[0], amount: 1000, reason: "" });

  const fmt = (n: number) => `₹${Math.round(n || 0).toLocaleString("en-IN")}`;

  const fetchData = async () => {
    try {
      const [vcRes, vRes] = await Promise.all([fetch("/api/accounts/vendor-credits"), fetch("/api/accounts/vendors")]);
      const vcJson = await vcRes.json();
      const vJson = await vRes.json();
      if (vcJson.success) setCredits(vcJson.data || []);
      if (vJson.success) setVendors(vJson.data || []);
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
      const res = await fetch("/api/accounts/vendor-credits", {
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

  const rows = credits.map((c) => ({
    id: c.creditNumber,
    vendor: c.vendor?.displayName || "Vendor",
    date: new Date(c.date).toISOString().split("T")[0],
    amountNum: c.amount || 0,
    balanceNum: c.balance || 0,
    amount: fmt(c.amount || 0),
    balance: fmt(c.balance || 0),
    reason: c.reason || "—",
    status: c.status,
  }));

  const totalVC = rows.reduce((s, r) => s + r.amountNum, 0);
  const openVC = rows.reduce((s, r) => s + r.balanceNum, 0);

  return (
    <>
      <AccountsEntityPage
        title="Vendor Credits"
        section="Purchases"
        description="Track vendor credit memos, rebates, and return allowances to offset future bills."
        newButtonText="New Vendor Credit"
        onNewClick={() => setModalOpen(true)}
        onViewClick={(row) => setViewing(row)}
        kpis={[
          { label: "Total Vendor Credits", value: fmt(totalVC), sub: "Recorded credits" },
          { label: "Available to Offset", value: fmt(openVC), sub: "Open vendor credit" },
          { label: "Applied to Bills", value: fmt(Math.max(0, totalVC - openVC)), sub: "Settled" },
          { label: "Credits Count", value: String(rows.length), isPositive: true },
        ]}
        columns={[
          { key: "id", label: "Credit Memo #" },
          { key: "vendor", label: "Vendor" },
          { key: "date", label: "Date" },
          { key: "reason", label: "Reason / Memo" },
          { key: "amount", label: "Total Credit", align: "right" },
          { key: "balance", label: "Remaining Balance", align: "right" },
          { key: "status", label: "Status" },
        ]}
        initialData={rows}
      />

      {modalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-xs p-4">
          <div className="w-full max-w-md rounded-2xl border border-slate-800 bg-[#0c101c] p-6 shadow-2xl space-y-4 text-xs">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold text-white">New Vendor Credit</h3>
              <button onClick={() => setModalOpen(false)} className="text-slate-400 hover:text-white"><X className="h-4 w-4" /></button>
            </div>
            <form onSubmit={handleCreate} className="space-y-3">
              <div>
                <label className="block font-semibold text-slate-400 mb-1">Vendor *</label>
                <select required value={form.vendorId} onChange={(e) => setForm({ ...form, vendorId: e.target.value })} className="w-full rounded-lg border border-slate-700 bg-slate-900 px-3 py-2 text-white">
                  <option value="">Select Vendor...</option>
                  {vendors.map((v) => (<option key={v.id} value={v.id}>{v.displayName} ({v.vendorCode})</option>))}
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
                <input type="text" value={form.reason} onChange={(e) => setForm({ ...form, reason: e.target.value })} placeholder="Rebate / damaged goods credit" className="w-full rounded-lg border border-slate-700 bg-slate-900 px-3 py-2 text-white" />
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button type="button" onClick={() => setModalOpen(false)} className="px-3 py-1.5 text-slate-400">Cancel</button>
                <button type="submit" disabled={saving} className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-4 py-1.5 font-semibold text-white">
                  {saving ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Save className="h-3.5 w-3.5" />} Save Vendor Credit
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
            <div><span className="text-slate-400">Vendor:</span> {viewing.vendor}</div>
            <div><span className="text-slate-400">Amount:</span> <span className="font-mono font-bold">{viewing.amount}</span></div>
            <div><span className="text-slate-400">Reason:</span> {viewing.reason}</div>
          </div>
        </div>
      )}
    </>
  );
}
