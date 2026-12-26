"use client";

import React, { useState, useEffect, useMemo, useCallback } from "react";
import { useSearchParams } from "next/navigation";
import {
  BookOpenCheck,
  Search,
  Loader2,
  ChevronDown,
  ChevronRight,
  Edit3,
  X,
  Save,
  CheckCircle2,
  AlertTriangle,
  Calendar,
  ArrowLeftRight,
  Layers,
  Plus,
  FileSpreadsheet,
  FileText,
  Eye,
  SlidersHorizontal,
  RotateCcw,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { ACCOUNT_GROUPS } from "@/modules/accounts/constants/account-groups";
import { CreateLedgerModal } from "@/modules/accounts/components/create-ledger-modal";
import {
  downloadExcelXlsx,
  exportLedgerPdf,
} from "@/modules/accounts/lib/ledger-export";

type BalanceSide = "Dr" | "Cr";

interface BalanceView {
  signed: number;
  amount: number;
  side: BalanceSide;
  debit: number;
  credit: number;
}

interface LedgerSummaryRow {
  id: string;
  code: string;
  name: string;
  type: string;
  subcategory: string;
  groupId: string;
  groupLabel: string;
  subgroupLabel: string;
  isSystem: boolean;
  isActive: boolean;
  currentBalance: number;
  netInPeriod: number;
  netAfterEnd: number;
  opening: BalanceView;
  transactions: {
    debit: number;
    credit: number;
    net: number;
    count: number;
  };
  closing: BalanceView;
}

interface LedgerEntry {
  id: string;
  journalId: string;
  entryNumber: string;
  date: string;
  sourceType: string;
  reference: string;
  notes: string;
  description: string;
  accountId: string;
  accountCode: string;
  accountName: string;
  accountType: string;
  subcategory: string;
  groupId: string;
  groupLabel: string;
  debit: number;
  credit: number;
  signedDelta: number;
}

interface LedgerSummaryData {
  fiscalYear: string;
  startDate: string;
  endDate: string;
  availableYears: Array<{
    value: string;
    label: string;
    startDate: string;
    endDate: string;
  }>;
  rows: LedgerSummaryRow[];
  entries: LedgerEntry[];
  totals: {
    openingDebit: number;
    openingCredit: number;
    openingDiff: number;
    openingBalanced: boolean;
    txDebit: number;
    txCredit: number;
    txDiff: number;
    txBalanced: boolean;
    txCount: number;
    closingDebit: number;
    closingCredit: number;
    closingDiff: number;
    closingBalanced: boolean;
  };
}

interface LedgerSummaryViewProps {
  defaultTab?: "SUMMARY" | "TRANSACTIONS";
  defaultGroup?: string;
}

const fmt = (val: number) => `₹${Math.round(Math.abs(val || 0)).toLocaleString("en-IN")}`;

const fmtSignedSide = (bal: BalanceView) => {
  if (!bal || bal.amount < 0.01) return "—";
  return `${fmt(bal.amount)} ${bal.side}`;
};

const fmtDate = (iso: string) => {
  if (!iso) return "—";
  const d = new Date(`${iso}T00:00:00`);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" });
};

function groupBadgeClass(type: string) {
  switch (type) {
    case "ASSET":
      return "bg-blue-500/10 text-blue-400 border border-blue-500/20";
    case "LIABILITY":
      return "bg-amber-500/10 text-amber-400 border border-amber-500/20";
    case "EQUITY":
      return "bg-purple-500/10 text-purple-400 border border-purple-500/20";
    case "INCOME":
      return "bg-emerald-500/10 text-emerald-400 border border-emerald-500/20";
    default:
      return "bg-red-500/10 text-red-400 border border-red-500/20";
  }
}

export function LedgerSummaryView({
  defaultTab = "SUMMARY",
  defaultGroup = "ALL",
}: LedgerSummaryViewProps) {
  const searchParams = useSearchParams();
  const tabParam = searchParams.get("tab")?.toUpperCase();
  const groupParam = searchParams.get("group") || (searchParams.get("filter") === "fixed-assets" ? "FIXED_ASSETS" : null);
  const accountIdParam = searchParams.get("accountId");
  const fyParam = searchParams.get("fy") || "";

  const [activeTab, setActiveTab] = useState<"SUMMARY" | "TRANSACTIONS">(
    tabParam === "TRANSACTIONS" ? "TRANSACTIONS" : defaultTab
  );
  const [selectedFy, setSelectedFy] = useState<string>(fyParam);
  const [customStart, setCustomStart] = useState<string>("");
  const [customEnd, setCustomEnd] = useState<string>("");
  const [data, setData] = useState<LedgerSummaryData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [search, setSearch] = useState("");
  const [groupFilter, setGroupFilter] = useState<string>(groupParam || defaultGroup);
  const [subgroupFilter, setSubgroupFilter] = useState<string>("ALL");
  const [accountFilter, setAccountFilter] = useState<string>("ALL");
  const [hideZero, setHideZero] = useState(false);
  const [hasEntriesOnly, setHasEntriesOnly] = useState(false);
  const [expandedId, setExpandedId] = useState<string | null>(null);

  // Advanced Filters state
  const [showAdvancedFilters, setShowAdvancedFilters] = useState(false);
  const [entryDateFrom, setEntryDateFrom] = useState("");
  const [entryDateTo, setEntryDateTo] = useState("");
  const [sourceTypeFilter, setSourceTypeFilter] = useState("ALL");
  const [sideFilter, setSideFilter] = useState<"ALL" | "DR" | "CR">("ALL");
  const [voucherQuery, setVoucherQuery] = useState("");
  const [minAmount, setMinAmount] = useState("");
  const [maxAmount, setMaxAmount] = useState("");
  const [sortBy, setSortBy] = useState<
    "DATE_ASC" | "DATE_DESC" | "AMOUNT_DESC" | "AMOUNT_ASC" | "VOUCHER"
  >("DATE_DESC");
  const [summarySortBy, setSummarySortBy] = useState<
    "CODE" | "NAME" | "CLOSING_DESC" | "ENTRIES_DESC"
  >("CODE");

  // Edit Opening Balance modal
  const [createLedgerOpen, setCreateLedgerOpen] = useState(false);
  const [viewingLedgerRow, setViewingLedgerRow] = useState<LedgerSummaryRow | null>(null);
  const [viewingVoucherId, setViewingVoucherId] = useState<string | null>(null);
  const [editModalOpen, setEditModalOpen] = useState(false);
  const [editingRowId, setEditingRowId] = useState<string>("");
  const [editAmount, setEditAmount] = useState<string>("0");
  const [editSide, setEditSide] = useState<BalanceSide>("Dr");
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);

  useEffect(() => {
    if (groupParam) setGroupFilter(groupParam);
  }, [groupParam]);

  useEffect(() => {
    if (tabParam === "TRANSACTIONS") setActiveTab("TRANSACTIONS");
  }, [tabParam]);

  useEffect(() => {
    if (!accountIdParam || !data?.rows?.length) return;
    const match = data.rows.find((r) => r.id === accountIdParam);
    if (match) {
      setExpandedId(match.id);
      setViewingLedgerRow(match);
    }
  }, [accountIdParam, data]);

  const fetchSummary = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const qs = new URLSearchParams();
      if (selectedFy === "CUSTOM" && customStart && customEnd) {
        qs.set("startDate", customStart);
        qs.set("endDate", customEnd);
      } else if (selectedFy && selectedFy !== "CUSTOM") {
        qs.set("fy", selectedFy);
      }
      const res = await fetch(`/api/accounts/ledger-summary?${qs.toString()}`);
      const json = await res.json();
      if (!res.ok || !json.success) {
        throw new Error(json.error?.message || "Failed to load ledger summary");
      }
      setData(json.data);
      if (!selectedFy) {
        setSelectedFy(json.data.fiscalYear);
      }
      if (!customStart) setCustomStart(json.data.startDate);
      if (!customEnd) setCustomEnd(json.data.endDate);
    } catch (err: any) {
      setError(err.message || "Failed to load ledger summary");
    } finally {
      setLoading(false);
    }
  }, [selectedFy, customStart, customEnd]);

  useEffect(() => {
    fetchSummary();
    const onMutated = () => fetchSummary();
    window.addEventListener("accounts-data-mutated", onMutated);
    return () => window.removeEventListener("accounts-data-mutated", onMutated);
  }, [fetchSummary]);

  const entriesByAccount = useMemo(() => {
    const map = new Map<string, LedgerEntry[]>();
    for (const entry of data?.entries || []) {
      const list = map.get(entry.accountId) || [];
      list.push(entry);
      map.set(entry.accountId, list);
    }
    return map;
  }, [data]);

  const entriesByJournal = useMemo(() => {
    const map = new Map<string, LedgerEntry[]>();
    for (const entry of data?.entries || []) {
      const list = map.get(entry.journalId) || [];
      list.push(entry);
      map.set(entry.journalId, list);
    }
    return map;
  }, [data]);

  const availableSubgroups = useMemo(() => {
    if (groupFilter !== "ALL") {
      const grp = ACCOUNT_GROUPS.find((g) => g.id === groupFilter);
      return grp ? grp.subgroups : [];
    }
    const seen = new Map<string, string>();
    for (const grp of ACCOUNT_GROUPS) {
      for (const s of grp.subgroups) {
        if (!seen.has(s.value)) seen.set(s.value, s.label);
      }
    }
    return Array.from(seen.entries()).map(([value, label]) => ({ value, label }));
  }, [groupFilter]);

  const availableSourceTypes = useMemo(() => {
    const defaults = [
      "MANUAL",
      "INVOICE",
      "BILL",
      "PAYMENT",
      "EXPENSE",
      "BANK_TRANSFER",
      "OPENING_BALANCE",
    ];
    const set = new Set<string>(defaults);
    for (const e of data?.entries || []) {
      if (e.sourceType) set.add(e.sourceType.toUpperCase());
    }
    return Array.from(set).sort();
  }, [data]);

  const applyDatePreset = (
    preset: "TODAY" | "THIS_WEEK" | "THIS_MONTH" | "LAST_MONTH" | "THIS_QUARTER" | "FULL_FY"
  ) => {
    const toIso = (d: Date) => {
      const y = d.getFullYear();
      const m = String(d.getMonth() + 1).padStart(2, "0");
      const day = String(d.getDate()).padStart(2, "0");
      return `${y}-${m}-${day}`;
    };
    const now = new Date();
    if (preset === "FULL_FY") {
      setEntryDateFrom("");
      setEntryDateTo("");
      return;
    }
    if (preset === "TODAY") {
      const t = toIso(now);
      setEntryDateFrom(t);
      setEntryDateTo(t);
      return;
    }
    if (preset === "THIS_WEEK") {
      const start = new Date(now);
      const day = start.getDay();
      const diff = day === 0 ? 6 : day - 1;
      start.setDate(start.getDate() - diff);
      setEntryDateFrom(toIso(start));
      setEntryDateTo(toIso(now));
      return;
    }
    if (preset === "THIS_MONTH") {
      setEntryDateFrom(toIso(new Date(now.getFullYear(), now.getMonth(), 1)));
      setEntryDateTo(toIso(new Date(now.getFullYear(), now.getMonth() + 1, 0)));
      return;
    }
    if (preset === "LAST_MONTH") {
      setEntryDateFrom(toIso(new Date(now.getFullYear(), now.getMonth() - 1, 1)));
      setEntryDateTo(toIso(new Date(now.getFullYear(), now.getMonth(), 0)));
      return;
    }
    const qStartMonth = Math.floor(now.getMonth() / 3) * 3;
    setEntryDateFrom(toIso(new Date(now.getFullYear(), qStartMonth, 1)));
    setEntryDateTo(toIso(new Date(now.getFullYear(), qStartMonth + 3, 0)));
  };

  const resetAllFilters = () => {
    setSearch("");
    setGroupFilter("ALL");
    setSubgroupFilter("ALL");
    setAccountFilter("ALL");
    setHideZero(false);
    setHasEntriesOnly(false);
    setEntryDateFrom("");
    setEntryDateTo("");
    setSourceTypeFilter("ALL");
    setSideFilter("ALL");
    setVoucherQuery("");
    setMinAmount("");
    setMaxAmount("");
    setSortBy("DATE_DESC");
    setSummarySortBy("CODE");
  };

  const activeFilterChips = useMemo(() => {
    const chips: Array<{ key: string; label: string; onRemove: () => void }> = [];
    if (search.trim()) {
      chips.push({ key: "search", label: `Search: "${search.trim()}"`, onRemove: () => setSearch("") });
    }
    if (groupFilter !== "ALL") {
      const grp = ACCOUNT_GROUPS.find((g) => g.id === groupFilter);
      chips.push({
        key: "group",
        label: `Group: ${grp?.label || groupFilter}`,
        onRemove: () => {
          setGroupFilter("ALL");
          setSubgroupFilter("ALL");
        },
      });
    }
    if (subgroupFilter !== "ALL") {
      const sub = availableSubgroups.find((s) => s.value === subgroupFilter);
      chips.push({
        key: "subgroup",
        label: `Sub-Group: ${sub?.label || subgroupFilter}`,
        onRemove: () => setSubgroupFilter("ALL"),
      });
    }
    if (accountFilter !== "ALL") {
      const acc = data?.rows.find((r) => r.id === accountFilter);
      chips.push({
        key: "account",
        label: `Ledger: ${acc ? `${acc.code} ${acc.name}` : accountFilter}`,
        onRemove: () => setAccountFilter("ALL"),
      });
    }
    if (entryDateFrom || entryDateTo) {
      chips.push({
        key: "date",
        label: `Date: ${entryDateFrom || "Start"} → ${entryDateTo || "End"}`,
        onRemove: () => {
          setEntryDateFrom("");
          setEntryDateTo("");
        },
      });
    }
    if (sourceTypeFilter !== "ALL") {
      chips.push({
        key: "source",
        label: `Type: ${sourceTypeFilter}`,
        onRemove: () => setSourceTypeFilter("ALL"),
      });
    }
    if (sideFilter !== "ALL") {
      chips.push({
        key: "side",
        label: sideFilter === "DR" ? "Side: Debit (Dr)" : "Side: Credit (Cr)",
        onRemove: () => setSideFilter("ALL"),
      });
    }
    if (voucherQuery.trim()) {
      chips.push({
        key: "voucher",
        label: `Voucher/Ref: "${voucherQuery.trim()}"`,
        onRemove: () => setVoucherQuery(""),
      });
    }
    if (minAmount !== "" || maxAmount !== "") {
      chips.push({
        key: "amount",
        label: `Amount: ₹${minAmount || "0"} – ₹${maxAmount || "∞"}`,
        onRemove: () => {
          setMinAmount("");
          setMaxAmount("");
        },
      });
    }
    if (hideZero) {
      chips.push({ key: "hideZero", label: "Hide zero balances", onRemove: () => setHideZero(false) });
    }
    if (hasEntriesOnly) {
      chips.push({
        key: "hasEntries",
        label: "Has entries only",
        onRemove: () => setHasEntriesOnly(false),
      });
    }
    return chips;
  }, [
    search,
    groupFilter,
    subgroupFilter,
    accountFilter,
    entryDateFrom,
    entryDateTo,
    sourceTypeFilter,
    sideFilter,
    voucherQuery,
    minAmount,
    maxAmount,
    hideZero,
    hasEntriesOnly,
    availableSubgroups,
    data,
  ]);

  const filteredRows = useMemo(() => {
    const q = search.trim().toLowerCase();
    const min = minAmount !== "" ? Number(minAmount) : null;
    const max = maxAmount !== "" ? Number(maxAmount) : null;
    const list = (data?.rows || []).filter((r) => {
      if (groupFilter !== "ALL" && r.groupId !== groupFilter && r.type !== groupFilter) return false;
      if (subgroupFilter !== "ALL" && r.subcategory !== subgroupFilter) return false;
      if (sideFilter === "DR" && r.closing.side !== "Dr") return false;
      if (sideFilter === "CR" && r.closing.side !== "Cr") return false;
      if (hasEntriesOnly && r.transactions.count === 0) return false;
      if (
        hideZero &&
        r.opening.amount < 0.01 &&
        r.transactions.debit < 0.01 &&
        r.transactions.credit < 0.01 &&
        r.closing.amount < 0.01
      ) {
        return false;
      }
      if (min !== null && Number.isFinite(min) && r.closing.amount < min) return false;
      if (max !== null && Number.isFinite(max) && r.closing.amount > max) return false;
      if (!q) return true;
      return (
        r.code.toLowerCase().includes(q) ||
        r.name.toLowerCase().includes(q) ||
        r.groupLabel.toLowerCase().includes(q) ||
        r.subgroupLabel.toLowerCase().includes(q)
      );
    });
    return [...list].sort((a, b) => {
      if (summarySortBy === "NAME") return a.name.localeCompare(b.name);
      if (summarySortBy === "CLOSING_DESC") return b.closing.amount - a.closing.amount;
      if (summarySortBy === "ENTRIES_DESC") return b.transactions.count - a.transactions.count;
      return a.code.localeCompare(b.code);
    });
  }, [
    data,
    groupFilter,
    subgroupFilter,
    sideFilter,
    hasEntriesOnly,
    hideZero,
    minAmount,
    maxAmount,
    search,
    summarySortBy,
  ]);

  const filteredTotals = useMemo(() => {
    let opDr = 0;
    let opCr = 0;
    let txDr = 0;
    let txCr = 0;
    let clDr = 0;
    let clCr = 0;
    for (const r of filteredRows) {
      opDr += r.opening.debit;
      opCr += r.opening.credit;
      txDr += r.transactions.debit;
      txCr += r.transactions.credit;
      clDr += r.closing.debit;
      clCr += r.closing.credit;
    }
    return { opDr, opCr, txDr, txCr, clDr, clCr };
  }, [filteredRows]);

  const filteredEntries = useMemo(() => {
    const q = search.trim().toLowerCase();
    const vq = voucherQuery.trim().toLowerCase();
    const min = minAmount !== "" ? Number(minAmount) : null;
    const max = maxAmount !== "" ? Number(maxAmount) : null;
    const numericSearch = q && /^\d+(\.\d+)?$/.test(q) ? Number(q) : null;

    const list = (data?.entries || []).filter((e) => {
      if (groupFilter !== "ALL" && e.groupId !== groupFilter && e.accountType !== groupFilter) return false;
      if (subgroupFilter !== "ALL" && e.subcategory !== subgroupFilter) return false;
      if (accountFilter !== "ALL" && e.accountId !== accountFilter) return false;
      if (entryDateFrom && e.date < entryDateFrom) return false;
      if (entryDateTo && e.date > entryDateTo) return false;
      if (sourceTypeFilter !== "ALL" && e.sourceType.toUpperCase() !== sourceTypeFilter) return false;
      if (sideFilter === "DR" && e.debit <= 0) return false;
      if (sideFilter === "CR" && e.credit <= 0) return false;

      const amt = Math.max(e.debit, e.credit);
      if (min !== null && Number.isFinite(min) && amt < min) return false;
      if (max !== null && Number.isFinite(max) && amt > max) return false;

      if (vq) {
        const hitVoucher =
          e.entryNumber.toLowerCase().includes(vq) ||
          (e.reference || "").toLowerCase().includes(vq);
        if (!hitVoucher) return false;
      }

      if (!q) return true;
      const matchesText =
        e.entryNumber.toLowerCase().includes(q) ||
        e.accountCode.toLowerCase().includes(q) ||
        e.accountName.toLowerCase().includes(q) ||
        e.description.toLowerCase().includes(q) ||
        (e.reference || "").toLowerCase().includes(q) ||
        (e.notes || "").toLowerCase().includes(q) ||
        e.sourceType.toLowerCase().includes(q) ||
        e.groupLabel.toLowerCase().includes(q);
      const matchesAmount =
        numericSearch !== null && Math.abs(amt - numericSearch) < 0.01;
      return matchesText || matchesAmount;
    });

    return [...list].sort((a, b) => {
      const amtA = Math.max(a.debit, a.credit);
      const amtB = Math.max(b.debit, b.credit);
      if (sortBy === "DATE_ASC") return a.date.localeCompare(b.date);
      if (sortBy === "AMOUNT_DESC") return amtB - amtA;
      if (sortBy === "AMOUNT_ASC") return amtA - amtB;
      if (sortBy === "VOUCHER") return a.entryNumber.localeCompare(b.entryNumber);
      return b.date.localeCompare(a.date);
    });
  }, [
    data,
    groupFilter,
    subgroupFilter,
    accountFilter,
    entryDateFrom,
    entryDateTo,
    sourceTypeFilter,
    sideFilter,
    voucherQuery,
    minAmount,
    maxAmount,
    search,
    sortBy,
  ]);

  const txTabTotals = useMemo(() => {
    let dr = 0;
    let cr = 0;
    for (const e of filteredEntries) {
      dr += e.debit;
      cr += e.credit;
    }
    return { dr, cr };
  }, [filteredEntries]);

  const openEditOpening = (row?: LedgerSummaryRow) => {
    const target = row || data?.rows?.[0];
    if (!target) return;
    setSaveError(null);
    setEditingRowId(target.id);
    setEditAmount(String(Math.round(target.opening.amount * 100) / 100));
    setEditSide(target.opening.side);
    setEditModalOpen(true);
  };

  const editingRow = useMemo(
    () => (data?.rows || []).find((r) => r.id === editingRowId) || null,
    [data, editingRowId]
  );

  const previewSignedOpening = useMemo(() => {
    if (!editingRow) return 0;
    const amt = Math.max(0, Number(editAmount) || 0);
    const isDrNormal = editingRow.type === "ASSET" || editingRow.type === "EXPENSE";
    return isDrNormal ? (editSide === "Dr" ? amt : -amt) : editSide === "Cr" ? amt : -amt;
  }, [editingRow, editAmount, editSide]);

  const previewClosing = useMemo(() => {
    if (!editingRow) return { amount: 0, side: "Dr" as BalanceSide };
    const isDrNormal = editingRow.type === "ASSET" || editingRow.type === "EXPENSE";
    const signedClosing = previewSignedOpening + editingRow.netInPeriod;
    const isDrSide = isDrNormal ? signedClosing >= 0 : signedClosing < 0;
    return { amount: Math.abs(signedClosing), side: isDrSide ? "Dr" : "Cr" };
  }, [editingRow, previewSignedOpening]);

  const handleSaveOpening = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingRow) return;
    setSaving(true);
    setSaveError(null);
    try {
      // Preserve posted transactions: Account.balance = opening + netInPeriod + netAfterEnd
      const newStoredBalance =
        previewSignedOpening + editingRow.netInPeriod + editingRow.netAfterEnd;
      const res = await fetch(`/api/accounts/chart-of-accounts/${editingRow.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ balance: newStoredBalance }),
      });
      const json = await res.json();
      if (!res.ok || !json.success) {
        throw new Error(json.error?.message || "Failed to update opening balance");
      }
      setEditModalOpen(false);
      window.dispatchEvent(new Event("accounts-data-mutated"));
      await fetchSummary();
    } catch (err: any) {
      setSaveError(err.message || "Failed to save opening balance");
    } finally {
      setSaving(false);
    }
  };

  const periodLabel = data
    ? data.fiscalYear === "CUSTOM"
      ? `${fmtDate(data.startDate)} – ${fmtDate(data.endDate)}`
      : `FY ${data.fiscalYear} (${fmtDate(data.startDate)} – ${fmtDate(data.endDate)})`
    : "";

  const handleExportExcel = () => {
    if (!data) return;
    if (activeTab === "SUMMARY") {
      downloadExcelXlsx(`ledger-summary-${data.startDate}-to-${data.endDate}.xlsx`, [
        {
          name: "Ledger Summary",
          headers: [
            "Code",
            "Ledger Account",
            "Group",
            "Sub-Group",
            "Opening Debit (₹)",
            "Opening Credit (₹)",
            "Year Debit (₹)",
            "Year Credit (₹)",
            "Closing Debit (₹)",
            "Closing Credit (₹)",
            "Entries",
          ],
          rows: [
            ...filteredRows.map((r) => [
              r.code,
              r.name,
              r.groupLabel,
              r.subgroupLabel,
              r.opening.debit,
              r.opening.credit,
              r.transactions.debit,
              r.transactions.credit,
              r.closing.debit,
              r.closing.credit,
              r.transactions.count,
            ]),
            [
              "",
              `Grand Total (${filteredRows.length} Ledgers)`,
              "",
              "",
              filteredTotals.opDr,
              filteredTotals.opCr,
              filteredTotals.txDr,
              filteredTotals.txCr,
              filteredTotals.clDr,
              filteredTotals.clCr,
              filteredRows.reduce((s, r) => s + r.transactions.count, 0),
            ],
          ],
          boldLastRow: true,
        },
        {
          name: "Ledger Entries",
          headers: [
            "Date",
            "Voucher #",
            "Account Code",
            "Ledger Account",
            "Group",
            "Source",
            "Description / Reference",
            "Debit (₹)",
            "Credit (₹)",
          ],
          rows: [
            ...filteredEntries.map((e) => [
              e.date,
              e.entryNumber,
              e.accountCode,
              e.accountName,
              e.groupLabel,
              e.sourceType,
              e.reference ? `${e.description} (${e.reference})` : e.description,
              e.debit,
              e.credit,
            ]),
            [
              "",
              "",
              "",
              `Total (${filteredEntries.length} Entries)`,
              "",
              "",
              "",
              txTabTotals.dr,
              txTabTotals.cr,
            ],
          ],
          boldLastRow: true,
        },
      ]);
      return;
    }

    downloadExcelXlsx(`ledger-entries-${data.startDate}-to-${data.endDate}.xlsx`, [
      {
        name: "Ledger Entries",
        headers: [
          "Date",
          "Voucher #",
          "Account Code",
          "Ledger Account",
          "Group",
          "Source",
          "Description / Reference",
          "Debit (₹)",
          "Credit (₹)",
        ],
        rows: [
          ...filteredEntries.map((e) => [
            e.date,
            e.entryNumber,
            e.accountCode,
            e.accountName,
            e.groupLabel,
            e.sourceType,
            e.reference ? `${e.description} (${e.reference})` : e.description,
            e.debit,
            e.credit,
          ]),
          [
            "",
            "",
            "",
            `Total (${filteredEntries.length} Entries)`,
            "",
            "",
            "",
            txTabTotals.dr,
            txTabTotals.cr,
          ],
        ],
        boldLastRow: true,
      },
    ]);
  };

  const handleExportPdf = () => {
    if (!data) return;
    if (activeTab === "SUMMARY") {
      exportLedgerPdf({
        title: "Ledger Summary Statement",
        subtitle: periodLabel,
        meta: [
          {
            label: "Opening Balance",
            value: `Dr ${fmt(filteredTotals.opDr)} / Cr ${fmt(filteredTotals.opCr)}`,
          },
          {
            label: "Transactions of the Year",
            value: `Dr ${fmt(filteredTotals.txDr)} / Cr ${fmt(filteredTotals.txCr)}`,
          },
          {
            label: "Closing Balance",
            value: `Dr ${fmt(filteredTotals.clDr)} / Cr ${fmt(filteredTotals.clCr)}`,
          },
        ],
        columns: [
          { label: "Code", width: 8 },
          { label: "Ledger Account", width: 22 },
          { label: "Group", width: 14 },
          { label: "Opening Balance", align: "right", width: 14 },
          { label: "Year Debit (Dr)", align: "right", width: 14 },
          { label: "Year Credit (Cr)", align: "right", width: 14 },
          { label: "Closing Balance", align: "right", width: 14 },
        ],
        rows: filteredRows.map((r) => [
          r.code,
          `${r.name} (${r.subgroupLabel})`,
          r.groupLabel,
          fmtSignedSide(r.opening),
          r.transactions.debit > 0 ? fmt(r.transactions.debit) : "—",
          r.transactions.credit > 0 ? fmt(r.transactions.credit) : "—",
          fmtSignedSide(r.closing),
        ]),
        footerRow: [
          "",
          `Grand Total (${filteredRows.length} Ledgers)`,
          "",
          `Dr ${fmt(filteredTotals.opDr)} / Cr ${fmt(filteredTotals.opCr)}`,
          fmt(filteredTotals.txDr),
          fmt(filteredTotals.txCr),
          `Dr ${fmt(filteredTotals.clDr)} / Cr ${fmt(filteredTotals.clCr)}`,
        ],
      });
      return;
    }

    exportLedgerPdf({
      title: "Ledger Entries Register",
      subtitle: periodLabel,
      meta: [
        { label: "Entries Shown", value: String(filteredEntries.length) },
        { label: "Total Debit (Dr)", value: fmt(txTabTotals.dr) },
        { label: "Total Credit (Cr)", value: fmt(txTabTotals.cr) },
      ],
      columns: [
        { label: "Date", width: 10 },
        { label: "Voucher #", width: 12 },
        { label: "Ledger Account", width: 20 },
        { label: "Group", width: 12 },
        { label: "Type", width: 8 },
        { label: "Particulars / Ref", width: 18 },
        { label: "Debit (Dr)", align: "right", width: 10 },
        { label: "Credit (Cr)", align: "right", width: 10 },
      ],
      rows: filteredEntries.map((e) => [
        fmtDate(e.date),
        e.entryNumber,
        `${e.accountCode} - ${e.accountName}`,
        e.groupLabel,
        e.sourceType,
        e.reference ? `${e.description} (${e.reference})` : e.description,
        e.debit > 0 ? fmt(e.debit) : "—",
        e.credit > 0 ? fmt(e.credit) : "—",
      ]),
      footerRow: [
        "",
        "",
        `Total (${filteredEntries.length} Entries)`,
        "",
        "",
        "",
        fmt(txTabTotals.dr),
        fmt(txTabTotals.cr),
      ],
    });
  };

  const handleExportSingleLedger = (row: LedgerSummaryRow, format: "xlsx" | "pdf") => {
    if (!data) return;
    const rowEntries = entriesByAccount.get(row.id) || [];
    const isDrNormal = row.type === "ASSET" || row.type === "EXPENSE";
    let runningSigned = row.opening.signed;

    const statementRows = rowEntries.map((entry) => {
      runningSigned += entry.signedDelta;
      const isDrSide = isDrNormal ? runningSigned >= 0 : runningSigned < 0;
      const absRun = Math.abs(runningSigned);
      const runLabel = absRun < 0.01 ? "₹0" : `${fmt(absRun)} ${isDrSide ? "Dr" : "Cr"}`;
      return {
        date: entry.date,
        entryNumber: entry.entryNumber,
        sourceType: entry.sourceType,
        particulars: entry.reference ? `${entry.description} (${entry.reference})` : entry.description,
        debit: entry.debit,
        credit: entry.credit,
        runLabel,
      };
    });

    if (format === "xlsx") {
      downloadExcelXlsx(
        `ledger-${row.code}-${row.name.replace(/[^a-z0-9]+/gi, "-").toLowerCase()}-${data.startDate}.xlsx`,
        [
          {
            name: `${row.code} Statement`,
            headers: [
              "Date",
              "Voucher #",
              "Type",
              "Particulars / Reference",
              "Debit (₹)",
              "Credit (₹)",
              "Running Balance",
            ],
            rows: [
              [
                data.startDate,
                "",
                "OPENING",
                "Opening Balance b/f",
                row.opening.debit,
                row.opening.credit,
                fmtSignedSide(row.opening),
              ],
              ...statementRows.map((s) => [
                s.date,
                s.entryNumber,
                s.sourceType,
                s.particulars,
                s.debit,
                s.credit,
                s.runLabel,
              ]),
              [
                data.endDate,
                "",
                "CLOSING",
                "Closing Balance c/f",
                row.transactions.debit,
                row.transactions.credit,
                fmtSignedSide(row.closing),
              ],
            ],
            boldLastRow: true,
          },
        ]
      );
      return;
    }

    exportLedgerPdf({
      title: `Ledger Account Statement — ${row.code} ${row.name}`,
      subtitle: `${row.groupLabel} · ${row.subgroupLabel} | ${periodLabel}`,
      meta: [
        { label: "Opening Balance", value: fmtSignedSide(row.opening) },
        { label: "Total Debit (Year)", value: fmt(row.transactions.debit) },
        { label: "Total Credit (Year)", value: fmt(row.transactions.credit) },
        { label: "Closing Balance", value: fmtSignedSide(row.closing) },
      ],
      columns: [
        { label: "Date", width: 12 },
        { label: "Voucher #", width: 14 },
        { label: "Type", width: 10 },
        { label: "Particulars / Reference", width: 28 },
        { label: "Debit (Dr)", align: "right", width: 12 },
        { label: "Credit (Cr)", align: "right", width: 12 },
        { label: "Running Bal", align: "right", width: 12 },
      ],
      rows: [
        [
          fmtDate(data.startDate),
          "—",
          "OPENING",
          "Opening Balance b/f",
          row.opening.debit > 0 ? fmt(row.opening.debit) : "—",
          row.opening.credit > 0 ? fmt(row.opening.credit) : "—",
          fmtSignedSide(row.opening),
        ],
        ...statementRows.map((s) => [
          fmtDate(s.date),
          s.entryNumber,
          s.sourceType,
          s.particulars,
          s.debit > 0 ? fmt(s.debit) : "—",
          s.credit > 0 ? fmt(s.credit) : "—",
          s.runLabel,
        ]),
      ],
      footerRow: [
        fmtDate(data.endDate),
        "—",
        "CLOSING",
        "Closing Balance c/f",
        row.transactions.debit > 0 ? fmt(row.transactions.debit) : "—",
        row.transactions.credit > 0 ? fmt(row.transactions.credit) : "—",
        fmtSignedSide(row.closing),
      ],
    });
  };

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2 flex-wrap">
            <div className="flex h-7 w-7 items-center justify-center rounded-lg bg-emerald-500/10 text-emerald-500">
              <BookOpenCheck className="h-4 w-4" />
            </div>
            <h1 className="text-xl font-bold tracking-tight text-slate-900 dark:text-white">
              Ledger Summary
            </h1>
            {data && (
              <span className="px-2 py-0.5 rounded-full text-[10px] font-semibold bg-cyan-500/10 text-cyan-400 border border-cyan-500/20">
                {data.fiscalYear === "CUSTOM"
                  ? `${fmtDate(data.startDate)} – ${fmtDate(data.endDate)}`
                  : `FY ${data.fiscalYear}`}
              </span>
            )}
          </div>
          <p className="text-xs text-slate-400 mt-1">
            Common panel showing Opening Balance, Transactions of the Year, and Closing Balance for every ledger.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {/* FY Selector */}
          <div className="flex items-center gap-1.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0c101c] px-2.5 py-1.5">
            <Calendar className="h-3.5 w-3.5 text-slate-400" />
            <select
              value={selectedFy}
              onChange={(e) => setSelectedFy(e.target.value)}
              className="bg-transparent text-xs font-semibold text-slate-900 dark:text-white outline-none"
            >
              {(data?.availableYears || []).map((y) => (
                <option key={y.value} value={y.value} className="bg-white dark:bg-slate-900">
                  {y.label}
                </option>
              ))}
              <option value="CUSTOM" className="bg-white dark:bg-slate-900">
                Custom Range
              </option>
            </select>
          </div>

          {selectedFy === "CUSTOM" && (
            <div className="flex items-center gap-1.5">
              <input
                type="date"
                value={customStart}
                onChange={(e) => setCustomStart(e.target.value)}
                className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0c101c] px-2 py-1.5 text-xs text-slate-900 dark:text-white"
              />
              <span className="text-xs text-slate-400">to</span>
              <input
                type="date"
                value={customEnd}
                onChange={(e) => setCustomEnd(e.target.value)}
                className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0c101c] px-2 py-1.5 text-xs text-slate-900 dark:text-white"
              />
            </div>
          )}

          <button
            onClick={() => setCreateLedgerOpen(true)}
            className="flex items-center gap-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 px-3 py-1.5 text-xs font-semibold text-white transition-colors"
          >
            <Plus className="h-3.5 w-3.5" />
            <span>Add Ledger</span>
          </button>

          <button
            onClick={() => openEditOpening()}
            disabled={!data || data.rows.length === 0}
            className="flex items-center gap-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-50 px-3 py-1.5 text-xs font-semibold text-slate-700 dark:text-slate-200 transition-colors"
          >
            <Edit3 className="h-3.5 w-3.5" />
            <span>Opening Balance</span>
          </button>

          <button
            onClick={handleExportExcel}
            disabled={!data}
            className="flex items-center gap-1.5 rounded-lg border border-emerald-500/30 bg-emerald-500/10 hover:bg-emerald-500/20 disabled:opacity-50 px-3 py-1.5 text-xs font-semibold text-emerald-500 dark:text-emerald-400 transition-colors"
            title="Export to Excel (.xlsx)"
          >
            <FileSpreadsheet className="h-3.5 w-3.5" />
            <span>Excel</span>
          </button>

          <button
            onClick={handleExportPdf}
            disabled={!data}
            className="flex items-center gap-1.5 rounded-lg border border-rose-500/30 bg-rose-500/10 hover:bg-rose-500/20 disabled:opacity-50 px-3 py-1.5 text-xs font-semibold text-rose-500 dark:text-rose-400 transition-colors"
            title="Export to PDF"
          >
            <FileText className="h-3.5 w-3.5" />
            <span>PDF</span>
          </button>
        </div>
      </div>

      {/* 3-Part Summary Strip: Opening Balance | Transactions of the Year | Closing Balance */}
      {data && (
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0c101c] p-4">
            <div className="flex items-center justify-between mb-2">
              <span className="text-[11px] font-bold uppercase tracking-wider text-slate-400">
                Opening Balance
              </span>
              {data.totals.openingBalanced ? (
                <span className="inline-flex items-center gap-1 text-[10px] font-semibold text-emerald-400">
                  <CheckCircle2 className="h-3 w-3" /> Balanced
                </span>
              ) : (
                <span className="inline-flex items-center gap-1 text-[10px] font-semibold text-amber-400">
                  <AlertTriangle className="h-3 w-3" /> Diff {fmt(data.totals.openingDiff)}
                </span>
              )}
            </div>
            <div className="flex items-baseline justify-between gap-3">
              <div>
                <div className="text-[10px] text-slate-500 uppercase">Total Dr</div>
                <div className="text-base font-bold font-mono text-slate-900 dark:text-white">
                  {fmt(data.totals.openingDebit)}
                </div>
              </div>
              <div className="text-right">
                <div className="text-[10px] text-slate-500 uppercase">Total Cr</div>
                <div className="text-base font-bold font-mono text-slate-900 dark:text-white">
                  {fmt(data.totals.openingCredit)}
                </div>
              </div>
            </div>
            <div className="text-[10px] text-slate-500 mt-1.5 font-mono">
              As of {fmtDate(data.startDate)}
            </div>
          </div>

          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0c101c] p-4">
            <div className="flex items-center justify-between mb-2">
              <span className="text-[11px] font-bold uppercase tracking-wider text-slate-400">
                Transactions of the Year
              </span>
              <span className="text-[10px] font-semibold text-cyan-400">
                {data.totals.txCount} {data.totals.txCount === 1 ? "line" : "lines"}
              </span>
            </div>
            <div className="flex items-baseline justify-between gap-3">
              <div>
                <div className="text-[10px] text-slate-500 uppercase">Total Dr</div>
                <div className="text-base font-bold font-mono text-slate-900 dark:text-white">
                  {fmt(data.totals.txDebit)}
                </div>
              </div>
              <div className="text-right">
                <div className="text-[10px] text-slate-500 uppercase">Total Cr</div>
                <div className="text-base font-bold font-mono text-slate-900 dark:text-white">
                  {fmt(data.totals.txCredit)}
                </div>
              </div>
            </div>
            <div className="text-[10px] text-slate-500 mt-1.5 font-mono">
              {fmtDate(data.startDate)} – {fmtDate(data.endDate)}
            </div>
          </div>

          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0c101c] p-4">
            <div className="flex items-center justify-between mb-2">
              <span className="text-[11px] font-bold uppercase tracking-wider text-slate-400">
                Closing Balance
              </span>
              {data.totals.closingBalanced ? (
                <span className="inline-flex items-center gap-1 text-[10px] font-semibold text-emerald-400">
                  <CheckCircle2 className="h-3 w-3" /> Dr = Cr
                </span>
              ) : (
                <span className="inline-flex items-center gap-1 text-[10px] font-semibold text-amber-400">
                  <AlertTriangle className="h-3 w-3" /> Diff {fmt(data.totals.closingDiff)}
                </span>
              )}
            </div>
            <div className="flex items-baseline justify-between gap-3">
              <div>
                <div className="text-[10px] text-slate-500 uppercase">Total Dr</div>
                <div className="text-base font-bold font-mono text-emerald-500">
                  {fmt(data.totals.closingDebit)}
                </div>
              </div>
              <div className="text-right">
                <div className="text-[10px] text-slate-500 uppercase">Total Cr</div>
                <div className="text-base font-bold font-mono text-emerald-500">
                  {fmt(data.totals.closingCredit)}
                </div>
              </div>
            </div>
            <div className="text-[10px] text-slate-500 mt-1.5 font-mono">
              As of {fmtDate(data.endDate)}
            </div>
          </div>
        </div>
      )}

      {error && (
        <div className="p-3 rounded-lg bg-rose-500/10 border border-rose-500/30 text-xs text-rose-400">
          {error}
        </div>
      )}

      {/* Common Unified Panel */}
      <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0c101c] overflow-hidden shadow-xs">
        {/* Panel Tabs & Filters */}
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 p-3 border-b border-slate-200 dark:border-slate-800">
          <div className="flex items-center gap-1 rounded-lg bg-slate-100 dark:bg-slate-900 p-1 w-fit">
            <button
              onClick={() => setActiveTab("SUMMARY")}
              className={cn(
                "flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-semibold transition-colors",
                activeTab === "SUMMARY"
                  ? "bg-emerald-600 text-white shadow-xs"
                  : "text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white"
              )}
            >
              <Layers className="h-3.5 w-3.5" />
              <span>Opening · Year · Closing</span>
            </button>
            <button
              onClick={() => setActiveTab("TRANSACTIONS")}
              className={cn(
                "flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-semibold transition-colors",
                activeTab === "TRANSACTIONS"
                  ? "bg-emerald-600 text-white shadow-xs"
                  : "text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white"
              )}
            >
              <ArrowLeftRight className="h-3.5 w-3.5" />
              <span>Ledger Entries ({data?.totals.txCount ?? 0})</span>
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="relative">
              <Search className="absolute left-2.5 top-2 h-3.5 w-3.5 text-slate-400" />
              <input
                type="text"
                placeholder={
                  activeTab === "SUMMARY"
                    ? "Search ledger, code, group..."
                    : "Search voucher, ledger, ref..."
                }
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                className="w-56 pl-8 pr-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900 text-xs text-slate-900 dark:text-white outline-none"
              />
            </div>

            <select
              value={groupFilter}
              onChange={(e) => {
                setGroupFilter(e.target.value);
                setSubgroupFilter("ALL");
              }}
              className="px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900 text-xs text-slate-900 dark:text-white outline-none"
            >
              <option value="ALL">All Groups</option>
              {ACCOUNT_GROUPS.map((g) => (
                <option key={g.id} value={g.id}>
                  {g.label}
                </option>
              ))}
            </select>

            {activeTab === "TRANSACTIONS" && (
              <select
                value={accountFilter}
                onChange={(e) => setAccountFilter(e.target.value)}
                className="px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900 text-xs text-slate-900 dark:text-white outline-none max-w-[190px]"
              >
                <option value="ALL">All Ledgers</option>
                {(data?.rows || []).map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.code} - {r.name}
                  </option>
                ))}
              </select>
            )}

            <button
              onClick={() => setShowAdvancedFilters((prev) => !prev)}
              className={cn(
                "inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border text-xs font-semibold transition-colors",
                showAdvancedFilters || activeFilterChips.length > 0
                  ? "border-cyan-500/40 bg-cyan-500/10 text-cyan-400"
                  : "border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
              )}
            >
              <SlidersHorizontal className="h-3.5 w-3.5" />
              <span>Advanced Filters</span>
              {activeFilterChips.length > 0 && (
                <span className="px-1.5 py-0.2 rounded-full bg-cyan-500 text-slate-950 text-[10px] font-bold">
                  {activeFilterChips.length}
                </span>
              )}
            </button>
          </div>
        </div>

        {/* Collapsible Advanced Filters Drawer */}
        {showAdvancedFilters && (
          <div className="p-4 border-b border-slate-200 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-950/60 space-y-3">
            {/* Quick Date Presets */}
            {activeTab === "TRANSACTIONS" && (
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400 mr-1">
                  Quick Dates:
                </span>
                {[
                  { id: "TODAY", label: "Today" },
                  { id: "THIS_WEEK", label: "This Week" },
                  { id: "THIS_MONTH", label: "This Month" },
                  { id: "LAST_MONTH", label: "Last Month" },
                  { id: "THIS_QUARTER", label: "This Quarter" },
                  { id: "FULL_FY", label: "Full FY" },
                ].map((preset) => (
                  <button
                    key={preset.id}
                    type="button"
                    onClick={() => applyDatePreset(preset.id as any)}
                    className="px-2.5 py-1 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 hover:border-emerald-500/40 text-[11px] font-medium text-slate-600 dark:text-slate-300 transition-colors"
                  >
                    {preset.label}
                  </button>
                ))}
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
              <div>
                <label className="block text-[10px] font-semibold uppercase text-slate-400 mb-1">
                  Sub-Group
                </label>
                <select
                  value={subgroupFilter}
                  onChange={(e) => setSubgroupFilter(e.target.value)}
                  className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-white outline-none"
                >
                  <option value="ALL">All Sub-Groups</option>
                  {availableSubgroups.map((s) => (
                    <option key={s.value} value={s.value}>
                      {s.label}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-[10px] font-semibold uppercase text-slate-400 mb-1">
                  {activeTab === "TRANSACTIONS" ? "Entry Side (Dr / Cr)" : "Closing Balance Side"}
                </label>
                <select
                  value={sideFilter}
                  onChange={(e) => setSideFilter(e.target.value as "ALL" | "DR" | "CR")}
                  className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-white outline-none"
                >
                  <option value="ALL">All (Debit &amp; Credit)</option>
                  <option value="DR">Debit Only (Dr)</option>
                  <option value="CR">Credit Only (Cr)</option>
                </select>
              </div>

              <div>
                <label className="block text-[10px] font-semibold uppercase text-slate-400 mb-1">
                  {activeTab === "TRANSACTIONS" ? "Min Amount (₹)" : "Min Closing Bal (₹)"}
                </label>
                <input
                  type="number"
                  min="0"
                  step="any"
                  placeholder="0"
                  value={minAmount}
                  onChange={(e) => setMinAmount(e.target.value)}
                  className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-white font-mono outline-none"
                />
              </div>

              <div>
                <label className="block text-[10px] font-semibold uppercase text-slate-400 mb-1">
                  {activeTab === "TRANSACTIONS" ? "Max Amount (₹)" : "Max Closing Bal (₹)"}
                </label>
                <input
                  type="number"
                  min="0"
                  step="any"
                  placeholder="No limit"
                  value={maxAmount}
                  onChange={(e) => setMaxAmount(e.target.value)}
                  className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-white font-mono outline-none"
                />
              </div>

              {activeTab === "TRANSACTIONS" ? (
                <>
                  <div>
                    <label className="block text-[10px] font-semibold uppercase text-slate-400 mb-1">
                      From Date
                    </label>
                    <input
                      type="date"
                      value={entryDateFrom}
                      onChange={(e) => setEntryDateFrom(e.target.value)}
                      className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-white outline-none"
                    />
                  </div>

                  <div>
                    <label className="block text-[10px] font-semibold uppercase text-slate-400 mb-1">
                      To Date
                    </label>
                    <input
                      type="date"
                      value={entryDateTo}
                      onChange={(e) => setEntryDateTo(e.target.value)}
                      className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-white outline-none"
                    />
                  </div>

                  <div>
                    <label className="block text-[10px] font-semibold uppercase text-slate-400 mb-1">
                      Voucher / Source Type
                    </label>
                    <select
                      value={sourceTypeFilter}
                      onChange={(e) => setSourceTypeFilter(e.target.value)}
                      className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-white outline-none"
                    >
                      <option value="ALL">All Voucher Types</option>
                      {availableSourceTypes.map((st) => (
                        <option key={st} value={st}>
                          {st.replace(/_/g, " ")}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <label className="block text-[10px] font-semibold uppercase text-slate-400 mb-1">
                      Voucher # / Reference
                    </label>
                    <input
                      type="text"
                      placeholder="e.g. JRN-, INV-2026"
                      value={voucherQuery}
                      onChange={(e) => setVoucherQuery(e.target.value)}
                      className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-white font-mono outline-none"
                    />
                  </div>
                </>
              ) : (
                <>
                  <div className="flex items-end gap-4 sm:col-span-2 pb-1">
                    <label className="flex items-center gap-1.5 text-xs text-slate-300 cursor-pointer select-none">
                      <input
                        type="checkbox"
                        checked={hideZero}
                        onChange={(e) => setHideZero(e.target.checked)}
                        className="rounded border-slate-600 accent-emerald-500"
                      />
                      Hide zero balances
                    </label>
                    <label className="flex items-center gap-1.5 text-xs text-slate-300 cursor-pointer select-none">
                      <input
                        type="checkbox"
                        checked={hasEntriesOnly}
                        onChange={(e) => setHasEntriesOnly(e.target.checked)}
                        className="rounded border-slate-600 accent-emerald-500"
                      />
                      With entries only
                    </label>
                  </div>
                </>
              )}
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-200 dark:border-slate-800/80">
              <div className="flex items-center gap-2 text-xs">
                <span className="text-[10px] font-semibold uppercase text-slate-400">Sort By:</span>
                {activeTab === "TRANSACTIONS" ? (
                  <select
                    value={sortBy}
                    onChange={(e) => setSortBy(e.target.value as any)}
                    className="px-2 py-1 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs text-slate-900 dark:text-white outline-none"
                  >
                    <option value="DATE_DESC">Date (Newest First)</option>
                    <option value="DATE_ASC">Date (Oldest First)</option>
                    <option value="AMOUNT_DESC">Amount (High → Low)</option>
                    <option value="AMOUNT_ASC">Amount (Low → High)</option>
                    <option value="VOUCHER">Voucher #</option>
                  </select>
                ) : (
                  <select
                    value={summarySortBy}
                    onChange={(e) => setSummarySortBy(e.target.value as any)}
                    className="px-2 py-1 rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs text-slate-900 dark:text-white outline-none"
                  >
                    <option value="CODE">Account Code</option>
                    <option value="NAME">Ledger Name (A–Z)</option>
                    <option value="CLOSING_DESC">Closing Balance (High → Low)</option>
                    <option value="ENTRIES_DESC">Most Entries</option>
                  </select>
                )}
                <span className="text-[11px] text-slate-400 ml-2 font-mono">
                  {activeTab === "TRANSACTIONS"
                    ? `Showing ${filteredEntries.length} of ${data?.entries.length ?? 0} entries`
                    : `Showing ${filteredRows.length} of ${data?.rows.length ?? 0} ledgers`}
                </span>
              </div>

              <button
                type="button"
                onClick={resetAllFilters}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-xs font-semibold text-slate-400 hover:text-rose-400 hover:bg-rose-500/10 transition-colors"
              >
                <RotateCcw className="h-3 w-3" />
                Reset All Filters
              </button>
            </div>
          </div>
        )}

        {/* Active Filter Chips Strip */}
        {activeFilterChips.length > 0 && (
          <div className="flex flex-wrap items-center gap-1.5 px-3 py-2 border-b border-slate-200 dark:border-slate-800 bg-slate-50/40 dark:bg-slate-900/30">
            <span className="text-[10px] font-bold uppercase text-slate-400 mr-1">Active:</span>
            {activeFilterChips.map((chip) => (
              <span
                key={chip.key}
                className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-cyan-500/10 border border-cyan-500/20 text-[10px] font-semibold text-cyan-400"
              >
                {chip.label}
                <button
                  type="button"
                  onClick={chip.onRemove}
                  className="hover:text-white"
                  aria-label={`Remove ${chip.label}`}
                >
                  <X className="h-2.5 w-2.5" />
                </button>
              </span>
            ))}
            <button
              type="button"
              onClick={resetAllFilters}
              className="ml-auto text-[10px] font-semibold text-rose-400 hover:text-rose-300"
            >
              Clear All
            </button>
          </div>
        )}

        {/* Table Content */}
        {loading ? (
          <div className="py-16 text-center text-slate-400">
            <Loader2 className="h-6 w-6 animate-spin mx-auto text-emerald-500 mb-2" />
            <span className="text-xs">Loading Opening, Transactions &amp; Closing Balances...</span>
          </div>
        ) : activeTab === "SUMMARY" ? (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 dark:bg-slate-900/60 text-slate-400 uppercase text-[10px] font-semibold border-b border-slate-200 dark:border-slate-800">
                <tr>
                  <th className="py-3 px-3 w-8"></th>
                  <th className="py-3 px-2">Code</th>
                  <th className="py-3 px-3">Ledger Account</th>
                  <th className="py-3 px-3">Group</th>
                  <th className="py-3 px-3 text-right">Opening Balance</th>
                  <th className="py-3 px-3 text-right">Year Debit (Dr)</th>
                  <th className="py-3 px-3 text-right">Year Credit (Cr)</th>
                  <th className="py-3 px-3 text-right">Closing Balance</th>
                  <th className="py-3 px-3 text-center w-24">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800/60">
                {filteredRows.length === 0 ? (
                  <tr>
                    <td colSpan={9} className="py-12 text-center text-slate-400">
                      No ledger accounts match the selected filters.
                    </td>
                  </tr>
                ) : (
                  filteredRows.map((row) => {
                    const isExpanded = expandedId === row.id;
                    const rowEntries = entriesByAccount.get(row.id) || [];
                    const isDrNormal = row.type === "ASSET" || row.type === "EXPENSE";
                    let runningSigned = row.opening.signed;

                    return (
                      <React.Fragment key={row.id}>
                        <tr
                          onClick={() => setExpandedId(isExpanded ? null : row.id)}
                          className={cn(
                            "cursor-pointer transition-colors hover:bg-slate-50 dark:hover:bg-slate-900/40",
                            isExpanded && "bg-slate-50 dark:bg-slate-900/50"
                          )}
                        >
                          <td className="py-3 px-3 text-slate-400">
                            {isExpanded ? (
                              <ChevronDown className="h-3.5 w-3.5 text-emerald-500" />
                            ) : (
                              <ChevronRight className="h-3.5 w-3.5" />
                            )}
                          </td>
                          <td className="py-3 px-2 font-mono font-bold text-emerald-600 dark:text-emerald-400">
                            {row.code}
                          </td>
                          <td className="py-3 px-3">
                            <div className="flex items-center gap-2">
                              <span className="font-semibold text-slate-900 dark:text-white">
                                {row.name}
                              </span>
                              {row.transactions.count > 0 && (
                                <span className="px-1.5 py-0.5 rounded bg-cyan-500/10 text-cyan-400 text-[9px] font-semibold">
                                  {row.transactions.count}{" "}
                                  {row.transactions.count === 1 ? "entry" : "entries"}
                                </span>
                              )}
                            </div>
                            <div className="text-[10px] text-slate-400">{row.subgroupLabel}</div>
                          </td>
                          <td className="py-3 px-3">
                            <span
                              className={cn(
                                "px-2 py-0.5 rounded text-[10px] font-semibold uppercase whitespace-nowrap",
                                groupBadgeClass(row.type)
                              )}
                            >
                              {row.groupLabel}
                            </span>
                          </td>
                          <td className="py-3 px-3 text-right font-mono text-slate-700 dark:text-slate-300 whitespace-nowrap">
                            {fmtSignedSide(row.opening)}
                          </td>
                          <td className="py-3 px-3 text-right font-mono text-slate-700 dark:text-slate-300 whitespace-nowrap">
                            {row.transactions.debit > 0 ? fmt(row.transactions.debit) : "—"}
                          </td>
                          <td className="py-3 px-3 text-right font-mono text-slate-700 dark:text-slate-300 whitespace-nowrap">
                            {row.transactions.credit > 0 ? fmt(row.transactions.credit) : "—"}
                          </td>
                          <td className="py-3 px-3 text-right font-mono font-bold text-slate-900 dark:text-white whitespace-nowrap">
                            {fmtSignedSide(row.closing)}
                          </td>
                          <td className="py-3 px-3 text-center">
                            <div className="inline-flex items-center gap-1">
                              <button
                                onClick={(e) => {
                                  e.stopPropagation();
                                  setViewingLedgerRow(row);
                                }}
                                className="inline-flex items-center gap-1 px-2 py-1 rounded text-[11px] font-semibold text-cyan-400 hover:bg-cyan-500/10 transition-colors"
                                title="View Ledger Entries"
                              >
                                <Eye className="h-3.5 w-3.5" />
                                <span className="hidden sm:inline">View</span>
                              </button>
                              <button
                                onClick={(e) => {
                                  e.stopPropagation();
                                  openEditOpening(row);
                                }}
                                className="p-1.5 rounded text-slate-400 hover:text-emerald-400 hover:bg-emerald-500/10 transition-colors"
                                title="Edit Opening Balance"
                              >
                                <Edit3 className="h-3.5 w-3.5" />
                              </button>
                            </div>
                          </td>
                        </tr>

                        {isExpanded && (
                          <tr>
                            <td colSpan={9} className="bg-slate-50/80 dark:bg-slate-950/50 px-6 py-4">
                              <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0c101c] overflow-hidden">
                                <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5 border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/60">
                                  <div className="text-xs font-bold text-slate-900 dark:text-white">
                                    {row.code} — {row.name}{" "}
                                    <span className="font-normal text-slate-400">
                                      ({rowEntries.length} transactions in period)
                                    </span>
                                  </div>
                                  <div className="flex flex-wrap items-center gap-3">
                                    <div className="text-[11px] font-mono text-slate-400">
                                      Opening:{" "}
                                      <span className="text-slate-200 font-semibold">
                                        {fmtSignedSide(row.opening)}
                                      </span>
                                      {"  |  "}
                                      Closing:{" "}
                                      <span className="text-emerald-400 font-semibold">
                                        {fmtSignedSide(row.closing)}
                                      </span>
                                    </div>
                                    <div className="flex items-center gap-1.5">
                                      <button
                                        onClick={(e) => {
                                          e.stopPropagation();
                                          handleExportSingleLedger(row, "xlsx");
                                        }}
                                        className="inline-flex items-center gap-1 px-2 py-1 rounded-md border border-emerald-500/30 bg-emerald-500/10 hover:bg-emerald-500/20 text-[10px] font-semibold text-emerald-400 transition-colors"
                                        title="Export this ledger statement to Excel"
                                      >
                                        <FileSpreadsheet className="h-3 w-3" />
                                        Excel
                                      </button>
                                      <button
                                        onClick={(e) => {
                                          e.stopPropagation();
                                          handleExportSingleLedger(row, "pdf");
                                        }}
                                        className="inline-flex items-center gap-1 px-2 py-1 rounded-md border border-rose-500/30 bg-rose-500/10 hover:bg-rose-500/20 text-[10px] font-semibold text-rose-400 transition-colors"
                                        title="Export this ledger statement to PDF"
                                      >
                                        <FileText className="h-3 w-3" />
                                        PDF
                                      </button>
                                    </div>
                                  </div>
                                </div>

                                <table className="w-full text-left text-[11px]">
                                  <thead className="text-[10px] uppercase text-slate-400 border-b border-slate-200 dark:border-slate-800">
                                    <tr>
                                      <th className="py-2 px-3">Date</th>
                                      <th className="py-2 px-3">Voucher #</th>
                                      <th className="py-2 px-3">Type</th>
                                      <th className="py-2 px-3">Particulars / Reference</th>
                                      <th className="py-2 px-3 text-right">Debit (Dr)</th>
                                      <th className="py-2 px-3 text-right">Credit (Cr)</th>
                                      <th className="py-2 px-3 text-right">Running Bal</th>
                                    </tr>
                                  </thead>
                                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800/40">
                                    <tr className="bg-slate-50/50 dark:bg-slate-900/30 font-semibold">
                                      <td className="py-2 px-3 font-mono text-slate-400">
                                        {fmtDate(data?.startDate || "")}
                                      </td>
                                      <td className="py-2 px-3 text-slate-400">—</td>
                                      <td className="py-2 px-3 text-slate-400">OPENING</td>
                                      <td className="py-2 px-3 text-slate-200">Opening Balance b/f</td>
                                      <td className="py-2 px-3 text-right font-mono">
                                        {row.opening.debit > 0 ? fmt(row.opening.debit) : "—"}
                                      </td>
                                      <td className="py-2 px-3 text-right font-mono">
                                        {row.opening.credit > 0 ? fmt(row.opening.credit) : "—"}
                                      </td>
                                      <td className="py-2 px-3 text-right font-mono text-slate-200">
                                        {fmtSignedSide(row.opening)}
                                      </td>
                                    </tr>

                                    {rowEntries.length === 0 ? (
                                      <tr>
                                        <td colSpan={7} className="py-5 text-center text-slate-400">
                                          No transactions posted for this ledger in the selected period.
                                        </td>
                                      </tr>
                                    ) : (
                                      rowEntries.map((entry) => {
                                        runningSigned += entry.signedDelta;
                                        const isDrSide = isDrNormal
                                          ? runningSigned >= 0
                                          : runningSigned < 0;
                                        const absRun = Math.abs(runningSigned);
                                        return (
                                          <tr
                                            key={entry.id}
                                            className="hover:bg-slate-50 dark:hover:bg-slate-900/30"
                                          >
                                            <td className="py-2 px-3 font-mono text-slate-400 whitespace-nowrap">
                                              {fmtDate(entry.date)}
                                            </td>
                                            <td className="py-2 px-3 font-mono font-semibold text-cyan-400 whitespace-nowrap">
                                              {entry.entryNumber}
                                            </td>
                                            <td className="py-2 px-3">
                                              <span className="px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-[9px] font-semibold text-slate-400 uppercase">
                                                {entry.sourceType}
                                              </span>
                                            </td>
                                            <td className="py-2 px-3 text-slate-300">
                                              {entry.description}
                                              {entry.reference && (
                                                <span className="ml-1.5 text-slate-500 font-mono text-[10px]">
                                                  ({entry.reference})
                                                </span>
                                              )}
                                            </td>
                                            <td className="py-2 px-3 text-right font-mono text-slate-200 whitespace-nowrap">
                                              {entry.debit > 0 ? fmt(entry.debit) : "—"}
                                            </td>
                                            <td className="py-2 px-3 text-right font-mono text-slate-200 whitespace-nowrap">
                                              {entry.credit > 0 ? fmt(entry.credit) : "—"}
                                            </td>
                                            <td className="py-2 px-3 text-right font-mono font-semibold text-slate-200 whitespace-nowrap">
                                              {absRun < 0.01 ? "—" : `${fmt(absRun)} ${isDrSide ? "Dr" : "Cr"}`}
                                            </td>
                                          </tr>
                                        );
                                      })
                                    )}

                                    <tr className="bg-slate-50/80 dark:bg-slate-900/60 font-bold border-t border-slate-200 dark:border-slate-700">
                                      <td className="py-2 px-3 font-mono text-slate-400">
                                        {fmtDate(data?.endDate || "")}
                                      </td>
                                      <td className="py-2 px-3 text-slate-400">—</td>
                                      <td className="py-2 px-3 text-emerald-400">CLOSING</td>
                                      <td className="py-2 px-3 text-slate-900 dark:text-white">
                                        Closing Balance c/f
                                      </td>
                                      <td className="py-2 px-3 text-right font-mono">
                                        {row.transactions.debit > 0 ? fmt(row.transactions.debit) : "—"}
                                      </td>
                                      <td className="py-2 px-3 text-right font-mono">
                                        {row.transactions.credit > 0 ? fmt(row.transactions.credit) : "—"}
                                      </td>
                                      <td className="py-2 px-3 text-right font-mono text-emerald-400">
                                        {fmtSignedSide(row.closing)}
                                      </td>
                                    </tr>
                                  </tbody>
                                </table>
                              </div>
                            </td>
                          </tr>
                        )}
                      </React.Fragment>
                    );
                  })
                )}
              </tbody>
              <tfoot>
                <tr className="border-t-2 border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900/80 font-bold font-mono text-[11px]">
                  <td colSpan={4} className="py-3 px-4 uppercase text-slate-900 dark:text-white">
                    Grand Total ({filteredRows.length} Ledgers)
                  </td>
                  <td className="py-3 px-3 text-right text-slate-900 dark:text-white whitespace-nowrap">
                    <div>Dr {fmt(filteredTotals.opDr)}</div>
                    <div className="text-[10px] text-slate-400">Cr {fmt(filteredTotals.opCr)}</div>
                  </td>
                  <td className="py-3 px-3 text-right text-slate-900 dark:text-white whitespace-nowrap">
                    {fmt(filteredTotals.txDr)}
                  </td>
                  <td className="py-3 px-3 text-right text-slate-900 dark:text-white whitespace-nowrap">
                    {fmt(filteredTotals.txCr)}
                  </td>
                  <td className="py-3 px-3 text-right text-emerald-400 whitespace-nowrap">
                    <div>Dr {fmt(filteredTotals.clDr)}</div>
                    <div className="text-[10px] text-emerald-400/80">Cr {fmt(filteredTotals.clCr)}</div>
                  </td>
                  <td></td>
                </tr>
              </tfoot>
            </table>
          </div>
        ) : (
          /* TRANSACTIONS OF THE YEAR TAB */
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 dark:bg-slate-900/60 text-slate-400 uppercase text-[10px] font-semibold border-b border-slate-200 dark:border-slate-800">
                <tr>
                  <th className="py-3 px-4">Date</th>
                  <th className="py-3 px-3">Voucher #</th>
                  <th className="py-3 px-3">Ledger Account</th>
                  <th className="py-3 px-3">Group</th>
                  <th className="py-3 px-3">Type</th>
                  <th className="py-3 px-3">Description / Reference</th>
                  <th className="py-3 px-3 text-right">Debit (Dr)</th>
                  <th className="py-3 px-3 text-right">Credit (Cr)</th>
                  <th className="py-3 px-4 text-center w-16">View</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800/60">
                {filteredEntries.length === 0 ? (
                  <tr>
                    <td colSpan={9} className="py-12 text-center text-slate-400">
                      No transactions recorded for the selected period and filters.
                    </td>
                  </tr>
                ) : (
                  filteredEntries.map((entry) => (
                    <tr
                      key={entry.id}
                      onClick={() => setViewingVoucherId(entry.journalId)}
                      className="cursor-pointer hover:bg-slate-50 dark:hover:bg-slate-900/40"
                    >
                      <td className="py-2.5 px-4 font-mono text-slate-400 whitespace-nowrap">
                        {fmtDate(entry.date)}
                      </td>
                      <td className="py-2.5 px-3 font-mono font-bold text-cyan-400 whitespace-nowrap">
                        {entry.entryNumber}
                      </td>
                      <td className="py-2.5 px-3">
                        <span className="font-mono text-emerald-500 font-semibold mr-1.5">
                          {entry.accountCode}
                        </span>
                        <span className="font-semibold text-slate-900 dark:text-white">
                          {entry.accountName}
                        </span>
                      </td>
                      <td className="py-2.5 px-3">
                        <span
                          className={cn(
                            "px-2 py-0.5 rounded text-[10px] font-semibold uppercase whitespace-nowrap",
                            groupBadgeClass(entry.accountType)
                          )}
                        >
                          {entry.groupLabel}
                        </span>
                      </td>
                      <td className="py-2.5 px-3">
                        <span className="px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-[10px] font-semibold text-slate-400 uppercase">
                          {entry.sourceType}
                        </span>
                      </td>
                      <td className="py-2.5 px-3 text-slate-400">
                        {entry.description}
                        {entry.reference && (
                          <span className="ml-1.5 text-slate-500 font-mono text-[10px]">
                            ({entry.reference})
                          </span>
                        )}
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono font-semibold text-slate-900 dark:text-white whitespace-nowrap">
                        {entry.debit > 0 ? fmt(entry.debit) : "—"}
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono font-semibold text-slate-900 dark:text-white whitespace-nowrap">
                        {entry.credit > 0 ? fmt(entry.credit) : "—"}
                      </td>
                      <td className="py-2.5 px-4 text-center">
                        <button
                          onClick={(e) => {
                            e.stopPropagation();
                            setViewingVoucherId(entry.journalId);
                          }}
                          className="p-1.5 rounded text-cyan-400 hover:bg-cyan-500/10 transition-colors"
                          title="View Complete Entry Details"
                        >
                          <Eye className="h-3.5 w-3.5" />
                        </button>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
              <tfoot>
                <tr className="border-t-2 border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900/80 font-bold font-mono text-xs">
                  <td colSpan={6} className="py-3 px-4 uppercase text-slate-900 dark:text-white">
                    Total ({filteredEntries.length} Transaction Lines)
                  </td>
                  <td className="py-3 px-3 text-right text-emerald-400 whitespace-nowrap">
                    {fmt(txTabTotals.dr)}
                  </td>
                  <td className="py-3 px-3 text-right text-emerald-400 whitespace-nowrap">
                    {fmt(txTabTotals.cr)}
                  </td>
                  <td></td>
                </tr>
              </tfoot>
            </table>
          </div>
        )}
      </div>

      <CreateLedgerModal
        open={createLedgerOpen}
        defaultGroupId={groupFilter !== "ALL" ? groupFilter : undefined}
        onClose={() => setCreateLedgerOpen(false)}
        onSuccess={fetchSummary}
      />

      {/* View Ledger Entries Modal */}
      {viewingLedgerRow && (() => {
        const ledgerEntries = entriesByAccount.get(viewingLedgerRow.id) || [];
        const isDrNormal = viewingLedgerRow.type === "ASSET" || viewingLedgerRow.type === "EXPENSE";
        let runningSigned = viewingLedgerRow.opening.signed;
        return (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 backdrop-blur-xs p-4">
            <div className="w-full max-w-4xl max-h-[88vh] flex flex-col rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0c101c] shadow-2xl overflow-hidden">
              <div className="flex flex-wrap items-start justify-between gap-3 px-6 py-4 border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/60">
                <div>
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="font-mono text-sm font-bold text-emerald-500">
                      {viewingLedgerRow.code}
                    </span>
                    <h3 className="text-base font-bold text-slate-900 dark:text-white">
                      {viewingLedgerRow.name}
                    </h3>
                    <span
                      className={cn(
                        "px-2 py-0.5 rounded text-[10px] font-semibold uppercase",
                        groupBadgeClass(viewingLedgerRow.type)
                      )}
                    >
                      {viewingLedgerRow.groupLabel}
                    </span>
                  </div>
                  <p className="text-[11px] text-slate-400 mt-1">
                    {viewingLedgerRow.subgroupLabel} · {periodLabel} · {ledgerEntries.length}{" "}
                    {ledgerEntries.length === 1 ? "entry" : "entries"}
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    onClick={() => handleExportSingleLedger(viewingLedgerRow, "xlsx")}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-emerald-500/30 bg-emerald-500/10 hover:bg-emerald-500/20 text-xs font-semibold text-emerald-400 transition-colors"
                  >
                    <FileSpreadsheet className="h-3.5 w-3.5" />
                    Excel
                  </button>
                  <button
                    onClick={() => handleExportSingleLedger(viewingLedgerRow, "pdf")}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-rose-500/30 bg-rose-500/10 hover:bg-rose-500/20 text-xs font-semibold text-rose-400 transition-colors"
                  >
                    <FileText className="h-3.5 w-3.5" />
                    PDF
                  </button>
                  <button
                    onClick={() => setViewingLedgerRow(null)}
                    className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800"
                    aria-label="Close"
                  >
                    <X className="h-4 w-4" />
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 px-6 py-3 border-b border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0c101c] text-xs">
                <div>
                  <div className="text-[10px] uppercase text-slate-400">Opening Balance</div>
                  <div className="font-mono font-bold text-slate-900 dark:text-white mt-0.5">
                    {fmtSignedSide(viewingLedgerRow.opening)}
                  </div>
                </div>
                <div>
                  <div className="text-[10px] uppercase text-slate-400">Total Debit (Year)</div>
                  <div className="font-mono font-bold text-slate-900 dark:text-white mt-0.5">
                    {fmt(viewingLedgerRow.transactions.debit)}
                  </div>
                </div>
                <div>
                  <div className="text-[10px] uppercase text-slate-400">Total Credit (Year)</div>
                  <div className="font-mono font-bold text-slate-900 dark:text-white mt-0.5">
                    {fmt(viewingLedgerRow.transactions.credit)}
                  </div>
                </div>
                <div>
                  <div className="text-[10px] uppercase text-slate-400">Closing Balance</div>
                  <div className="font-mono font-bold text-emerald-400 mt-0.5">
                    {fmtSignedSide(viewingLedgerRow.closing)}
                  </div>
                </div>
              </div>

              <div className="overflow-auto flex-1">
                <table className="w-full text-left text-xs">
                  <thead className="sticky top-0 bg-slate-50 dark:bg-slate-900 text-[10px] uppercase text-slate-400 border-b border-slate-200 dark:border-slate-800">
                    <tr>
                      <th className="py-2.5 px-4">Date</th>
                      <th className="py-2.5 px-3">Voucher #</th>
                      <th className="py-2.5 px-3">Type</th>
                      <th className="py-2.5 px-3">Particulars / Reference</th>
                      <th className="py-2.5 px-3 text-right">Debit (Dr)</th>
                      <th className="py-2.5 px-3 text-right">Credit (Cr)</th>
                      <th className="py-2.5 px-4 text-right">Running Bal</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800/50">
                    <tr className="bg-slate-50/70 dark:bg-slate-900/30 font-semibold">
                      <td className="py-2 px-4 font-mono text-slate-400">
                        {fmtDate(data?.startDate || "")}
                      </td>
                      <td className="py-2 px-3 text-slate-400">—</td>
                      <td className="py-2 px-3 text-slate-400">OPENING</td>
                      <td className="py-2 px-3 text-slate-900 dark:text-slate-200">
                        Opening Balance b/f
                      </td>
                      <td className="py-2 px-3 text-right font-mono">
                        {viewingLedgerRow.opening.debit > 0
                          ? fmt(viewingLedgerRow.opening.debit)
                          : "—"}
                      </td>
                      <td className="py-2 px-3 text-right font-mono">
                        {viewingLedgerRow.opening.credit > 0
                          ? fmt(viewingLedgerRow.opening.credit)
                          : "—"}
                      </td>
                      <td className="py-2 px-4 text-right font-mono">
                        {fmtSignedSide(viewingLedgerRow.opening)}
                      </td>
                    </tr>
                    {ledgerEntries.length === 0 ? (
                      <tr>
                        <td colSpan={7} className="py-10 text-center text-slate-400">
                          No entries recorded for this ledger in the selected period.
                        </td>
                      </tr>
                    ) : (
                      ledgerEntries.map((entry) => {
                        runningSigned += entry.signedDelta;
                        const isDrSide = isDrNormal ? runningSigned >= 0 : runningSigned < 0;
                        const absRun = Math.abs(runningSigned);
                        return (
                          <tr
                            key={entry.id}
                            onClick={() => setViewingVoucherId(entry.journalId)}
                            className="cursor-pointer hover:bg-slate-50 dark:hover:bg-slate-900/40"
                          >
                            <td className="py-2.5 px-4 font-mono text-slate-400 whitespace-nowrap">
                              {fmtDate(entry.date)}
                            </td>
                            <td className="py-2.5 px-3 font-mono font-semibold text-cyan-400 whitespace-nowrap">
                              {entry.entryNumber}
                            </td>
                            <td className="py-2.5 px-3">
                              <span className="px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-[9px] font-semibold text-slate-400 uppercase">
                                {entry.sourceType}
                              </span>
                            </td>
                            <td className="py-2.5 px-3 text-slate-700 dark:text-slate-300">
                              {entry.description}
                              {entry.reference && (
                                <span className="ml-1.5 text-slate-500 font-mono text-[10px]">
                                  ({entry.reference})
                                </span>
                              )}
                            </td>
                            <td className="py-2.5 px-3 text-right font-mono whitespace-nowrap">
                              {entry.debit > 0 ? fmt(entry.debit) : "—"}
                            </td>
                            <td className="py-2.5 px-3 text-right font-mono whitespace-nowrap">
                              {entry.credit > 0 ? fmt(entry.credit) : "—"}
                            </td>
                            <td className="py-2.5 px-4 text-right font-mono font-semibold whitespace-nowrap">
                              {absRun < 0.01 ? "—" : `${fmt(absRun)} ${isDrSide ? "Dr" : "Cr"}`}
                            </td>
                          </tr>
                        );
                      })
                    )}
                  </tbody>
                  <tfoot>
                    <tr className="border-t-2 border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900/80 font-bold">
                      <td className="py-2.5 px-4 font-mono text-slate-400">
                        {fmtDate(data?.endDate || "")}
                      </td>
                      <td className="py-2.5 px-3 text-slate-400">—</td>
                      <td className="py-2.5 px-3 text-emerald-400">CLOSING</td>
                      <td className="py-2.5 px-3 text-slate-900 dark:text-white">
                        Closing Balance c/f
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono">
                        {viewingLedgerRow.transactions.debit > 0
                          ? fmt(viewingLedgerRow.transactions.debit)
                          : "—"}
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono">
                        {viewingLedgerRow.transactions.credit > 0
                          ? fmt(viewingLedgerRow.transactions.credit)
                          : "—"}
                      </td>
                      <td className="py-2.5 px-4 text-right font-mono text-emerald-400">
                        {fmtSignedSide(viewingLedgerRow.closing)}
                      </td>
                    </tr>
                  </tfoot>
                </table>
              </div>
            </div>
          </div>
        );
      })()}

      {/* View Full Double-Entry Voucher Details Modal */}
      {viewingVoucherId && (() => {
        const voucherLines = entriesByJournal.get(viewingVoucherId) || [];
        const first = voucherLines[0];
        const totalDr = voucherLines.reduce((s, l) => s + l.debit, 0);
        const totalCr = voucherLines.reduce((s, l) => s + l.credit, 0);
        return (
          <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/70 backdrop-blur-xs p-4">
            <div className="w-full max-w-2xl rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0c101c] shadow-2xl overflow-hidden">
              <div className="flex items-start justify-between gap-3 px-6 py-4 border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/60">
                <div>
                  <div className="flex items-center gap-2">
                    <span className="font-mono text-sm font-bold text-cyan-400">
                      {first?.entryNumber || "Voucher"}
                    </span>
                    {first?.sourceType && (
                      <span className="px-2 py-0.5 rounded bg-slate-200 dark:bg-slate-800 text-[10px] font-semibold text-slate-600 dark:text-slate-300 uppercase">
                        {first.sourceType}
                      </span>
                    )}
                  </div>
                  <p className="text-[11px] text-slate-400 mt-1">
                    Date: <span className="font-mono text-slate-200">{fmtDate(first?.date || "")}</span>
                    {first?.reference && (
                      <>
                        {"  ·  "}Ref: <span className="font-mono text-slate-200">{first.reference}</span>
                      </>
                    )}
                  </p>
                </div>
                <button
                  onClick={() => setViewingVoucherId(null)}
                  className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800"
                  aria-label="Close"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>

              <div className="p-6 space-y-4">
                {first?.notes && (
                  <p className="text-xs text-slate-400 italic">Notes: {first.notes}</p>
                )}
                <div className="overflow-x-auto rounded-xl border border-slate-200 dark:border-slate-800">
                  <table className="w-full text-left text-xs">
                    <thead className="bg-slate-50 dark:bg-slate-900 text-[10px] uppercase text-slate-400 border-b border-slate-200 dark:border-slate-800">
                      <tr>
                        <th className="py-2 px-3">Ledger Account</th>
                        <th className="py-2 px-3">Group</th>
                        <th className="py-2 px-3">Particulars</th>
                        <th className="py-2 px-3 text-right">Debit (Dr)</th>
                        <th className="py-2 px-3 text-right">Credit (Cr)</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-slate-800/50">
                      {voucherLines.map((line) => (
                        <tr key={line.id}>
                          <td className="py-2.5 px-3 font-semibold text-slate-900 dark:text-white">
                            <span className="font-mono text-emerald-500 mr-1.5">
                              {line.accountCode}
                            </span>
                            {line.accountName}
                          </td>
                          <td className="py-2.5 px-3 text-[10px] text-slate-400">
                            {line.groupLabel}
                          </td>
                          <td className="py-2.5 px-3 text-slate-400">{line.description}</td>
                          <td className="py-2.5 px-3 text-right font-mono font-semibold whitespace-nowrap">
                            {line.debit > 0 ? fmt(line.debit) : "—"}
                          </td>
                          <td className="py-2.5 px-3 text-right font-mono font-semibold whitespace-nowrap">
                            {line.credit > 0 ? fmt(line.credit) : "—"}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                    <tfoot>
                      <tr className="border-t-2 border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900/80 font-bold font-mono">
                        <td colSpan={3} className="py-2.5 px-3 uppercase text-[10px] text-slate-400">
                          Total Balanced Entry
                        </td>
                        <td className="py-2.5 px-3 text-right text-emerald-400">{fmt(totalDr)}</td>
                        <td className="py-2.5 px-3 text-right text-emerald-400">{fmt(totalCr)}</td>
                      </tr>
                    </tfoot>
                  </table>
                </div>
              </div>
            </div>
          </div>
        );
      })()}

      {/* Edit Opening Balance Modal */}
      {editModalOpen && editingRow && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-xs p-4">
          <div className="w-full max-w-md rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0c101c] p-6 shadow-2xl space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold text-slate-900 dark:text-white">
                Edit Opening Balance
              </h3>
              <button
                onClick={() => setEditModalOpen(false)}
                className="text-slate-400 hover:text-white"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {saveError && (
              <div className="p-2.5 rounded-lg bg-rose-500/10 border border-rose-500/30 text-xs text-rose-400">
                {saveError}
              </div>
            )}

            <form onSubmit={handleSaveOpening} className="space-y-3.5 text-xs">
              <div>
                <label className="block font-semibold text-slate-400 mb-1">Ledger Account</label>
                <select
                  value={editingRowId}
                  onChange={(e) => {
                    const target = (data?.rows || []).find((r) => r.id === e.target.value);
                    setEditingRowId(e.target.value);
                    if (target) {
                      setEditAmount(String(Math.round(target.opening.amount * 100) / 100));
                      setEditSide(target.opening.side);
                    }
                  }}
                  className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-slate-900 dark:text-white"
                >
                  {(data?.rows || []).map((r) => (
                    <option key={r.id} value={r.id}>
                      {r.code} - {r.name} ({r.groupLabel})
                    </option>
                  ))}
                </select>
              </div>

              <div className="grid grid-cols-3 gap-2">
                <div className="col-span-2">
                  <label className="block font-semibold text-slate-400 mb-1">
                    Opening Amount (₹)
                  </label>
                  <input
                    type="number"
                    min="0"
                    step="any"
                    required
                    value={editAmount}
                    onChange={(e) => setEditAmount(e.target.value)}
                    className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-slate-900 dark:text-white font-mono"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-400 mb-1">Dr / Cr</label>
                  <select
                    value={editSide}
                    onChange={(e) => setEditSide(e.target.value as BalanceSide)}
                    className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-slate-900 dark:text-white font-mono"
                  >
                    <option value="Dr">Dr</option>
                    <option value="Cr">Cr</option>
                  </select>
                </div>
              </div>

              <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/60 p-3 space-y-1 font-mono text-[11px]">
                <div className="flex justify-between">
                  <span className="text-slate-400">New Opening ({fmtDate(data?.startDate || "")}):</span>
                  <span className="text-slate-200 font-semibold">
                    {fmt(Number(editAmount) || 0)} {editSide}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-400">Transactions in Year:</span>
                  <span className="text-slate-300">
                    Dr {fmt(editingRow.transactions.debit)} / Cr {fmt(editingRow.transactions.credit)}
                  </span>
                </div>
                <div className="flex justify-between border-t border-slate-200 dark:border-slate-800 pt-1">
                  <span className="text-slate-400">Resulting Closing Balance:</span>
                  <span className="text-emerald-400 font-bold">
                    {previewClosing.amount < 0.01
                      ? "₹0"
                      : `${fmt(previewClosing.amount)} ${previewClosing.side}`}
                  </span>
                </div>
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setEditModalOpen(false)}
                  className="px-3 py-1.5 text-slate-400 hover:text-white"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 px-4 py-1.5 font-semibold text-white"
                >
                  {saving ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Save className="h-3.5 w-3.5" />
                  )}
                  Save Opening Balance
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
