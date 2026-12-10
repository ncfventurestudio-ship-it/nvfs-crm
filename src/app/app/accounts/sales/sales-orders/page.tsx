"use client";

import React, { useState, useEffect } from "react";
import { AccountsEntityPage } from "@/modules/accounts/components/accounts-entity-page";
import { X, Save, Loader2 } from "lucide-react";

export default function SalesOrdersPage() {
  const [orders, setOrders] = useState<any[]>([]);
  const [customers, setCustomers] = useState<any[]>([]);
  const [modalOpen, setModalOpen] = useState(false);
  const [viewing, setViewing] = useState<any | null>(null);
  const [saving, setSaving] = useState(false);
  const [form, setForm] = useState({
    clientId: "",
    date: new Date().toISOString().split("T")[0],
    deliveryDate: new Date(Date.now() + 14 * 86400000).toISOString().split("T")[0],
    description: "Confirmed Sales Order Item",
    quantity: 1,
    unitPrice: 25000,
    taxRate: 18,
  });

  const fmt = (n: number) => `₹${Math.round(n || 0).toLocaleString("en-IN")}`;

  const fetchData = async () => {
    try {
      const [oRes, cRes] = await Promise.all([fetch("/api/accounts/sales-orders"), fetch("/api/accounts/customers")]);
      const oJson = await oRes.json();
      const cJson = await cRes.json();
      if (oJson.success) setOrders(oJson.data || []);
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
      const res = await fetch("/api/accounts/sales-orders", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          clientId: form.clientId,
          date: form.date,
          deliveryDate: form.deliveryDate,
          items: [{ description: form.description, quantity: form.quantity, unitPrice: form.unitPrice, taxRate: form.taxRate }],
        }),
      });
      if (res.ok) {
        setModalOpen(false);
        fetchData();
      }
    } finally {
      setSaving(false);
    }
  };

  const rows = orders.map((o) => ({
    id: o.orderNumber,
    customer: o.client?.name || "Customer",
    date: new Date(o.date).toISOString().split("T")[0],
    deliveryDate: o.deliveryDate ? new Date(o.deliveryDate).toISOString().split("T")[0] : "—",
    amountNum: o.total || 0,
    amount: fmt(o.total || 0),
    status: o.status,
  }));

  const totalBooked = rows.reduce((s, r) => s + r.amountNum, 0);
  const confirmed = rows.filter((r) => r.status === "CONFIRMED").reduce((s, r) => s + r.amountNum, 0);
  const invoiced = rows.filter((r) => r.status === "INVOICED").reduce((s, r) => s + r.amountNum, 0);

  return (
    <>
      <AccountsEntityPage
        title="Sales Orders"
        section="Sales"
        description="Confirmed customer orders awaiting fulfillment and final sales invoicing."
        newButtonText="New Sales Order"
        onNewClick={() => setModalOpen(true)}
        onViewClick={(row) => setViewing(row)}
        kpis={[
          { label: "Total Booked", value: fmt(totalBooked), sub: `${rows.length} orders` },
          { label: "Confirmed / To Be Invoiced", value: fmt(confirmed), sub: "Ready for billing" },
          { label: "Invoiced", value: fmt(invoiced), isPositive: true },
          { label: "Order Count", value: String(rows.length), isPositive: true },
        ]}
        columns={[
          { key: "id", label: "SO Number" },
          { key: "customer", label: "Customer" },
          { key: "date", label: "Order Date" },
          { key: "deliveryDate", label: "Expected Delivery" },
          { key: "amount", label: "Amount", align: "right" },
          { key: "status", label: "Order Status" },
        ]}
        initialData={rows}
      />

      {modalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-xs p-4">
          <div className="w-full max-w-md rounded-2xl border border-slate-800 bg-[#0c101c] p-6 shadow-2xl space-y-4 text-xs">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold text-white">New Sales Order</h3>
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
              <div>
                <label className="block font-semibold text-slate-400 mb-1">Description *</label>
                <input type="text" required value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} className="w-full rounded-lg border border-slate-700 bg-slate-900 px-3 py-2 text-white" />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-semibold text-slate-400 mb-1">Unit Price (₹)</label>
                  <input type="number" min={0} value={form.unitPrice} onChange={(e) => setForm({ ...form, unitPrice: Math.max(0, Number(e.target.value)) })} className="w-full rounded-lg border border-slate-700 bg-slate-900 px-3 py-2 text-white font-mono" />
                </div>
                <div>
                  <label className="block font-semibold text-slate-400 mb-1">Delivery Date</label>
                  <input type="date" value={form.deliveryDate} onChange={(e) => setForm({ ...form, deliveryDate: e.target.value })} className="w-full rounded-lg border border-slate-700 bg-slate-900 px-3 py-2 text-white" />
                </div>
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button type="button" onClick={() => setModalOpen(false)} className="px-3 py-1.5 text-slate-400">Cancel</button>
                <button type="submit" disabled={saving} className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-4 py-1.5 font-semibold text-white">
                  {saving ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Save className="h-3.5 w-3.5" />} Create Order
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
            <div><span className="text-slate-400">Status:</span> {viewing.status}</div>
          </div>
        </div>
      )}
    </>
  );
}
