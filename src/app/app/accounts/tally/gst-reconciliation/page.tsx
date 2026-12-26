"use client";

import React, { useState, useEffect, useCallback } from "react";
import { Loader2, Download, Scale, AlertTriangle, CheckCircle2 } from "lucide-react";
import { cn } from "@/lib/utils";
import { PageHeader } from "@/components/layout/page-header";
import { TallySubnav } from "@/modules/accounts/components/tally/tally-subnav";
import { formatInr, useAccountsCompanyScope } from "@/modules/accounts/components/tally/use-accounts-company-scope";

export default function TallyGstReconciliationPage() {
  const { companyId, companyName, querySuffix } = useAccountsCompanyScope();
  const [data, setData] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [tab, setTab] = useState<"SALES" | "PURCHASE" | "GST_MISMATCH" | "MISSING" | "LEDGERS">("SALES");
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch(`/api/accounts/tally/gst-reconciliation${querySuffix}`);
      const json = await res.json();
      if (!res.ok || !json.success) throw new Error(json.error?.message || "Failed to load reconciliation");
      setData(json.data);
    } catch (err: any) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }, [querySuffix]);

  useEffect(() => {
    load();
  }, [load, companyId]);

  const exportCsv = () => {
    if (!data) return;
    const rows =
      tab === "LEDGERS"
        ? [
            ["Ledger", "Group", "CRM Account", "CRM Balance", "Tally Balance", "Variance", "Status"],
            ...(data.ledgerReconciliation || []).map((l: any) => [
              l.ledgerName,
              l.parentGroup,
              l.mappedAccountName || "UNMAPPED",
              l.crmBalance ?? "",
              l.tallyBalance,
              l.difference ?? "",
              l.status,
            ]),
          ]
        : [
            ["Category", "Reference", "Party", "CRM Total", "Tally Total", "CRM Tax", "Tally Tax", "Variance", "Status"],
            ...(
              tab === "SALES"
                ? data.salesReconciliation
                : tab === "PURCHASE"
                ? data.purchaseReconciliation
                : tab === "GST_MISMATCH"
                ? data.gstMismatches
                : data.missingInvoices
            ).map((r: any) => [r.category, r.reference, r.partyName, r.crmAmount, r.tallyAmount, r.crmTax, r.tallyTax, r.difference, r.status]),
          ];
    const csv = rows.map((r: any[]) => r.map((v) => `"${String(v ?? "").replace(/"/g, '""')}"`).join(",")).join("\n");
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `tally-reconciliation-${tab.toLowerCase()}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const gst = data?.gstSummary;
  const rows =
    tab === "SALES"
      ? data?.salesReconciliation || []
      : tab === "PURCHASE"
      ? data?.purchaseReconciliation || []
      : tab === "GST_MISMATCH"
      ? data?.gstMismatches || []
      : data?.missingInvoices || [];

  return (
    <div className="space-y-5">
      <PageHeader
        title="GST & Accounting Reconciliation"
        description="Compare CRM Invoices/Bills/Ledgers against TallyPrime vouchers to detect GST mismatches, missing invoices, and balance variances."
        actions={
          <button
            onClick={exportCsv}
            disabled={!data}
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-700 bg-slate-900 hover:bg-slate-800 text-xs font-semibold text-slate-200"
          >
            <Download className="h-3.5 w-3.5" /> Export CSV
          </button>
        }
      />

      <TallySubnav companyName={companyName} />

      {error && <div className="rounded-xl border border-red-500/30 bg-red-500/10 p-3 text-xs text-red-400">{error}</div>}

      {/* GST Summary Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0c1220] p-4">
          <div className="text-[10px] font-semibold uppercase text-slate-400">GSTR-1 Output GST (CRM vs Tally)</div>
          <div className="mt-1 text-base font-bold font-mono text-blue-400">{formatInr(gst?.gstr1OutputTaxCrm)} / {formatInr(gst?.gstr1OutputTaxTally)}</div>
          <div className="text-[11px] text-slate-400 mt-0.5">Variance: {formatInr(gst?.outputGstVariance)}</div>
        </div>
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0c1220] p-4">
          <div className="text-[10px] font-semibold uppercase text-slate-400">GSTR-2B Input ITC (CRM vs Tally)</div>
          <div className="mt-1 text-base font-bold font-mono text-emerald-400">{formatInr(gst?.gstr2InputItcCrm)} / {formatInr(gst?.gstr2InputItcTally)}</div>
          <div className="text-[11px] text-slate-400 mt-0.5">Variance: {formatInr(gst?.inputItcVariance)}</div>
        </div>
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0c1220] p-4">
          <div className="text-[10px] font-semibold uppercase text-slate-400">Net GST Payable (GSTR-3B)</div>
          <div className="mt-1 text-base font-bold font-mono text-amber-400">{formatInr(gst?.netPayableCrm)}</div>
          <div className="text-[11px] text-slate-400 mt-0.5">Tally: {formatInr(gst?.netPayableTally)}</div>
        </div>
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0c1220] p-4">
          <div className="text-[10px] font-semibold uppercase text-slate-400">Exceptions Detected</div>
          <div className="mt-1 text-base font-bold font-mono text-red-400">
            {(data?.counts?.gstMismatches || 0) + (data?.counts?.missingInTally || 0) + (data?.counts?.missingInCrm || 0)}
          </div>
          <div className="text-[11px] text-slate-400 mt-0.5">{data?.counts?.ledgerVariances || 0} ledger variance(s)</div>
        </div>
      </div>

      <div className="flex flex-wrap gap-2">
        {[
          { key: "SALES", label: `Sales Recon (${data?.counts?.totalSalesCompared ?? 0})` },
          { key: "PURCHASE", label: `Purchase Recon (${data?.counts?.totalPurchasesCompared ?? 0})` },
          { key: "GST_MISMATCH", label: `GST Mismatches (${data?.counts?.gstMismatches ?? 0})` },
          { key: "MISSING", label: `Missing Invoices (${(data?.counts?.missingInTally ?? 0) + (data?.counts?.missingInCrm ?? 0)})` },
          { key: "LEDGERS", label: `Ledger Recon (${(data?.ledgerReconciliation || []).length})` },
        ].map((t) => (
          <button
            key={t.key}
            onClick={() => setTab(t.key as any)}
            className={cn(
              "px-3 py-1.5 rounded-lg text-xs font-semibold border",
              tab === t.key ? "bg-blue-600 text-white border-blue-600" : "bg-white dark:bg-slate-900 text-slate-400 border-slate-200 dark:border-slate-800"
            )}
          >
            {t.label}
          </button>
        ))}
      </div>

      <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0c1220] p-4">
        {loading ? (
          <div className="py-12 flex justify-center"><Loader2 className="h-6 w-6 animate-spin text-blue-500" /></div>
        ) : tab === "LEDGERS" ? (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 dark:bg-slate-900/60 text-slate-400 uppercase text-[10px] border-y border-slate-200 dark:border-slate-800">
                <tr>
                  <th className="py-2 px-3">Tally Ledger</th>
                  <th className="py-2 px-2">Mapped CRM Account</th>
                  <th className="py-2 px-2 text-right">CRM Bal</th>
                  <th className="py-2 px-2 text-right">Tally Bal</th>
                  <th className="py-2 px-2 text-right">Variance</th>
                  <th className="py-2 px-2">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800/60">
                {(data?.ledgerReconciliation || []).length === 0 ? (
                  <tr><td colSpan={6} className="py-8 text-center text-slate-400">No ledgers to reconcile yet.</td></tr>
                ) : (
                  data.ledgerReconciliation.map((l: any) => (
                    <tr key={l.id}>
                      <td className="py-2 px-3 font-semibold">{l.ledgerName}</td>
                      <td className="py-2 px-2 text-slate-400">{l.mappedAccountName || "Unmapped"}</td>
                      <td className="py-2 px-2 text-right font-mono">{l.crmBalance !== null ? formatInr(l.crmBalance) : "—"}</td>
                      <td className="py-2 px-2 text-right font-mono">{formatInr(l.tallyBalance)} {l.balanceType}</td>
                      <td className="py-2 px-2 text-right font-mono">{l.difference !== null ? formatInr(l.difference) : "—"}</td>
                      <td className="py-2 px-2">
                        <span className={cn("text-[10px] px-1.5 py-0.5 rounded font-semibold", l.status === "RECONCILED" ? "bg-emerald-500/10 text-emerald-400" : l.status === "VARIANCE" ? "bg-red-500/10 text-red-400" : "bg-amber-500/10 text-amber-400")}>
                          {l.status}
                        </span>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 dark:bg-slate-900/60 text-slate-400 uppercase text-[10px] border-y border-slate-200 dark:border-slate-800">
                <tr>
                  <th className="py-2 px-3">Ref #</th>
                  <th className="py-2 px-2">Party</th>
                  <th className="py-2 px-2 text-right">CRM Amt</th>
                  <th className="py-2 px-2 text-right">Tally Amt</th>
                  <th className="py-2 px-2 text-right">CRM Tax</th>
                  <th className="py-2 px-2 text-right">Tally Tax</th>
                  <th className="py-2 px-2">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800/60">
                {rows.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="py-8 text-center text-slate-400">
                      <CheckCircle2 className="h-4 w-4 inline mr-1 text-emerald-500" />
                      No records or discrepancies found for this view.
                    </td>
                  </tr>
                ) : (
                  rows.map((r: any, i: number) => (
                    <tr key={`${r.reference}-${i}`}>
                      <td className="py-2 px-3 font-mono font-semibold">{r.reference}</td>
                      <td className="py-2 px-2">{r.partyName}</td>
                      <td className="py-2 px-2 text-right font-mono">{formatInr(r.crmAmount)}</td>
                      <td className="py-2 px-2 text-right font-mono">{formatInr(r.tallyAmount)}</td>
                      <td className="py-2 px-2 text-right font-mono">{formatInr(r.crmTax)}</td>
                      <td className="py-2 px-2 text-right font-mono">{formatInr(r.tallyTax)}</td>
                      <td className="py-2 px-2">
                        <span className={cn("inline-flex items-center gap-1 text-[10px] px-1.5 py-0.5 rounded font-semibold", r.status === "MATCHED" ? "bg-emerald-500/10 text-emerald-400" : r.status === "GST_MISMATCH" ? "bg-red-500/10 text-red-400" : "bg-amber-500/10 text-amber-400")}>
                          {r.status !== "MATCHED" ? <AlertTriangle className="h-3 w-3" /> : <Scale className="h-3 w-3" />}
                          {r.status}
                        </span>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
