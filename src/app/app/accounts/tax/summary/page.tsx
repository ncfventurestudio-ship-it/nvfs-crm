"use client";

import React, { useState, useEffect } from "react";
import { AccountsEntityPage } from "@/modules/accounts/components/accounts-entity-page";
import { X } from "lucide-react";

export default function EInvoicingSummaryPage() {
  const [rows, setRows] = useState<any[]>([]);
  const [viewing, setViewing] = useState<any | null>(null);

  const fmt = (n: number) => `₹${Math.round(n || 0).toLocaleString("en-IN")}`;

  const fetchEInvoices = async () => {
    try {
      const res = await fetch("/api/accounts/invoices");
      const json = await res.json();
      if (!json.success) return;
      const list: any[] = json.data || [];
      setRows(
        list.map((inv) => ({
          id: inv.invoiceNumber,
          date: new Date(inv.invoiceDate).toISOString().split("T")[0],
          customer: inv.client?.name || "Customer",
          taxable: fmt(inv.subtotal || 0),
          gst: fmt(inv.taxAmount || 0),
          total: fmt(inv.total || 0),
          irnStatus: inv.status === "CANCELLED" ? "CANCELLED" : inv.taxAmount > 0 ? "IRN_ELIGIBLE" : "EXEMPT",
          status: inv.status,
        }))
      );
    } catch (err) {
      console.error(err);
    }
  };

  useEffect(() => {
    fetchEInvoices();
  }, []);

  const eligibleCount = rows.filter((r) => r.irnStatus === "IRN_ELIGIBLE").length;

  return (
    <>
      <AccountsEntityPage
        title="e-Invoicing & IRN Compliance"
        section="Filing & Compliance"
        description="Monitor GST e-Invoice (IRP/IRN) eligibility and tax compliance across issued customer invoices."
        newButtonText="Refresh e-Invoice Status"
        onNewClick={fetchEInvoices}
        onViewClick={(row) => setViewing(row)}
        kpis={[
          { label: "Issued Invoices", value: String(rows.length), sub: "Current ledger" },
          { label: "Taxable / IRN Eligible", value: String(eligibleCount), isPositive: true },
          { label: "Cancelled IRNs", value: String(rows.filter((r) => r.status === "CANCELLED").length), sub: "Voided" },
          { label: "Portal Sync", value: "Live Ledger", isPositive: true },
        ]}
        columns={[
          { key: "id", label: "Invoice #" },
          { key: "date", label: "Date" },
          { key: "customer", label: "Customer" },
          { key: "taxable", label: "Taxable Value", align: "right" },
          { key: "gst", label: "GST", align: "right" },
          { key: "total", label: "Total", align: "right" },
          { key: "irnStatus", label: "e-Invoice Readiness" },
          { key: "status", label: "Invoice Status" },
        ]}
        initialData={rows}
      />

      {viewing && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-xs p-4">
          <div className="w-full max-w-sm rounded-2xl border border-slate-800 bg-[#0c101c] p-5 shadow-2xl space-y-2 text-xs">
            <div className="flex items-center justify-between border-b border-slate-800 pb-2">
              <h3 className="text-sm font-bold text-white font-mono">e-Invoice {viewing.id}</h3>
              <button onClick={() => setViewing(null)} className="text-slate-400 hover:text-white"><X className="h-4 w-4" /></button>
            </div>
            <div><span className="text-slate-400">Customer:</span> {viewing.customer}</div>
            <div><span className="text-slate-400">Taxable:</span> <span className="font-mono">{viewing.taxable}</span></div>
            <div><span className="text-slate-400">GST:</span> <span className="font-mono">{viewing.gst}</span></div>
            <div><span className="text-slate-400">Total:</span> <span className="font-mono font-bold">{viewing.total}</span></div>
          </div>
        </div>
      )}
    </>
  );
}
