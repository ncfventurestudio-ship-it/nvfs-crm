"use client";

import React, { useState, useEffect, useCallback } from "react";
import {
  FileScan,
  Upload,
  Loader2,
  CheckCircle2,
  AlertTriangle,
  Sparkles,
  Trash2,
  FileSpreadsheet,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { PageHeader } from "@/components/layout/page-header";
import { TallySubnav } from "@/modules/accounts/components/tally/tally-subnav";
import { formatBytes, formatInr, useAccountsCompanyScope } from "@/modules/accounts/components/tally/use-accounts-company-scope";

export default function TallyInvoiceAutomationPage() {
  const { companyId, companyName, querySuffix } = useAccountsCompanyScope();
  const [invoices, setInvoices] = useState<any[]>([]);
  const [ledgers, setLedgers] = useState<any[]>([]);
  const [permissions, setPermissions] = useState<Record<string, boolean>>({});
  const [loading, setLoading] = useState(true);
  const [uploading, setUploading] = useState(false);
  const [typeFilter, setTypeFilter] = useState("ALL");
  const [uploadType, setUploadType] = useState<"PURCHASE" | "SALES">("PURCHASE");
  const [selected, setSelected] = useState<any | null>(null);
  const [reviewForm, setReviewForm] = useState<any>(null);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  const loadInvoices = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const qs = new URLSearchParams();
      if (companyId) qs.set("companyId", companyId);
      if (typeFilter !== "ALL") qs.set("invoiceType", typeFilter);
      const res = await fetch(`/api/accounts/tally/invoices?${qs.toString()}`);
      const json = await res.json();
      if (!res.ok || !json.success) throw new Error(json.error?.message || "Failed to load invoice imports");
      setInvoices(json.data.invoices || []);
      setLedgers(json.data.ledgers || []);
      setPermissions(json.data.permissions || {});
    } catch (err: any) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }, [companyId, typeFilter]);

  useEffect(() => {
    loadInvoices();
  }, [loadInvoices, querySuffix]);

  const handleUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setUploading(true);
    setError(null);
    setMessage(null);
    try {
      const fd = new FormData();
      fd.append("file", file);
      fd.append("invoiceType", uploadType);
      if (companyId) fd.append("companyId", companyId);
      const res = await fetch("/api/accounts/tally/invoices", { method: "POST", body: fd });
      const json = await res.json();
      if (!res.ok || !json.success) throw new Error(json.error?.message || "Invoice upload failed");
      setMessage(`Uploaded & processed "${file.name}" (${json.data.extractionMethod}, status: ${json.data.extractionStatus}).`);
      await loadInvoices();
      openReview(json.data);
    } catch (err: any) {
      setError(err.message);
    } finally {
      setUploading(false);
      e.target.value = "";
    }
  };

  const openReview = (inv: any) => {
    setSelected(inv);
    let mappings: any[] = [];
    try {
      mappings = JSON.parse(inv.verifiedLedgerMappings || inv.suggestedLedgerMappings || "[]");
    } catch {}
    setReviewForm({
      partyName: inv.partyName || "",
      partyGstin: inv.partyGstin || "",
      invoiceNumber: inv.invoiceNumber || "",
      invoiceDate: inv.invoiceDate ? new Date(inv.invoiceDate).toISOString().split("T")[0] : new Date().toISOString().split("T")[0],
      placeOfSupply: inv.placeOfSupply || "",
      subtotal: Number(inv.subtotal || 0),
      cgstAmount: Number(inv.cgstAmount || 0),
      sgstAmount: Number(inv.sgstAmount || 0),
      igstAmount: Number(inv.igstAmount || 0),
      cessAmount: Number(inv.cessAmount || 0),
      totalAmount: Number(inv.totalAmount || 0),
      verifiedLedgerMappings: mappings,
    });
  };

  const handleSaveReview = async () => {
    if (!selected || !reviewForm) return;
    setError(null);
    const res = await fetch(`/api/accounts/tally/invoices/${selected.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ...reviewForm, companyId }),
    });
    const json = await res.json();
    if (!res.ok || !json.success) {
      setError(json.error?.message || "Failed to save invoice review");
      return;
    }
    setMessage("Invoice details & ledger mappings saved.");
    setSelected(json.data);
    loadInvoices();
  };

  const handleApproveAndGenerateVoucher = async () => {
    if (!selected) return;
    setError(null);
    await handleSaveReview();
    const res = await fetch(`/api/accounts/tally/invoices/${selected.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "APPROVE_AND_GENERATE_VOUCHER", companyId }),
    });
    const json = await res.json();
    if (!res.ok || !json.success) {
      setError(json.error?.message || "Approval failed");
      return;
    }
    setMessage(`Approved and generated voucher ${json.data.voucher?.voucherNumber}! Ready in Voucher Management.`);
    setSelected(null);
    loadInvoices();
  };

  const handleDelete = async (id: string) => {
    if (!confirm("Delete this uploaded invoice record?")) return;
    const res = await fetch(`/api/accounts/tally/invoices/${id}${querySuffix}`, { method: "DELETE" });
    const json = await res.json();
    if (!res.ok || !json.success) {
      setError(json.error?.message || "Delete failed");
      return;
    }
    if (selected?.id === id) setSelected(null);
    loadInvoices();
  };

  return (
    <div className="space-y-5">
      <PageHeader
        title="Invoice Automation (OCR / GST Parser)"
        description="Upload Purchase or Sales invoices (PDF, JPG, PNG, XLSX, CSV) to extract GST fields, map ledgers, and generate verifiable draft vouchers."
        actions={
          <div className="flex items-center gap-2">
            <select
              value={uploadType}
              onChange={(e) => setUploadType(e.target.value as "PURCHASE" | "SALES")}
              className="rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1.5 text-xs font-semibold"
            >
              <option value="PURCHASE">Purchase Invoice</option>
              <option value="SALES">Sales Invoice</option>
            </select>
            {permissions.invoiceUpload && (
              <label className="cursor-pointer inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-500 text-white text-xs font-semibold">
                {uploading ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Upload className="h-3.5 w-3.5" />}
                <span>{uploading ? "Extracting..." : "Upload Invoice"}</span>
                <input
                  type="file"
                  accept=".pdf,.jpg,.jpeg,.png,.xlsx,.csv"
                  className="hidden"
                  onChange={handleUpload}
                  disabled={uploading}
                />
              </label>
            )}
          </div>
        }
      />

      <TallySubnav companyName={companyName} />

      {error && <div className="rounded-xl border border-red-500/30 bg-red-500/10 p-3 text-xs text-red-400">{error}</div>}
      {message && <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 p-3 text-xs text-emerald-400">{message}</div>}

      <div className="flex items-center gap-2">
        {["ALL", "PURCHASE", "SALES"].map((t) => (
          <button
            key={t}
            onClick={() => setTypeFilter(t)}
            className={cn(
              "px-3 py-1 rounded-lg text-xs font-semibold border transition-colors",
              typeFilter === t
                ? "bg-blue-600 text-white border-blue-600"
                : "bg-white dark:bg-slate-900 text-slate-400 border-slate-200 dark:border-slate-800 hover:text-white"
            )}
          >
            {t}
          </button>
        ))}
      </div>

      <div className="grid grid-cols-1 xl:grid-cols-3 gap-6">
        <div className={cn("rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0c1220] p-4", selected ? "xl:col-span-2" : "xl:col-span-3")}>
          {loading ? (
            <div className="py-12 flex justify-center"><Loader2 className="h-6 w-6 animate-spin text-blue-500" /></div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 dark:bg-slate-900/60 text-slate-400 uppercase text-[10px] border-y border-slate-200 dark:border-slate-800">
                  <tr>
                    <th className="py-2.5 px-3">File / Invoice #</th>
                    <th className="py-2.5 px-2">Type</th>
                    <th className="py-2.5 px-2">Party / GSTIN</th>
                    <th className="py-2.5 px-2 text-right">Taxable</th>
                    <th className="py-2.5 px-2 text-right">GST</th>
                    <th className="py-2.5 px-2 text-right">Total</th>
                    <th className="py-2.5 px-2">Status</th>
                    <th className="py-2.5 px-2 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800/60">
                  {invoices.length === 0 ? (
                    <tr>
                      <td colSpan={8} className="py-10 text-center text-slate-400">
                        No invoices imported yet. Upload a PDF, JPG, PNG, XLSX, or CSV invoice to begin automated extraction.
                      </td>
                    </tr>
                  ) : (
                    invoices.map((inv) => {
                      const gst = Number(inv.cgstAmount || 0) + Number(inv.sgstAmount || 0) + Number(inv.igstAmount || 0) + Number(inv.cessAmount || 0);
                      return (
                        <tr key={inv.id} className={cn("hover:bg-slate-50 dark:hover:bg-slate-900/40", selected?.id === inv.id && "bg-blue-500/10")}>
                          <td className="py-2.5 px-3">
                            <div className="font-semibold text-slate-900 dark:text-white truncate max-w-[200px]">{inv.invoiceNumber || inv.fileName}</div>
                            <div className="text-[10px] text-slate-400">
                              {inv.fileExtension.toUpperCase()} • {formatBytes(inv.fileSize)} • {inv.extractionMethod} ({Math.round((inv.confidenceScore || 0) * 100)}%)
                            </div>
                          </td>
                          <td className="py-2.5 px-2 font-semibold">{inv.invoiceType}</td>
                          <td className="py-2.5 px-2">
                            <div className="truncate max-w-[140px]">{inv.partyName || "—"}</div>
                            <div className="text-[10px] font-mono text-slate-400">{inv.partyGstin || "No GSTIN"}</div>
                          </td>
                          <td className="py-2.5 px-2 text-right font-mono">{formatInr(inv.subtotal)}</td>
                          <td className="py-2.5 px-2 text-right font-mono text-amber-400">{formatInr(gst)}</td>
                          <td className="py-2.5 px-2 text-right font-mono font-bold">{formatInr(inv.totalAmount)}</td>
                          <td className="py-2.5 px-2">
                            <span
                              className={cn(
                                "text-[10px] px-2 py-0.5 rounded font-semibold border",
                                inv.extractionStatus === "APPROVED" || inv.extractionStatus === "POSTED"
                                  ? "bg-emerald-500/10 text-emerald-400 border-emerald-500/30"
                                  : inv.extractionStatus === "NEEDS_REVIEW"
                                  ? "bg-amber-500/10 text-amber-400 border-amber-500/30"
                                  : "bg-blue-500/10 text-blue-400 border-blue-500/30"
                              )}
                            >
                              {inv.extractionStatus}
                            </span>
                            {inv.duplicateOfId && (
                              <span className="ml-1 inline-flex items-center gap-0.5 text-[9px] text-red-400">
                                <AlertTriangle className="h-3 w-3" /> DUP
                              </span>
                            )}
                          </td>
                          <td className="py-2.5 px-2 text-right space-x-2">
                            <button onClick={() => openReview(inv)} className="text-blue-400 hover:underline font-semibold">
                              Review
                            </button>
                            {permissions.entryEdit && !inv.generatedVoucherId && (
                              <button onClick={() => handleDelete(inv.id)} className="text-red-400 hover:text-red-300">
                                <Trash2 className="h-3.5 w-3.5 inline" />
                              </button>
                            )}
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          )}
        </div>

        {/* Verification & Approval Drawer */}
        {selected && reviewForm && (
          <div className="rounded-2xl border border-blue-500/30 bg-white dark:bg-[#0c1220] p-5 space-y-4">
            <div className="flex items-center justify-between border-b border-slate-200 dark:border-slate-800 pb-2">
              <div className="flex items-center gap-2">
                <Sparkles className="h-4 w-4 text-blue-400" />
                <h3 className="text-sm font-bold text-slate-900 dark:text-white">Verify & Map Invoice</h3>
              </div>
              <button onClick={() => setSelected(null)} className="text-xs text-slate-400 hover:text-white">Close</button>
            </div>

            <div className="space-y-2.5 text-xs">
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="text-slate-400 text-[11px]">Invoice #</label>
                  <input
                    value={reviewForm.invoiceNumber}
                    onChange={(e) => setReviewForm({ ...reviewForm, invoiceNumber: e.target.value })}
                    className="w-full rounded border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900 px-2.5 py-1.5 font-mono"
                  />
                </div>
                <div>
                  <label className="text-slate-400 text-[11px]">Invoice Date</label>
                  <input
                    type="date"
                    value={reviewForm.invoiceDate}
                    onChange={(e) => setReviewForm({ ...reviewForm, invoiceDate: e.target.value })}
                    className="w-full rounded border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900 px-2.5 py-1.5"
                  />
                </div>
              </div>
              <div>
                <label className="text-slate-400 text-[11px]">Supplier / Customer</label>
                <input
                  value={reviewForm.partyName}
                  onChange={(e) => setReviewForm({ ...reviewForm, partyName: e.target.value })}
                  className="w-full rounded border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900 px-2.5 py-1.5"
                />
              </div>
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="text-slate-400 text-[11px]">GSTIN</label>
                  <input
                    value={reviewForm.partyGstin}
                    onChange={(e) => setReviewForm({ ...reviewForm, partyGstin: e.target.value.toUpperCase() })}
                    className="w-full rounded border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900 px-2.5 py-1.5 font-mono"
                  />
                </div>
                <div>
                  <label className="text-slate-400 text-[11px]">Place of Supply</label>
                  <input
                    value={reviewForm.placeOfSupply}
                    onChange={(e) => setReviewForm({ ...reviewForm, placeOfSupply: e.target.value })}
                    className="w-full rounded border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900 px-2.5 py-1.5"
                  />
                </div>
              </div>
              <div className="grid grid-cols-3 gap-2">
                <div>
                  <label className="text-slate-400 text-[11px]">Taxable</label>
                  <input
                    type="number"
                    step="0.01"
                    value={reviewForm.subtotal}
                    onChange={(e) => setReviewForm({ ...reviewForm, subtotal: Number(e.target.value) })}
                    className="w-full rounded border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900 px-2 py-1 font-mono"
                  />
                </div>
                <div>
                  <label className="text-slate-400 text-[11px]">CGST</label>
                  <input
                    type="number"
                    step="0.01"
                    value={reviewForm.cgstAmount}
                    onChange={(e) => setReviewForm({ ...reviewForm, cgstAmount: Number(e.target.value) })}
                    className="w-full rounded border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900 px-2 py-1 font-mono"
                  />
                </div>
                <div>
                  <label className="text-slate-400 text-[11px]">SGST</label>
                  <input
                    type="number"
                    step="0.01"
                    value={reviewForm.sgstAmount}
                    onChange={(e) => setReviewForm({ ...reviewForm, sgstAmount: Number(e.target.value) })}
                    className="w-full rounded border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900 px-2 py-1 font-mono"
                  />
                </div>
                <div>
                  <label className="text-slate-400 text-[11px]">IGST</label>
                  <input
                    type="number"
                    step="0.01"
                    value={reviewForm.igstAmount}
                    onChange={(e) => setReviewForm({ ...reviewForm, igstAmount: Number(e.target.value) })}
                    className="w-full rounded border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900 px-2 py-1 font-mono"
                  />
                </div>
                <div>
                  <label className="text-slate-400 text-[11px]">Cess</label>
                  <input
                    type="number"
                    step="0.01"
                    value={reviewForm.cessAmount}
                    onChange={(e) => setReviewForm({ ...reviewForm, cessAmount: Number(e.target.value) })}
                    className="w-full rounded border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900 px-2 py-1 font-mono"
                  />
                </div>
                <div>
                  <label className="text-slate-400 text-[11px]">Total</label>
                  <input
                    type="number"
                    step="0.01"
                    value={reviewForm.totalAmount}
                    onChange={(e) => setReviewForm({ ...reviewForm, totalAmount: Number(e.target.value) })}
                    className="w-full rounded border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900 px-2 py-1 font-mono font-bold"
                  />
                </div>
              </div>

              {ledgers.length > 0 && (
                <div className="pt-2 border-t border-slate-200 dark:border-slate-800">
                  <div className="text-[11px] font-semibold text-slate-400 mb-1">Suggested Ledger Mapping</div>
                  <div className="space-y-1">
                    {(reviewForm.verifiedLedgerMappings || []).map((m: any, idx: number) => (
                      <div key={idx} className="flex items-center justify-between text-[11px] bg-slate-900/50 rounded px-2 py-1">
                        <span className="text-slate-300">{m.side} • {m.ledgerName}</span>
                        <span className="font-mono text-emerald-400">{formatInr(m.amount)}</span>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              <div className="flex flex-wrap gap-2 pt-3 border-t border-slate-200 dark:border-slate-800">
                {permissions.entryEdit && !selected.generatedVoucherId && (
                  <button
                    onClick={handleSaveReview}
                    className="flex-1 px-3 py-2 rounded-lg border border-slate-700 bg-slate-800 hover:bg-slate-700 text-xs font-semibold text-white"
                  >
                    Save Verification
                  </button>
                )}
                {permissions.voucherApprove && !selected.generatedVoucherId && (
                  <button
                    onClick={handleApproveAndGenerateVoucher}
                    className="flex-1 px-3 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-xs font-semibold text-white flex items-center justify-center gap-1.5"
                  >
                    <CheckCircle2 className="h-3.5 w-3.5" />
                    <span>Approve → Voucher</span>
                  </button>
                )}
                {selected.generatedVoucherId && (
                  <div className="w-full text-[11px] text-emerald-400 flex items-center gap-1.5 bg-emerald-500/10 border border-emerald-500/20 rounded-lg px-3 py-2">
                    <FileSpreadsheet className="h-3.5 w-3.5" />
                    <span>Voucher generated (ID: {selected.generatedVoucherId})</span>
                  </div>
                )}
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
