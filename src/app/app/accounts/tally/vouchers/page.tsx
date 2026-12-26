"use client";

import React, { useState, useEffect, useCallback } from "react";
import { Plus, Loader2, CheckCircle2, XCircle, Send, Trash2 } from "lucide-react";
import { cn } from "@/lib/utils";
import { PageHeader } from "@/components/layout/page-header";
import { TallySubnav } from "@/modules/accounts/components/tally/tally-subnav";
import { formatInr, useAccountsCompanyScope } from "@/modules/accounts/components/tally/use-accounts-company-scope";

const VOUCHER_TYPES = [
  "PURCHASE",
  "SALES",
  "PAYMENT",
  "RECEIPT",
  "CONTRA",
  "JOURNAL",
  "CREDIT_NOTE",
  "DEBIT_NOTE",
] as const;

export default function TallyVouchersPage() {
  const { companyId, companyName, querySuffix } = useAccountsCompanyScope();
  const [vouchers, setVouchers] = useState<any[]>([]);
  const [permissions, setPermissions] = useState<Record<string, boolean>>({});
  const [loading, setLoading] = useState(true);
  const [typeFilter, setTypeFilter] = useState("ALL");
  const [showCreate, setShowCreate] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  const [form, setForm] = useState({
    voucherType: "JOURNAL" as (typeof VOUCHER_TYPES)[number],
    voucherNumber: `VCH-${Date.now().toString().slice(-6)}`,
    voucherDate: new Date().toISOString().split("T")[0],
    reference: "",
    partyName: "",
    partyGstin: "",
    narration: "",
    debitLedger: "Purchase Account",
    creditLedger: "Cash",
    amount: 0,
    cgstAmount: 0,
    sgstAmount: 0,
    igstAmount: 0,
  });

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const qs = new URLSearchParams();
      if (companyId) qs.set("companyId", companyId);
      if (typeFilter !== "ALL") qs.set("voucherType", typeFilter);
      const res = await fetch(`/api/accounts/tally/vouchers?${qs.toString()}`);
      const json = await res.json();
      if (!res.ok || !json.success) throw new Error(json.error?.message || "Failed to load vouchers");
      setVouchers(json.data.vouchers || []);
      setPermissions(json.data.permissions || {});
    } catch (err: any) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }, [companyId, typeFilter]);

  useEffect(() => {
    load();
  }, [load, querySuffix]);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setMessage(null);
    const totalTax = Number(form.cgstAmount || 0) + Number(form.sgstAmount || 0) + Number(form.igstAmount || 0);
    const total = Number(form.amount || 0) + totalTax;
    const entries: any[] = [{ ledgerName: form.debitLedger, side: "DEBIT", amount: Number(form.amount), taxType: "TAXABLE" }];
    if (form.cgstAmount > 0) entries.push({ ledgerName: "Input CGST", side: "DEBIT", amount: Number(form.cgstAmount), taxType: "CGST" });
    if (form.sgstAmount > 0) entries.push({ ledgerName: "Input SGST", side: "DEBIT", amount: Number(form.sgstAmount), taxType: "SGST" });
    if (form.igstAmount > 0) entries.push({ ledgerName: "Input IGST", side: "DEBIT", amount: Number(form.igstAmount), taxType: "IGST" });
    entries.push({ ledgerName: form.creditLedger, side: "CREDIT", amount: total, taxType: "PARTY" });

    const res = await fetch("/api/accounts/tally/vouchers", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        companyId,
        voucherType: form.voucherType,
        voucherNumber: form.voucherNumber,
        voucherDate: form.voucherDate,
        reference: form.reference,
        partyName: form.partyName,
        partyGstin: form.partyGstin,
        narration: form.narration,
        subtotal: Number(form.amount),
        cgstAmount: Number(form.cgstAmount),
        sgstAmount: Number(form.sgstAmount),
        igstAmount: Number(form.igstAmount),
        entries,
        status: "PENDING_APPROVAL",
      }),
    });
    const json = await res.json();
    if (!res.ok || !json.success) {
      setError(json.error?.message || "Failed to create voucher");
      return;
    }
    setMessage(`Voucher ${json.data.voucherNumber} created and queued for approval.`);
    setShowCreate(false);
    setForm({ ...form, voucherNumber: `VCH-${Date.now().toString().slice(-6)}`, amount: 0, cgstAmount: 0, sgstAmount: 0, igstAmount: 0 });
    load();
  };

  const handleAction = async (id: string, action: "APPROVE" | "REJECT" | "POST_TO_TALLY") => {
    setError(null);
    setMessage(null);
    const reason = action === "REJECT" ? prompt("Reason for rejection:") || "Rejected during review" : undefined;
    const res = await fetch(`/api/accounts/tally/vouchers/${id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action, reason, companyId }),
    });
    const json = await res.json();
    if (!res.ok || !json.success) {
      setError(json.error?.message || `Action ${action} failed`);
      return;
    }
    setMessage(
      action === "POST_TO_TALLY"
        ? `Voucher ${json.data.status} (${json.data.mode}).`
        : `Voucher ${action.toLowerCase()}d.`
    );
    load();
  };

  const handleDelete = async (id: string) => {
    if (!confirm("Delete this draft voucher?")) return;
    const res = await fetch(`/api/accounts/tally/vouchers/${id}${querySuffix}`, { method: "DELETE" });
    if (res.ok) load();
  };

  return (
    <div className="space-y-5">
      <PageHeader
        title="Voucher Management"
        description="Manage Purchase, Sales, Payment, Receipt, Contra, Journal, Credit Note, and Debit Note vouchers with approval and TallyPrime sync."
        actions={
          permissions.entryEdit ? (
            <button
              onClick={() => setShowCreate((v) => !v)}
              className="flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-500 text-white text-xs font-semibold"
            >
              <Plus className="h-3.5 w-3.5" />
              <span>New Voucher</span>
            </button>
          ) : undefined
        }
      />

      <TallySubnav companyName={companyName} />

      {error && <div className="rounded-xl border border-red-500/30 bg-red-500/10 p-3 text-xs text-red-400">{error}</div>}
      {message && <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 p-3 text-xs text-emerald-400">{message}</div>}

      {showCreate && (
        <form onSubmit={handleCreate} className="rounded-2xl border border-blue-500/30 bg-white dark:bg-[#0c1220] p-5 space-y-3 text-xs">
          <div className="font-bold text-sm text-slate-900 dark:text-white">Create Balanced Tally Voucher</div>
          <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
            <select
              value={form.voucherType}
              onChange={(e) => setForm({ ...form, voucherType: e.target.value as any })}
              className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900 px-3 py-2"
            >
              {VOUCHER_TYPES.map((vt) => (
                <option key={vt} value={vt}>{vt.replace("_", " ")}</option>
              ))}
            </select>
            <input
              required
              value={form.voucherNumber}
              onChange={(e) => setForm({ ...form, voucherNumber: e.target.value })}
              placeholder="Voucher #"
              className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900 px-3 py-2 font-mono"
            />
            <input
              type="date"
              required
              value={form.voucherDate}
              onChange={(e) => setForm({ ...form, voucherDate: e.target.value })}
              className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900 px-3 py-2"
            />
            <input
              value={form.partyName}
              onChange={(e) => setForm({ ...form, partyName: e.target.value })}
              placeholder="Party Name"
              className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900 px-3 py-2"
            />
            <input
              required
              value={form.debitLedger}
              onChange={(e) => setForm({ ...form, debitLedger: e.target.value })}
              placeholder="Debit Ledger"
              className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900 px-3 py-2"
            />
            <input
              required
              value={form.creditLedger}
              onChange={(e) => setForm({ ...form, creditLedger: e.target.value })}
              placeholder="Credit Ledger"
              className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900 px-3 py-2"
            />
            <input
              type="number"
              required
              min="0.01"
              step="0.01"
              value={form.amount || ""}
              onChange={(e) => setForm({ ...form, amount: Number(e.target.value) })}
              placeholder="Base Amount (₹)"
              className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900 px-3 py-2 font-mono"
            />
            <div className="grid grid-cols-3 gap-1">
              <input type="number" step="0.01" placeholder="CGST" value={form.cgstAmount || ""} onChange={(e) => setForm({ ...form, cgstAmount: Number(e.target.value) })} className="rounded border border-slate-800 bg-slate-900 px-2 py-1 font-mono" />
              <input type="number" step="0.01" placeholder="SGST" value={form.sgstAmount || ""} onChange={(e) => setForm({ ...form, sgstAmount: Number(e.target.value) })} className="rounded border border-slate-800 bg-slate-900 px-2 py-1 font-mono" />
              <input type="number" step="0.01" placeholder="IGST" value={form.igstAmount || ""} onChange={(e) => setForm({ ...form, igstAmount: Number(e.target.value) })} className="rounded border border-slate-800 bg-slate-900 px-2 py-1 font-mono" />
            </div>
          </div>
          <input
            value={form.narration}
            onChange={(e) => setForm({ ...form, narration: e.target.value })}
            placeholder="Narration / accounting note"
            className="w-full rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900 px-3 py-2"
          />
          <div className="flex gap-2">
            <button type="submit" className="px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white font-semibold">Create Voucher</button>
            <button type="button" onClick={() => setShowCreate(false)} className="px-4 py-2 rounded-lg border border-slate-700 text-slate-300">Cancel</button>
          </div>
        </form>
      )}

      <div className="flex flex-wrap gap-1.5">
        {["ALL", ...VOUCHER_TYPES].map((vt) => (
          <button
            key={vt}
            onClick={() => setTypeFilter(vt)}
            className={cn(
              "px-2.5 py-1 rounded-lg text-[11px] font-semibold border",
              typeFilter === vt ? "bg-blue-600 text-white border-blue-600" : "bg-white dark:bg-slate-900 text-slate-400 border-slate-200 dark:border-slate-800"
            )}
          >
            {vt.replace("_", " ")}
          </button>
        ))}
      </div>

      <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0c1220] p-4">
        {loading ? (
          <div className="py-12 flex justify-center"><Loader2 className="h-6 w-6 animate-spin text-blue-500" /></div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 dark:bg-slate-900/60 text-slate-400 uppercase text-[10px] border-y border-slate-200 dark:border-slate-800">
                <tr>
                  <th className="py-2.5 px-3">Date</th>
                  <th className="py-2.5 px-2">Type</th>
                  <th className="py-2.5 px-2">Voucher #</th>
                  <th className="py-2.5 px-2">Party</th>
                  <th className="py-2.5 px-2 text-right">Amount</th>
                  <th className="py-2.5 px-2">Status</th>
                  <th className="py-2.5 px-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800/60">
                {vouchers.length === 0 ? (
                  <tr><td colSpan={7} className="py-10 text-center text-slate-400">No vouchers found for this filter.</td></tr>
                ) : (
                  vouchers.map((v) => (
                    <tr key={v.id}>
                      <td className="py-2 px-3 font-mono text-[11px] text-slate-400">{new Date(v.voucherDate).toLocaleDateString("en-IN")}</td>
                      <td className="py-2 px-2 font-semibold">{v.voucherType.replace("_", " ")}</td>
                      <td className="py-2 px-2 font-mono">{v.voucherNumber}</td>
                      <td className="py-2 px-2">{v.partyName || "—"}</td>
                      <td className="py-2 px-2 text-right font-mono font-bold">{formatInr(v.totalAmount)}</td>
                      <td className="py-2 px-2">
                        <span
                          className={cn(
                            "text-[10px] px-2 py-0.5 rounded font-semibold border",
                            v.status === "SYNCED"
                              ? "bg-emerald-500/10 text-emerald-400 border-emerald-500/30"
                              : v.status === "FAILED" || v.status === "REJECTED"
                              ? "bg-red-500/10 text-red-400 border-red-500/30"
                              : v.status === "APPROVED"
                              ? "bg-blue-500/10 text-blue-400 border-blue-500/30"
                              : "bg-amber-500/10 text-amber-400 border-amber-500/30"
                          )}
                        >
                          {v.status}
                        </span>
                      </td>
                      <td className="py-2 px-3 text-right space-x-2 whitespace-nowrap">
                        {permissions.voucherApprove && ["DRAFT", "PENDING_APPROVAL", "REJECTED"].includes(v.status) && (
                          <>
                            <button onClick={() => handleAction(v.id, "APPROVE")} className="text-emerald-400 hover:text-emerald-300 font-semibold inline-flex items-center gap-0.5">
                              <CheckCircle2 className="h-3.5 w-3.5" /> Approve
                            </button>
                            <button onClick={() => handleAction(v.id, "REJECT")} className="text-red-400 hover:text-red-300 font-semibold inline-flex items-center gap-0.5">
                              <XCircle className="h-3.5 w-3.5" /> Reject
                            </button>
                          </>
                        )}
                        {permissions.voucherPost && ["APPROVED", "FAILED"].includes(v.status) && (
                          <button onClick={() => handleAction(v.id, "POST_TO_TALLY")} className="text-blue-400 hover:text-blue-300 font-semibold inline-flex items-center gap-0.5">
                            <Send className="h-3.5 w-3.5" /> Post to Tally
                          </button>
                        )}
                        {permissions.entryEdit && v.status !== "SYNCED" && (
                          <button onClick={() => handleDelete(v.id)} className="text-slate-500 hover:text-red-400">
                            <Trash2 className="h-3.5 w-3.5 inline" />
                          </button>
                        )}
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
