"use client";

import React, { useState, useEffect, useCallback, useMemo, Suspense } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import {
  ArrowLeft,
  History,
  TrendingUp,
  TrendingDown,
  Loader2,
  FileSpreadsheet,
  FileText,
  ArrowRight,
  IndianRupee,
  Wallet,
  Scale,
  Award,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { FiscalYearSelect } from "@/modules/accounts/components/fiscal-year-select";
import type { FiscalYearOption } from "@/modules/accounts/lib/fiscal-year";
import {
  downloadExcelXlsx,
  exportLedgerPdf,
} from "@/modules/accounts/lib/ledger-export";

interface YearRecord {
  fiscalYear: string;
  label: string;
  startDate: string;
  endDate: string;
  status: "CURRENT" | "ARCHIVED";
  invoiceCount: number;
  billCount: number;
  expenseCount: number;
  journalCount: number;
  sales: number;
  tax: number;
  grossSales: number;
  collections: number;
  collectionRate: number;
  purchases: number;
  expenses: number;
  totalOutflow: number;
  netProfit: number;
  netMarginPct: number;
  closingAssets: number;
  closingLiabilities: number;
  closingEquity: number;
  salesGrowthPct: number | null;
  profitGrowthPct: number | null;
}

interface YearlyProgressReport {
  selectedFiscalYear: string;
  availableYears: FiscalYearOption[];
  years: YearRecord[];
  selectedYear: YearRecord | null;
}

const fmt = (val: number) => {
  const rounded = Math.round(val || 0);
  const abs = Math.abs(rounded).toLocaleString("en-IN");
  return rounded < 0 ? `-₹${abs}` : `₹${abs}`;
};

const fmtShort = (val: number) => {
  const abs = Math.abs(val);
  const sign = val < 0 ? "-" : "";
  if (abs >= 1e7) return `${sign}₹${(abs / 1e7).toFixed(1)}Cr`;
  if (abs >= 1e5) return `${sign}₹${(abs / 1e5).toFixed(1)}L`;
  if (abs >= 1e3) return `${sign}₹${(abs / 1e3).toFixed(0)}K`;
  return `${sign}₹${Math.round(abs)}`;
};

function GrowthBadge({ value }: { value: number | null }) {
  if (value === null || !Number.isFinite(value)) {
    return <span className="text-[10px] text-slate-500">—</span>;
  }
  const positive = value >= 0;
  return (
    <span
      className={cn(
        "inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded-full text-[10px] font-semibold font-mono whitespace-nowrap",
        positive
          ? "bg-emerald-500/10 text-emerald-400 border border-emerald-500/20"
          : "bg-rose-500/10 text-rose-400 border border-rose-500/20"
      )}
    >
      {positive ? <TrendingUp className="h-2.5 w-2.5" /> : <TrendingDown className="h-2.5 w-2.5" />}
      {positive ? "+" : ""}
      {value.toFixed(1)}%
    </span>
  );
}

function YearlyProgressInner() {
  const searchParams = useSearchParams();
  const initialFy = searchParams.get("fy") || "";
  const [selectedFy, setSelectedFy] = useState(initialFy);
  const [report, setReport] = useState<YearlyProgressReport | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [hoveredIdx, setHoveredIdx] = useState<number | null>(null);

  const fetchReport = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const qs = new URLSearchParams({ type: "YEARLY_PROGRESS" });
      if (selectedFy) qs.set("fy", selectedFy);
      const res = await fetch(`/api/accounts/reports?${qs.toString()}`);
      const json = await res.json();
      if (!res.ok || !json.success) {
        throw new Error(json.error?.message || "Failed to load yearly progress");
      }
      setReport(json.data);
      if (!selectedFy) setSelectedFy(json.data.selectedFiscalYear);
    } catch (err: any) {
      setError(err.message || "Failed to load yearly progress");
    } finally {
      setLoading(false);
    }
  }, [selectedFy]);

  useEffect(() => {
    fetchReport();
  }, [fetchReport]);

  const activeYear = report?.selectedYear || null;

  // Responsive SVG bar chart geometry across all recorded years
  const SVG_W = 860;
  const SVG_H = 260;
  const PAD_L = 66;
  const PAD_R = 20;
  const PAD_T = 16;
  const PAD_B = 34;
  const PLOT_W = SVG_W - PAD_L - PAD_R;
  const PLOT_H = SVG_H - PAD_T - PAD_B;

  const { maxVal, minVal, ticks } = useMemo(() => {
    let hi = 0;
    let lo = 0;
    for (const y of report?.years || []) {
      for (const v of [y.sales, y.collections, y.totalOutflow, y.netProfit]) {
        if (v > hi) hi = v;
        if (v < lo) lo = v;
      }
    }
    if (hi <= 0 && lo >= 0) hi = 100000;
    const range = hi - lo || 1;
    const rough = range / 4;
    const pow = Math.pow(10, Math.floor(Math.log10(rough)));
    const norm = rough / pow;
    const step = (norm <= 1 ? 1 : norm <= 2 ? 2 : norm <= 5 ? 5 : 10) * pow;
    const top = Math.ceil(hi / step) * step;
    const bottom = lo < 0 ? Math.floor(lo / step) * step : 0;
    const arr: number[] = [];
    for (let t = bottom; t <= top + step * 0.01; t += step) arr.push(Math.round(t));
    return { maxVal: top, minVal: bottom, ticks: arr };
  }, [report]);

  const yFor = (v: number) => PAD_T + ((maxVal - v) / (maxVal - minVal || 1)) * PLOT_H;
  const zeroY = yFor(0);
  const yearCount = Math.max(report?.years.length || 1, 1);
  const slotW = PLOT_W / yearCount;

  const handleExportExcel = () => {
    if (!report) return;
    downloadExcelXlsx("yearly-accounts-progress.xlsx", [
      {
        name: "Yearly Accounts",
        headers: [
          "Financial Year",
          "Status",
          "Invoices",
          "Bills",
          "Expenses Count",
          "Journal Entries",
          "Sales (ex-GST) (₹)",
          "GST (₹)",
          "Gross Sales (₹)",
          "Collections (₹)",
          "Purchases (₹)",
          "Operating Expenses (₹)",
          "Net Profit (₹)",
          "Sales YoY %",
          "Closing Assets (₹)",
          "Closing Liabilities (₹)",
          "Closing Equity (₹)",
        ],
        rows: report.years.map((y) => [
          y.label,
          y.status,
          y.invoiceCount,
          y.billCount,
          y.expenseCount,
          y.journalCount,
          y.sales,
          y.tax,
          y.grossSales,
          y.collections,
          y.purchases,
          y.expenses,
          y.netProfit,
          y.salesGrowthPct ?? "",
          y.closingAssets,
          y.closingLiabilities,
          y.closingEquity,
        ]),
      },
    ]);
  };

  const handleExportPdf = () => {
    if (!report) return;
    exportLedgerPdf({
      title: "Yearly Accounts Record & Progress",
      subtitle: "Multi-Year Financial Summary (Indian FY: Apr–Mar)",
      columns: [
        { label: "Financial Year", width: 12 },
        { label: "Status", width: 8 },
        { label: "Sales (ex-GST)", align: "right", width: 12 },
        { label: "Collections", align: "right", width: 12 },
        { label: "Outflow", align: "right", width: 12 },
        { label: "Net Profit", align: "right", width: 12 },
        { label: "Sales YoY", align: "right", width: 8 },
        { label: "Closing Assets", align: "right", width: 12 },
        { label: "Closing Equity", align: "right", width: 12 },
      ],
      rows: report.years.map((y) => [
        y.label,
        y.status,
        fmt(y.sales),
        fmt(y.collections),
        fmt(y.totalOutflow),
        fmt(y.netProfit),
        y.salesGrowthPct !== null ? `${y.salesGrowthPct > 0 ? "+" : ""}${y.salesGrowthPct}%` : "—",
        fmt(y.closingAssets),
        fmt(y.closingEquity),
      ]),
    });
  };

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div>
          <Link
            href="/app/accounts/reports"
            className="inline-flex items-center gap-1 text-xs font-semibold text-slate-400 hover:text-white mb-2"
          >
            <ArrowLeft className="h-3 w-3" />
            <span>Back to Reports Hub</span>
          </Link>
          <div className="flex items-center gap-2 flex-wrap">
            <div className="flex h-7 w-7 items-center justify-center rounded-lg bg-purple-500/10 text-purple-400">
              <History className="h-4 w-4" />
            </div>
            <h1 className="text-xl font-bold tracking-tight text-slate-900 dark:text-white">
              Yearly Accounts &amp; Progress
            </h1>
            {activeYear && (
              <span className="px-2 py-0.5 rounded-full text-[10px] font-semibold bg-emerald-500/10 text-emerald-400 border border-emerald-500/20">
                {activeYear.label} · {activeYear.status}
              </span>
            )}
          </div>
          <p className="text-xs text-slate-400 mt-1">
            Retains every Financial Year&apos;s accounts record with a year selector to track sales, profit, and balance sheet progress over time.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {report && (
            <FiscalYearSelect
              value={selectedFy}
              options={report.availableYears}
              onChange={setSelectedFy}
              prefix="Year:"
            />
          )}
          <button
            onClick={handleExportExcel}
            disabled={!report}
            className="flex items-center gap-1.5 rounded-lg border border-emerald-500/30 bg-emerald-500/10 hover:bg-emerald-500/20 disabled:opacity-50 px-3 py-1.5 text-xs font-semibold text-emerald-400 transition-colors"
          >
            <FileSpreadsheet className="h-3.5 w-3.5" />
            <span>Excel</span>
          </button>
          <button
            onClick={handleExportPdf}
            disabled={!report}
            className="flex items-center gap-1.5 rounded-lg border border-rose-500/30 bg-rose-500/10 hover:bg-rose-500/20 disabled:opacity-50 px-3 py-1.5 text-xs font-semibold text-rose-400 transition-colors"
          >
            <FileText className="h-3.5 w-3.5" />
            <span>PDF</span>
          </button>
        </div>
      </div>

      {error && (
        <div className="p-3 rounded-lg bg-rose-500/10 border border-rose-500/30 text-xs text-rose-400">
          {error}
        </div>
      )}

      {loading || !report ? (
        <div className="py-24 text-center text-slate-400">
          <Loader2 className="h-8 w-8 animate-spin mx-auto text-purple-500 mb-2" />
          <span className="text-xs">Loading Yearly Accounts Records...</span>
        </div>
      ) : (
        <>
          {/* Selected Year Snapshot */}
          {activeYear && (
            <div className="space-y-3">
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0c101c] p-4">
                  <div className="flex items-center justify-between mb-1">
                    <span className="text-[11px] font-bold uppercase text-slate-400">
                      {activeYear.label} Sales
                    </span>
                    <IndianRupee className="h-4 w-4 text-emerald-500" />
                  </div>
                  <div className="text-xl font-bold font-mono text-slate-900 dark:text-white">
                    {fmt(activeYear.sales)}
                  </div>
                  <div className="flex items-center justify-between mt-2">
                    <span className="text-[11px] text-slate-400">
                      {activeYear.invoiceCount} invoices
                    </span>
                    <GrowthBadge value={activeYear.salesGrowthPct} />
                  </div>
                </div>

                <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0c101c] p-4">
                  <div className="flex items-center justify-between mb-1">
                    <span className="text-[11px] font-bold uppercase text-slate-400">
                      Collections
                    </span>
                    <Wallet className="h-4 w-4 text-cyan-500" />
                  </div>
                  <div className="text-xl font-bold font-mono text-slate-900 dark:text-white">
                    {fmt(activeYear.collections)}
                  </div>
                  <div className="text-[11px] text-slate-400 mt-2">
                    Rate: <span className="font-mono font-semibold text-cyan-400">{activeYear.collectionRate}%</span>
                  </div>
                </div>

                <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0c101c] p-4">
                  <div className="flex items-center justify-between mb-1">
                    <span className="text-[11px] font-bold uppercase text-slate-400">
                      Net Profit
                    </span>
                    <Award className="h-4 w-4 text-purple-400" />
                  </div>
                  <div
                    className={cn(
                      "text-xl font-bold font-mono",
                      activeYear.netProfit >= 0 ? "text-emerald-400" : "text-rose-400"
                    )}
                  >
                    {fmt(activeYear.netProfit)}
                  </div>
                  <div className="flex items-center justify-between mt-2">
                    <span className="text-[11px] text-slate-400">
                      Margin: <span className="font-mono text-purple-400">{activeYear.netMarginPct}%</span>
                    </span>
                    <GrowthBadge value={activeYear.profitGrowthPct} />
                  </div>
                </div>

                <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0c101c] p-4">
                  <div className="flex items-center justify-between mb-1">
                    <span className="text-[11px] font-bold uppercase text-slate-400">
                      Closing Position
                    </span>
                    <Scale className="h-4 w-4 text-blue-400" />
                  </div>
                  <div className="text-base font-bold font-mono text-blue-400">
                    Assets {fmtShort(activeYear.closingAssets)}
                  </div>
                  <div className="text-[11px] text-slate-400 mt-2 font-mono">
                    Liab {fmtShort(activeYear.closingLiabilities)} · Eq {fmtShort(activeYear.closingEquity)}
                  </div>
                </div>
              </div>

              {/* Quick-jump to selected year's full statements */}
              <div className="flex flex-wrap items-center gap-2 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0c101c] px-4 py-2.5 text-xs">
                <span className="text-slate-400 font-semibold mr-1">
                  Open {activeYear.label} records:
                </span>
                {[
                  { label: "Ledger Summary", href: `/app/accounts/accounting/ledger-summary?fy=${activeYear.fiscalYear}` },
                  { label: "Monthly Sales", href: `/app/accounts/reports/monthly-sales?fy=${activeYear.fiscalYear}` },
                  { label: "Profit & Loss", href: `/app/accounts/reports/profit-loss?fy=${activeYear.fiscalYear}` },
                  { label: "Balance Sheet", href: `/app/accounts/reports/balance-sheet?fy=${activeYear.fiscalYear}` },
                  { label: "Cash Flow", href: `/app/accounts/reports/cash-flow?fy=${activeYear.fiscalYear}` },
                ].map((link) => (
                  <Link
                    key={link.href}
                    href={link.href}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 hover:border-emerald-500/40 text-slate-700 dark:text-slate-200 font-semibold transition-colors"
                  >
                    {link.label}
                    <ArrowRight className="h-3 w-3 text-emerald-500" />
                  </Link>
                ))}
              </div>
            </div>
          )}

          {/* Year-over-Year Progress Bar Chart */}
          <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0c101c] p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="text-sm font-bold text-slate-900 dark:text-white">
                  Multi-Year Financial Progress
                </h2>
                <p className="text-[11px] text-slate-400">
                  Click any Financial Year bar group to focus its records above.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-3 text-[11px]">
                <span className="inline-flex items-center gap-1.5 text-slate-300">
                  <span className="h-2.5 w-2.5 rounded-sm bg-emerald-500" /> Sales
                </span>
                <span className="inline-flex items-center gap-1.5 text-slate-300">
                  <span className="h-2.5 w-2.5 rounded-sm bg-cyan-500" /> Collections
                </span>
                <span className="inline-flex items-center gap-1.5 text-slate-300">
                  <span className="h-2.5 w-2.5 rounded-sm bg-amber-500" /> Outflow
                </span>
                <span className="inline-flex items-center gap-1.5 text-slate-300">
                  <span className="h-2.5 w-2.5 rounded-sm bg-purple-500" /> Net Profit
                </span>
              </div>
            </div>

            <div className="overflow-x-auto">
              <svg
                viewBox={`0 0 ${SVG_W} ${SVG_H}`}
                className="w-full min-w-[600px] h-auto select-none"
                onMouseLeave={() => setHoveredIdx(null)}
              >
                {ticks.map((t) => {
                  const y = yFor(t);
                  return (
                    <g key={t}>
                      <line
                        x1={PAD_L}
                        x2={SVG_W - PAD_R}
                        y1={y}
                        y2={y}
                        stroke={t === 0 ? "#475569" : "#1e293b"}
                        strokeDasharray={t === 0 ? undefined : "4 4"}
                      />
                      <text
                        x={PAD_L - 8}
                        y={y + 3.5}
                        textAnchor="end"
                        fill="#94a3b8"
                        fontSize="10"
                        fontFamily="ui-monospace, SFMono-Regular, monospace"
                      >
                        {fmtShort(t)}
                      </text>
                    </g>
                  );
                })}

                {report.years.map((yr, idx) => {
                  const isSelected = yr.fiscalYear === selectedFy;
                  const bars = [
                    { val: yr.sales, color: "#10b981" },
                    { val: yr.collections, color: "#06b6d4" },
                    { val: yr.totalOutflow, color: "#f59e0b" },
                    { val: yr.netProfit, color: "#a855f7" },
                  ];
                  const groupW = Math.min(slotW * 0.68, 120);
                  const gap = 4;
                  const barW = Math.max(6, (groupW - gap * (bars.length - 1)) / bars.length);
                  const startX = PAD_L + idx * slotW + (slotW - groupW) / 2;

                  return (
                    <g
                      key={yr.fiscalYear}
                      className="cursor-pointer"
                      onMouseEnter={() => setHoveredIdx(idx)}
                      onClick={() => setSelectedFy(yr.fiscalYear)}
                    >
                      {(isSelected || hoveredIdx === idx) && (
                        <rect
                          x={PAD_L + idx * slotW + 4}
                          y={PAD_T}
                          width={slotW - 8}
                          height={PLOT_H}
                          rx={6}
                          fill={isSelected ? "#10b981" : "#334155"}
                          opacity={isSelected ? 0.08 : 0.16}
                        />
                      )}
                      {bars.map((b, bi) => {
                        const topY = b.val >= 0 ? yFor(b.val) : zeroY;
                        const h = Math.abs(yFor(b.val) - zeroY);
                        return (
                          <rect
                            key={bi}
                            x={startX + bi * (barW + gap)}
                            y={topY}
                            width={barW}
                            height={Math.max(h, b.val !== 0 ? 2 : 0)}
                            rx={3}
                            fill={b.color}
                            opacity={isSelected || hoveredIdx === idx || hoveredIdx === null ? 0.92 : 0.5}
                          />
                        );
                      })}
                      <text
                        x={PAD_L + idx * slotW + slotW / 2}
                        y={SVG_H - 12}
                        textAnchor="middle"
                        fill={isSelected ? "#10b981" : "#94a3b8"}
                        fontSize="11"
                        fontWeight={isSelected ? "700" : "500"}
                      >
                        {yr.label}
                      </text>
                    </g>
                  );
                })}
              </svg>
            </div>
          </div>

          {/* All Financial Years Record Table */}
          <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0c101c] overflow-hidden">
            <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800">
              <h2 className="text-sm font-bold text-slate-900 dark:text-white">
                All Years Accounts Archive
              </h2>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 dark:bg-slate-900/60 text-slate-400 uppercase text-[10px] font-semibold border-b border-slate-200 dark:border-slate-800">
                  <tr>
                    <th className="py-3 px-4">Financial Year</th>
                    <th className="py-3 px-2">Status</th>
                    <th className="py-3 px-3 text-right">Records</th>
                    <th className="py-3 px-3 text-right">Sales (ex-GST)</th>
                    <th className="py-3 px-3 text-right">Collections</th>
                    <th className="py-3 px-3 text-right">Outflow</th>
                    <th className="py-3 px-3 text-right">Net Profit</th>
                    <th className="py-3 px-3 text-center">Sales YoY</th>
                    <th className="py-3 px-3 text-right">Closing Assets</th>
                    <th className="py-3 px-4 text-right">Closing Equity</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800/60">
                  {[...report.years].reverse().map((yr) => {
                    const isSelected = yr.fiscalYear === selectedFy;
                    return (
                      <tr
                        key={yr.fiscalYear}
                        onClick={() => setSelectedFy(yr.fiscalYear)}
                        className={cn(
                          "cursor-pointer transition-colors hover:bg-slate-50 dark:hover:bg-slate-900/40",
                          isSelected && "bg-emerald-500/5"
                        )}
                      >
                        <td className="py-3 px-4 font-bold text-slate-900 dark:text-white whitespace-nowrap">
                          {yr.label}
                        </td>
                        <td className="py-3 px-2">
                          <span
                            className={cn(
                              "px-2 py-0.5 rounded-full text-[9px] font-bold uppercase",
                              yr.status === "CURRENT"
                                ? "bg-emerald-500/15 text-emerald-400 border border-emerald-500/20"
                                : "bg-slate-200 dark:bg-slate-800 text-slate-500 dark:text-slate-400"
                            )}
                          >
                            {yr.status}
                          </span>
                        </td>
                        <td className="py-3 px-3 text-right font-mono text-[11px] text-slate-400 whitespace-nowrap">
                          {yr.invoiceCount} inv · {yr.journalCount} jrn
                        </td>
                        <td className="py-3 px-3 text-right font-mono font-semibold text-emerald-500 whitespace-nowrap">
                          {fmt(yr.sales)}
                        </td>
                        <td className="py-3 px-3 text-right font-mono text-cyan-400 whitespace-nowrap">
                          {fmt(yr.collections)}
                        </td>
                        <td className="py-3 px-3 text-right font-mono text-amber-400 whitespace-nowrap">
                          {fmt(yr.totalOutflow)}
                        </td>
                        <td
                          className={cn(
                            "py-3 px-3 text-right font-mono font-bold whitespace-nowrap",
                            yr.netProfit >= 0 ? "text-emerald-400" : "text-rose-400"
                          )}
                        >
                          {fmt(yr.netProfit)}
                        </td>
                        <td className="py-3 px-3 text-center">
                          <GrowthBadge value={yr.salesGrowthPct} />
                        </td>
                        <td className="py-3 px-3 text-right font-mono text-blue-400 whitespace-nowrap">
                          {fmt(yr.closingAssets)}
                        </td>
                        <td className="py-3 px-4 text-right font-mono text-slate-300 whitespace-nowrap">
                          {fmt(yr.closingEquity)}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        </>
      )}
    </div>
  );
}

export default function YearlyProgressReportPage() {
  return (
    <Suspense fallback={<div className="p-8 text-xs text-slate-400">Loading Yearly Progress...</div>}>
      <YearlyProgressInner />
    </Suspense>
  );
}
