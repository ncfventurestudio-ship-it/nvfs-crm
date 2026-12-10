"use client";

import React, { useState, useEffect } from "react";
import Link from "next/link";
import {
  Building2,
  Calendar,
  DollarSign,
  Percent,
  FileText,
  CreditCard,
  Shield,
  History,
  Lock,
  Save,
  CheckCircle2,
  ChevronRight,
  Loader2,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";

function Label({ children, className, ...props }: React.LabelHTMLAttributes<HTMLLabelElement>) {
  return (
    <label className={cn("block text-xs font-medium text-slate-700 dark:text-slate-300", className)} {...props}>
      {children}
    </label>
  );
}

interface AccountsSettingsViewProps {
  activeTab: string;
}

export function AccountsSettingsView({ activeTab }: AccountsSettingsViewProps) {
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [orgForm, setOrgForm] = useState({
    name: "",
    code: "",
    address: "",
    fiscalYear: "FY 2026-27",
    currency: "INR",
    taxId: "",
  });

  const [settingsForm, setSettingsForm] = useState({
    legalTradeName: "",
    pan: "",
    gstin: "",
    state: "Maharashtra",
    stateCode: "27",
    fiscalYearStart: "APR-MAR",
    accountingMethod: "ACCRUAL",
    defaultCurrency: "INR",
    invoicePrefix: "INV-2026-",
    billPrefix: "BILL-2026-",
    estimatePrefix: "EST-2026-",
    journalPrefix: "JRN-2026-",
    paymentTerms: "NET_30",
    autoLockPeriod: "",
  });

  const [auditLogs, setAuditLogs] = useState<any[]>([]);

  useEffect(() => {
    setLoading(true);
    fetch("/api/accounts/settings")
      .then((r) => r.json())
      .then((json) => {
        if (!json.success) return;
        const org = json.data?.organization;
        const s = json.data?.settings;
        if (org) {
          setOrgForm({
            name: org.name || "",
            code: org.code || "",
            address: org.address || "",
            fiscalYear: org.fiscalYear || "FY 2026-27",
            currency: org.currency || "INR",
            taxId: org.taxId || "",
          });
        }
        if (s) {
          setSettingsForm({
            legalTradeName: s.legalTradeName || org?.name || "",
            pan: s.pan || "",
            gstin: s.gstin || org?.taxId || "",
            state: s.state || "Maharashtra",
            stateCode: s.stateCode || "27",
            fiscalYearStart: s.fiscalYearStart || "APR-MAR",
            accountingMethod: s.accountingMethod || "ACCRUAL",
            defaultCurrency: s.defaultCurrency || "INR",
            invoicePrefix: s.invoicePrefix || "INV-2026-",
            billPrefix: s.billPrefix || "BILL-2026-",
            estimatePrefix: s.estimatePrefix || "EST-2026-",
            journalPrefix: s.journalPrefix || "JRN-2026-",
            paymentTerms: s.paymentTerms || "NET_30",
            autoLockPeriod: s.autoLockPeriod ? new Date(s.autoLockPeriod).toISOString().split("T")[0] : "",
          });
        }
        setAuditLogs(json.data?.auditLogs || []);
      })
      .catch((err) => setError(err.message))
      .finally(() => setLoading(false));
  }, []);

  const tabs = [
    { id: "organization", label: "Organization", icon: Building2, href: "/app/accounts/settings/organization" },
    { id: "financial-year", label: "Financial Year", icon: Calendar, href: "/app/accounts/settings/financial-year" },
    { id: "currency", label: "Currency", icon: DollarSign, href: "/app/accounts/settings/currency" },
    { id: "taxes", label: "Taxes & GST", icon: Percent, href: "/app/accounts/settings/taxes" },
    { id: "invoices", label: "Invoices & Numbering", icon: FileText, href: "/app/accounts/settings/invoices" },
    { id: "payment-terms", label: "Payment Terms", icon: CreditCard, href: "/app/accounts/settings/payment-terms" },
    { id: "locking", label: "Transaction Locking", icon: Lock, href: "/app/accounts/settings/preferences?section=locking" },
    { id: "permissions", label: "Permissions", icon: Shield, href: "/app/accounts/settings/permissions" },
    { id: "audit-logs", label: "Audit Logs", icon: History, href: "/app/accounts/settings/audit-logs" },
  ];

  const handleSave = async () => {
    setSaving(true);
    setError(null);
    setSaved(false);
    try {
      const res = await fetch("/api/accounts/settings", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          organization: {
            name: orgForm.name,
            address: orgForm.address,
            fiscalYear: orgForm.fiscalYear,
            currency: orgForm.currency,
            taxId: settingsForm.gstin || orgForm.taxId,
          },
          settings: settingsForm,
        }),
      });
      const json = await res.json();
      if (!res.ok || !json.success) throw new Error(json.error?.message || "Failed to save settings");
      setSaved(true);
      setTimeout(() => setSaved(false), 3000);
    } catch (err: any) {
      setError(err.message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="p-6 space-y-6 max-w-[1400px] mx-auto text-slate-900 dark:text-slate-100">
      <div>
        <div className="flex items-center gap-1.5 text-xs font-medium text-slate-500 mb-1">
          <Link href="/app/accounts" className="hover:text-emerald-600 transition-colors">
            Accounts
          </Link>
          <ChevronRight className="h-3 w-3" />
          <span>Settings</span>
          <ChevronRight className="h-3 w-3" />
          <span className="text-slate-800 dark:text-slate-200 font-semibold capitalize">
            {activeTab.replace(/-/g, " ")}
          </span>
        </div>
        <h1 className="text-2xl font-bold tracking-tight text-slate-900 dark:text-white">
          Accounting & Books Settings
        </h1>
        <p className="text-xs text-slate-500 mt-0.5">
          Configure company fiscal years, currency formats, GST compliance, invoice sequences, locking, and audit logs.
        </p>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-4 gap-6">
        <div className="space-y-1">
          {tabs.map((tab) => {
            const Icon = tab.icon;
            const isActive = activeTab === tab.id;
            return (
              <Link
                key={tab.id}
                href={tab.href}
                className={`flex items-center gap-2.5 px-3 py-2 text-xs font-medium rounded-lg transition-colors ${
                  isActive
                    ? "bg-emerald-600 text-white shadow-xs font-semibold"
                    : "text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800/60"
                }`}
              >
                <Icon className="h-4 w-4 shrink-0" />
                <span>{tab.label}</span>
              </Link>
            );
          })}
        </div>

        <div className="md:col-span-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 shadow-sm">
          {loading ? (
            <div className="py-12 text-center text-xs text-slate-400">
              <Loader2 className="h-6 w-6 animate-spin mx-auto text-emerald-500 mb-2" />
              Loading company accounting configuration...
            </div>
          ) : (
            <>
              {error && (
                <div className="mb-4 p-3 rounded-lg bg-rose-500/10 border border-rose-500/30 text-xs text-rose-400">
                  {error}
                </div>
              )}

              {activeTab === "organization" && (
                <div className="space-y-5">
                  <h2 className="text-base font-bold text-slate-900 dark:text-white">Company Financial Profile</h2>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div className="space-y-1.5">
                      <Label className="text-xs">Legal Entity Name</Label>
                      <Input
                        value={orgForm.name}
                        onChange={(e) => setOrgForm({ ...orgForm, name: e.target.value })}
                        className="h-9 text-xs"
                      />
                    </div>
                    <div className="space-y-1.5">
                      <Label className="text-xs">Trade Brand Name</Label>
                      <Input
                        value={settingsForm.legalTradeName}
                        onChange={(e) => setSettingsForm({ ...settingsForm, legalTradeName: e.target.value })}
                        className="h-9 text-xs"
                      />
                    </div>
                    <div className="space-y-1.5">
                      <Label className="text-xs">Entity Code</Label>
                      <Input value={orgForm.code} readOnly className="h-9 text-xs bg-slate-50 dark:bg-slate-950 font-mono" />
                    </div>
                    <div className="space-y-1.5">
                      <Label className="text-xs">PAN (Permanent Account Number)</Label>
                      <Input
                        value={settingsForm.pan}
                        onChange={(e) => setSettingsForm({ ...settingsForm, pan: e.target.value })}
                        placeholder="e.g. AAACN0123M"
                        className="h-9 text-xs font-mono"
                      />
                    </div>
                    <div className="sm:col-span-2 space-y-1.5">
                      <Label className="text-xs">Registered Office Address</Label>
                      <Input
                        value={orgForm.address}
                        onChange={(e) => setOrgForm({ ...orgForm, address: e.target.value })}
                        className="h-9 text-xs"
                      />
                    </div>
                  </div>
                </div>
              )}

              {activeTab === "financial-year" && (
                <div className="space-y-5">
                  <h2 className="text-base font-bold text-slate-900 dark:text-white">Fiscal Period Settings</h2>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div className="space-y-1.5">
                      <Label className="text-xs">Active Financial Year</Label>
                      <Input
                        value={orgForm.fiscalYear}
                        onChange={(e) => setOrgForm({ ...orgForm, fiscalYear: e.target.value })}
                        className="h-9 text-xs font-semibold"
                      />
                    </div>
                    <div className="space-y-1.5">
                      <Label className="text-xs">Fiscal Year Cycle</Label>
                      <select
                        value={settingsForm.fiscalYearStart}
                        onChange={(e) => setSettingsForm({ ...settingsForm, fiscalYearStart: e.target.value })}
                        className="w-full h-9 rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 text-xs"
                      >
                        <option value="APR-MAR">April 01 — March 31 (Indian Standard)</option>
                        <option value="JAN-DEC">January 01 — December 31</option>
                      </select>
                    </div>
                    <div className="space-y-1.5">
                      <Label className="text-xs">Accounting Basis</Label>
                      <select
                        value={settingsForm.accountingMethod}
                        onChange={(e) => setSettingsForm({ ...settingsForm, accountingMethod: e.target.value })}
                        className="w-full h-9 rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 text-xs"
                      >
                        <option value="ACCRUAL">Accrual (Double-Entry Standard)</option>
                        <option value="CASH">Cash Basis</option>
                      </select>
                    </div>
                  </div>
                </div>
              )}

              {activeTab === "currency" && (
                <div className="space-y-5">
                  <h2 className="text-base font-bold text-slate-900 dark:text-white">Base Currency & Number Formatting</h2>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div className="space-y-1.5">
                      <Label className="text-xs">Functional Currency</Label>
                      <select
                        value={settingsForm.defaultCurrency}
                        onChange={(e) => {
                          setSettingsForm({ ...settingsForm, defaultCurrency: e.target.value });
                          setOrgForm({ ...orgForm, currency: e.target.value });
                        }}
                        className="w-full h-9 rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 text-xs font-semibold"
                      >
                        <option value="INR">INR (Indian Rupee — ₹)</option>
                        <option value="USD">USD (US Dollar — $)</option>
                        <option value="EUR">EUR (Euro — €)</option>
                      </select>
                    </div>
                    <div className="space-y-1.5">
                      <Label className="text-xs">Number Grouping Format</Label>
                      <Input value="Indian Lakhs/Crores (12,50,000.00)" readOnly className="h-9 text-xs bg-slate-50 dark:bg-slate-950" />
                    </div>
                  </div>
                </div>
              )}

              {activeTab === "taxes" && (
                <div className="space-y-5">
                  <h2 className="text-base font-bold text-slate-900 dark:text-white">GST Compliance & Tax Rules</h2>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div className="space-y-1.5">
                      <Label className="text-xs">Primary GSTIN</Label>
                      <Input
                        value={settingsForm.gstin}
                        onChange={(e) => setSettingsForm({ ...settingsForm, gstin: e.target.value })}
                        placeholder="27AAACN0123M1Z5"
                        className="h-9 text-xs font-mono font-bold"
                      />
                    </div>
                    <div className="space-y-1.5">
                      <Label className="text-xs">State / Province</Label>
                      <Input
                        value={settingsForm.state}
                        onChange={(e) => setSettingsForm({ ...settingsForm, state: e.target.value })}
                        className="h-9 text-xs"
                      />
                    </div>
                    <div className="space-y-1.5">
                      <Label className="text-xs">GST State Code</Label>
                      <Input
                        value={settingsForm.stateCode}
                        onChange={(e) => setSettingsForm({ ...settingsForm, stateCode: e.target.value })}
                        className="h-9 text-xs font-mono"
                      />
                    </div>
                  </div>
                </div>
              )}

              {activeTab === "invoices" && (
                <div className="space-y-5">
                  <h2 className="text-base font-bold text-slate-900 dark:text-white">Invoice Prefixes & Auto-Numbering</h2>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div className="space-y-1.5">
                      <Label className="text-xs">Sales Invoice Prefix</Label>
                      <Input
                        value={settingsForm.invoicePrefix}
                        onChange={(e) => setSettingsForm({ ...settingsForm, invoicePrefix: e.target.value })}
                        className="h-9 text-xs font-mono"
                      />
                    </div>
                    <div className="space-y-1.5">
                      <Label className="text-xs">Vendor Bill Prefix</Label>
                      <Input
                        value={settingsForm.billPrefix}
                        onChange={(e) => setSettingsForm({ ...settingsForm, billPrefix: e.target.value })}
                        className="h-9 text-xs font-mono"
                      />
                    </div>
                    <div className="space-y-1.5">
                      <Label className="text-xs">Estimate Prefix</Label>
                      <Input
                        value={settingsForm.estimatePrefix}
                        onChange={(e) => setSettingsForm({ ...settingsForm, estimatePrefix: e.target.value })}
                        className="h-9 text-xs font-mono"
                      />
                    </div>
                    <div className="space-y-1.5">
                      <Label className="text-xs">Journal Entry Prefix</Label>
                      <Input
                        value={settingsForm.journalPrefix}
                        onChange={(e) => setSettingsForm({ ...settingsForm, journalPrefix: e.target.value })}
                        className="h-9 text-xs font-mono"
                      />
                    </div>
                  </div>
                </div>
              )}

              {activeTab === "payment-terms" && (
                <div className="space-y-5">
                  <h2 className="text-base font-bold text-slate-900 dark:text-white">Payment Terms & Gateway Channels</h2>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div className="space-y-1.5">
                      <Label className="text-xs">Default Payment Terms</Label>
                      <select
                        value={settingsForm.paymentTerms}
                        onChange={(e) => setSettingsForm({ ...settingsForm, paymentTerms: e.target.value })}
                        className="w-full h-9 rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 text-xs"
                      >
                        <option value="NET_15">Net 15 Days</option>
                        <option value="NET_30">Net 30 Days</option>
                        <option value="NET_60">Net 60 Days</option>
                        <option value="DUE_ON_RECEIPT">Due on Receipt</option>
                      </select>
                    </div>
                    <div className="space-y-1.5">
                      <Label className="text-xs">Accepted Payment Methods</Label>
                      <Input value="NEFT/RTGS, IMPS, UPI, Corporate Card, Cheque" readOnly className="h-9 text-xs bg-slate-50 dark:bg-slate-950" />
                    </div>
                  </div>
                </div>
              )}

              {activeTab === "locking" && (
                <div className="space-y-5">
                  <h2 className="text-base font-bold text-slate-900 dark:text-white">Transaction & Period Locking</h2>
                  <p className="text-xs text-slate-500">
                    Lock accounting periods on or before a closing date to protect audited books from accidental backdated edits.
                  </p>
                  <div className="max-w-xs space-y-1.5">
                    <Label className="text-xs">Lock Transactions On or Before</Label>
                    <Input
                      type="date"
                      value={settingsForm.autoLockPeriod}
                      onChange={(e) => setSettingsForm({ ...settingsForm, autoLockPeriod: e.target.value })}
                      className="h-9 text-xs font-mono"
                    />
                  </div>
                </div>
              )}

              {activeTab === "permissions" && (
                <div className="space-y-5">
                  <h2 className="text-base font-bold text-slate-900 dark:text-white">Accounts RBAC Granular Matrix</h2>
                  <div className="space-y-3">
                    <div className="flex items-center justify-between p-3 rounded-lg border border-slate-100 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-950/40">
                      <div>
                        <div className="text-xs font-semibold">Chief Financial Officer (CFO) & Super Admin</div>
                        <div className="text-[11px] text-slate-500">Unrestricted ledger write, bank authorization, and audit log access</div>
                      </div>
                      <span className="text-xs font-bold text-emerald-600">Full Access</span>
                    </div>
                    <div className="flex items-center justify-between p-3 rounded-lg border border-slate-100 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-950/40">
                      <div>
                        <div className="text-xs font-semibold">Senior Accountant</div>
                        <div className="text-[11px] text-slate-500">Invoice creation, payment posting, manual journals, inventory adjustments, and statements</div>
                      </div>
                      <span className="text-xs font-bold text-blue-600">Operator</span>
                    </div>
                  </div>
                </div>
              )}

              {activeTab === "audit-logs" && (
                <div className="space-y-5">
                  <h2 className="text-base font-bold text-slate-900 dark:text-white">Accounting Audit Trail</h2>
                  <div className="space-y-2 text-xs">
                    {auditLogs.length === 0 ? (
                      <div className="py-6 text-center text-slate-400">No audit log events recorded yet.</div>
                    ) : (
                      auditLogs.map((log) => (
                        <div key={log.id} className="flex items-center justify-between p-3 rounded-lg border border-slate-100 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-950/40">
                          <div>
                            <div className="font-semibold text-slate-800 dark:text-slate-200">{log.action}</div>
                            <div className="text-[11px] text-slate-500 font-mono mt-0.5">
                              {log.entity} • {log.entityId}
                            </div>
                          </div>
                          <div className="text-[10px] text-slate-400 font-mono">
                            {new Date(log.createdAt).toLocaleString("en-IN")}
                          </div>
                        </div>
                      ))
                    )}
                  </div>
                </div>
              )}

              <div className="mt-8 pt-4 border-t border-slate-200 dark:border-slate-800 flex items-center justify-between">
                {saved ? (
                  <span className="inline-flex items-center gap-1.5 text-xs text-emerald-600 font-semibold">
                    <CheckCircle2 className="h-4 w-4" />
                    Settings saved to database
                  </span>
                ) : (
                  <span className="text-[11px] text-slate-400 font-mono">
                    Organization: {orgForm.name || "Active Company"}
                  </span>
                )}
                <Button
                  onClick={handleSave}
                  disabled={saving}
                  className="bg-emerald-600 hover:bg-emerald-700 text-white text-xs h-9 gap-1.5"
                >
                  {saving ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Save className="h-3.5 w-3.5" />}
                  Save Configuration
                </Button>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
