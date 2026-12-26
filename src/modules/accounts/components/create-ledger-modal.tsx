"use client";

import React, { useState, useEffect } from "react";
import { X, Plus, Loader2 } from "lucide-react";
import {
  ACCOUNT_GROUPS,
  getGroupById,
} from "@/modules/accounts/constants/account-groups";

const DEFAULT_GROUP = ACCOUNT_GROUPS[0];

interface CreateLedgerModalProps {
  open: boolean;
  defaultGroupId?: string;
  onClose: () => void;
  onSuccess: () => void;
}

export function CreateLedgerModal({
  open,
  defaultGroupId,
  onClose,
  onSuccess,
}: CreateLedgerModalProps) {
  const initialGroup =
    (defaultGroupId && defaultGroupId !== "ALL" ? getGroupById(defaultGroupId) : undefined) ||
    DEFAULT_GROUP;

  const [code, setCode] = useState("");
  const [name, setName] = useState("");
  const [groupId, setGroupId] = useState(initialGroup.id);
  const [subcategory, setSubcategory] = useState(initialGroup.defaultSubgroup);
  const [openingAmount, setOpeningAmount] = useState("0");
  const [openingSide, setOpeningSide] = useState<"Dr" | "Cr">(
    initialGroup.type === "ASSET" || initialGroup.type === "EXPENSE" ? "Dr" : "Cr"
  );
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    const grp =
      (defaultGroupId && defaultGroupId !== "ALL" ? getGroupById(defaultGroupId) : undefined) ||
      DEFAULT_GROUP;
    setCode("");
    setName("");
    setGroupId(grp.id);
    setSubcategory(grp.defaultSubgroup);
    setOpeningAmount("0");
    setOpeningSide(grp.type === "ASSET" || grp.type === "EXPENSE" ? "Dr" : "Cr");
    setError(null);
  }, [open, defaultGroupId]);

  if (!open) return null;

  const selectedGroup = getGroupById(groupId) || DEFAULT_GROUP;

  const handleGroupChange = (nextGroupId: string) => {
    const grp = getGroupById(nextGroupId) || DEFAULT_GROUP;
    setGroupId(grp.id);
    setSubcategory(grp.defaultSubgroup);
    setOpeningSide(grp.type === "ASSET" || grp.type === "EXPENSE" ? "Dr" : "Cr");
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setError(null);

    const amt = Math.max(0, Number(openingAmount) || 0);
    const isDrNormal = selectedGroup.type === "ASSET" || selectedGroup.type === "EXPENSE";
    const signedBalance = isDrNormal
      ? openingSide === "Dr"
        ? amt
        : -amt
      : openingSide === "Cr"
      ? amt
      : -amt;

    try {
      const res = await fetch("/api/accounts/chart-of-accounts", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          code: code.trim(),
          name: name.trim(),
          groupId: selectedGroup.id,
          type: selectedGroup.type,
          subcategory,
          balance: signedBalance,
        }),
      });
      const json = await res.json();
      if (!res.ok || !json.success) {
        throw new Error(json.error?.message || "Failed to create ledger");
      }
      window.dispatchEvent(new Event("accounts-data-mutated"));
      onSuccess();
      onClose();
    } catch (err: any) {
      setError(err.message || "Network error");
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-xs p-4">
      <div className="w-full max-w-md rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0c101c] p-6 shadow-2xl">
        <div className="flex items-center justify-between mb-4">
          <h3 className="text-base font-bold text-slate-900 dark:text-white">
            Add New Ledger Account
          </h3>
          <button
            type="button"
            onClick={onClose}
            className="text-slate-400 hover:text-white"
            aria-label="Close modal"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {error && (
          <div className="mb-3 p-2.5 rounded-lg bg-rose-500/10 border border-rose-500/30 text-xs text-rose-400">
            {error}
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-3.5">
          <div>
            <label className="block text-xs font-semibold text-slate-400 mb-1">
              Account Code *
            </label>
            <input
              type="text"
              placeholder="e.g. 1050"
              required
              value={code}
              onChange={(e) => setCode(e.target.value)}
              className="w-full px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs text-slate-900 dark:text-white"
            />
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-400 mb-1">
              Ledger Name *
            </label>
            <input
              type="text"
              placeholder="e.g. Strategic Investment Fund"
              required
              value={name}
              onChange={(e) => setName(e.target.value)}
              className="w-full px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs text-slate-900 dark:text-white"
            />
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-semibold text-slate-400 mb-1">
                Group *
              </label>
              <select
                required
                value={groupId}
                onChange={(e) => handleGroupChange(e.target.value)}
                className="w-full px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs text-slate-900 dark:text-white"
              >
                {ACCOUNT_GROUPS.map((group) => (
                  <option key={group.id} value={group.id}>
                    {group.label}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-400 mb-1">
                Sub-Group *
              </label>
              <select
                required
                value={subcategory}
                onChange={(e) => setSubcategory(e.target.value)}
                className="w-full px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs text-slate-900 dark:text-white"
              >
                {selectedGroup.subgroups.map((sub) => (
                  <option key={sub.value} value={sub.value}>
                    {sub.label}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <p className="text-[11px] text-slate-400 -mt-1">
            Classification:{" "}
            <span className="font-semibold text-slate-300">{selectedGroup.type}</span>
          </p>

          <div className="grid grid-cols-3 gap-2">
            <div className="col-span-2">
              <label className="block text-xs font-semibold text-slate-400 mb-1">
                Opening Balance (₹)
              </label>
              <input
                type="number"
                min="0"
                step="any"
                value={openingAmount}
                onChange={(e) => setOpeningAmount(e.target.value)}
                className="w-full px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs text-slate-900 dark:text-white font-mono"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-400 mb-1">
                Dr / Cr
              </label>
              <select
                value={openingSide}
                onChange={(e) => setOpeningSide(e.target.value as "Dr" | "Cr")}
                className="w-full px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs text-slate-900 dark:text-white font-mono"
              >
                <option value="Dr">Dr</option>
                <option value="Cr">Cr</option>
              </select>
            </div>
          </div>

          <div className="flex justify-end gap-2 pt-3">
            <button
              type="button"
              onClick={onClose}
              className="px-3 py-1.5 rounded-lg text-xs font-semibold text-slate-400 hover:text-white"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving}
              className="inline-flex items-center gap-1.5 px-4 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-xs font-semibold text-white"
            >
              {saving ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Plus className="h-3.5 w-3.5" />
              )}
              Create Ledger
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
