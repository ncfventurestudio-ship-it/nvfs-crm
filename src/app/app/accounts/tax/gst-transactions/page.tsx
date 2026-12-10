"use client";

import React, { useState, useEffect } from "react";
import { AccountsEntityPage } from "@/modules/accounts/components/accounts-entity-page";
import { X } from "lucide-react";

export default function GSTTransactionsPage() {
  const [rows, setRows] = useState<any[]>([]);
  const [viewing, setViewing] = useState<any | null>(null);
  const [stats, setStats] = useState({ turnover: 0, outputGst: 0, inputItc: 0, net: 0 });

  const fmt = (n: number) => `₹${Math.round(n || 0).toLocaleString("en-IN")}`;

  const fetchGstTxns = async () => {
    try {
      const [invRes, billRes] = await Promise.all([
        fetch("/api/accounts/invoices"),
        fetch("/api/accounts/bills"),
      ]);
      const invJson = await invRes.json();
      const billJson = await billRes.json();
      const invoices: any[] = invJson.success ? invJson.data || [] : [];
      const bills: any[] = billJson.success ? billJson.data || [] : [];

      const txns: any[] = [];
      let turnover = 0;
      let outputGst = 0;
      let inputItc = 0;

      for (const inv of invoices) {
        if (inv.status === "CANCELLED") continue;
        const taxable = inv.subtotal || 0;
        const tax = inv.taxAmount || 0;
        turnover += taxable;
        outputGst += tax;
        txns.push({
          id: inv.id,
          date: new Date(inv.invoiceDate).toISOString().split("T")[0],
          docNo: inv.invoiceNumber,
          party: inv.client?.name || "Customer",
          gstin: inv.client?.taxId || "Unregistered",
          supplyType: "Outward Sales (GSTR-1)",
          taxable: fmt(taxable),
          cgst: fmt(tax / 2),
          sgst: fmt(tax / 2),
          igst: "₹0",
          totalTax: fmt(tax),
          status: inv.status,
        });
      }

      for (const bill of bills) {
        if (bill.status === "CANCELLED") continue;
        const taxable = bill.subtotal || 0;
        const tax = bill.taxAmount || 0;
        inputItc += tax;
        txns.push({
          id: bill.id,
          date: new Date(bill.invoiceDate).toISOString().split("T")[0],
          docNo: bill.invoiceNumber,
          party: bill.vendor?.displayName || "Vendor",
          gstin: bill.vendor?.taxId || "Unregistered",
          supplyType: "Inward ITC (GSTR-2)",
          taxable: fmt(taxable),
          cgst: fmt(tax / 2),
          sgst: fmt(tax / 2),
          igst: "₹0",
          totalTax: fmt(tax),
          status: bill.status,
        });
      }

      txns.sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime());
      setRows(txns);
      setStats({ turnover, outputGst, inputItc, net: Math.max(0, outputGst - inputItc) });
    } catch (err) {
      console.error(err);
    }
  };

  useEffect(() => {
    fetchGstTxns();
    const onMutated = () => fetchGstTxns();
    window.addEventListener("accounts-data-mutated", onMutated);
    return () => window.removeEventListener("accounts-data-mutated", onMutated);
  }, []);

  return (
    <>
      <AccountsEntityPage
        title="GST Transactions & e-Way Register"
        section="Tax / GST"
        description="Itemized CGST and SGST tax entries derived directly from live sales invoices and vendor bills."
        newButtonText="Recompute Taxes"
        onNewClick={fetchGstTxns}
        onViewClick={(row) => setViewing(row)}
        kpis={[
          { label: "Total Taxable Turnover", value: fmt(stats.turnover), sub: "Outward sales base" },
          { label: "Output GST (CGST + SGST)", value: fmt(stats.outputGst), sub: "Collected on sales" },
          { label: "Input Tax Credit (ITC)", value: fmt(stats.inputItc), isPositive: true },
          { label: "Net GST Payable", value: fmt(stats.net), sub: "Output - Input ITC" },
        ]}
        columns={[
          { key: "date", label: "Date" },
          { key: "docNo", label: "Doc #" },
          { key: "party", label: "Customer / Vendor" },
          { key: "gstin", label: "Party GSTIN" },
          { key: "supplyType", label: "Supply Type" },
          { key: "taxable", label: "Taxable Value", align: "right" },
          { key: "cgst", label: "CGST", align: "right" },
          { key: "sgst", label: "SGST", align: "right" },
          { key: "totalTax", label: "Total Tax", align: "right" },
          { key: "status", label: "Status" },
        ]}
        initialData={rows}
      />

      {viewing && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-xs p-4">
          <div className="w-full max-w-md rounded-2xl border border-slate-800 bg-[#0c101c] p-6 shadow-2xl space-y-2 text-xs">
            <div className="flex items-center justify-between border-b border-slate-800 pb-2">
              <h3 className="text-sm font-bold text-white font-mono">GST Entry — {viewing.docNo}</h3>
              <button onClick={() => setViewing(null)} className="text-slate-400 hover:text-white"><X className="h-4 w-4" /></button>
            </div>
            <div><span className="text-slate-400">Party:</span> {viewing.party}</div>
            <div><span className="text-slate-400">Supply Type:</span> {viewing.supplyType}</div>
            <div><span className="text-slate-400">Taxable Value:</span> <span className="font-mono">{viewing.taxable}</span></div>
            <div><span className="text-slate-400">Total GST:</span> <span className="font-mono font-bold text-emerald-400">{viewing.totalTax}</span></div>
          </div>
        </div>
      )}
    </>
  );
}
