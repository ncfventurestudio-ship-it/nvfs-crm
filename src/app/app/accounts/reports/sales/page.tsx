"use client";

import React, { useState, useEffect } from "react";
import { AccountsEntityPage } from "@/modules/accounts/components/accounts-entity-page";
import { X } from "lucide-react";

export default function SalesReportPage() {
  const [rows, setRows] = useState<any[]>([]);
  const [viewing, setViewing] = useState<any | null>(null);
  const [summary, setSummary] = useState({ totalBilled: 0, realization: "0%", clientCount: 0, topCustomer: "—" });

  const fmt = (n: number) => `₹${Math.round(n || 0).toLocaleString("en-IN")}`;

  const fetchSalesReport = async () => {
    try {
      const [custRes, invRes] = await Promise.all([
        fetch("/api/accounts/customers"),
        fetch("/api/accounts/invoices"),
      ]);
      const custJson = await custRes.json();
      const invJson = await invRes.json();
      const customers: any[] = custJson.success ? custJson.data || [] : [];
      const invoices: any[] = invJson.success ? invJson.data || [] : [];

      const byClient = new Map<
        string,
        { name: string; count: number; gross: number; tax: number; net: number; paid: number }
      >();

      for (const c of customers) {
        byClient.set(c.id, { name: c.name, count: 0, gross: 0, tax: 0, net: 0, paid: 0 });
      }

      for (const inv of invoices) {
        if (inv.status === "CANCELLED") continue;
        const cid = inv.clientId || "unknown";
        const entry = byClient.get(cid) || {
          name: inv.client?.name || "Customer",
          count: 0,
          gross: 0,
          tax: 0,
          net: 0,
          paid: 0,
        };
        entry.count += 1;
        entry.gross += inv.subtotal || 0;
        entry.tax += inv.taxAmount || 0;
        entry.net += inv.total || 0;
        entry.paid += inv.paidAmount || 0;
        byClient.set(cid, entry);
      }

      const active = Array.from(byClient.entries())
        .filter(([, v]) => v.count > 0)
        .sort((a, b) => b[1].net - a[1].net);

      let totalBilled = 0;
      let totalPaid = 0;
      const mapped = active.map(([id, v]) => {
        totalBilled += v.net;
        totalPaid += v.paid;
        const rate = v.net > 0 ? Math.round((v.paid / v.net) * 100) : 0;
        return {
          id,
          customer: v.name,
          invoicesCount: String(v.count),
          grossSales: fmt(v.gross),
          taxes: fmt(v.tax),
          netSales: fmt(v.net),
          collected: fmt(v.paid),
          collectionRate: `${rate}%`,
          status: "ACTIVE",
        };
      });

      const overallRealization = totalBilled > 0 ? `${Math.round((totalPaid / totalBilled) * 100)}%` : "0%";
      setRows(mapped);
      setSummary({
        totalBilled,
        realization: overallRealization,
        clientCount: mapped.length,
        topCustomer: mapped[0]?.customer || "No billed customers yet",
      });
    } catch (err) {
      console.error(err);
    }
  };

  useEffect(() => {
    fetchSalesReport();
  }, []);

  return (
    <>
      <AccountsEntityPage
        title="Sales By Customer Report"
        section="Reports"
        description="Live analysis of sales revenue, GST collections, and payment realization ratios per customer."
        newButtonText="Refresh Report"
        onNewClick={fetchSalesReport}
        onViewClick={(row) => setViewing(row)}
        kpis={[
          { label: "Total Billed Sales", value: fmt(summary.totalBilled), isPositive: true },
          { label: "Average Realization", value: summary.realization, isPositive: true },
          { label: "Customers Billed", value: `${summary.clientCount} Clients`, sub: "Active accounts" },
          { label: "Top Customer", value: summary.topCustomer, sub: "By billed volume" },
        ]}
        columns={[
          { key: "customer", label: "Customer Name" },
          { key: "invoicesCount", label: "Invoices", align: "center" },
          { key: "grossSales", label: "Taxable Sales", align: "right" },
          { key: "taxes", label: "GST / Taxes", align: "right" },
          { key: "netSales", label: "Net Invoiced", align: "right" },
          { key: "collected", label: "Collected", align: "right" },
          { key: "collectionRate", label: "Collection %", align: "right" },
        ]}
        initialData={rows}
      />

      {viewing && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-xs p-4">
          <div className="w-full max-w-sm rounded-2xl border border-slate-800 bg-[#0c101c] p-5 shadow-2xl space-y-2 text-xs">
            <div className="flex items-center justify-between border-b border-slate-800 pb-2">
              <h3 className="text-sm font-bold text-white">{viewing.customer}</h3>
              <button onClick={() => setViewing(null)} className="text-slate-400 hover:text-white"><X className="h-4 w-4" /></button>
            </div>
            <div><span className="text-slate-400">Invoices:</span> {viewing.invoicesCount}</div>
            <div><span className="text-slate-400">Taxable Sales:</span> <span className="font-mono">{viewing.grossSales}</span></div>
            <div><span className="text-slate-400">Net Invoiced:</span> <span className="font-mono font-bold">{viewing.netSales}</span></div>
            <div><span className="text-slate-400">Collection Rate:</span> <span className="font-mono text-emerald-400">{viewing.collectionRate}</span></div>
          </div>
        </div>
      )}
    </>
  );
}
