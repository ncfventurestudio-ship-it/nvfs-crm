"use client";

import React, { useState, useEffect } from "react";
import { AccountsEntityPage } from "@/modules/accounts/components/accounts-entity-page";
import { X, Save, Loader2 } from "lucide-react";

export default function EstimatesPage() {
  const [estimates, setEstimates] = useState<any[]>([]);
  const [customers, setCustomers] = useState<any[]>([]);
  const [modalOpen, setModalOpen] = useState(false);
  const [viewing, setViewing] = useState<any | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [form, setForm] = useState({
    clientId: "",
    date: new Date().toISOString().split("T")[0],
    expiryDate: new Date(Date.now() + 30 * 86400000).toISOString().split("T")[0],
    description: "Enterprise Consulting Proposal",
    quantity: 1,
    unitPrice: 50000,
    taxRate: 18,
    notes: "",
  });

  const fmt = (n: number) => `₹${Math.round(n || 0).toLocaleString("en-IN")}`;

  const fetchData = async () => {
    try {
      const [estRes, custRes] = await Promise.all([
        fetch("/api/accounts/estimates"),
        fetch("/api/accounts/customers"),
      ]);
      const estJson = await estRes.json();
      const custJson = await custRes.json();
      if (estJson.success) setEstimates(estJson.data || []);
      if (custJson.success) setCustomers(custJson.data || []);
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
    setError(null);
    try {
      const res = await fetch("/api/accounts/estimates", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          clientId: form.clientId,
          date: form.date,
          expiryDate: form.expiryDate,
          notes: form.notes,
          items: [{ description: form.description, quantity: form.quantity, unitPrice: form.unitPrice, taxRate: form.taxRate }],
        }),
      });
      const json = await res.json();
      if (!res.ok || !json.success) throw new Error(json.error?.message || "Failed to create estimate");
      setModalOpen(false);
      fetchData();
    } catch (err: any) {
      setError(err.message);
    } finally {
      setSaving(false);
    }
  };

  const handleStatusChange = async (id: string, status: string) => {
    await fetch(`/api/accounts/estimates/${id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ status }),
    });
    setViewing(null);
    fetchData();
  };

  const rows = estimates.map((e) => ({
    id: e.estimateNumber,
    rawId: e.id,
    customer: e.client?.name || "Customer",
    date: new Date(e.date).toISOString().split("T")[0],
    expiryDate: new Date(e.expiryDate).toISOString().split("T")[0],
    amountNum: e.total || 0,
    amount: fmt(e.total || 0),
    status: e.status,
    notes: e.notes,
  }));

  const totalEst = rows.reduce((s, r) => s + r.amountNum, 0);
  const acceptedEst = rows.filter((r) => r.status === "ACCEPTED").reduce((s, r) => s + r.amountNum, 0);
  const pendingEst = rows.filter((r) => r.status === "SENT").reduce((s, r) => s + r.amountNum, 0);
  const draftEst = rows.filter((r) => r.status === "DRAFT").reduce((s, r) => s + r.amountNum, 0);

  return (
    <>
      <AccountsEntityPage
        title="Estimates / Quotations"
        section="Sales"
        description="Create and track commercial proposals and quotes before issuing sales orders."
        newButtonText="New Estimate"
        onNewClick={() => setModalOpen(true)}
        onViewClick={(row) => setViewing(row)}
        kpis={[
          { label: "Total Estimates", value: fmt(totalEst), sub: `${rows.length} quotations issued` },
          { label: "Accepted", value: fmt(acceptedEst), isPositive: true },
          { label: "Pending Approval", value: fmt(pendingEst), sub: "Awaiting customer signoff" },
          { label: "Drafts", value: fmt(draftEst), sub: "Unsent" },
        ]}
        columns={[
          { key: "id", label: "Estimate #" },
          { key: "customer", label: "Customer" },
          { key: "date", label: "Date" },
          { key: "expiryDate", label: "Expiry Date" },
          { key: "amount", label: "Amount", align: "right" },
          { key: "status", label: "Status" },
        ]}
        initialData={rows}
      />

      {modalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-xs p-4">
          <div className="w-full max-w-lg rounded-2xl border border-slate-800 bg-[#0c101c] p-6 shadow-2xl space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold text-white">Create Customer Estimate</h3>
              <button onClick={() => setModalOpen(false)} className="text-slate-400 hover:text-white"><X className="h-4 w-4" /></button>
            </div>
            {error && <div className="p-2.5 rounded-lg bg-rose-500/10 border border-rose-500/30 text-xs text-rose-400">{error}</div>}
            <form onSubmit={handleCreate} className="space-y-3 text-xs">
              <div>
                <label className="block font-semibold text-slate-400 mb-1">Customer *</label>
                <select
                  required
                  value={form.clientId}
                  onChange={(e) => setForm({ ...form, clientId: e.target.value })}
                  className="w-full rounded-lg border border-slate-700 bg-slate-900 px-3 py-2 text-white"
                >
                  <option value="">Select Customer...</option>
                  {customers.map((c) => (
                    <option key={c.id} value={c.id}>{c.name} ({c.code})</option>
                  ))}
                </select>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-semibold text-slate-400 mb-1">Estimate Date</label>
                  <input type="date" value={form.date} onChange={(e) => setForm({ ...form, date: e.target.value })} className="w-full rounded-lg border border-slate-700 bg-slate-900 px-3 py-2 text-white" />
                </div>
                <div>
                  <label className="block font-semibold text-slate-400 mb-1">Expiry Date</label>
                  <input type="date" value={form.expiryDate} onChange={(e) => setForm({ ...form, expiryDate: e.target.value })} className="w-full rounded-lg border border-slate-700 bg-slate-900 px-3 py-2 text-white" />
                </div>
              </div>
              <div>
                <label className="block font-semibold text-slate-400 mb-1">Item Description *</label>
                <input type="text" required value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} className="w-full rounded-lg border border-slate-700 bg-slate-900 px-3 py-2 text-white" />
              </div>
              <div className="grid grid-cols-3 gap-3">
                <div>
                  <label className="block font-semibold text-slate-400 mb-1">Qty</label>
                  <input type="number" min={1} value={form.quantity} onChange={(e) => setForm({ ...form, quantity: Math.max(1, Number(e.target.value)) })} className="w-full rounded-lg border border-slate-700 bg-slate-900 px-3 py-2 text-white font-mono" />
                </div>
                <div>
                  <label className="block font-semibold text-slate-400 mb-1">Unit Price (₹)</label>
                  <input type="number" min={0} value={form.unitPrice} onChange={(e) => setForm({ ...form, unitPrice: Math.max(0, Number(e.target.value)) })} className="w-full rounded-lg border border-slate-700 bg-slate-900 px-3 py-2 text-white font-mono" />
                </div>
                <div>
                  <label className="block font-semibold text-slate-400 mb-1">GST %</label>
                  <select value={form.taxRate} onChange={(e) => setForm({ ...form, taxRate: Number(e.target.value) })} className="w-full rounded-lg border border-slate-700 bg-slate-900 px-3 py-2 text-white">
                    <option value={18}>18%</option>
                    <option value={12}>12%</option>
                    <option value={5}>5%</option>
                    <option value={0}>0%</option>
                  </select>
                </div>
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button type="button" onClick={() => setModalOpen(false)} className="px-3 py-1.5 text-slate-400">Cancel</button>
                <button type="submit" disabled={saving} className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-4 py-1.5 font-semibold text-white">
                  {saving ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Save className="h-3.5 w-3.5" />}
                  Create Estimate
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {viewing && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-xs p-4">
          <div className="w-full max-w-md rounded-2xl border border-slate-800 bg-[#0c101c] p-6 shadow-2xl space-y-4 text-xs">
            <div className="flex items-center justify-between border-b border-slate-800 pb-2">
              <h3 className="text-sm font-bold text-white font-mono">{viewing.id}</h3>
              <button onClick={() => setViewing(null)} className="text-slate-400 hover:text-white"><X className="h-4 w-4" /></button>
            </div>
            <div><span className="text-slate-400">Customer:</span> {viewing.customer}</div>
            <div><span className="text-slate-400">Amount:</span> <span className="font-mono font-bold">{viewing.amount}</span></div>
            <div><span className="text-slate-400">Status:</span> <span className="font-semibold">{viewing.status}</span></div>
            <div className="flex justify-end gap-2 pt-2">
              <button onClick={() => handleStatusChange(viewing.rawId, "ACCEPTED")} className="rounded bg-emerald-600 px-3 py-1.5 font-semibold text-white">Mark Accepted</button>
              <button onClick={() => handleStatusChange(viewing.rawId, "DECLINED")} className="rounded bg-rose-600/20 text-rose-400 px-3 py-1.5 font-semibold">Decline</button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
