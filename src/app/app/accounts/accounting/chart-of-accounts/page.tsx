"use client";

import React, { useState, useEffect } from "react";
import Link from "next/link";
import { BookOpenCheck, Plus, Search, Loader2, Trash2, Eye } from "lucide-react";
import { cn } from "@/lib/utils";
import {
  getGroupLabel,
  getSubgroupLabel,
} from "@/modules/accounts/constants/account-groups";
import { CreateLedgerModal } from "@/modules/accounts/components/create-ledger-modal";

export default function ChartOfAccountsPage() {
  const [accounts, setAccounts] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [selectedType, setSelectedType] = useState<string>("ALL");
  const [search, setSearch] = useState("");
  const [modalOpen, setModalOpen] = useState(false);

  const openNewAccountModal = () => {
    setModalOpen(true);
  };

  const fetchAccounts = async () => {
    setLoading(true);
    try {
      const res = await fetch("/api/accounts/chart-of-accounts");
      const json = await res.json();
      if (json.success) setAccounts(json.data || []);
    } catch (err) {
      console.error(err);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchAccounts();
    const onMutated = () => fetchAccounts();
    window.addEventListener("accounts-data-mutated", onMutated);
    return () => window.removeEventListener("accounts-data-mutated", onMutated);
  }, []);

  const handleDeleteAccount = async (id: string) => {
    if (!confirm("Delete this custom GL account?")) return;
    const res = await fetch(`/api/accounts/chart-of-accounts/${id}`, { method: "DELETE" });
    const json = await res.json();
    if (!res.ok || !json.success) {
      alert(json.error?.message || "Cannot delete account");
      return;
    }
    fetchAccounts();
  };

  const filtered = accounts.filter((a) => {
    const matchesType = selectedType === "ALL" || a.type === selectedType;
    const q = search.toLowerCase();
    const groupLabel = getGroupLabel(a.type, a.subcategory).toLowerCase();
    const subgroupLabel = getSubgroupLabel(a.subcategory, a.type).toLowerCase();
    const matchesSearch =
      !search ||
      a.name.toLowerCase().includes(q) ||
      a.code.toLowerCase().includes(q) ||
      (a.subcategory || "").toLowerCase().includes(q) ||
      groupLabel.includes(q) ||
      subgroupLabel.includes(q);
    return matchesType && matchesSearch;
  });

  const formatCurrency = (val: number) => `₹${Math.round(val || 0).toLocaleString("en-IN")}`;

  const types = ["ALL", "ASSET", "LIABILITY", "EQUITY", "INCOME", "EXPENSE"];

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2">
            <div className="flex h-7 w-7 items-center justify-center rounded-lg bg-emerald-500/10 text-emerald-500">
              <BookOpenCheck className="h-4 w-4" />
            </div>
            <h1 className="text-xl font-bold tracking-tight text-slate-900 dark:text-white">
              Chart of Accounts (General Ledger Master)
            </h1>
          </div>
          <p className="text-xs text-slate-400 mt-1">
            Standard double-entry classification: Assets, Liabilities, Equity, Income, and Operating Expenses.
          </p>
        </div>
        <button
          onClick={openNewAccountModal}
          className="flex items-center gap-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 px-4 py-2 text-xs font-bold text-white shadow-md shadow-emerald-950/40 transition-colors"
        >
          <Plus className="h-4 w-4" />
          <span>New Account</span>
        </button>
      </div>

      {/* Filter and Search Bar */}
      <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-3 p-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0c101c]">
        <div className="relative flex-1 max-w-sm">
          <Search className="absolute left-3 top-2.5 h-3.5 w-3.5 text-slate-400" />
          <input
            type="text"
            placeholder="Search accounts by code or name..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="w-full pl-9 pr-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900 text-xs text-slate-900 dark:text-white outline-none"
          />
        </div>

        <div className="flex items-center gap-1 overflow-x-auto pb-1 sm:pb-0">
          {types.map((t) => (
            <button
              key={t}
              onClick={() => setSelectedType(t)}
              className={cn(
                "px-2.5 py-1 rounded-md text-xs font-semibold whitespace-nowrap transition-colors",
                selectedType === t
                  ? "bg-emerald-600 text-white"
                  : "text-slate-500 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800"
              )}
            >
              {t}
            </button>
          ))}
        </div>
      </div>

      {/* Table */}
      <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0c101c] overflow-hidden shadow-xs">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-50 dark:bg-slate-900/60 text-slate-400 uppercase text-[10px] font-semibold border-b border-slate-200 dark:border-slate-800">
              <tr>
                <th className="py-3 px-4">Account Code</th>
                <th className="py-3 px-3">Account Name</th>
                <th className="py-3 px-3">Group</th>
                <th className="py-3 px-3">Sub-Group</th>
                <th className="py-3 px-3 text-right">Running Balance</th>
                <th className="py-3 px-4 text-center">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800/60">
              {loading ? (
                <tr>
                  <td colSpan={6} className="py-12 text-center text-slate-400">
                    <Loader2 className="h-6 w-6 animate-spin mx-auto text-emerald-500 mb-2" />
                    <span>Loading Chart of Accounts...</span>
                  </td>
                </tr>
              ) : filtered.length === 0 ? (
                <tr>
                  <td colSpan={6} className="py-12 text-center text-slate-400">
                    No accounts found matching your query.
                  </td>
                </tr>
              ) : (
                filtered.map((acc) => (
                  <tr key={acc.id} className="hover:bg-slate-50 dark:hover:bg-slate-900/40">
                    <td className="py-3 px-4 font-mono font-bold text-emerald-600 dark:text-emerald-400">
                      {acc.code}
                    </td>
                    <td className="py-3 px-3 font-semibold text-slate-900 dark:text-white">
                      {acc.name}
                    </td>
                    <td className="py-3 px-3">
                      <span
                        className={cn(
                          "px-2 py-0.5 rounded text-[10px] font-semibold uppercase whitespace-nowrap",
                          acc.type === "ASSET"
                            ? "bg-blue-500/10 text-blue-400 border border-blue-500/20"
                            : acc.type === "LIABILITY"
                            ? "bg-amber-500/10 text-amber-400 border border-amber-500/20"
                            : acc.type === "EQUITY"
                            ? "bg-purple-500/10 text-purple-400 border border-purple-500/20"
                            : acc.type === "INCOME"
                            ? "bg-emerald-500/10 text-emerald-400 border border-emerald-500/20"
                            : "bg-red-500/10 text-red-400 border border-red-500/20"
                        )}
                      >
                        {getGroupLabel(acc.type, acc.subcategory)}
                      </span>
                    </td>
                    <td className="py-3 px-3 text-slate-400 text-[11px]">
                      {getSubgroupLabel(acc.subcategory, acc.type)}
                    </td>
                    <td className="py-3 px-3 text-right font-mono font-bold text-slate-900 dark:text-white">
                      {formatCurrency(acc.balance)}
                    </td>
                    <td className="py-3 px-4 text-center">
                      <div className="inline-flex items-center gap-2">
                        <Link
                          href={`/app/accounts/accounting/ledger-summary?accountId=${encodeURIComponent(acc.id)}`}
                          className="inline-flex items-center gap-1 px-2 py-1 rounded text-[11px] font-semibold text-cyan-400 hover:bg-cyan-500/10 transition-colors"
                          title="View Ledger Entries"
                        >
                          <Eye className="h-3.5 w-3.5" />
                          <span>View</span>
                        </Link>
                        {!acc.isSystem && (
                          <button
                            onClick={() => handleDeleteAccount(acc.id)}
                            className="p-1 rounded text-slate-400 hover:text-rose-400"
                            title="Delete custom account"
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

      <CreateLedgerModal
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        onSuccess={fetchAccounts}
      />
    </div>
  );
}
