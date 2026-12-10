"use client";

import React, { useState, useEffect } from "react";
import {
  Receipt,
  Plus,
  Search,
  Filter,
  CreditCard,
  Loader2,
  Clock,
  CheckCircle2,
  AlertCircle,
  Eye,
  Trash2,
  Printer,
  X,
} from "lucide-react";
import { AccountsQuickCreateModal } from "@/modules/accounts/components/accounts-quick-create-modal";
import { cn } from "@/lib/utils";

export default function AccountsBillsPage() {
  const [bills, setBills] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [statusFilter, setStatusFilter] = useState("ALL");
  const [searchQuery, setSearchQuery] = useState("");
  const [quickCreateOpen, setQuickCreateOpen] = useState(false);
  const [selectedBillForPayment, setSelectedBillForPayment] = useState<any | null>(null);
  const [viewingBill, setViewingBill] = useState<any | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  const handleDeleteBill = async (b: any) => {
    if (!confirm(`Delete vendor bill ${b.invoiceNumber} and reverse its GL posting?`)) return;
    setActionError(null);
    const res = await fetch(`/api/accounts/bills/${b.id}`, { method: "DELETE" });
    const json = await res.json();
    if (!res.ok || !json.success) {
      setActionError(json.error?.message || "Failed to delete bill");
      return;
    }
    fetchBills();
  };

  const fetchBills = async () => {
    setLoading(true);
    try {
      const url = statusFilter === "ALL" ? "/api/accounts/bills" : `/api/accounts/bills?status=${statusFilter}`;
      const res = await fetch(url);
      const json = await res.json();
      if (json.success) setBills(json.data || []);
    } catch (err) {
      console.error(err);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchBills();
    const onMutated = () => fetchBills();
    window.addEventListener("accounts-data-mutated", onMutated);
    return () => window.removeEventListener("accounts-data-mutated", onMutated);
  }, [statusFilter]);

  const filteredBills = bills.filter((b) => {
    if (!searchQuery) return true;
    const q = searchQuery.toLowerCase();
    return (
      b.invoiceNumber.toLowerCase().includes(q) ||
      b.vendor?.displayName?.toLowerCase().includes(q) ||
      b.vendor?.vendorCode?.toLowerCase().includes(q)
    );
  });

  const formatCurrency = (val: number) => `₹${Math.round(val || 0).toLocaleString("en-IN")}`;

  return (
    <div className="space-y-6">
      {/* Page Header */}
      <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2">
            <div className="flex h-7 w-7 items-center justify-center rounded-lg bg-amber-500/10 text-amber-500">
              <Receipt className="h-4 w-4" />
            </div>
            <h1 className="text-xl font-bold tracking-tight text-slate-900 dark:text-white">
              Vendor Bills
            </h1>
          </div>
          <p className="text-xs text-slate-400 mt-1">
            Track procurement bills, vendor payables, due dates, input tax credits, and disbursements.
          </p>
        </div>
        <button
          onClick={() => setQuickCreateOpen(true)}
          className="flex items-center gap-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 px-4 py-2 text-xs font-bold text-white shadow-md shadow-emerald-950/40 transition-colors"
        >
          <Plus className="h-4 w-4" />
          <span>New Bill</span>
        </button>
      </div>

      {actionError && (
        <div className="p-3 rounded-lg bg-rose-500/10 border border-rose-500/30 text-xs text-rose-400">
          {actionError}
        </div>
      )}

      {/* Filter & Search Bar */}
      <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-3 p-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0c101c]">
        <div className="relative flex-1 max-w-sm">
          <Search className="absolute left-3 top-2.5 h-3.5 w-3.5 text-slate-400" />
          <input
            type="text"
            placeholder="Search bill # or vendor..."
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            className="w-full pl-9 pr-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900 text-xs text-slate-900 dark:text-white outline-none"
          />
        </div>

        <div className="flex items-center gap-1 overflow-x-auto pb-1 sm:pb-0">
          {["ALL", "APPROVED", "PAID", "OVERDUE", "DRAFT"].map((st) => (
            <button
              key={st}
              onClick={() => setStatusFilter(st)}
              className={cn(
                "px-2.5 py-1 rounded-md text-xs font-semibold whitespace-nowrap transition-colors",
                statusFilter === st
                  ? "bg-amber-600 text-white"
                  : "text-slate-500 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800"
              )}
            >
              {st.replace(/_/g, " ")}
            </button>
          ))}
        </div>
      </div>

      {/* Bills Table */}
      <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0c101c] overflow-hidden shadow-xs">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-50 dark:bg-slate-900/60 text-slate-400 uppercase text-[10px] font-semibold border-b border-slate-200 dark:border-slate-800">
              <tr>
                <th className="py-3 px-4">Bill #</th>
                <th className="py-3 px-3">Vendor</th>
                <th className="py-3 px-3">Date</th>
                <th className="py-3 px-3">Due Date</th>
                <th className="py-3 px-3 text-right">Total</th>
                <th className="py-3 px-3 text-right">Paid</th>
                <th className="py-3 px-3 text-right">Balance</th>
                <th className="py-3 px-3 text-center">Status</th>
                <th className="py-3 px-4 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800/60">
              {loading ? (
                <tr>
                  <td colSpan={9} className="py-12 text-center text-slate-400">
                    <Loader2 className="h-6 w-6 animate-spin mx-auto text-amber-500 mb-2" />
                    <span>Loading vendor bills...</span>
                  </td>
                </tr>
              ) : filteredBills.length === 0 ? (
                <tr>
                  <td colSpan={9} className="py-12 text-center text-slate-400">
                    No vendor bills found. Click &quot;New Bill&quot; to record your first vendor purchase.
                  </td>
                </tr>
              ) : (
                filteredBills.map((b) => (
                  <tr key={b.id} className="hover:bg-slate-50 dark:hover:bg-slate-900/40">
                    <td className="py-3 px-4 font-mono font-bold text-slate-900 dark:text-white">
                      {b.invoiceNumber}
                    </td>
                    <td className="py-3 px-3">
                      <div className="font-semibold text-slate-900 dark:text-white">
                        {b.vendor?.displayName || "Vendor"}
                      </div>
                      <div className="text-[10px] text-slate-400">{b.vendor?.vendorCode}</div>
                    </td>
                    <td className="py-3 px-3 text-slate-400 font-mono">
                      {new Date(b.invoiceDate).toLocaleDateString("en-IN")}
                    </td>
                    <td className="py-3 px-3 text-slate-400 font-mono">
                      {new Date(b.dueDate).toLocaleDateString("en-IN")}
                    </td>
                    <td className="py-3 px-3 text-right font-bold text-slate-900 dark:text-white font-mono">
                      {formatCurrency(b.total)}
                    </td>
                    <td className="py-3 px-3 text-right text-emerald-500 font-mono font-medium">
                      {formatCurrency(b.paidAmount)}
                    </td>
                    <td className="py-3 px-3 text-right font-bold text-slate-900 dark:text-white font-mono">
                      {formatCurrency(b.balance)}
                    </td>
                    <td className="py-3 px-3 text-center">
                      <span
                        className={cn(
                          "inline-block px-2 py-0.5 rounded text-[10px] font-semibold uppercase",
                          b.status === "PAID"
                            ? "bg-emerald-500/10 text-emerald-400 border border-emerald-500/20"
                            : b.status === "OVERDUE"
                            ? "bg-red-500/10 text-red-400 border border-red-500/20"
                            : "bg-amber-500/10 text-amber-400 border border-amber-500/20"
                        )}
                      >
                        {b.status}
                      </span>
                    </td>
                    <td className="py-3 px-4 text-right">
                      <div className="inline-flex items-center justify-end gap-1.5">
                        <button
                          onClick={() => setViewingBill(b)}
                          className="p-1.5 rounded text-slate-400 hover:text-blue-400 hover:bg-blue-500/10 transition-colors"
                          title="View & Print Bill"
                        >
                          <Eye className="h-3.5 w-3.5" />
                        </button>
                        {b.balance > 0 ? (
                          <button
                            onClick={() => {
                              setSelectedBillForPayment(b);
                              setQuickCreateOpen(true);
                            }}
                            className="px-2.5 py-1 rounded bg-amber-500/10 hover:bg-amber-500/20 text-amber-500 text-xs font-semibold transition-colors"
                          >
                            Disburse
                          </button>
                        ) : (
                          <span className="text-[11px] text-slate-400 font-medium px-1">Settled</span>
                        )}
                        {b.paidAmount === 0 && (
                          <button
                            onClick={() => handleDeleteBill(b)}
                            className="p-1.5 rounded text-slate-400 hover:text-rose-400 hover:bg-rose-500/10 transition-colors"
                            title="Delete Unpaid Bill"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {viewingBill && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-xs p-4">
          <div className="w-full max-w-2xl rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0c101c] p-6 shadow-2xl space-y-4">
            <div className="flex items-center justify-between border-b border-slate-200 dark:border-slate-800 pb-3">
              <div>
                <h3 className="text-base font-bold text-slate-900 dark:text-white font-mono">
                  {viewingBill.invoiceNumber}
                </h3>
                <p className="text-xs text-slate-400">
                  Vendor: {viewingBill.vendor?.displayName || "Vendor"} • Status: {viewingBill.status}
                </p>
              </div>
              <div className="flex items-center gap-2">
                <button
                  onClick={() => window.print()}
                  className="inline-flex items-center gap-1 rounded-lg border border-slate-700 bg-slate-800 px-3 py-1.5 text-xs font-semibold text-white hover:bg-slate-700"
                >
                  <Printer className="h-3.5 w-3.5" /> Print / PDF
                </button>
                <button onClick={() => setViewingBill(null)} className="text-slate-400 hover:text-white">
                  <X className="h-4 w-4" />
                </button>
              </div>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-xs text-left">
                <thead className="border-b border-slate-800 text-slate-400 uppercase text-[10px]">
                  <tr>
                    <th className="py-2">Description</th>
                    <th className="py-2 text-right">Qty</th>
                    <th className="py-2 text-right">Rate</th>
                    <th className="py-2 text-right">GST %</th>
                    <th className="py-2 text-right">Amount</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/60">
                  {(viewingBill.items || []).map((it: any) => (
                    <tr key={it.id}>
                      <td className="py-2">{it.description}</td>
                      <td className="py-2 text-right font-mono">{it.quantity}</td>
                      <td className="py-2 text-right font-mono">{formatCurrency(it.unitPrice)}</td>
                      <td className="py-2 text-right font-mono">{it.taxRate}%</td>
                      <td className="py-2 text-right font-mono font-semibold">{formatCurrency(it.amount)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="flex justify-end border-t border-slate-800 pt-3 text-xs">
              <div className="w-60 space-y-1">
                <div className="flex justify-between"><span className="text-slate-400">Subtotal:</span><span className="font-mono">{formatCurrency(viewingBill.subtotal)}</span></div>
                <div className="flex justify-between"><span className="text-slate-400">Input GST:</span><span className="font-mono">{formatCurrency(viewingBill.taxAmount)}</span></div>
                <div className="flex justify-between font-bold"><span>Total:</span><span className="font-mono">{formatCurrency(viewingBill.total)}</span></div>
                <div className="flex justify-between text-emerald-400"><span>Paid:</span><span className="font-mono">{formatCurrency(viewingBill.paidAmount)}</span></div>
                <div className="flex justify-between font-bold text-amber-400"><span>Balance Due:</span><span className="font-mono">{formatCurrency(viewingBill.balance)}</span></div>
              </div>
            </div>
          </div>
        </div>
      )}

      <AccountsQuickCreateModal
        open={quickCreateOpen}
        type={selectedBillForPayment ? "PAYMENT" : "BILL"}
        defaultInvoiceId={selectedBillForPayment?.id}
        onClose={() => {
          setQuickCreateOpen(false);
          setSelectedBillForPayment(null);
        }}
        onSuccess={fetchBills}
      />
    </div>
  );
}
